import { WebContentsView, app, nativeImage, screen, session, type BrowserWindow, type HandlerDetails, type WebContents, type WindowOpenHandlerResponse } from "electron";
import { FAVICON_MAX_BYTES, type BrowserLoadError, type PaneHealth } from "@realm/contracts";
import {
  BrowserPaneHost, FAVICON_FETCH_MS, PageLoad, UserActivation, browserUserAgent, createFaviconResolver, hostedTab, isCloseShortcut, isFindShortcut, normalizeAddress, popupBounds, popupTitle, readCapped,
  sendAsAgent, shownPage, windowOpenAction, LinkStatus, linkBubbleMaxWidth, linkBubbleRect, linkSkinFrom, type FaviconFetch, type LinkBubbleSurface, type LinkSkin, type HiddenViews, type KeepReason, type PageProcess, type ViewFactory, type ViewRect,
} from "./browser-host";
import { attachTextContextMenu } from "./text-context-menu";
import { DevToolsDock, isDevToolsShortcut, type DevToolsSurface } from "./devtools-dock";
import { TypedSince, pageKeepReason } from "./page-busy";
import { bothReads, coverFields, fitWithin, pageFields, SECRET_FIELDS, WITHHELD, type SecretFields } from "./phone-frame";
import { guardPanePermissions } from "./capture-guard";
import { isIncognitoPartition } from "./incognito-jars";
import type { CdpBinding } from "./browser-agent-host";
import { asDownloadItem, type DownloadDecision, type DownloadItemLike } from "./downloads";
import type { PasskeyCdp } from "./passkeys";
import { cookieToSet, siteCookies, siteOf } from "./cookie-share";
import { checkPaneHealth, endRenderer } from "./pane-health";
import { ArrivalChain } from "./identity-providers";

/*
 * The browser views' session partitions. Persistent and Realm's own: never the user's daily Chrome
 * profile — they log in once inside Realm, and the isolation is structural (capability research §5: no
 * shared cookies/autofill/OAuth grants with any real browser).
 *
 * One per PROFILE (Plan 27 Phase 2), named by realm-server (`Profile.browserPartition`): the first
 * profile kept `persist:browser`, the jar every pane shared before, and every other profile has
 * `persist:browser-<id>`. Everything below that reads or writes a partition takes the one it means.
 */

/** Installs the pane's virtual authenticator and the passkey shim (passkeys.ts). Injected rather
 *  than imported so the factory stays testable and a build without it simply has no passkeys. */
export type PasskeyInstaller = (id: string, cdp: PasskeyCdp) => Promise<void>;

/**
 * How long the first navigation waits for the passkey install before going ahead without it.
 *
 * The install must finish BEFORE the first document runs script — a conditional-mediation get that
 * escapes the shim poisons the modal request the page's own passkey button makes next (passkeys.ts,
 * fact 4). But a pane that never loads is a worse failure than a pane without passkeys, so the wait
 * is bounded and the page wins the tie.
 */
export const PASSKEY_INSTALL_TIMEOUT_MS = 5_000;

/**
 * Put the authenticator and the shim in place before the pane's first real page.
 *
 * The `about:blank` is not ceremony. `WebAuthn.enable` and `addVirtualAuthenticator` answer on a view
 * that has never loaded anything, but `Page.enable`, `Runtime.enable` and `Runtime.addBinding` do
 * not — on a document-less view they never return at all (measured, Electron 37). One in-process
 * navigation to the emptiest document there is gives them something to attach to.
 */
async function installPasskeys(id: string, wc: WebContents, install: PasskeyInstaller, inFront: () => boolean, blank = true): Promise<void> {
  try {
    if (blank) await wc.loadURL("about:blank");
    if (wc.isDestroyed()) return;
    if (!wc.debugger.isAttached()) wc.debugger.attach("1.3");
    await install(id, {
      send: (method, params) => wc.debugger.sendCommand(method, params) as Promise<unknown>,
      onEvent: (cb) => { wc.debugger.on("message", (_e, method, params) => cb(method, params)); },
      inFront,
    });
  } catch {
    // A pane without passkey support is exactly the pane Realm shipped before this existed. A pane
    // whose first navigation never happens is not.
  }
}

/**
 * An icon's bytes, fetched on the pane's own partition — its profile's, the one session that has ever
 * talked to the site for this profile — with no cookies (`credentials: "omit"`) and no referrer (main's
 * requests carry none), and given up past `FAVICON_FETCH_MS` or `FAVICON_MAX_BYTES`. A server error is
 * no answer rather than "no icon": the next page of the site asks again.
 */
const fetchFaviconIn = (partition: string): FaviconFetch => async (url) => {
  const res = await session.fromPartition(partition).fetch(url, { credentials: "omit", signal: AbortSignal.timeout(FAVICON_FETCH_MS) });
  if (res.status >= 500) throw new Error(`favicon ${res.status}`);
  if (!res.ok || !res.body) return null;
  return readCapped(res.body, FAVICON_MAX_BYTES);
};

/** Each page's `UserActivation`, for the agent's CDP binding to send its input through (`asAgent`). */
const activations = new WeakMap<WebContents, UserActivation>();
export const activationOf = (wc: WebContents): UserActivation | undefined => activations.get(wc);
/** How each page was reached (`ArrivalChain`): what lets a saved sign-in follow its site's redirect to
 *  a sign-in provider, and nothing else. */
const arrivals = new WeakMap<WebContents, ArrivalChain>();

/** The icons resolved so far, one memory per partition: a list of icons is a list of the sites they
 *  came from, so one profile's is not another's to reuse, and a clear forgets it (`clearBrowserPartition`).
 *  Shared by every window, as the partitions are. */
const faviconResolvers = new Map<string, ReturnType<typeof createFaviconResolver>>();
const faviconResolverFor = (partition: string) => {
  let resolve = faviconResolvers.get(partition);
  if (!resolve) { resolve = createFaviconResolver(fetchFaviconIn(partition)); faviconResolvers.set(partition, resolve); }
  return resolve;
};

/**
 * The thin Electron half of the browser pane (Plan 11 W1): every decision is in browser-host.ts;
 * this file only touches WebContentsView.
 *
 * Layering: a WebContentsView composites ABOVE the window's DOM, always (wontfix, electron#16854) —
 * that is why W2's no-overlay layout exists and why the pane's own chrome is inline-only. On macOS
 * the window is transparent-backed for sidebar vibrancy; the view must paint opaque (white, the
 * neutral ground most pages assume) so no vibrancy material ever shines through page transparency.
 * Within its bounds it covers the renderer; outside them it does not exist — nothing else to verify.
 */
export function electronViewFactory(
  win: BrowserWindow,
  onView?: (id: string, wc: WebContents | null, view?: WebContentsView) => void,
  installPasskeysFor?: PasskeyInstaller,
  typedInto?: (wc: WebContents) => boolean,
  devtools?: { inspect(id: string, x: number, y: number): void; toggle(id: string): void },
  links?: LinkStatus<WebContents>,
): ViewFactory {
  return (id, hooks, partition, opened) => {
    applyBrowserUserAgent(partition);
    // An incognito tab has no authenticator: none of its profile's passkeys, and none recorded.
    const passkeys = isIncognitoPartition(partition) ? undefined : installPasskeysFor;
    const webPreferences = {
      partition,
      // Untrusted web content: full Chromium sandbox, no node, no preload, isolated world.
      sandbox: true, contextIsolation: true, nodeIntegration: false,
      // A browser pane keeps working while its space is off screen, and Chromium's default
      // undoes that: measured on Electron 37, a `setVisible(false)` WebContentsView drops a 50ms
      // interval to ~1Hz and reports `document.visibilityState === "hidden"`, which pages take as
      // their own cue to stop polling, stall SSE and pause media. With this off, the hidden view
      // ticks at full rate and still reads as visible to the page. Off only to start: a pane hidden
      // past its grace with nothing holding it awake is throttled (throttling-holds.ts).
      backgroundThrottling: false,
      /* Never take the keyboard on a page load. Electron focuses a view's page whenever a navigation
         in it commits (`SetInitialFocus` in `ReadyToCommitNavigation`), and an agent's
         browser_open, browser_navigate or click on a link is a navigation like any other: each one
         pulled the keys out of the prompter the person was typing in. The keyboard moves into a page
         only on the person's own input: their click in it, their Return in the address bar
         (`focusPage`), a tab or popup they pressed for. Chromium's page for a new tab is made with
         these preferences too (`hostedTab`). */
      focusOnNavigation: false,
    };
    // A new tab's page is the one Chromium made for it (`hostedTab`), with these same preferences,
    // already on its way to the page it was opened on.
    const adopted = opened?.page as WebContents | undefined;
    const view = new WebContentsView(adopted ? { webContents: adopted } : { webPreferences });
    view.setBackgroundColor("#ffffffff"); // opaque — the window behind is transparent on macOS
    view.setVisible(false); // hidden until the renderer's first bounds sync places it
    win.contentView.addChildView(view);
    const wc = view.webContents;
    /* The pane's user agent, set before anything can load. Also set on the SESSION below, and both
       are needed rather than either: measured on Electron 37, `session.setUserAgent` reaches views
       created AFTER the call and leaves existing ones on the old string, so the session covers what
       has no view (workers, the partition's own fetches) and this covers the view in hand. One
       derivation feeds both, so they cannot drift. */
    wc.setUserAgent(browserUserAgent(wc.getUserAgent()));
    // A page gets the menu a browser gives it: the text and link commands, and Back/Forward/Reload
    // on empty page. Electron gives a view none of these on its own.
    attachTextContextMenu(wc, {
      page: true,
      // A right-click the agent made opens no menu: a native menu takes the keys the person is typing.
      byPerson: () => activation.personPressed(Date.now()),
      openIncognito: (url) => { if (!win.isDestroyed()) win.webContents.send("links:open-in-realm", url, { incognito: true }); },
      ...(devtools ? { inspect: (x: number, y: number) => devtools.inspect(id, x, y) } : {}),
    });
    onView?.(id, wc, view);

    // The URL the pane was ASKED for, which is what every reader of this view's state wants to hear
    // about — `about:blank` below is Realm's own bootstrap and belongs to nobody's address bar.
    let wanted: string | null = opened?.url ?? null;
    const ready = passkeys && !adopted
      ? Promise.race([
          installPasskeys(id, wc, passkeys, hooks.inFront),
          new Promise<void>((r) => setTimeout(r, PASSKEY_INSTALL_TIMEOUT_MS).unref?.()),
        ])
      : Promise.resolve();
    // A new tab's first page is already loading, so there is no blank page to install ahead of it:
    // the install goes in once that page has a document, and covers every page after it.
    if (passkeys && adopted) wc.once("dom-ready", () => { void installPasskeys(id, wc, passkeys, hooks.inFront, false); });

    /* Guard 1: a page's request for a new window (`windowOpenAction`). A link meant for a tab, pressed
       for, is a new tab beside this one hosting the page Chromium made for it (`hostedTab`); any other
       link is navigated in place; both allowlist-checked. A popup — a sign-in, mostly — is a real
       window, because the page that opened it is waiting for it to post back and close.

       Every popup is this pane's and nobody else's: Chromium makes it in its opener's session (which
       is what lets the two script each other), so it signs in to the pane's profile; it gets the same
       sandbox, the allowlist on every page it goes to, these same rules for its own `window.open`, and
       it closes with the pane. It is a child of the Realm window, so it stays above it. What it does
       not get is the pane's saved passwords and passkeys: those are installed in each of the pane's
       own pages and answer for the one in front, never for another. */
    const popups = new Set<BrowserWindow>();
    /* Whether something was pressed for the window Chromium just made. Chromium knows (its
       `user_gesture`) and passes it to Electron's internal "-add-new-contents" event, which runs just
       before `createWindow` and keeps it to itself (lib/browser/api/web-contents.ts), so it is read
       here off that event, ahead of Electron's own listener. That catches a press in a cross-site
       frame too, which the page's input events never show main. Chromium spends its gesture on the
       first window, so a press on the main frame in the last 5 s counts as well: the second window
       of one click is a tab too, up to `TABS_PER_PRESS` (`UserActivation`). An Electron that changes the event leaves `gesture` null, and the
       main frame's input decides alone. */
    let gesture: boolean | null = null;
    wc.prependListener("-add-new-contents", (_e: unknown, _page: unknown, _disposition: unknown, userGesture: unknown) => {
      gesture = typeof userGesture === "boolean" ? userGesture : null;
    });
    const activation = new UserActivation();
    activations.set(wc, activation);
    wc.on("input-event", (_e, input) => activation.note(input.type, Date.now()));
    // A press in the page is a press outside whatever Realm has open over the window, which the
    // window's own page never hears: it is told, so its menus close as they do for a press anywhere else.
    // Not an agent's: one working in the page would keep putting away the menu the person has open.
    wc.on("input-event", (_e, input) => {
      if (input.type === "mouseDown" && activation.personPressed(Date.now()) && !win.isDestroyed()) win.webContents.send("browser:page-pressed");
    });
    /* The link bubble (`LinkStatus`): the link under the pointer or the keyboard, and where the pointer
       is, so the bubble keeps out of its way. A page the pointer leaves names no link. */
    if (links) {
      wc.on("update-target-url", (_e, url) => links.target(wc, url, view.getBounds()));
      wc.on("input-event", (_e, input) => {
        if (input.type === "mouseMove") { const { x, y } = input as Electron.MouseInputEvent; links.pointerAt(wc, x, y); }
        else if (input.type === "mouseLeave") links.target(wc, "", view.getBounds());
      });
      wc.on("did-start-navigation", (details) => { if (details.isMainFrame && !details.isSameDocument) links.clear(wc); });
    }
    wc.on("did-navigate", () => activation.forget());
    const arrival = new ArrivalChain();
    arrivals.set(wc, arrival);
    // `initiator` is the frame that started the navigation; Realm's own `loadURL`, Back and Forward
    // have none.
    wc.on("did-start-navigation", (details) => { if (details.isMainFrame && !details.isSameDocument) arrival.started(details.url, !!details.initiator); });
    wc.on("did-redirect-navigation", (details) => { if (details.isMainFrame) arrival.redirected(details.url); });
    wc.on("did-navigate", (_e, url) => arrival.committed(url));
    const answer = () => {
      const as = activation.decide(Date.now(), gesture === true);
      gesture = null;
      return as;
    };
    const openWindow = (opener: WebContents) => (details: HandlerDetails): WindowOpenHandlerResponse => {
      const action = windowOpenAction(details, popups.size);
      const tab = action === "foreground-tab" || action === "background-tab";
      if (tab && opener === wc) {
        if (!hooks.allowNavigate(details.url)) return { action: "deny" };
        // Read now: by the time Chromium has made the page, the keyboard may have moved on.
        const keyboard = { openerFocused: wc.isFocused(), personPressed: activation.personPressed(Date.now()) };
        return hostedTab<WebContents>(webPreferences, answer, keyboard,
          (page, focused) => hooks.openTab(details.url, action === "background-tab", page, focused),
          (page, focused) => hooks.adoptInPlace(details.url, page, focused));
      }
      if (action === "in-place" || tab) {
        if (opener === wc) { hooks.openInPlace(details.url); return { action: "deny" }; }
        // A link in a popup opens in the popup: the page behind it is waiting on the popup, not on this.
        const url = normalizeAddress(details.url);
        if (url && hooks.allowNavigate(url)) opener.loadURL(url).catch(() => { /* the popup's own page reports it */ });
        return { action: "deny" };
      }
      if (action === "refuse" || win.isDestroyed() || !hooks.allowNavigate(details.url)) return { action: "deny" };
      const around = win.getBounds();
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          ...popupBounds(details.features, around, screen.getDisplayMatching(around).workArea),
          useContentSize: true, // `width`/`height` in the features are the page's viewport
          parent: win,
          show: false,
          // A window that cannot take the keyboard (a live check's, live-scratch.ts) opens none that can.
          focusable: win.isFocusable(),
          autoHideMenuBar: true,
          title: popupTitle(details.url, ""),
          // `partition` is for the window Electron makes itself — a shift-clicked link, which it loads
          // in a webContents of its own, in the app's default session unless told otherwise (measured:
          // none of the pane's cookies). One Chromium makes for a `window.open` is already the pane's.
          webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false },
        },
      };
    };
    const adoptPopup = (opener: WebContents) => (popup: BrowserWindow) => {
      popups.add(popup);
      popup.once("closed", () => popups.delete(popup));
      const popupWc = popup.webContents;
      popupWc.setWindowOpenHandler(openWindow(popupWc));
      popupWc.on("did-create-window", adoptPopup(popupWc));
      popupWc.on("will-navigate", guard);
      popupWc.on("will-redirect", guard);
      attachTextContextMenu(popupWc, { page: true });
      const retitle = () => { if (!popup.isDestroyed()) popup.setTitle(popupTitle(popupWc.getURL(), popupWc.getTitle())); };
      popup.on("page-title-updated", (e) => { e.preventDefault(); retitle(); });
      popupWc.on("did-navigate", retitle);
      popupWc.on("did-navigate-in-page", retitle);
      // Shown here rather than on creation, and key only when the page that opened it had the
      // person's keyboard, in the window in front, and the last press on it was not the agent's. A
      // popup an agent's click opened, one from a page the person is not typing in (they are in the
      // prompter, as often as not) or one opened while Realm is not the app in front comes up behind
      // the keyboard, which stays where it is.
      if (win.isFocused() && opener.isFocused() && activation.personPressed(Date.now())) popup.show();
      else popup.showInactive();
    };
    wc.setWindowOpenHandler(openWindow(wc));
    wc.on("did-create-window", adoptPopup(wc));
    // Guard 2: page-initiated navigations (and per-hop redirects) consult the per-space allowlist.
    const guard = (e: { preventDefault(): void }, url: string) => { if (!hooks.allowNavigate(url)) e.preventDefault(); };
    wc.on("will-navigate", guard);
    wc.on("will-redirect", guard);

    /* Realm's `about:blank` bootstrap (above) commits a history entry like any page does, so the first
       real page had a Back — and a row in the back menu and in History — that went to a blank view the
       address bar still named as the page. Once the first real page commits, the bootstrap entry goes.
       A first page that FAILS commits an entry as well — its error page's — so that counts too.
       Registered ahead of the state events below, so the state they send already has no Back. */
    let bootstrapEntry = !!passkeys && !adopted;
    const dropBootstrapEntry = (url: string) => {
      if (!bootstrapEntry || url === "about:blank") return;
      bootstrapEntry = false;
      const history = wc.navigationHistory;
      if (history.getActiveIndex() > 0 && history.getEntryAtIndex(0)?.url === "about:blank") history.removeEntryAtIndex(0);
    };
    wc.on("did-navigate", (_e, url) => dropBootstrapEntry(url));
    wc.on("did-fail-provisional-load", (_e, _code, _name, url, isMainFrame) => { if (isMainFrame) dropBootstrapEntry(url); });

    /* Whether there is a page to show, and whether the one the view is on failed (`PageLoad`) — what
       keeps the view's blank white off the screen. Ahead of the state events too. */
    const pageLoad = new PageLoad();
    wc.on("did-fail-provisional-load", (_e, code, name, url, isMainFrame) => { if (isMainFrame) pageLoad.failed(code, name, url); });
    wc.on("did-navigate", (_e, url) => pageLoad.committed(url));
    wc.on("dom-ready", () => pageLoad.settled(wc.getURL()));
    wc.on("did-stop-loading", () => pageLoad.settled(wc.getURL()));
    // A new tab's page can be done loading before its view is made, and the events above with it.
    if (adopted && !wc.isLoading()) { pageLoad.committed(wc.getURL()); pageLoad.settled(wc.getURL()); }

    /* The page's icon. A new document drops the last one's — registered ahead of the state events, so
       the state they send already has none — and the icons it offers (Electron fires this after load,
       and again when a page swaps its <link rel=icon>) are resolved to the first that loads. `asked`
       numbers the requests, so an answer that lands after the page has moved on is thrown away rather
       than painted onto the page that replaced it. */
    let favicon: string | null = null;
    let asked = 0;
    wc.on("did-navigate", () => { asked++; favicon = null; });
    wc.on("page-favicon-updated", (_e, candidates) => {
      const n = ++asked;
      // Looked up at each use rather than kept: a clear forgets the partition's icons, and a view
      // already open must not go on answering from the memory that was just cleared.
      void faviconResolverFor(partition)(candidates).then((icon) => {
        if (n !== asked || wc.isDestroyed() || icon === favicon) return;
        favicon = icon;
        hooks.emitState();
      });
    });

    const stateEvents = [
      "did-start-loading", "did-stop-loading", "did-navigate", "did-navigate-in-page",
      "page-title-updated", "did-fail-load", "did-fail-provisional-load", "dom-ready", "audio-state-changed",
    ] as const;
    for (const ev of stateEvents) wc.on(ev as Parameters<typeof wc.on>[0], () => hooks.emitState());
    // Gone without `destroy` asking (Realm closing it) and from a window still up (the window taking
    // it): the page called window.close(). The hooks are this page's own (`makeView`), so the host
    // hears which of its browser's pages went.
    let destroying = false;
    wc.once("destroyed", () => { if (!destroying && !win.isDestroyed()) hooks.pageClosed(); });
    // Kept from the events because a page that has gone can no longer be asked (`hasKeyboard`).
    let keyboard = false;
    wc.on("focus", () => { keyboard = true; });
    wc.on("blur", () => { keyboard = false; });
    wc.on("found-in-page", (_e, r) => hooks.found({ activeMatchOrdinal: r.activeMatchOrdinal, matches: r.matches, finalUpdate: r.finalUpdate }));
    // ⌘F with the page holding the keyboard. That keydown goes to this view's renderer, never to the
    // window's, so this is the only place it can be heard; taken from the page so a site's own ⌘F
    // handler (or Chromium's, which there is none of here) does not also run.
    wc.on("before-input-event", (e, input) => {
      // The agent's keys are the page's: its Meta+f or Meta+w is a key pressed in the site, never
      // Realm's find (which takes the keyboard) or a closed tab.
      if (activation.agentActing()) return;
      if (isFindShortcut(input, process.platform)) { e.preventDefault(); hooks.findShortcut(); }
      else if (isCloseShortcut(input, process.platform)) { e.preventDefault(); hooks.closeShortcut(); }
      else if (devtools && isDevToolsShortcut(input, process.platform)) { e.preventDefault(); devtools.toggle(id); }
    });

    const loadURL = (url: string) => {
      wanted = url;
      // Queued behind the passkey install rather than racing it: a page that runs its own scripts
      // first is a page whose passkey button is already broken.
      void ready.then(() => {
        if (wc.isDestroyed() || wanted !== url) return;
        wc.loadURL(url).catch(() => { /* did-fail-provisional-load reports honestly */ });
      });
    };

    return {
      setBounds: (r) => { view.setBounds(r); links?.moved(wc, r); },
      setBorderRadius: (r) => view.setBorderRadius(r),
      setVisible: (v) => { view.setVisible(v); if (!v) links?.clear(wc); },
      focus: () => { if (!wc.isDestroyed()) wc.focus(); },
      loadURL,
      goBack: () => wc.navigationHistory.goBack(),
      goForward: () => wc.navigationHistory.goForward(),
      // A first page stopped before it committed leaves the view on the bootstrap `about:blank`, and a
      // reload of that reloads nothing. The bar names the page that was asked for, so that is Reload's.
      reload: () => { if (wc.getURL() === "about:blank" && wanted !== null && wanted !== "about:blank") loadURL(wanted); else wc.reload(); },
      stop: () => wc.stop(),
      // The state getters answer for a page that has gone too (`pageClosed`): a destroyed webContents throws.
      canGoBack: () => !wc.isDestroyed() && wc.navigationHistory.canGoBack(),
      canGoForward: () => !wc.isDestroyed() && wc.navigationHistory.canGoForward(),
      history: () => ({
        // `getAllEntries` carries a `pageState` blob as well; only the two fields a menu row needs
        // cross into the host, which keeps the handle's shape the thing the fake has to satisfy.
        entries: wc.navigationHistory.getAllEntries().map((e) => ({ url: e.url, title: e.title })),
        activeIndex: wc.navigationHistory.getActiveIndex(),
      }),
      goToIndex: (index) => wc.navigationHistory.goToIndex(index),
      getURL: () => shownPage({ url: wc.isDestroyed() ? "" : wc.getURL(), title: "" }, wanted).url,
      getTitle: () => shownPage(wc.isDestroyed() ? { url: "", title: "" } : { url: wc.getURL(), title: wc.getTitle() }, wanted).title,
      isLoading: () => !wc.isDestroyed() && wc.isLoading(),
      getFavicon: () => favicon,
      getLoadError: () => pageLoad.error,
      isReady: () => pageLoad.ready,
      findInPage: (text, opts) => { wc.findInPage(text, opts); },
      stopFindInPage: () => wc.stopFindInPage("clearSelection"),
      getZoomFactor: () => wc.getZoomFactor(),
      setZoomFactor: (factor) => wc.setZoomFactor(factor),
      // The system dialog, attached to the window. A failure or a cancel is the dialog's to report.
      print: () => wc.print({}, () => {}),
      popups: () => [...popups].filter((popup) => !popup.isDestroyed()).map((popup) => popup.webContents.getURL()),
      typed: () => typedInto?.(wc) ?? false,
      readScroll: async () => {
        if (wc.isDestroyed()) return null;
        const at = await wc.executeJavaScript("[window.scrollX, window.scrollY]", false).catch(() => null) as unknown;
        return Array.isArray(at) && typeof at[0] === "number" && typeof at[1] === "number" ? { x: at[0], y: at[1] } : null;
      },
      scrollAfterLoad: (x, y) => {
        // A page that builds its height as it loads can clamp the first scroll short; one more try.
        const go = () => wc.executeJavaScript(`window.scrollTo(${Math.round(x)}, ${Math.round(y)}); window.scrollY`, false).catch(() => null);
        // The passkey install's own `about:blank` finishes loading first; the page's load is the next
        // one, and a load that fails ends the wait rather than scrolling whatever is opened after it.
        const done = () => { wc.off("did-finish-load", loaded); wc.off("did-fail-load", failed); };
        const loaded = () => {
          if (wc.isDestroyed() || wc.getURL() === "about:blank") return;
          done();
          void go().then((landed) => {
            if (typeof landed === "number" && landed < y - 2) setTimeout(() => { if (!wc.isDestroyed()) void go(); }, 600);
          });
        };
        const failed = (_e: unknown, _code: number, _desc: string, url: string, isMainFrame: boolean) => { if (isMainFrame && url !== "about:blank") done(); };
        wc.on("did-finish-load", loaded);
        wc.on("did-fail-load", failed);
      },
      // Reached from `uncover`, whose page may have gone with its window: none of these may throw.
      reclaim: () => { if (!wc.isDestroyed()) onView?.(id, wc, view); },
      hasKeyboard: () => (wc.isDestroyed() ? keyboard : wc.isFocused()),
      isAudioMuted: () => !wc.isDestroyed() && wc.isAudioMuted(),
      setAudioMuted: (muted) => { if (!wc.isDestroyed()) wc.setAudioMuted(muted); },
      isAudible: () => !wc.isDestroyed() && wc.isCurrentlyAudible(),
      setBackgroundThrottling: (throttled) => { if (!wc.isDestroyed()) wc.setBackgroundThrottling(throttled); },
      getOSProcessId: () => (wc.isDestroyed() ? null : wc.getOSProcessId()),
      destroy: () => {
        links?.clear(wc);
        for (const popup of popups) if (!popup.isDestroyed()) popup.destroy();
        onView?.(id, null, view);
        // On window close, Electron tears the child views down WITH the window before our "closed"
        // listener runs — destroying again throws "Object has been destroyed" (user-hit crash,
        // 2026-08-31). The guard makes teardown idempotent from either direction.
        if (wc.isDestroyed()) return;
        destroying = true;
        if (!win.isDestroyed()) win.contentView.removeChildView(view);
        wc.close();
      },
    };
  };
}

/**
 * The link bubble's document: one chip, the site and the rest of the address in it, the rest giving
 * way first. Its look arrives as a skin (`skin`), its words with the width they may take (`say`, which
 * answers the size they came to), and it fades in and out (`fade`). It never takes the keyboard.
 */
const LINK_BUBBLE_DOC = `<!doctype html><html><head><meta charset="utf-8"><style>
html, body { margin: 0; background: transparent; overflow: hidden; cursor: default; user-select: none; }
#b { position: absolute; left: 0; top: 0; box-sizing: border-box; display: flex; width: max-content; white-space: nowrap; opacity: 0; }
#b[data-open] { opacity: 1; }
#b span { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
#h { flex: 0 0 auto; max-width: 100%; } #t { flex: 0 1 auto; }
</style></head><body><div id="b"><span id="h"></span><span id="t"></span></div><script>
const b = document.getElementById("b"), h = document.getElementById("h"), t = document.getElementById("t");
let fadeIn = "", fadeOut = "";
window.skin = (s) => { for (const [k, v] of Object.entries(s.style)) b.style.setProperty(k, v); fadeIn = s.fadeIn; fadeOut = s.fadeOut; };
window.say = (head, tail, max) => {
  h.textContent = head; t.textContent = tail; b.style.maxWidth = max + "px";
  const r = b.getBoundingClientRect();
  return [Math.ceil(r.width), Math.ceil(r.height)];
};
// The style is flushed before the change rather than waiting a frame: a view just shown again may
// not be given one for a while, and a fade waiting on it left the bubble on screen at nothing.
window.fade = (on) => {
  b.style.transition = on ? fadeIn : fadeOut;
  void b.offsetWidth;
  b.toggleAttribute("data-open", on);
};
</script></body></html>`;

/**
 * Hovering a link shows its address in a small bubble at the page's bottom-left, as Chrome's status
 * bubble does (`LinkStatus` decides when and where). The page's view composites above all of the
 * window's DOM, so the bubble cannot be drawn there; it is a small view of Realm's own over the page
 * view, transparent round the chip and sized to it, made the first time a link is pointed at and kept
 * for the window. Measured on Electron 45: its renderer's footprint is about 17 MB. Unlike a mark
 * injected into the page, nothing the page runs can see it, restyle it or take it down.
 *
 * It takes the pointer over its own few points, so it gives them back: the bubble moves to the right
 * corner when the pointer comes near (`linkSide`), and whatever reaches it anyway — a move, a press,
 * a scroll — is handed to the page at the same spot, so a click under it still lands.
 */
function linkBubble(win: BrowserWindow): { status: LinkStatus<WebContents>; setSkin(skin: LinkSkin | null): void } {
  let view: WebContentsView | null = null;
  let loaded: Promise<unknown> = Promise.resolve();
  let skin: LinkSkin | null = null;
  /** The page the bubble last showed for, and its view's box. */
  let current: { page: WebContents; box: ViewRect } | null = null;
  let open = false;
  /** Each show and hide takes a number; a measure that comes back after a newer one is dropped. */
  let turn = 0;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  /* Out of the way, the view keeps its place on screen at no size rather than being hidden: shown
     again, a hidden view could go a second without a frame, and its fade with it (measured on
     Electron 45). At no size it takes no clicks. */
  const parked = { x: 0, y: 0, width: 0, height: 0 };
  const run = (code: string) => { if (view && !view.webContents.isDestroyed()) void view.webContents.executeJavaScript(code).catch(() => null); };
  const make = (): WebContentsView => {
    // Its own page load must not take the keyboard either: the "focus" handler below would hand it on
    // to the page under the pointer, which is the agent's page as often as the person's.
    const v = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, focusOnNavigation: false } });
    v.setBackgroundColor("#00000000");
    v.setBounds(parked);
    win.contentView.addChildView(v);
    v.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    v.webContents.on("will-navigate", (e) => e.preventDefault());
    v.webContents.on("input-event", (_e, input) => {
      if (!("x" in input) || !current || current.page.isDestroyed()) return;
      const mouse = input as Electron.MouseInputEvent;
      const at = v.getBounds();
      const x = mouse.x + at.x - current.box.x, y = mouse.y + at.y - current.box.y;
      status.pointerAt(current.page, x, y);
      if (mouse.type === "mouseEnter" || mouse.type === "mouseLeave") return;
      current.page.sendInputEvent({ ...mouse, x, y });
      if (mouse.type === "mouseDown" && !current.page.isFocused()) current.page.focus();
    });
    v.webContents.on("focus", () => { if (current && !current.page.isDestroyed()) current.page.focus(); });
    loaded = v.webContents.loadURL(`data:text/html;base64,${Buffer.from(LINK_BUBBLE_DOC).toString("base64")}`)
      .then(() => { if (skin) run(`skin(${JSON.stringify(skin)})`); })
      .catch(() => null);
    return v;
  };
  const surface: LinkBubbleSurface<WebContents> = {
    show: ({ page, text, box, side }) => {
      if (!skin || win.isDestroyed()) return;
      const n = ++turn;
      current = { page, box };
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
      const v = view ??= make();
      const max = linkBubbleMaxWidth(box.width, skin.inset);
      void loaded.then(async () => {
        if (v.webContents.isDestroyed()) return;
        const size = await v.webContents.executeJavaScript(`say(${JSON.stringify(text.head)}, ${JSON.stringify(text.tail)}, ${max})`).catch(() => null) as unknown;
        if (n !== turn || !skin || win.isDestroyed() || !Array.isArray(size)) return;
        const measured = { width: Number(size[0]) || 0, height: Number(size[1]) || 0 };
        v.setBounds(linkBubbleRect(box, side, measured, skin.inset));
        if (!open) {
          open = true;
          // Above every page view, which are added as their panes are made.
          win.contentView.addChildView(v);
          run("fade(true)");
        }
        status.measured(page, measured);
      });
    },
    hide: () => {
      turn++;
      current = null;
      if (!open || !view) return;
      open = false;
      run("fade(false)");
      const v = view;
      hideTimer = setTimeout(() => { hideTimer = null; if (!open && !v.webContents.isDestroyed()) v.setBounds(parked); }, skin?.fadeOutMs ?? 0);
    },
  };
  const status = new LinkStatus<WebContents>(surface, () => skin?.inset ?? 0);
  win.on("closed", () => {
    if (hideTimer) clearTimeout(hideTimer);
    if (view && !view.webContents.isDestroyed()) view.webContents.close();
    view = null;
  });
  return {
    status,
    setSkin: (next) => {
      if (!next) return;
      skin = next;
      run(`skin(${JSON.stringify(skin)})`);
    },
  };
}

export function createBrowserPaneHost(win: BrowserWindow): BrowserPaneHost {
  return createBrowserPane(win).host;
}

/** What the browser agent's executor needs from the pane layer (Plan 11 W3): the pane host itself
 *  plus per-id access to the live views' CDP and identity, and view-lifecycle notifications. */
export type BrowserPane = {
  /** Each browser's docked DevTools. */
  devtools: DevToolsDock;
  host: BrowserPaneHost;
  /** Attach `webContents.debugger` (flatten-mode CDP, no debugging port) for a live view. Idempotent
   *  per view; null when the view is gone or the attach was refused. */
  attachCdp(id: string): CdpBinding | null;
  hasView(id: string): boolean;
  /** Whether the view's page answers, reloaded when its renderer crashed (`checkPaneHealth`). */
  health(id: string): Promise<PaneHealth>;
  /** End the view's renderer (`endRenderer`); the next load starts a new one. */
  endRenderer(id: string): Promise<void>;
  /** Trustworthy page identity, straight off the webContents — never page-authored text — whether it
   *  is still loading, which is what the pane's own spinner shows, and why it did not load, if it did
   *  not: the page Realm draws in its place is not in the page's DOM for an agent to read. `popups` are
   *  the addresses of the windows the page has open over it, which no read of the page can see. */
  pageState(id: string): { url: string; title: string; loading: boolean; error: BrowserLoadError | null; popups: string[]; arrival: readonly string[] } | null;
  /** browser id for a WebContents id — how the partition-wide download handler finds its pane. */
  browserIdForWebContents(webContentsId: number): string | null;
  /** Re-request a URL as a download, on the view's own session so its cookies apply (Plan 23 W4's
   *  Save button). Fires `will-download` again — which is still default-deny, so this only produces
   *  a file when the governor has been armed for this pane first. */
  downloadURL(id: string, url: string): void;
  /** Fires on view destruction, so the agent host can drop buffers and snapshot state. */
  onViewDestroyed(cb: (id: string) => void): void;
  /** The view's visible viewport as a PNG, or null when there is no view or nothing was drawn.
   *  The VIEW's own capture: the window's `capturePage` composites no child view and comes back blank
   *  over the whole of the page. */
  capture(id: string): Promise<Uint8Array | null>;
  /** The view as it is on screen, as a JPEG data URL; null when there is no view or nothing was drawn. */
  still(id: string): Promise<string | null>;
  /** The panes whose page is loaded now: what a phone may watch. */
  phoneViews(): string[];
  /** The page as a phone is shown it (phone-frame.ts): a JPEG at most `maxSide` long, its secret
   *  fields covered. Null data when the page is not loaded — never loaded for this — and `withheld`
   *  when it holds a secret field this cannot cover. */
  phoneFrame(id: string, o: { maxSide: number; quality: number }): Promise<{ data: string | null; width: number; height: number; withheld?: string }>;
  /** The partition the view lives in — its profile's — or null when there is no view. */
  partitionOf(id: string): string | null;
  /** Where the view's page sits in the window, in window points, and how many of those a CSS pixel is
   *  — what places a menu under a field in the page (password-autofill.ts). */
  viewFrame(id: string): { x: number; y: number; zoom: number } | null;
  /** Each live view's renderer process, its page's title and how long it has been off screen, for the
   *  resource report (app-metrics.ts). */
  viewProcesses(): PageProcess[];
  /** An agent typed into this view's page: kept from a discard until its next navigation. */
  markTyped(id: string): void;
  /** Whether any of the window's pages is playing sound. */
  audible(): boolean;
  /** The link bubble's look, from the renderer (`linkSkinFrom` checks it). */
  linkSkin(value: unknown): void;
};

export function createBrowserPane(win: BrowserWindow, installPasskeysFor?: PasskeyInstaller, o: { pool?: HiddenViews } = {}): BrowserPane {
  const bubble = linkBubble(win);
  const views = new Map<string, WebContents>();
  const typedSince = new TypedSince<WebContents>();
  const viewBoxes = new Map<string, WebContentsView>();
  const destroyedCbs: ((id: string) => void)[] = [];
  const send = (channel: string, payload: unknown) => { if (!win.isDestroyed()) win.webContents.send(channel, payload); };
  /** The discard guard (`HiddenViews.sweep` and the off-screen budget). */
  const guard = async (id: string): Promise<KeepReason | null> => {
    const wc = views.get(id);
    if (!wc || wc.isDestroyed()) return null;
    // `isDevToolsOpened` answers false for DevTools drawn into a view of ours, so the dock is asked.
    if (devtools.isOpen(id)) return "devtools";
    return pageKeepReason(wc, { typed: host.typedOf(id), popups: host.popupsOf(id).length });
  };
  /* A page's DevTools, docked in its pane: Chromium's front end drawn into a view of its own beside
     the page (`DevToolsDock`). Opened with `mode: "detach"`, the one mode that leaves the placing to
     us; the front end then offers no dock buttons of its own, and the pane's bar carries them. */
  const devtools: DevToolsDock = new DevToolsDock({
    open: (id): DevToolsSurface | null => {
      const page = views.get(id);
      if (!page || page.isDestroyed() || win.isDestroyed()) return null;
      const view = new WebContentsView();
      view.setVisible(false); // until the pane's first rect places it
      win.contentView.addChildView(view);
      const front = view.webContents;
      front.on("before-input-event", (e, input) => {
        if (isDevToolsShortcut(input, process.platform)) { e.preventDefault(); devtools.close(id); }
      });
      page.setDevToolsWebContents(front);
      page.openDevTools({ mode: "detach", activate: true });
      return {
        setBounds: (r) => view.setBounds(r),
        setVisible: (v) => view.setVisible(v),
        focus: () => { if (!front.isDestroyed()) front.focus(); },
        destroy: () => {
          if (!page.isDestroyed()) page.closeDevTools();
          if (!win.isDestroyed()) win.contentView.removeChildView(view);
          if (!front.isDestroyed()) front.close();
        },
      };
    },
    inspect: (id, x, y) => { const wc = views.get(id); if (wc && !wc.isDestroyed()) wc.inspectElement(x, y); },
    send: (id, open) => send("realm:browser-devtools", { browserId: id, open }),
    scaleFactor: () => screen.getDisplayMatching(win.getBounds()).scaleFactor,
  });
  const host = new BrowserPaneHost({
    guard,
    ...(o.pool ? { pool: o.pool } : {}),
    // A browser's page can change under it (`adoptInPlace`): what was bound to the last one — the
    // agent's CDP, passkeys, autofill — is let go, and a page that goes from behind the one in front
    // takes nothing with it.
    createView: electronViewFactory(win, (id, wc, view) => {
      // DevTools inspect one page: a page that goes, or is replaced in front, takes its DevTools along.
      const gone = () => { devtools.close(id); views.delete(id); viewBoxes.delete(id); typedSince.forget(id); for (const cb of destroyedCbs) cb(id); };
      if (wc) {
        if (views.has(id) && views.get(id) !== wc) gone();
        views.set(id, wc); if (view) viewBoxes.set(id, view);
        typedSince.show(id, wc);
      } else if (viewBoxes.get(id) === view) gone();
    }, installPasskeysFor, (wc) => typedSince.typedInto(wc), {
      inspect: (id, x, y) => devtools.open(id, { x, y }),
      toggle: (id) => devtools.toggle(id),
    }, bubble.status),
    sendState: (s) => send("realm:browser-state", s),
    scaleFactor: () => screen.getDisplayMatching(win.getBounds()).scaleFactor,
    sendFound: ({ id, ...result }) => send("realm:browser-found", { browserId: id, ...result }),
    // An incognito page's new tab is incognito too, so it opens in the same jar and keeps its page.
    openTab: ({ id, url, background, focus, page }) =>
      send("links:open-tab", { browserId: id, url, background, focus, incognito: isIncognitoPartition(host.partitionOf(id)), page }),
    closeTab: (id) => send("links:close-tab", { browserId: id }),
    // Electron 45 on macOS leaves a closed window's views alive: they go in `destroyAll` below, from
    // "closed", with `destroy` asking and `win.isDestroyed()` already true. Measured for a window
    // closed, ⌘Q, a quit for real and one of two windows closed: each view's "destroyed" fires 3–70 ms
    // after "closed".
    windowGone: () => win.isDestroyed(),
    // The keyboard is in the VIEW when this fires, and focusing an input inside the window's own page
    // does not move it — typing would go on landing in the site. Handing focus to the window's
    // webContents first is what lets the find field the pane focuses actually receive the keys.
    requestFind: (id) => {
      if (win.isDestroyed()) return;
      win.webContents.focus();
      send("realm:browser-find-request", { browserId: id });
    },
    emulate: (id, metrics) => {
      const wc = views.get(id);
      if (!wc || wc.isDestroyed()) return;
      try { if (!wc.debugger.isAttached()) wc.debugger.attach("1.3"); } catch { return; } // DevTools has it
      void (metrics
        ? wc.debugger.sendCommand("Emulation.setDeviceMetricsOverride", metrics)
        : wc.debugger.sendCommand("Emulation.clearDeviceMetricsOverride")).catch(() => {});
    },
  });
  // The views composite into this window; they must never outlive it.
  win.on("closed", () => host.destroyAll());
  return {
    host,
    devtools,
    // A discarded view counts: it comes back the moment anything needs its page.
    hasView: (id) => { const wc = views.get(id); return (!!wc && !wc.isDestroyed()) || host.isDiscarded(id); },
    // A discarded view has no renderer to ask; it comes back when an op needs its page.
    health: (id) => (host.isDiscarded(id) ? Promise.resolve("ok") : checkPaneHealth(views.get(id))),
    endRenderer: (id) => endRenderer(views.get(id)),
    pageState: (id) => {
      const wc = views.get(id);
      if (wc && !wc.isDestroyed()) return { url: wc.getURL(), title: wc.getTitle(), loading: wc.isLoading(), error: host.loadErrorOf(id), popups: host.popupsOf(id), arrival: arrivals.get(wc)?.origins ?? [] };
      // Asked about, not used: answered from what was kept, without bringing it back.
      const kept = host.discardedPage(id);
      return kept ? { url: kept.url, title: "", loading: false, error: null, popups: [], arrival: [] } : null;
    },
    browserIdForWebContents: (webContentsId) => {
      for (const [id, wc] of views) if (!wc.isDestroyed() && wc.id === webContentsId) return id;
      return null;
    },
    downloadURL: (id, url) => {
      host.live(id);
      const wc = views.get(id);
      if (wc && !wc.isDestroyed()) wc.downloadURL(url);
    },
    onViewDestroyed: (cb) => destroyedCbs.push(cb),
    partitionOf: (id) => host.partitionOf(id),
    viewFrame: (id) => {
      const wc = views.get(id), view = viewBoxes.get(id);
      if (!wc || wc.isDestroyed() || !view) return null;
      const b = view.getBounds();
      return { x: b.x, y: b.y, zoom: wc.getZoomFactor() };
    },
    markTyped: (id) => typedSince.mark(id),
    audible: () => [...views.values()].some((wc) => !wc.isDestroyed() && wc.isCurrentlyAudible()),
    linkSkin: (value) => bubble.setSkin(linkSkinFrom(value)),
    viewProcesses: () => host.processes(),
    capture: async (id) => {
      host.live(id);
      const wc = views.get(id);
      if (!wc || wc.isDestroyed()) return null;
      // At a device preset the view's own capture is the emulated SURFACE — for a desktop width scaled
      // into a narrow pane, a page shrunk into one corner of a mostly blank picture (measured). CDP's
      // capture is the emulated viewport at full size, which is the screenshot a person asked for.
      if (host.deviceOf(id) && wc.debugger.isAttached()) {
        const shot = await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png" }).catch(() => null) as { data?: string } | null;
        if (shot?.data) return new Uint8Array(Buffer.from(shot.data, "base64"));
      }
      const image = await wc.capturePage();
      return image.isEmpty() ? null : new Uint8Array(image.toPNG());
    },
    still: async (id) => {
      const wc = views.get(id);
      if (!wc || wc.isDestroyed()) return null;
      const image = await wc.capturePage();
      return image.isEmpty() ? null : `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`;
    },
    phoneViews: () => [...views].filter(([, wc]) => !wc.isDestroyed()).map(([id]) => id),
    phoneFrame: async (id, o) => {
      const none = { data: null, width: 0, height: 0 };
      // Not `host.live`: a pane given up for memory stays given up, whoever is watching.
      const wc = views.get(id);
      if (!wc || wc.isDestroyed()) return none;
      // A frame that does not answer within a second answers as one that lies: no picture.
      const read = async () => {
        const ask = (frame: Electron.WebFrameMain) => Promise.race([
          frame.executeJavaScript(SECRET_FIELDS).catch(() => null),
          new Promise((resolve) => setTimeout(() => resolve("late"), 1_000).unref?.()),
        ]);
        const top = await ask(wc.mainFrame);
        const below = await Promise.all(wc.mainFrame.framesInSubtree.filter((f) => f !== wc.mainFrame).map(ask));
        return pageFields(top, below);
      };
      const before = await read();
      if (!before) return { ...none, withheld: WITHHELD };
      // At a device preset, the emulated viewport, as `capture` takes it; else the view's own picture.
      let image: Electron.NativeImage | null = null;
      if (host.deviceOf(id) && wc.debugger.isAttached()) {
        const shot = await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png" }).catch(() => null) as { data?: string } | null;
        if (shot?.data) image = nativeImage.createFromBuffer(Buffer.from(shot.data, "base64"));
      }
      image ??= await wc.capturePage(undefined, { stayHidden: true });
      if (image.isEmpty()) return none;
      const fields = bothReads(before, await read());
      if (!fields) return { ...none, withheld: WITHHELD };
      const size = image.getSize();
      const small = image.resize({ ...fitWithin(size.width, size.height, o.maxSide), quality: "good" });
      const { width, height } = small.getSize();
      const bitmap = small.toBitmap({ scaleFactor: 1 });
      if (bitmap.length !== width * height * 4) return { ...none, withheld: WITHHELD };
      coverFields(bitmap, width, height, fields);
      const jpeg = nativeImage.createFromBitmap(bitmap, { width, height }).toJPEG(o.quality);
      return { data: jpeg.toString("base64"), width, height };
    },
    attachCdp: (id) => {
      host.live(id);
      const wc = views.get(id);
      if (!wc || wc.isDestroyed()) return null;
      try { if (!wc.debugger.isAttached()) wc.debugger.attach("1.3"); } catch { return null; }
      return {
        send: sendAsAgent(activationOf(wc), (method, params) => wc.debugger.sendCommand(method, params) as Promise<unknown>),
        onEvent: (cb) => { wc.debugger.on("message", (_e, method, params) => cb(method, params)); },
      };
    },
  };
}

/** A JPEG (base64) with `fields` painted over, as a phone's picture is (`coverFields`); null when the
 *  picture will not decode to a bitmap of its own size. */
export function coverJpeg(jpeg: string, fields: SecretFields): string | null {
  const image = nativeImage.createFromBuffer(Buffer.from(jpeg, "base64"));
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const bitmap = image.toBitmap({ scaleFactor: 1 });
  if (bitmap.length !== width * height * 4) return null;
  coverFields(bitmap, width, height, fields);
  return nativeImage.createFromBitmap(bitmap, { width, height }).toJPEG(70).toString("base64");
}

/**
 * Put the pane user agent on a partition's session. Once per partition per process, like
 * `governBrowserDownloads` and for the same reason: the session outlives any window, and a second
 * window must not re-derive a string from a UA its own views have already been given.
 *
 * Deliberately reads the session's CURRENT default rather than a constant, so the string tracks
 * whatever Chromium the app ships without anyone remembering to update it — which is the failure
 * mode a hardcoded UA has, and it fails by claiming an engine version that no longer exists.
 *
 * The app's fallback gets it too, for a pane's popups. Neither the session's user agent nor a
 * `setUserAgent` reaches the first page of a window Chromium made for a `window.open`: that page is
 * requested by the opener, from a webContents with no history, and Electron never asks Chromium to
 * override the agent there — so it went out as the fallback, `Electron/37` token and all (measured,
 * Electron 37: on the wire and in `navigator.userAgent`), which is the token sign-in pages refuse.
 */
const userAgentApplied = new Set<string>();
export function applyBrowserUserAgent(partition: string): void {
  if (userAgentApplied.has(partition)) return;
  userAgentApplied.add(partition);
  app.userAgentFallback = browserUserAgent(app.userAgentFallback);
  const ses = session.fromPartition(partition);
  ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
  guardPanePermissions(ses);
}


/**
 * Downloads on the browser partition (Plan 11 W3, narrowed by Plan 23).
 *
 * The posture is unchanged in its resting state: **`will-download` is default-deny**, and the
 * `preventDefault()` below runs for every download that is not covered by a live, one-shot,
 * server-gated grant. What Plan 23 added is that one branch, not a setting — see `downloads.ts` for
 * why "permit the user, keep blocking the agent" is not implementable at this layer (CDP input is
 * indistinguishable from a real click, so any rule loose enough for a human is loose for the agent).
 *
 * Registered once per partition — every profile's jar is governed the same way, from the first view
 * made in it. `decide` is the governor's; this function only translates its answer into Electron's
 * event API and routes the notice to the pane's console buffer via the wc→browser map.
 */
const downloadsGoverned = new Set<string>();
export type DownloadPolicy = {
  browserIdFor(webContentsId: number): string | null;
  decide(browserId: string | null, item: DownloadItemLike): DownloadDecision;
  onBlocked(webContentsId: number, url: string, reason: string, filename: string): void;
};
export function governBrowserDownloads(partition: string, d: DownloadPolicy): void {
  if (downloadsGoverned.has(partition)) return;
  downloadsGoverned.add(partition);
  session.fromPartition(partition).on("will-download", (event, item, wc) => {
    const wcId = wc?.id ?? -1;
    const decision = d.decide(d.browserIdFor(wcId), asDownloadItem(item));
    if (decision.allow) return; // the governor already called setSavePath and wired the item
    event.preventDefault();
    // The filename travels too, so W4's bar can name what was blocked. Page/server-authored, and
    // sanitized by `BlockedDownloads.note` before it is stored or shown — never used as a path here.
    d.onBlocked(wcId, item.getURL(), decision.refused, item.getFilename());
  });
}

/**
 * Cookies, site storage and the HTTP cache of ONE profile's partition (Plan 26 W7b's Clear browsing
 * data, and a deleted profile's jar). Every pane of that profile at once, and not as a side effect: a
 * profile's panes share its partition, which is what keeps a sign-in made in one pane good in the next
 * — and so what one clear takes from all of them. Another profile's jar is another partition, and is
 * untouched. Realm's saved sign-ins and passkeys are not in any partition (they are in the
 * Keychain-sealed secret store), so they are untouched too.
 */
export async function clearBrowserPartition(partition: string): Promise<void> {
  faviconResolvers.delete(partition);
  const ses = session.fromPartition(partition);
  await ses.clearStorageData();
  await ses.clearCache();
}

/**
 * Service Worker storage of ONE partition, and the Cache Storage its workers fill (Settings ▸ Storage).
 * Chromium sets no cap on it: one profile's measured 728 MB. Cookies, site storage and the HTTP cache
 * stay, so every sign-in does; a site registers its worker again on its next visit.
 */
export async function clearServiceWorkers(partition: string): Promise<void> {
  await session.fromPartition(partition).clearStorageData({ storages: ["serviceworkers", "cachestorage"] });
}

/**
 * Share this site's sign-in: copy the cookies the page at `pageUrl` signs in with from one profile's
 * partition into another's (cookie-share.ts decides which, and how each is written). Answers how many
 * were copied and for which host, or null for a page with no site. The source keeps every cookie.
 */
export async function shareSiteCookies(fromPartition: string, toPartition: string, pageUrl: string): Promise<{ host: string; copied: number } | null> {
  const site = siteOf(pageUrl);
  if (!site) return null;
  const from = session.fromPartition(fromPartition);
  const to = session.fromPartition(toPartition);
  const [sent, onHost] = await Promise.all([from.cookies.get({ url: site.url }), from.cookies.get({ domain: site.host })]);
  const nowSeconds = Date.now() / 1000;
  let copied = 0;
  for (const c of siteCookies(sent, onHost)) {
    const details = cookieToSet(c, nowSeconds);
    if (!details) continue;
    try { await to.cookies.set(details); copied++; } catch { /* Chromium refused this one; the rest still go */ }
  }
  await to.cookies.flushStore();
  return { host: site.host, copied };
}
