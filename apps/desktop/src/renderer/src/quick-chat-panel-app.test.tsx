import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { resetBootSplashForTests } from "./boot-splash";
import { fakeApi, type FakeApi, type FakeData } from "./state/store.test-fakes";

let api: FakeApi;
vi.mock("./state/live-api", () => ({ liveApi: () => api }));
vi.mock("./rpc/client", () => ({ rpc: () => ({ on: () => () => {}, onStatusChange: () => () => {}, call: async () => ({}) }) }));

import { QuickChatPanelApp } from "./QuickChatPanelApp";

/** Main, as the panel's page sees it: it can be asked to put the panel away, and says when it opened. */
function mount(overrides: FakeData = {}, { opening = true, blurDismisses }: { opening?: boolean | Promise<boolean>; blurDismisses?: () => Promise<boolean> } = {}) {
  api = fakeApi(overrides);
  const hide = vi.fn();
  const fit = vi.fn();
  let shown = () => {};
  let changed = () => {};
  let hidden = () => {};
  (window as any).realm = { surface: "quick-chat", quickChatPanel: {
    hide, fit, chatChanged: () => {}, opening: async () => await opening, blurDismisses,
    onShown: (cb: () => void) => { shown = cb; return () => {}; },
    onHidden: (cb: () => void) => { hidden = cb; return () => {}; },
    onChatChanged: (cb: () => void) => { changed = cb; return () => {}; },
  } };
  render(<QuickChatPanelApp />);
  return {
    hide, fit, shown: () => act(async () => { shown(); }), changed: () => act(async () => { changed(); }),
    /** Main's "shown" alone, without waiting on what the page does with it. */
    shownNow: () => shown(), hidden: () => act(async () => { hidden(); }),
  };
}

const made = () => api.calls.filter((c) => c.startsWith("startQuickChat:")).length;
const deleted = () => api.calls.filter((c) => c.startsWith("deleteSession:")).length;

afterEach(() => { cleanup(); delete (window as any).realm; delete document.documentElement.dataset.surface; });

describe("the quick chat panel's page", () => {
  it("draws the quick chat alone, with a chat ready, and says which surface it is", async () => {
    mount();
    expect(await screen.findByRole("dialog", { name: "Quick chat" })).toBeInTheDocument();
    expect(document.documentElement.dataset.surface).toBe("quick-chat");
    expect(document.querySelector(".app")).toBeNull();
    expect(made()).toBe(1);
  });

  it("makes one chat when main's first word arrives while it is still starting", async () => {
    const main = mount();
    await main.shown();
    await screen.findByRole("dialog", { name: "Quick chat" });
    await main.shown();
    await waitFor(() => expect(made()).toBe(1));
  });

  it("made ahead of the first press, starts no chat until it is opened", async () => {
    const main = mount({}, { opening: false });
    // Long enough for a page that does show at load to have made its chat (the first test's, ~10ms).
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(api.calls.some((c) => c.startsWith("listSpaces"))).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Quick chat" })).toBeNull();
    expect(made()).toBe(0);
    await main.shown();
    expect(await screen.findByRole("dialog", { name: "Quick chat" })).toBeInTheDocument();
    expect(made()).toBe(1);
  });

  it("Escape puts the panel away and deletes nothing, even an empty chat", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    fireEvent.keyDown(document.body, { key: "Escape" });
    // It narrows into its right end first, as ChatGPT's bar does, and then main hides the window.
    expect(document.documentElement.dataset.panelTween).toBe("out");
    expect(main.hide).not.toHaveBeenCalled();
    await waitFor(() => expect(main.hide).toHaveBeenCalledTimes(1));
    expect(deleted()).toBe(0);
    expect(screen.getByRole("dialog", { name: "Quick chat" })).toBeInTheDocument();
  });

  it("leaves Escape to whatever already used it", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    const used = (e: KeyboardEvent) => e.preventDefault();
    document.body.addEventListener("keydown", used);
    fireEvent.keyDown(document.body, { key: "Escape" });
    document.body.removeEventListener("keydown", used);
    await act(async () => {});
    expect(main.hide).not.toHaveBeenCalled();
    expect(deleted()).toBe(0);
  });

  it("is put away when its chat is deleted from its own bar", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    fireEvent.click(screen.getByRole("button", { name: "Close quick chat" }));
    await waitFor(() => expect(main.hide).toHaveBeenCalledTimes(1));
    expect(deleted()).toBe(1);
  });

  it("is put away when a window deleted the chat, and opens on a new one", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    api.data.settings["ui.quickChat"] = { sessionId: null, pos: null };
    await main.changed();
    await waitFor(() => expect(main.hide).toHaveBeenCalledTimes(1));
    await main.shown();
    expect(await screen.findByRole("dialog", { name: "Quick chat" })).toBeInTheDocument();
    expect(made()).toBe(2);
  });

  it("tells main how tall its shapes are, so the window is the bar until there is more", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    await waitFor(() => expect(main.fit).toHaveBeenCalled());
    expect(screen.getByRole("dialog", { name: "Quick chat" }).dataset.grown).toBeUndefined();
  });

  it("puts the empty bar away when the keyboard leaves it, and keeps one with something typed", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "half a question" } });
    fireEvent.blur(window);
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(main.hide).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "" } });
    fireEvent.blur(window);
    await waitFor(() => expect(main.hide).toHaveBeenCalledTimes(1));
    expect(deleted()).toBe(0);
  });

  it("keeps the empty bar up while a screenshot is framed over it, and still goes on a real dismissal", async () => {
    let capturing = true;
    const asked = vi.fn(async () => !capturing);
    const main = mount({}, { blurDismisses: asked });
    await screen.findByRole("dialog", { name: "Quick chat" });
    fireEvent.blur(window);
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(asked).toHaveBeenCalledTimes(1);
    expect(main.hide).not.toHaveBeenCalled();
    capturing = false;
    fireEvent.blur(window);
    await waitFor(() => expect(main.hide).toHaveBeenCalledTimes(1));
  });

  it("keeps the bar when the keyboard comes back before main has answered", async () => {
    let answer: (v: boolean) => void = () => {};
    const main = mount({}, { blurDismisses: () => new Promise((resolve) => { answer = resolve; }) });
    await screen.findByRole("dialog", { name: "Quick chat" });
    fireEvent.blur(window);
    fireEvent.focus(window);
    await act(async () => { answer(true); });
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(main.hide).not.toHaveBeenCalled();
  });

  it("stays up to say why, in a home with no space to run a chat in", async () => {
    const main = mount({ spaces: [] });
    expect(await screen.findByText("Make a space in Realm first. A quick chat runs in one.")).toBeInTheDocument();
    expect(main.hide).not.toHaveBeenCalled();
    expect(made()).toBe(0);
  });
});

describe("the panel page's boot mark", () => {
  /* The boot mark as index.html draws it, style and all: the page is loaded into a window main keeps
     hidden until the first open, and a mark left up there sweeps at the display's full rate unseen. */
  const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../index.html"), "utf8");
  const boot = () => document.getElementById("boot");
  const drawn = () => boot() !== null && getComputedStyle(boot()!).display !== "none";

  afterEach(() => { document.head.querySelector("style[data-boot]")?.remove(); boot()?.remove(); });
  const withBootMark = () => {
    resetBootSplashForTests();
    const style = document.createElement("style");
    style.dataset.boot = "";
    style.textContent = html.slice(html.indexOf("<style>") + 7, html.indexOf("</style>"));
    document.head.append(style);
    document.body.insertAdjacentHTML("afterbegin", html.slice(html.indexOf('<div id="boot"'), html.indexOf("</svg></div>") + 12));
  };

  it("is taken out of the layout in a page made ahead of the first press", async () => {
    withBootMark();
    mount({}, { opening: false });
    await waitFor(() => expect(drawn()).toBe(false));
  });

  it("is drawn again the moment the panel opens, and comes down once the chat is up", async () => {
    withBootMark();
    const main = mount({}, { opening: false });
    await waitFor(() => expect(drawn()).toBe(false));
    let drawnOnOpen = false;
    await act(async () => { await main.shown(); drawnOnOpen = drawn(); });
    expect(drawnOnOpen).toBe(true);
    await screen.findByRole("dialog", { name: "Quick chat" });
    expect(boot()?.hasAttribute("data-done")).toBe(true);
  });

  it("goes at once on an open quicker than its fade in, rather than flashing over the bar", async () => {
    withBootMark();
    const main = mount({}, { opening: false });
    await waitFor(() => expect(drawn()).toBe(false));
    // jsdom runs no animations: the opacity the mark's fade in holds during its delay, set by hand.
    boot()!.querySelector<SVGElement>(".boot-mark")!.style.opacity = "0";
    await main.shown();
    await screen.findByRole("dialog", { name: "Quick chat" });
    expect(boot()).toBeNull();
  });

  it("is never held in a panel opened before main said it was made ahead", async () => {
    withBootMark();
    let answer: (v: boolean) => void = () => {};
    const main = mount({}, { opening: new Promise((resolve) => { answer = resolve; }) });
    await main.shown();
    await act(async () => { answer(false); });
    expect(drawn()).toBe(true);
  });

  it("is left alone in a page loaded to be opened", async () => {
    withBootMark();
    mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    expect(boot()?.hasAttribute("data-held")).toBe(false);
  });
});

describe("the panel's way in", () => {
  const root = document.documentElement;
  /** The shapes are folded away: clipped to nothing past their right end and see-through, or at the very
   *  start of the way in. */
  const folded = () => root.dataset.panelTween !== undefined && root.style.getPropertyValue("--panel-reveal") === "0";
  const whole = () => root.dataset.panelTween === undefined && root.style.getPropertyValue("--panel-reveal") === "";
  const bar = () => document.querySelector(".quick-chat .composer-input");

  afterEach(() => { delete root.dataset.panelTween; root.style.removeProperty("--panel-reveal"); root.style.removeProperty("--panel-alpha"); });

  it("starts folded on the first open of a page made ahead, the moment the bar exists", async () => {
    const main = mount({}, { opening: false });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    let foldedWhenMade: boolean | null = null;
    const watch = new MutationObserver(() => { if (foldedWhenMade === null && bar()) foldedWhenMade = folded(); });
    watch.observe(document.body, { childList: true, subtree: true });
    await main.shown();
    await screen.findByRole("dialog", { name: "Quick chat" });
    watch.disconnect();
    expect(foldedWhenMade).toBe(true);
    await waitFor(() => expect(whole()).toBe(true));
  });

  it("starts folded again on an open after main hid the window without a way out", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    await waitFor(() => expect(whole()).toBe(true));
    await main.hidden();
    expect(folded()).toBe(true);
    // Folded as main's word arrives, before the chat is read again and the bar drawn.
    act(() => main.shownNow());
    expect(folded()).toBe(true);
    await waitFor(() => expect(whole()).toBe(true));
  });

  it("stays folded when main hides the window before the chat is up, and opens from folded after", async () => {
    const main = mount({}, { opening: false });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    const start = api.startQuickChat;
    let go: (() => void) | null = null;
    api.startQuickChat = (...args) => new Promise((resolve) => { go = () => resolve(start(...args)); });
    act(() => main.shownNow());
    await waitFor(() => expect(go).not.toBeNull());
    await main.hidden();
    await act(async () => { go!(); });
    await screen.findByRole("dialog", { name: "Quick chat" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(folded()).toBe(true);
    act(() => main.shownNow());
    expect(folded()).toBe(true);
    await waitFor(() => expect(whole()).toBe(true));
  });

  it("does not fold a bar that is already up when main says it opened again", async () => {
    const main = mount();
    await screen.findByRole("dialog", { name: "Quick chat" });
    await waitFor(() => expect(whole()).toBe(true));
    act(() => main.shownNow());
    expect(folded()).toBe(false);
  });

  it("ends whole, with no way in, under Reduce Motion", async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ matches: query.includes("reduced-motion"), addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    try {
      const main = mount({}, { opening: false });
      await main.shown();
      await screen.findByRole("dialog", { name: "Quick chat" });
      expect(whole()).toBe(true);
    } finally { window.matchMedia = matchMedia; }
  });

  it("is not left folded when the open fails", async () => {
    const main = mount({}, { opening: false });
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    api.startQuickChat = () => Promise.reject(new Error("the server went away"));
    await main.shown();
    await waitFor(() => expect(whole()).toBe(true));
  });
});
