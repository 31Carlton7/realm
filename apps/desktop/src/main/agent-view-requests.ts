import { isAgentViewUrl } from "@realm/contracts";
import { ancestorUrls } from "./app-views";

type Frame = { url: string; parent: Frame | null };

/**
 * DESIGN rule 11: main's half of a view the agent wrote having no network. Every request made by such
 * a view, or by any frame inside it, is cancelled, and so is every navigation of the view's own frame:
 * main's will-frame-navigate leaves those to this guard (app-views.ts). The view's own document is
 * asked for by Realm's page while the frame is still blank, so it is not the view's request. MCP Apps
 * views, browser panes and Realm's own page are none of this rule's business.
 */
export function agentViewRequestAllowed(details: { url: string; resourceType: string; frame: Frame | null }): boolean {
  const frame = details.frame;
  if (!frame) return true;
  return !isAgentViewUrl(frame.url) && !ancestorUrls(frame).some(isAgentViewUrl);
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
