import { describe, expect, it } from "vitest";
import { hostIdleFromEnv, hostIdleToEnv, IdleKeeper, sandboxKeepAlive, STANDBY_RELEASE_MS, type HostPause } from "./idle-keeper";

const MIN = 60_000;
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A keeper on a hand-moved clock, with a pause that records what it was asked to do. */
function keeper(kind: "stop" | "standby", o: { fail?: boolean } = {}) {
  const calls: string[] = [];
  let busy = false; let now = 0;
  const act = (name: string) => async () => { calls.push(name); if (o.fail) throw new Error(`${name} refused`); };
  const pause: HostPause = kind === "stop" ? { kind, powerOff: act("powerOff") } : { kind, hold: act("hold"), release: act("release") };
  const k = new IdleKeeper({ busy: () => busy, now: () => now, pause, idleMs: 30 * MIN });
  const at = async (ms: number, isBusy = busy) => { now = ms; busy = isBusy; k.tick(); await settle(); };
  return { k, calls, at };
}

describe("IdleKeeper on a VM", () => {
  it("powers off once nothing has run for the whole window, and not a moment before", async () => {
    const { calls, at } = keeper("stop");
    await at(0);
    await at(30 * MIN - 1);
    expect(calls).toEqual([]);
    await at(30 * MIN);
    expect(calls).toEqual(["powerOff"]);
  });

  it("counts the window from the last work, so a turn restarts it", async () => {
    const { calls, at } = keeper("stop");
    await at(0);
    await at(20 * MIN, true);
    await at(21 * MIN, false);
    await at(50 * MIN);
    expect(calls).toEqual([]);
    await at(51 * MIN);
    expect(calls).toEqual(["powerOff"]);
  });

  it("tries a power-off that failed again after another full window, not on every tick", async () => {
    const { calls, at } = keeper("stop", { fail: true });
    await at(0);
    await at(30 * MIN);
    await at(30 * MIN + 5_000);
    await at(59 * MIN);
    expect(calls).toEqual(["powerOff"]);
    await at(60 * MIN);
    expect(calls).toEqual(["powerOff", "powerOff"]);
  });
});

describe("IdleKeeper on a standby sandbox", () => {
  it("holds the sandbox awake while a turn runs and lets go once it has been quiet a moment", async () => {
    const { calls, at } = keeper("standby");
    await at(0);
    expect(calls).toEqual([]);
    await at(1_000, true);
    await at(2_000, true);
    expect(calls).toEqual(["hold"]);
    await at(3_000, false);
    await at(3_000 + STANDBY_RELEASE_MS - 1);
    expect(calls).toEqual(["hold"]);
    await at(3_000 + STANDBY_RELEASE_MS);
    expect(calls).toEqual(["hold", "release"]);
    await at(60 * MIN);
    expect(calls).toEqual(["hold", "release"]);
  });

  it("never powers anything off, and lets go of a held keep-alive when the server closes", async () => {
    const { k, calls, at } = keeper("standby");
    await at(0, true);
    await k.close();
    expect(calls).toEqual(["hold", "release"]);
    await k.close();
    expect(calls).toEqual(["hold", "release"]);
  });
});

describe("sandboxKeepAlive", () => {
  it("runs a keep-alive with no time limit through the sandbox API, replacing a leftover one, and stops it", async () => {
    const sent: { method: string; url: string; body: unknown }[] = [];
    const request = (async (url: string, init: RequestInit) => {
      sent.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : null });
      return new Response("{}", { status: init.method === "DELETE" ? 404 : 200 });
    }) as typeof fetch;
    const pause = sandboxKeepAlive("http://127.0.0.1:8080", request);
    await pause.hold();
    await pause.release();
    expect(sent).toEqual([
      { method: "DELETE", url: "http://127.0.0.1:8080/process/realm-keep-alive", body: null },
      { method: "POST", url: "http://127.0.0.1:8080/process", body: { name: "realm-keep-alive", command: "sleep infinity", keepAlive: true, timeout: 0, waitForCompletion: false } },
      { method: "DELETE", url: "http://127.0.0.1:8080/process/realm-keep-alive", body: null },
    ]);
  });

  it("fails a hold the API refuses", async () => {
    const request = (async () => new Response("name in use", { status: 400 })) as unknown as typeof fetch;
    await expect(sandboxKeepAlive("http://x", request).hold()).rejects.toThrow(/HTTP 400 name in use/);
  });
});

describe("the idle setting handed to the server", () => {
  it("round-trips, and reads anything else as no idle keeper", () => {
    for (const idle of [{ kind: "stop", minutes: 30 } as const, { kind: "standby" } as const, null]) expect(hostIdleFromEnv(hostIdleToEnv(idle) ?? undefined)).toEqual(idle);
    expect(hostIdleFromEnv("stop:")).toBeNull();
    expect(hostIdleFromEnv("sleep")).toBeNull();
  });
});
