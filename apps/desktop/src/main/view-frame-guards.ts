import { ancestorUrls, viewNavigationAllowed } from "./app-views";

type FrameLike = { url: string; parent: FrameLike | null } | null | undefined;
type NavigationEvent = { isMainFrame: boolean; url: string; frame?: FrameLike; preventDefault(): void };

/** The part of a webContents these guards use, so they are testable without Electron. */
export type GuardedContents = {
  on(event: "will-frame-navigate", listener: (e: NavigationEvent) => void): unknown;
  setWebRTCIPHandlingPolicy(policy: "disable_non_proxied_udp"): void;
};

/**
 * What main holds every frame of a Realm window to that may draw views (MCP Apps, and those the agent
 * wrote): the main window and the quick chat panel, which both draw a transcript. One function both
 * call, so a window that draws views cannot be made without them.
 *
 * - Frames showing a view, and frames inside one, are held to the rule in `viewNavigationAllowed`.
 * - WebRTC with no proxy uses no UDP. Nothing on Realm's own page uses WebRTC; browser panes are
 *   webContents of their own and keep the default.
 */
export function guardViewFrames(wc: GuardedContents): void {
  wc.on("will-frame-navigate", (e) => {
    if (!e.isMainFrame && !viewNavigationAllowed(e.frame?.url ?? "", e.url, ancestorUrls(e.frame))) e.preventDefault();
  });
  wc.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
}
