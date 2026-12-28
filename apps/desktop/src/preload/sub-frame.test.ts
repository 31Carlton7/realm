import { beforeAll, describe, expect, it, vi } from "vitest";

const exposed: Record<string, unknown> = {};
const inMainWorld = vi.hoisted(() => vi.fn());
const ipc = vi.hoisted(() => ({ send: vi.fn(), sendSync: vi.fn(() => null), invoke: vi.fn(), on: vi.fn(), once: vi.fn(), removeListener: vi.fn() }));

vi.mock("electron", () => ({
  contextBridge: { exposeInMainWorld: (key: string, api: unknown) => { exposed[key] = api; }, executeInMainWorld: inMainWorld },
  ipcRenderer: ipc,
  webFrame: { getZoomFactor: () => 1 },
  webUtils: { getPathForFile: () => "" },
}));

describe("Realm's preload in a frame inside its window (a view, or a child of one)", () => {
  beforeAll(async () => {
    Object.assign(process, { isMainFrame: false, getSystemVersion: () => "26.0.0" });
    await import("./index");
  });

  it("exposes nothing and uses no IPC", () => {
    // THE MUTANT: drop the isMainFrame check, and every view and its children get window.realm and its token.
    expect(exposed).toEqual({});
    for (const f of Object.values(ipc)) expect(f).not.toHaveBeenCalled();
  });

  it("takes WebRTC out of the frame's own world", () => {
    // THE MUTANT: return before the removal, and a srcdoc child of a view reaches a TURN server.
    expect(inMainWorld).toHaveBeenCalledTimes(1);
    const { func, args } = inMainWorld.mock.calls[0]![0] as { func: (names: string[]) => void; args: [string[]] };
    expect(args[0]).toEqual(["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel"]);
    const world = globalThis as Record<string, unknown>;
    for (const n of args[0]) world[n] = class {};
    func(args[0]);
    for (const n of args[0]) expect(world[n]).toBeUndefined();
  });
});
