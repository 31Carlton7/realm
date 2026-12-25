import { COMPUTER_IDLE_STOP_KEY } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, type App } from "../app";
import { connect } from "../ctl/client";
import { runCtl } from "../ctl/commands";

const apps: App[] = [];
afterEach(async () => { for (const a of apps.splice(0)) await a.close().catch(() => {}); });

const TICK_MS = 10;
const ticks = (n = 5) => new Promise((r) => setTimeout(r, TICK_MS * n));

/** A computer as `realm serve --listen` boots one, with poweroff recorded and its clock in the test's
 *  hands, and the access token the Mac holds for it. */
async function computer(o: { listen?: boolean; tickMs?: number } = {}) {
  const home = tempDir("realm-idle-stop-");
  let clock = 0;
  const poweroffs: number[] = [];
  const app = await createApp({
    home, port: 0,
    ...(o.listen === false ? {} : { access: { listen: { host: "127.0.0.1", port: 0, tls: null, allowPlaintext: false } } }),
    idleStop: { poweroff: async () => { poweroffs.push(clock); }, tickMs: o.tickMs ?? TICK_MS, now: () => clock },
  });
  apps.push(app);
  const out: string[] = [];
  expect(await runCtl(["token", "create", "mac-h1", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} })).toBe(0);
  const token = JSON.parse(out[0]!).token as string;
  const mac = () => connect({ kind: "url", url: app.access ? app.access.url : `ws://127.0.0.1:${app.port}`, token, ca: null, allowPlaintext: false });
  return { app, poweroffs, mac, later: (ms: number) => { clock += ms; } };
}

describe("stop when idle on a computer", () => {
  it("takes its minutes from the Mac over the token, waits while the Mac is connected, and powers off once it has been gone that long", async () => {
    const { poweroffs, mac, later } = await computer();
    const client = await mac();
    await client.call("settings.set", { key: COMPUTER_IDLE_STOP_KEY, value: 1 });
    await ticks();
    later(10 * 60_000);
    await ticks();
    expect(poweroffs).toEqual([]);

    client.close();
    await ticks();
    later(59_000);
    await ticks();
    expect(poweroffs).toEqual([]);
    later(1_000);
    await vi.waitFor(() => expect(poweroffs).toEqual([10 * 60_000 + 60_000]));
  });

  it("counts from a client or a turn too short for its tick to see", async () => {
    // No tick of its own: each look is taken here.
    const { app, mac, later } = await computer({ tickMs: 3_600_000 });
    const idle = app.idleStop!;
    const brief = async () => {
      const client = await mac();
      await vi.waitFor(() => expect(app.rpc.clientCount).toBe(1));
      client.close();
      await vi.waitFor(() => expect(app.rpc.clientCount).toBe(0));
    };
    const client = await mac();
    await client.call("settings.set", { key: COMPUTER_IDLE_STOP_KEY, value: 1 });
    client.close();
    await vi.waitFor(() => expect(app.rpc.clientCount).toBe(0));
    expect(await idle.tick()).toBe(false);

    later(50_000);
    await brief();
    later(30_000);
    expect(await idle.tick()).toBe(false);
    later(20_000);
    app.rpc.broadcast("session.status", { sessionId: "s1", status: "idle" } as never);
    later(50_000);
    expect(await idle.tick()).toBe(false);
    later(10_000);
    expect(await idle.tick()).toBe(true);
  });

  it("stays on while a session there is working, with no client", async () => {
    const { app, poweroffs, mac, later } = await computer();
    const client = await mac();
    await client.call("settings.set", { key: COMPUTER_IDLE_STOP_KEY, value: 1 });
    client.close();
    vi.spyOn(app.sessions, "statusCounts").mockReturnValue({ working: 1, needsYou: 0 });
    await ticks();
    later(10 * 60_000);
    await ticks();
    expect(poweroffs).toEqual([]);
  });

  it("stays on while a terminal there runs something other than its shell, and not while it sits at its prompt", async () => {
    const { app, poweroffs, mac, later } = await computer();
    const client = await mac();
    await client.call("settings.set", { key: COMPUTER_IDLE_STOP_KEY, value: 1 });
    client.close();
    await vi.waitFor(() => expect(app.rpc.clientCount).toBe(0));
    const programs = vi.spyOn(app.terminals, "programs").mockReturnValue({ t1: { id: "make", label: "make", mark: "terminal", agent: false } });
    await ticks();
    later(10 * 60_000);
    await ticks();
    expect(poweroffs).toEqual([]);

    // Back at its prompt, which `programs` leaves out.
    programs.mockReturnValue({});
    await ticks();
    later(60_000);
    await vi.waitFor(() => expect(poweroffs).toEqual([10 * 60_000 + 60_000]));
  });

  it("does not watch on a server that serves no other machine", async () => {
    const { app, poweroffs, later } = await computer({ listen: false });
    expect(app.idleStop).toBeNull();
    await app.rpc.call("settings.set", { key: COMPUTER_IDLE_STOP_KEY, value: 1 });
    // Two spells, since the first look only notices the new minutes.
    await ticks();
    later(10 * 60_000);
    await ticks();
    later(10 * 60_000);
    await ticks();
    expect(poweroffs).toEqual([]);
  });
});
