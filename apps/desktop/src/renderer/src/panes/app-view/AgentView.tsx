import { Icon } from "@realm/ui";
import { AGENT_VIEW_SANDBOX } from "@realm/contracts";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { rpc } from "../../rpc/client";
import { INLINE_COMPACT_MAX, INLINE_EXPANDED_MAX } from "./AppView";
import { agentViewReceiver, agentViewTheme, sendAgentViewTheme } from "./agent-bridge";
import { onThemeChange } from "./host-context";

const INLINE_MIN = 48;
const INLINE_FIRST = 160;
/** How far outside the transcript's visible part a view is started, and kept. Past it the frame goes,
 *  so a session with many views runs only the ones near the screen. */
const NEAR = "600px 0px";

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

type State = { kind: "idle" } | { kind: "ready"; url: string } | { kind: "failed"; reason: string };

/**
 * A view the agent wrote in its reply (```realm-view), framed in the transcript.
 *
 * The frame is served by Realm's views listener on a host of its own under a fixed policy
 * (`contracts/agent-views.ts`), sandboxed to scripts alone. The head around it is Realm's: it names
 * the view as text and says the agent made it, so nothing drawn inside can pass for Realm's own card.
 */
export function AgentView({ title, source, onFailed }: { title: string; source: string; onFailed: (reason: string) => void }) {
  const box = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [codeShown, setCodeShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const [left, setLeft] = useState(false);
  const lastHeight = useRef<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const io = new IntersectionObserver(([entry]) => setNear(!!entry?.isIntersecting), { rootMargin: NEAR });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!near) return;
    let cancelled = false;
    let mounted: string | null = null;
    rpc().call("apps.agentView", { html: source, theme: agentViewTheme() }).then((r) => {
      if (cancelled) { void rpc().call("apps.release", { url: r.url }).catch(() => {}); return; }
      mounted = r.url;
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
  }, [near, source, onFailed]);

  const copy = () => {
    void navigator.clipboard.writeText(source).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1400); }, () => {});
  };

  if (state.kind === "failed") return null;
  return (
    <section ref={box} className="app-view agent-view" data-mode="inline" data-state={state.kind} data-code={codeShown || undefined} aria-label={`View the agent made: ${title}`}>
      <div className="app-view-head">
        <Icon name="app-view" size={14} className="app-view-mark" />
        <span className="app-view-name" title={title}>{title}</span>
        <span className="app-view-where">Made by the agent</span>
        <span className="app-view-actions">
          <button type="button" className="icon-btn" aria-pressed={codeShown} aria-label={codeShown ? "Hide its code" : "Show its code"}
            title={codeShown ? "Hide its code" : "Show its code"} onClick={() => setCodeShown(!codeShown)}>
            <Icon name="code" size={14} />
          </button>
          <button type="button" className="icon-btn" aria-label="Copy its code" title={copied ? "Copied" : "Copy its code"} onClick={copy}>
            <Icon name={copied ? "check" : "copy"} size={14} />
          </button>
        </span>
      </div>
      {state.kind !== "ready"
        ? <div className="app-view-loading" style={{ height: lastHeight.current ?? INLINE_FIRST }}>Drawing {title}…</div>
        : left
          ? (
            <div className="agent-view-left">
              <span>This view tried to open another page, so Realm stopped it.</span>
              <button type="button" className="btn-quiet" onClick={() => setLeft(false)}>Show it again</button>
            </div>
          )
          : <AgentViewFrame key={state.url} url={state.url} title={title} remembered={lastHeight} onLeft={() => setLeft(true)} />}
    </section>
  );
}

/** How long after the frame's load Realm waits to hear the page's own load. */
const LOADED_WAIT_MS = 1000;

/**
 * The frame loads one document, the view's own. A second load means it went somewhere else: main's
 * request guard refused that, so what the frame holds now is an error page, and it is taken away.
 * A view that leaves before its own load has fired never gets a second load: the frame's first is
 * the error page's. Realm's script in the page marks the page's own load, so a first load with no
 * mark behind it is a leave too. The mark can be forged by the view; it only decides what Realm
 * shows in the card, so that is no hole.
 */
function AgentViewFrame({ url, title, remembered, onLeft }: { url: string; title: string; remembered: { current: number | null }; onLeft: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const loads = useRef(0);
  const loaded = useRef(false);
  const wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [asked, setAsked] = useState<number | null>(remembered.current);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const receive = agentViewReceiver({
      target: () => frame.current?.contentWindow ?? null,
      onHeight: (h, mark) => { if (mark) loaded.current = true; remembered.current = h; setAsked(h); },
    });
    window.addEventListener("message", receive);
    const stop = onThemeChange(() => sendAgentViewTheme(frame.current?.contentWindow ?? null, agentViewTheme()));
    return () => { window.removeEventListener("message", receive); stop(); clearTimeout(wait.current); };
  }, [remembered]);

  const overflows = asked !== null && asked > INLINE_COMPACT_MAX;
  const height = clamp(asked ?? INLINE_FIRST, INLINE_MIN, expanded ? INLINE_EXPANDED_MAX : INLINE_COMPACT_MAX);
  return (
    <>
      {/* The page was served in the theme of the moment it was asked for. A change before it loaded
          reached no one, so it is told the theme as it stands now once it is listening. */}
      <iframe ref={frame} className="app-view-frame" src={url} sandbox={AGENT_VIEW_SANDBOX} allow="" referrerPolicy="no-referrer"
        title={`View the agent made: ${title}`} style={{ height }}
        onLoad={() => {
          if (++loads.current > 1) { onLeft(); return; }
          sendAgentViewTheme(frame.current?.contentWindow ?? null, agentViewTheme());
          wait.current = setTimeout(() => { if (!loaded.current) onLeft(); }, LOADED_WAIT_MS);
        }} />
      {overflows && (
        <button type="button" className="btn-quiet agent-view-more" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show all"}
        </button>
      )}
    </>
  );
}
