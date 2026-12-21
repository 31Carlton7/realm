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
import { fakeBrowserBridges } from "../browser/browser-bridges.test-fakes";

/**
 * The Documents row as the owner asked for it (12-21): the Library a glyph alone, a hairline after it,
 * pinned files on its side of the hairline and still while the rest scroll, kept across a relaunch,
 * and a right-click menu on every file.
 */

const ENV: Environment = { id: "env-s1", spaceId: "s1", path: "/tmp/notes", branch: "main", kind: "primary", portBlockStart: 41000, createdAt: 0, updatedAt: 0 };
const WS: DocumentWorkspace = { id: "docs1", spaceId: "s1", environmentId: ENV.id, openPaths: ["plan.md", "notes.tex", "todo.md"], activePath: "plan.md", createdAt: 0, updatedAt: 0 };
const FILES = { docs1: { "plan.md": "# Plan\n", "notes.tex": "x", "todo.md": "- a\n" } };

async function mount(ws: DocumentWorkspace = WS) {
  const api = fakeApi({
    items: { s1: [
      item("i-lead", "s1", { kind: "session", refId: "lead", title: "Pricing page" }),
      item("i-docs", "s1", { kind: "documents", title: "Documents", refId: "docs1" }),
    ] },
    sessions: [session("lead", "s1", { title: "Pricing page", environmentId: ENV.id, cwd: ENV.path })],
    environments: { s1: [ENV] },
    documentWorkspaces: { docs1: ws },
    documentFiles: FILES,
  });
  const store = createAppStore(api);
  await store.getState().boot();
  await store.getState().openItem("i-lead");
  await store.getState().openInSidePane("lead", "i-docs");
  render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  await waitFor(() => expect(within(scroller()).getAllByRole("tab").length + within(anchored()).getAllByRole("tab").length).toBe(4));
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
afterEach(() => { cleanup(); setBrowserBridgesForTests(null); vi.unstubAllGlobals(); });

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
