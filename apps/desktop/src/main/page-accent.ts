/**
 * `browser:set-accent`: the theme accent for the marks main draws inside a page (the agent's ring,
 * cursor and frame, and the annotated screenshot's ref boxes) and on Realm's own window.
 *
 * One value for the app, because the theme is app-wide, and taken only from a window that holds
 * panes. The hidden quick-chat panel runs the same preload and its own `ThemeBridge`, but its store
 * does not boot until it is shown, so it pushes the default theme's accent at launch and again on
 * every light/dark flip. It always pushed after the windows did, so main drew in default blue.
 */
export interface AccentHost { setAccent(accent: string): void }

export function registerPageAccent(deps: {
  on: (channel: string, fn: (e: { sender: unknown }, ...args: unknown[]) => void) => void;
  /** Whether the sender is a window with panes, rather than the panel or anything else. */
  fromWindow: (sender: unknown) => boolean;
  hosts: readonly AccentHost[];
}): void {
  const { on, fromWindow, hosts } = deps;
  on("browser:set-accent", (e, accent) => {
    if (typeof accent !== "string" || !accent.trim() || !fromWindow(e.sender)) return;
    for (const host of hosts) host.setAccent(accent);
  });
}
