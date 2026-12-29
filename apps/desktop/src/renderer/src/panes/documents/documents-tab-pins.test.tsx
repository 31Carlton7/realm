import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { DocumentWorkspace, Environment } from "@realm/contracts";

vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {} }) }));
const revealed = vi.hoisted(() => [] as string[]);
vi.mock("../../components/file-menu", async (original) => ({
  ...(await original<typeof import("../../components/file-menu")>()),
  revealFile: (path: string) => { revealed.push(path); },
}));

import { Main } from "../../App";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, session } from "../../state/store.test-fakes";
import { setBrowserBridgesForTests } from "../browser/browser-client";
import { forgetAllKeptTyping, keepTyping } from "./kept-typing";
import { fakeBrowserBridges } from "../browser/browser-bridges.test-fakes";

/**
 * The Documents row as the owner asked for it (12-21): the Library a glyph alone, a hairline after it,
 * pinned files on its side of the hairline and still while the rest scroll, kept across a relaunch,
 * and a right-click menu on every file.
 */

const ENV: Environment = { id: "env-s1", spaceId: "s1", path: "/tmp/notes", branch: "main", kind: "primary", portBlockStart: 41000, createdAt: 0, updatedAt: 0 };
const WS: DocumentWorkspace = { id: "docs1", spaceId: "s1", environmentId: ENV.id, openPaths: ["plan.md", "notes.tex", "todo.md"], activePath: "plan.md", createdAt: 0, updatedAt: 0 };
const FILES = { docs1: { "plan.md": "# Plan\n", "notes.tex": "x", "todo.md": "- a\n" } };

async function mount(ws: DocumentWorkspace = WS, files: Record<string, string> = FILES.docs1) {
  const api = fakeApi({
    items: { s1: [
      item("i-lead", "s1", { kind: "session", refId: "lead", title: "Pricing page" }),
      item("i-docs", "s1", { kind: "documents", title: "Documents", refId: "docs1" }),
    ] },
    sessions: [session("lead", "s1", { title: "Pricing page", environmentId: ENV.id, cwd: ENV.path })],
    environments: { s1: [ENV] },
    documentWorkspaces: { docs1: ws },
    documentFiles: { docs1: { ...files } },
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  await store.getState().openInSidePane("lead", "i-docs");
  render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  const tabs = new Set([...ws.openPaths, ...(ws.pinnedPaths ?? [])]).size;
  await waitFor(() => expect(within(scroller()).getAllByRole("tab").length + within(anchored()).getAllByRole("tab").length).toBeGreaterThanOrEqual(tabs + 1));
  return api;
}
const scroller = () => screen.getByRole("tablist", { name: "Open documents" });
const anchored = () => screen.getByRole("tablist", { name: "Library and pinned documents" });
const names = (list: HTMLElement) => within(list).getAllByRole("tab").map((t) => t.textContent);
const menuOf = (title: string) => {
  fireEvent.contextMenu(screen.getByTitle(title).closest(".documents-tab")!);
  return within(screen.getByRole("menu", { name: `Tab ${title}` }));
};

const writeText = vi.fn(async () => {});
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setBrowserBridgesForTests(fakeBrowserBridges());
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  (window as unknown as { realm?: unknown }).realm = { ...(window as unknown as { realm?: object }).realm, files: { reveal: async () => true } };
  revealed.length = 0;
  writeText.mockClear();
});
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); forgetAllKeptTyping(); });

describe("the Documents row's Library", () => {
  it("is the book alone, in front or not, with a hairline after it", async () => {
    // THE MUTANT: the old "Library" label coming back while the Library is the page in front.
    await mount();
    const library = document.querySelector<HTMLElement>(".documents-home-tab")!;
    expect(library.textContent).toBe("");
    fireEvent.click(within(library).getByRole("button", { name: "Files" }));
    await waitFor(() => expect(library).toHaveAttribute("data-active"));
    expect(library.textContent).toBe("");
    expect(library.querySelector("svg")).not.toBeNull();
    expect(anchored().nextElementSibling).toHaveClass("documents-tabs-divider");
  });
});

describe("a file tab's menu", () => {
  it("hands the keyboard back past the tab when the pointer opened it, so no ring lands on the tab", async () => {
    /* The panel's own tabs' rule (pane-tabs.test.tsx), on the same code: a right-click focuses the
       tab's label, and a menu that gave the keyboard back to it on Escape had the browser ring it as
       keyboard focus. THE MUTANT: the Documents menu returning focus to what had it when it opened. */
    await mount();
    const field = document.body.appendChild(document.createElement("textarea"));
    for (const from of [field, null]) {
      if (from) from.focus(); else (document.activeElement as HTMLElement | null)?.blur();
      const tab = screen.getByTitle("todo.md").closest<HTMLElement>(".documents-tab")!;
      const label = within(tab).getByTitle("todo.md");
      fireEvent.pointerDown(label, { button: 2 });
      label.focus();
      fireEvent.contextMenu(label);
      expect(screen.getByRole("menu", { name: "Tab todo.md" })).toBeTruthy();
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab todo.md" })).toBeNull());
      expect(document.activeElement).not.toBe(label);
      if (from) expect(document.activeElement).toBe(field);
    }
    field.remove();
  });

  it("goes back to the tab when the keyboard opens it after an earlier click on a file tab", async () => {
    /* A click on a tab switches files and ends its press. THE MUTANT: the label's click leaving the
       press's `from` set, so a later menu key (a contextmenu with no pointerdown) read the stale one
       and Escape sent the keyboard to the body rather than back to the tab. */
    await mount();
    const tab = screen.getByTitle("todo.md").closest<HTMLElement>(".documents-tab")!;
    const label = within(tab).getByTitle("todo.md");
    fireEvent.pointerDown(label);
    fireEvent.click(label);
    label.focus();
    fireEvent.contextMenu(label);
    expect(screen.getByRole("menu", { name: "Tab todo.md" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu", { name: "Tab todo.md" })).toBeNull());
    expect(document.activeElement).toBe(label);
  });
});

describe("Show all tabs on the files", () => {
  it("leaves the keyboard on the file showing once closing files has taken its button away", async () => {
    // THE MUTANT: the file found by its label's title, which the tooltip layer holds blank while its tip is up.
    let width = 900;
    vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => width);
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(300);
    try {
      await mount();
      const plan = screen.getByTitle("plan.md");
      plan.title = "";
      const row = within(document.querySelector<HTMLElement>(".documents-tabs")!);
      fireEvent.click(row.getByRole("button", { name: "Show all tabs" }));
      width = 300;
      const list = screen.getByRole("listbox", { name: "Tabs" });
      fireEvent.keyDown(list, { key: "End" });
      fireEvent.keyDown(list, { key: "Delete" });
      await waitFor(() => expect(names(scroller())).toEqual(["plan", "notes"]));
      fireEvent.keyDown(list, { key: "Escape" });
      expect(row.queryByRole("button", { name: "Show all tabs" })).toBeNull();
      expect(plan).toHaveFocus();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("pinned files", () => {
  it("stand on the Library's side of the hairline, outside the scroller, and are still there after a relaunch", async () => {
    // THE MUTANTS: the pin drawn in the scroller, or never written to the strip's row.
    const api = await mount();
    fireEvent.click(menuOf("todo.md").getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(names(anchored())).toEqual(["", "todo"]));
    expect(names(scroller())).toEqual(["plan", "notes"]);
    expect(api.data.documentWorkspaces.docs1!.pinnedPaths).toEqual(["todo.md"]);
    cleanup();
    await mount(api.data.documentWorkspaces.docs1!);
    expect(names(anchored())).toEqual(["", "todo"]);
    expect(scroller().contains(screen.getByTitle("todo.md"))).toBe(false);
  });

  it("are left alone by Close others and Close to the right", async () => {
    // THE MUTANT: either close counting the pinned file among the others.
    const api = await mount({ ...WS, pinnedPaths: ["todo.md"] });
    fireEvent.click(menuOf("plan.md").getByRole("menuitem", { name: "Close to the right" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["plan.md", "todo.md"]));
    fireEvent.click(menuOf("plan.md").getByRole("menuitem", { name: "Pin" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.pinnedPaths).toEqual(["todo.md", "plan.md"]));
    expect(menuOf("plan.md").queryByRole("menuitem", { name: "Close others" })).toBeNull();
  });

  it("closes every other unpinned file on Close others, in one write", async () => {
    const api = await mount({ ...WS, pinnedPaths: ["todo.md"] });
    fireEvent.click(menuOf("notes.tex").getByRole("menuitem", { name: "Close others" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["notes.tex", "todo.md"]));
  });
});

describe("a file's menu in the row", () => {
  it("is Pin, the three closes, Show in Finder and Copy path, with no Duplicate", async () => {
    // THE MUTANT: a row missing, or Duplicate offered for a file that can only be open once.
    await mount();
    const rows = menuOf("plan.md").getAllByRole("menuitem").map((r) => r.textContent);
    expect(rows).toEqual(["Pin", "Close others", "Close to the right", "Close", expect.stringMatching(/^Show in /), "Copy path"]);
    fireEvent.keyDown(document, { key: "Escape" });
    // The last file has nothing to its right.
    expect(menuOf("todo.md").queryByRole("menuitem", { name: "Close to the right" })).toBeNull();
  });

  it("reveals and copies the file's path on disk through the app's own helpers", async () => {
    // THE MUTANTS: the relative path handed to Finder, or nothing copied.
    await mount();
    fireEvent.click(menuOf("notes.tex").getByRole("menuitem", { name: /^Show in / }));
    expect(revealed).toEqual(["/tmp/notes/notes.tex"]);
    fireEvent.click(menuOf("notes.tex").getByRole("menuitem", { name: "Copy path" }));
    expect(writeText).toHaveBeenCalledWith("/tmp/notes/notes.tex");
  });
});

/** What the reader typed into a file, as a pane gone and back finds it (kept-typing.ts): on the disk's
 *  text, a stale one (a conflict once the pane reads the file again), or a file deleted since. */
const hashOf = (text: string) => `h:${text.length}:${text}`;
function typed(path: string, text: string, onDisk: string | null) {
  keepTyping("docs1", { path, text, baseHash: onDisk === null ? "h:gone" : hashOf(onDisk), dirty: true, conflict: null, missing: false });
}
const typedStale = (path: string, text: string) =>
  keepTyping("docs1", { path, text, baseHash: "h:before", dirty: true, conflict: null, missing: false });
const front = () => document.querySelector(".documents-tab[data-active]")?.querySelector("button")?.getAttribute("title");

describe("Close others and Close to the right", () => {
  it("write a file's waiting typing before closing it, and leave a conflict open, from Close others", async () => {
    /* THE MUTANT: the bulk close dropping every buffer as one tab's Close does. The typing in todo.md
       was lost, and so was the reader's side of plan.md's conflict, in tabs nobody was looking at. */
    typed("todo.md", "- a\n- b\n", "- a\n");
    typedStale("plan.md", "# Plan, mine\n");
    const api = await mount();
    await waitFor(() => expect(screen.getByTitle("plan.md").querySelector("[aria-label='Needs attention']")).not.toBeNull());
    fireEvent.click(menuOf("notes.tex").getByRole("menuitem", { name: "Close others" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["plan.md", "notes.tex"]));
    expect(api.data.documentFiles.docs1!["todo.md"]).toBe("- a\n- b\n");
    // Nothing wrote over the file in conflict; its tab and the reader's text are still there.
    expect(api.data.documentFiles.docs1!["plan.md"]).toBe("# Plan\n");
    expect(api.calls).not.toContain("writeDocument:docs1:plan.md");
    expect(screen.getByTitle("plan.md")).toBeInTheDocument();
  });

  it("write a file's waiting typing and leave a file deleted under typing open, from Close to the right", async () => {
    // THE MUTANT: as above. gone.md was deleted under the reader's typing: only their Keep mine brings it back.
    typed("notes.tex", "x and y", "x");
    typed("gone.md", "# Gone, mine\n", null);
    const api = await mount();
    await waitFor(() => expect(screen.getByTitle("gone.md").querySelector("[aria-label='Needs attention']")).not.toBeNull());
    fireEvent.click(menuOf("plan.md").getByRole("menuitem", { name: "Close to the right" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["plan.md", "gone.md"]));
    expect(api.data.documentFiles.docs1!["notes.tex"]).toBe("x and y");
    expect(api.data.documentFiles.docs1!["gone.md"]).toBeUndefined();
    expect(screen.getByTitle("gone.md")).toBeInTheDocument();
  });

  it("bring the right-clicked file to the front when the one in front goes", async () => {
    /* THE MUTANT: the strip's first file left in front, plan.md here, which the reader did not ask
       for; with Close others the right-clicked file is the one they chose to keep. */
    const api = await mount({ ...WS, activePath: "todo.md" });
    fireEvent.click(menuOf("notes.tex").getByRole("menuitem", { name: "Close others" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["notes.tex"]));
    expect(api.data.documentWorkspaces.docs1!.activePath).toBe("notes.tex");
    expect(front()).toBe("notes.tex");
  });

  it("bring the right-clicked file to the front past a pin, from Close to the right", async () => {
    // THE MUTANT: as above; the pinned file, first on the strip, came to the front.
    const api = await mount({ ...WS, openPaths: ["notes.tex", "plan.md", "todo.md"], pinnedPaths: ["notes.tex"], activePath: "todo.md" });
    // The strip reads: notes (pinned) | plan, todo. From plan, todo is to the right, and in front.
    fireEvent.click(menuOf("plan.md").getByRole("menuitem", { name: "Close to the right" }));
    await waitFor(() => expect(api.data.documentWorkspaces.docs1!.openPaths).toEqual(["notes.tex", "plan.md"]));
    expect(api.data.documentWorkspaces.docs1!.activePath).toBe("plan.md");
    expect(front()).toBe("plan.md");
  });
});
