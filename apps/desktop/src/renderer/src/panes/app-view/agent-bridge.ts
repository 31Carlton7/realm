import { AGENT_VIEW_THEME_MESSAGE, AGENT_VIEW_VARIABLES, AgentViewHeightSchema, AgentViewStateMessageSchema, type AgentViewState, type AgentViewTheme } from "@realm/contracts";
import { hostTheme } from "./host-context";

/**
 * Realm's half of the bridge with a view the agent wrote. It hears one thing, the page's height, and
 * whether the page's own load has fired.
 *
 * A message is the view's only when it came from this frame's own window (`event.source`). Its origin
 * is opaque, so it posts as "null", and so does every other sandboxed frame: the origin is never taken
 * as proof of anything. What it says is held to a schema, and anything else is dropped.
 */
export function agentViewReceiver(d: { target: () => Window | null; onHeight: (height: number, loaded: boolean) => void; onState?: (state: AgentViewState) => void }) {
  return (e: { source: unknown; data: unknown }): boolean => {
    const frame = d.target();
    if (!frame || e.source !== frame) return false;
    const m = AgentViewHeightSchema.safeParse(e.data);
    if (m.success) { d.onHeight(m.data.height, m.data.loaded === true); return true; }
    const s = d.onState ? AgentViewStateMessageSchema.safeParse(e.data) : null;
    if (s?.success) d.onState!(s.data.state);
    return true;
  };
}

/** How often a view's state is written, at most. The last one is always written. */
export const AGENT_VIEW_SAVE_MS = 500;

/**
 * Writes one view's state through `send`, at most once per `ms`, the last one always. `flush` writes a
 * waiting one now: before the view's tab is asked for, and when its frame goes.
 */
export function agentViewSaver(send: (state: AgentViewState) => Promise<unknown>, ms = AGENT_VIEW_SAVE_MS) {
  let waiting: AgentViewState | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: Promise<unknown> = Promise.resolve();
  const write = () => {
    if (waiting === null) return last;
    const s = waiting;
    waiting = null;
    last = send(s).catch(() => {});
    return last;
  };
  const tick = () => { timer = null; if (waiting !== null) { void write(); timer = setTimeout(tick, ms); } };
  return {
    push(state: AgentViewState) {
      waiting = state;
      if (timer === null) { void write(); timer = setTimeout(tick, ms); }
    },
    flush(): Promise<unknown> {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      return write();
    },
  };
}
export type AgentViewSaver = ReturnType<typeof agentViewSaver>;

/** The saver of each view drawn now, by its tab ref, so opening the tab can write what is waiting. */
export const liveAgentViewSavers = new Map<string, AgentViewSaver>();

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

/** Sent to the frame by name of no origin, because it has none; it carries theme values only. */
export function sendAgentViewTheme(target: Window | null, theme: AgentViewTheme): void {
  target?.postMessage({ type: AGENT_VIEW_THEME_MESSAGE, ...theme }, "*");
}
