import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Environment, Project } from "@realm/contracts";
import { Main } from "../App";
import { StoreContext, createAppStore, useApp } from "../state/store";
import { fakeApi, item, session, space } from "../state/store.test-fakes";
import { lastReply, plainRow, sessionLink } from "./session-actions";
import { useItemContextMenu } from "./sidebar/ItemContextMenu";
import type { Block } from "../panes/session/transcript-model";

/**
 * A session's title opens its menu: Pin, Rename, Share, Copy, Move to project,
 * Fork, Archive and Delete, each built once in session-actions.tsx and shared with the sidebar row.
 */

const ENV_A = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const env = (id: string, path: string): Environment => ({ id, spaceId: "s1", path, branch: null, kind: "checkout", portBlockStart: null, createdAt: 0, updatedAt: 0 });
const project = (id: string, name: string, rootPath: string): Project => ({ id, spaceId: "s1", name, rootPath, defaultBranch: "main", createdAt: 0, updatedAt: 0 });

async function mount(opts: { started?: boolean; confirmDelete?: boolean } = {}) {
  const api = fakeApi({
    spaces: [space("s1", "p1", "Homework"), space("s2", "p1", "Errands")],
    items: { s1: [item("i-s", "s1", { kind: "session", refId: "se1", title: "Wants a yes" })] },
    sessions: [session("se1", "s1", { title: "Wants a yes", cwd: "/work/a", lastEventSeq: opts.started ? 4 : 0 })],
  });
  const store = createAppStore(api);
  await store.getState().boot();
  store.setState({
    projects: [project("pa", "Alpha", "/work/a"), project("pb", "Bravo", "/work/b")],
    environments: { ...store.getState().environments, [ENV_A]: env(ENV_A, "/work/a"), envB: env("envB", "/work/b") },
    ...(opts.confirmDelete === false ? { confirmDelete: false } : {}),
  });
  await store.getState().openItem("i-s", store.getState().focusedLeafId);
  render(<StoreContext.Provider value={store}><Main /></StoreContext.Provider>);
  const title = await screen.findByRole("button", { name: "Session menu for Wants a yes" });
  return { api, store, title };
}

/** Opens the menu once the last one has faded: a press on the title while one is leaving puts it away. */
const openMenu = async (title: HTMLElement) => {
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  fireEvent.click(title);
  return screen.findByRole("menu", { name: "Actions for Wants a yes" });
};
const rowNames = (menu: HTMLElement) =>
  [...menu.querySelectorAll<HTMLElement>("[role^=menuitem]")].map((r) => r.querySelector(".menu-label")?.textContent);

/** The session's sidebar row, opened the way the sidebar opens it. */
function RowMenu() {
  const it = useApp((s) => s.items.find((i) => i.id === "i-s"))!;
  const { onContextMenu, element } = useItemContextMenu(() => {});
  return <><button type="button" onContextMenu={onContextMenu(it)}>{`${it.title} row`}</button>{element}</>;
}

const writeText = vi.fn(async () => {});
beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});
afterEach(() => cleanup());

describe("the session title", () => {
  it("is one button with a chevron that opens the menu, lit while open", async () => {
    const { title } = await mount();
    expect(title).toHaveAttribute("aria-haspopup", "menu");
    expect(title).toHaveAttribute("aria-expanded", "false");
    expect(title.querySelector(".panel-title-text")).toHaveTextContent("Wants a yes");
    expect(title.querySelector(".panel-title-chevron")).not.toBeNull();
    const menu = await openMenu(title);
    expect(title).toHaveAttribute("aria-expanded", "true");
    expect(rowNames(menu)).toEqual(["Pin", "Rename", "Share", "Copy", "Mark as unread", "Move to project", "Move to section", "Fork", "Open in new window", "Archive", "Delete"]);
    expect(within(menu).getAllByRole("separator")).toHaveLength(4);
  });

  it("opens from the keyboard on Down", async () => {
    const { title } = await mount();
    fireEvent.keyDown(title, { key: "ArrowDown" });
    expect(await screen.findByRole("menu", { name: "Actions for Wants a yes" })).toBeInTheDocument();
  });

  it("leaves other panes' titles as click to rename", async () => {
    const { store } = await mount();
    store.setState({ items: [...store.getState().items, item("i-a", "s1", { kind: "artifact", refId: "a1", title: "notes.md" })] });
    await store.getState().openItem("i-a", store.getState().focusedLeafId);
    expect(await screen.findByRole("button", { name: "Rename notes.md" })).not.toHaveAttribute("aria-haspopup");
  });
});

describe("its letters", () => {
  it("P pins, A archives, and the letters show on their rows", async () => {
    const { store, title } = await mount();
    let menu = await openMenu(title);
    expect(within(menu).getByRole("menuitem", { name: /Pin/ })).toHaveAttribute("aria-keyshortcuts", "P");
    fireEvent.keyDown(menu, { key: "p" });
    await waitFor(() => expect(store.getState().items.find((i) => i.id === "i-s")?.pinned).toBe(true));
    menu = await openMenu(title);
    fireEvent.keyDown(menu, { key: "a" });
    await waitFor(() => expect(store.getState().items.find((i) => i.id === "i-s")?.archived).toBe(true));
  });

  it("R starts the inline rename", async () => {
    const { title } = await mount();
    fireEvent.keyDown(await openMenu(title), { key: "r" });
    expect(await screen.findByRole("textbox", { name: "Rename Wants a yes" })).toBeInTheDocument();
  });

  it("does nothing with a modifier held or while composing", async () => {
    const { store, title } = await mount();
    const menu = await openMenu(title);
    fireEvent.keyDown(menu, { key: "p", metaKey: true });
    fireEvent.keyDown(menu, { key: "P", shiftKey: true });
    fireEvent.keyDown(menu, { key: "p", isComposing: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(store.getState().items.find((i) => i.id === "i-s")?.pinned).toBe(false);
  });

  it("are this menu's only: in the ⋯ menu R type-selects Rename and runs nothing", async () => {
    await mount();
    fireEvent.click(screen.getByRole("button", { name: "Pane menu for Wants a yes" }));
    const menu = await screen.findByRole("menu", { name: "Actions for Wants a yes" });
    fireEvent.keyDown(menu, { key: "r" });
    expect(document.activeElement?.textContent).toContain("Rename");
    expect(screen.queryByRole("textbox", { name: "Rename Wants a yes" })).toBeNull();
  });

  it("go to the rename field, not the menu, while renaming", async () => {
    const { store, title } = await mount();
    fireEvent.keyDown(await openMenu(title), { key: "r" });
    const input = await screen.findByRole("textbox", { name: "Rename Wants a yes" });
    fireEvent.keyDown(input, { key: "a" });
    expect(store.getState().items.find((i) => i.id === "i-s")?.archived).toBe(false);
  });
});

describe("its rows", () => {
  it("Delete asks twice, then deletes as the sidebar does", async () => {
    const { api, title } = await mount();
    const menu = await openMenu(title);
    const del = within(menu).getByRole("menuitem", { name: /Delete/ });
    expect(del).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(del);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Really delete\?/ }));
    await waitFor(() => expect(api.calls).toContain("deleteItem:i-s"));
  });

  it("Share and Fork wait until the session has run, and say why", async () => {
    const { title } = await mount();
    const menu = await openMenu(title);
    const share = within(menu).getByRole("menuitem", { name: /Share/ });
    expect(share).toBeDisabled();
    expect(share).toHaveAttribute("title", "Nothing to share until the session has run");
    expect(within(menu).getByRole("menuitem", { name: /Fork/ })).toHaveAttribute("title", "Fork once the session has run");
  });

  it("Mark as unread waits until the session has said two things, then puts its dot up and offers Mark as read", async () => {
    const quiet = await mount();
    const off = within(await openMenu(quiet.title)).getByRole("menuitem", { name: /Mark as unread/ });
    expect(off).toBeDisabled();
    expect(off).toHaveAttribute("aria-keyshortcuts", "U");
    cleanup();
    const { api, store, title } = await mount({ started: true });
    store.setState({ sessions: { se1: { ...store.getState().sessions["se1"]!, seenSeq: 4 } } });
    fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Mark as unread/ }));
    await waitFor(() => expect(api.calls).toContain("markSessionUnread:se1"));
    expect(store.getState().sessions["se1"]).toMatchObject({ seenSeq: 3, lastEventSeq: 4 });
    expect(within(await openMenu(title)).getByRole("menuitem", { name: /Mark as read/ })).toBeEnabled();
  });

  it("Fork makes a fork of the session as it stands", async () => {
    const { api, title } = await mount({ started: true });
    fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Fork/ }));
    await waitFor(() => expect(api.calls).toContain("forkSessionNow:se1"));
  });

  it("Share prints the chat's print form and hands main its name", async () => {
    const share = vi.fn(async () => ({ ok: true as const, path: "/tmp/x/Wants a yes.pdf", via: "menu" as const }));
    const realm = window.realm;
    window.realm = { ...realm, shareSessionPdf: share };
    try {
      const { title } = await mount({ started: true });
      fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Share/ }));
      await waitFor(() => expect(share).toHaveBeenCalled());
      const [name, html] = share.mock.calls[0] as unknown as [string, string];
      expect(name).toBe("Wants a yes");
      expect(html).not.toContain("<script");
      expect(html).toContain(`data-theme="light"`);
    } finally {
      window.realm = realm;
    }
  });

  it("a print that ends after its menu was closed leaves the menu opened since alone", async () => {
    let finish!: (v: { ok: true; path: string; via: "menu" }) => void;
    const share = vi.fn(() => new Promise<{ ok: true; path: string; via: "menu" }>((r) => { finish = r; }));
    const realm = window.realm;
    window.realm = { ...realm, shareSessionPdf: share };
    try {
      const { title } = await mount({ started: true });
      fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Share/ }));
      await waitFor(() => expect(share).toHaveBeenCalled());
      fireEvent.click(title);
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await openMenu(title);
      await act(async () => { finish({ ok: true, path: "/tmp/x/Wants a yes.pdf", via: "menu" }); });
      expect(screen.getByRole("menu")).toBeTruthy();
    } finally {
      window.realm = realm;
    }
  });

  it("Copy puts the link and the folder on the clipboard, and turns off what has nothing to copy", async () => {
    const { title } = await mount();
    let menu = await openMenu(title);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Copy/ }));
    let sub = await screen.findByRole("menu", { name: "Copy" });
    expect(within(sub).getByRole("menuitem", { name: "Last reply" })).toBeDisabled();
    expect(within(sub).getByRole("menuitem", { name: "Conversation as Markdown" })).toBeDisabled();
    fireEvent.click(within(sub).getByRole("menuitem", { name: "Session link" }));
    expect(writeText).toHaveBeenLastCalledWith("realm://session/se1");
    menu = await openMenu(title);
    fireEvent.click(within(menu).getByRole("menuitem", { name: /Copy/ }));
    sub = await screen.findByRole("menu", { name: "Copy" });
    fireEvent.click(within(sub).getByRole("menuitem", { name: "Folder path" }));
    expect(writeText).toHaveBeenLastCalledWith("/work/a");
  });

  it("Move to project ticks the checkout it is in and moves an unstarted session outright", async () => {
    const { api, title } = await mount();
    fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Move to project/ }));
    const sub = await screen.findByRole("menu", { name: "Move to project" });
    expect(within(sub).getByRole("menuitemcheckbox", { name: "Alpha" })).toHaveAttribute("aria-checked", "true");
    expect(within(sub).getByRole("menuitem", { name: "Errands" })).toBeInTheDocument();
    fireEvent.click(within(sub).getByRole("menuitemcheckbox", { name: "Bravo" }));
    await waitFor(() => expect(api.calls).toContain("setSessionEnvironment:se1=envB"));
  });

  it("Move to project makes the checkout of a project nothing has run in, then moves there", async () => {
    const { api, store, title } = await mount();
    const charlie = await api.createProject("s1", "Charlie", "/work/c");
    act(() => store.setState({ projects: [...store.getState().projects, charlie] }));
    fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Move to project/ }));
    const row = within(await screen.findByRole("menu", { name: "Move to project" })).getByRole("menuitemcheckbox", { name: "Charlie" });
    expect(row).toBeEnabled();
    fireEvent.click(row);
    await waitFor(() => expect(store.getState().sessions.se1?.cwd).toBe("/work/c"));
    expect(api.calls).toContain(`projectCheckout:${charlie.id}`);
  });

  it("Move to project goes through the Move sheet once the session has run", async () => {
    const { store, title } = await mount({ started: true });
    fireEvent.click(within(await openMenu(title)).getByRole("menuitem", { name: /Move to project/ }));
    fireEvent.click(within(await screen.findByRole("menu", { name: "Move to project" })).getByRole("menuitemcheckbox", { name: "Bravo" }));
    await waitFor(() => expect(store.getState().sheet).toEqual({ kind: "move-session", sessionId: "se1", to: { kind: "environment", environmentId: "envB" } }));
  });
});

describe("the sidebar row's menu", () => {
  it("pins through the same row, drawn without its glyph or letter", async () => {
    const { store } = await mount();
    render(<StoreContext.Provider value={store}><RowMenu /></StoreContext.Provider>);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Wants a yes row" }));
    const menu = await screen.findByRole("menu", { name: "Actions for Wants a yes" });
    const pin = within(menu).getByRole("menuitem", { name: "Pin" });
    expect(pin).not.toHaveAttribute("aria-keyshortcuts");
    fireEvent.click(pin);
    await waitFor(() => expect(store.getState().items.find((i) => i.id === "i-s")?.pinned).toBe(true));
  });

  it("plainRow drops a row's glyph and letter and keeps what it does", () => {
    const onSelect = () => {};
    expect(plainRow({ label: "Pin", letter: "P", icon: "x", onSelect })).toEqual({ label: "Pin", letter: undefined, icon: undefined, onSelect });
  });
});

describe("what Copy reads", () => {
  const user = (text: string): Block => ({ kind: "user", text, ts: 0 } as Block);
  const said = (text: string): Block => ({ kind: "assistant", messageId: text, text, streaming: false, ts: 0 });
  it("the last reply is every answer after the last prompt", () => {
    expect(lastReply([user("a"), said("old"), user("b"), said("one"), said("two")])).toBe("one\n\ntwo");
    expect(lastReply([user("a")])).toBe("");
  });
  it("the session link is Realm's own", () => {
    expect(sessionLink("se1")).toBe("realm://session/se1");
  });
});
