import type { BrowserBridges, BrowserHostBridge, BrowserServerBridge } from "./browser-client";

/**
 * Inert defaults for the browser pane's two bridges, so a test only writes the members it is
 * actually about.
 *
 * This exists because three separate test files each hand-rolled a complete `BrowserBridges`, and
 * every new member on either bridge broke all three at once — for tests that had no opinion about
 * the new member. The defaults do nothing and record nothing; anything a test cares about it passes
 * in and overrides.
 */
export function fakeBrowserBridges(over: {
  host?: Partial<BrowserHostBridge>;
  server?: Partial<BrowserServerBridge>;
} = {}): BrowserBridges {
  const host: BrowserHostBridge = {
    create: async () => {},
    destroy: async () => {},
    retain: async () => {},
    navigate: async () => null,
    nav: async () => {},
    search: async () => null,
    historyMenu: async () => {},
    setAllowlist: async () => {},
    setBounds: () => {},
    still: async () => null,
    onState: () => () => {},
    pickElement: async () => null,
    cancelPick: async () => {},
    setDesignPending: async () => {},
    setDesignDots: async () => {},
    waitDesignAsk: async () => null,
    designInspect: async () => null,
    designEdit: async () => true,
    setDesignCompare: async () => {},
    waitDesignCompare: () => new Promise(() => {}),
    annotate: async () => ({ outcome: "closed" }),
    cancelAnnotate: async () => {},
    setAccent: () => {},
    blockedDownloads: async () => [],
    saveDownload: async () => ({ ok: false, error: "no download bridge in this test" }),
    dismissDownload: async () => {},
    onDownloadBlocked: () => () => {},
    onPasskey: () => () => {},
    menuState: async () => ({ zoom: 1, canZoomIn: true, canZoomOut: true, back: [], forward: [], blocked: [], saved: [], shareTargets: [], incognito: false, defaultBrowser: null }),
    goToIndex: async () => {},
    find: async () => {},
    stopFind: async () => {},
    onFound: () => () => {},
    onFindRequest: () => () => {},
    devtools: async () => false,
    setDevToolsBounds: () => {},
    onDevTools: () => () => {},
    zoom: async () => 1,
    print: async () => {},
    openExternal: async () => true,
    setMuted: async () => {},
    setDevice: async () => {},
    screenshot: async () => ({ ok: false, error: "no screenshot bridge in this test" }),
    clearData: async () => ({ cleared: false, profileId: null }),
    shareSignIn: async () => ({ ok: false, error: "no share bridge in this test" }),
    reveal: async () => true,
    ...over.host,
  };
  const server: BrowserServerBridge = {
    get: async (browserId) => ({ id: browserId, spaceId: "s1", url: "", title: "Browser", favicon: "", incognito: false, createdAt: 0, updatedAt: 0 }),
    update: async () => {},
    allowlist: async () => null,
    downloadDir: async () => null,
    screenshotDir: async () => null,
    suggest: async () => [],
    recent: async () => [],
    clearHistory: async () => {},
    ...over.server,
  };
  return { host, server };
}
