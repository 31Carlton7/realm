import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { armBootSplashLimit, bootColors, dismissBootSplash, dismissBootSplashOncePainted } from "./boot-splash";
import { OpeningBridge } from "./opening/OpeningSheet";
import { isEditableTarget } from "./keys/commands";
import { bannerFor, type DaemonUiState } from "./components/daemon-banner";
import { Sidebar } from "./components/sidebar/Sidebar";
import { Rail } from "./components/sidebar/Rail";
import { WindowLead } from "./components/sidebar/WindowLead";
import { SidePaneToggle, useTrailButtons } from "./components/SidePaneToggle";
import { SessionPill } from "./components/SessionPill";
import { closeTab } from "./components/pane-close";
import { NewSpaceSheet } from "./components/sidebar/NewSpaceSheet";
import { NewProfileSheet } from "./components/profiles/NewProfileSheet";
import { ProfileWindowBridge } from "./components/profiles/ProfileWindowBridge";
import { NewLectureSheet, WrapUpLectureSheet } from "./components/LectureSheets";
import { AddComputerSheet, CloneRepoSheet, ComputerOlderSheet } from "./components/AddComputerSheet";
import { EditComputerSheet } from "./components/EditComputerSheet";
import { SessionPlanSheet } from "./panes/session/SessionSummary";
import { ShareSheet } from "./panes/session/share/ShareSheet";
import { MoveSheet } from "./panes/session/MoveSheet";
import { TeammateSheet } from "./panes/teammate/TeammateSheet";
import { PlynnImportSheet } from "./components/PlynnImportSheet";
import { RemoveWorktreeSheet } from "./components/RemoveWorktreeSheet";
import { NewWorktreeSheet } from "./components/NewWorktreeSheet";
import { CheckpointsSheet } from "./components/CheckpointsSheet";
import { ActivitySheet } from "./components/ActivitySheet";
import { WhatsNewBridge, WhatsNewSheet } from "./components/WhatsNewSheet";
import { CommandPalette } from "./components/CommandPalette";
import { Toasts } from "./components/Toasts";
import { RunningTray } from "./components/running/RunningTray";
import { ApprovalStack } from "./components/ApprovalStack";
import { AppPickerBridge } from "./app-pick/AppPicker";
import { QuickChat } from "./components/QuickChat";
import { SessionWindowBridge } from "./components/SessionWindowBridge";
import { MediaViewer } from "./components/viewer/MediaViewer";
import { VoiceView } from "./voice/VoiceView";
import { PageOverlay } from "./components/PageOverlay";
import { PageNavProvider } from "./components/page-nav";
import { SpaceOverview } from "./components/sidebar/SpaceOverview";
import { useKonami } from "./use-konami";
import { useIdle } from "./use-idle";
import { useKeybindings, useMenuBar } from "./keys";
import { PaneHost } from "./components/PaneHost";
import { getTerminalHub } from "./panes/terminal-hub";
import { getBrowserBridges } from "./panes/browser/browser-client";
import { persistBrowserPages } from "./panes/browser/persist-pages";
import { Onboarding, OnboardingChrome, OnboardingFold, OnboardingSidebar } from "./components/Onboarding";
import { OnboardingArtContext } from "./components/OnboardingArt";
import { StoreContext, createAppStore, memoryRepoKey, useApp, useAppStore, whenBooted, type AppState } from "./state/store";
import { drawnShare, panelPlace } from "./state/view-room";
import { useStore, type StoreApi } from "zustand";
import { liveApi } from "./state/live-api";
import { rpc } from "./rpc/client";
import { allItems, emptyLayout, type EventName, type EventPayload, type Item, type Layout, type Space } from "@realm/contracts";
import { PaneFor } from "./panes/registry";
import { useApplyTheme } from "./theme/useTheme";
import { useZoom } from "./theme/zoom";
import { installRubberBand } from "./rubber-band";
import { installNavKeys } from "./nav-keys";
import { installPressTracking } from "./press-tracking";
import { installTooltips } from "./tooltips";
import { installCaret } from "./caret";
import { dropScrollForReload, keepScrollForReload } from "./panes/scroll-memory";
import { unloadRefusal } from "./unload-guard";
import "./panes";
import { applyPdfShow, clearPdfMarksBy } from "./panes/documents/pdf-agent";

/**
 * The rail, the sidebar column and the content beside it (Plan 27).
 *
 * The rail is the window's left edge in every state, holding the app's destinations. Collapsing
 * closes the sidebar column and nothing else.
 * The top row is the window's: the traffic lights, back and forward stay where they are in both
 * states (WindowLead), and the sidebar's toggle joins them once the column is gone.
 *
 * A page is drawn inside the panes' column, over the panes, so it moves with them: when the sidebar
 * opens or closes, the page and its bar travel in step with the pane bars they cover.
 *
 * Lives under the store provider so it can read the sidebar's state. Exported for the shell tests.
 */
export function AppShell() {
  // A session window is one session with its bar and prompter: no rail and no sidebar.
  const sessionWindow = useApp((s) => s.windowSession !== null);
  const collapsed = useApp((s) => s.sidebarCollapsed) || sessionWindow;
  const cut = useSidebarCut(collapsed);
  const folded = useSidebarFolded(collapsed);
  const firstRun = useApp((s) => s.booted && s.onboardingPending) && !sessionWindow;
  // A page over the panes gets the real shell: its sections take the sidebar's column (page-nav.tsx),
  // and the setup column has no slot for them (#1111). Putting the page away brings Ready back.
  const readySpace = useApp((s) => !s.onboardingPending && !s.onboardingFolded && s.onboardingSessionId !== null && s.pageOverlay === null &&
    s.sessions[s.onboardingSessionId]?.spaceId === s.activeSpaceId
    ? s.spaces.find((space) => space.id === s.activeSpaceId) ?? null : null);
  const folding = useOnboardingFold(readySpace);
  // A page over the panes owns the rim's outline, full width (sidebar.css).
  const pageOpen = useApp((s) => s.pageOverlay !== null);
  const guided = useApp((s) => s.onboardingGuided);
  // The buttons at the window's top right, which the bar under them keeps room for (sidebar.css).
  const trail = useTrailButtons();
  const onboardingArtActive = useApp((s) => s.onboardingPending || s.onboardingSessionId !== null);
  const onboardingArt = useMemo(() => onboardingArtActive ? { current: null as HTMLImageElement | null } : null, [onboardingArtActive]);
  return (
    <div className={readySpace ? "app onboarding-ready-shell" : "app"} data-sidebar-collapsed={collapsed || undefined} data-sidebar-folded={folded || undefined}
      data-sidebar-cut={cut || undefined} data-first-run={firstRun || undefined}
      data-page-open={pageOpen || undefined} data-trail={!firstRun && !readySpace && trail > 0 ? trail : undefined}
      data-session-window={sessionWindow || undefined}>
      {!firstRun && !readySpace && !sessionWindow && <Rail />}
      {readySpace && <OnboardingChrome space={readySpace} ready />}
      <div className="workspace-frame">
        {/* Mounted whether or not it is showing, so collapsing is a MOVE rather than an unmount —
            there is no exit animation for an element React has already removed. `inert` is what makes
            that safe: a hidden sidebar must not answer the keyboard or a screen reader just because it
            is still in the tree. The cost is that a collapsed sidebar keeps its store subscriptions
            live, which is a list of a few rows re-rendering in the background and the price of the
            thing sliding instead of vanishing. */}
        {!firstRun && !readySpace && !sessionWindow && <Sidebar collapsed={collapsed} />}
        {readySpace && <OnboardingSidebar space={readySpace} guided={guided} />}
        {folding && <OnboardingFold space={folding.space} guided={guided} onDone={folding.done} />}
        {/* App-level pages, over the workspace and never inside it — but inside the column the panes
            are in, so the page's box IS the panes' box: it cannot be a frame behind or ahead of them
            while the sidebar moves, which it was as a window-fixed layer with an inset of its own. */}
        <main className="main">
          <OnboardingArtContext.Provider value={onboardingArt}><Main /></OnboardingArtContext.Provider>
          <PageOverlay />
        </main>
      </div>
      {/* After the panes: see WindowLead on why document order is what keeps its buttons clickable. */}
      {!firstRun && !readySpace && <WindowLead folded={folded && !sessionWindow} />}
      {!firstRun && !readySpace && <SidePaneToggle />}
      {!firstRun && !readySpace && !sessionWindow && <RunningTray />}
    </div>
  );
}

/**
 * The setup sidebar gives way to the space's own once, for good: the first send, a page, another
 * space. The space's sidebar is in its place at once, and the setup one leaves over it on the motion
 * tokens; `space` is what it showed, held for that leaving.
 */
function useOnboardingFold(ready: Space | null): { space: Space; done: () => void } | null {
  const foldOnboarding = useApp((s) => s.foldOnboarding);
  const [shown, setShown] = useState<Space | null>(null);
  const [leaving, setLeaving] = useState<Space | null>(null);
  if (ready !== shown) {
    if (ready === null && shown !== null) setLeaving(shown);
    setShown(ready);
  }
  useEffect(() => { if (leaving) foldOnboarding(); }, [leaving, foldOnboarding]);
  const done = useCallback(() => setLeaving(null), []);
  return leaving ? { space: leaving, done } : null;
}

/**
 * Whether the sidebar's latest change was navigation rather than the person's own toggle.
 *
 * Only the toggle — its button, ⌘B (`sidebarToggles`) — is drawn moving. Everything else that opens
 * or closes the column is a page arriving or leaving: one whose sections take the column
 * (page-nav.tsx), one put away. Those change the column in the
 * frame the page changes, because the column is part of what the page is: animated, the spaces stood
 * folding shut beside a page already drawn, left a stub of themselves, and the page then jumped left
 * — or a page's sections unfolded from nothing beside it (the owner, 10-05, with a video).
 *
 * `data-sidebar-cut` takes the column's motion off (styles.css). It is decided again in the render of
 * every change, before that change is styled, so it holds from one change to the next and a toggle
 * always finds its motion back. From boot it is a cut: the window opens as it was left, not moving.
 */
function useSidebarCut(collapsed: boolean): boolean {
  const toggles = useApp((s) => s.sidebarToggles);
  const [last, setLast] = useState({ collapsed, toggles, cut: true });
  if (last.collapsed === collapsed && last.toggles === toggles) return last.cut;
  // Set while rendering — React's own way to carry something from the last render — so the change
  // and its motion are committed together: an effect would decide it a commit after the column moved.
  const next = { collapsed, toggles, cut: last.toggles === toggles };
  setLast(next);
  return next.cut;
}

/**
 * Whether the sidebar has finished folding away, not just been asked to.
 *
 * The window lead shows the toggle once the sidebar is gone. The wait is the
 * column's own transition, read off it, so under reduced motion — which has none — and on a cut
 * (`useSidebarCut`), it folds at once, before the frame is drawn.
 */
function useSidebarFolded(collapsed: boolean): boolean {
  const [folded, setFolded] = useState(collapsed);
  useLayoutEffect(() => {
    if (!collapsed) { setFolded(false); return; }
    const column = document.getElementById("app-sidebar");
    const ms = column ? parseFloat(getComputedStyle(column).transitionDuration) * 1000 : 0;
    if (!(ms > 0)) { setFolded(true); return; }
    const timer = window.setTimeout(() => setFolded(true), ms);
    return () => window.clearTimeout(timer);
  }, [collapsed]);
  return folded;
}

/**
 * Whether the app's decorative motion is allowed to run right now, stamped on `:root` for the
 * stylesheet to answer to.
 *
 * Three reasons it stops: the window does not have the user's attention, nobody has touched it for
 * half a minute, or they asked for it to stay off. The first is the one that matters for a laptop — an agent working for an hour while its
 * person is in another app used to cost exactly what one being watched costs, and measured
 * (`scripts/power-audit.mjs`) that is about half a core per pane.
 *
 * `blur`/`focus` on the window rather than `visibilitychange`: Chromium already stops servicing a
 * window it considers hidden, and the case that was costing power is the one it does NOT consider
 * hidden — Realm sitting in full view beside the editor someone is actually typing in.
 */
function QuietBridge() {
  const lowPower = useApp((s) => s.lowPower);
  const windowActive = useApp((s) => s.windowActive);
  const setWindowActive = useApp((s) => s.setWindowActive);

  useEffect(() => {
    const active = () => setWindowActive(true);
    const idle = () => setWindowActive(false);
    window.addEventListener("focus", active);
    window.addEventListener("blur", idle);
    // The window can also be hidden outright — minimised, or on another Space. Chromium throttles
    // that case itself, but the attribute should agree with reality either way.
    const visibility = () => setWindowActive(document.visibilityState === "visible" && document.hasFocus());
    document.addEventListener("visibilitychange", visibility);
    visibility();
    return () => {
      window.removeEventListener("focus", active);
      window.removeEventListener("blur", idle);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [setWindowActive]);

  // macOS Low Power Mode, and a window nobody can see, for what paints outside the stylesheet (the
  // moving backgrounds). Low Power Mode is the Mac's setting, not Realm's Low power, so it stops those
  // and leaves the rest of the motion alone. A covered window, one on displays all asleep and one
  // behind a locked screen are windows Chromium keeps drawing (main/index.ts).
  useEffect(() => {
    const root = document.documentElement;
    const stamp = (s: { lowPowerMode: boolean; covered: boolean; displayAsleep: boolean; screenLocked: boolean }) => {
      root.toggleAttribute("data-low-power-mode", s.lowPowerMode);
      root.toggleAttribute("data-window-covered", s.covered);
      root.toggleAttribute("data-display-asleep", s.displayAsleep);
      root.toggleAttribute("data-screen-locked", s.screenLocked);
    };
    void window.realm?.backdropState?.().then(stamp);
    return window.realm?.onBackdropState?.(stamp);
  }, []);

  // The third reason: in front, but nobody has touched it for half a minute (use-idle.ts).
  const idle = useIdle(windowActive && !lowPower);
  useEffect(() => {
    const quiet = lowPower ? "always" : !windowActive ? "unfocused" : idle ? "idle" : null;
    if (quiet) document.documentElement.setAttribute("data-quiet", quiet);
    else document.documentElement.removeAttribute("data-quiet");
  }, [lowPower, windowActive, idle]);
  return null;
}

/**
 * Whether this is the key window, stamped on `:root` as `data-window-inactive` when it is not.
 *
 * A Mac window that loses the keyboard steps its emphasis down: the selection, the default button and
 * every accent-filled control go grey, and come back the moment the window does. It is how a person
 * sees at a glance which window their typing will land in, and an app that stays lit in the
 * background is one that does not know it is a Mac app. The stylesheet does the greying; this only
 * says when. Separate from `QuietBridge` on purpose: that one answers the PAGE's focus, which a click
 * into a browser pane takes away while the window stays key.
 */
export function KeyWindowBridge() {
  useEffect(() => {
    const root = document.documentElement;
    const apply = (key: boolean) => {
      if (key) root.removeAttribute("data-window-inactive");
      else root.setAttribute("data-window-inactive", "");
    };
    // Subscribe first, then ask: a change that lands between the two is reported by the push, and
    // the answer to the ask can only be as old as the subscription. Asking matters for a window that
    // opened behind another app — it never had a focus change to report.
    let pushed = false;
    const off = window.realm?.onWindowKey?.((key) => { pushed = true; apply(key); });
    void window.realm?.isWindowKey?.().then((key) => { if (!pushed) apply(key); }).catch(() => {});
    return () => { off?.(); root.removeAttribute("data-window-inactive"); };
  }, []);
  return null;
}

/**
 * Whether the window is in native full screen, stamped on `:root` as `data-fullscreen`, under which
 * the stylesheet takes every drag region away: a window in full screen cannot be moved, and its
 * regions there only expose the clicks inside them to Electron's full-screen region bug
 * (main/full-screen.ts). Main reports it, as it does the key state, and is asked on mount for the
 * window restored into full screen before this subscribed.
 */
export function FullScreenBridge() {
  useEffect(() => {
    const root = document.documentElement;
    const apply = (fullScreen: boolean) => {
      if (fullScreen) root.setAttribute("data-fullscreen", "");
      else root.removeAttribute("data-fullscreen");
    };
    let pushed = false;
    const off = window.realm?.onWindowFullScreen?.((fullScreen) => { pushed = true; apply(fullScreen); });
    void window.realm?.isWindowFullScreen?.().then((fullScreen) => { if (!pushed) apply(fullScreen); }).catch(() => {});
    return () => { off?.(); root.removeAttribute("data-fullscreen"); };
  }, []);
  return null;
}

/**
 * The quick chat is one chat wherever it is shown, and main says when another page opened or deleted
 * it (`quick-chat:changed`). A window follows what was stored, so its card comes down for a chat the
 * panel deleted rather than staying up on a session that is gone.
 */
export function QuickChatBridge() {
  const store = useAppStore();
  useEffect(() => window.realm?.quickChatPanel?.onChatChanged(() => {
    const st = store.getState();
    st.run(() => st.syncQuickChat());
  }), [store]);
  return null;
}

/**
 * Whether the system draws OVERLAY scrollbars — macOS's "show scroll bars: when scrolling", which is
 * also what "automatically" resolves to on a Mac with only a trackpad. Stamped on `:root` as
 * `data-overlay-scrollbars`, and the stylesheet's own scrollbar treatment stands down under it but for
 * one thing: the root's colour pair, whose transparent track takes away the lane macOS lays beside
 * an overlay thumb under the pointer (styles.css).
 *
 * Chromium keeps the overlay bar when a page only colours or thins it; a `::-webkit-scrollbar` rule —
 * which the sidebar and every masked scroller need, for their track margins — turns it into a classic
 * bar that holds a gutter (measured on an overlay Mac: 8px against 0). So the thin styled bar is for
 * the Macs whose system draws classic bars anyway, and the rest get the system's own bar, trackless.
 *
 * Measured, not read from a preference: "automatically" depends on what is plugged in, and the only
 * party that knows the answer is the scroller Chromium draws. A probe with every scrollbar property
 * at its default reserves no width exactly when the system bar is an overlay. Re-measured when the
 * window comes forward, because plugging a mouse in changes the answer under a running app.
 */
export function overlayScrollbars(doc: Document): boolean {
  const probe = doc.createElement("div");
  probe.style.cssText = "position:absolute;top:-9999px;width:100px;height:100px;overflow:scroll;visibility:hidden;scrollbar-color:auto;scrollbar-width:auto";
  doc.body.appendChild(probe);
  const reserved = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return reserved === 0;
}

export function ScrollbarStyleBridge() {
  useEffect(() => {
    // jsdom lays nothing out, so every probe there reads as an overlay; only a real Mac window asks.
    if (window.realm?.platform !== "darwin") return;
    const root = document.documentElement;
    const measure = () => {
      if (overlayScrollbars(document)) root.setAttribute("data-overlay-scrollbars", "");
      else root.removeAttribute("data-overlay-scrollbars");
    };
    measure();
    window.addEventListener("focus", measure);
    return () => { window.removeEventListener("focus", measure); root.removeAttribute("data-overlay-scrollbars"); };
  }, []);
  return null;
}

/** A held button's highlight follows the pointer (press-tracking.ts), and a highlight the arrow keys
 *  move goes without the pointer's ease (nav-keys.ts). */
export function PressTrackingBridge() {
  useEffect(() => {
    const unpress = installPressTracking(document);
    const unkeys = installNavKeys(document);
    return () => { unpress(); unkeys(); };
  }, []);
  return null;
}

/** Every control's `title` as the app's own tooltip (tooltips.ts), kept clear of the browser views. */
export function TooltipBridge() {
  const store = useAppStore();
  useEffect(() => installTooltips(document, { avoid: () => store.getState().browserRects }), [store]);
  return null;
}

/** The app's caret over every field (caret.ts), in the shape and motion Settings ▸ Appearance ▸ Cursor
 *  chose. Subscribed rather than rendered: the layer is the DOM's, and a new preference reaches it
 *  without re-rendering anything. */
export function CaretBridge() {
  const store = useAppStore();
  useEffect(() => {
    const layer = installCaret(document, store.getState().caret);
    const off = store.subscribe((s, prev) => { if (s.caret !== prev.caret) layer.configure(s.caret); });
    return () => { off(); layer.uninstall(); };
  }, [store]);
  return null;
}

/** The app's scrollers give at their ends (rubber-band.ts), under Reduce motion too, as AppKit's do. */
export function RubberBandBridge() {
  useEffect(() => installRubberBand(document, { onPhase: window.realm?.onScrollPhase }), []);
  return null;
}

/** Writes the active space's palette to :root; lives under the store provider so it can read state. */
export function ThemeBridge({ pinDark = false }: { pinDark?: boolean } = {}) {
  const color = useApp((s) => s.activeSpace()?.color ?? null);
  const pref = useApp((s) => s.themePref);
  const themes = useApp((s) => s.themeNames);
  const overrides = useApp((s) => s.themeOverrides);
  const contrast = useApp((s) => s.contrast);
  const fonts = useApp((s) => s.fonts);
  const groundAlpha = useApp((s) => s.groundAlpha);
  const paneAlpha = useApp((s) => s.paneAlpha);
  const cursorBlink = useApp((s) => s.terminalCursorBlink);
  const cursorStyle = useApp((s) => s.terminalCursorStyle);
  const terminalScheme = useApp((s) => s.terminalColors);
  const themeBubble = useApp((s) => s.themeBubble);
  const background = useApp((s) => s.background);
  const booted = useApp((s) => s.booted);
  /* The page zoom, onto `:root` as a number the stylesheet multiplies by. Chromium already scales
     every px when you press ⌘−; what this buys is the surfaces that should give up MORE than their
     share when you do — the prompter's column, today. */
  useZoom();
  const mode = useApplyTheme({ color, pref, themes, overrides, contrast, fonts, groundAlpha, paneAlpha, pinDark, booted });
  useEffect(() => {
    const root = document.documentElement;
    root.toggleAttribute("data-theme-bubble", themeBubble);
  }, [themeBubble]);
  // With no picture behind them the panes stand on a solid ground (other-02.css).
  useEffect(() => { document.documentElement.toggleAttribute("data-background-off", background === "off"); }, [background]);
  // xterm reads its font once, at construction, so a terminal already on screen would keep the old
  // face. A plain effect, not a layout one: it has to run AFTER useApplyTheme has written
  // --font-mono, because the hub reads the computed value off :root.
  useEffect(() => { getTerminalHub().refreshFont(); }, [fonts]);
  // The same for its colours, which are the face's: a terminal opened in dark mode keeps white ink
  // that the light face's ground would swallow. `mode` rather than `pref`, because "System" changes
  // face without the preference changing.
  useEffect(() => { getTerminalHub().refreshColors(); }, [mode, color, themes, overrides, contrast]);
  // Realm's sixteen or the shell's: the colours again, for the same reason.
  useEffect(() => { getTerminalHub().setColorScheme(terminalScheme); }, [terminalScheme]);
  // Whether that cursor blinks is the same story: xterm takes it at construction, and a preference
  // that only reached the NEXT terminal is one nobody believes they changed.
  useEffect(() => { getTerminalHub().setCursorBlink(cursorBlink); }, [cursorBlink]);
  useEffect(() => { getTerminalHub().setCursorStyle(cursorStyle); }, [cursorStyle]);
  // Same shape, same reason (Plan 25 W1): main draws the agent's action ring, cursor and
  // controlled-screen frame INSIDE the page, where none of Realm's CSS reaches, so the accent has to
  // be pushed to it. Read off the live document rather than derived from the store, because the
  // value that matters is the one the page will actually be painted beside — the same resolved
  // colour every other surface in the window is using, and the same read the picker already makes.
  // Every input `useApplyTheme` takes is a dependency: any one of them can move the accent. Nothing
  // goes before boot: until then the store holds the default theme, and main would draw in it.
  useEffect(() => {
    if (!booted) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    if (accent) window.realm?.browser?.setAccent?.(accent);
    // The same read for the next window's boot mark, which stands on this theme before it has any.
    const setBootColors = window.realm?.setBootColors;
    const boot = setBootColors && bootColors(getComputedStyle(document.documentElement));
    if (boot) setBootColors(boot);
  }, [booted, color, mode, themes, overrides, contrast, fonts, groundAlpha, paneAlpha]);
  return null;
}

/**
 * Slim persistent banner about the server underneath the app.
 *
 * It used to say one thing — "reconnecting…" — which is honest about a dropped socket and a lie about
 * a server that has stopped for good. Main can tell those apart and this subscribes to what it says;
 * the words themselves live in `bannerFor`, so what is claimed in each state is testable without a
 * window. `role="status"` for the ones you wait out, `alert` for the ones you have to act on.
 * Exported for its test.
 */
export function ConnectionBanner() {
  const connectionDown = useApp((s) => s.connectionState !== "connected");
  const offline = useApp((s) => s.connectionState === "offline");
  const [daemon, setDaemon] = useState<DaemonUiState | null>(null);
  useEffect(() => {
    let heard = false;
    const off = window.realm?.onDaemonState?.((state) => {
      heard = true;
      setDaemon(state as DaemonUiState);
      // Main is on the server again — very likely a new one, on a new port. Dial it now rather than at
      // the end of whatever backoff this window is part-way through.
      if (state.kind === "connected") rpc().retryNow();
    });
    // And what it said before this listened: the first window of a launch is loaded before main
    // publishes, so "this is the previous version's server" went to a page that was not listening.
    void window.realm?.daemonState?.().then((state) => { if (state && !heard) setDaemon(state as DaemonUiState); }).catch(() => {});
    return off;
  }, []);
  const restart = async () => {
    await window.realm?.restartServer?.().catch(() => {});
    rpc().retryNow();
  };
  const copy = bannerFor({ connectionDown, offline, daemon });
  if (!copy) return null;
  return (
    <div className="conn-banner" data-tone={copy.tone} role={copy.tone === "bad" ? "alert" : "status"}>
      <span>{copy.text}</span>
      {copy.action === "retry" && <button onClick={() => rpc().retryNow()}>Retry</button>}
      {copy.action === "restart" && <button onClick={() => void restart()}>Restart Realm's server</button>}
      {copy.action === "quit-and-stop" && (
        <button onClick={() => void window.realm?.quitAndStopAgents?.()}>Quit &amp; stop agents</button>
      )}
    </div>
  );
}

/** What a page showing a session has to hear to keep it current: its events, its status, and the
 *  queue behind a running turn. Applied in every window and in the quick chat panel, since a
 *  session's pane may be open in any of them and the payloads are small. */
export function subscribeSessionEvents(store: StoreApi<AppState>): () => void {
  const offs = [
    rpc().on("session.event", (ev) => store.getState().applySessionEvent(ev)),
    rpc().on("session.status", ({ sessionId, status }) => store.getState().applySessionStatus(sessionId, status)),
    rpc().on("session.queue", ({ sessionId, queued, move, turn }) => store.getState().applySessionQueue(sessionId, queued, move, turn ?? null)),
    rpc().on("import.sessions.progress", (progress) => store.getState().applyImportProgress(progress)),
  ];
  return () => { for (const off of offs) off(); };
}

/** Renders whichever modal sheet the store says is open. */
function SheetHost() {
  const sheet = useApp((s) => s.sheet);
  if (!sheet) return null;
  if (sheet.kind === "new-space") return <NewSpaceSheet />;
  if (sheet.kind === "new-profile") return <NewProfileSheet />;
  if (sheet.kind === "remove-worktree") return <RemoveWorktreeSheet environmentId={sheet.environmentId} />;
  if (sheet.kind === "new-worktree") return <NewWorktreeSheet spaceId={sheet.spaceId} />;
  if (sheet.kind === "checkpoints") return <CheckpointsSheet environmentId={sheet.environmentId} sessionId={sheet.sessionId} />;
  if (sheet.kind === "activity") return <ActivitySheet />;
  if (sheet.kind === "whats-new") return <WhatsNewSheet />;
  if (sheet.kind === "new-lecture") return <NewLectureSheet />;
  if (sheet.kind === "add-computer") return <AddComputerSheet />;
  if (sheet.kind === "edit-computer") return <EditComputerSheet />;
  if (sheet.kind === "computer-older") return <ComputerOlderSheet sessionId={sheet.sessionId} hostId={sheet.hostId} name={sheet.name} realm={sheet.realm} />;
  if (sheet.kind === "clone-repo") return <CloneRepoSheet sessionId={sheet.sessionId} hostId={sheet.hostId} name={sheet.name} source={sheet.source} />;
  if (sheet.kind === "wrap-up-lecture") return <WrapUpLectureSheet />;
  if (sheet.kind === "plynn-import") return <PlynnImportSheet />;
  if (sheet.kind === "session-plan") return <SessionPlanSheet sessionId={sheet.sessionId} planId={sheet.planId} />;
  if (sheet.kind === "share-session") return <ShareSheet sessionId={sheet.sessionId} />;
  if (sheet.kind === "move-session") return <MoveSheet sessionId={sheet.sessionId} to={sheet.to} />;
  if (sheet.kind === "teammate") return <TeammateSheet spaceId={sheet.spaceId} id={sheet.id} />;
  return null;
}

/** Full-bleed PaneHost for the window's one view: the main panes, as many as were made, and the one
 *  side panel beside them — no bar of named splits above it. Exported for the app-shell tests. */
export function Main() {
  const layout = useApp((s) => s.layout);
  const spaceItems = useApp((s) => s.items);
  const offscreenBrowsers = useApp((s) => s.offscreenBrowsers);
  /* A peek may be another profile's session, whose row is in no list of this window's — and the host
     draws a tab only from a row it was handed. */
  const peek = useApp((s) => s.peek?.item ?? null);
  const items = useMemo(() => (peek && !spaceItems.some((i) => i.id === peek.id) ? [...spaceItems, peek] : spaceItems), [spaceItems, peek]);
  const spaceId = useApp((s) => s.activeSpaceId);
  const booted = useApp((s) => s.booted);
  const spaces = useApp((s) => s.spaces);
  const onboardingPending = useApp((s) => s.onboardingPending);
  const focusedLeafId = useApp((s) => s.focusedLeafId);
  const focusLeaf = useApp((s) => s.focusLeaf);
  const closeFromLayout = useApp((s) => s.closeFromLayout);
  const closeEmptyPane = useApp((s) => s.closeEmptyPane);
  const closeInPane = useApp((s) => s.closeInPane);
  const splitNewSession = useApp((s) => s.splitNewSession);
  const openItemAt = useApp((s) => s.openItemAt);
  const newSessionInstant = useApp((s) => s.newSessionInstant);
  const resizeSplit = useApp((s) => s.resizeSplit);
  const equalizeSplit = useApp((s) => s.equalizeSplit);
  const zoomedLeafId = useApp((s) => s.view?.zoomedLeafId ?? null);
  const sidePanesHidden = useApp((s) => s.sidePanesHidden);
  const sessionHidden = useApp((s) => s.sessionHidden);
  const view = useApp((s) => s.view);
  const viewRoom = useApp((s) => s.viewRoom);
  const setViewRoom = useApp((s) => s.setViewRoom);
  const resizePanel = useApp((s) => s.resizePanel);
  const splitRefusal = useApp((s) => s.splitRefusal);
  const covered = useApp((s) => s.pageOverlay !== null);
  // Where the panel stands, from the room the host last measured (state/view-room.ts).
  const place = useMemo(() => panelPlace({ layout, view, viewRoom, sidePanesHidden }), [layout, view, viewRoom, sidePanesHidden]);
  const focusPaneFull = useApp((s) => s.focusPaneFull);
  const unfocusPane = useApp((s) => s.unfocusPane);
  const run = useApp((s) => s.run);
  const applyAgentPaneOpened = useApp((s) => s.applyAgentPaneOpened);
  // The boot mark in index.html comes down when there is something to show — which is `booted`, not
  // mount: this component renders an empty shell for as long as `boot()` is in flight — and once that
  // has been drawn (boot-splash.ts). Declared above the early returns below, because a hook after a
  // `return` is a hook that stops running.
  useEffect(() => {
    if (!booted) return;
    dismissBootSplashOncePainted();
    requestAnimationFrame(() => window.realm?.windows?.drawn?.());
    // Opened for an agent's pane (main's `openForPane`): the pane events sent before this page heard.
    void window.realm?.windows?.unheardPanes?.().then((told) => { for (const p of told) run(() => applyAgentPaneOpened(p)); });
  }, [booted]);
  // Every space's teammates, once the spaces are known and again when they change (a space made, a
  // profile switched); `teammates.changed` keeps each one current after that.
  const refreshTeammates = useApp((s) => s.refreshTeammates);
  const hydrateTeamGroupFolds = useApp((s) => s.hydrateTeamGroupFolds);
  const spaceIds = spaces.map((sp) => sp.id).join(" ");
  useEffect(() => { if (booted) run(() => refreshTeammates()); }, [booted, spaceIds, run, refreshTeammates]);
  useEffect(() => { if (booted) run(() => hydrateTeamGroupFolds()); }, [booted, run, hydrateTeamGroupFolds]);
  if (booted && onboardingPending) return <Onboarding />;
  if (!spaceId) return <div className="pane-placeholder muted">Create a space with the + in the sidebar.</div>;
  return (
    <>
      <PaneHost layout={layout ?? emptyLayout()} items={items} focusedLeafId={focusedLeafId}
        zoomedLeafId={zoomedLeafId} sidePanesHidden={sidePanesHidden}
        sessionHidden={sessionHidden} sessionPill={<SessionPill />}
        panelPlace={place} panelShare={drawnShare({ layout, view })} covered={covered}
        onRoom={setViewRoom} onResizePanel={resizePanel}
        // Read with the room it was measured in, which is why `viewRoom` is subscribed above.
        splitRefusal={(leafId, dir) => (viewRoom ? splitRefusal(dir, leafId) : null)}
        onZoom={(leafId) => run(() => focusPaneFull(leafId))}
        onUnzoom={() => run(() => unfocusPane())}
        onFocus={focusLeaf}
        onClose={(id) => run(() => closeFromLayout(id))}
        onCloseEmpty={(leafId) => run(() => closeEmptyPane(leafId))}
        onNewSessionHere={(leafId) => run(() => newSessionInstant(leafId))}
        onUnsplit={(leafId) => run(() => closeInPane(leafId))}
        // The split button targets its own leaf: focus it synchronously, then split reads the fresh focus.
        onSplit={(leafId, dir) => { focusLeaf(leafId); run(() => splitNewSession(dir)); }}
        onResize={resizeSplit}
        onEqualize={equalizeSplit}
        onDropItem={(id, leafId, edge) => run(() => openItemAt(id, leafId, edge))}
        onDropNewSession={(leafId, edge) => run(() => newSessionInstant(leafId, edge))} />
      <OffscreenBrowsers ids={offscreenBrowsers} layout={layout} items={items} />
    </>
  );
}

/**
 * The browsers an agent opened for a session that is not on screen, mounted hidden so the agent can
 * drive them (`offscreenBrowsers`). A browser's native view exists only while a pane holds it; these
 * are in that session's side pane off screen, and come into view with it — at which point the pane
 * host mounts them instead, and the hidden mount here steps aside in the same render.
 */
function OffscreenBrowsers({ ids, layout, items }: { ids: string[]; layout: Layout | null; items: Item[] }) {
  const onScreen = new Set(layout ? allItems(layout) : []);
  const hidden = ids.filter((id) => !onScreen.has(id)).map((id) => items.find((i) => i.id === id)).filter((i): i is Item => i?.kind === "browser");
  if (hidden.length === 0) return null;
  return (
    <div className="offscreen-panes" hidden aria-hidden="true">
      {hidden.map((it) => <div key={it.id} className="pane-slot"><PaneFor item={it} visible={false} focused={false} /></div>)}
    </div>
  );
}

/** `rpc().on`, as the subscriptions below take it — a seam, so their tests hand in a recorder. */
type Subscribe = <E extends EventName>(event: E, fn: (payload: EventPayload<E>) => void) => () => void;

/** A space's Team access was set or cleared, here or in another window: read again where held. Exported for its test. */
export function subscribeTeamAccess(store: StoreApi<AppState>, on: Subscribe): () => void {
  return on("teams.access.changed", ({ spaceId }) => {
    const st = store.getState();
    st.run(() => st.teamAccessChanged(spaceId));
  });
}

/** A row of a space's team board was added or changed: read again where held. Exported for its test. */
export function subscribeTeamBoard(store: StoreApi<AppState>, on: Subscribe): () => void {
  return on("teams.board.changed", ({ spaceId }) => {
    const st = store.getState();
    st.run(() => st.teamBoardChanged(spaceId));
  });
}

/**
 * The broadcasts that say one space's lists changed — its items (and with them its sessions), its
 * checkouts, its scripts — heard for EVERY space of the window's profile, not just the current one.
 * Every space of the profile is loaded at once, so a list left stale because its space was not the one
 * in focus would be a sidebar showing a session that was deleted, or missing one an agent just made.
 * `spaceScripts` is what `ownsScriptCommand` consults synchronously on a keystroke, so a stale copy is
 * a bound key that runs a script the user just deleted. Exported for its test.
 */
export function subscribeSpaceLists(store: StoreApi<AppState>, on: Subscribe): () => void {
  const mine = (spaceId: string) => {
    const st = store.getState();
    return st.spaces.some((sp) => sp.id === spaceId && sp.profileId === st.activeProfileId);
  };
  const offs = [
    on("items.changed", ({ spaceId }) => {
      if (!mine(spaceId)) return;
      const st = store.getState();
      st.run(() => st.refreshItems(spaceId));
      st.run(() => st.refreshSessions(spaceId));
    }),
    on("environments.changed", ({ spaceId }) => {
      if (!mine(spaceId)) return;
      const st = store.getState();
      st.run(() => st.refreshEnvironments(spaceId));
    }),
    on("scripts.changed", ({ spaceId }) => {
      if (!mine(spaceId)) return;
      const st = store.getState();
      st.run(() => st.refreshScripts(spaceId));
    }),
  ];
  return () => { for (const off of offs) off(); };
}

/** How recent a keystroke into a field or a terminal keeps an agent's `space_switch` from moving the
 *  window: long enough to cover the pause between two words, short enough that a person who has
 *  stopped is not in the way. */
const TYPING_QUIET_MS = 4_000;

/** The broadcasts that bring an agent-opened pane into the layout. Exported for its test. */
export const AGENT_PANE_EVENTS = ["browser.agentOpened", "simulator.agentOpened", "terminal.agentOpened"] as const;

/**
 * An agent opened a browser (`browser_open`), a device (`simulator_open`) or a shell (`terminal_open`):
 * bring it into the layout as a tab of the side pane of the session that opened it, not as a column
 * beside whatever has focus. The user WATCHES what an agent drives, and a browser's native view only
 * exists once its pane mounts. The terminal was the one missing here, so an agent's shell was a row in
 * the sidebar and nowhere on screen.
 */
export function subscribeAgentPanes(store: StoreApi<AppState>, on: Subscribe): () => void {
  const offs = AGENT_PANE_EVENTS.map((event) => on(event, (p) => { const st = store.getState(); st.run(() => st.applyAgentPaneOpened(p)); }));
  return () => { for (const off of offs) off(); };
}

/**
 * A browser pane's page called window.close(): its tab closes as the tab's × closes it, which for a
 * browser deletes the item. Without the confirm the × asks for, since the page asked. Exported for its test.
 */
export function subscribeSelfClosedTabs(store: StoreApi<AppState>, links: Window["realm"]["links"]): (() => void) | undefined {
  return links?.onCloseTab?.(({ browserId }) => {
    const st = store.getState();
    const closing = st.items.find((i) => i.kind === "browser" && i.refId === browserId);
    if (closing) st.run(() => closeTab(closing, st));
  });
}

export function App() {
  const store = useMemo(() => createAppStore(liveApi()), []);
  /* One keymap, one handler. The three hooks this replaces each owned a slice of the keyboard and
     each matched loosely — mounting them alongside `useKeybindings` would fire every shipped chord
     twice, which for a toggle like ⌘K means opening and closing the palette in one keystroke.
     `keys` is undefined until the server answers; the hook runs the shipped defaults meanwhile,
     which is what every keystroke before the first round trip had to do anyway. */
  const keys = useStore(store, (s) => s.keybindings);
  useKeybindings(store, keys);
  useMenuBar(store, keys);
  useKonami(store);
  useEffect(() => {
    const load = () => {
      void rpc().call("keybindings.get", {}).then((file) => store.getState().setKeybindings(file.rules)).catch(() => {});
    };
    load();
    return rpc().on("keybindings.changed", load);
  }, [store]);
  useEffect(() => {
    const s = store.getState();
    // A boot that fails or hangs still takes the boot mark down, onto what Realm can say about it.
    const unlimit = armBootSplashLimit();
    s.run(() => s.boot().catch((e: unknown) => { dismissBootSplash(); throw e; }));
    const offS = rpc().on("spaces.changed", () => store.getState().run(() => store.getState().refreshSpaces()));
    const offI = subscribeSpaceLists(store, (event, fn) => rpc().on(event, fn));
    // Realm's own write to a working tree. Every held diff is refreshed, not just the one named:
    // two panes may look at one repository through two different cwds, and only the server knows.
    const offW = rpc().on("workspace.changed", () => {
      const st = store.getState();
      st.run(() => st.refreshAllDiffs());
    });
    // A ship-log row was written (Plan 14 W1). Held-only, like skills/memory: the History tab is the
    // one holder, and a space whose log nobody is looking at has nothing to go stale.
    const offSh = rpc().on("ships.changed", ({ spaceId }) => {
      const st = store.getState();
      if (st.ships[spaceId]) st.run(() => st.refreshShips(spaceId));
    });
    // A durable run moved (created, dispatched, blocked, settled). Held-only like ships: the payload
    // carries the fresh row, so a Tasks lens already showing the space applies it without a refetch.
    const offRun = rpc().on("runs.changed", (p) => store.getState().applyRunsChanged(p));
    // A schedule was created, edited, deleted or fired. Held-only like ships: the payload carries no
    // row (a schedule changes rarely, and a deletion has no row to carry), so a page already showing
    // this space re-lists and everyone else does nothing.
    const offSched = rpc().on("schedules.changed", ({ spaceId }) => {
      const st = store.getState();
      if (st.schedules[spaceId]) st.run(() => st.refreshSchedules(spaceId));
    });
    // A teammate was made, edited, archived or reordered, or its state moved. Every space's Team list
    // is held — the sidebar draws them all — so the space named is read again whoever is looking.
    const offTeammates = rpc().on("teammates.changed", ({ spaceId }) => {
      const st = store.getState();
      st.run(() => st.refreshTeammates(spaceId));
    });
    const offTeamAccess = subscribeTeamAccess(store, (event, fn) => rpc().on(event, fn));
    const offTeamBoard = subscribeTeamBoard(store, (event, fn) => rpc().on(event, fn));
    // A checkpoint was taken, restored or pruned. Only re-listed when the sheet is actually showing
    // that environment: this fires on every turn, and a store holding a list nobody is looking at is
    // work for nothing.
    const offP = rpc().on("checkpoints.changed", ({ environmentId }) => {
      const st = store.getState();
      const sheet = st.sheet;
      if (sheet?.kind === "checkpoints" && sheet.environmentId === environmentId) {
        st.run(() => st.refreshCheckpoints(environmentId, sheet.sessionId));
      }
      // …and the whole checkout's list a transcript's edit cards decide Undo by, if one is held.
      if (st.envCheckpoints[environmentId]) st.run(() => st.refreshEnvCheckpoints(environmentId));
    });
    // A skill was toggled (or the library edited). Only spaces already holding a library refresh —
    // the mention picker fetches on session open, so a space nobody is prompting in stays unfetched.
    const offK = rpc().on("skills.changed", ({ spaceId }) => {
      const st = store.getState();
      if (st.spaceSkills[spaceId]) st.run(() => st.refreshSkills(spaceId));
    });
    /* The themes folder changed — imported here, or edited on disk. Unconditional, unlike skills:
       there is one themes folder rather than one per space, and the palette it holds may be the one
       the window is wearing right now. */
    const offTh = rpc().on("themes.changed", () => {
      const st = store.getState();
      st.run(() => st.refreshCustomThemes());
    });
    /* A font family was installed or removed — from this window or another. Unconditional for the
       themes folder's reason: there is one fonts folder, and what it holds may be the face the window
       is wearing right now. */
    const offFo = rpc().on("fonts.changed", () => {
      const st = store.getState();
      st.run(() => st.refreshFonts());
    });
    // The friend packs opened late — the server could only read the remembered words once the app
    // handed it their key. Unconditional: the transcript's labels read them, not only Settings.
    const offEggs = rpc().on("eggs.changed", () => {
      const st = store.getState();
      st.run(() => st.refreshEggPacks());
    });
    // The picture on the page about you changed, here or in another window. The payload is the new
    // copy's path, so it is applied as it stands rather than re-read.
    const offAv = rpc().on("avatar.changed", ({ path }) => store.getState().applyAvatarChanged(path));
    // A space's memory document or AGENTS.md changed. Same held-only rule as skills.
    const offMem = rpc().on("memory.changed", ({ spaceId }) => {
      const st = store.getState();
      st.memoryLibraryChanged();
      if (st.spaceMemory[spaceId]) st.run(() => st.refreshMemory(spaceId));
      // A memory repo is told the same way: a save an agent made, or one made in another window.
      if (st.spaceMemoryRepos[spaceId]) st.run(() => st.refreshSpaceMemoryRepos(spaceId));
      const profileId = st.spaces.find((x) => x.id === spaceId)?.profileId;
      if (profileId && st.profileMemoryRepo[profileId] !== undefined) st.run(() => st.refreshProfileMemoryRepo(profileId));
      // Each repo's history, where a row shows it: the profile's, and this space's own.
      for (const owner of [...(profileId ? [{ scope: "profile" as const, id: profileId }] : []), { scope: "space" as const, id: spaceId }]) {
        if (st.memoryRepoLog[memoryRepoKey(owner)]) st.run(() => st.refreshMemoryRepoLog(owner));
      }
    });
    const offLibraryDetails = rpc().on("library.details.changed", () =>
      store.setState((s) => ({ libraryRevision: s.libraryRevision + 1 })));
    // A memory file the library wrote — one outside Realm included, which no space's event covers.
    const offMemLib = rpc().on("memory.library.changed", () => store.getState().memoryLibraryChanged());
    const offB = subscribeAgentPanes(store, (event, fn) => rpc().on(event, fn));
    // Every browser's page — address, title, icon — saved as it changes, shown in a pane or not: an
    // agent driving a browser nobody is looking at keeps its sidebar row true (persist-pages.ts).
    const offPages = persistBrowserPages(getBrowserBridges());
    // A session delegated a browsing goal to a browser-agent session (Plan 11 W5): same idiom — the
    // child is a real session, and the point of it being one is that the user watches its whole
    // trace, so it comes into the layout the moment it exists. Other spaces gain the sidebar item
    // via items.changed as usual.
    // A file was surfaced in the documents pane (Plan 22) — by the user, or by an agent's `docs_open`.
    // Same idiom as the browser and session openings: into the layout for any space of the window's
    // profile, and quietly, so a guide an agent just wrote appears beside the session without
    // stealing focus.
    const offDO = rpc().on("documents.openRequested", (p) => {
      if (p.pdf) applyPdfShow(p.documentsId, p.path, p.pdf);
      const st = store.getState(); st.run(() => st.applyDocumentOpenRequested(p));
    });
    const offPC = rpc().on("documents.pdfMarksCleared", (p) => clearPdfMarksBy(p.documentsId, p.path, p.by));
    const offSA = rpc().on("session.agentOpened", (p) => { const st = store.getState(); st.run(() => st.applyAgentOpened(p)); });
    // An agent's approved `space_switch`. Never under someone typing: a keystroke into a field in the
    // last few seconds keeps the window where it is, and the agent is told it did not move.
    let typedAt = 0;
    const onTyped = (e: KeyboardEvent) => { if (isEditableTarget(e.target) || (e.target instanceof HTMLElement && e.target.closest(".xterm"))) typedAt = Date.now(); };
    window.addEventListener("keydown", onTyped, true);
    const offSw = rpc().on("space.switchRequested", (p) => { const st = store.getState(); st.run(() => st.applySpaceSwitchRequested(p, Date.now() - typedAt < TYPING_QUIET_MS)); });
    // A setting changed by an agent's `settings_set` or any `settings.set` over RPC, applied in every window.
    const offSet = rpc().on("settings.changed", (p) => store.getState().applySettingChanged(p));
    // A session an agent opened for the user with `session_open`: a pane of its own, beside that agent's.
    const offSO = rpc().on("session.openRequested", (p) => { const st = store.getState(); st.run(() => st.applySessionOpenRequested(p)); });
    // The same child's run settled. A clean finish reads its "Finished a turn" row (`applyAgentSettled`).
    const offSS = rpc().on("session.agentSettled", (p) => store.getState().applyAgentSettled(p));
    // W4's watching feed: settled actions into the pane chrome's ticker, in-flight acts onto the
    // driving dot. Applied for every space (like session.status) — the maps are cheap and a switch
    // back should find the ticker already truthful.
    const offBA = rpc().on("browser.action", (p) => store.getState().applyBrowserAction(p));
    const offBD = rpc().on("browser.driving", (p) => store.getState().applyBrowserDriving(p));
    const offTD = rpc().on("terminal.driving", (p) => store.getState().applyTerminalDriving(p));
    // Machines (Plan 25 W3), on the same terms and for the same reason: the sidebar's dot and the
    // pane's body read one map, and a switch back to a space should find it already truthful.
    const offMach = rpc().on("machine.status", (p) => store.getState().applyMachineState(p));
    const offSim = rpc().on("simulator.status", (p) => store.getState().applySimulatorState(p));
    const offGoal = rpc().on("goal.changed", (p) => store.getState().applyGoalChanged(p));
    const offMimg = rpc().on("machineImage.progress", (p) => store.getState().applyMachineImageProgress(p));
    const offE = subscribeSessionEvents(store);
    // A turn saved or unsaved — from this window's track, another's, or the Library — is the same set in
    // every window, which is also how a Library list open in one hears about a bookmark pressed in another.
    const offSaved = rpc().on("session.saved", ({ sessionId, seqs }) => store.getState().applySavedTurns(sessionId, seqs));
    // The account's plan quota, restated by whichever provider just heard about it. Applied in every
    // window: the figure is about the account, so every window is looking at the same one.
    const offPL = rpc().on("limits.changed", ({ limits }) => store.getState().applyPlanLimits(limits));
    // The feed (Plan 12 W5): every change carries the server's unread count for the sidebar pill, and
    // a surfaced row for the focused-pane auto-read — see applyNotificationsChanged.
    const offN = rpc().on("notifications.changed", (p) => store.getState().applyNotificationsChanged(p));
    // Realm Mobile: the whole status on every change, and a phone waiting on the owner's yes. Applied
    // in every window — the request is held until it is answered, whichever window answers it.
    const offRm = rpc().on("remote.changed", (status) => store.getState().applyRemoteChanged(status));
    const offPr = rpc().on("remote.pairRequest", (request) => store.getState().applyPairRequest(request));
    // A clicked OS toast, arriving from main as a bare row id (main/notify.ts). Optional-chained like
    // onScrollPhase: a renderer running outside the Electron preload (tests, a browser) simply never
    // hears one. Main has already raised the window; the store owns landing on the row.
    const offDN = window.realm?.notify?.onActivate((id) => {
      void whenBooted(store).then(() => {
        const st = store.getState();
        st.run(() => st.activateDesktopNotification(id));
      });
    });
    // A session chosen from the menu-bar item while this window did not exist. Main has already
    // brought the window back; landing on the pane is the store's job, exactly as it is for a toast.
    const offOS = window.realm?.onOpenSession?.(({ sessionId, spaceId }) => {
      void whenBooted(store).then(() => {
        const st = store.getState();
        st.run(() => st.revealSession(sessionId, spaceId));
      });
    });
    // A meeting's notes, opened from the quick chat panel: main has brought this window forward.
    const offOD = window.realm?.onOpenDocument?.(({ spaceId, path }) => {
      void whenBooted(store).then(() => store.getState().run(async () => {
        const space = store.getState().spaces.find((sp) => sp.id === spaceId);
        if (space && space.profileId !== store.getState().activeProfileId) await store.getState().selectProfile(space.profileId);
        if (store.getState().activeSpaceId !== spaceId) await store.getState().selectSpace(spaceId);
        await store.getState().openDocumentPath(path, null, spaceId);
      }));
    });
    // A link clicked to open in a Realm Browser tab (Settings ▸ General ▸ Links, ⌘-click, a
    // middle-click, or the link's right-click menu): main routed it here, and the tab goes beside the
    // session in view — behind the tab showing for a middle-click.
    const offLink = window.realm?.links?.onOpenInRealm((url, opts) => {
      const st = store.getState();
      st.run(() => (opts.incognito ? st.openInIncognito(url) : st.openLinkInBrowser(url, opts)));
    });
    // A browser pane's page asked for a new tab (main/browser-pane.ts): beside that page, showing the
    // page Chromium made for it.
    const offTab = window.realm?.links?.onOpenTab?.(({ browserId, url, background, focus, incognito, page }) => {
      const st = store.getState();
      st.run(() => st.openPageTab(browserId, url, { background, focus, incognito, onCreated: (id) => window.realm?.links?.claimTab?.(page, id) }));
    });
    const offCloseTab = subscribeSelfClosedTabs(store, window.realm?.links);
    // A review verdict landed (or was dismissed/cleared) for an environment (Plan 13 W3): apply the
    // payload directly — the diff pane's review section reads `reviews[environmentId]`.
    const offR = rpc().on("review.changed", (p) => store.getState().applyReviewChanged(p));
    const offBC = rpc().on("browsers.closed", ({ browserId }) => store.getState().applyBrowserClosed(browserId));
    // The set of sessions a session is waiting on. Applied in every window and gated on
    // nothing: the delegating session's pane may be open in any of them, and the payload is a
    // handful of ids — the store drops the key when the set is empty.
    const offDel = rpc().on("delegation.changed", (p) => store.getState().applyDelegationChanged(p));
    const offSeen = rpc().on("session.seen", (p) => store.getState().applySessionSeen(p));
    // No payload — `mcp.changed` just means "something about some server changed". Only worth a refetch
    // while a space page's Connections tab is actually mounted on a space's server list (Plan 12 W3:
    // the settings sheet is gone; `mcpPanelSpaceId` is McpSection's mounted-for-which-space record).
    const offM = rpc().on("mcp.changed", () => {
      const st = store.getState();
      const panelSpaceId = st.mcpPanelSpaceId;
      if (panelSpaceId) st.run(() => st.refreshMcpServers(panelSpaceId));
      // The plus-menu's per-space cache (Plan 12 W1): only spaces already fetched — a space whose menu
      // was never opened has nothing to go stale.
      for (const spaceId of Object.keys(st.connectors)) st.run(() => st.refreshConnectors(spaceId));
    });
    // A running install's narration and its outcome. Broadcast, so both the Settings engines list and
    // a session's install card follow the same install; the store drops anything it did not start.
    const offCO = rpc().on("cli.output", (e) => store.getState().applyCliOutput(e));
    const offCD = rpc().on("cli.done", (e) => {
      const st = store.getState();
      st.applyCliDone(e);
      // The server re-probed before sending this, so an unforced read is already the new truth.
      st.run(() => st.refreshCliStatus());
      st.run(() => st.probeAgents(true));
    });
    // A first-run sign-in moving: the browser page up, a code asked for, signed in. Broadcast, so the
    // store keeps the latest per agent and drops a replaced one's late word.
    const offASI = rpc().on("agentSignIn.changed", (e) => store.getState().applyAgentSignIn(e));
    // An account added, renamed or removed in any window, or a CLI saying something new about one.
    const offAcc = rpc().on("accounts.changed", () => { const st = store.getState(); st.run(() => st.refreshAccounts()); });
    const offMS = rpc().on("mcp.serverStatus", (payload) => store.getState().applyMcpServerStatus(payload));
    const offMT = rpc().on("mcp.serverTools", (payload) => store.getState().applyMcpServerTools(payload));
    // Laya's status, whole: an install narrating its steps, the runtime coming up or going down, and
    // the step count while agents work — all of it the Settings section's one state line.
    const offLaya = rpc().on("laya.changed", (status) => store.getState().applyLaya(status));
    // A notebook's run: kernels moving, outputs streaming in, cells queued, running and done.
    const offNbStatus = rpc().on("notebooks.status", (e) => store.getState().applyNotebookStatus(e));
    const offNbOutput = rpc().on("notebooks.output", (e) => store.getState().applyNotebookOutput(e));
    const offNbClear = rpc().on("notebooks.clear", (e) => store.getState().applyNotebookClear(e));
    const offNbCell = rpc().on("notebooks.cell", (e) => store.getState().applyNotebookCell(e));
    const offNbSetup = rpc().on("notebooks.setup.changed", (setup) => store.getState().applyNotebookSetup(setup));
    // A computer's setup runs on the server whether or not its window is open.
    const offSetup = rpc().on("computers.setup.changed", (setup) => store.getState().applyComputerSetup(setup));
    const offHeld = rpc().on("sessions.held.changed", ({ sessionId, held }) => store.getState().applySessionHeld(sessionId, held));
    // Broadcast for EVERY space/session (binding rule 5) — applyMcpCall itself is the gate on whether
    // Activity is even open and whether the row matches its filter, same as mcp.serverStatus above.
    const offMC = rpc().on("mcp.call", (call) => store.getState().applyMcpCall(call));
    const offC = rpc().onStatusChange((state) => store.getState().applyConnectionState(state));
    // Quit/reload with a resize inside the persist debounce window would silently lose it (A-M4).
    const onPageHide = () => { store.getState().flushPersist().catch(() => {}); }; // best-effort: socket may be gone at quit
    window.addEventListener("pagehide", onPageHide);
    // Main is about to unload this window for having gone unlooked-at (main/window-idle.ts): what it
    // shows is written down first, so its next load puts back the same view and the same places. Work
    // held nowhere but this page keeps it loaded instead (unload-guard.ts).
    const offUnload = window.realm?.windows?.onUnload?.(async () => {
      const keep = unloadRefusal(store.getState(), document);
      if (keep) return keep;
      await store.getState().flushPersist().catch(() => {});
      keepScrollForReload(sessionStorage);
      return null;
    }, () => dropScrollForReload(sessionStorage));
    // A file dropped anywhere OUTSIDE the prompter would otherwise be navigated to — in a packaged
    // build the app itself is a file:// document, so main's will-navigate guard reads that as in-app
    // and lets it through, replacing Realm with the dropped file. The prompter's own handlers call
    // preventDefault first, so they are unaffected; this only catches the misses.
    const swallowDrop = (e: Event) => e.preventDefault();
    window.addEventListener("dragover", swallowDrop);
    window.addEventListener("drop", swallowDrop);
    return () => {
      offS(); offI(); offW(); offSh(); offRun(); offSched(); offTeammates(); offTeamAccess(); offTeamBoard(); offP(); offK(); offTh(); offFo(); offAv(); offMem(); offMemLib(); offLibraryDetails(); offB(); offPages(); offDO(); offPC(); offSA(); offSO(); offSw(); offSet(); offRm(); offPr(); window.removeEventListener("keydown", onTyped, true); offSS(); offBA(); offBD(); offTD(); offMach(); offSim(); offGoal(); offMimg(); offE(); offSaved(); offPL(); offN(); offDN?.(); offR(); offBC(); offDel(); offSeen(); offM(); offMS(); offMT(); offASI(); offAcc(); offLaya(); offNbStatus(); offNbOutput(); offNbClear(); offNbCell(); offNbSetup(); offSetup(); offHeld(); offMC(); offCO(); offCD(); offC();
      window.removeEventListener("pagehide", onPageHide);
      offUnload?.();
      window.removeEventListener("dragover", swallowDrop);
      offEggs();
      window.removeEventListener("drop", swallowDrop);
      offOS?.(); offOD?.(); offLink?.(); offTab?.(); offCloseTab?.();
      unlimit();
    };
  }, [store]);
  return (
    <StoreContext.Provider value={store}>
      <ThemeBridge />
      <QuietBridge />
      <KeyWindowBridge />
      <FullScreenBridge />
      <ProfileWindowBridge />
      <ScrollbarStyleBridge />
      <RubberBandBridge />
      <PressTrackingBridge />
      <TooltipBridge />
      <CaretBridge />
      <WhatsNewBridge />
      <QuickChatBridge />
      <SessionWindowBridge />
      {/* Shared by the sidebar and the page over the panes, whose own rail can take the sidebar's
          column (components/page-nav.tsx). */}
      <PageNavProvider>
      <AppShell />
      <ConnectionBanner />
      </PageNavProvider>
      <SheetHost />
      {/* Over everything and outside the layout: it takes no pane, so it belongs to the window
          rather than to any one space's arrangement of it. */}
      <QuickChat />
      {/* Every file the app shows opens here, over the window, with the session's prompter under it. */}
      <MediaViewer />
      <VoiceView />
      <CommandPalette />
      <SpaceOverview />
      {/* What the window has to say, at its foot and over everything: a failed action, a receipt. */}
      <Toasts />
      <ApprovalStack />
      {/* Select in Realm: the element picker over this window, above everything it can point at. */}
      <AppPickerBridge />
      {/* The opening's last part, over the whole window until Get started (opening/OpeningSheet.tsx). */}
      <OpeningBridge />
    </StoreContext.Provider>
  );
}
