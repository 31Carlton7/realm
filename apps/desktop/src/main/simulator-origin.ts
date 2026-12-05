/**
 * serve-sim 0.1.49 refuses a WebSocket upgrade whose Origin is not its own `http://host:port` (403,
 * "Cross-origin WebSocket blocked"). Realm's window is a `file://` page and a browser WebSocket cannot
 * choose its Origin, so the pane's input socket gets serve-sim's own here. The picture is a plain GET
 * and never needed it.
 *
 * Only Realm's own page: a guide or an MCP App framed in the window keeps its Origin, so serve-sim
 * still refuses it. Browser panes are on their own partitions and never reach this session.
 */

type Headers = Record<string, string>;

export type InputSocketRequest = { url: string; resourceType?: string; frameUrl: string | null; requestHeaders: Headers };

/** The headers to send instead, or null to send the request as it is. */
export function simulatorInputHeaders(req: InputSocketRequest, ownPage: (url: string) => boolean): Headers | null {
  if (req.resourceType !== "webSocket" || !req.frameUrl || !ownPage(req.frameUrl)) return null;
  let url: URL;
  try { url = new URL(req.url); } catch { return null; }
  if (url.protocol !== "ws:" || url.hostname !== "127.0.0.1" || !/^\/helper\/[^/]+\/ws$/.test(url.pathname)) return null;
  const headers = Object.fromEntries(Object.entries(req.requestHeaders).filter(([k]) => k.toLowerCase() !== "origin"));
  return { ...headers, Origin: `http://${url.host}` };
}

type HeaderSession = {
  webRequest: {
    onBeforeSendHeaders(
      filter: { urls: string[] },
      listener: (details: { url: string; resourceType?: string; frame?: { url: string } | null; requestHeaders: Headers }, answer: (r: { requestHeaders?: Headers }) => void) => void,
    ): void;
  };
};

export function sameOriginSimulatorInput(ses: HeaderSession, ownPage: (url: string) => boolean): void {
  ses.webRequest.onBeforeSendHeaders({ urls: ["ws://127.0.0.1/*"] }, (d, answer) => {
    let frameUrl: string | null = null;
    // A frame that has gone away throws on read rather than answering null.
    try { frameUrl = d.frame?.url ?? null; } catch { /* gone */ }
    const headers = simulatorInputHeaders({ url: d.url, resourceType: d.resourceType, frameUrl, requestHeaders: d.requestHeaders }, ownPage);
    answer(headers ? { requestHeaders: headers } : {});
  });
}
