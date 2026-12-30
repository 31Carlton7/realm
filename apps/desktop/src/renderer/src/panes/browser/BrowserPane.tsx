import type { BlockedDownload, BrowserAnnotateResult, BrowserHistoryPage, BrowserMenuState, DesignAsk, PasskeyNotice, PasswordSaveAnswer, PasswordSaveOffer } from "@realm/contracts";
import { MAX_ELEMENT_CHIPS } from "@realm/contracts";
import { Icon, type IconName } from "@realm/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import type { StoreApi } from "zustand";
import type { PaneProps } from "../registry";
import { useAppStoreMaybe, type AppState, type BrowserActionTick } from "../../state/store";
import { announceHistoryCleared, cancelViewRelease, getBrowserBridges, onHistoryCleared, scheduleViewRelease } from "./browser-client";
import { NewTabPage } from "./NewTabPage";
import { forgetStartUrl, incognitoStartUrl, noteBrowserRow } from "./incognito";
import { BrowserConnecting, BrowserErrorPage } from "./BrowserErrorPage";
import { PageIcon } from "../../components/PageIcon";
import { browserMenuItems, type BrowserMenuChoice } from "./browser-menu";
import { Inspector, type DesignTab } from "./design/Inspector";
import { Versions } from "./design/Versions";
import { DesignConnections } from "./design/DesignFiles";
import { frameRef, framesKey, useDesignFrames } from "./design/design-frames";
import { changeRequest, changesCss, isLocalPage } from "./design/changes";
import { elementName } from "./design/read-styles";
import { useDesignMode, type DesignSelection } from "./design/use-design-mode";
import { useDesignRuns } from "./design/use-design-runs";
import { useDesignCompare } from "./design/use-design-compare";
import { differences } from "./design/differences";
import { modelLabel } from "@realm/view";
import { rpc } from "../../rpc/client";
import { formatDuration } from "../session/tool-group";
import { sessionForPick } from "./pick-target";
import { isRealmItemDrag, shouldShowView } from "./view-sync";
import { useDevTools } from "./devtools-dock";
import { holdLinkSkin } from "./link-skin";
import { DevToolsSplit } from "./DevToolsSplit";
import { yieldViewTo } from "../../state/no-overlay";
import { ListRow } from "../../components/ListRow";
import { Menu } from "../../components/Menu";


const NO_ACTIONS: BrowserActionTick[] = [];
const INCOGNITO_TIP = "Realm keeps no history, cookies or sign-ins from incognito tabs. They're cleared when you close the last one.";

/** W4's watching feed for one browser: the recent-actions ring (the ticker) and the in-flight flag
 *  (the driving dot). Store-maybe like everything else in this pane — bare unit tests render with no
 *  store and simply show no ticker. */
function useAgentWatch(store: StoreApi<AppState> | null, browserId: string) {
  const subscribe = useCallback((cb: () => void) => (store ? store.subscribe(cb) : () => {}), [store]);
  const actions = useSyncExternalStore(subscribe, () => store?.getState().browserActions[browserId] ?? NO_ACTIONS);
  const driving = useSyncExternalStore(subscribe, () => store?.getState().browserDriving[browserId] ?? false);
  return { actions, driving };
}

const tickTime = (ts: number): string =>
  new Date(ts).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });


/**
 * Plan 23 W4 — the user's own downloads.
 *
 * Realm blocks every download that is not covered by a grant an approved agent act minted, and
 * `will-download` cannot tell a human's click from `Input.dispatchMouseEvent` — so the pane cannot
 * simply let the user's clicks through. What it can do is stop failing silently: remember what was
 * blocked, say so, and offer one button whose press is consent a page could not have forged (a page
 * lives in its own `WebContentsView` and cannot reach this renderer).
 */
function useBlockedDownloads(browserId: string, spaceId: string, onSaved: (text: string) => void) {
  const [blocked, setBlocked] = useState<BlockedDownload[]>([]);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const { host } = getBrowserBridges();
    let live = true;
    void host.blockedDownloads(browserId).then((rows) => { if (live) setBlocked(rows); });
    const off = host.onDownloadBlocked((m) => {
      if (m.browserId !== browserId) return;
      setNote(null);
      setBlocked((prev) => [...prev, m.blocked]);
    });
    return () => { live = false; off(); };
  }, [browserId]);

  const top = blocked.length > 0 ? blocked[blocked.length - 1]! : null;

  const drop = (id: string) => setBlocked((prev) => prev.filter((b) => b.id !== id));

  const dismiss = (id: string) => {
    drop(id);
    void getBrowserBridges().host.dismissDownload(browserId, id);
  };

  const save = async (entry: BlockedDownload) => {
    setBusy(true);
    setNote(null);
    try {
      const { host, server } = getBrowserBridges();
      // The SERVER decides where downloads go, by the same rule the agent's follow. Null means the
      // space itself is gone, and saying so is better than inventing a destination.
      const dir = await server.downloadDir(spaceId);
      if (dir === null) {
        setNote("This space's folder can't be found, so the download wasn't saved.");
        return;
      }
      const result = await host.saveDownload(browserId, entry.id, dir);
      drop(entry.id);
      // A save that went through is news of something done, so it is a toast that leaves on its own
      // (design.md); the strip is for what still waits on a press — a blocked file, a save to retry.
      if (result.ok) onSaved(`Saved ${result.name} to downloads/`);
      else setNote(result.error);
    } finally {
      setBusy(false);
    }
  };

  return { top, busy, note, dismiss, save, clearNote: () => setNote(null) };
}

/**
 * Why a passkey request did not go through (passkeys.ts).
 *
 * A refused WebAuthn request is silent by design — the page gets `NotAllowedError`, which every site
 * renders as some variant of "that didn't work" — and the four reasons it can happen here need four
 * different things from the user. The first one is the one that matters on a Mac: the passkeys in
 * iCloud Keychain are not reachable from Electron, so a site the user already has a passkey on has
 * none HERE until they register a second one.
 *
 * `rpId` is main's own derivation from the pane's real URL, never the page's claim, so naming a site
 * in this bar is safe.
 */
function passkeyNoticeText(notice: PasskeyNotice): string {
  switch (notice.refused) {
    case "none":
      return `No passkey for ${notice.rpId} in Realm yet. Sign in another way, then create one from that site's security settings — Realm can't use the passkeys in your iCloud Keychain.`;
    case "no_presence":
      return `Touch ID didn't confirm, so the passkey for ${notice.rpId} wasn't used.`;
    case "rp_mismatch":
      return `This page asked for a passkey belonging to ${notice.rpId}. Realm refused it.`;
    case "unavailable":
      return "This Mac has no Touch ID sensor, so Realm can't unlock a passkey. Settings ▸ Passwords can unlock this profile with the Mac's password instead.";
  }
}

/**
 * The pane's Save password bar (password-autofill.ts): after the page sent a sign-in form, whether to
 * keep the password, update the saved one, or never ask on this site. The offer names the site and
 * the username; the password stays in main, which is the only thing that can seal it, and only on a
 * press here. `data-no-agent` on the bar: an agent driving Realm's window does not get to answer.
 *
 * Main also sends the menu's "Manage passwords…" here, since this is the pane the menu opened over.
 */
function usePasswordOffer(browserId: string, openSettings: () => void) {
  const [offer, setOffer] = useState<PasswordSaveOffer | null>(null);
  useEffect(() => {
    const off = getBrowserBridges().host.onPassword?.((m) => {
      if (m.kind === "manage") { if (m.browserId === browserId) openSettings(); return; }
      if (m.kind === "offer") { if (m.offer.browserId === browserId) setOffer(m.offer); return; }
      if (m.browserId === browserId) setOffer((cur) => (cur?.offerId === m.offerId ? null : cur));
    });
    return off;
  }, [browserId, openSettings]);
  const answer = (a: PasswordSaveAnswer) => {
    if (!offer) return;
    setOffer(null);
    void getBrowserBridges().host.answerPasswordOffer?.(browserId, offer.offerId, a);
  };
  return { offer, answer };
}

/** The bar's sentence: the username the form held and the site the pane is on, both named plainly. */
function passwordOfferText(offer: PasswordSaveOffer): string {
  const host = new URL(offer.origin).host;
  const who = offer.username ? ` for ${offer.username}` : "";
  return offer.kind === "update" ? `Update the saved password${who} on ${host}?` : `Save password${who} on ${host}?`;
}

/** The pane's passkey bar: the last refusal, until the user dismisses it or navigates. */
function usePasskeyNotice(browserId: string) {
  const [notice, setNotice] = useState<PasskeyNotice | null>(null);
  useEffect(() => {
    const off = getBrowserBridges().host.onPasskey((m) => {
      if (m.browserId !== browserId) return;
      setNotice(m);
    });
    return off;
  }, [browserId]);
  return { notice, clear: () => setNotice(null) };
}

/**
 * Annotate (Plan 26 W7d): the picker kept armed. While it is on, every click in the page pins a
 * numbered outline that stays, and the page's own toolbar — drawn inside the view, because nothing of
 * Realm's can be drawn over it — counts them and offers Send. This side owns the button's lit state
 * and where a Send goes: ONE chip in the same session a pick would go to (`sessionForPick`), carrying
 * every pinned element, with the screenshot of the pins attached beside it.
 */
function useAnnotate(browserId: string, spaceId: string, store: StoreApi<AppState> | null, say: (text: string | null, icon?: IconName) => void) {
  const [armed, setArmed] = useState(false);
  const armedRef = useRef(false);
  armedRef.current = armed;
  // A pane closed mid-annotation takes the page's toolbar and pins down with it.
  useEffect(() => () => { if (armedRef.current) void getBrowserBridges().host.cancelAnnotate(browserId).catch(() => {}); }, [browserId]);

  const toggle = async () => {
    const { host, server } = getBrowserBridges();
    if (armed) {
      setArmed(false);
      await host.cancelAnnotate(browserId).catch(() => {});
      return;
    }
    setArmed(true);
    say(null);
    let result: BrowserAnnotateResult = { outcome: "closed" };
    try {
      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
      const dir = await server.screenshotDir(spaceId).catch(() => null);
      result = await host.annotate(browserId, accent || undefined, dir);
    } catch {
      say("Realm could not take control of this page.", "alert");
    } finally {
      setArmed(false);
    }
    if (result.outcome === "left") { say("The page changed, so its pins were cleared.", "pin"); return; }
    if (result.outcome !== "sent") return; // closed by the user — nothing to say
    const st = store?.getState();
    const target = st ? sessionForPick(st.items, st.layout, st.focusedLeafId) : null;
    if (!st || !target) { say("Nothing to send these to — open a session pane in this group first.", "pin"); return; }
    const label = st.addAnnotationChip(target.refId, result.elements, result.shot?.name ?? null);
    if (label === null) { say(`${target.title} is already carrying as many picked elements as one message can.`, "pin"); return; }
    if (result.shot) st.attachPicked(target.refId, [{ path: result.shot.path, mime: "image/png", name: result.shot.name, size: result.shot.size }]);
    say(`Added ${label} to ${target.title}.`, "pin");
  };
  return { armed, toggle };
}

/**
 * The pane's receipt — for a pick, a screenshot, a cleared partition — as one of the window's toasts.
 *
 * It goes away on its own. It was a banner across the chrome with a manual dismiss, and it stayed
 * until you closed it — which for "Added button#submit to Refactor the parser" is a receipt for
 * something you have already watched happen. A toast is the right shape.
 *
 * It used to be a pill in the browser's CHROME, because a native `WebContentsView` composites over
 * anything in its rectangle and a toast placed over the view is one nobody sees. The window's toasts
 * stand clear of every view now (`placeToastStack`), so a receipt is simply one of them. One per pane:
 * the next receipt replaces this pane's last, and `say(null)` takes it down.
 */
function useToast(store: StoreApi<AppState> | null) {
  const last = useRef<string | null>(null);
  /** The glyph names what the receipt is FOR — the picker's target, a screenshot's picture. An alert
   *  is a warning and a check a success, which wear their tone's own. */
  const say = useCallback((text: string | null, icon: IconName = "target") => {
    const st = store?.getState(); if (!st) return;
    if (last.current) st.dismissToast(last.current);
    last.current = text === null ? null
      : st.toast(icon === "alert" ? { tone: "warning", text } : icon === "check" ? { tone: "success", text } : { tone: "info", text, icon });
  }, [store]);
  return { say };
}

/**
 * Find in page (Plan 26 W7b): a strip ABOVE the view, like the download bar, because nothing can be
 * drawn over the page — the view's height gives up the strip's, through the same ResizeObserver.
 *
 * The search runs in the page (`webContents.findInPage`), so Chromium does the matching and the
 * highlighting, and what comes back is a count. Typing starts a new search; Return and the arrows step
 * through it. A navigation ends the search the page was answering, so the next step starts a new one
 * rather than asking Chromium to continue a session it has already thrown away.
 */
function useFindInPage(browserId: string, url: string) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ active: number; matches: number } | null>(null);
  /** Bumped by every request to open, so a second ⌘F re-focuses and re-selects a strip already up. */
  const [focusTick, setFocusTick] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const live = useRef(false);
  const openRef = useRef(false);
  openRef.current = open;

  useEffect(() => getBrowserBridges().host.onFound((m) => {
    if (m.browserId !== browserId) return;
    setResult({ active: m.activeMatchOrdinal, matches: m.matches });
  }), [browserId]);

  useEffect(() => { live.current = false; setResult(null); }, [url]);

  useEffect(() => {
    if (focusTick === 0) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusTick]);

  // A pane closed with its strip up takes the highlight down with it.
  useEffect(() => () => { if (openRef.current) void getBrowserBridges().host.stopFind(browserId).catch(() => {}); }, [browserId]);

  const run = (q: string, step: "start" | "next" | "previous") => {
    live.current = q !== "";
    void getBrowserBridges().host.find(browserId, q, step).catch(() => {});
  };

  const show = () => {
    if (!open && query !== "") run(query, "start"); // reopened on the last query, as browsers do
    setOpen(true);
    setFocusTick((n) => n + 1);
  };
  const search = (q: string) => { setQuery(q); setResult(null); run(q, "start"); };
  const step = (dir: "next" | "previous") => {
    if (query === "") return;
    run(query, live.current ? dir : "start");
  };
  const close = () => {
    setOpen(false);
    setResult(null);
    live.current = false;
    void getBrowserBridges().host.stopFind(browserId).catch(() => {});
  };
  return { open, query, result, inputRef, show, search, step, close };
}

/** How long typing has to pause before the history is asked. Short enough to feel like the list is
 *  keeping up; long enough that a word typed at speed is one query, not one per letter. */
export const SUGGEST_DEBOUNCE_MS = 80;

export type SuggestionRow = { kind: "page"; page: BrowserHistoryPage } | { kind: "search"; query: string };

/** An address as a person reads it in a list: no scheme, no lone trailing slash. */
const shortUrl = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

/**
 * The address field's suggestions (Plan 26 W7c): the pages this space's profile has visited that
 * match what is being typed, best first, then a row that searches the web for it.
 *
 * Asked only while the field is focused and holds text someone typed — focusing the field shows the
 * page's own address, and that is not a question. A response that comes back after the text has moved
 * on is dropped rather than shown against words it was not asked about.
 */
function useSuggestions(spaceId: string, text: string | null, focused: boolean) {
  const [pages, setPages] = useState<BrowserHistoryPage[]>([]);
  /** Which row ↑/↓ is on; -1 is the field itself, where Return goes to what was typed. */
  const [highlight, setHighlight] = useState(-1);
  const query = focused && text !== null ? text.trim() : "";
  useEffect(() => {
    setHighlight(-1);
    if (query === "") { setPages([]); return; }
    let live = true;
    const t = setTimeout(() => {
      void getBrowserBridges().server.suggest(spaceId, query)
        .then((rows) => { if (live) setPages(rows); })
        .catch(() => { if (live) setPages([]); });
    }, SUGGEST_DEBOUNCE_MS);
    return () => { live = false; clearTimeout(t); };
  }, [spaceId, query]);
  const rows: SuggestionRow[] = query === "" ? [] : [...pages.map((page) => ({ kind: "page" as const, page })), { kind: "search", query }];
  const move = (by: 1 | -1) => setHighlight((h) => Math.max(-1, Math.min(rows.length - 1, h + by)));
  return { rows, highlight: Math.min(highlight, rows.length - 1), setHighlight, move };
}

/**
 * A blank tab's Recently visited (Plan 26 W6): the pages this space's profile went to last.
 *
 * Read each time the blank page comes on screen — a tab opened blank, or shown again after the tabs
 * beside it have been browsing, which a side pane's hidden tab never sees happen — and not on every
 * render: typing in the address field is not a reason to ask again. A clear empties it outright,
 * because the list on screen names exactly the pages that were just forgotten.
 */
function useRecentVisits(spaceId: string, showing: boolean) {
  const [pages, setPages] = useState<BrowserHistoryPage[]>([]);
  useEffect(() => onHistoryCleared(() => setPages([])), []);
  useEffect(() => {
    if (!showing) return;
    let live = true;
    void getBrowserBridges().server.recent(spaceId)
      .then((rows) => { if (live) setPages(rows); })
      .catch(() => { /* the list stays as it was — a failed read is not an empty history */ });
    return () => { live = false; };
  }, [spaceId, showing]);
  return pages;
}

/**
 * The browser pane (Plan 11 W1): DOM chrome ABOVE a native `WebContentsView` that Electron main owns.
 * The view composites over everything in its rectangle (wontfix), so every control here is an INLINE
 * toolbar button — no DOM dropdown, nothing of this window's that would ever need to open "over" the
 * view. That is W2's no-overlay invariant starting at home. The one menu, ⋯, is the OS's: main draws
 * it, above the app, where the page cannot cover it. Anything a row opens is a strip ABOVE the view.
 *
 * The div below the chrome is only a placeholder: its rect is synced to main (ResizeObserver + rAF
 * throttle), and during pane drags the view hides outright rather than visibly trailing the
 * placeholder (the research's bounds-lag mitigation; drags are on the do-NOT-animate list).
 */
export function BrowserPane({ item, visible, focused }: PaneProps) {
  const browserId = item.refId;
  const [state, setState] = useState<BrowserViewState | null>(null);
  /** Non-null while the address input is being edited; otherwise it shows the live url. */
  const [draft, setDraft] = useState<string | null>(null);
  const [addressFocused, setAddressFocused] = useState(false);
  const [initialUrl, setInitialUrl] = useState<string | null>(null); // null until the row loads
  const [incognito, setIncognito] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  /** Where the pane docks the page's DevTools: a second native view, bounds-synced like the page's. */
  const devtoolsRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  // Nullable on purpose: unit tests render the pane bare, and a missing store just means no
  // no-overlay registration (there is nothing floating in those tests either).
  const store = useAppStoreMaybe();

  /* A page open over the workspace hides every browser view — see `shouldShowView` — and so does the
     media viewer and voice mode, each over the whole window: a native view composites over anything the renderer
     draws, so a view left showing would paint straight through the file being looked at. Read through
     the NULLABLE store like everything else here (the unit tests render this pane with no provider,
     and `useApp` would throw), and subscribed rather than polled so a change re-renders — which is
     what lets the effect below push the new verdict to main. */
  const pageOverlay = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => store?.getState().pageOverlay != null || store?.getState().viewer != null || store?.getState().voice != null, [store]),
  );
  const overlayRef = useRef(pageOverlay);
  overlayRef.current = pageOverlay;
  /* A modal (`useModalLayer`) centres in the whole window and its scrim dims all of it, but a native
     view paints over the scrim. So while one is up the view steps aside and a still of its page stands
     in, here in the pane's own DOM, where the scrim reaches it. The still is taken before the view
     hides, so the page never blanks out behind the modal. */
  const modalOpen = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => (store?.getState().modalLayers ?? 0) > 0, [store]),
  );
  const [still, setStill] = useState<string | null>(null);
  /* A Realm item drag hides the view for its whole length, so the page's still stands in for it there
     too. The drag cannot wait for a capture, and a hidden view may capture as nothing, so the still is
     taken on the press that may start the drag, while the view is still up. */
  const [dragStill, setDragStill] = useState<string | null>(null);
  const shownStill = still ?? dragStill;
  const coveredRef = useRef(false);
  /* Another space's Overview over this pane: the window has gone to a space with no session, which
     swaps no layout, so this pane is still mounted in a leaf that reads as visible. It is not the
     pane showing any more — the window is on a different space — and main's idle discard must count
     it as hidden like a pane a session switch unmounts. Its own space's Overview is a page over it,
     as Settings is. */
  const otherSpace = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => { const p = store?.getState().pageOverlay; return p?.kind === "space-page" && p.spaceId !== item.spaceId; }, [store, item.spaceId]),
  );
  const otherSpaceRef = useRef(otherSpace);
  otherSpaceRef.current = otherSpace;
  /* The corner the window's toasts are holding, when they found nowhere else to stand: the view gives
     up whatever of it falls inside its rectangle for as long as they are up (`yieldViewTo`). The rect
     registered for the no-overlay machinery stays the WHOLE view — it is where the view stands, and
     what the toasts measured as having no room beside it. */
  const toastReserve = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => store?.getState().toastReserve ?? null, [store]),
  );
  const reserveRef = useRef(toastReserve);
  reserveRef.current = toastReserve;
  /* Whose browser this is (Plan 27 Phase 2): the space's profile, whose cookie jar the view lives in.
     A space moved to another profile has to take its browser with it, and a view cannot change jars —
     so the effect below asks main for the view again, and main, finding the jar changed, makes a new
     one there rather than showing the new profile a page signed in as the old one. Null with no store. */
  const profileId = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => store?.getState().spaces.find((sp) => sp.id === item.spaceId)?.profileId ?? null, [store, item.spaceId]),
  );
  /** The live bounds-sync, published by the effect below so a visibility change can poke it. */
  const syncRef = useRef<(() => void) | null>(null);

  const url = state?.url ?? initialUrl ?? "";
  const hasUrl = url !== "";
  /** No page, and the row has said so: a new tab, which shows the new-tab page where the view would be. */
  const blank = !hasUrl && initialUrl !== null;
  /** The page did not load, so the pane draws its error page where the view would be. */
  const loadError = state?.error ?? null;
  const ready = state?.ready === true;
  /** The view is what is on screen in the host: a page that loaded and has something to show. */
  const showsPage = hasUrl && ready && loadError === null;
  /** A page is on its way into a pane with nothing on it: loading, or main has not said yet, or the
   *  tab's address has not been read yet (a relaunch). A load that stopped says `loading: false`, and
   *  leaves no loader behind. */
  const awaitingPage = (hasUrl || initialUrl === null) && !ready && loadError === null && state?.loading !== false;
  const recent = useRecentVisits(item.spaceId, blank && visible && !incognito);
  const { actions, driving } = useAgentWatch(store, browserId);
  const toast = useToast(store);
  const downloads = useBlockedDownloads(browserId, item.spaceId, (text) => toast.say(text, "check"));
  const passkey = usePasskeyNotice(browserId);
  const openPasswords = useCallback(() => store?.getState().openSettingsPage("signins"), [store]);
  const password = usePasswordOffer(browserId, openPasswords);
  const sayError = useCallback((error: unknown) => toast.say(error instanceof Error ? error.message : String(error), "alert"), [toast]);
  const designSaid = useRef("");
  const designRefresh = useRef(() => {});
  /** What the user did in the page's Ask box: apply the prompt to the source, hand it to the main
   *  prompter with a chip per selected element, or stop the edit in flight. A comment never gets here:
   *  it joins the change list. */
  const onDesignAsk = useCallback((ask: DesignAsk, selections: DesignSelection[]) => {
    const st = store?.getState();
    const selection = selections[selections.length - 1];
    if (!st || !selection) return;
    const { sessionId } = selection;
    if (ask.action === "stop") { void st.interruptSession(sessionId).then(() => designRefresh.current()).catch(sayError); return; }
    if (ask.action === "comment") return;
    if (ask.action === "prompter") {
      const title = st.items.find((i) => i.kind === "session" && i.refId === sessionId)?.title ?? "the session";
      if ((st.draftElements[sessionId]?.length ?? 0) + selections.length > MAX_ELEMENT_CHIPS) { toast.say(`${title} is already carrying as many picked elements as one message can.`); return; }
      for (const s of selections) st.addElementChip(sessionId, s.picked);
      st.setDraft(sessionId, `${store!.getState().drafts[sessionId] ?? ""}${ask.prompt}`);
      toast.say(`Added ${selections.length === 1 ? "it" : "them"} to ${title}’s prompter.`, "designPick");
      return;
    }
    designSaid.current = ask.prompt;
    const [first, ...rest] = selections.map((s) => s.element);
    // `drivenBy` is main's, set when an agent's act in the page submitted the box: then the edit is
    // that agent's ask, not the person's.
    void rpc().call("browsers.designAsk", { browserId, sessionId, element: first!, ...(rest.length ? { others: rest } : {}), prompt: ask.prompt, ...(ask.drivenBy !== undefined ? { drivenBy: ask.drivenBy } : {}) })
      .then(() => designRefresh.current()).catch(sayError);
  }, [store, browserId, toast, sayError]);
  const designMode = useDesignMode(browserId, url, store, toast.say, onDesignAsk);
  const [designTab, setDesignTab] = useState<DesignTab>("element");
  const design = designMode.selection;
  const designRuns = useDesignRuns(store, designMode.on);
  designRefresh.current = designRuns.refresh;
  const designRun = design ? designRuns.runs.find((r) => r.sessionId === design.sessionId) ?? null : null;
  const designSelector = design?.element.selector;
  const designPending = designRun ? { file: designRun.file ?? "the source", model: designRun.model, elapsed: formatDuration(designRun.elapsedMs), said: designSaid.current } : null;
  const designPendingKey = JSON.stringify(designPending);
  useEffect(() => {
    if (designSelector === undefined) return;
    void getBrowserBridges().host.setDesignPending(browserId, JSON.parse(designPendingKey) as typeof designPending).catch(() => {});
  }, [browserId, designSelector, designPendingKey]);
  // A load (a reload too) takes the page's live edits with it, so the list of them goes as well.
  const designClear = designMode.clear;
  const pageLoading = state?.loading === true;
  useEffect(() => { if (pageLoading) designClear(); }, [pageLoading, designClear]);
  // Elements with pending edits keep a dot on the page once they are no longer the selection (the page leaves the selection's off).
  const designDots = JSON.stringify(designMode.groups.map((g) => g.element.selector));
  useEffect(() => {
    if (designSelector === undefined) return;
    void getBrowserBridges().host.setDesignDots(browserId, JSON.parse(designDots) as string[]).catch(() => {});
  }, [browserId, designSelector, designDots]);
  /** A local page's edits, every element's, as one change request in the main prompter with a chip per element. */
  const sendDesignChanges = () => {
    const st = store?.getState();
    const sessionId = design?.sessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined);
    const { groups } = designMode;
    if (!st || !sessionId || groups.length === 0) return;
    const title = st.items.find((i) => i.kind === "session" && i.refId === sessionId)?.title ?? "the session";
    if ((st.draftElements[sessionId]?.length ?? 0) + groups.length > MAX_ELEMENT_CHIPS) { toast.say(`${title} is already carrying as many picked elements as one message can.`); return; }
    const chips = groups.map((g) => ({ chip: st.addElementChip(sessionId, g.picked) ?? "", changes: Object.values(g.changes), comments: g.comments }));
    st.setDraft(sessionId, `${store!.getState().drafts[sessionId] ?? ""}\n${changeRequest(chips)}`);
    designMode.clear();
    const what = groups.length === 1 ? `the ${elementName(groups[0]!.element.selector, groups[0]!.element.tag).name.toLowerCase()}’s edits` : `edits to ${groups.length} elements`;
    toast.say(`Added ${what} to ${title}’s prompter.`, "designPick");
  };
  /** Apply: every element's edits and comments to the session's agent in one ask, with each element's page data. */
  const applyDesignChanges = () => {
    const st = store?.getState();
    const sessionId = design?.sessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined);
    const { groups } = designMode;
    if (!st || !sessionId || groups.length === 0) return;
    if (groups.length > MAX_ELEMENT_CHIPS) { toast.say(`One ask can carry ${MAX_ELEMENT_CHIPS} elements at most. Drop some edits and apply again.`); return; }
    const named = groups.map((g) => ({ chip: `${elementName(g.element.selector, g.element.tag).name} (${g.element.selector})`, changes: Object.values(g.changes), comments: g.comments }));
    const prompt = changeRequest(named);
    const [first, ...rest] = groups.map((g) => g.element);
    designSaid.current = prompt;
    void rpc().call("browsers.designAsk", { browserId, sessionId, element: first!, ...(rest.length ? { others: rest } : {}), prompt })
      .then(() => { designMode.clear(); designRefresh.current(); }).catch(sayError);
  };
  // Apply names the session's current model the way the prompter's chip does.
  const designSessionId = design?.sessionId;
  const designModel = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => {
      const st = store?.getState();
      const id = designSessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined);
      const session = st && id ? st.sessions[id] : undefined;
      return session ? modelLabel(session.agentKind, session.model ?? null, st!.agentProbe ?? []) || null : null;
    }, [store, designSessionId]),
  );
  // The Design tab offers claude.ai's Figma connector only where the session picking is Claude's.
  const designAgentKind = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => {
      const st = store?.getState();
      const id = designSessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined);
      return (st && id ? st.sessions[id]?.agentKind : undefined) ?? null;
    }, [store, designSessionId]),
  );
  // The tools its harness listed at its last start: how the Design tab tells whether claude.ai's Figma connector is on.
  const designAgentTools = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => {
      const st = store?.getState();
      const id = designSessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined);
      return (st && id ? st.transcripts[id]?.t.init?.tools : undefined) ?? null;
    }, [store, designSessionId]),
  );
  // The session a Match or a Build goes to, and so where this page's frames are kept.
  const designAskSession = useSyncExternalStore(
    useCallback((cb: () => void) => store?.subscribe(cb) ?? (() => {}), [store]),
    useCallback(() => {
      const st = store?.getState();
      return designSessionId ?? (st ? sessionForPick(st.items, st.layout, st.focusedLeafId)?.refId : undefined) ?? null;
    }, [store, designSessionId]),
  );
  const designFramesKey = framesKey(designAskSession ?? browserId, url);
  const designFrames = useDesignFrames(designFramesKey);
  const designFrame = designFrames.frames.find((f) => f.id === designFrames.current) ?? null;
  const designOnPage = design && design.element.url === url ? design : null;
  /** Match this frame (an element selected) or Build it (none): one ask to the session's agent with the
   *  frame's link, Realm's screenshot of it and its design context, through the same path as Apply. */
  const matchDesignFrame = () => {
    const sessionId = designAskSession;
    if (!sessionId || !designFrame) return;
    const element = designOnPage?.element;
    const prompt = element
      ? `Match the ${elementName(element.selector, element.tag).name.toLowerCase()} to the Figma frame ${designFrame.name}.`
      : `Build the Figma frame ${designFrame.name}.`;
    designSaid.current = prompt;
    void rpc().call("browsers.designAsk", { browserId, sessionId, ...(element ? { element } : {}), prompt, frame: frameRef(designFrame) })
      .then(() => designRefresh.current()).catch(sayError);
  };
  /** The same ask in the session's prompter: the element as a chip, the frame by its link. */
  const sendDesignFrame = () => {
    const st = store?.getState();
    const sessionId = designAskSession;
    if (!st || !sessionId || !designFrame) return;
    const title = st.items.find((i) => i.kind === "session" && i.refId === sessionId)?.title ?? "the session";
    const chip = designOnPage ? st.addElementChip(sessionId, designOnPage.picked) : null;
    const where = designFrame.link ?? `node ${designFrame.nodeId ?? "selected"} in the file open in Figma`;
    const ask = chip ? `Match ${chip} to the Figma frame ${designFrame.name} (${where}).` : `Build the Figma frame ${designFrame.name} (${where}).`;
    st.setDraft(sessionId, `${st.drafts[sessionId] ?? ""}${ask}`);
    toast.say(`Added the frame to ${title}’s prompter.`, "designPick");
  };
  const compare = useDesignCompare(browserId, { on: designMode.on, frame: designFrame, selector: designOnPage?.element.selector ?? null });
  const designFiles = store && designTab === "design"
    ? <DesignConnections spaceId={item.spaceId} session={{ agentKind: designAgentKind, agentTools: designAgentTools }} framesKey={designFramesKey}
      compare={compare.comparable ? { mode: compare.mode, opacity: compare.opacity, onMode: compare.setMode, onOpacity: compare.setOpacity } : undefined}
      differences={designOnPage && designFrame ? { element: elementName(designOnPage.element.selector, designOnPage.element.tag).name, rows: differences(designOnPage.element, designFrame),
        picture: designFrame.thumbnail !== null, pending: designMode.current, onUse: (row) => designMode.edit(row.key, row.change) } : undefined} /> : undefined;
  const copyDesignChanges = () => {
    const css = designMode.groups.map((g) => changesCss(g.element.selector, Object.values(g.changes))).join("\n\n");
    void navigator.clipboard.writeText(css)
      .then(() => toast.say("Copied the changes as CSS.", "copy")).catch(sayError);
  };
  const annotate = useAnnotate(browserId, item.spaceId, store, toast.say);
  const find = useFindInPage(browserId, url);
  const devtools = useDevTools(browserId);
  const suggest = useSuggestions(item.spaceId, draft, addressFocused);
  const suggestId = `browser-suggest-${browserId}`;
  /* The list belongs to the field, so its rows hang from the field's own edges rather than the pane's.
     Measured, not written down: the controls left of the field are the chrome's business, and a
     number here would drift the day one of them changes. */
  const [suggestEdges, setSuggestEdges] = useState<{ left: number; right: number } | null>(null);
  const listOpen = suggest.rows.length > 0;
  useLayoutEffect(() => {
    if (!listOpen) return;
    const field = inputRef.current?.getBoundingClientRect();
    const pane = paneRef.current?.getBoundingClientRect();
    if (field && pane) setSuggestEdges({ left: Math.max(0, field.left - pane.left), right: Math.max(0, pane.right - field.right) });
  }, [listOpen]);
  /** What the ⋯ menu is built from while it is up, read off the view as it opens. */
  const [menu, setMenu] = useState<BrowserMenuState | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const menuOpening = useRef(false);
  /** The facts asked for on the button's press, so the menu that opens on its click has them sooner. */
  const pressedFacts = useRef<{ at: number; facts: Promise<BrowserMenuState> } | null>(null);
  const lastAction = actions.length > 0 ? actions[actions.length - 1]! : null;
  // The bubble main shows over the page for a hovered link wears this window's theme.
  useEffect(() => holdLinkSkin(getBrowserBridges().host.setLinkSkin), []);

  useEffect(() => {
    const { host, server } = getBrowserBridges();
    const el = hostRef.current!;
    let disposed = false;
    let created = false;
    const flags = { dragging: false, hasUrl: false, ready: false, failed: false };

    /* The side panel this pane is in, if it is: sliding away or back, the column's width runs a
       transition while the pane holds its own width, so the pane moves without resizing and no
       observer hears it (PaneHost's `data-panel-move`). */
    const column = el.closest(".view-panel");
    // Main keeps the last radius across mounts, so the first sync always sends one.
    let radius = NaN;
    const sync = () => {
      if (!created || disposed) return;
      const box = el.getBoundingClientRect();
      // Held at its width on a moving edge: whole pixels, so the page is not laid out again a pixel
      // narrower on every other frame.
      const r = el.closest(".panehost[data-panel-move]")
        ? DOMRect.fromRect({ x: Math.round(box.x), y: box.y, width: Math.round(box.width), height: box.height })
        : box;
      const hidden = overlayRef.current || coveredRef.current;
      // DevTools, when docked: a second view beside the page, shown and hidden by the page's own
      // verdicts but for the page's load — DevTools have something to show while a page is on its way.
      const dt = devtoolsRef.current?.getBoundingClientRect() ?? null;
      if (dt) {
        const dtBounds = yieldViewTo({ x: dt.x, y: dt.y, width: dt.width, height: dt.height }, reserveRef.current);
        devtoolsRef.current!.toggleAttribute("data-yielded", dtBounds.height < dt.height);
        host.setDevToolsBounds(browserId, dtBounds, window.devicePixelRatio,
          visibleRef.current && !hidden && !flags.dragging);
      }
      const bounds = yieldViewTo({ x: r.x, y: r.y, width: r.width, height: r.height }, reserveRef.current);
      // The strip given up shows the pane's ground rather than the placeholder's page white (styles.css).
      el.toggleAttribute("data-yielded", bounds.height < r.height);
      host.setBounds(browserId, bounds, window.devicePixelRatio,
        shouldShowView({ paneVisible: visibleRef.current, pageOverlay: hidden,
          dragging: flags.dragging, hasUrl: flags.hasUrl, ready: flags.ready, failed: flags.failed }),
        // The pane itself, whatever covers it for the moment: what main's idle discard counts from.
        visibleRef.current && !otherSpaceRef.current);
      // The floating side panel's corner (sidebar.css), which the native view draws over otherwise.
      const corner = parseFloat(getComputedStyle(el).getPropertyValue("--pane-view-radius")) || 0;
      if (corner !== radius) { radius = corner; host.setRadius?.(browserId, corner); }
      /* W2's no-overlay registration: the rect the native view paints (or will paint). A drag KEEPS
         the rect, because the view returns to exactly this rect and a surface placed "over" it
         during the blink would be covered the moment it comes back. A page overlay does NOT:
         nothing is floating over the host while a full-host page is up, and leaving a rect
         registered would have sheets opened from that page dodging a view that is hidden. Cleared
         when the pane has no page or is in a hidden leaf. */
      // With DevTools docked the native area is both views, and the gutter between them.
      const painted = dt
        ? { x: Math.min(r.x, dt.x), y: Math.min(r.y, dt.y), width: Math.max(r.right, dt.right) - Math.min(r.x, dt.x), height: Math.max(r.bottom, dt.bottom) - Math.min(r.y, dt.y) }
        : { x: r.x, y: r.y, width: r.width, height: r.height };
      store?.getState().setBrowserRect(item.id, visibleRef.current && !hidden && flags.hasUrl ? painted : null);
    };
    let raf = 0;
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; sync(); }); };
    syncRef.current = schedule;

    // The page's address, title and icon are saved by `persistBrowserPages` (persist-pages.ts), for
    // every browser whether or not a pane shows it — this pane only draws it.

    const offState = host.onState((s) => {
      if (s.id !== browserId || disposed) return;
      setState(s);
      flags.hasUrl = s.url !== "";
      flags.ready = s.ready === true;
      flags.failed = s.error != null;
      schedule();
    });

    // Pane/sidebar item drags: hide NOW (synchronously, before the drag image renders), show on end.
    let pressStill: Promise<string | null> | null = null;
    let clearStill = 0;
    const onPress = (e: PointerEvent) => {
      const showing = shouldShowView({ paneVisible: visibleRef.current, pageOverlay: overlayRef.current || coveredRef.current,
        dragging: flags.dragging, hasUrl: flags.hasUrl, ready: flags.ready, failed: flags.failed });
      pressStill = showing && created && e.button === 0 && e.target instanceof Element && e.target.closest("[draggable='true']")
        ? host.still(browserId).catch(() => null)
        : null;
    };
    const onRelease = () => { if (!flags.dragging) pressStill = null; };
    const onDragStart = (e: DragEvent) => {
      if (!isRealmItemDrag(e)) return;
      flags.dragging = true;
      sync();
      cancelAnimationFrame(clearStill);
      const taken = pressStill;
      void taken?.then((url) => { if (!disposed && flags.dragging && pressStill === taken) setDragStill(url); });
    };
    const onDragEnd = () => {
      if (!flags.dragging) return;
      flags.dragging = false;
      pressStill = null;
      schedule();
      // Taken down once the view is back over it: the frame that shows the view, then one more.
      clearStill = requestAnimationFrame(() => { clearStill = requestAnimationFrame(() => setDragStill(null)); });
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("pointerup", onRelease, true);
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("drop", onDragEnd);
    window.addEventListener("resize", schedule);

    const ro = new ResizeObserver(schedule);
    ro.observe(el);
    // Every frame for as long as the column's width is moving, read off its running transitions: a
    // reversal cancels one and starts another, in an order not worth depending on.
    let follow = 0;
    const widthMoving = () => !!column?.getAnimations().some((a) => (a as CSSTransition).transitionProperty === "width");
    const frame = () => { follow = 0; sync(); if (widthMoving()) follow = requestAnimationFrame(frame); };
    const onColumnRun = (e: Event) => {
      if (e.target === column && (e as TransitionEvent).propertyName === "width" && !follow) follow = requestAnimationFrame(frame);
    };
    column?.addEventListener("transitionrun", onColumnRun);

    cancelViewRelease(browserId); // a remount adopts the still-live view
    void (async () => {
      try {
        const [row, allowlist] = await Promise.all([server.get(browserId), server.allowlist(item.spaceId)]);
        if (disposed) return;
        // An incognito row keeps no address: the one it was opened on is this window's to give.
        const start = row.incognito ? incognitoStartUrl(browserId) : row.url;
        noteBrowserRow(browserId, row.incognito);
        setIncognito(row.incognito);
        setInitialUrl(start);
        await host.create(browserId, start, allowlist);
        if (disposed) return;
        created = true;
        forgetStartUrl(browserId);
        // `||`: the live state channel may already have spoken (an adopted view emits state during
        // create) and its url is truer than a row whose debounced persist never landed.
        flags.hasUrl = flags.hasUrl || start !== "";
        schedule();
      } catch (e) {
        // The pane shows its DOM empty state; an unhandled rejection here would kill the whole
        // chain silently (and with it the no-overlay rect updates).
        console.error("browser pane adopt failed", e);
      }
    })();

    return () => {
      disposed = true;
      offState();
      ro.disconnect();
      column?.removeEventListener("transitionrun", onColumnRun);
      cancelAnimationFrame(follow);
      syncRef.current = null;
      cancelAnimationFrame(raf);
      cancelAnimationFrame(clearStill);
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("pointerup", onRelease, true);
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("drop", onDragEnd);
      window.removeEventListener("resize", schedule);
      // The no-overlay rect tracks where the view PAINTS, so its clear rides the same deferred
      // release: on a layout remount (leaf reparented by a split/unwrap) the adopted view never
      // stops painting, and clearing the rect eagerly would open a window — until the remount's
      // async re-adopt lands — where floating surfaces believe no view exists. A remount cancels
      // this timer and the rect never blinks.
      //
      // Release, not destroy: this pane going away says nothing about the browser being closed
      // (switching space or pane group unmounts every pane in the tree). The view stays alive and
      // hidden; the store destroys it when the user actually closes or deletes the item.
      scheduleViewRelease(browserId, () => {
        store?.getState().setBrowserRect(item.id, null); // nothing paints here any more
        void host.retain(browserId);
      });
    };
  }, [browserId, item.id, item.spaceId, store, profileId]);

  /**
   * Push a changed visibility verdict to main.
   *
   * The sync effect above deliberately does NOT depend on these — it owns the view's whole lifecycle
   * (create, adopt, release) and re-running it on a visibility flip would tear the view down and
   * rebuild it. But `sync` reads both through refs, so nothing told main when either changed: opening
   * Settings over a browser left the native view painting over the page, and a pane moved into a
   * hidden leaf would have done the same. The toasts' reserve rides the same line for the same reason:
   * it changes the bounds without changing the pane. Shown again — a tab chosen, the side panel
   * brought back — the view comes back on the next frame, at a rect that is already final: its slot
   * has no entrance to wait out (motion.css), since a native view cannot follow a CSS transform.
   */
  useEffect(() => { syncRef.current?.(); }, [visible, pageOverlay, otherSpace, toastReserve]);
  // Not on `showsPage`: the still is the page as it stood when the modal opened.
  useEffect(() => {
    if (!modalOpen) {
      coveredRef.current = false;
      syncRef.current?.();
      // Taken down a frame later, once the view is back over it.
      const raf = requestAnimationFrame(() => setStill(null));
      return () => cancelAnimationFrame(raf);
    }
    let live = true;
    const cover = (url: string | null) => {
      if (!live) return;
      setStill(url);
      coveredRef.current = true;
      syncRef.current?.();
    };
    if (showsPage) getBrowserBridges().host.still(browserId).then(cover, () => cover(null));
    else cover(null);
    return () => { live = false; };
  }, [modalOpen, browserId]);
  /* DevTools' host comes and goes with them, and moves with the split: watched on its own, and synced
     through the same frame as the page's view so the two never stand a frame apart. */
  useEffect(() => {
    const el = devtoolsRef.current;
    syncRef.current?.();
    if (!el) return;
    const ro = new ResizeObserver(() => syncRef.current?.());
    ro.observe(el);
    return () => ro.disconnect();
  }, [devtools.open, devtools.layout.side]);

  // An empty pane's natural target is the address bar (like a fresh browser tab).
  useEffect(() => {
    if (focused && !hasUrl && initialUrl !== null) inputRef.current?.focus();
  }, [focused, hasUrl, initialUrl]);

  /*
   * ⌘F, from either side of the glass. With the page holding the keyboard the keydown goes to the
   * view's own renderer, and main relays it (`onFindRequest`); with the keyboard anywhere in this pane's
   * chrome — the address field included, as in every browser — it is heard here. Only while this pane
   * is the focused one, and only from inside it: ⌘F typed into another pane's field is that pane's.
   */
  const findRef = useRef(find);
  findRef.current = find;
  const dockLabel = devtools.layout.side === "bottom" ? "Dock DevTools to the right" : "Dock DevTools to the bottom";
  const devtoolsCtl = useRef(devtools);
  devtoolsCtl.current = devtools;
  const hasPageRef = useRef(hasUrl);
  hasPageRef.current = hasUrl;
  useEffect(() => getBrowserBridges().host.onFindRequest((m) => {
    if (m.browserId === browserId && hasPageRef.current) findRef.current.show();
  }), [browserId]);
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !e.metaKey || e.shiftKey || e.ctrlKey) return;
      const find = e.key.toLowerCase() === "f" && !e.altKey;
      // ⌥⌘I, DevTools' own chord, read by the physical key: Option turns the I into "ˆ".
      const inspect = e.code === "KeyI" && e.altKey;
      if (!find && !inspect) return;
      const t = e.target;
      const inside = t === document.body || (t instanceof Node && !!paneRef.current?.contains(t));
      if (!inside || !hasPageRef.current) return;
      e.preventDefault();
      if (find) findRef.current.show();
      else devtoolsCtl.current.toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused]);

  const nav = (action: "back" | "forward" | "reload" | "stop") => { void getBrowserBridges().host.nav(browserId, action); };
  /* Right-click either arrow for the trail behind it — the gesture every browser has. The menu is
     the OS's, popped by main: this pane bans dropdowns because the native view composites over
     renderer DOM, and an OS menu is the one surface that is not renderer DOM. Anchored to the
     button's bottom-left so it hangs off the control it belongs to rather than at the pointer. */
  const historyMenu = (dir: "back" | "forward") => (e: ReactMouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    void getBrowserBridges().host.historyMenu(browserId, dir, { x: r.left, y: r.bottom });
  };
  const submit = async () => {
    const row = suggest.highlight >= 0 ? suggest.rows[suggest.highlight] : undefined;
    if (row) { await openSuggestion(row); return; }
    const input = draft ?? url;
    const loaded = await getBrowserBridges().host.navigate(browserId, input);
    if (loaded !== null) { setDraft(null); inputRef.current?.blur(); }
  };
  /** A page goes to its address; the search row searches the typed text even when it looks like one. */
  const openSuggestion = async (row: SuggestionRow) => {
    const { host } = getBrowserBridges();
    const loaded = row.kind === "page" ? await host.navigate(browserId, row.page.url) : await host.search(browserId, row.query);
    if (loaded !== null) { setDraft(null); inputRef.current?.blur(); }
  };
  /** A page picked from the blank tab's Recently visited: this tab goes there. It is not a new tab. */
  const visit = (address: string) => { void getBrowserBridges().host.navigate(browserId, address); };

  /**
   * Take a screenshot: the view's own capture, written to the space's `screenshots/` folder by main,
   * then attached to a session's prompter — the same session a pick would go to (`sessionForPick`),
   * for the same reason: by the time the menu answers, the focused leaf is this browser's, and "the
   * prompter" has to be decided by where sessions sit, not by what was clicked last.
   */
  const takeScreenshot = async () => {
    const { host, server } = getBrowserBridges();
    const dir = await server.screenshotDir(item.spaceId).catch(() => null);
    if (!dir) { toast.say("This space has no folder to save a screenshot in.", "image"); return; }
    const shot = await host.screenshot(browserId, dir);
    if (!shot.ok) { toast.say(shot.error, "image"); return; }
    const st = store?.getState();
    const target = st ? sessionForPick(st.items, st.layout, st.focusedLeafId) : null;
    if (!st || !target) {
      toast.say(`Saved ${shot.name} to screenshots/. Open a session pane in this group to attach it.`, "image");
      return;
    }
    st.attachPicked(target.refId, [{ path: shot.path, mime: "image/png", name: shot.name, size: shot.size }]);
    toast.say(`Added ${shot.name} to ${target.title}.`, "image");
  };

  /** One chosen row of the ⋯ menu. `menu` is what the menu was built from, so a row acts on the
   *  entry it named even if the pane's own lists moved while the menu was up. */
  const runMenuChoice = async (choice: BrowserMenuChoice, menu: BrowserMenuState) => {
    const { host } = getBrowserBridges();
    switch (choice.kind) {
      case "open-incognito": await store?.getState().openInIncognito(url); return;
      case "open-external": if (!(await host.openExternal(browserId))) toast.say("Only web pages can open in another browser.", "alert"); return;
      case "find": find.show(); return;
      case "print": await host.print(browserId); return;
      case "zoom": await host.zoom(browserId, choice.step); return;
      case "device": await host.setDevice(browserId, choice.preset); return;
      case "screenshot": await takeScreenshot(); return;
      case "annotate": if (designMode.on) designMode.end(); await annotate.toggle(); return;
      case "save-download": {
        const entry = menu.blocked.find((b) => b.id === choice.id);
        if (entry) await downloads.save(entry);
        return;
      }
      case "show-download": {
        const saved = menu.saved.find((d) => d.id === choice.id);
        // A reveal of a file that has gone does nothing in the Finder, so it says so here instead —
        // in the words the transcript's path menu uses for the same thing.
        if (saved && !(await host.reveal(saved.path))) toast.say(`Nothing is at ${saved.path}. It may have been moved or deleted.`, "alert");
        return;
      }
      case "history": await host.goToIndex(browserId, choice.index); return;
      case "clear-data": {
        const { cleared, profileId } = await host.clearData(browserId);
        if (!cleared || !profileId) return;
        // The partition is main's; the pages it showed are the server's. Both, or the field would go on
        // suggesting the history of a browser that has just been told to forget it — and both the
        // PANE's profile's, which main names: another profile's browser was not the one cleared.
        const forgot = await getBrowserBridges().server.clearHistory(profileId).then(() => true, () => false);
        if (forgot) announceHistoryCleared();
        toast.say("Cleared browsing data. This profile's browser panes are signed out of their sites.", "check");
        return;
      }
      case "share-signin": {
        // A COPY into the other profile's cookie jar; this pane stays signed in. The receipt says what
        // happened, including that there was nothing to copy — a share that silently did nothing would
        // leave someone opening the other profile and finding themselves signed out.
        const r = await host.shareSignIn(browserId, choice.profileId);
        if (!r.ok) toast.say(r.error, "alert");
        else if (r.copied === 0) toast.say(`This pane has no sign-in for ${r.host}, so nothing was shared with ${r.profileName}.`, "alert");
        else toast.say(`Shared ${r.host}'s sign-in with ${r.profileName}.`, "check");
        return;
      }
      case "settings": store?.getState().openSettingsPage("signins"); return;
    }
  };

  /* The ⋯ menu, with rows built from facts main reads off the view as it opens. Pressed again while
     it is up, it goes, as `Menu` leaves a press on its own anchor to the anchor. */
  const toggleMenu = async () => {
    if (menu) { setMenu(null); return; }
    if (menuOpening.current) return;
    menuOpening.current = true;
    // Escape while main reads the view takes the menu back before it is drawn.
    let cancelled = false;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") cancelled = true; };
    window.addEventListener("keydown", onKey, true);
    const pressed = pressedFacts.current;
    pressedFacts.current = null;
    try {
      // A press that never became a click leaves facts too old to show.
      const facts = await (pressed && Date.now() - pressed.at < 1000 ? pressed.facts : getBrowserBridges().host.menuState(browserId));
      if (!cancelled) setMenu(facts);
    } finally {
      window.removeEventListener("keydown", onKey, true);
      menuOpening.current = false;
    }
  };

  return (
    <div className="browser-pane" ref={paneRef}>
      <div className="browser-chrome" data-design={designMode.on || undefined}>
        <button className="icon-btn" aria-label="Back" title="Back — right-click for the pages behind this one"
          disabled={!state?.canGoBack} onClick={() => nav("back")} onContextMenu={historyMenu("back")}>
          <Icon name="chevronLeft" size={16} />
        </button>
        <button className="icon-btn" aria-label="Forward" title="Forward — right-click for the pages ahead of this one"
          disabled={!state?.canGoForward} onClick={() => nav("forward")} onContextMenu={historyMenu("forward")}>
          <Icon name="chevronRight" size={16} />
        </button>
        {state?.loading ? (
          <button className="icon-btn" aria-label="Stop" title="Stop" onClick={() => nav("stop")}>
            <Icon name="close" size={14} />
          </button>
        ) : (
          <button className="icon-btn" aria-label="Reload" title="Reload" disabled={!hasUrl} onClick={() => nav("reload")}>
            <Icon name="reload" size={16} />
          </button>
        )}
        {/* Said by its mark and one word, as the prompter's mode words are: no pill, no fill. */}
        {incognito && (
          <span className="browser-incognito" title={INCOGNITO_TIP}>
            <Icon name="incognito" size={16} />Incognito
          </span>
        )}
        <form className="browser-address" data-loading={state?.loading || undefined}
          onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <Icon name="globe2" size={16} className="browser-address-icon" />
          <input ref={inputRef} aria-label="Address" placeholder="Enter a URL"
            role="combobox" aria-autocomplete="list" aria-expanded={suggest.rows.length > 0}
            aria-controls={suggest.rows.length > 0 ? suggestId : undefined}
            aria-activedescendant={suggest.highlight >= 0 ? `${suggestId}-${suggest.highlight}` : undefined}
            value={draft ?? url} spellCheck={false} autoCorrect="off" autoCapitalize="off"
            onChange={(e) => setDraft(e.target.value)}
            onFocus={(e) => { setAddressFocused(true); e.target.select(); }}
            onBlur={() => { setAddressFocused(false); setDraft(null); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setDraft(null); e.currentTarget.blur(); }
              else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && suggest.rows.length > 0) {
                e.preventDefault();
                suggest.move(e.key === "ArrowDown" ? 1 : -1);
              }
            }} />
        </form>
        {/* W4's action ticker: the last settled agent action (its permission-card wording — page
            text only ever inside the attributed framing), a quiet time, and the driving dot while
            an act is in flight. Hover reveals the recent few via title. An inline strip, per the
            no-dropdowns rule: nothing here ever opens over the view. */}
        {(driving || lastAction) && (
          <div className="browser-ticker"
            title={[...actions].reverse().map((a) => `${tickTime(a.ts)}  ${a.text}${a.ok ? "" : " — failed"}`).join("\n")}>
            {driving && <span className="status-dot" data-status="driving" title="Agent is driving" aria-label="Agent is driving" />}
            {lastAction && (
              <>
                <span className="browser-ticker-text" data-failed={!lastAction.ok || undefined}>{lastAction.text}</span>
                <span className="browser-ticker-time">{tickTime(lastAction.ts)}</span>
              </>
            )}
          </div>
        )}
        {devtools.open && (
          <button className="icon-btn" type="button" onClick={devtools.flip} aria-label={dockLabel} title={dockLabel}>
            <Icon name={devtools.layout.side === "bottom" ? "splitRight" : "splitDown"} size={16} />
          </button>
        )}
        {/* Design mode: one icon. Picking an element for the prompter and asking about it live inside it. */}
        <button className="icon-btn browser-design-toggle" type="button" aria-label="Design mode" title="Design mode: select anything on the page to edit it or ask about it"
          aria-pressed={designMode.on} disabled={(!showsPage && !designMode.on) || annotate.armed}
          onClick={() => { void designMode.toggle(); }}><Icon name="designPick" size={16} /></button>
        <button className="icon-btn browser-devtools" type="button" aria-label="DevTools" aria-pressed={devtools.open}
          title="DevTools (⌥⌘I)" disabled={!showsPage && !devtools.open} onClick={devtools.toggle}>
          <Icon name="code" size={16} />
        </button>
        {/* Last in the row, where a browser keeps its menu; the button is lit while it is up. */}
        <button ref={moreRef} className="icon-btn browser-more" aria-label="More" data-on={menu !== null || undefined}
          aria-haspopup="menu" aria-expanded={menu !== null}
          title="More: find, print, zoom, screenshot, downloads, history"
          onPointerDown={() => {
            if (menu || menuOpening.current) return;
            const facts = getBrowserBridges().host.menuState(browserId);
            facts.catch(() => {});
            pressedFacts.current = { at: Date.now(), facts };
          }}
          onClick={() => { void toggleMenu(); }}>
          <Icon name="more" size={16} />
        </button>
        {menu && (
          <Menu anchorRef={moreRef} align="right" label="More" onClose={() => setMenu(null)}
            items={browserMenuItems({ ...menu, hasPage: hasUrl, current: state?.title?.trim() || url, device: state?.device ?? null },
              (choice) => { void runMenuChoice(choice, menu); })} />
        )}
      </div>
      {/* Under the field it belongs to and ABOVE the view, pushing the page down while it is up —
          never a dropdown over the page, which the view would paint over (W2.3). Rows keep the
          field's focus on press, so a click picks the row instead of blurring the list away. */}
      {suggest.rows.length > 0 && (
        <div className="browser-suggest" role="listbox" id={suggestId} aria-label="Suggestions"
          data-float={blank || undefined}
          style={suggestEdges
            ? blank ? { left: suggestEdges.left, width: `min(560px, calc(100% - ${suggestEdges.left}px - 8px))` } : { paddingLeft: suggestEdges.left, paddingRight: suggestEdges.right }
            : undefined}>
          {suggest.rows.map((row, i) => (
            <ListRow key={row.kind === "page" ? row.page.url : "search"} id={`${suggestId}-${i}`} role="option"
              aria-selected={i === suggest.highlight} active={i === suggest.highlight} className="browser-suggest-row" data-kind={row.kind}
              onMouseDown={(e) => e.preventDefault()} onMouseMove={() => suggest.setHighlight(i)}
              onClick={() => { void openSuggestion(row); }}>
              {row.kind === "page" ? (
                <>
                  <PageIcon src={row.page.favicon} fallback="clock" size={12} />
                  <span className="browser-suggest-title">{row.page.title.trim() || shortUrl(row.page.url)}</span>
                  <span className="browser-suggest-url">{shortUrl(row.page.url)}</span>
                </>
              ) : (
                <>
                  <Icon name="search" size={16} />
                  <span className="browser-suggest-search"><span className="browser-suggest-q">Search the web for</span> “{row.query}”</span>
                  {i === suggest.highlight && <span className="browser-suggest-end" aria-hidden="true">↵</span>}
                </>
              )}
            </ListRow>
          ))}
        </div>
      )}
      {find.open && (
        <div className="browser-notice browser-find" role="search">
          <Icon name="search" size={12} />
          <input ref={find.inputRef} className="browser-find-input" aria-label="Find in page" placeholder="Find in page"
            value={find.query} spellCheck={false} autoCorrect="off" autoCapitalize="off"
            onChange={(e) => find.search(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); find.step(e.shiftKey ? "previous" : "next"); }
              else if (e.key === "Escape") { e.preventDefault(); find.close(); }
            }} />
          {/* Polite, so a count that changes on every keystroke is read when typing pauses. */}
          <span className="browser-find-count" aria-live="polite">
            {find.query === "" || find.result === null ? "" : find.result.matches === 0 ? "No matches" : `${find.result.active} of ${find.result.matches}`}
          </span>
          <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)"
            disabled={find.query === ""} onClick={() => find.step("previous")}>
            <Icon name="chevronUp" size={12} />
          </button>
          <button type="button" className="icon-btn" aria-label="Next match" title="Next match (↩)"
            disabled={find.query === ""} onClick={() => find.step("next")}>
            <Icon name="chevronDown" size={12} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={find.close}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      {/* Below the chrome and ABOVE the view host, never over it: the native view composites over
          anything inside its rectangle, so a floating toast here would be invisible (W2's invariant).
          Its height comes out of the view's, which the ResizeObserver already syncs. */}
      {(downloads.top || downloads.note) && (
        <div className="browser-notice" role="status">
          <Icon name="attach" size={12} />
          {/* The note, when there is one, is the answer to what the user just pressed — so it wins the
              text. The entry's own buttons stay put underneath it: a save that failed is one the user
              can retry, and swallowing the Save button at that moment would strand them. */}
          <span className="browser-notice-text">
            {downloads.note ?? (
              <>
                Blocked a download: <strong>{downloads.top!.name}</strong>
              </>
            )}
          </span>
          {downloads.top && (
            <button type="button" className="btn-quiet" disabled={downloads.busy}
              onClick={() => { void downloads.save(downloads.top!); }}>
              {downloads.busy ? "Saving…" : "Save"}
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Dismiss"
            onClick={() => { if (downloads.top) downloads.dismiss(downloads.top.id); else downloads.clearNote(); }}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      {password.offer && (
        <div className="browser-notice" role="status" data-no-agent="save password">
          <Icon name="key" size={12} />
          <span className="browser-notice-text">{passwordOfferText(password.offer)}</span>
          <button type="button" className="btn-quiet" onClick={() => password.answer("save")}>
            {password.offer.kind === "update" ? "Update" : "Save"}
          </button>
          {password.offer.kind === "save" && (
            <button type="button" className="btn-quiet" onClick={() => password.answer("never")}>Never for this site</button>
          )}
          <button type="button" className="icon-btn" aria-label="Not now" title="Not now" onClick={() => password.answer("dismiss")}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      {passkey.notice && (
        <div className="browser-notice" role="status">
          <Icon name="key" size={12} />
          <span className="browser-notice-text">{passkeyNoticeText(passkey.notice)}</span>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={passkey.clear}>
            <Icon name="close" size={12} />
          </button>
        </div>
      )}
      {/* At a device size main narrows the view to the device's box, centred here; the ground beside it
          is the pane's, so the box reads as a device rather than as a page with white margins. */}
      <div className="browser-body">
      <div className="browser-stage" ref={stageRef} data-devtools={devtools.open ? devtools.layout.side : undefined} data-compare={compare.mode === "side" || undefined}
        style={devtools.open ? { "--devtools-size": `${devtools.layout[devtools.layout.side]}px` } as CSSProperties : undefined}>
      <div className="browser-view-host" ref={hostRef} data-device={state?.device ?? undefined} data-page={showsPage || undefined}>
        {/* A blank tab is a new tab: the tools beside the address field, in place of an empty page.
            Only while there is no page — the native view is hidden until one loads, so this and the
            two below are the only things that can be drawn in this rectangle at all. */}
        {blank && <NewTabPage itemId={item.id} incognito={incognito} recent={recent} onVisit={visit} />}
        {loadError && <BrowserErrorPage error={loadError} busy={state?.loading === true} onReload={() => nav("reload")} />}
        {awaitingPage && <BrowserConnecting />}
        {shownStill && <img className="browser-still" src={shownStill} alt="" />}
      </div>
      {/* Side by side: the frame in a column beside the page, the view narrowed to make the room. */}
      {compare.mode === "side" && designFrame?.thumbnail && (
        <div className="browser-compare-side" tabIndex={-1} aria-label={`${designFrame.name}, beside the page`}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); compare.setMode("off"); } }}>
          <img src={designFrame.thumbnail} alt={designFrame.name} draggable={false} />
        </div>
      )}
      {devtools.open && (
        <>
          <DevToolsSplit side={devtools.layout.side} size={devtools.layout[devtools.layout.side]} stage={stageRef} onResize={devtools.resize} />
          <div className="browser-devtools-host" ref={devtoolsRef} />
        </>
      )}
      </div>
      {designMode.on && (design && design.element.url === url
        ? <Inspector key={`${design.element.selector}:${designMode.reads}`} element={design.element} tab={designTab} onTab={setDesignTab} runs={designRuns.runs} sessionId={design.sessionId}
          pending={designMode.current} groups={designMode.groups} local={isLocalPage(url)} model={designModel}
          onEdit={designMode.edit} onDrop={designMode.drop} onDropComment={designMode.dropComment} onSend={sendDesignChanges} onApply={applyDesignChanges} onCopy={copyDesignChanges}
          versions={<Versions sessionId={design.sessionId} applying={designRun !== null} onRestore={() => nav("reload")} onError={sayError} />} design={designFiles}
          frame={designFrame?.name ?? null} onMatch={matchDesignFrame} onFrameSend={sendDesignFrame} />
        : <Inspector element={null} tab={designTab} onTab={setDesignTab} runs={designRuns.runs} groups={designMode.groups} local={isLocalPage(url)} model={designModel} onDrop={designMode.drop}
          onDropComment={designMode.dropComment} onSend={sendDesignChanges} onApply={applyDesignChanges} onCopy={copyDesignChanges} onPin={() => { designMode.end(); void annotate.toggle(); }} design={designFiles}
          frame={designFrame?.name ?? null} onMatch={matchDesignFrame} onFrameSend={sendDesignFrame} />)}
      </div>
    </div>
  );
}
