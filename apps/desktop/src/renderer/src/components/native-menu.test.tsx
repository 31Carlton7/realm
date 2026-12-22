import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { useState } from "react";
import { Menu, type MenuItem } from "./Menu";
import { acceleratorFor, menuLabelText, nativeMenuPoint } from "./native-menu";
import { FileManagerMark, fileManagerRowIcon, loadFileManagerIcon, resetFileManagerIcon } from "./FileManagerMark";

type Bridge = { popupMenu: ReturnType<typeof vi.fn>; closeMenu: ReturnType<typeof vi.fn> };
const install = (answers: (string | null)[]): Bridge => {
  const bridge = {
    popupMenu: vi.fn(() => Promise.resolve(answers.shift() ?? null)),
    closeMenu: vi.fn(() => Promise.resolve()),
  };
  (window as { realm?: unknown }).realm = bridge;
  return bridge;
};
afterEach(() => { cleanup(); delete (window as { realm?: unknown }).realm; });

describe("shortcut hints as accelerators", () => {
  it("reads every hint the app prints, and drops the ones it cannot", () => {
    expect(acceleratorFor("⌘W")).toBe("Command+W");
    expect(acceleratorFor("⌘⇧F")).toBe("Command+Shift+F");
    expect(acceleratorFor("⌘⇧Space")).toBe("Command+Shift+Space");
    expect(acceleratorFor("⌘\\")).toBe("Command+\\");
    expect(acceleratorFor("⌘⌫")).toBe("Command+Backspace");
    expect(acceleratorFor("⇧⏎")).toBe("Shift+Return");
    expect(acceleratorFor("⏎")).toBe("Return");
    expect(acceleratorFor("⌘u")).toBe("Command+U");
    // A wrong shortcut on a menu is worse than none.
    expect(acceleratorFor("⌘click")).toBeUndefined();
    expect(acceleratorFor("")).toBeUndefined();
  });
  it("reads the spelled-out hints Linux and Windows print", () => {
    expect(acceleratorFor("Ctrl+W")).toBe("Control+W");
    expect(acceleratorFor("Ctrl+Shift+Enter")).toBe("Control+Shift+Return");
    expect(acceleratorFor("Win+Tab")).toBe("Super+Tab");
    expect(acceleratorFor("Ctrl+click")).toBeUndefined();
  });

  it("joins a label's separate runs of text the way a menu joins a name to its detail", () => {
    const el = document.createElement("span");
    el.innerHTML = '<span>Mode <span class="v"><svg></svg>Ask</span></span>';
    expect(menuLabelText(el)).toBe("Mode — Ask");
  });
});

describe("Menu as an OS menu", () => {
  it("sends the rows as the OS can draw them, then runs the pick and closes", async () => {
    const bridge = install(["2"]);
    const rename = vi.fn(), pin = vi.fn(), onClose = vi.fn();
    const items: MenuItem[] = [
      { label: <strong>Rename</strong>, kbd: "⌘R", onSelect: rename },
      { kind: "separator" },
      { label: "Pinned", checked: true, title: "Keep it at the top", onSelect: pin },
      { label: "Archive", disabled: true, onSelect: () => {} },
    ];
    render(<Menu items={items} onClose={onClose} at={{ x: 40, y: 60 }} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const [spec, at] = bridge.popupMenu.mock.calls[0]!;
    expect(at).toEqual({ x: 40, y: 60 });
    expect(spec).toEqual([
      { id: "0", label: "Rename", enabled: true, accelerator: "Command+R" },
      { separator: true },
      { id: "2", label: "Pinned", enabled: true, checked: true, toolTip: "Keep it at the top" },
      { id: "3", label: "Archive", enabled: false },
    ]);
    expect(pin).toHaveBeenCalledOnce();
    expect(rename).not.toHaveBeenCalled();
    // The drawn menu never appeared: there is one menu, and it is the OS's.
    expect(document.querySelector(".menu")).toBeNull();
  });

  /* The one menu that is drawn in the app on purpose: rows that explain themselves need a second line,
     and an OS menu row has none. THE mutant: `inApp` ignored, which hands the "+" menu to the OS and
     drops every description in it. */
  it("draws the menu itself when asked to, even with the OS bridge right there", async () => {
    const bridge = install([]);
    const { findByRole } = render(<Menu items={[{ label: "Files…", detail: "Attach to this message", onSelect: () => {} }]} onClose={() => {}} at={{ x: 0, y: 0 }} label="Add" inApp />);
    expect(await findByRole("menu", { name: "Add" })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 5));
    expect(bridge.popupMenu).not.toHaveBeenCalled();
  });

  it("hands a section head to the OS as a line of information, and a row's detail as its tooltip", async () => {
    const bridge = install([null]);
    const onClose = vi.fn();
    render(<Menu items={[{ kind: "header", label: "Add" }, { label: "Files…", detail: "Attach to this message", onSelect: () => {} }]}
      onClose={onClose} at={{ x: 0, y: 0 }} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(bridge.popupMenu.mock.calls[0]![0]).toEqual([
      { label: "Add", enabled: false },
      { id: "1", label: "Files…", enabled: true, toolTip: "Attach to this message" },
    ]);
  });

  /* THE MUTANTS: a submenu row sent flat (the OS has nothing to open), or a pick in it read as the
     top-level row with the same index. */
  it("hands a submenu to the OS with the choice in force on its row, and runs the row picked in it", async () => {
    const bridge = install(["0.1"]);
    const teammate = vi.fn(), top = vi.fn(), onClose = vi.fn();
    render(<Menu items={[
      { kind: "submenu", label: "Group sessions by", value: "Project", items: [
        { label: "Project", checked: true, onSelect: () => {} },
        { label: "Teammate", checked: false, onSelect: teammate },
      ] },
      { label: "New session", onSelect: top },
    ]} onClose={onClose} at={{ x: 0, y: 0 }} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(bridge.popupMenu.mock.calls[0]![0]).toEqual([
      { label: "Group sessions by · Project", enabled: true, submenu: [
        { id: "0.0", label: "Project", enabled: true, checked: true },
        { id: "0.1", label: "Teammate", enabled: true, checked: false },
      ] },
      { id: "1", label: "New session", enabled: true },
    ]);
    expect(teammate).toHaveBeenCalledOnce();
    expect(top).not.toHaveBeenCalled();
  });

  /* THE mutant: the Finder's face sent as a glyph, which main draws as a one-ink template. */
  it("sends the file manager's icon as a picture in its own colours, and no icon where there is none", async () => {
    const face = "data:image/png;base64,FINDER";
    const rows = async (read: string | null) => {
      resetFileManagerIcon();
      const bridge = install([null]);
      Object.assign(window.realm, { files: { fileManagerIcon: vi.fn(async () => read) } });
      loadFileManagerIcon();
      await act(async () => {});
      const onClose = vi.fn();
      render(<Menu items={[{ label: "Reveal", ...fileManagerRowIcon(), onSelect: () => {} }, { label: "Show", icon: <FileManagerMark fallback={null} />, onSelect: () => {} }]}
        onClose={onClose} at={{ x: 0, y: 0 }} />);
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
      cleanup();
      return bridge.popupMenu.mock.calls[0]![0];
    };
    expect(await rows(face)).toEqual([
      { id: "0", label: "Reveal", enabled: true, icon: face, iconColor: true },
      { id: "1", label: "Show", enabled: true, icon: face, iconColor: true },
    ]);
    expect(await rows(null)).toEqual([{ id: "0", label: "Reveal", enabled: true }, { id: "1", label: "Show", enabled: true }]);
    // No picture, no `icon` on a bare row at all: the drawn menu holds a column open for any.
    expect(fileManagerRowIcon()).toEqual({});
    resetFileManagerIcon();
  });

  it("closes without running anything when nothing was picked", async () => {
    install([null]);
    const pick = vi.fn(), onClose = vi.fn();
    render(<Menu items={[{ label: "A", onSelect: pick }]} onClose={onClose} at={{ x: 0, y: 0 }} />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(pick).not.toHaveBeenCalled();
  });

  /* THE mutant: a keepOpen pick closing the menu, which would turn every two-step confirm into a
     one-step menu that silently did nothing. */
  it("opens again with the rebuilt rows after a keepOpen pick", async () => {
    const bridge = install(["0", "0"]);
    const onClose = vi.fn(), del = vi.fn();
    function Confirming() {
      const [armed, setArmed] = useState(false);
      const items: MenuItem[] = armed
        ? [{ label: "Really delete?", danger: true, onSelect: del }]
        : [{ label: "Delete", keepOpen: true, onSelect: () => setArmed(true) }];
      return <Menu items={items} onClose={onClose} at={{ x: 0, y: 0 }} />;
    }
    render(<Confirming />);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(bridge.popupMenu).toHaveBeenCalledTimes(2);
    expect(bridge.popupMenu.mock.calls[1]![0]).toEqual([{ id: "0", label: "Really delete?", enabled: true }]);
    expect(del).toHaveBeenCalledOnce();
  });

  it("hangs a right-aligned control's menu from the control's right edge, not its left", async () => {
    // THE MUTANT: the point taken from the anchor's left whatever `align` says, as before.
    const bridge = install([]);
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({ left: 250, bottom: 30, top: 0, right: 274, width: 24, height: 30, x: 250, y: 0, toJSON: () => ({}) });
    render(<Menu align="right" items={[{ label: "Team settings", onSelect: () => {} }, { kind: "submenu", label: "Edit teammate", items: [{ label: "Lead", onSelect: () => {} }] }]}
      onClose={() => {}} anchorRef={{ current: anchor }} />);
    await waitFor(() => expect(bridge.popupMenu).toHaveBeenCalledOnce());
    const { x, y } = bridge.popupMenu.mock.calls[0]![1] as { x: number; y: number };
    // The widest label is "Team settings" (13 letters at 6), with the arrow column, ending at the control's 274.
    expect({ x, y }).toEqual({ x: 274 - (42 + 13 * 6 + 31), y: 34 });
    anchor.remove();
  });

  it.each([0.8, 1, 1.25])("hangs a right-aligned menu from the control's right edge at page zoom %s", (zoom) => {
    // THE MUTANT: the width taken off in CSS pixels, so main's scaling by the zoom moves the OS menu's edge off the control's.
    const rows: NativeMenuItem[] = [{ id: "0", label: "Add a teammate", icon: "data:image/png;base64,AA" }, { label: "Edit teammate", submenu: [{ id: "1.0", label: "Lead" }] }];
    const anchor = { left: 250, right: 274, bottom: 30 };
    const { x } = nativeMenuPoint(anchor, "right", rows, zoom);
    // The point is rounded to a whole pixel, which is at most half a pixel of zoom off. 42 chrome, 14 letters at 6, the icon column and the arrow column: what NSMenu.size gives these rows.
    const drawn = 42 + 14 * 6 + 22 + 31;
    expect(Math.abs(x * zoom + drawn - anchor.right * zoom)).toBeLessThanOrEqual(zoom / 2 + 1e-9);
  });

  it("asks main for the point in the page's own zoom", async () => {
    // THE MUTANT: Menu passing a zoom of 1 whatever the window is at.
    const bridge = Object.assign(install([]), { zoomFactor: () => 0.8 });
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({ left: 250, bottom: 30, top: 0, right: 274, width: 24, height: 30, x: 250, y: 0, toJSON: () => ({}) });
    render(<Menu align="right" items={[{ label: "Team settings", onSelect: () => {} }]} onClose={() => {}} anchorRef={{ current: anchor }} />);
    await waitFor(() => expect(bridge.popupMenu).toHaveBeenCalledOnce());
    expect((bridge.popupMenu.mock.calls[0]![1] as { x: number }).x).toBe(Math.round(274 - (42 + 13 * 6) / 0.8));
    anchor.remove();
  });

  it("counts the shortcut column of a right-aligned menu's widest row", () => {
    // THE MUTANT: the label alone, so a menu of shortcuts runs out past its control's right edge.
    const anchor = { left: 250, right: 400, bottom: 30 };
    const plain = nativeMenuPoint(anchor, "right", [{ id: "0", label: "Split right" }], 1);
    const withKeys = nativeMenuPoint(anchor, "right", [{ id: "0", label: "Split right", accelerator: "Command+Shift+\\" }], 1);
    expect(plain.x - withKeys.x).toBe(20 + 12 * 3);
    const named = nativeMenuPoint(anchor, "right", [{ id: "0", label: "Quick Look", accelerator: "Space" }], 1);
    expect(nativeMenuPoint(anchor, "right", [{ id: "0", label: "Quick Look" }], 1).x - named.x).toBe(20 + 12 * 3);
  });

  it("anchors under its control, and takes the OS menu down if its owner goes first", async () => {
    let settle: (v: string | null) => void = () => {};
    const bridge = install([]);
    bridge.popupMenu.mockImplementation(() => new Promise((r) => { settle = r; }));
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    anchor.getBoundingClientRect = () => ({ left: 10, bottom: 30, top: 0, right: 40, width: 30, height: 30, x: 10, y: 0, toJSON: () => ({}) });
    const { unmount } = render(<Menu items={[{ label: "A", onSelect: () => {} }]} onClose={() => {}} anchorRef={{ current: anchor }} />);
    await waitFor(() => expect(bridge.popupMenu).toHaveBeenCalledOnce());
    expect(bridge.popupMenu.mock.calls[0]![1]).toEqual({ x: 10, y: 34 });
    unmount();
    expect(bridge.closeMenu).toHaveBeenCalledOnce();
    await act(async () => settle(null));
    anchor.remove();
  });
});
