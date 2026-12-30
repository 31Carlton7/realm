import { AGENT_VIEW_FILL_MESSAGE, AGENT_VIEW_LIVE_MESSAGE, AGENT_VIEW_SEND_MESSAGE, AGENT_VIEW_STATE_MESSAGE, AGENT_VIEW_THEME_MESSAGE, AGENT_VIEW_VALUE_MESSAGE, AGENT_VIEW_VARIABLES, AgentViewEdgeSchema, AgentViewHeightSchema, AgentViewStateMessageSchema, type AgentViewEdge, type AgentViewFont, type AgentViewLiveName, type AgentViewLiveValue, type AgentViewState, type AgentViewTheme } from "@realm/contracts";
import { hostTheme } from "./host-context";

/**
 * Realm's half of the bridge with a view the agent wrote. It hears the page's height and whether the
 * page's own load has fired, its state, and a fill or send.
 *
 * A message is the view's only when it came from this frame's own window (`event.source`). Its origin
 * is opaque, so it posts as "null", and so does every other sandboxed frame: the origin is never taken
 * as proof of anything. What it says is held to a schema, and anything else is dropped.
 */
export function agentViewReceiver(d: { target: () => Window | null; onHeight: (height: number, loaded: boolean) => void; onState?: (message: unknown) => void; onAction?: (message: unknown) => void; onLive?: (message: unknown) => void; onEdge?: (more: AgentViewEdge) => void }) {
  return (e: { source: unknown; data: unknown }): boolean => {
    const frame = d.target();
    if (!frame || e.source !== frame) return false;
    const type = (e.data as { type?: unknown } | null)?.type;
    // A fill or send is held to its schema, and to a real click in the frame, by `agentViewAction`.
    if (d.onAction && (type === AGENT_VIEW_FILL_MESSAGE || type === AGENT_VIEW_SEND_MESSAGE)) { d.onAction(e.data); return true; }
    // A state message is handed on unread: a view can post one as often and as large as it likes, so it
    // is held to the schema only when it is about to be written (`agentViewSaver`), the newest alone.
    if (d.onState && type === AGENT_VIEW_STATE_MESSAGE) { d.onState(e.data); return true; }
    // An ask for a live value is held to its schema by the feed (`agentViewLiveFeed`).
    if (d.onLive && type === AGENT_VIEW_LIVE_MESSAGE) { d.onLive(e.data); return true; }
    const m = AgentViewHeightSchema.safeParse(e.data);
    if (m.success) d.onHeight(m.data.height, m.data.loaded === true);
    const edge = d.onEdge && AgentViewEdgeSchema.safeParse(e.data);
    if (edge?.success) d.onEdge!(edge.data.more);
    return true;
  };
}

/** How often a view's state is written, at most. The last one is always written. */
export const AGENT_VIEW_SAVE_MS = 500;

/**
 * Writes one view's state through `send`, at most once per `ms`, the last one always. It holds the newest
 * state message the view posted and nothing else, and holds it to the schema only when writing it: one
 * over the limit or with anything more in it is dropped there, and the last good state stays. `send`
 * says whether the server took it; `onSaved` hears each one it took. `flush` writes a waiting one now:
 * before the view's tab is asked for, and when its frame goes. `flush(true)`, for the window going, sends
 * it at once instead of behind a write under way, which the page may not outlive; both go out on the one
 * socket in order, so the server still takes the older first. `drop` forgets a waiting one, and gives
 * the write already under way, so nothing lands after a clear.
 */
export function agentViewSaver(send: (state: AgentViewState) => Promise<boolean>, onSaved: () => void = () => {}, ms = AGENT_VIEW_SAVE_MS) {
  let waiting: unknown = undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: Promise<unknown> = Promise.resolve();
  const write = (now = false) => {
    if (waiting === undefined) return last;
    const m = AgentViewStateMessageSchema.safeParse(waiting);
    waiting = undefined;
    if (!m.success) return last;
    const saved = (ok: boolean) => { if (ok) onSaved(); };
    if (now) {
      const sent = send(m.data.state).then(saved, () => {});
      last = Promise.all([last, sent]);
      return last;
    }
    // One write at a time, in order, so an older state never lands after a newer one.
    last = last.then(() => send(m.data.state)).then(saved, () => {});
    return last;
  };
  const tick = () => { timer = null; if (waiting !== undefined) { void write(); timer = setTimeout(tick, ms); } };
  const stop = () => { if (timer !== null) { clearTimeout(timer); timer = null; } };
  return {
    push(message: unknown) {
      waiting = message;
      if (timer === null) { void write(); timer = setTimeout(tick, ms); }
    },
    flush(now = false): Promise<unknown> {
      stop();
      return write(now);
    },
    drop(): Promise<unknown> {
      stop();
      waiting = undefined;
      return last;
    },
  };
}
export type AgentViewSaver = ReturnType<typeof agentViewSaver>;

/** The theme a view is served in, and told again on a change: Realm's tokens under the view's names. */
export function agentViewTheme(doc: Document = document): AgentViewTheme {
  const style = doc.defaultView?.getComputedStyle(doc.documentElement);
  const variables: Record<string, string> = {};
  for (const [name, token] of Object.entries(AGENT_VIEW_VARIABLES)) {
    const value = style?.getPropertyValue(token).trim();
    if (value) variables[name] = value;
  }
  return { mode: hostTheme(doc), variables };
}

/** Sent to the frame by name of no origin, because it has none; it carries theme values and, when the
 *  faces it is set in are new to it, their bytes (`agent-view-fonts.ts`). */
export function sendAgentViewTheme(target: Window | null, theme: AgentViewTheme, fonts?: AgentViewFont[]): void {
  target?.postMessage(fonts ? { type: AGENT_VIEW_THEME_MESSAGE, ...theme, fonts } : { type: AGENT_VIEW_THEME_MESSAGE, ...theme }, "*");
}

/** A live value, to this frame's own window only: it has no origin to name, and the value is the
 *  view's own session's, which the view asked for. */
export function sendAgentViewValue(target: Window | null, name: AgentViewLiveName, value: AgentViewLiveValue): void {
  target?.postMessage({ type: AGENT_VIEW_VALUE_MESSAGE, name, value }, "*");
}
