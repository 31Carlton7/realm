import { AGENT_VIEW_THEME_MESSAGE, AGENT_VIEW_VARIABLES, AgentViewHeightSchema, type AgentViewTheme } from "@realm/contracts";
import { hostTheme } from "./host-context";

/**
 * Realm's half of the bridge with a view the agent wrote. It hears one thing, the page's height, and
 * whether the page's own load has fired.
 *
 * A message is the view's only when it came from this frame's own window (`event.source`). Its origin
 * is opaque, so it posts as "null", and so does every other sandboxed frame: the origin is never taken
 * as proof of anything. What it says is held to a schema, and anything else is dropped.
 */
export function agentViewReceiver(d: { target: () => Window | null; onHeight: (height: number, loaded: boolean) => void }) {
  return (e: { source: unknown; data: unknown }): boolean => {
    const frame = d.target();
    if (!frame || e.source !== frame) return false;
    const m = AgentViewHeightSchema.safeParse(e.data);
    if (m.success) d.onHeight(m.data.height, m.data.loaded === true);
    return true;
  };
}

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
