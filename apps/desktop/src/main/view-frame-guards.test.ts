import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { guardViewFrames, type GuardedContents } from "./view-frame-guards";

function contents() {
  let listener: Parameters<GuardedContents["on"]>[1] | null = null;
  const wc = { on: vi.fn((_e: string, l: typeof listener) => { listener = l; }), setWebRTCIPHandlingPolicy: vi.fn() };
  guardViewFrames(wc as unknown as GuardedContents);
  const navigate = (frameUrl: string, url: string, parent: string | null) => {
    const e = { isMainFrame: false, url, frame: { url: frameUrl, parent: parent ? { url: parent, parent: null } : null }, preventDefault: vi.fn() };
    listener!(e);
    return e.preventDefault.mock.calls.length > 0;
  };
  return { wc, navigate };
}

describe("the guards on a window that draws views", () => {
  it("turns off WebRTC's UDP without a proxy", () => {
    expect(contents().wc.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith("disable_non_proxied_udp");
  });

  it("holds a frame inside an agent view to about:blank", () => {
    const { navigate } = contents();
    const view = "http://0123456789abcdef.agent-view.localhost:1/v/t";
    expect(navigate("about:blank", "about:srcdoc", view)).toBe(true);
    expect(navigate("about:blank", "about:blank", view)).toBe(false);
  });

  /** Every window that loads Realm's page draws transcripts, so views: each must be guarded. A third
   *  window made without the call fails here. */
  it("is called by every window in main that loads Realm's page", () => {
    const src = readFileSync(join(__dirname, "index.ts"), "utf8");
    const loads = src.split(`loadFile(join(__dirname, "../renderer/index.html"))`).length - 1;
    expect(loads).toBe(2);
    expect(src.split("guardViewFrames(win.webContents)").length - 1).toBe(loads);
    const panel = src.slice(src.indexOf("function createQuickChatPanelWindow"), src.indexOf("const quickChatPanel = new QuickChatPanel"));
    expect(panel).toContain("guardViewFrames(win.webContents)");
    // Each also runs the preload in every frame, which is what takes WebRTC out of a view's children.
    expect(src.split("nodeIntegrationInSubFrames: true").length - 1).toBe(loads);
    // THE MUTANT: sandbox: false beside it, and every frame of a hostile view gets a Node environment in its isolated world.
    for (const prefs of src.match(/webPreferences: \{[^\n]*nodeIntegrationInSubFrames: true[^\n]*/g) ?? []) {
      expect(prefs).toContain("sandbox: true");
      // THE MUTANT: no blocking feature, and a view's focus() on a timer takes the person's typing.
      expect(prefs).toContain("enableBlinkFeatures: AGENT_VIEW_BLINK_FEATURES");
      expect(prefs).toContain('preload: join(__dirname, "../preload/index.cjs")');
    }
  });
});
