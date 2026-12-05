import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Sheet } from "./Sheet";
import { StoreContext, createAppStore } from "../state/store";
import { fakeApi } from "../state/store.test-fakes";

/** jsdom window is 1024×768; rects are seeded through the store like the real pane does. */
const withRects = (rects: { x: number; y: number; width: number; height: number }[]) => {
  const store = createAppStore(fakeApi());
  rects.forEach((r, i) => store.getState().setBrowserRect(`b${i}`, r));
  return store;
};

describe("Sheet placement", () => {
  it("without browser rects: plain CSS centering, only the width and its cap are inline", () => {
    render(<Sheet title="Plain" onClose={() => {}} width={420}>x</Sheet>);
    const panel = screen.getByRole("dialog");
    expect(panel.style.width).toBe("420px");
    expect(panel.style.position).toBe(""); // the backdrop's grid centering stays in charge
  });

  it("MUTANT: a sheet wider than the window is capped to it, keeping its margin", () => {
    render(<Sheet title="Wide" onClose={() => {}} width={1000} panelClass="wn">x</Sheet>);
    const panel = screen.getByRole("dialog");
    expect(panel.style.width).toBe("1000px");
    expect(panel.style.maxWidth).toBe("calc(100vw - 48px)");
  });

  it("MUTANT: a sheet that draws its own panel scrolls when the window is shorter than it", () => {
    render(<Sheet title="Tall" onClose={() => {}} panelClass="wn">x</Sheet>);
    expect(screen.getByRole("dialog").style.overflowY).toBe("auto");
  });

  it("MUTANT: the bare sheet, hung from the top, stops short of the window's foot and scrolls", () => {
    render(<Sheet title="Add a connection" onClose={() => {}} bare>x</Sheet>);
    const panel = screen.getByRole("dialog");
    expect(panel.style.maxHeight).toBe("calc(100vh - 128px)");
    expect(panel.style.overflowY).toBe("auto");
  });

  it("a headed sheet leaves the scrolling to its body", () => {
    render(<Sheet title="Plain" onClose={() => {}}>x</Sheet>);
    expect(screen.getByRole("dialog").style.overflowY).toBe("");
  });

  /* A browser pane's view steps aside for every modal (its still stands in, and the scrim dims it),
     so a sheet centres in the whole window like any other. THE mutants: place it beside the view
     again, or open it without the modal layer, and the page stays bright beside a sheet pushed left. */
  it("MUTANT: with a browser view open, the sheet centres in the whole window and holds the modal layer while it is up", () => {
    const store = withRects([{ x: 512, y: 40, width: 512, height: 728 }]);
    const view = render(
      <StoreContext.Provider value={store}>
        <Sheet title="Over the web" onClose={() => {}} width={420}>x</Sheet>
      </StoreContext.Provider>);
    const panel = screen.getByRole("dialog");
    expect(panel.style.position).toBe("");
    expect(panel.style.left).toBe("");
    expect(store.getState().modalLayers).toBe(1);
    view.unmount();
    expect(store.getState().modalLayers).toBe(0);
  });
});

/** `.panel` and `.page` declare `container-type: inline-size`. Layout containment makes such an
 *  element the containing block for `position: fixed` descendants AND — on `.panel`, which also sets
 *  `overflow: hidden` — a clipper. jsdom has no layout, so the geometry is unobservable here; what IS
 *  observable, and what the geometry depends on entirely, is that the backdrop is not a descendant of
 *  the pane that opened it. Drop the `createPortal` in Sheet.tsx and both of these fail. */
describe("Sheet escapes its opener's containment", () => {
  it("MUTANT: the backdrop mounts on document.body, not inside the pane that rendered it", () => {
    const { container } = render(
      <div className="panel">
        <div className="page">
          <Sheet title="Add an MCP server" onClose={() => {}} width={560}>x</Sheet>
        </div>
      </div>);
    const backdrop = document.querySelector(".sheet-backdrop")!;
    expect(backdrop).not.toBeNull();
    expect(backdrop.parentElement).toBe(document.body);
    expect(container.querySelector(".sheet-backdrop")).toBeNull();
    expect(container.querySelector(".page")!.contains(backdrop)).toBe(false);
  });

  it("the panel still rides inside that portalled backdrop", () => {
    render(
      <div className="panel">
        <Sheet title="Nested" onClose={() => {}} width={420}>x</Sheet>
      </div>);
    const panel = screen.getByRole("dialog");
    expect(panel.closest(".sheet-backdrop")).not.toBeNull();
    expect(panel.closest(".panel")).toBeNull(); // the whole point: no containment ancestor above it
  });
});

/** A popover a control in the panel opens is portalled to the body, outside the panel, and answers
 *  its own Escape — the icon picker in the New space sheet is the case. Both listen on window and
 *  the sheet was registered first, so the key that closed the picker closed the sheet under it too. */
describe("Escape, with a popover open over the sheet", () => {
  function Picker() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>Change icon</button>
        {open && createPortal(<div role="dialog" aria-label="Choose an icon"><input aria-label="Search icons" /></div>, document.body)}
      </>
    );
  }

  it("MUTANT: while a control's popup is open the key is the popup's — from the popup or from the control — and after, the sheet's", () => {
    const closed: string[] = [];
    render(<Sheet title="New space" onClose={() => closed.push("sheet")}><input aria-label="Name" /><Picker /></Sheet>);
    const search = screen.getByRole("textbox", { name: "Search icons" });
    expect(screen.getByRole("dialog", { name: "New space" }).contains(search)).toBe(false);
    search.focus();
    fireEvent.keyDown(search, { key: "Escape" });
    // Outside jsdom the picker's field may not have the keyboard yet; the trigger still says it is open.
    const trigger = screen.getByRole("button", { name: "Change icon" });
    trigger.focus();
    fireEvent.keyDown(trigger, { key: "Escape" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(closed).toEqual([]);
    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog", { name: "Choose an icon" })).toBeNull();
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(closed).toEqual(["sheet"]);
  });
});

describe("closing a sheet gives the keyboard back", () => {
  const outside = (tag: "button" | "textarea") => document.body.appendChild(document.createElement(tag));

  it("to the control that opened it, when the sheet still had it", () => {
    const opener = outside("button"); opener.focus();
    const { unmount } = render(<Sheet title="New space" onClose={() => {}}><input aria-label="Name" /></Sheet>);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Name" }));
    unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("MUTANT: but not away from something outside it that took the keyboard since — the session New space opened", () => {
    const opener = outside("button"); opener.focus();
    const composer = outside("textarea");
    const { unmount } = render(<Sheet title="New space" onClose={() => {}}><input aria-label="Name" /></Sheet>);
    composer.focus();
    unmount();
    expect(document.activeElement).toBe(composer);
    opener.remove(); composer.remove();
  });
});

describe("a close is the close icon, never a typed glyph", () => {
  it("draws the Sheet's close as the Icon, with its tooltip", () => {
    render(<Sheet title="New space" onClose={() => {}}>x</Sheet>);
    const close = screen.getByRole("button", { name: "Close" });
    expect(close.querySelector("svg")).not.toBeNull();
    expect(close.textContent).toBe("");
    expect(close.getAttribute("title")).toBe("Close (Esc)");
  });

  it("no button in the renderer is a typed ✕ or ×", () => {
    // Vite rewrites `import.meta.url` under jsdom, so the renderer is found from the cwd.
    const rel = "apps/desktop/src/renderer/src";
    let dir = process.cwd();
    while (!existsSync(join(dir, rel))) dir = dirname(dir);
    const root = join(dir, rel);
    const files = (readdirSync(root, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
    const typed = files.filter((f) => />\s*[✕×]\s*<\/button>/u.test(readFileSync(join(root, f), "utf8")));
    expect(typed).toEqual([]);
  });
});
