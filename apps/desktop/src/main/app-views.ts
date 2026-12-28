import { isAgentViewUrl, isAppViewUrl } from "@realm/contracts";

/**
 * Main's two rules for the frames MCP servers' views are drawn in (MCP Apps). The renderer sandboxes
 * each view and serves it on an origin of its own; these are what main adds that the page cannot.
 *
 * No Electron import, so the rules are testable; index.ts and capture-guard.ts apply them.
 */

/**
 * Whether a frame may go to `target`. A frame showing a view may load only its own origin — a view
 * reloading itself — and never take its frame somewhere else: a sandboxed frame keeps the right to
 * navigate ITSELF, and a view that did would put any page it liked inside Realm's window, under no CSP
 * of Realm's. The renderer's `frame-src` already refuses addresses outside loopback and the views'
 * hosts; this refuses the rest — another of Realm's own listeners, another view's address.
 *
 * Any frame that is not showing a view is none of this rule's business.
 */
export function viewNavigationAllowed(frameUrl: string, target: string, ancestors: readonly string[] = []): boolean {
  // A view the agent wrote goes nowhere either, but main does not cancel its frame's navigations:
  // with a data: navigation refused by the page's frame-src in the same tick, cancelling a cross-site
  // one here crashed Electron's main process (SIGTRAP). Realm's page refuses every scheme but http,
  // and the request guard cancels every http navigation of the frame (agent-view-requests.ts).
  if (isAgentViewUrl(frameUrl)) return true;
  // A frame the view made inside itself is refused every address but about:blank, when main is asked.
  // Main is not asked about every one: a srcdoc child and a javascript: child load (seen live in
  // agent-views-rtc-live.mjs), with the view's policy and process. That is no network rule, then;
  // the request guard and the CSP are (agent-view-requests.ts).
  if (ancestors.some(isAgentViewUrl)) return target === "about:blank";
  if (!isAppViewUrl(frameUrl)) return true;
  try { return new URL(target).origin === new URL(frameUrl).origin; } catch { return false; }
}

/** Whether a permission request comes from a view's frame — every one of which is refused. A view
 *  asks for nothing the sandbox gives it: no notification as Realm, no clipboard, no device. */
export function fromAppView(requestingUrl: string | undefined): boolean {
  if (!requestingUrl) return false;
  // An agent's view has an opaque origin, which may be reported as "null" rather than its address.
  return requestingUrl === "null" || isAppViewUrl(requestingUrl) || isAgentViewUrl(requestingUrl);
}

/** The addresses of a frame's parents, nearest first, for `viewNavigationAllowed`. */
export function ancestorUrls(frame: { parent: { url: string; parent: unknown } | null } | null | undefined): string[] {
  const out: string[] = [];
  let at = frame?.parent as { url: string; parent: unknown } | null | undefined;
  for (let i = 0; at && i < 32; i++) { out.push(at.url); at = at.parent as typeof at; }
  return out;
}
