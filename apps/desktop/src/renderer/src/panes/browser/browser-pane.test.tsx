import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import type { BlockedDownload, Browser, BrowserAnnotateResult, BrowserDownloadResult, BrowserFindResult, BrowserHistoryPage, BrowserMenuState, BrowserPickedElement, BrowserScreenshotSaved, DesignAsk, DesignCompare, DesignReread, BrowserSignInShare, PasskeyNotice, PasswordPaneEvent, PasswordSaveOffer } from "@realm/contracts";
const rpcCalls = vi.hoisted(() => [] as { method: string; params: unknown }[]);
/** A refusal the next designAsk throws, as the server's is when a turn is already running. */
const designAskRefusal = vi.hoisted(() => ({ message: null as string | null }));
vi.mock("../../rpc/client", () => ({ rpc: () => ({ on: () => () => {}, call: async (method: string, params: unknown) => {
  rpcCalls.push({ method, params });
  if (method === "browsers.designAsk" && designAskRefusal.message) throw new Error(designAskRefusal.message);
  return method === "browsers.designRuns" || method === "browsers.designVersions" ? [] : {};
} }) }));
import { BrowserPane, SUGGEST_DEBOUNCE_MS } from "./BrowserPane";
import { Toasts } from "../../components/Toasts";
import { setBrowserBridgesForTests, type BrowserBridges, type BrowserHostBridge, type BrowserServerBridge } from "./browser-client";
import { persistBrowserPages } from "./persist-pages";
import { framesKey, linkFrame, resetFrames } from "./design/design-frames";
import { forgetIncognitoForTests, openedIncognito } from "./incognito";

/** Savers started by the tests that check what a page saves; stopped after each test. */
const pageSavers: (() => void)[] = [];
import { shouldShowView, isRealmItemDrag } from "./view-sync";
import { StoreContext, createAppStore } from "../../state/store";
import { fakeApi, item, space } from "../../state/store.test-fakes";
import { gridPreset } from "@realm/contracts";

type StateMsg = BrowserViewState;

/**
 * `ready`: whether main's first word about a view with a page is that the page is up — what an adopted
 * view on a loaded page says, and what every test not about loading wants. False leaves the view
 * where a new one starts, on its way, until the test says otherwise.
 */
function fakeBridges(row: Partial<Browser> = {}, { ready = true }: { ready?: boolean } = {}) {
  const r: Browser = { id: "b1", spaceId: "s1", url: "", title: "Browser", favicon: "", incognito: false, createdAt: 0, updatedAt: 0, ...row };
  const calls: string[] = [];
  const bounds: { id: string; rect: DOMRectReadOnly | { x: number; y: number; width: number; height: number }; dpr: number; visible: boolean }[] = [];
  const updates: Record<string, unknown>[] = [];
  /** The corners main was asked to round the native view to. */
  const radii: { id: string; radius: number }[] = [];
  const cbs = new Set<(s: StateMsg) => void>();
  const blockedCbs = new Set<(m: { browserId: string; blocked: BlockedDownload }) => void>();
  const passkeyCbs = new Set<(m: PasskeyNotice) => void>();
  const passwordCbs = new Set<(m: PasswordPaneEvent) => void>();
  const foundCbs = new Set<(m: BrowserFindResult) => void>();
  const findRequestCbs = new Set<(m: { browserId: string }) => void>();
  const devtoolsCbs = new Set<(m: { browserId: string; open: boolean }) => void>();
  /** Main's DevTools for b1, as `DevToolsDock` keeps them, and the rects the pane gave their view. */
  let devtoolsOpen = false;
  const devtoolsBounds: { id: string; rect: { x: number; y: number; width: number; height: number }; visible: boolean }[] = [];
  /** What the next ⋯ menu is built from. */
  let menuState: BrowserMenuState = { zoom: 1, canZoomIn: true, canZoomOut: true, back: [], forward: [], blocked: [], saved: [], shareTargets: [], incognito: false, defaultBrowser: null };
  let screenshotDir: string | null = "/tmp/space/screenshots";
  let screenshotResult: BrowserScreenshotSaved = { ok: true, path: "/tmp/space/screenshots/example.com-2026-10-01T19-30-05.png", name: "example.com-2026-10-01T19-30-05.png", size: 2048 };
  let cleared = true;
  /** What main answers "Share this site's sign-in with" with. */
  let shareResult: BrowserSignInShare = { ok: true, profileName: "School", host: "example.com", copied: 3 };
  /** History the server answers `suggest` with; `holdSuggest` makes each answer wait to be released. */
  let history: BrowserHistoryPage[] = [];
  /** What `recent` answers: the profile's last pages, newest first, as the server ranks them. */
  let recentPages: BrowserHistoryPage[] = [];
  let holdSuggest = false;
  const heldSuggest: { query: string; release: () => void }[] = [];
  let allowlist: string[] | null = null;
  let downloadDir: string | null = "/tmp/proj/downloads";
  let saveResult: BrowserDownloadResult = { ok: true, name: "week-3.pdf", bytes: 2048, relPath: "downloads/week-3.pdf" };
  /** The armed pick's resolver — the real bridge stays pending until the user clicks in the view. */
  let pickResolve: ((el: BrowserPickedElement | null) => void) | null = null;
  let askResolve: ((a: DesignAsk | null) => void) | null = null;
  let compareResolve: ((left: boolean) => void) | null = null;
  const compares: (DesignCompare | null)[] = [];
  /** What the page reads for an element again after a dropped edit (`designInspect`). */
  let reread: DesignReread | null = null;
  /** The armed annotation's resolver — pending until the user presses Send in the page's toolbar. */
  let annotateResolve: ((r: BrowserAnnotateResult) => void) | null = null;
  const host: BrowserHostBridge = {
    create: async (id, url, list) => {
      calls.push(`create:${id}:${url}:${JSON.stringify(list)}`);
      // Main answers a create with the view's state, as `BrowserPaneHost.create` does.
      if (url !== "") emitState({ id, url, ready, loading: !ready });
    },
    destroy: async (id) => { calls.push(`destroy:${id}`); },
    retain: async (id) => { calls.push(`retain:${id}`); },
    navigate: async (id, input) => { calls.push(`navigate:${id}:${input}`); return input.trim() === "" ? null : `https://${input}`; },
    nav: async (id, a) => { calls.push(`nav:${id}:${a}`); },
    search: async (id, q) => { calls.push(`search:${id}:${q}`); return `https://www.google.com/search?q=${encodeURIComponent(q)}`; },
    historyMenu: async (id, dir, at) => { calls.push(`historyMenu:${id}:${dir}:${Math.round(at.x)},${Math.round(at.y)}`); },
    setAllowlist: async () => {},
    setBounds: (id, rect, dpr, visible) => { bounds.push({ id, rect, dpr, visible }); },
    setRadius: (id, radius) => { radii.push({ id, radius }); },
    onState: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
    pickElement: (id, _accent, _theme, _model, selected) => { calls.push(selected?.length ? `pick:${id}:${JSON.stringify(selected)}` : `pick:${id}`); return new Promise((resolve) => { pickResolve = resolve; }); },
    cancelPick: async (id) => { calls.push(`cancel-pick:${id}`); pickResolve?.(null); pickResolve = null; },
    setDesignPending: async () => {},
    setDesignDots: async (id, selectors) => { calls.push(`design-dots:${id}:${JSON.stringify(selectors)}`); },
    waitDesignAsk: (id) => { calls.push(`wait-ask:${id}`); return new Promise((resolve) => { askResolve = resolve; }); },
    designEdit: async (id, selector, edits) => { calls.push(`design-edit:${id}:${selector}:${JSON.stringify(edits)}`); return true; },
    designInspect: async (id, selector) => { calls.push(`design-inspect:${id}:${selector}`); return reread; },
    setDesignCompare: async (_id, compare) => { compares.push(compare); },
    waitDesignCompare: () => new Promise((resolve) => { compareResolve = resolve; }),
    annotate: (id, accent, dir) => { calls.push(`annotate:${id}:${dir}`); return new Promise((resolve) => { annotateResolve = resolve; }); },
    cancelAnnotate: async (id) => { calls.push(`cancel-annotate:${id}`); annotateResolve?.({ outcome: "closed" }); annotateResolve = null; },
    setAccent: (accent) => { calls.push(`set-accent:${accent}`); },
    blockedDownloads: async () => [],
    saveDownload: async (id, blockedId, dir) => { calls.push(`save:${id}:${blockedId}:${dir}`); return saveResult; },
    dismissDownload: async (id, blockedId) => { calls.push(`dismiss:${id}:${blockedId}`); },
    onDownloadBlocked: (cb) => { blockedCbs.add(cb); return () => blockedCbs.delete(cb); },
    onPasskey: (cb) => { passkeyCbs.add(cb); return () => passkeyCbs.delete(cb); },
    onPassword: (cb) => { passwordCbs.add(cb); return () => passwordCbs.delete(cb); },
    answerPasswordOffer: async (id, offerId, answer) => { calls.push(`password:${id}:${offerId}:${answer}`); return true; },
    menuState: async (id) => { calls.push(`menu-state:${id}`); return menuState; },
    goToIndex: async (id, index) => { calls.push(`go-to-index:${id}:${index}`); },
    find: async (id, query, step) => { calls.push(`find:${id}:${query}:${step}`); },
    stopFind: async (id) => { calls.push(`stop-find:${id}`); },
    onFound: (cb) => { foundCbs.add(cb); return () => foundCbs.delete(cb); },
    onFindRequest: (cb) => { findRequestCbs.add(cb); return () => findRequestCbs.delete(cb); },
    devtools: async (id, action) => {
      calls.push(`devtools:${id}:${action}`);
      if (action !== "state") devtoolsOpen = action === "open" || (action === "toggle" && !devtoolsOpen);
      return devtoolsOpen;
    },
    setDevToolsBounds: (id, rect, _dpr, visible) => { devtoolsBounds.push({ id, rect, visible }); },
    onDevTools: (cb) => { devtoolsCbs.add(cb); return () => devtoolsCbs.delete(cb); },
    zoom: async (id, step) => { calls.push(`zoom:${id}:${step}`); return 1; },
    print: async (id) => { calls.push(`print:${id}`); },
    openExternal: async (id) => { calls.push(`open-external:${id}`); return true; },
    setMuted: async (id, muted) => { calls.push(`set-muted:${id}:${muted}`); },
    setDevice: async (id, preset) => { calls.push(`set-device:${id}:${preset}`); },
    screenshot: async (id, dir) => { calls.push(`screenshot:${id}:${dir}`); return screenshotResult; },
    still: async (id) => { calls.push(`still:${id}`); return "data:image/jpeg;base64,c3RpbGw="; },
    clearData: async (id) => { calls.push(`clear-data:${id}`); return { cleared, profileId: cleared ? "p1" : null }; },
    shareSignIn: async (id, to) => { calls.push(`share-signin:${id}:${to}`); return shareResult; },
    reveal: async (path) => { calls.push(`reveal:${path}`); return !path.includes("/gone/"); },
  };
  const server: BrowserServerBridge = {
    get: async () => r,
    update: async (id, patch) => { updates.push({ id, ...patch }); },
    allowlist: async () => allowlist,
    downloadDir: async () => downloadDir,
    screenshotDir: async (spaceId) => { calls.push(`screenshot-dir:${spaceId}`); return screenshotDir; },
    suggest: (spaceId, query) => {
      calls.push(`suggest:${spaceId}:${query}`);
      const answer = history.filter((h) => `${h.url} ${h.title}`.toLowerCase().includes(query.toLowerCase()));
      if (!holdSuggest) return Promise.resolve(answer);
      return new Promise((resolve) => { heldSuggest.push({ query, release: () => resolve(answer) }); });
    },
    recent: async (spaceId) => { calls.push(`recent:${spaceId}`); return recentPages; },
    clearHistory: async (profileId) => { calls.push(`clear-history:${profileId}`); },
  };
  /** A page that is up unless the test says otherwise: no error, and something to show. */
  function emitState(s: Partial<StateMsg>) {
    const full: StateMsg = { id: "b1", url: "", title: "", loading: false, canGoBack: false, canGoForward: false, device: null, favicon: null, error: null, ready: true, audible: false, muted: false, ...s };
    for (const cb of cbs) cb(full);
  }
  const bridges: BrowserBridges = { host, server };
  return {
    bridges, calls, bounds, updates, radii,
    setAllowlist: (l: string[] | null) => { allowlist = l; },
    setDownloadDir: (d: string | null) => { downloadDir = d; },
    setSaveResult: (r: BrowserDownloadResult) => { saveResult = r; },
    settlePick: (el: BrowserPickedElement | null) => { pickResolve?.(el); pickResolve = null; },
    ask: (a: DesignAsk | null) => { askResolve?.(a); askResolve = null; },
    compares,
    /** Escape in the page took Compare away (true), or the page went (false). */
    compareLeft: (left: boolean) => { compareResolve?.(left); compareResolve = null; },
    setReread: (r: DesignReread | null) => { reread = r; },
    settleAnnotate: (r: BrowserAnnotateResult) => { annotateResolve?.(r); annotateResolve = null; },
    setMenuState: (m: Partial<BrowserMenuState>) => { menuState = { ...menuState, ...m }; },
    setScreenshotDir: (d: string | null) => { screenshotDir = d; },
    setScreenshotResult: (r: BrowserScreenshotSaved) => { screenshotResult = r; },
    setCleared: (c: boolean) => { cleared = c; },
    setShareResult: (r: BrowserSignInShare) => { shareResult = r; },
    found: (m: Partial<BrowserFindResult>) => {
      const full: BrowserFindResult = { browserId: "b1", activeMatchOrdinal: 1, matches: 1, finalUpdate: true, ...m };
      for (const cb of foundCbs) cb(full);
    },
    requestFind: (browserId = "b1") => { for (const cb of findRequestCbs) cb({ browserId }); },
    devtoolsBounds,
    /** DevTools opened or closed in main by something this pane did not press: ⌥⌘I in the page, Inspect Element. */
    devtoolsChanged: (open: boolean, browserId = "b1") => { if (browserId === "b1") devtoolsOpen = open; for (const cb of devtoolsCbs) cb({ browserId, open }); },
    setDevToolsOpen: (open: boolean) => { devtoolsOpen = open; },
    setHistory: (h: BrowserHistoryPage[]) => { history = h; },
    setRecent: (p: BrowserHistoryPage[]) => { recentPages = p; },
    holdSuggestions: () => { holdSuggest = true; },
    heldSuggest,
    blockDownload: (blocked: BlockedDownload, browserId = "b1") => {
      for (const cb of blockedCbs) cb({ browserId, blocked });
    },
    refusePasskey: (notice: Partial<PasskeyNotice> = {}) => {
      const full: PasskeyNotice = { browserId: "b1", rpId: "github.com", kind: "get", refused: "none", ...notice };
      for (const cb of passkeyCbs) cb(full);
    },
    password: (m: PasswordPaneEvent) => { for (const cb of passwordCbs) cb(m); },
    emit: (s: Partial<StateMsg>) => {
      emitState(s);
    },
  };
}

const state = (s: Partial<StateMsg>) => s;
/** A favicon as main hands one over: the picture itself, a 16px ICO's first bytes, in a data: URL. */
const ICON = "data:image/x-icon;base64,AAABAAEAEBAAAAEAIABoBAAAFgAAACgAAAAQ";
const browserItem = () => item("i1", "s1", { kind: "browser", refId: "b1", title: "Browser" });

/** Press something that opens a menu, and wait out a menu over a page: the page's still is taken, the
 *  view steps aside on the next frame, and only then is the menu placed and shown. Each step is its
 *  own render, so each gets its own `act`. */
async function openOver(trigger: HTMLElement) {
  await act(async () => { fireEvent.click(trigger); await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
}
/** Press a pane's ⋯ (the last one drawn, by default) and click the row named `name` in Realm's menu. */
async function pickFromMore(name: string, more = screen.getAllByRole("button", { name: "More" }).at(-1)!) {
  await openOver(more);
  const row = [...screen.getByRole("menu", { name: "More" }).querySelectorAll<HTMLButtonElement>("button")]
    .find((b) => b.querySelector(".menu-label")?.textContent === name);
  expect(row, name).toBeTruthy();
  await act(async () => { fireEvent.click(row!); await vi.advanceTimersByTimeAsync(200); });
}
/** The chrome's only popup is ⋯, whose menu is Realm's and keeps clear of the page. */
const popupsIn = (root: ParentNode) => [...root.querySelectorAll(".browser-chrome [aria-haspopup]")].map((b) => b.getAttribute("aria-label"));

/**
 * What a pane test needs before it can render, in one place: fake timers (and frames) for the bounds
 * sync and the persist debounce, a stub ResizeObserver (jsdom has none), and a fixed rect — jsdom has no layout, so
 * without one the bounds sync reports zeros and `shouldShowView` is exercised against nothing.
 */
function paneTestEnv(): void {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 10, y: 40, width: 600, height: 400, top: 40, left: 10, right: 610, bottom: 440, toJSON: () => ({}) } as DOMRect);
  });
  afterEach(() => {
    for (const stop of pageSavers.splice(0)) stop();
    setBrowserBridgesForTests(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
}

/** Flush the mount's async row/allowlist fetch + create, then the frame the bounds sync rides. */
async function settle() {
  await act(async () => { await vi.advanceTimersByTimeAsync(20); });
}

describe("BrowserPane", () => {
  paneTestEnv();

  it("chrome is inline-only: back/forward/reload buttons and an address input, nothing with a popup", async () => {
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    const { container } = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(screen.getByLabelText("Back")).toBeDisabled();
    expect(screen.getByLabelText("Forward")).toBeDisabled();
    expect(screen.getByLabelText("Reload")).toBeDisabled(); // nothing loaded yet
    expect(screen.getByLabelText("Address")).toBeInTheDocument();
    // W2's invariant starts here: the browser chrome grows no dropdown but ⋯, whose menu keeps off the page.
    expect(popupsIn(container)).toEqual(["More"]);
  });

  it("creates the native view from the persisted row (url + the space's allowlist)", async () => {
    const f = fakeBridges({ url: "https://example.com/docs" });
    f.setAllowlist(["https://example.com"]);
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.calls).toContain('create:b1:https://example.com/docs:["https://example.com"]');
    expect(screen.getByLabelText("Address")).toHaveValue("https://example.com/docs");
  });

  it("state events drive the chrome — and only OUR item's events do", async () => {
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    act(() => f.emit(state({ url: "https://a.example", canGoBack: true, loading: true })));
    expect(screen.getByLabelText("Address")).toHaveValue("https://a.example");
    expect(screen.getByLabelText("Back")).toBeEnabled();
    expect(screen.getByLabelText("Stop")).toBeInTheDocument(); // loading: reload swaps to stop
    // Another pane's state must not bleed in (state channel keyed to the right item).
    act(() => f.emit(state({ id: "OTHER", url: "https://evil.example", canGoBack: false })));
    expect(screen.getByLabelText("Address")).toHaveValue("https://a.example");
    expect(screen.getByLabelText("Back")).toBeEnabled();
  });

  it("Enter navigates via the host with exactly what was typed; toolbar buttons drive nav actions", async () => {
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    const input = screen.getByLabelText("Address");
    fireEvent.change(input, { target: { value: "example.com" } });
    fireEvent.submit(input.closest("form")!);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(f.calls).toContain("navigate:b1:example.com");

    act(() => f.emit(state({ url: "https://example.com", canGoBack: true, canGoForward: true })));
    fireEvent.click(screen.getByLabelText("Back"));
    fireEvent.click(screen.getByLabelText("Forward"));
    fireEvent.click(screen.getByLabelText("Reload"));
    expect(f.calls).toEqual(expect.arrayContaining(["nav:b1:back", "nav:b1:forward", "nav:b1:reload"]));
  });

  it("right-clicking an arrow asks main for the OS trail menu, anchored under that button", async () => {
    /* The pane bans dropdowns because the native view composites over every piece of renderer DOM in
       its rect, so this menu is the OS's and main pops it. THE MUTANT: leave the default context
       menu through — the page's own menu appears over a toolbar button that is not part of the page. */
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    act(() => f.emit(state({ url: "https://example.com", canGoBack: true, canGoForward: true })));

    const back = screen.getByLabelText("Back");
    const ev = createEvent.contextMenu(back);
    fireEvent(back, ev);
    expect(ev.defaultPrevented).toBe(true);
    fireEvent.contextMenu(screen.getByLabelText("Forward"));
    expect(f.calls.some((c) => c.startsWith("historyMenu:b1:back:"))).toBe(true);
    expect(f.calls.some((c) => c.startsWith("historyMenu:b1:forward:"))).toBe(true);
    // A right-click must not also navigate — the arrow's own click is the one-step gesture.
    expect(f.calls).not.toContain("nav:b1:back");
  });

  it("bounds sync: shown at the placeholder rect on the first frame after the view exists", async () => {
    // THE mutant: a wait before the first show (the 180ms settle this replaced).
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(f.calls.some((c) => c.startsWith("create:b1:"))).toBe(true);
    expect(f.bounds.some((b) => b.visible)).toBe(false); // nothing before layout's frame
    await act(async () => { await vi.advanceTimersByTimeAsync(17); });
    const last = f.bounds.at(-1)!;
    expect(last.visible).toBe(true);
    expect(last.rect).toMatchObject({ x: 10, y: 40, width: 600, height: 400 });
    expect(last.id).toBe("b1");
  });

  it("a tab brought back shows its page on the next frame, hidden while it is away", async () => {
    /* Every warm tab switch, space return and new tab went through this. THE mutants: the 180ms
       re-show wait coming back, and the view left painting over the tab that replaced it. */
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const { rerender } = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    rerender(<BrowserPane item={browserItem()} visible={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(17); });
    expect(f.bounds.at(-1)!.visible).toBe(false);
    rerender(<BrowserPane item={browserItem()} visible />);
    await act(async () => { await vi.advanceTimersByTimeAsync(17); });
    expect(f.bounds.at(-1)).toMatchObject({ visible: true, rect: { x: 10, y: 40, width: 600, height: 400 } });
  });

  it("follows the side panel's column every frame while it slides, in whole pixels, and stops when it lands", async () => {
    /* Held at its width on the column's moving edge, the pane moves without resizing, so no observer
       hears it. THE mutants: no per-frame sync (the page stands where the panel was), and a loop that
       outlives the move. */
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const panehost = document.body.appendChild(document.createElement("div"));
    panehost.className = "panehost";
    const column = panehost.appendChild(document.createElement("div"));
    column.className = "view-panel";
    let running: { transitionProperty: string }[] = [];
    Object.defineProperty(column, "getAnimations", { value: () => running });
    render(<BrowserPane item={browserItem()} visible />, { container: column.appendChild(document.createElement("div")) });
    await settle();
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      { x: 210.4, y: 40, width: 600.6, height: 400, top: 40, left: 210.4, right: 811, bottom: 440, toJSON: () => ({}) } as DOMRect);
    panehost.setAttribute("data-panel-move", "close");
    running = [{ transitionProperty: "width" }];
    const n = f.bounds.length;
    act(() => { column.dispatchEvent(Object.assign(new Event("transitionrun", { bubbles: true }), { propertyName: "width" })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(f.bounds.length - n).toBeGreaterThanOrEqual(5);
    expect(f.bounds.at(-1)!.rect).toMatchObject({ x: 210, width: 601 });
    running = [];
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    const landed = f.bounds.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(f.bounds.length).toBe(landed);
    panehost.remove();
  });

  it("the view stays hidden while the pane has no page (empty state is DOM, not about:blank)", async () => {
    const f = fakeBridges({ url: "" });
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.bounds.length).toBeGreaterThan(0);
    expect(f.bounds.every((b) => !b.visible)).toBe(true);
    expect(screen.getByRole("region", { name: "New tab" })).toBeInTheDocument();
  });

  it("a realm item drag hides the view immediately and dragend restores it; OS file drags don't", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.bounds.at(-1)!.visible).toBe(true);

    const drag = (type: string, mime: string) => {
      const e = new Event(type, { bubbles: true });
      Object.defineProperty(e, "dataTransfer", { value: { types: [mime] } });
      window.dispatchEvent(e);
    };
    const n = f.bounds.length;
    act(() => drag("dragstart", "Files")); // an OS file drag must NOT blank the view
    expect(f.bounds.length).toBe(n); // filtered out before any sync
    act(() => drag("dragstart", "application/x-realm-item"));
    expect(f.bounds.at(-1)!.visible).toBe(false); // hidden synchronously, not next frame
    await act(async () => { window.dispatchEvent(new Event("dragend")); await vi.advanceTimersByTimeAsync(50); });
    expect(f.bounds.at(-1)!.visible).toBe(true);
  });

  /* The drag hides the view for its whole length, and without a still the pane goes blank until a
     beat after the drop. The still is taken on the press, while the view is up, so the drag never waits
     for it. THE mutants: never set the still (the page blanks for the drag), or clear it with the drag
     rather than after the view is back (the page blinks out on release). */
  it("MUTANT: a still taken on the press stands in for the page through a Realm item drag, and goes once the view is back", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const { container } = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    const tab = document.body.appendChild(document.createElement("div"));
    tab.setAttribute("draggable", "true");
    const still = () => container.querySelector<HTMLImageElement>(".browser-still");
    act(() => { tab.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })); });
    expect(f.calls).toContain("still:b1");
    const e = new Event("dragstart", { bubbles: true });
    Object.defineProperty(e, "dataTransfer", { value: { types: ["application/x-realm-item"] } });
    act(() => { tab.dispatchEvent(e); });
    expect(f.bounds.at(-1)!.visible).toBe(false); // hidden at once, not after the still
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(still()?.src).toBe("data:image/jpeg;base64,c3RpbGw=");
    act(() => { window.dispatchEvent(new Event("drop")); });
    expect(still()).not.toBeNull(); // the view is not back yet
    await act(async () => { await vi.advanceTimersByTimeAsync(50); });
    expect(f.bounds.at(-1)!.visible).toBe(true);
    expect(still()).toBeNull();
    tab.remove();
  });

  it("a press over a pane with no page on it takes no still, and its drag shows none", async () => {
    const f = fakeBridges({ url: "" });
    setBrowserBridgesForTests(f.bridges);
    const { container } = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    const tab = document.body.appendChild(document.createElement("div"));
    tab.setAttribute("draggable", "true");
    act(() => { tab.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })); });
    expect(f.calls).not.toContain("still:b1");
    const e = new Event("dragstart", { bubbles: true });
    Object.defineProperty(e, "dataTransfer", { value: { types: ["application/x-realm-item"] } });
    await act(async () => { tab.dispatchEvent(e); for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(f.bounds.at(-1)!.visible).toBe(false);
    expect(container.querySelector(".browser-still")).toBeNull();
    tab.remove();
  });

  /* The grid loader stands in for a page that has not drawn yet; the drag's still stands in for one that
     has. They never share the host: a press before the page is ready takes no still, so the drag leaves
     the loader alone. THE MUTANT: take the still on a press without asking `ready`, and a blank capture
     is drawn over the grid for the length of the drag. */
  it("a drag before the page is ready leaves the grid loader up and draws no still over it", async () => {
    const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
    f.bridges.host.create = async () => {};
    setBrowserBridgesForTests(f.bridges);
    const { container } = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    const tab = document.body.appendChild(document.createElement("div"));
    tab.setAttribute("draggable", "true");
    act(() => { tab.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })); });
    expect(f.calls).not.toContain("still:b1");
    const e = new Event("dragstart", { bubbles: true });
    Object.defineProperty(e, "dataTransfer", { value: { types: ["application/x-realm-item"] } });
    await act(async () => { tab.dispatchEvent(e); for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(container.querySelector(".browser-still")).toBeNull();
    expect(container.querySelector(".browser-connecting .spinner")).not.toBeNull();
    tab.remove();
  });

  describe("before a page has drawn, and a page that did not load", () => {
    const REFUSED = { code: -102, name: "ERR_CONNECTION_REFUSED", url: "http://localhost:3000/" };
    const host = (container: HTMLElement) => container.querySelector(".browser-view-host") as HTMLElement;

    it("keeps the view hidden until main says the page has something to show", async () => {
      /* A WebContentsView paints opaque white before anything has loaded into it, which is the lighter
         slab under the toolbar this exists to keep off the screen. THE mutant: drop `ready` from the
         verdict, and the view is up the moment there is an address. */
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(f.bounds.every((b) => !b.visible)).toBe(true);
      // Nothing of its own is painted either: the host is the pane's ground until the page is up.
      expect(host(container)).not.toHaveAttribute("data-page");
      await act(async () => { f.emit(state({ url: "http://localhost:3000/", ready: true })); await vi.advanceTimersByTimeAsync(20); });
      expect(f.bounds.at(-1)!.visible).toBe(true);
      expect(host(container)).toHaveAttribute("data-page");
    });

    it("shows the grid in the empty pane while the page is on its way, and nothing once it has painted", async () => {
      /* The owner's ask (12-24): the teammates' loader in the middle of the pane, not a pane left bare.
         THE mutant: the grid's condition reverted to the mark's, or dropped. */
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(container.querySelectorAll(".browser-view-host > .browser-connecting .spinner .spinner-cell")).toHaveLength(9);
      act(() => f.emit(state({ url: "http://localhost:3000/", ready: true, loading: true })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
    });

    it("shows the grid before main has said anything about a restored tab's page", async () => {
      /* A tab brought back with an address and no state yet is a page on its way, not an empty pane:
         the toolbar shows Reload until main speaks, and the grid must not wait for a Stop. */
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      f.bridges.host.create = async () => {};
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
      expect(container.querySelector(".browser-connecting .spinner")).not.toBeNull();
    });

    it("shows the grid while a relaunched tab's address is still being read", async () => {
      // Measured on a relaunch: over two seconds with Reload over an empty pane before the row came.
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      f.bridges.server.get = () => new Promise(() => {});
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(container.querySelector(".browser-connecting .spinner")).not.toBeNull();
    });

    it("draws no grid over a new tab, whose row has no address", async () => {
      const f = fakeBridges({ url: "" });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(container.querySelector(".new-tab")).not.toBeNull();
      expect(container.querySelector(".browser-connecting")).toBeNull();
    });

    it("never draws the grid over a page already showing: a reload keeps the page", async () => {
      const f = fakeBridges({ url: "http://localhost:3000/" });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      act(() => f.emit(state({ url: "http://localhost:3000/", ready: true, loading: true })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
      expect(host(container)).toHaveAttribute("data-page");
    });

    it("leaves no grid behind a load that will not paint: an error page, about:blank, a stop", async () => {
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      expect(container.querySelector(".browser-connecting")).not.toBeNull();
      // The error page wins, even while its Reload is on its way.
      act(() => f.emit(state({ url: REFUSED.url, ready: false, loading: true, error: REFUSED })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
      expect(container.querySelector(".browser-error")).not.toBeNull();
      // about:blank is never ready, and its load ends.
      act(() => f.emit(state({ url: "about:blank", ready: false, loading: false, error: null })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
      act(() => f.emit(state({ url: "http://localhost:3000/", ready: false, loading: true, error: null })));
      expect(container.querySelector(".browser-connecting")).not.toBeNull();
      act(() => f.emit(state({ url: "http://localhost:3000/", ready: false, loading: false })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
    });

    it("a first load that was stopped shows neither the grid nor an error page", async () => {
      // Stopping is not failing: Chromium reports no error, and the pane must not invent one.
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      act(() => f.emit(state({ url: "http://localhost:3000/", ready: false, loading: false })));
      expect(container.querySelector(".browser-connecting")).toBeNull();
      expect(screen.queryByRole("region", { name: "This site can't be reached" })).toBeNull();
    });

    it("draws the error page where the view would be, keeps the view hidden, and keeps the address", async () => {
      const f = fakeBridges({ url: "http://localhost:3000/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      await act(async () => { f.emit(state({ url: REFUSED.url, title: "localhost:3000", ready: false, error: REFUSED })); await vi.advanceTimersByTimeAsync(20); });
      const page = screen.getByRole("region", { name: "This site can't be reached" });
      expect(within(page).getByText("localhost refused to connect.")).toBeInTheDocument();
      expect(within(page).getByText("Checking that a server is running on port 3000")).toBeInTheDocument();
      expect(within(page).getByText("ERR_CONNECTION_REFUSED")).toBeInTheDocument();
      expect(screen.getByLabelText("Address")).toHaveValue(REFUSED.url);
      // A DOM page under a live view is a page nobody sees: the view must be down while it is up.
      expect(f.bounds.at(-1)!.visible).toBe(false);
      expect(host(container)).not.toHaveAttribute("data-page");
      // …and there is nothing on the error document to pick from.
      expect(screen.getByLabelText("Design mode")).toBeDisabled();
    });

    it("Reload retries the failed address, and the page stays up with its mark busy while it does", async () => {
      const f = fakeBridges({ url: REFUSED.url }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      act(() => f.emit(state({ url: REFUSED.url, error: REFUSED, ready: false })));
      fireEvent.click(within(screen.getByRole("region", { name: "This site can't be reached" })).getByRole("button", { name: "Reload" }));
      expect(f.calls).toContain("nav:b1:reload");
      // The retry is in flight: the error document is still what the view holds, so the page stays.
      act(() => f.emit(state({ url: REFUSED.url, error: REFUSED, ready: false, loading: true })));
      expect(container.querySelector(".browser-error .reach-mark[data-busy]")).not.toBeNull();
      expect(within(screen.getByRole("region", { name: "This site can't be reached" })).getByRole("button", { name: "Reload" })).toHaveAttribute("aria-busy", "true");
      // The server came up: the page goes and the view comes back.
      await act(async () => { f.emit(state({ url: REFUSED.url, title: "My app", ready: true })); await vi.advanceTimersByTimeAsync(20); });
      expect(screen.queryByRole("region", { name: "This site can't be reached" })).toBeNull();
      expect(f.bounds.at(-1)!.visible).toBe(true);
    });

    it("a certificate failure wears the padlock and offers nothing past it but Reload", async () => {
      const f = fakeBridges({ url: "https://127.0.0.1:8893/" }, { ready: false });
      setBrowserBridgesForTests(f.bridges);
      const { container } = render(<BrowserPane item={browserItem()} visible />);
      await settle();
      act(() => f.emit(state({ url: "https://127.0.0.1:8893/", ready: false, error: { code: -202, name: "ERR_CERT_AUTHORITY_INVALID", url: "https://127.0.0.1:8893/" } })));
      const page = screen.getByRole("region", { name: "Your connection isn't private" });
      expect(container.querySelector(".browser-error .lock-mark")).not.toBeNull();
      expect(within(page).getAllByRole("button").map((b) => b.textContent)).toEqual(["Reload"]);
    });
  });

  describe("no-overlay registration (W2)", () => {
    const mountWithStore = (f: ReturnType<typeof fakeBridges>) => {
      setBrowserBridgesForTests(f.bridges);
      const store = createAppStore(fakeApi());
      const view = render(
        <StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible /></StoreContext.Provider>);
      return { store, ...view };
    };

    it("a space moved to another profile asks main for its view again — the view has to change cookie jars", async () => {
      /* THE mutant: leave the profile out of what the pane's view depends on, and a space moved from
         Personal to Work keeps showing Personal's signed-in page until something happens to remount it. */
      const f = fakeBridges({ url: "https://example.com" });
      const { store } = mountWithStore(f);
      act(() => store.setState({ spaces: [space("s1", "p1", "Versed")] }));
      await settle();
      const creates = () => f.calls.filter((c) => c.startsWith("create:b1:")).length;
      const before = creates();
      expect(before).toBeGreaterThan(0);
      // Something unrelated changes in the store: no new view.
      act(() => store.setState({ sidebarCollapsed: true }));
      await settle();
      expect(creates()).toBe(before);
      act(() => store.setState({ spaces: store.getState().spaces.map((sp) => (sp.id === "s1" ? { ...sp, profileId: "p2" } : sp)) }));
      await settle();
      expect(creates()).toBe(before + 1);
    });

    it("a pane with a page registers the rect its view paints, keyed by the ITEM id", async () => {
      const { store } = mountWithStore(fakeBridges({ url: "https://example.com" }));
      await settle();
      expect(store.getState().browserRects).toEqual([{ itemId: "i1", x: 10, y: 40, width: 600, height: 400 }]);
    });

    /**
     * The reported bug: clicking Settings with a browser open left the browser painting over the
     * page, which is unreadable and unrecoverable without closing the page blind.
     *
     * A page overlay is DOM, and a native `WebContentsView` paints over all of it — so unlike a
     * sheet (a card with room beside it that the browser can be snapped away from) a full-host page
     * has no complement, and the only honest answer is to hide the view. Both halves are asserted
     * because they go out in one `sync()`: the SHOW flag main acts on, and the rect that tells
     * floating surfaces where a view is.
     */
    it("hides the view and drops its rect while a page is open over the workspace", async () => {
      const shows: boolean[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show) => { shows.push(show); };
      const { store } = mountWithStore(f);
      await settle();
      expect(shows.at(-1)).toBe(true);
      expect(store.getState().browserRects).toHaveLength(1);

      await act(async () => { store.setState({ pageOverlay: { kind: "settings-page", refId: "settings", spaceId: "s1" } }); await settle(); });

      /* The mutant this catches: the sync effect deliberately does not depend on the overlay (it
         owns the view's create/adopt/release lifecycle and re-running it would rebuild the view), so
         without the one-line re-sync effect nothing ever told main — which is exactly how this
         shipped. */
      expect(shows.at(-1)).toBe(false);
      expect(store.getState().browserRects).toEqual([]);
    });

    it("tells main the pane is still the one showing, so a page over it does not start the idle discard", async () => {
      // THE MUTANT: main's idle clock read off the show flag. Settings ▸ RAM is a page overlay, and its
      // "Discard hidden browser panes" would take every page that was on screen behind it.
      const sent: { show: boolean; shown: boolean | undefined }[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show, shown) => { sent.push({ show, shown }); };
      const { store } = mountWithStore(f);
      await settle();
      await act(async () => { store.setState({ pageOverlay: { kind: "settings-page", refId: "settings", spaceId: "s1" } }); await settle(); });
      expect(sent.at(-1)).toEqual({ show: false, shown: true });
    });

    it("an empty space's Overview over another space's pane reports the pane hidden, and coming back shows it again", async () => {
      // The window switches to a space with no sessions: its Overview fills the window over this pane,
      // which belongs to s1. Nothing swaps the layout, so only the shown flag can tell main's idle clock.
      const sent: { show: boolean; shown: boolean | undefined }[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show, shown) => { sent.push({ show, shown }); };
      const { store } = mountWithStore(f);
      await settle();
      expect(sent.at(-1)).toEqual({ show: true, shown: true });
      await act(async () => { store.setState({ pageOverlay: { kind: "space-page", refId: "s2", spaceId: "s2" } }); await settle(); });
      expect(sent.at(-1)).toEqual({ show: false, shown: false });
      await act(async () => { store.setState({ pageOverlay: { kind: "space-page", refId: "s1", spaceId: "s1" } }); await settle(); });
      // Its own space's Overview is a page over the pane, like Settings: still the pane showing.
      expect(sent.at(-1)).toEqual({ show: false, shown: true });
      await act(async () => { store.setState({ pageOverlay: { kind: "space-page", refId: "s2", spaceId: "s2" } }); await settle(); });
      expect(sent.at(-1)).toEqual({ show: false, shown: false });
      await act(async () => { store.setState({ pageOverlay: null }); await settle(); });
      expect(sent.at(-1)).toEqual({ show: true, shown: true });
    });

    it("shows it again when the page closes", async () => {
      const shows: boolean[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show) => { shows.push(show); };
      const { store } = mountWithStore(f);
      await settle();
      await act(async () => { store.setState({ pageOverlay: { kind: "settings-page", refId: "settings", spaceId: "s1" } }); await settle(); });
      expect(shows.at(-1)).toBe(false);
      // Hidden, never destroyed: the view kept running and comes back at the same rect.
      await act(async () => { store.setState({ pageOverlay: null }); await settle(); });
      expect(shows.at(-1)).toBe(true);
      expect(store.getState().browserRects).toHaveLength(1);
    });

    /* The media viewer covers the whole window, as a page covers the panes — and a view left
       showing would paint straight through the picture being looked at. THE MUTANT: leave the
       viewer out of the overlay selector. */
    it("hides the view while the media viewer is up, and shows it again when it closes", async () => {
      const shows: boolean[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show) => { shows.push(show); };
      const { store } = mountWithStore(f);
      await settle();
      expect(shows.at(-1)).toBe(true);
      await act(async () => { store.getState().openViewer({ files: [{ path: "/tmp/shot.png" }] }); await settle(); });
      expect(shows.at(-1)).toBe(false);
      expect(store.getState().browserRects).toEqual([]);
      await act(async () => { store.getState().closeViewer(); await settle(); });
      expect(shows.at(-1)).toBe(true);
    });

    /* A modal centres in the whole window and its scrim dims everything behind it, but a native
       view paints over the scrim. So while one is up the view hides and a still of its page stands
       in, in the pane's own DOM, where the scrim reaches it. THE mutants: leave the modal out of
       what hides the view (the page stays bright over the scrim), or hide it with no still (the page
       blanks out behind the modal). */
    it("MUTANT: while a modal is up, a still of the page stands in for the view, and the view comes back when it closes", async () => {
      const shows: boolean[] = [];
      const f = fakeBridges({ url: "https://example.com" });
      f.bridges.host.setBounds = (_id, _rect, _dpr, show) => { shows.push(show); };
      const { store, container } = mountWithStore(f);
      await settle();
      expect(shows.at(-1)).toBe(true);
      expect(container.querySelector(".browser-still")).toBeNull();
      let close = () => {};
      await act(async () => { close = store.getState().openModalLayer(); await settle(); });
      expect(f.calls).toContain("still:b1");
      expect(shows.at(-1)).toBe(false);
      expect(container.querySelector<HTMLImageElement>(".browser-still")?.src).toBe("data:image/jpeg;base64,c3RpbGw=");
      expect(store.getState().browserRects).toEqual([]);
      await act(async () => { close(); await settle(); });
      expect(shows.at(-1)).toBe(true);
      expect(container.querySelector(".browser-still")).toBeNull();
      expect(store.getState().browserRects).toHaveLength(1);
    });

    /* The window's toasts, with no clear spot along its foot, hold a corner — and the view under it
       gives that corner up for as long as they are up. THE mutant: send the placeholder's rect as it
       is, and the view paints over the toast that is the only thing the window is trying to say. */
    it("gives up the corner the toasts are holding, and takes it back when they go — its own rect unchanged", async () => {
      const f = fakeBridges({ url: "https://example.com" });
      const { store } = mountWithStore(f);
      await settle();
      expect(f.bounds.at(-1)!.rect).toMatchObject({ y: 40, height: 400 });
      await act(async () => { store.getState().setToastReserve({ x: 300, y: 380, width: 372, height: 388 }); await settle(); });
      expect(f.bounds.at(-1)!.rect).toMatchObject({ x: 10, y: 40, width: 600, height: 340 });
      // The strip it gave up shows the pane's ground, not the placeholder's page white.
      expect(document.querySelector(".browser-view-host")).toHaveAttribute("data-yielded");
      // Where the view stands is still all of it: the no-overlay rect is the placeholder's.
      expect(store.getState().browserRects).toEqual([{ itemId: "i1", x: 10, y: 40, width: 600, height: 400 }]);
      await act(async () => { store.getState().setToastReserve(null); await settle(); });
      expect(f.bounds.at(-1)!.rect).toMatchObject({ height: 400 });
      expect(document.querySelector(".browser-view-host")).not.toHaveAttribute("data-yielded");
    });

    it("no page, no rect — the empty state is plain DOM and floats may cover it", async () => {
      const { store } = mountWithStore(fakeBridges({ url: "" }));
      await settle();
      expect(store.getState().browserRects).toEqual([]);
    });

    it("a drag-hidden view KEEPS its rect (the view snaps back to it) and unmount clears it", async () => {
      const f = fakeBridges({ url: "https://example.com" });
      const { store, unmount } = mountWithStore(f);
      await settle();
      const e = new Event("dragstart", { bubbles: true });
      Object.defineProperty(e, "dataTransfer", { value: { types: ["application/x-realm-item"] } });
      act(() => { window.dispatchEvent(e); });
      expect(f.bounds.at(-1)!.visible).toBe(false); // native view hidden for the drag...
      expect(store.getState().browserRects).toHaveLength(1); // ...but the no-overlay rect stays
      unmount();
      // The rect clears WITH the deferred view release (one macrotask), not eagerly — a layout
      // remount cancels that timer and the rect never blinks while the adopted view keeps painting.
      expect(store.getState().browserRects).toHaveLength(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(10); });
      expect(store.getState().browserRects).toEqual([]);
      expect(f.calls).toContain("retain:b1");
    });
  });

  it("remounting after a release re-adopts the view instead of reloading the page", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const first = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    first.unmount();
    // Past the deferred release: main is holding the view hidden, exactly as after a space switch.
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    expect(f.calls).toContain("retain:b1");
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    // Re-adoption is `create` — idempotent on the main side, so the page is not reloaded.
    expect(f.calls.filter((c) => c.startsWith("create:b1"))).toHaveLength(2);
    expect(f.calls).not.toContain("destroy:b1");
  });

  it("a page moved out of the floating panel sends a square corner on its next mount", async () => {
    /* Main keeps the last radius after the pane unmounts, so a page dragged into the main column (or
       back from another space) kept the panel's rounded corners in a square pane.
       THE MUTANT: `let radius = 0` in the sync effect, which skips setRadius(0) on the new mount. */
    let corner = "12px";
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => new Proxy(real(el), {
      get: (t, k) => k === "getPropertyValue" ? (n: string) => n === "--pane-view-radius" ? corner : t.getPropertyValue(n) : Reflect.get(t, k),
    }));
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const first = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.radii.at(-1)).toEqual({ id: "b1", radius: 12 });
    first.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    corner = "0px";
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.radii.at(-1)).toEqual({ id: "b1", radius: 0 });
  });

  it("a StrictMode-style remount within the same tick cancels the release outright", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    setBrowserBridgesForTests(f.bridges);
    const first = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    first.unmount();
    // Remount BEFORE the deferred release's macrotask fires: the view never even blinks hidden.
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(f.calls.filter((c) => c === "retain:b1")).toHaveLength(0);
    expect(f.calls.filter((c) => c.startsWith("create:b1"))).toHaveLength(2); // idempotent on the main side
  });

  it("persists the page's icon with its address and title, so the tab and its row can draw it", async () => {
    // THE mutant: persist url and title alone. The icon main resolved would never reach the item.
    const f = fakeBridges({ url: "" });
    setBrowserBridgesForTests(f.bridges);
    // The page is saved by the app-wide saver, which App starts beside every pane (persist-pages.ts).
    pageSavers.push(persistBrowserPages(f.bridges));
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    act(() => f.emit(state({ url: "https://www.google.com/search?q=hi", title: "hi - Google Search" })));
    act(() => f.emit(state({ url: "https://www.google.com/search?q=hi", title: "hi - Google Search", favicon: ICON })));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(f.updates).toEqual([{ id: "b1", url: "https://www.google.com/search?q=hi", title: "hi - Google Search", favicon: ICON }]);
  });

});

describe("shouldShowView", () => {
  it("requires every condition", () => {
    const base = { paneVisible: true, pageOverlay: false, dragging: false, hasUrl: true, ready: true, failed: false };
    expect(shouldShowView(base)).toBe(true);
    expect(shouldShowView({ ...base, paneVisible: false })).toBe(false);
    expect(shouldShowView({ ...base, dragging: true })).toBe(false);
    expect(shouldShowView({ ...base, hasUrl: false })).toBe(false);
    /* A native WebContentsView paints over ALL dom, so a page opened over the workspace cannot cover
       one — and a full-host overlay leaves no complement to snap a browser into, the way a sheet
       does. The measured symptom: opening Settings with a browser behind it left the page readable
       only where the browser did not happen to be. */
    expect(shouldShowView({ ...base, pageOverlay: true })).toBe(false);
    // Nothing of the page's own to show yet, or an error document: the pane's ground or its error
    // page are what is meant to be seen there, and the view would cover either.
    expect(shouldShowView({ ...base, ready: false })).toBe(false);
    expect(shouldShowView({ ...base, failed: true })).toBe(false);
  });
});

describe("isRealmItemDrag", () => {
  it("matches both pane-producing Realm drag types", () => {
    expect(isRealmItemDrag({ dataTransfer: { types: ["application/x-realm-item"] } as unknown as DataTransfer })).toBe(true);
    expect(isRealmItemDrag({ dataTransfer: { types: ["application/x-realm-new-session"] } as unknown as DataTransfer })).toBe(true);
    expect(isRealmItemDrag({ dataTransfer: { types: ["Files"] } as unknown as DataTransfer })).toBe(false);
    expect(isRealmItemDrag({ dataTransfer: null })).toBe(false);
  });
});

describe("action ticker + driving dot (W4)", () => {
  paneTestEnv();

  const mountWithStore = (f: ReturnType<typeof fakeBridges>) => {
    setBrowserBridgesForTests(f.bridges);
    const store = createAppStore(fakeApi());
    const view = render(
      <StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible /></StoreContext.Provider>);
    return { store, ...view };
  };

  it("no agent activity, no ticker — the chrome starts as W1 left it", async () => {
    const { container } = mountWithStore(fakeBridges({ url: "https://example.com" }));
    await settle();
    expect(container.querySelector(".browser-ticker")).toBeNull();
  });

  it("shows the LAST settled action with its attributed wording, a quiet time, and the recent few on hover", async () => {
    const { store, container } = mountWithStore(fakeBridges({ url: "https://example.com" }));
    await settle();
    act(() => {
      store.getState().applyBrowserAction({ browserId: "b1", text: 'Click the button the page labels "Submit" on example.com', ok: true, ts: 1725100000000 });
      store.getState().applyBrowserAction({ browserId: "b1", text: 'Type "carlton" into the textbox the page labels "Name" on example.com', ok: true, ts: 1725100060000 });
    });
    const ticker = container.querySelector(".browser-ticker")!;
    expect(ticker.querySelector(".browser-ticker-text")!.textContent).toBe('Type "carlton" into the textbox the page labels "Name" on example.com');
    expect(ticker.querySelector(".browser-ticker-time")!.textContent).toMatch(/\d/);
    expect(ticker.getAttribute("title")).toContain('the page labels "Submit"'); // older ones ride the hover reveal
    // Attribution framing intact — the ticker never launders page text into Realm's own voice.
    expect(ticker.querySelector(".browser-ticker-text")!.textContent).toContain("the page labels");
  });

  it("a failed action is marked; another browser's actions never bleed in", async () => {
    const { store, container } = mountWithStore(fakeBridges({ url: "https://example.com" }));
    await settle();
    act(() => {
      store.getState().applyBrowserAction({ browserId: "b1", text: "Click the button on example.com", ok: false, ts: 1 });
      store.getState().applyBrowserAction({ browserId: "OTHER", text: "Elsewhere", ok: true, ts: 2 });
    });
    const text = container.querySelector(".browser-ticker-text")!;
    expect(text).toHaveAttribute("data-failed");
    expect(text.textContent).toBe("Click the button on example.com");
  });

  it("the driving dot appears while an act is in flight and leaves when it settles (mutant: dot stuck on)", async () => {
    const { store, container } = mountWithStore(fakeBridges({ url: "https://example.com" }));
    await settle();
    expect(container.querySelector('.status-dot[data-status="driving"]')).toBeNull();
    act(() => store.getState().applyBrowserDriving({ browserId: "b1", driving: true }));
    expect(container.querySelector('.status-dot[data-status="driving"]')).toBeInTheDocument();
    act(() => store.getState().applyBrowserDriving({ browserId: "b1", driving: false }));
    expect(container.querySelector('.status-dot[data-status="driving"]')).toBeNull();
  });

  it("the ticker is inline chrome, never a popup surface", async () => {
    const { store, container } = mountWithStore(fakeBridges({ url: "https://example.com" }));
    await settle();
    act(() => store.getState().applyBrowserAction({ browserId: "b1", text: "Scroll the page on example.com", ok: true, ts: 1 }));
    expect(container.querySelector(".browser-chrome .browser-ticker")).toBeInTheDocument();
    expect(popupsIn(container)).toEqual(["More"]);
  });
});

/**
 * Plan 23 W4 — the blocked-download bar.
 *
 * What it exists to remove is a SILENT failure: `will-download` cannot tell the user's click from
 * the agent's, so the user's own downloads are blocked like everything else, and before W4 they
 * simply vanished. The mutants: a bar that never appears; a Save button offered for a file type the
 * allowlist would refuse; a save that invents a destination when the space has no project.
 */
describe("the blocked-download bar (Plan 23 W4)", () => {
  const blocked = (over: Partial<BlockedDownload> = {}): BlockedDownload =>
    ({ id: "bd_1", name: "week-3.pdf", ts: 1, ...over });

  async function mountPane() {
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    // The receipt for a finished save is one of the window's toasts, drawn by the host beside the pane.
    const store = createAppStore(fakeApi());
    render(<StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible focused={false} /><Toasts /></StoreContext.Provider>);
    await act(async () => {});
    return f;
  }

  it("says what was blocked instead of failing silently, and offers to save it", async () => {
    const f = await mountPane();
    expect(screen.queryByRole("status")).toBeNull();

    await act(async () => { f.blockDownload(blocked()); });
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("Blocked a download");
    expect(bar).toHaveTextContent("week-3.pdf");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("Save goes through main with the SERVER's directory — the renderer never composes a path", async () => {
    const f = await mountPane();
    await act(async () => { f.blockDownload(blocked()); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });

    expect(f.calls).toContain("save:b1:bd_1:/tmp/proj/downloads");
    // News of something done is a toast that leaves on its own, not a strip that waits to be closed.
    // THE mutant: the receipt written back into the strip, which stayed above the page until closed.
    expect(document.querySelector(".toast")).toHaveTextContent("Saved week-3.pdf to downloads/");
    expect(document.querySelector(".browser-notice")).toBeNull();
  });

  it("a space whose folder is gone says so rather than inventing a destination", async () => {
    const f = await mountPane();
    f.setDownloadDir(null);
    await act(async () => { f.blockDownload(blocked()); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });

    expect(screen.getByRole("status")).toHaveTextContent("can't be found");
    expect(f.calls.some((c) => c.startsWith("save:"))).toBe(false);
    // The Save stays, so the user can retry rather than being stranded.
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("a failed save reports main's reason", async () => {
    const f = await mountPane();
    f.setSaveResult({ ok: false, error: "that file was too large and was cancelled part-way" });
    await act(async () => { f.blockDownload(blocked()); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Save" })); });
    expect(screen.getByRole("status")).toHaveTextContent("too large");
  });

  it("Dismiss clears the bar and tells main to forget it", async () => {
    const f = await mountPane();
    await act(async () => { f.blockDownload(blocked()); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dismiss" })); });

    expect(f.calls).toContain("dismiss:b1:bd_1");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("ignores blocked downloads belonging to ANOTHER pane", async () => {
    const f = await mountPane();
    await act(async () => { f.blockDownload(blocked(), "b2"); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the most recent block, and dismissing it reveals the one before", async () => {
    const f = await mountPane();
    await act(async () => { f.blockDownload(blocked({ id: "bd_1", name: "first.pdf" })); });
    await act(async () => { f.blockDownload(blocked({ id: "bd_2", name: "second.pdf" })); });
    expect(screen.getByRole("status")).toHaveTextContent("second.pdf");

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dismiss" })); });
    expect(screen.getByRole("status")).toHaveTextContent("first.pdf");
  });

  /**
   * A refused passkey request is invisible by design — the page gets `NotAllowedError` and renders
   * its own "that didn't work" — so the bar is the only thing that tells the user which of four
   * quite different problems they have. The one that matters on a Mac is the first: their existing
   * passkey is in iCloud Keychain, where Electron cannot reach it.
   */
  it("says why a passkey request went nowhere, naming the site and the way out", async () => {
    const f = await mountPane();
    await act(async () => { f.refusePasskey({ refused: "none", rpId: "github.com" }); });
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("No passkey for github.com");
    expect(bar).toHaveTextContent(/iCloud Keychain/);
  });

  it("tells the four refusals apart, because each needs something different from the user", async () => {
    const f = await mountPane();
    await act(async () => { f.refusePasskey({ refused: "no_presence", rpId: "github.com" }); });
    expect(screen.getByRole("status")).toHaveTextContent("Touch ID didn't confirm");

    await act(async () => { f.refusePasskey({ refused: "rp_mismatch", rpId: "github.com" }); });
    expect(screen.getByRole("status")).toHaveTextContent("asked for a passkey belonging to github.com");

    await act(async () => { f.refusePasskey({ refused: "unavailable", rpId: "github.com" }); });
    expect(screen.getByRole("status")).toHaveTextContent("no Touch ID sensor");
    expect(screen.getByRole("status")).toHaveTextContent("Settings ▸ Passwords can unlock this profile");
  });

  it("ignores a passkey refusal belonging to ANOTHER pane", async () => {
    const f = await mountPane();
    await act(async () => { f.refusePasskey({ browserId: "b2" }); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("dismisses the passkey bar without touching the pane", async () => {
    const f = await mountPane();
    await act(async () => { f.refusePasskey(); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Dismiss" })); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  /**
   * The Save password bar. It names the site and the username and nothing else — main holds the
   * password and seals it on the press — and it is out of an agent's reach (`data-no-agent`).
   */
  const offer = (o: Partial<PasswordSaveOffer> = {}): PasswordPaneEvent =>
    ({ kind: "offer", offer: { browserId: "b1", offerId: "o1", origin: "https://example.com", username: "ada", kind: "save", ...o } });

  it("offers to save a sent password, and answers main with the press", async () => {
    const f = await mountPane();
    await act(async () => { f.password(offer()); });
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("Save password for ada on example.com?");
    expect(bar).toHaveAttribute("data-no-agent");
    await act(async () => { fireEvent.click(within(bar).getByRole("button", { name: "Save" })); });
    expect(f.calls).toContain("password:b1:o1:save");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says Update for a changed password, and Never only for a new one", async () => {
    const f = await mountPane();
    await act(async () => { f.password(offer({ kind: "update" })); });
    const bar = screen.getByRole("status");
    expect(bar).toHaveTextContent("Update the saved password for ada on example.com?");
    expect(within(bar).queryByRole("button", { name: "Never for this site" })).toBeNull();
    await act(async () => { f.password(offer({ offerId: "o2" })); });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Never for this site" })); });
    expect(f.calls).toContain("password:b1:o2:never");
  });

  it("ignores another pane's offer, and takes one down when main withdraws it", async () => {
    const f = await mountPane();
    await act(async () => { f.password(offer({ browserId: "b2" })); });
    expect(screen.queryByRole("status")).toBeNull();
    await act(async () => { f.password(offer()); });
    await act(async () => { f.password({ kind: "withdraw", browserId: "b1", offerId: "o1" }); });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

/**
 * Design mode. One icon in the toolbar: picking an element for the prompter, and asking about it, live
 * inside it. What these pin is the pane's half — the page draws the selection and its Ask box, and
 * what the user does there arrives as `waitDesignAsk`'s answer.
 */
describe("BrowserPane — design mode", () => {
  paneTestEnv();
  afterEach(async () => { await act(async () => { cleanup(); }); });

  const HEADING = (url = "http://localhost:3000/"): BrowserPickedElement => {
    const button = PICKED(url);
    return { ...button, selector: "main > h1", tag: "h1", role: "heading", name: "Notes that keep up", text: "Notes that keep up", html: "<h1>Notes that keep up</h1>",
      inspection: { ...button.inspection!, source: { file: "src/Hero.tsx", line: 38, column: null } } };
  };
  const PICKED = (url: string): BrowserPickedElement => ({
    ref: 42, url, title: "Fieldnote", rect: { x: 4, y: 8, w: 168, h: 44 },
    selector: "main > div > a", tag: "a", role: "link", name: "Start free trial", text: "Start free trial", html: "<a>Start free trial</a>",
    inspection: {
      parents: ["body", "main", "main > div"], source: { file: "src/Hero.tsx", line: 42, column: null },
      styles: {
        type: { family: "Inter", size: "15px", weight: "600", leading: "20px", tracking: "0px" },
        colour: { ink: "rgb(255, 255, 255)", fill: "rgb(47, 107, 223)" },
        spacing: { padding: "12px 20px", margin: "0px" },
        shape: { radius: "10px", border: ["0px none", "0px none", "0px none", "0px none"] },
      },
    },
  });
  const sessionItem = item("i2", "s1", { kind: "session", refId: "se1", title: "Session" });

  const mount = async (url = "http://localhost:3000/") => {
    const f = fakeBridges({ url });
    setBrowserBridgesForTests(f.bridges);
    const store = createAppStore(fakeApi());
    const items = [browserItem(), sessionItem];
    store.setState({ items, layout: gridPreset("two-col", items.map((i) => i.id)), focusedLeafId: null });
    const view = render(<StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible /><Toasts /></StoreContext.Provider>);
    await settle();
    return { f, store, ...view };
  };
  const toggle = async () => { await act(async () => { fireEvent.click(screen.getByLabelText("Design mode")); }); };
  const pick = async (f: ReturnType<typeof fakeBridges>, url = "http://localhost:3000/") => { await act(async () => { f.settlePick(PICKED(url)); }); };

  it("is one icon in the toolbar, with no separate pick or pin buttons beside it", async () => {
    await mount();
    expect(screen.getByLabelText("Design mode").textContent).toBe("");
    expect(screen.queryByLabelText("Pick an element")).toBeNull();
    expect(screen.queryByRole("button", { name: "Annotate" })).toBeNull();
  });

  it("selects on a pick, applies an inspector edit to the live page, and turns a local page's edits into a change request", async () => {
    const { f, store } = await mount();
    await toggle();
    expect(f.calls).toContain("pick:b1");
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    expect(f.calls).toContain('design-edit:b1:main > div > a:[{"prop":"border-radius","value":"9999px"}]');
    expect(screen.getByText(/^1 edit/)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to prompter" })); });
    const draft = store.getState().drafts.se1!;
    expect(draft).toContain("@[");
    expect(draft).toContain("- Radius: 10 → Full");
    expect(store.getState().draftElements.se1![0]!.element).toMatchObject({ selector: "main > div > a" });
  });

  it("keeps each element's edits across picks, dots the last one on the page, and sends every element in one request", async () => {
    const { f, store } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    await act(async () => { f.settlePick(HEADING()); });
    fireEvent.change(screen.getByLabelText("Font size"), { target: { value: "44" } });
    expect(f.calls).toContain('design-dots:b1:["main > h1","main > div > a"]');
    expect(screen.getByText("2 edits").parentElement!.textContent).toBe("2 edits to Hero.tsx");
    fireEvent.click(screen.getByRole("radio", { name: "Changes 2" }));
    expect([...document.querySelectorAll(".dm-group-h")].map((h) => h.firstChild!.textContent)).toEqual(["Heading", "Link"]);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to prompter" })); });
    const draft = store.getState().drafts.se1!;
    expect(draft).toContain("Make these design changes to them in the source:");
    expect(draft).toContain("- Size: 15 → 44");
    expect(draft).toContain("- Radius: 10 → Full");
    expect(store.getState().draftElements.se1!.map((c) => c.element)).toMatchObject([{ selector: "main > h1" }, { selector: "main > div > a" }]);
    expect(screen.getByRole("radio", { name: "Changes" })).toBeTruthy();
  });

  it("shows a re-picked element's edits in Element, and forgets them all when the page goes to another address", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    await act(async () => { f.settlePick(HEADING()); });
    await pick(f);
    expect((screen.getByLabelText("Corner radius") as HTMLInputElement).value).toBe("Full");
    act(() => f.emit(state({ url: "http://localhost:3000/pricing" })));
    expect(screen.queryByRole("radio", { name: "Changes 1" })).toBeNull();
  });

  it("forgets the pending edits when the page reloads, because the page's live edits went with it", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    expect(screen.getByRole("radio", { name: "Changes 1" })).toBeTruthy();
    act(() => f.emit(state({ url: "http://localhost:3000/", loading: true })));
    expect(screen.queryByRole("radio", { name: "Changes 1" })).toBeNull();
  });

  it("lists where the Figma frame differs from the selection; Use is an edit in Changes, and its × undoes it", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    // The frame's own node, as Figma's code marks it: a pill in another blue with more room each side.
    const context = '<a data-node-id="12:408" className="rounded-full bg-[var(--brand\\/600,#3b5bdb)] text-[15px] px-[24px] py-[12px] rounded-2xl">Start free trial</a>';
    act(() => { linkFrame(framesKey("se1", "http://localhost:3000/"), { link: null, name: "Hero / Desktop", file: "Fieldnote", nodeId: "12:408", image: null, thumbnail: null, context }); });
    await act(async () => { fireEvent.click(screen.getByRole("radio", { name: "Design" })); });
    const rows = () => [...document.querySelectorAll(".dm-diff")].map((r) => r.textContent);
    expect(rows()).toEqual(["LinkFill2F6BDF3B5BDBUse", "LinkRadius10FullUse", "LinkPadding, left and right2024Use"]);
    f.calls.length = 0;
    fireEvent.click(within(screen.getByRole("group", { name: /Link Radius/ })).getByRole("button", { name: "Use" }));
    expect(f.calls).toContain('design-edit:b1:main > div > a:[{"prop":"border-radius","value":"9999px"}]');
    expect(within(screen.getByRole("group", { name: /Link Radius/ })).getByRole("img", { name: "Used" })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Changes 1" }));
    expect(document.querySelector(".dm-change")!.textContent).toBe("Radius10Full");
    f.calls.length = 0;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Drop the radius edit" })); });
    expect(f.calls).toContain('design-edit:b1:main > div > a:[{"prop":"border-radius","value":""}]');
    fireEvent.click(screen.getByRole("radio", { name: "Design" }));
    expect(within(screen.getByRole("group", { name: /Link Radius/ })).getByRole("button", { name: "Use" })).toBeTruthy();
    act(() => resetFrames());
  });

  it("drops one edit with its × and puts the page's own value back", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    fireEvent.change(screen.getByLabelText("Font size"), { target: { value: "18" } });
    fireEvent.click(screen.getByRole("radio", { name: "Changes 2" }));
    f.calls.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Drop the radius edit" }));
    expect(f.calls).toContain('design-edit:b1:main > div > a:[{"prop":"border-radius","value":""},{"prop":"font-size","value":"18px"}]');
    expect(screen.getByRole("radio", { name: "Changes 1" })).toBeTruthy();
    expect(document.querySelectorAll(".dm-change")).toHaveLength(1);
  });

  it("reads a re-picked element off the page again when its edit is dropped, so the next edit starts from the page's value", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    await act(async () => { f.settlePick(HEADING()); });
    // Picked again, the page reads the edited value; the field shows it.
    const edited = PICKED("http://localhost:3000/");
    await act(async () => { f.settlePick({ ...edited, inspection: { ...edited.inspection!, styles: { ...edited.inspection!.styles, shape: { ...edited.inspection!.styles.shape, radius: "9999px" } } } }); });
    expect((screen.getByLabelText("Corner radius") as HTMLInputElement).value).toBe("Full");
    f.setReread({ inspection: edited.inspection!, text: edited.text, rect: edited.rect });
    fireEvent.click(screen.getByRole("radio", { name: "Changes 1" }));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Drop the radius edit" })); });
    expect(f.calls).toContain("design-inspect:b1:main > div > a");
    fireEvent.click(screen.getByRole("radio", { name: "Element" }));
    expect((screen.getByLabelText("Corner radius") as HTMLInputElement).value).toBe("10");
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("radio", { name: "Changes 1" }));
    expect(document.querySelector(".dm-change")!.textContent).toBe("Radius1012");
  });

  it("adds a shift-clicked element to the selection, and the page's box asks about all of them", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    expect(f.calls).toContain('pick:b1:["main > div > a"]');
    await act(async () => { f.settlePick({ ...HEADING(), adds: true }); });
    expect(f.calls).toContain('pick:b1:["main > div > a","main > h1"]');
    rpcCalls.length = 0;
    await act(async () => { f.ask({ action: "apply", prompt: "Line these up" }); });
    const asks = rpcCalls.filter((c) => c.method === "browsers.designAsk");
    expect(asks).toHaveLength(1);
    expect(asks[0]!.params).toMatchObject({ element: { selector: "main > div > a" }, others: [{ selector: "main > h1" }], prompt: "Line these up" });
    // A plain click starts the selection over.
    await pick(f);
    rpcCalls.length = 0;
    await act(async () => { f.ask({ action: "apply", prompt: "Round it" }); });
    expect(rpcCalls.find((c) => c.method === "browsers.designAsk")!.params).not.toHaveProperty("others");
  });

  it("keeps a comment from the page's box in Changes, and Apply sends every element and the comment in one ask", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    await act(async () => { f.settlePick(HEADING()); });
    rpcCalls.length = 0;
    await act(async () => { f.ask({ action: "comment", prompt: "Feels heavy next to the lede. Try semibold." }); });
    expect(rpcCalls.filter((c) => c.method === "browsers.designAsk")).toHaveLength(0);
    expect(screen.getByText("1 edit and 1 comment")).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Changes 1" }));
    expect(document.querySelector(".dm-comment")!.textContent).toBe("Feels heavy next to the lede. Try semibold.");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Apply/ })); });
    const asks = rpcCalls.filter((c) => c.method === "browsers.designAsk");
    expect(asks).toHaveLength(1);
    expect(asks[0]!.params).toMatchObject({ browserId: "b1", sessionId: "se1", element: { selector: "main > h1" }, others: [{ selector: "main > div > a" }] });
    expect((asks[0]!.params as { prompt: string }).prompt).toBe([
      "Make these design changes to them in the source:",
      "Heading (main > h1):", "- Comment: Feels heavy next to the lede. Try semibold.",
      "Link (main > div > a):", "- Radius: 10 → Full",
    ].join("\n"));
    expect(screen.queryByText(/1 edit and 1 comment/)).toBeNull();
  });

  it("keeps the edits and comments when the server refuses Apply, and says why", async () => {
    const { f } = await mount();
    await toggle();
    await pick(f);
    fireEvent.change(screen.getByLabelText("Corner radius"), { target: { value: "Full" } });
    await act(async () => { f.ask({ action: "comment", prompt: "Try semibold." }); });
    designAskRefusal.message = "A turn is already running in that session.";
    try {
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Apply/ })); });
    } finally { designAskRefusal.message = null; }
    expect(screen.getByText("1 edit and 1 comment")).toBeTruthy();
    expect(screen.getByRole("status")).toHaveTextContent("A turn is already running in that session.");
    fireEvent.click(screen.getByRole("radio", { name: "Changes 1" }));
    expect(document.querySelector(".dm-comment")!.textContent).toBe("Try semibold.");
  });

  it("refuses an Apply over the element limit before asking, as Send does, and keeps the list", async () => {
    const { f } = await mount();
    await toggle();
    for (let i = 0; i < 9; i++) {
      await act(async () => { f.settlePick({ ...HEADING(), selector: `main > p:nth-child(${i + 1})` }); });
      fireEvent.change(screen.getByLabelText("Font size"), { target: { value: String(20 + i) } });
    }
    rpcCalls.length = 0;
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /^Apply/ })); });
    expect(rpcCalls.filter((c) => c.method === "browsers.designAsk")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent("at most");
    expect(screen.getByRole("radio", { name: "Changes 9" })).toBeTruthy();
  });

  it("says a site that is not local cannot keep its edits, and offers to copy them", async () => {
    const { f } = await mount("https://example.com/");
    await toggle();
    await pick(f, "https://example.com/");
    fireEvent.change(screen.getByLabelText("Font size"), { target: { value: "18" } });
    expect(screen.getByText(/isn’t a localhost site/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send to prompter" })).toBeNull();
    expect(screen.getByRole("button", { name: "Copy changes" })).toBeTruthy();
  });

  it("hands what is asked in the page's box to the main prompter, with the element's chip", async () => {
    const { f, store } = await mount();
    await toggle();
    await pick(f);
    expect(f.calls).toContain("wait-ask:b1");
    await act(async () => { f.ask({ action: "prompter", prompt: "Make it a pill" }); });
    expect(store.getState().drafts.se1).toMatch(/^@\[.*\] Make it a pill$/);
    expect(screen.getByRole("status")).toHaveTextContent("Added it to Session’s prompter.");
  });

  it("ends on a second press, taking the page's selection down", async () => {
    const { f } = await mount();
    await toggle();
    await toggle();
    expect(f.calls).toContain("cancel-pick:b1");
    expect(screen.getByLabelText("Design mode")).toHaveAttribute("aria-pressed", "false");
  });
});

/**
 * Plan 26 W7 — the ⋯ menu and what it opens.
 *
 * The menu is Realm's own (`Menu`): these tests click the row a person would, and pin what the pane
 * does with it. What they also pin is the rule the whole feature is built around: nothing the menu
 * opens is drawn over the page.
 */
describe("BrowserPane — the ⋯ menu (Plan 26 W7)", () => {
  paneTestEnv();
  // Unmount while the bridges are still in place: a pane closed with its find strip up takes the
  // page's highlight down on the way out, and that call needs a bridge to go to.
  afterEach(() => { cleanup(); });

  const sessionItem = item("i2", "s1", { kind: "session", refId: "se1", title: "Session" });
  const mount = async (over: { withSession?: boolean; focused?: boolean } = {}) => {
    const f = fakeBridges({ url: "https://example.com/login" });
    setBrowserBridgesForTests(f.bridges);
    const store = createAppStore(fakeApi());
    const items = over.withSession === false ? [browserItem()] : [browserItem(), sessionItem];
    store.setState({ items, layout: gridPreset("two-col", items.map((i) => i.id)), focusedLeafId: null, activeSpaceId: "s1" });
    const view = render(<StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible focused={over.focused} /><Toasts /></StoreContext.Provider>);
    await settle();
    act(() => f.emit(state({ url: "https://example.com/login", title: "Sign in" })));
    return { f, store, ...view };
  };
  /** Let the menu's exit and whatever the row started run out. */
  const settleMenu = () => act(async () => { await vi.advanceTimersByTimeAsync(200); });
  /** Press ⋯ and leave the menu up. */
  const openMenu = async () => {
    await openOver(screen.getByRole("button", { name: "More" }));
    return screen.getByRole("menu", { name: "More" });
  };
  const rowNamed = (menu: HTMLElement, name: string) =>
    [...menu.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.querySelector(".menu-label")?.textContent === name)!;
  /** Press ⋯ and click the row a person would: its name, or a submenu's name and then a row in it. */
  const choose = async (...path: string[]) => {
    let menu = await openMenu();
    for (const name of path) {
      const row = rowNamed(menu, name);
      expect(row, name).toBeTruthy();
      await openOver(row);
      if (row.dataset.submenu !== undefined) menu = screen.getByRole("menu", { name });
    }
    await settleMenu();
  };
  /** A menu's rows as drawn: a name, "—" for a line, and "✓ " before a ticked one. */
  const rowsIn = (menu: HTMLElement) => [...menu.querySelector(".menu-list")!.children].map((el) =>
    el.classList.contains("menu-sep") ? "—" : `${el.getAttribute("aria-checked") === "true" ? "✓ " : ""}${el.querySelector(".menu-label")?.textContent ?? ""}`);
  /** The rows of the submenu `name`, opened from a fresh ⋯ menu and then put away. */
  const submenuRows = async (name: string) => {
    const menu = await openMenu();
    await openOver(rowNamed(menu, name));
    const rows = rowsIn(screen.getByRole("menu", { name }));
    await act(async () => { fireEvent.keyDown(window, { key: "Escape" }); });
    await act(async () => { fireEvent.keyDown(window, { key: "Escape" }); });
    await settleMenu();
    return rows;
  };

  it("⋯ is the chrome's last control, and opens Realm's menu, built from what main reads off the view", async () => {
    const { f, container } = await mount();
    expect(container.querySelector(".browser-chrome > button:last-of-type")).toHaveAccessibleName("More");
    const menu = await openMenu();
    expect(f.calls).toContain("menu-state:b1");
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "true");
    expect(rowsIn(menu).slice(0, 4)).toEqual(["Open in incognito tab", "Open in default browser", "—", "Find in page…"]);
    // Pressed again, it goes, and nothing ran.
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "More" })); });
    await settleMenu();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(f.calls.filter((c) => /^(find|print|zoom|screenshot|clear-data)/.test(c))).toEqual([]);
  });

  it("asks main for the view's facts on the press, once, so the menu does not wait for them after the click", async () => {
    // THE mutants: ask only on the click (the press's time is spent waiting); ask on both (twice the reads).
    const { f } = await mount();
    const more = screen.getByRole("button", { name: "More" });
    fireEvent.pointerDown(more);
    expect(f.calls.filter((c) => c === "menu-state:b1")).toHaveLength(1);
    await openOver(more);
    expect(screen.getByRole("menu", { name: "More" })).toBeInTheDocument();
    expect(f.calls.filter((c) => c === "menu-state:b1")).toHaveLength(1);
  });

  it("an Escape typed while main is still reading the view takes the menu back before it is drawn", async () => {
    // THE mutant: only the drawn menu listens for Escape. The key is lost, and the menu opens after it.
    const { f } = await mount();
    let answer: (m: BrowserMenuState) => void = () => {};
    f.bridges.host.menuState = () => new Promise((res) => { answer = res; });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "More" })); });
    fireEvent.keyDown(window, { key: "Escape" });
    await act(async () => { answer({ zoom: 1, canZoomIn: true, canZoomOut: true, back: [], forward: [], blocked: [], saved: [], shareTargets: [], incognito: false, defaultBrowser: null }); await vi.advanceTimersByTimeAsync(40); });
    expect(document.querySelector(".popover.menu")).toBeNull();
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-expanded", "false");
  });

  it("Find in page opens a strip ABOVE the view — never inside it, where the page would cover it", async () => {
    const { container } = await mount();
    await choose("Find in page…");
    const strip = container.querySelector(".browser-find")!;
    const host = container.querySelector(".browser-view-host")!;
    expect(strip).toBeInTheDocument();
    // THE mutant: render the strip in the view host, floating. The view paints over it there.
    expect(host.contains(strip)).toBe(false);
    expect(host.querySelector(".browser-find, [role=search], input")).toBeNull();
    expect(strip.parentElement).toBe(host.closest(".browser-body")!.parentElement);
    expect(strip.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Find in page" })).toHaveFocus();
  });

  it("typing searches the page, Return steps forward, ⇧Return back, and the count is the page's", async () => {
    const { f } = await mount();
    await choose("Find in page…");
    const field = screen.getByRole("textbox", { name: "Find in page" });
    fireEvent.change(field, { target: { value: "sign" } });
    expect(f.calls.at(-1)).toBe("find:b1:sign:start");
    act(() => f.found({ activeMatchOrdinal: 1, matches: 3 }));
    expect(screen.getByRole("search")).toHaveTextContent("1 of 3");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(f.calls.at(-1)).toBe("find:b1:sign:next");
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(f.calls.at(-1)).toBe("find:b1:sign:previous");
    fireEvent.click(screen.getByRole("button", { name: "Next match" }));
    expect(f.calls.at(-1)).toBe("find:b1:sign:next");
    // Another pane's answer is not this one's count.
    act(() => f.found({ browserId: "b2", activeMatchOrdinal: 9, matches: 9 }));
    expect(screen.getByRole("search")).toHaveTextContent("1 of 3");
    act(() => f.found({ activeMatchOrdinal: 0, matches: 0 }));
    expect(screen.getByRole("search")).toHaveTextContent("No matches");
  });

  it("a navigation ends the search: the next step starts a new one rather than continuing a dead session", async () => {
    const { f } = await mount();
    await choose("Find in page…");
    const field = screen.getByRole("textbox", { name: "Find in page" });
    fireEvent.change(field, { target: { value: "item" } });
    act(() => f.found({ activeMatchOrdinal: 2, matches: 4 }));
    act(() => f.emit(state({ url: "https://example.com/next", title: "Next" })));
    expect(screen.getByRole("search")).not.toHaveTextContent("of 4");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(f.calls.at(-1)).toBe("find:b1:item:start");
  });

  it("Escape closes the strip and takes the page's highlight with it", async () => {
    const { f } = await mount();
    await choose("Find in page…");
    const field = screen.getByRole("textbox", { name: "Find in page" });
    fireEvent.change(field, { target: { value: "sign" } });
    const ev = createEvent.keyDown(field, { key: "Escape" });
    fireEvent(field, ev);
    // Consumed, so the window's Escape (interrupt the focused session) does not also fire.
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.queryByRole("search")).toBeNull();
    expect(f.calls).toContain("stop-find:b1");
  });

  it("⌘F pressed in the PAGE reaches this pane through main — and another pane's does not open this one", async () => {
    const { f } = await mount();
    act(() => f.requestFind("b2"));
    expect(screen.queryByRole("search")).toBeNull();
    act(() => f.requestFind("b1"));
    expect(screen.getByRole("textbox", { name: "Find in page" })).toHaveFocus();
  });

  it("⌘F in the chrome opens it while this pane is the focused one, and only then", async () => {
    const unfocused = await mount({ focused: false });
    fireEvent.keyDown(screen.getByLabelText("Address"), { key: "f", metaKey: true });
    expect(screen.queryByRole("search")).toBeNull();
    unfocused.unmount();

    await mount({ focused: true });
    // ⌘⇧F is pane focus; it must not open find on the way past.
    fireEvent.keyDown(screen.getByLabelText("Address"), { key: "f", metaKey: true, shiftKey: true });
    expect(screen.queryByRole("search")).toBeNull();
    const ev = createEvent.keyDown(screen.getByLabelText("Address"), { key: "f", metaKey: true });
    fireEvent(screen.getByLabelText("Address"), ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(screen.getByRole("textbox", { name: "Find in page" })).toBeInTheDocument();
  });

  it("Open in <browser> asks main for the view's own page, and writes nothing to the pane's row", async () => {
    const { f } = await mount();
    const before = f.updates.length;
    await choose("Open in default browser");
    expect(f.calls).toContain("open-external:b1");
    expect(f.updates).toHaveLength(before);
    expect(document.querySelector(".toast")).toBeNull();
    // Main refuses anything but http and https; the pane says so rather than doing nothing.
    f.bridges.host.openExternal = async () => false;
    await choose("Open in default browser");
    expect(document.querySelector(".toast")).toHaveTextContent("Only web pages can open in another browser.");
  });

  it("Print, Zoom and History reach the view they were chosen for", async () => {
    const { f } = await mount();
    await choose("Print…");
    await choose("Zoom in");
    f.setMenuState({ zoom: 1.25, back: [{ index: 0, label: "Home" }], forward: [{ index: 2, label: "Docs" }] });
    await choose("Actual size (125%)");
    await choose("History", "Home");
    expect(f.calls).toEqual(expect.arrayContaining(["print:b1", "zoom:b1:in", "zoom:b1:reset", "go-to-index:b1:0"]));
    expect(await submenuRows("History")).toEqual(["Docs", "✓ Sign in", "Home"]);
  });

  it("Take a screenshot saves into the space's folder and lands in the session's prompter", async () => {
    const { f, store } = await mount();
    await choose("Take a screenshot");
    expect(f.calls).toContain("screenshot-dir:s1");
    expect(f.calls).toContain("screenshot:b1:/tmp/space/screenshots");
    expect(store.getState().pendingAttachments.se1).toEqual([{
      path: "/tmp/space/screenshots/example.com-2026-10-01T19-30-05.png", mime: "image/png",
      name: "example.com-2026-10-01T19-30-05.png", size: 2048,
    }]);
    expect(screen.getByRole("status")).toHaveTextContent("Added example.com-2026-10-01T19-30-05.png to Session.");
  });

  it("…with no session to take it, it is still saved, and the receipt says where", async () => {
    const { store } = await mount({ withSession: false });
    await choose("Take a screenshot");
    expect(store.getState().pendingAttachments).toEqual({});
    expect(screen.getByRole("status")).toHaveTextContent("Saved example.com-2026-10-01T19-30-05.png to screenshots/");
  });

  it("…and a capture that failed says why instead of attaching nothing", async () => {
    const { f, store } = await mount();
    f.setScreenshotResult({ ok: false, error: "The page had nothing on screen to capture." });
    await choose("Take a screenshot");
    expect(store.getState().pendingAttachments.se1 ?? []).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("nothing on screen");
  });

  it("Downloads saves a blocked file with the server's folder, and shows a saved one in the Finder", async () => {
    const { f } = await mount();
    f.setMenuState({
      blocked: [{ id: "bd_1", name: "week-3.pdf", ts: 1 }],
      saved: [{ id: "sd_1", name: "report.pdf", path: "/tmp/proj/downloads/report.pdf", ts: 2 }],
    });
    expect(await submenuRows("Downloads")).toEqual(["Save week-3.pdf", "—", "Show report.pdf in Finder"]);
    await choose("Downloads", "Save week-3.pdf");
    expect(f.calls).toContain("save:b1:bd_1:/tmp/proj/downloads");
    await choose("Downloads", "Show report.pdf in Finder");
    expect(f.calls).toContain("reveal:/tmp/proj/downloads/report.pdf");
    expect(screen.queryByText(/Nothing is at/)).toBeNull();
  });

  it("says so when a saved download has gone, rather than doing nothing", async () => {
    // THE MUTANT: drop the answer from `reveal`. The Finder shows nothing for a path with no file, so
    // the click would do nothing at all — the report that started the reveal fix.
    const { f } = await mount();
    f.setMenuState({ blocked: [], saved: [{ id: "sd_2", name: "old.pdf", path: "/tmp/gone/old.pdf", ts: 3 }] });
    await choose("Downloads", "Show old.pdf in Finder");
    expect(f.calls).toContain("reveal:/tmp/gone/old.pdf");
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText("Nothing is at /tmp/gone/old.pdf. It may have been moved or deleted.")).toBeTruthy();
  });

  it("Clear browsing data says so only when it happened — main asks first, and Cancel is a no", async () => {
    const { f } = await mount();
    f.setCleared(false);
    await choose("Clear browsing data…");
    // Main is told WHICH pane, because the partition it clears is that pane's profile's.
    expect(f.calls).toContain("clear-data:b1");
    expect(screen.queryByRole("status")).toBeNull();
    expect(f.calls).not.toContain("clear-history:p1");
    f.setCleared(true);
    await choose("Clear browsing data…");
    expect(screen.getByRole("status")).toHaveTextContent("This profile's browser panes are signed out");
    // …and the pages it showed go too, or the address field would go on suggesting them — the pane's
    // own profile's pages, which the server names.
    expect(f.calls).toContain("clear-history:p1");
  });

  it("Open in incognito tab opens this page's address in a new incognito tab", async () => {
    const { store } = await mount();
    const open = vi.fn(async () => {});
    store.setState({ openInIncognito: open });
    await choose("Open in incognito tab");
    expect(open).toHaveBeenCalledWith("https://example.com/login");
  });

  it("Share this site's sign-in copies into the profile chosen, and the receipt names the site and the profile", async () => {
    /* THE mutants: share into the pane's own profile, or say "Shared" when main copied nothing — the
       person would open the other profile and find themselves signed out. */
    const { f } = await mount();
    f.setMenuState({ shareTargets: [{ id: "p2", name: "School" }] });
    await choose("Share this site's sign-in with", "School");
    expect(f.calls).toContain("share-signin:b1:p2");
    expect(screen.getByRole("status")).toHaveTextContent("Shared example.com's sign-in with School.");
    f.setShareResult({ ok: true, profileName: "School", host: "example.com", copied: 0 });
    await choose("Share this site's sign-in with", "School");
    expect(screen.getByRole("status")).toHaveTextContent("This pane has no sign-in for example.com, so nothing was shared with School.");
    f.setShareResult({ ok: false, error: "That profile no longer exists." });
    await choose("Share this site's sign-in with", "School");
    expect(screen.getByRole("status")).toHaveTextContent("That profile no longer exists.");
  });

  it("Device size reaches the view, and the pane's ground frames the device's box", async () => {
    const { f, container } = await mount();
    await choose("Device size", "iPhone · 390px");
    expect(f.calls).toContain("set-device:b1:phone");
    // Main answers on the state channel — which is also how a pane that remounts learns it.
    act(() => f.emit(state({ url: "https://example.com/login", title: "Sign in", device: "phone" })));
    expect(container.querySelector(".browser-view-host")).toHaveAttribute("data-device", "phone");
    expect((await submenuRows("Device size")).filter((r) => r.startsWith("✓ "))).toEqual(["✓ iPhone · 390px"]);
    await choose("Device size", "Fit the pane");
    expect(f.calls).toContain("set-device:b1:null");
    act(() => f.emit(state({ url: "https://example.com/login", title: "Sign in", device: null })));
    expect(container.querySelector(".browser-view-host")).not.toHaveAttribute("data-device");
  });

  it("Browser settings opens Settings on Sign-ins", async () => {
    const { store } = await mount();
    await choose("Browser settings");
    expect(store.getState().pageOverlay?.kind).toBe("settings-page");
    expect(store.getState().settingsPageTab).toBe("signins");
  });
});

/**
 * Plan 26 W7c — what the address field suggests while it is being typed in. The pane's own history
 * comes from the server (`browsers.suggest`); these pin what the pane does with it: when it asks, where
 * the list is drawn, and what each key does.
 */
describe("BrowserPane — address suggestions (Plan 26 W7c)", () => {
  paneTestEnv();
  afterEach(() => { cleanup(); });

  const PAGES: BrowserHistoryPage[] = [
    { url: "https://docs.example/start", title: "Getting started", visits: 5, lastVisitAt: 10, favicon: "" },
    { url: "https://docs.example/config", title: "Configuration", visits: 2, lastVisitAt: 20, favicon: "" },
    { url: "https://dogs.example/", title: "", visits: 1, lastVisitAt: 30, favicon: "" },
  ];
  const mount = async () => {
    const f = fakeBridges({ url: "https://example.com/" });
    f.setHistory(PAGES);
    setBrowserBridgesForTests(f.bridges);
    const view = render(<StoreContext.Provider value={createAppStore(fakeApi())}><BrowserPane item={browserItem()} visible /></StoreContext.Provider>);
    await settle();
    act(() => f.emit(state({ url: "https://example.com/", title: "Example" })));
    return { f, ...view };
  };
  const field = () => screen.getByLabelText("Address");
  const type = async (...texts: string[]) => {
    fireEvent.focus(field());
    for (const t of texts) fireEvent.change(field(), { target: { value: t } });
    await act(async () => { await vi.advanceTimersByTimeAsync(SUGGEST_DEBOUNCE_MS + 1); });
  };
  const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
  const press = (key: string, init: Record<string, unknown> = {}) => fireEvent.keyDown(field(), { key, ...init });
  const enter = async () => { await act(async () => { fireEvent.submit(field().closest("form")!); await vi.advanceTimersByTimeAsync(0); }); };

  it("focusing the field shows the page's address, not a list — a list is for text someone types", async () => {
    const { f } = await mount();
    fireEvent.focus(field());
    await act(async () => { await vi.advanceTimersByTimeAsync(SUGGEST_DEBOUNCE_MS * 2); });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(f.calls.some((c) => c.startsWith("suggest:"))).toBe(false);
  });

  it("typing lists the space's visited pages that match, best first, then a search for the text", async () => {
    const { f } = await mount();
    // A word typed at speed is one question, not one per letter.
    await type("d", "do", "doc", "docs");
    expect(f.calls.filter((c) => c.startsWith("suggest:"))).toEqual(["suggest:s1:docs"]);
    expect(options()).toEqual([
      "Getting starteddocs.example/start",
      "Configurationdocs.example/config",
      "Search the web for “docs”",
    ]);
    // A combobox the way a screen reader expects one: expanded, pointing at its list.
    expect(field()).toHaveAttribute("aria-expanded", "true");
    expect(field()).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
  });

  it("a page row wears the icon the page last showed, and one that showed none keeps the history's clock", async () => {
    // THE mutant: the clock on every row. The row for a site the person knows by its mark says nothing of it.
    const f = fakeBridges({ url: "https://example.com/" });
    f.setHistory([{ ...PAGES[0]!, favicon: ICON }, PAGES[1]!]);
    setBrowserBridgesForTests(f.bridges);
    render(<StoreContext.Provider value={createAppStore(fakeApi())}><BrowserPane item={browserItem()} visible /></StoreContext.Provider>);
    await settle();
    await type("docs");
    const rows = screen.getAllByRole("option");
    expect(rows[0]!.querySelector("img.page-icon")?.getAttribute("src")).toBe(ICON);
    expect(rows[1]!.querySelector("img")).toBeNull();
    expect(rows[1]!.querySelector("svg")).not.toBeNull();
  });

  it("the list is a strip ABOVE the view — never a dropdown inside it, where the page would cover it", async () => {
    const { container } = await mount();
    await type("docs");
    const list = screen.getByRole("listbox");
    const host = container.querySelector(".browser-view-host")!;
    // THE mutant: draw it floating in the view host. The native view paints over everything there.
    expect(host.contains(list)).toBe(false);
    expect(list.parentElement).toBe(host.closest(".browser-body")!.parentElement);
    expect(list.compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(popupsIn(container)).toEqual(["More"]);
  });

  it("↓ moves onto a row and Return opens that page", async () => {
    const { f } = await mount();
    await type("docs");
    press("ArrowDown");
    expect(screen.getAllByRole("option")[0]).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0]!.id);
    press("ArrowDown");
    await enter();
    expect(f.calls).toContain("navigate:b1:https://docs.example/config");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("↑ back past the first row returns to the field, and Return goes where the text says", async () => {
    const { f } = await mount();
    await type("docs");
    press("ArrowDown"); press("ArrowUp"); press("ArrowUp");
    expect(screen.getAllByRole("option").every((o) => o.getAttribute("aria-selected") === "false")).toBe(true);
    await enter();
    expect(f.calls).toContain("navigate:b1:docs");
  });

  it("the search row searches the typed text, even when it looks like an address", async () => {
    const { f } = await mount();
    await type("docs.example");
    for (let i = 0; i < 5; i++) press("ArrowDown"); // held at the last row, which is the search
    expect(screen.getAllByRole("option").at(-1)).toHaveAttribute("aria-selected", "true");
    await enter();
    expect(f.calls).toContain("search:b1:docs.example");
    expect(f.calls.some((c) => c.startsWith("navigate:"))).toBe(false);
  });

  it("Escape closes the list and puts the page's own address back in the field", async () => {
    await mount();
    await type("docs");
    press("Escape");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(field()).toHaveValue("https://example.com/");
  });

  it("a click picks the row — the press keeps the field's focus, so the list is still there to click", async () => {
    const { f } = await mount();
    await type("dog");
    const row = screen.getAllByRole("option")[0]!;
    // A page with no title is named by its address rather than drawn as a blank row.
    expect(row).toHaveTextContent("dogs.example");
    const down = createEvent.mouseDown(row);
    fireEvent(row, down);
    expect(down.defaultPrevented).toBe(true);
    await act(async () => { fireEvent.click(row); await vi.advanceTimersByTimeAsync(0); });
    expect(f.calls).toContain("navigate:b1:https://dogs.example/");
  });

  it("an answer that arrives after the text has moved on is dropped, not shown against the wrong words", async () => {
    const { f } = await mount();
    f.holdSuggestions();
    await type("do");
    await type("docs");
    expect(f.heldSuggest.map((h) => h.query)).toEqual(["do", "docs"]);
    await act(async () => { f.heldSuggest[1]!.release(); await vi.advanceTimersByTimeAsync(0); });
    expect(options()).not.toContain("dogs.exampledogs.example");
    // THE mutant: no staleness check. The earlier question's answer lands last and wins.
    await act(async () => { f.heldSuggest[0]!.release(); await vi.advanceTimersByTimeAsync(0); });
    expect(options().some((o) => o?.includes("dogs.example"))).toBe(false);
    expect(options()).toHaveLength(3);
  });
});

/**
 * Plan 26 W6 — a blank tab's Recently visited. The pages come from the server (`browsers.recent`);
 * these pin what the pane does with them: when it asks, where a chosen one goes, and that a clear
 * takes the list down with the history it was read from.
 */
describe("BrowserPane — Recently visited on a blank tab (Plan 26 W6)", () => {
  paneTestEnv();
  afterEach(() => { cleanup(); });

  const RECENT: BrowserHistoryPage[] = [
    { url: "https://jobs.example/delta", title: "Delta careers", visits: 1, lastVisitAt: 30, favicon: "" },
    { url: "https://docs.example/start", title: "Getting started", visits: 4, lastVisitAt: 20, favicon: "" },
  ];
  const mount = async (row: Partial<Browser> = {}) => {
    const f = fakeBridges(row);
    f.setRecent(RECENT);
    setBrowserBridgesForTests(f.bridges);
    const view = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    return { f, ...view };
  };
  const reads = (f: ReturnType<typeof fakeBridges>) => f.calls.filter((c) => c.startsWith("recent:"));
  const listed = () => {
    const section = screen.queryByRole("region", { name: "Recently visited" });
    return section ? within(section).getAllByRole("button").map((b) => b.textContent) : null;
  };
  const clearData = () => pickFromMore("Clear browsing data…");

  it("each page wears the icon it last showed, and one that showed none the browser's glyph", async () => {
    const f = fakeBridges();
    f.setRecent([{ ...RECENT[0]!, favicon: ICON }, RECENT[1]!]);
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(screen.getByRole("button", { name: "Delta careers" }).querySelector("img.page-icon")?.getAttribute("src")).toBe(ICON);
    expect(screen.getByRole("button", { name: "Getting started" }).querySelector("img")).toBeNull();
  });

  it("a tab with a page asks for none and draws no new-tab page", async () => {
    // THE mutant: read them whenever the pane is visible, page or not.
    const { f } = await mount({ url: "https://example.com/" });
    expect(reads(f)).toEqual([]);
    expect(screen.queryByRole("region", { name: "New tab" })).toBeNull();
  });

  it("asks again each time the blank page comes back on screen, and never per render", async () => {
    /* THE mutants: ask on every render, and each letter typed into the address field is a read; ask
       once and keep it, and a side pane's blank tab — kept mounted while its neighbours browse —
       comes back listing the pages from before they went anywhere. */
    const { f, rerender } = await mount();
    const field = screen.getByLabelText("Address");
    fireEvent.focus(field);
    for (const t of ["d", "do", "doc"]) fireEvent.change(field, { target: { value: t } });
    await act(async () => { await vi.advanceTimersByTimeAsync(SUGGEST_DEBOUNCE_MS + 1); });
    fireEvent.blur(field);
    expect(reads(f)).toEqual(["recent:s1"]);
    rerender(<BrowserPane item={browserItem()} visible={false} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(reads(f)).toHaveLength(1);
    f.setRecent([RECENT[1]!]);
    rerender(<BrowserPane item={browserItem()} visible />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(reads(f)).toHaveLength(2);
    expect(listed()).toEqual(["Getting started"]);
  });

  it("Clear browsing data takes the list down once main has cleared — and a Cancel leaves it", async () => {
    // THE mutant: keep the list as it was read. The page would go on naming what was just forgotten.
    const { f } = await mount();
    f.setCleared(false);
    await clearData();
    expect(listed()).toEqual(["Delta careers", "Getting started"]);
    f.setCleared(true);
    await clearData();
    expect(f.calls).toContain("clear-history:p1");
    expect(listed()).toBeNull();
  });

  it("…and so does a clear chosen in another pane, since the history is one for every pane", async () => {
    const f = fakeBridges();
    f.setRecent(RECENT);
    setBrowserBridgesForTests(f.bridges);
    const { container } = render(<>
      <BrowserPane item={browserItem()} visible />
      <BrowserPane item={item("i2", "s1", { kind: "browser", refId: "b2", title: "Browser" })} visible />
    </>);
    await settle();
    expect(container.querySelectorAll(".new-tab-section[aria-label='Recently visited']")).toHaveLength(2);
    await clearData(); // the second pane's ⋯
    expect(container.querySelectorAll(".new-tab-section[aria-label='Recently visited']")).toHaveLength(0);
  });
});

/**
 * Plan 26 W7d — annotate, the pane's half. The pins and the toolbar are drawn in the page (main's
 * injected annotator, tested against a real DOM in annotator.test.ts); what the pane owns is the
 * button's lit state and where a Send lands: ONE chip, every pinned element under it, and the
 * screenshot of the pins attached beside it.
 */
describe("BrowserPane — annotate (Plan 26 W7d)", () => {
  paneTestEnv();
  afterEach(() => { cleanup(); });

  const el = (n: number): BrowserPickedElement => ({
    ref: 40 + n, url: "https://example.com/list", title: "List", rect: { x: 0, y: 0, w: 10, h: 10 },
    selector: `li:nth-of-type(${n})`, tag: "li", role: "listitem", name: `Item ${n}`, text: `Item ${n}`, html: "<li></li>",
  });
  const SHOT = { path: "/tmp/space/screenshots/example.com-2026-10-01T19-30-05-annotations.png", name: "example.com-2026-10-01T19-30-05-annotations.png", size: 4096 };
  const sessionItem = item("i2", "s1", { kind: "session", refId: "se1", title: "Session" });
  const mount = async (over: { withSession?: boolean } = {}) => {
    const f = fakeBridges({ url: "https://example.com/list" });
    setBrowserBridgesForTests(f.bridges);
    const store = createAppStore(fakeApi());
    const items = over.withSession === false ? [browserItem()] : [browserItem(), sessionItem];
    store.setState({ items, layout: gridPreset("two-col", items.map((i) => i.id)), focusedLeafId: null });
    const view = render(<StoreContext.Provider value={store}><BrowserPane item={browserItem()} visible /><Toasts /></StoreContext.Provider>);
    await settle();
    return { f, store, ...view };
  };
  /** Annotate lives in the ⋯ menu: its row arms it, and pressing it again while armed ends it. */
  const press = () => pickFromMore("Pin elements to send together");

  it("arms from the ⋯ menu with where its screenshot goes, and the row again ends it", async () => {
    const { f } = await mount();
    await press();
    expect(f.calls).toContain("annotate:b1:/tmp/space/screenshots");
    await press();
    expect(f.calls).toContain("cancel-annotate:b1");
  });

  it("Send lands as ONE chip carrying every pin, in order, with the screenshot of the pins attached", async () => {
    /* THE mutant: one chip per pin. Three pins would be three chips in the prompter, and the thing the
       user did — mark three places on one page as one remark — would be lost in the draft. */
    const { f, store } = await mount();
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "sent", elements: [el(1), el(2), el(3)], shot: SHOT }); await vi.advanceTimersByTimeAsync(0); });
    const st = store.getState();
    expect(st.drafts.se1).toBe("@[3 annotations] ");
    expect(st.draftElements.se1!.map((c) => [c.label, c.pin, (c.element as BrowserPickedElement).ref, c.shot])).toEqual([
      ["3 annotations", 1, 41, SHOT.name], ["3 annotations", 2, 42, SHOT.name], ["3 annotations", 3, 43, SHOT.name],
    ]);
    expect(st.pendingAttachments.se1).toEqual([{ path: SHOT.path, mime: "image/png", name: SHOT.name, size: 4096 }]);
    expect(screen.getByRole("status")).toHaveTextContent("Added 3 annotations to Session.");
  });

  it("a Send whose page would not draw still lands its pins, naming no screenshot", async () => {
    const { f, store } = await mount();
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "sent", elements: [el(1)], shot: null }); await vi.advanceTimersByTimeAsync(0); });
    expect(store.getState().drafts.se1).toBe("@[1 annotation] ");
    expect(store.getState().draftElements.se1![0]).not.toHaveProperty("shot");
    expect(store.getState().pendingAttachments.se1 ?? []).toEqual([]);
  });

  it("a page that navigates says its pins went with it; a close the user chose says nothing", async () => {
    const { f } = await mount();
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "left" }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("status")).toHaveTextContent("The page changed, so its pins were cleared.");
    // Arming again takes the pane's last receipt down; only a new one would put one back.
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "closed" }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("a Send with nowhere to go says so rather than dropping the pins", async () => {
    const { f, store } = await mount({ withSession: false });
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "sent", elements: [el(1)], shot: SHOT }); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByRole("status")).toHaveTextContent("open a session pane in this group first");
    expect(store.getState().drafts).toEqual({});
  });

  it("a draft that cannot carry that many more elements refuses the whole annotation, and says so", async () => {
    const { f, store } = await mount();
    for (let i = 0; i < 7; i++) store.getState().addElementChip("se1", { ...el(10 + i), name: `Pick ${i}` });
    await press();
    await act(async () => { f.settleAnnotate({ outcome: "sent", elements: [el(1), el(2)], shot: SHOT }); await vi.advanceTimersByTimeAsync(0); });
    expect(store.getState().draftElements.se1).toHaveLength(7);
    expect(store.getState().pendingAttachments.se1 ?? []).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("already carrying as many picked elements as one message can");
  });

  it("closing the pane takes the page's pins and toolbar down with it", async () => {
    const { f, unmount } = await mount();
    await press();
    await act(async () => { unmount(); });
    expect(f.calls).toContain("cancel-annotate:b1");
  });
});

describe("BrowserPane — DevTools", () => {
  paneTestEnv();
  beforeEach(() => { localStorage.clear(); });

  async function mounted(f = fakeBridges({ url: "https://example.com" })) {
    setBrowserBridgesForTests(f.bridges);
    const view = render(<BrowserPane item={browserItem()} visible focused />);
    await settle();
    return { f, ...view };
  }

  it("has no page, has nothing to inspect", async () => {
    const f = fakeBridges();
    setBrowserBridgesForTests(f.bridges);
    render(<BrowserPane item={browserItem()} visible />);
    await settle();
    expect(screen.getByLabelText("DevTools")).toBeDisabled();
  });

  it("the bar's button docks DevTools under the page and syncs their view beside it", async () => {
    const { f, container } = await mounted();
    const button = screen.getByLabelText("DevTools");
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelector(".browser-devtools-host")).toBeNull();
    await act(async () => { fireEvent.click(button); await vi.advanceTimersByTimeAsync(20); });
    expect(f.calls).toContain("devtools:b1:toggle");
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector(".browser-stage")).toHaveAttribute("data-devtools", "bottom");
    expect(container.querySelector(".browser-devtools-host")).not.toBeNull();
    expect(screen.getByRole("separator", { name: "DevTools size" })).toHaveAttribute("aria-orientation", "horizontal");
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(f.devtoolsBounds.at(-1)).toMatchObject({ id: "b1", visible: true });
    await act(async () => { fireEvent.click(button); await vi.advanceTimersByTimeAsync(20); });
    expect(container.querySelector(".browser-devtools-host")).toBeNull();
  });

  it("asks main on mount, so DevTools left open on a tab are there when it comes back", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    f.setDevToolsOpen(true);
    const { container } = await mounted(f);
    expect(f.calls).toContain("devtools:b1:state");
    expect(container.querySelector(".browser-devtools-host")).not.toBeNull();
  });

  it("opens when main says so (Inspect Element, ⌥⌘I in the page) — and only for its own browser", async () => {
    const { f, container } = await mounted();
    act(() => f.devtoolsChanged(true, "b2"));
    expect(container.querySelector(".browser-devtools-host")).toBeNull();
    act(() => f.devtoolsChanged(true));
    expect(container.querySelector(".browser-devtools-host")).not.toBeNull();
    act(() => f.devtoolsChanged(false));
    expect(container.querySelector(".browser-devtools-host")).toBeNull();
  });

  it("the dock button moves DevTools to the right and back, and the side is kept for the next pane", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    f.setDevToolsOpen(true);
    const { container, unmount } = await mounted(f);
    fireEvent.click(screen.getByLabelText("Dock DevTools to the right"));
    expect(container.querySelector(".browser-stage")).toHaveAttribute("data-devtools", "right");
    expect(screen.getByRole("separator", { name: "DevTools size" })).toHaveAttribute("aria-orientation", "vertical");
    expect(screen.getByLabelText("Dock DevTools to the bottom")).toBeInTheDocument();
    unmount();
    const again = await mounted(f);
    expect(again.container.querySelector(".browser-stage")).toHaveAttribute("data-devtools", "right");
  });

  it("the split's arrows resize DevTools toward the page, keep the page its least, and save the size", async () => {
    const f = fakeBridges({ url: "https://example.com" });
    f.setDevToolsOpen(true);
    const { container } = await mounted(f);
    const split = screen.getByRole("separator", { name: "DevTools size" });
    expect(split).toHaveAttribute("aria-valuenow", "320");
    // The stage is 400 tall, so the page keeps 160 of it and DevTools take at most 240.
    fireEvent.keyDown(split, { key: "ArrowDown" });
    expect(split).toHaveAttribute("aria-valuenow", "240");
    fireEvent.keyDown(split, { key: "ArrowDown" });
    expect(split).toHaveAttribute("aria-valuenow", "224");
    expect((container.querySelector(".browser-stage") as HTMLElement).style.getPropertyValue("--devtools-size")).toBe("224px");
    expect(JSON.parse(localStorage.getItem("realm.browser.devtools")!)).toMatchObject({ side: "bottom", bottom: 224 });
    for (let i = 0; i < 4; i++) fireEvent.keyDown(split, { key: "ArrowUp" });
    expect(split).toHaveAttribute("aria-valuenow", "240");
  });

  it("⌥⌘I in the chrome toggles DevTools while this pane is the focused one", async () => {
    const { f } = await mounted();
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText("Address"), { key: "ˆ", code: "KeyI", metaKey: true, altKey: true });
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(f.calls).toContain("devtools:b1:toggle");
    expect(screen.getByLabelText("DevTools")).toHaveAttribute("aria-pressed", "true");
  });
});

describe("BrowserPane — an incognito tab", () => {
  paneTestEnv();
  afterEach(() => { cleanup(); forgetIncognitoForTests(); });

  const mount = async (row: Partial<Browser> = {}) => {
    const f = fakeBridges(row);
    f.setRecent([{ url: "https://jobs.example/delta", title: "Delta careers", visits: 1, lastVisitAt: 30, favicon: "" }]);
    setBrowserBridgesForTests(f.bridges);
    const view = render(<BrowserPane item={browserItem()} visible />);
    await settle();
    return { f, ...view };
  };

  it("says so ahead of the address field, by its mark and one word, with the sentence on the tooltip", async () => {
    const { container } = await mount({ incognito: true, title: "Incognito" });
    const marker = container.querySelector(".browser-chrome > .browser-incognito")!;
    expect(marker).toHaveTextContent(/^Incognito$/);
    expect(marker.querySelector("svg")).not.toBeNull();
    expect(marker).toHaveAttribute("title", "Realm keeps no history, cookies or sign-ins from incognito tabs. They're cleared when you close the last one.");
    // Ahead of the field, which stays the ordinary field.
    expect(marker.nextElementSibling).toHaveClass("browser-address");
  });

  it("an ordinary tab wears no marker", async () => {
    const { container } = await mount();
    expect(container.querySelector(".browser-incognito")).toBeNull();
  });

  it("its blank page is the empty state alone: no tools, no Recently visited, and none asked for", async () => {
    const { f } = await mount({ incognito: true, title: "Incognito" });
    const page = screen.getByRole("region", { name: "Incognito tab" });
    expect(within(page).getByRole("heading", { name: "Incognito tab" })).toBeInTheDocument();
    expect(page).toHaveTextContent("Realm keeps no history, cookies or sign-ins here. They're cleared with your last incognito tab.");
    expect(within(page).queryAllByRole("button")).toEqual([]);
    expect(screen.queryByRole("region", { name: "Recently visited" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Tools" })).toBeNull();
    expect(f.calls.filter((c) => c.startsWith("recent:"))).toEqual([]);
  });

  it("opens on the address it was made for, which its row does not keep", async () => {
    // The server keeps an incognito row's url empty; the store hands the pane the one it was opened on.
    openedIncognito("b1", "https://x.test/a");
    const { f } = await mount({ incognito: true, url: "" });
    expect(f.calls).toContain("create:b1:https://x.test/a:null");
    expect(screen.queryByRole("region", { name: "Incognito tab" })).toBeNull();
  });
});
