import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { SYSTEM_BROWSER_FRAME, connectorServerName, type Connector, type DesignCompareMode, type McpServer } from "@realm/contracts";
import { Icon, type IconName } from "@realm/ui";
import { useApp } from "../../../state/store";
import { McpSignInSheet } from "../../../components/sidebar/McpSignInSheet";
import { AddConnectionSheet } from "../../connections/AddConnectionSheet";
import { ConnectionMark } from "../../connections/ConnectionMark";
import { connectionStatus } from "../../connections/connection-state";
import { designSources, type DesignSession, type DesignSource } from "./design-sources";
import type { Difference } from "./differences";
import { ColumnScroll } from "./ChangeList";
import { Menu } from "../../../components/Menu";
import { chooseFrame, linkFrame, linkOnlyFrame, unlinkFrame, useDesignFrames, type LinkedFrame, type PageFrames } from "./design-frames";
import { rpc } from "../../../rpc/client";

/** The card's name: the vendor where the agent holds it, the market's tile name for one of Realm's servers. */
const cardName = (s: DesignSource): string => (s.via === "claudeAi" ? s.connector.name.replace(/ \(.*\)$/, "") : s.connector.name.replace(" (desktop app)", " desktop"));

/** The one line under a card's name, as the Connections page says it. */
function cardLine(s: DesignSource, refusal: string | undefined): string {
  if (refusal) return refusal;
  if (s.via === "claudeAi") return "Connected through Claude";
  if (s.state === "ready") return `Ready · ${connectionStatus(s.server!, s.connector).line}`;
  if (s.state === "offline") return s.connector.offline ?? connectionStatus(s.server!, s.connector).line;
  return s.connector.needs ?? (s.state === "signedOut" ? "Signed out" : "Not connected");
}

/** The tooltip on a card's button: the steps its one line leaves out, and, on a Claude session whose
 *  tools Realm has not seen list claude.ai's connector, that the agent may reach the app that way. */
function buttonTip(s: DesignSource): string | undefined {
  const lines = [s.state === "none" ? s.connector.setup : undefined,
    s.agentMay ? `A Claude session can also use claude.ai's ${cardName({ ...s, via: "claudeAi" })} connector, if it is on in your claude.ai account.` : undefined];
  return lines.filter(Boolean).join(" ") || undefined;
}

function SourceCard({ source, refusal, busy, onConnect, onRetry }: { source: DesignSource; refusal?: string; busy: boolean; onConnect(): void; onRetry(): void }) {
  const name = cardName(source);
  const tip = buttonTip(source);
  return <div className="dm-cxc" role="group" aria-label={name}>
    <ConnectionMark icon={source.connector.icon} size={28} />
    <div className="dm-cxc-b"><div className="dm-cxc-n">{name}</div><div className="dm-cxc-a">{cardLine(source, refusal)}</div></div>
    {source.state === "offline" && <button type="button" className="btn sm" title={tip} disabled={busy} aria-busy={busy || undefined} onClick={onRetry}>{busy ? "Trying…" : "Try again"}</button>}
    {(source.state === "signedOut" || source.state === "none") && <button type="button" className="btn sm" title={tip} disabled={busy} aria-busy={busy || undefined} onClick={onConnect}>{busy ? "Connecting…" : "Connect"}</button>}
  </div>;
}

/** One linked frame: its picture on its own tile, its name, and the Figma mark with the file and node.
 *  A press makes it the current one; its ⋯ holds Remove. */
function FrameRow({ frame, on, onChoose, onRemove }: { frame: LinkedFrame; on: boolean; onChoose(): void; onRemove(): void }) {
  const more = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState(false);
  const where = [frame.file, frame.nodeId && `node ${frame.nodeId}`].filter(Boolean).join(" · ") || "Figma";
  return <div className="dm-frame" data-on={on || undefined}>
    <button type="button" className="dm-frame-pick" aria-label={frame.name} aria-pressed={on} title={frame.link ?? undefined} onClick={onChoose}>
      <span className="dm-frame-thumb">{frame.thumbnail ? <img src={frame.thumbnail} alt="" draggable={false} /> : <ConnectionMark icon="figma" size={20} />}</span>
      <span className="dm-frame-b"><span className="dm-frame-n">{frame.name}</span><span className="dm-frame-a"><ConnectionMark icon="figma" size={14} /><span className="dm-frame-w">{where}</span></span></span>
    </button>
    <button ref={more} type="button" className="icon-btn" aria-label={`More for ${frame.name}`} title="More" onClick={() => setMenu(true)}><Icon name="more" size={16} /></button>
    {menu && <Menu anchorRef={more} align="right" label={`Actions for ${frame.name}`} onClose={() => setMenu(false)}
      items={[{ label: "Remove", onSelect: onRemove, title: "Remove this frame from the page. The Figma file is not touched." }]} />}
  </div>;
}

const COMPARE: { mode: DesignCompareMode; label: string; icon: IconName; tip?: string }[] = [
  { mode: "off", label: "Off", icon: "close" },
  { mode: "overlay", label: "Overlay", icon: "toolLayers", tip: "The frame laid over the page" },
  { mode: "swipe", label: "Swipe", icon: "panelLeft", tip: "The frame left of a line you drag across the page, or move with the arrow keys" },
  { mode: "side", label: "Side by side", icon: "splitRight", tip: "The frame in a column beside the page" },
];

/** What Compare is given: the mode in force, Overlay's opacity, and how to change either. */
export type ComparePart = { mode: DesignCompareMode; opacity: number; onMode(mode: DesignCompareMode): void; onOpacity(opacity: number): void };

/**
 * Compare: Realm's one segmented control, each segment as wide as its word with the same room round
 * every word. Where the column cannot hold the four words, in whatever face and size the text is
 * set, the segments are glyphs with the words as their tooltips, so no word is ever cut or wrapped.
 * Escape here goes back to Off, as it does on the page.
 */
function CompareControl({ part }: { part: ComparePart }) {
  const name = useId();
  const box = useRef<HTMLDivElement>(null);
  const words = useRef<HTMLSpanElement>(null);
  const [glyphs, setGlyphs] = useState(false);
  useLayoutEffect(() => {
    const b = box.current, w = words.current;
    if (!b || !w) return;
    const fit = () => setGlyphs(w.getBoundingClientRect().width > b.getBoundingClientRect().width);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(b);
    watch.observe(w);
    return () => watch.disconnect();
  }, []);
  const percent = Math.round(part.opacity * 100);
  return <div className="dm-compare" ref={box} onKeyDown={(e) => { if (e.key === "Escape" && part.mode !== "off") { e.stopPropagation(); part.onMode("off"); } }}>
    <fieldset className="seg dm-compare-seg" data-glyphs={glyphs || undefined}>
      <legend className="visually-hidden">Compare</legend>
      {COMPARE.map((c) => <label key={c.mode} className="seg-opt" data-selected={part.mode === c.mode || undefined} title={glyphs ? c.label : c.tip}>
        <input type="radio" name={name} value={c.mode} aria-label={c.label} checked={part.mode === c.mode} onChange={() => part.onMode(c.mode)} />
        {glyphs ? <Icon name={c.icon} size={16} /> : c.label}
      </label>)}
    </fieldset>
    {/* The four words at the chosen segment's weight, laid out at their own width: what the column has to hold. */}
    <span ref={words} className="seg dm-compare-seg dm-compare-words" aria-hidden>
      {COMPARE.map((c) => <span key={c.mode} className="seg-opt" data-selected>{c.label}</span>)}
    </span>
    {part.mode === "overlay" && <div className="slider-row dm-opacity">
      <span className="dm-opacity-k">Opacity</span>
      <input type="range" min={0} max={100} step={5} value={percent} aria-label="Frame opacity" style={{ "--fill": `${percent}%` } as CSSProperties}
        onChange={(e) => part.onOpacity(Number(e.target.value) / 100)} />
      <span className="slider-value">{percent}%</span>
    </div>}
  </div>;
}

/** What Differences is given: the selected element's name, what differs (null when the frame's values
 *  cannot be read), the edits already pending on it by field, and Use. */
export type DifferencesPart = { element: string; rows: Difference[] | null; picture: boolean; pending: Readonly<Record<string, { to: string } | undefined>>; onUse(row: Difference): void };

/**
 * Differences: each value the frame and the selected element disagree on, the page's struck through
 * beside the frame's. Use makes the frame's value one more edit in the Changes tab, which keeps it and
 * undoes it; a row already used wears the tick.
 */
function DifferencesList({ part }: { part: DifferencesPart }) {
  const rows = part.rows;
  return <div className="dm-sec">
    <div className="dm-sec-t">Differences{rows && rows.length > 0 && <span className="dm-sec-n">{rows.length}</span>}</div>
    {rows === null ? <div className="dm-diff-note">{part.picture ? "This frame came in as a picture, so its values can’t be compared." : "Realm couldn’t read this frame, so its values can’t be compared."}</div>
      : rows.length === 0 ? <div className="dm-diff-note">Nothing Realm can read differs from the frame.</div>
        : rows.map((row) => {
          const used = part.pending[row.key]?.to === row.frame;
          return <div key={row.key} className="dm-diff" role="group" aria-label={`${part.element} ${row.label}: ${row.page} on the page, ${row.frame} in the frame`}>
            <span className="dm-diff-v"><b>{part.element}</b><span className="was">{row.field} {row.page}</span><span className="dm-diff-to">{row.frame}</span></span>
            {used ? <span className="dm-diff-done" role="img" aria-label="Used" title="Used. Undo it in the Changes tab."><Icon name="check" size={14} /></span>
              : <button type="button" className="btn sm ghost dm-diff-use" title={`Use ${row.frame} on the page`} onClick={() => part.onUse(row)}>Use</button>}
          </div>;
        })}
  </div>;
}

/** What the Design tab's top half is given: the page's frames, and what a link or the selection does. */
export type FramesPart = {
  page: PageFrames;
  /** Which read is running, if any. */
  reading: "link" | "selection" | null;
  /** The last read's failure, as a sentence. */
  error: string | null;
  /** Realm reads frames itself (Figma desktop is ready); otherwise a link makes a row the agent reads. */
  readable: boolean;
  onLink(link: string): void;
  onSelection(): void;
  onChoose(id: string): void;
  onRemove(id: string): void;
  /** Compare, where the current frame has a picture to compare. */
  compare?: ComparePart;
  /** Differences, where an element is selected beside the current frame. */
  differences?: DifferencesPart;
};

/** The field a Figma link is pasted into, with Use selection where the Figma app can be asked. */
function LinkField({ part }: { part: FramesPart }) {
  const [link, setLink] = useState("");
  const send = (value: string) => { const v = value.trim(); if (v) { part.onLink(v); setLink(""); } };
  const busy = part.reading !== null;
  return <>
    <label className="dm-field dm-linkfield">
      <Icon name="link" size={14} />
      <input className="dm-v dm-input" aria-label="Figma link" placeholder="Paste a Figma link" value={link} disabled={busy} spellCheck={false}
        onChange={(e) => setLink(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") send(link); }}
        onPaste={(e) => { const pasted = e.clipboardData.getData("text"); if (pasted.trim()) { e.preventDefault(); send(pasted); } }} />
      {part.readable && <button type="button" className="btn sm ghost" disabled={busy} aria-busy={part.reading === "selection" || undefined}
        title="Bring in the frame selected in the Figma app" onClick={part.onSelection}>{part.reading === "selection" ? "Reading…" : "Use selection"}</button>}
    </label>
    {part.reading === "link" && <div className="dm-frame-status" role="status">Reading the frame from Figma…</div>}
    {part.error && <div className="dm-frame-status" role="alert"><Icon name="alert" size={14} />{part.error}</div>}
  </>;
}

/**
 * The Design tab. Its top is where frames come in: a link or the Figma app's selection, each landing
 * as a row, one of them current. With nothing to read frames through, it is the empty state. Under
 * it, always, Figma and Paper as the space's connections leave them, each with the one action its
 * state needs, and the way into the rest of the market.
 */
export function DesignFiles({ sources, refused = {}, busy = {}, frames, onConnect, onRetry, onMarket }: {
  sources: DesignSource[];
  /** A sign-in refusal's sentence, by connector id, until Connect is pressed again. */
  refused?: Readonly<Record<string, string | undefined>>;
  /** The connectors whose Connect or Try again is still running, by id. */
  busy?: Readonly<Record<string, boolean | undefined>>;
  /** The frames half; absent where Figma cannot be reached at all. */
  frames?: FramesPart;
  onConnect(source: DesignSource): void;
  onRetry(source: DesignSource): void;
  onMarket(): void;
}) {
  // Realm reads a frame through a server it calls itself; claude.ai's connector is the agent's alone.
  const ready = sources.some((s) => s.state === "ready" && s.server !== null);
  const linked = frames?.page.frames ?? [];
  return <ColumnScroll>
    {frames && <div className="dm-sec dm-frames">
      <LinkField part={frames} />
      {linked.length > 0 && <div className="dm-frame-list">
        {linked.map((f) => <FrameRow key={f.id} frame={f} on={frames.page.current === f.id} onChoose={() => frames.onChoose(f.id)} onRemove={() => frames.onRemove(f.id)} />)}
      </div>}
    </div>}
    {frames?.compare && <div className="dm-sec">
      <div className="dm-sec-t">Compare</div>
      <CompareControl part={frames.compare} />
    </div>}
    {frames?.differences && <DifferencesList part={frames.differences} />}
    {linked.length === 0 && <div className="dm-empty">
      <span className="dm-tile"><Icon name="penTool" size={20} /></span>
      <span className="dm-empty-title">Compare with a design</span>
      <span className="dm-empty-cap">{frames ? (frames.readable ? "Paste a Figma link, or use the app's selection." : "Paste a Figma link for the agent to read.")
        : ready ? "Connect Figma desktop to bring a frame in." : "Connect Figma or Paper to bring a frame in."}</span>
    </div>}
    <div className="dm-sec">
      <div className="dm-sec-t">Connections</div>
      {sources.map((s) => <SourceCard key={s.vendor} source={s} refusal={refused[s.connector.id]} busy={busy[s.connector.id] === true} onConnect={() => onConnect(s)} onRetry={() => onRetry(s)} />)}
      <button type="button" className="btn sm ghost dm-market" onClick={onMarket}>Open the connector market</button>
    </div>
  </ColumnScroll>;
}

/**
 * The Design tab wired to the space's servers. Connect and Try again go through the market's own
 * path (`connectApp`, `retryMcpServer`), and the market opens here as the Add a connection sheet.
 */
export function DesignConnections({ spaceId, session, framesKey, compare, differences }: { spaceId: string; session: DesignSession;
  /** Where this page's linked frames are kept (`framesKey`). */
  framesKey: string;
  /** Compare, where the current frame has a picture. */
  compare?: ComparePart;
  /** Differences, where an element is selected beside the current frame. */
  differences?: DifferencesPart }) {
  const servers = useApp((s) => s.connectors[spaceId]);
  const refreshConnectors = useApp((s) => s.refreshConnectors);
  const connectApp = useApp((s) => s.connectApp);
  const retryMcpServer = useApp((s) => s.retryMcpServer);
  const refreshMcpTools = useApp((s) => s.refreshMcpTools);
  const promoteMcpServer = useApp((s) => s.promoteMcpServer);
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const run = useApp((s) => s.run);
  const spaceName = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? "");
  const [market, setMarket] = useState(false);
  const [refused, setRefused] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<Record<string, boolean | undefined>>({});
  /** Runs one card's action with its button busy until the card has settled. */
  const working = (id: string, act: () => Promise<void>) => run(async () => {
    setBusy((b) => ({ ...b, [id]: true }));
    try { await act(); } finally { setBusy((b) => ({ ...b, [id]: undefined })); }
  });
  const [signIn, setSignIn] = useState<{ serverId: string; reason?: string } | null>(null);
  useEffect(() => { run(() => refreshConnectors(spaceId)); }, [spaceId, run, refreshConnectors]);
  const list: readonly McpServer[] = servers ?? [];

  const connect = (c: Connector, addTo?: "every" | "space", onStarted?: () => void) => working(c.id, async () => {
    const existed = list.some((s) => s.name === connectorServerName(c));
    setRefused((r) => ({ ...r, [c.id]: undefined }));
    const started = await connectApp(spaceId, c.id);
    if (started.kind === "refused") { setRefused((r) => ({ ...r, [c.id]: started.reason })); return; }
    onStarted?.();
    if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
    else if (started.kind === "choose") setSignIn({ serverId: started.serverId, reason: started.reason });
    if (addTo === "every" && !existed) await promoteMcpServer(spaceId, started.serverId);
    await check(started.serverId, started.kind === "added" || started.kind === "connected");
  });
  /** Re-reads the space's servers, asking the hub for a server's tools first where that is what
   *  connects it, so a card says Ready or offline rather than not checked yet. */
  const check = async (serverId: string, connects: boolean) => {
    if (connects) await refreshMcpTools(serverId);
    await refreshConnectors(spaceId);
  };
  const toPage = () => { setMarket(false); openDestinationPage("connections-page"); };

  const sources = designSources(list, session);
  const figma = sources.find((s) => s.vendor === "figma")!;
  const page = useDesignFrames(framesKey);
  const [reading, setReading] = useState<FramesPart["reading"]>(null);
  const [frameError, setFrameError] = useState<string | null>(null);
  /** Reads a frame through Figma desktop; with only the agent's connector, a link makes a row of its own. */
  const bringIn = (input: { link: string } | { selection: true }) => {
    setFrameError(null);
    if (figma.via === "claudeAi" && "link" in input) {
      const frame = linkOnlyFrame(input.link);
      if (frame) linkFrame(framesKey, frame);
      else setFrameError("That isn't a Figma link. Copy a frame's link in Figma with Copy link to selection.");
      return;
    }
    setReading("link" in input ? "link" : "selection");
    void rpc().call("browsers.designFrame", { spaceId, ...input })
      .then((frame) => { linkFrame(framesKey, frame); })
      .catch((error: unknown) => setFrameError(error instanceof Error ? error.message : String(error)))
      .finally(() => setReading(null));
  };
  const readable = figma.state === "ready" && figma.via !== "claudeAi";
  const frames: FramesPart | undefined = readable || figma.via === "claudeAi" || page.frames.length > 0 ? {
    page, reading, error: frameError, readable,
    onLink: (link) => bringIn({ link }), onSelection: () => bringIn({ selection: true }),
    onChoose: (id) => chooseFrame(framesKey, id), onRemove: (id) => unlinkFrame(framesKey, id), compare, differences,
  } : undefined;
  const signInServer = signIn ? list.find((s) => s.id === signIn.serverId) : undefined;

  return <>
    <DesignFiles sources={sources} refused={refused} busy={busy} frames={frames}
      onConnect={(s) => connect(s.connector)}
      onRetry={(s) => { const id = s.server?.id; if (id) working(s.connector.id, async () => { await retryMcpServer(id); await check(id, true); }); }}
      onMarket={() => setMarket(true)} />
    {market && <AddConnectionSheet spaceName={spaceName} servers={list} refused={refused}
      onClose={() => setMarket(false)} onOpen={toPage} onServer={toPage} onImport={toPage}
      onConnect={(c, addTo) => connect(c, addTo, () => setMarket(false))} />}
    {signIn && signInServer && <McpSignInSheet server={signInServer} reason={signIn.reason} onClose={() => setSignIn(null)} />}
  </>;
}
