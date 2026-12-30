import { Icon } from "@realm/ui";
import { AGENT_VIEW_ALLOW, AGENT_VIEW_SANDBOX, findLeafOfItem, LIBRARY_VIEW_UNTIED, usesSessionControls, type AgentViewEdge, type AgentViewLiveName, type AgentViewLiveValue, type AgentViewPlace, type AgentViewState } from "@realm/contracts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { rpc } from "../../rpc/client";
import { useAppStoreMaybe } from "../../state/store";
import { INLINE_COMPACT_MAX, INLINE_EXPANDED_MAX } from "./AppView";
import { agentViewReceiver, agentViewSaver, agentViewTheme, sendAgentViewTheme, sendAgentViewValue } from "./agent-bridge";
import { agentViewLiveFeed, liveValue } from "./agent-view-live";
import { agentViewAction } from "./agent-view-controls";
import { agentViewFonts, agentViewFontsKey } from "./agent-view-fonts";
import { onThemeChange } from "./host-context";

const INLINE_MIN = 48;
const INLINE_FIRST = 160;
/** How far outside the transcript's visible part a view is started, and kept. Past it the frame goes,
 *  so a session with many views runs only the ones near the screen. */
const NEAR = "600px 0px";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** The height each inline view's page last asked for in this window, by its place or its Library copy, so a view
 *  drawn again (its reply rebuilt, the session left and come back to) starts at it and not at `INLINE_FIRST`. */
const knownHeights = new Map<string, number>();

type State = { kind: "idle" } | { kind: "ready"; url: string } | { kind: "failed"; reason: string };

const noSubscribe = () => () => {};

/**
 * A view the agent wrote in its reply (```realm-view), framed in the transcript or as a tab.
 *
 * The frame is served by Realm's views listener on a host of its own under a fixed policy
 * (`contracts/agent-views.ts`), sandboxed to scripts alone. The head around it is Realm's: it names
 * the view as text and says the agent made it, so nothing drawn inside can pass for Realm's own card.
 * It is drawn in the tab as well, for that reason.
 *
 * With a `place` (a reply of a session), what the view saves through the bridge is kept by Realm and
 * served back into its next page, and it can be opened as a tab. Only one copy runs: while the tab is
 * on screen the reply says where it went. Its head's Save to Library keeps a copy in the Library.
 *
 * With `saved` (a copy opened from the Library) it has no session: what it saves goes to the copy's own
 * row, and fill, send and live values are not given to it.
 */
export function AgentView({ title, source, onFailed, place = null, saved = null, mode = "inline" }: {
  title: string; source: string; onFailed: (reason: string) => void; place?: AgentViewPlace | null; saved?: string | null; mode?: "inline" | "tab";
}) {
  const box = useRef<HTMLElement>(null);
  const [near, setNear] = useState(mode === "tab");
  const [state, setState] = useState<State>({ kind: "idle" });
  const [codeShown, setCodeShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [left, setLeft] = useState(false);
  const [kept, setKept] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // The height the page last asked for, and Show all, outlive the frame: a view scrolled away and back
  // takes the same room drawn or not, so the transcript does not change height under the reader.
  const known = mode !== "inline" ? null : place ? `${place.sessionId}:${place.viewId}` : saved;
  const [asked, setAsked] = useState<number | null>(() => (known ? knownHeights.get(known) ?? null : null));
  const onHeight = (h: number) => { if (known) knownHeights.set(known, h); setAsked(h); };
  const [expanded, setExpanded] = useState(false);
  const store = useAppStoreMaybe();
  // The kept row's id, which is its tab's refId: told by the server when the view is kept.
  const [ref, setRef] = useState<string | null>(null);
  // The tab this view has on screen, when it has one; the reply then shows a line, not a second copy.
  // Read on every store change by every view in the transcript, so it is worked out again only when the
  // items or the layout changed.
  const tabSeen = useRef<{ items: unknown; layout: unknown; ref: string | null; id: string | null } | null>(null);
  const tabItemId = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => {
    const s = store?.getState();
    if (mode !== "inline" || !ref || !s?.layout) return null;
    const seen = tabSeen.current;
    if (seen && seen.items === s.items && seen.layout === s.layout && seen.ref === ref) return seen.id;
    const item = s.items.find((i) => i.kind === "app-view" && i.refId === ref && !i.archived);
    const id = item && findLeafOfItem(s.layout, item.id) ? item.id : null;
    tabSeen.current = { items: s.items, layout: s.layout, ref, id };
    return id;
  });
  const live = tabItemId === null;
  // Why the view's last fill or send was refused, shown quietly under it until its next one.
  const [refused, setRefused] = useState<string | null>(null);
  const act = (url: string) => (message: unknown) => {
    if (!place || !store) return;
    const sessionId = place.sessionId;
    void agentViewAction(message, {
      url,
      spendGesture: (u) => window.realm?.agentViews?.spendGesture(u) ?? Promise.resolve(false),
      canTake: () => {
        const s = store.getState();
        return !!s.sessions[sessionId] && !s.items.some((i) => i.kind === "session" && i.refId === sessionId && i.archived);
      },
      cardWaiting: () => (store.getState().transcripts[sessionId]?.t.pendingPermissions.length ?? 0) > 0,
      sends: () => store.getState().agentViewsSend === true,
      draft: () => store.getState().drafts[sessionId] ?? "",
      fill: (text) => store.getState().fillFromView(sessionId, text),
      send: (text) => store.getState().sendFromView(sessionId, text, title),
    }).then((r) => { if (r) setRefused("refused" in r ? r.refused : null); });
  };

  // A view following "agents" in a session whose sub-agents this window has not read yet reads them
  // once, as the Agents tab would.
  const agentsRead = useRef(false);
  const readLive = (name: AgentViewLiveName) => {
    if (!place || !store) return undefined;
    const s = store.getState();
    if (name === "agents" && !s.subagents[place.sessionId] && !agentsRead.current) {
      agentsRead.current = true;
      void s.loadSubagents(place.sessionId).catch(() => {});
    }
    return liveValue(s, place.sessionId, name);
  };

  const saver = useMemo(() => {
    if (saved) return agentViewSaver(async (state: AgentViewState) => (await rpc().call("libraryViews.state", { id: saved, state })).ok, () => setKept(true));
    if (!place) return null;
    let made = mode === "tab";
    return agentViewSaver(async (state: AgentViewState) => {
      if (!made) { setRef((await rpc().call("agentViews.keep", { ...place, title, source })).ref); made = true; }
      return (await rpc().call("agentViews.save", { ...place, state })).ok;
    }, () => setKept(true));
  }, [place?.sessionId, place?.viewId, saved, mode, title, source]);

  // The Library's copy of this view, if it has one, read again whenever the Library changes (an Undo).
  const libraryRevision = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => store?.getState().libraryRevision ?? 0);
  const [inLibrary, setInLibrary] = useState<{ id: string; path: string; profileId: string } | null>(null);
  useEffect(() => {
    if (!place) return;
    let cancelled = false;
    rpc().call("libraryViews.find", place).then((r) => { if (!cancelled) setInLibrary(r); }, () => {});
    return () => { cancelled = true; };
  }, [place?.sessionId, place?.viewId, libraryRevision]);
  const saveToLibrary = async () => {
    if (!place || !store) return;
    // Taken back the Library's way: no question, and a toast whose Undo puts it back as it was.
    if (inLibrary) {
      const r = await store.getState().removeLibraryFiles(inLibrary.profileId, [inLibrary.path]);
      if (r?.removal) setInLibrary(null);
      return;
    }
    // The copy takes the state as it stands, so what is waiting is written first.
    await saver?.flush();
    const r = await rpc().call("libraryViews.save", { ...place, title, source });
    setInLibrary(r);
    store.setState({ libraryRevision: store.getState().libraryRevision + 1 });
    store.getState().toast({ tone: "info", text: `Saved ${title} to the Library.` });
  };

  // A frame that goes (scrolled away, replaced by its tab, unmounted) writes what is waiting, and so does
  // the window going (quit or reload), which unmounts nothing.
  useEffect(() => {
    if (!saver || !live) return;
    const going = () => { void saver.flush(true); };
    window.addEventListener("pagehide", going);
    return () => { window.removeEventListener("pagehide", going); void saver.flush(); };
  }, [saver, live]);

  useEffect(() => {
    if (mode === "tab") return;
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); return; }
    // A busy window can deliver several crossings in one call, oldest first; the last one is where the view is now.
    const io = new IntersectionObserver((entries) => setNear(!!entries.at(-1)?.isIntersecting), { rootMargin: NEAR });
    io.observe(el);
    return () => io.disconnect();
  }, [mode, live]);

  useEffect(() => {
    // A view that left has nothing to draw until Show it again.
    if (!near || !live || left) return;
    let cancelled = false;
    let mounted: string | null = null;
    // What is waiting to be written goes first, so the page is served with the last change in it.
    void (saver?.flush() ?? Promise.resolve()).then(() => rpc().call("apps.agentView", { html: source, theme: agentViewTheme(), ...(place ? { place } : saved ? { saved } : {}) })).then((r) => {
      if (cancelled) { void rpc().call("apps.release", { url: r.url }).catch(() => {}); return; }
      mounted = r.url;
      setKept(r.kept);
      if (r.ref) setRef(r.ref);
      setState({ kind: "ready", url: r.url });
    }, (e: unknown) => {
      if (cancelled) return;
      const reason = `Realm could not serve it: ${e instanceof Error ? e.message : String(e)}`;
      setState({ kind: "failed", reason });
      onFailed(reason);
    });
    return () => {
      cancelled = true;
      if (mounted) void rpc().call("apps.release", { url: mounted }).catch(() => {});
      setState({ kind: "idle" });
    };
  }, [near, live, left, source, onFailed, attempt]);

  const copy = () => {
    void navigator.clipboard.writeText(source).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); }, () => {});
  };
  const openTab = async () => {
    if (!place || !saver || !store) return;
    await saver.flush();
    const kept = await rpc().call("agentViews.keep", { ...place, title, source });
    setRef(kept.ref);
    await store.getState().openAgentView(place.sessionId, kept.ref, title);
  };
  const startOver = async () => {
    if (!place && !saved) return;
    // The old frame goes first, and what it left waiting is dropped, so no save of its lands after the clear.
    setState({ kind: "idle" });
    // Drawn again either way; a clear the server refused leaves the state, and Start over with it.
    const cleared = await Promise.resolve(saver?.drop())
      .then(() => (saved ? rpc().call("libraryViews.clear", { id: saved }) : rpc().call("agentViews.clear", place!))).then(() => true, () => false);
    if (cleared) setKept(false);
    setLeft(false);
    setAttempt((n) => n + 1);
  };

  if (state.kind === "failed") return null;
  const overflows = mode === "inline" && asked !== null && asked > INLINE_COMPACT_MAX;
  const height = mode === "inline" ? clamp(asked ?? INLINE_FIRST, INLINE_MIN, expanded ? INLINE_EXPANDED_MAX : INLINE_COMPACT_MAX) : undefined;
  if (!live) {
    return (
      <section ref={box} className="app-view agent-view" data-mode="inline" data-elsewhere="" aria-label={`View the agent made: ${title}`}>
        <div className="app-view-head">
          <Icon name="app-view" size={14} className="app-view-mark" />
          <span className="app-view-name" title={title}>{title}</span>
          <span className="app-view-where">Showing in a tab</span>
          <span className="app-view-actions">
            <button type="button" className="icon-btn" aria-label="Go to the tab" title="Go to the tab" onClick={() => tabItemId && void store?.getState().openItem(tabItemId)}>
              <Icon name="panelRight" size={14} />
            </button>
          </span>
        </div>
      </section>
    );
  }
  return (
    <section ref={box} className="app-view agent-view" data-mode={mode} data-state={state.kind} data-near={near || undefined} data-code={codeShown || undefined} aria-label={`View the agent made: ${title}`}>
      <div className="app-view-head">
        <Icon name="app-view" size={14} className="app-view-mark" />
        <span className="app-view-name" title={title}>{title}</span>
        <span className="app-view-where">Made by the agent</span>
        <span className="app-view-actions">
          {kept && (
            <button type="button" className="btn-quiet agent-view-again" onClick={() => void startOver()}>Start over</button>
          )}
          {mode === "inline" && (
            <button type="button" className="icon-btn" aria-pressed={codeShown} aria-label={codeShown ? "Hide its code" : "Show its code"}
              title={codeShown ? "Hide its code" : "Show its code"} onClick={() => setCodeShown(!codeShown)}>
              <Icon name="code" size={14} />
            </button>
          )}
          <button type="button" className="icon-btn" aria-label="Copy its code" title={copied ? "Copied" : "Copy its code"} onClick={copy}>
            <Icon name={copied ? "check" : "copy"} size={14} />
          </button>
          {place && store && (
            <button type="button" className="icon-btn agent-view-save" aria-label="Save to Library" aria-pressed={inLibrary !== null}
              title={inLibrary ? "In the Library. Press to take it out" : "Save to Library"} onClick={() => void saveToLibrary()}>
              <Icon name="libraryBook" size={14} />
            </button>
          )}
          {mode === "inline" && place && store && (
            <button type="button" className="icon-btn" aria-label="Open in a tab" title="Open in a tab beside the session" onClick={() => void openTab()}>
              <Icon name="panelRight" size={14} />
            </button>
          )}
        </span>
      </div>
      {left
        ? (
          <div className="agent-view-left">
            <span>This view tried to open another page, so Realm stopped it.</span>
            <button type="button" className="btn-quiet" onClick={() => setLeft(false)}>Show it again</button>
          </div>
        )
        : state.kind !== "ready"
          ? <div className="app-view-loading" style={height !== undefined ? { height } : undefined}>Drawing {title}…</div>
          : <AgentViewFrame key={state.url} url={state.url} title={title} height={height} room={asked} onHeight={onHeight} onLeft={() => setLeft(true)}
              onState={saver ? (m) => saver.push(m) : undefined} onAction={place && store ? act(state.url) : undefined}
              read={place && store ? readLive : undefined} />}
      {refused && !left && <div className="agent-view-refused" role="status">{refused}</div>}
      {saved && usesSessionControls(source) && <div className="agent-view-refused agent-view-untied">{LIBRARY_VIEW_UNTIED}</div>}
      {overflows && !left && (
        <button type="button" className="btn-quiet agent-view-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </section>
  );
}

/** How long after the frame's load Realm waits to hear the page's own load. */
const LOADED_WAIT_MS = 1000;
/** A view drawn again takes a shorter height once its loaded page has asked for no other for this long, */
const SETTLED_MS = 500;
/** and at the latest this long after its load, for a page that never goes quiet. */
const SETTLED_CAP_MS = 3000;

/**
 * The frame loads one document, the view's own. A second load means it went somewhere else: main's
 * request guard refused that, so what the frame holds now is an error page, and it is taken away.
 * A view that leaves before its own load has fired never gets a second load: the frame's first is
 * the error page's. Realm's script in the page marks the page's own load, so a first load with no
 * mark behind it is a leave too. The mark can be forged by the view; it only decides what Realm
 * shows in the card, so that is no hole.
 *
 * A view drawn again is a fresh page. One that builds itself by script first asks for a small height and
 * then grows, so following it would shrink the transcript under the reader and grow it back. Given the
 * `room` the view had, the frame keeps it while the page builds: taller is taken at once, shorter only
 * once the page has loaded and gone quiet, so a page that really is shorter now still ends at its height.
 */
function AgentViewFrame({ url, title, height, room, onHeight, onLeft, onState, onAction, read }: {
  url: string; title: string; height: number | undefined; room: number | null; onHeight: (height: number) => void; onLeft: () => void; onState?: (message: unknown) => void;
  onAction?: (message: unknown) => void; read?: (name: AgentViewLiveName) => AgentViewLiveValue | undefined;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const loaded = useRef(false);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stateTo = useRef(onState);
  stateTo.current = onState;
  const actionTo = useRef(onAction);
  actionTo.current = onAction;
  const heightTo = useRef(onHeight);
  heightTo.current = onHeight;
  const readFrom = useRef(read);
  readFrom.current = read;
  // Unset until the page says it scrolls: a view that fits wears no mask.
  const [more, setMore] = useState<AgentViewEdge>();
  const held = useRef(room);
  const settled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const capped = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The faces this page was handed, by what decided them: sent once it first speaks (its first height,
  // before its load) or loads, and again only when the person picks another family.
  const fontsSent = useRef<string | null>(null);
  const tellFonts = () => {
    const key = agentViewFontsKey();
    if (fontsSent.current === key) return;
    fontsSent.current = key;
    void agentViewFonts().then((fonts) => { if (fontsSent.current === key) sendAgentViewTheme(frame.current?.contentWindow ?? null, agentViewTheme(), fonts); });
  };

  useLayoutEffect(() => {
    let latest: number | null = null;
    const settle = () => {
      held.current = null;
      clearTimeout(settled.current);
      clearTimeout(capped.current);
      if (latest !== null) heightTo.current(latest);
    };
    // Goes with the frame: a view scrolled away is told nothing, and asks again when it is drawn again.
    const live = agentViewLiveFeed({
      read: (name) => readFrom.current?.(name),
      post: (name, value) => sendAgentViewValue(frame.current?.contentWindow ?? null, name, value),
    });
    const receive = agentViewReceiver({
      target: () => frame.current?.contentWindow ?? null,
      onHeight: (h, mark) => {
        tellFonts();
        latest = h;
        if (mark && !loaded.current && held.current !== null) capped.current = setTimeout(settle, SETTLED_CAP_MS);
        if (mark) loaded.current = true;
        if (held.current === null) { heightTo.current(h); return; }
        clearTimeout(settled.current);
        if (h >= held.current) { held.current = h; heightTo.current(h); return; }
        if (loaded.current) settled.current = setTimeout(settle, SETTLED_MS);
      },
      onState: (s) => stateTo.current?.(s),
      onAction: (m) => actionTo.current?.(m),
      onLive: (m) => live.ask(m),
      onEdge: setMore,
    });
    window.addEventListener("message", receive);
    const stop = onThemeChange(() => {
      sendAgentViewTheme(frame.current?.contentWindow ?? null, agentViewTheme());
      if (fontsSent.current !== null) tellFonts();
    });
    return () => {
      window.removeEventListener("message", receive);
      live.close();
      stop();
      clearTimeout(wait.current);
      clearTimeout(settled.current);
      clearTimeout(capped.current);
    };
  }, []);

  // The page was served in the theme of the moment it was asked for. A change before it loaded
  // reached no one, so it is told the theme as it stands now once it is listening.
  return (
    // No agent's act may press anything in a view: a click it put there would be trusted, and count as the
    // person's (main/app-drive.ts refuses refs inside this attribute, and main drops gestures during an act).
    <iframe ref={frame} className="app-view-frame" data-dissolve={more} data-no-agent="view the agent made" src={url} sandbox={AGENT_VIEW_SANDBOX} allow={AGENT_VIEW_ALLOW} referrerPolicy="no-referrer"
      title={`View the agent made: ${title}`} style={height !== undefined ? { height } : undefined}
      onLoad={() => {
        if (++loads.current > 1) { onLeft(); return; }
        sendAgentViewTheme(frame.current?.contentWindow ?? null, agentViewTheme());
        tellFonts();
        wait.current = setTimeout(() => { if (!loaded.current) onLeft(); }, LOADED_WAIT_MS);
      }} />
  );
}
