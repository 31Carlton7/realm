import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* A WebContentsView and its page, as far as the factory touches them: enough to emit the page's
   events and watch what the view is told. */
class FakePage extends EventEmitter {
  destroyed = false;
  navigationHistory = { canGoBack: () => false, canGoForward: () => false, getActiveIndex: () => 0, getEntryAtIndex: () => null, removeEntryAtIndex: () => {} };
  getUserAgent() { return "Mozilla/5.0 Chrome/140.0.0.0 Electron/45.3.0 Safari/537.36"; }
  setUserAgent() {}
  setWindowOpenHandler() {}
  isDestroyed() { return this.destroyed; }
  isLoading() { return false; }
  getURL() { return "https://example.com/"; }
  getTitle() { return ""; }
  loadURL() { return Promise.resolve(); }
  getZoomFactor() { return 1; }
  isAudioMuted() { return false; }
  setAudioMuted() {}
  isCurrentlyAudible() { return false; }
  setBackgroundThrottling() {}
  isFocused() { return false; }
  focus() {}
  close() { this.destroyed = true; }
}
class FakeView {
  webContents = new FakePage();
  bounds = { x: 0, y: 0, width: 0, height: 0 };
  setBackgroundColor() {}
  setVisible() {}
  setBounds(r: typeof this.bounds) { this.bounds = r; }
  setBorderRadius() {}
  getBounds() { return this.bounds; }
}

vi.mock("electron", () => ({
  WebContentsView: FakeView,
  app: { userAgentFallback: "" },
  session: { fromPartition: () => ({ setUserAgent() {}, getUserAgent: () => "" }) },
  screen: {}, nativeImage: {},
}));
vi.mock("./text-context-menu", () => ({ attachTextContextMenu: () => {} }));
vi.mock("./capture-guard", () => ({ guardPanePermissions: () => {} }));

const { activationOf, electronViewFactory } = await import("./browser-pane");
const { BrowserPaneHost, LINK_SHOW_MS, LinkStatus } = await import("./browser-host");

describe("the link bubble and the page's view", () => {
  let shown: string[];
  let hides: number;
  let host: InstanceType<typeof BrowserPaneHost>;
  const pages = new Map<string, FakePage>();
  const rect = { x: 0, y: 0, width: 800, height: 500 };

  beforeEach(() => {
    vi.useFakeTimers();
    shown = []; hides = 0; pages.clear();
    const links = new LinkStatus<object>({ show: ({ text }) => { shown.push(text.head + text.tail); }, hide: () => { hides++; } }, () => 6);
    const win = { contentView: { addChildView() {}, removeChildView() {} }, isDestroyed: () => false, isFocusable: () => true };
    const factory = electronViewFactory(win as never, (id, wc) => { if (wc) pages.set(id, wc as unknown as FakePage); }, undefined, undefined, undefined, links as never);
    host = new BrowserPaneHost({ createView: factory, sendState: () => {}, scaleFactor: () => 2 });
    host.create("b1", "https://example.com/", null, "persist:browser");
    host.setBounds("b1", rect, 2, true);
  });
  afterEach(() => { vi.useRealTimers(); });

  const hover = (id: string, url: string) => {
    pages.get(id)!.emit("update-target-url", {}, url);
    vi.advanceTimersByTime(LINK_SHOW_MS);
  };

  it("names the link the page says is under the pointer", () => {
    hover("b1", "https://example.com/docs");
    expect(shown).toEqual(["example.com/docs"]);
  });

  it("goes the moment the view is hidden: another tab chosen, a page opened over the workspace, a drag", () => {
    hover("b1", "https://example.com/docs");
    host.setBounds("b1", rect, 2, false, true);
    expect(hides).toBe(1);
  });

  it("goes when the pane unmounts, and a pane that comes back shows nothing old", () => {
    hover("b1", "https://example.com/docs");
    host.retain("b1");
    expect(hides).toBe(1);
    host.create("b1", "https://example.com/", null, "persist:browser");
    host.setBounds("b1", rect, 2, true);
    vi.advanceTimersByTime(LINK_SHOW_MS * 4);
    expect(shown).toEqual(["example.com/docs"]);
  });

  it("goes when the page navigates away, and stays for a jump within the same page", () => {
    hover("b1", "https://example.com/docs");
    pages.get("b1")!.emit("did-start-navigation", { isMainFrame: true, isSameDocument: true, url: "https://example.com/#a" });
    expect(hides).toBe(0);
    pages.get("b1")!.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url: "https://example.com/docs" });
    expect(hides).toBe(1);
  });

  it("goes when the browser closes", () => {
    hover("b1", "https://example.com/docs");
    host.destroy("b1");
    expect(hides).toBe(1);
  });
});

describe("a press in the page", () => {
  const pane = () => {
    const pages = new Map<string, FakePage>();
    const sent: string[] = [];
    const win = {
      contentView: { addChildView() {}, removeChildView() {} }, isDestroyed: () => false, isFocusable: () => true,
      webContents: { send: (channel: string) => { sent.push(channel); } },
    };
    const factory = electronViewFactory(win as never, (id, wc) => { if (wc) pages.set(id, wc as unknown as FakePage); });
    const host = new BrowserPaneHost({ createView: factory, sendState: () => {}, scaleFactor: () => 2 });
    host.create("b1", "https://example.com/", null, "persist:browser");
    return { page: pages.get("b1")!, sent };
  };

  it("tells the window, whose own page never hears it, and nothing else the page hears does", () => {
    // THE MUTANTS: nothing sent, so a menu stays up over a clicked page; every input sent, so moving the pointer closes it.
    const { page, sent } = pane();
    for (const type of ["mouseMove", "mouseWheel", "keyDown", "mouseUp"]) page.emit("input-event", {}, { type });
    expect(sent).toEqual([]);
    page.emit("input-event", {}, { type: "mouseDown" });
    expect(sent).toEqual(["browser:page-pressed"]);
  });

  it("says nothing of an agent's press, which would close the menu the person has open", async () => {
    // THE MUTANT: `personPressed` left off.
    const { page, sent } = pane();
    const agent = activationOf(page as never)!;
    await agent.asAgent(async () => { page.emit("input-event", {}, { type: "mouseDown" }); });
    expect(sent).toEqual([]);
  });
});
