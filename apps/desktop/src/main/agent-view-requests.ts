import { isAgentViewUrl } from "@realm/contracts";
import { ancestorUrls } from "./app-views";

type Frame = { url: string; parent: Frame | null };

/**
 * DESIGN rule 11: main's half of a view the agent wrote having no network. Every request made by such
 * a view, or by any frame inside it, is cancelled, apart from the view's own document, which Realm's
 * page asks for. MCP Apps views, browser panes and Realm's own page are none of this rule's business.
 *
 * The view's own document is a sub frame load of an agent view address into a frame whose parents
 * hold no agent view: Realm's page framing it. The same address asked for from inside a view is not.
 */
export function agentViewRequestAllowed(details: { url: string; resourceType: string; frame: Frame | null }): boolean {
  const frame = details.frame;
  if (!frame) return true;
  const parents = ancestorUrls(frame);
  const inView = isAgentViewUrl(frame.url) || parents.some(isAgentViewUrl);
  if (!inView) return true;
  return details.resourceType === "subFrame" && isAgentViewUrl(details.url) && !parents.some(isAgentViewUrl);
}

/** The frame a request came from, or null when Electron has none or it is already gone. */
function frameOf(details: { frame?: Frame | null }): Frame | null {
  try { return details.frame ?? null; } catch { return null; }
}

type Ses = {
  webRequest: {
    onBeforeRequest(listener: (details: { url: string; resourceType: string; frame?: Frame | null }, answer: (r: { cancel: boolean }) => void) => void): void;
  };
};

/**
 * Electron keeps one onBeforeRequest listener per session, and the last one set replaces the rest.
 * This is the default session's one: a rule for another kind of request joins this listener rather
 * than setting its own.
 */
export function guardAgentViewRequests(ses: Ses): void {
  ses.webRequest.onBeforeRequest((details, answer) => {
    answer({ cancel: !agentViewRequestAllowed({ url: details.url, resourceType: details.resourceType, frame: frameOf(details) }) });
  });
}
