/**
 * The real check for #1477: a server quit with SIGTERM in the middle of a turn ends its agent, exits 0,
 * and on the next launch sends what was queued exactly once.
 *
 * It starts and signals real processes, so it runs ONLY on a GitHub Linux runner: the server config
 * leaves it out of every local run, and it refuses to run anywhere else. The only thing it signals is
 * the server it started itself, through that child's own handle.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";

if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "linux") throw new Error("This check runs only on a GitHub Linux runner.");

/** Built by the job's step before this runs (tsup.shutdown-check.config.ts). */
const HARNESS = fileURLToPath(new URL("../../dist/shutdown-check/harness.js", import.meta.url));
const FAKE_ACP = fileURLToPath(new URL("../../../../packages/adapters/src/acp/fixtures/fake-acp-agent.mjs", import.meta.url));

type Run = { child: ChildProcess; lines: () => Record<string, unknown>[]; stderr: () => string; report: () => string; exited: Promise<{ code: number | null; signal: NodeJS.Signals | null }> };

function harness(...args: string[]): Run {
  const child = spawn(process.execPath, [HARNESS, ...args], { env: { ...process.env, FAKE_ACP_AGENT: FAKE_ACP }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; let err = "";
  child.stdout!.setEncoding("utf8").on("data", (c: string) => { out += c; });
  child.stderr!.setEncoding("utf8").on("data", (c: string) => { err += c; });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((r) => child.once("exit", (code, signal) => r({ code, signal })));
  const report = () => `exit ${child.exitCode ?? "-"} signal ${child.signalCode ?? "-"}; stdout: ${out.slice(-2000)}; stderr: ${err.slice(-4000)}`;
  return { child, exited, stderr: () => err, report, lines: () => out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l) as Record<string, unknown>) };
}

async function until<T>(get: () => T | undefined, ms: number, what: string | (() => string)): Promise<T> {
  const by = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v !== undefined) return v;
    if (Date.now() > by) throw new Error(`timed out waiting for ${typeof what === "string" ? what : what()}`);
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Whether `pid` is a live process: on Linux, a /proc entry that is not a zombie. Reads only. */
function running(pid: number): boolean {
  const stat = `/proc/${pid}/stat`;
  if (!existsSync(stat)) return false;
  try { return readFileSync(stat, "utf8").split(") ")[1]?.[0] !== "Z"; } catch { return false; }
}

describe.each(["obeys", "ignores"] as const)("a server quit mid-turn, with an agent that %s SIGTERM", (mode) => {
  it("ends the agent, exits 0, and sends the queued message once after the next launch", async () => {
    const home = tempDir("realm-agents-end-");
    const first = harness("quit", home, mode);
    let second: Run | null = null;
    try {
      await until(() => first.lines().find((l) => l.type === "ready"), 60_000, () => `ready (${first.report()})`);
      const [agentPid] = readFileSync(join(home, "agent.pids"), "utf8").split("\n").filter(Boolean).map(Number);
      expect(running(agentPid!)).toBe(true);

      const quitAt = Date.now();
      first.child.kill("SIGTERM");
      const { code, signal } = await first.exited;
      const tookMs = Date.now() - quitAt;
      const log = first.stderr();
      const ended = /agents ended: (\d+) on SIGTERM, (\d+) needed SIGKILL, (\d+) ms/.exec(log);
      console.log(`[#1477 check] agent ${mode} SIGTERM: ${ended?.[0] ?? "no 'agents ended' line"}; server exited in ${tookMs} ms`);

      expect({ code, signal }).toEqual({ code: 0, signal: null });
      expect(log).toMatch(/shutdown begun: 1 agents/);
      expect(log).toMatch(/exit 0/);
      expect(ended?.slice(1, 3)).toEqual(mode === "obeys" ? ["1", "0"] : ["0", "1"]);
      // By the registry's own SIGKILL at 2 s: without it, the agent lasts the registry's whole 2.5 s and
      // is ended later by the ACP adapter's dispose. That is measured by the registry's own clock
      // ("agents ended"), which runs 2002-2006 ms on a runner; the rest of the quit (database close,
      // other teardown) takes 10-480 ms on top and is only held well inside the app's 10 s grace.
      if (mode === "ignores") expect(Number(ended?.[3])).toBeLessThan(2_400);
      expect(tookMs).toBeLessThan(mode === "obeys" ? 1_500 : 5_000);
      // Gone, not left running under init.
      await until(() => (running(agentPid!) ? undefined : true), 2_000, "the agent to be gone");

      second = harness("restart", home);
      const restarted = second;
      const after = await until(() => restarted.lines().find((l) => l.type === "after"), 60_000, () => `the restart (${restarted.report()})`) as {
        status: string; integrity: string; queued: number; prompts: string[];
        events: { seq: number; type: string; text?: string; status?: string }[];
      };
      expect((await restarted.exited).code).toBe(0);
      console.log(`[#1477 check] after restart: ${JSON.stringify({ status: after.status, integrity: after.integrity, queued: after.queued, events: after.events.map((e) => e.type) })}`);

      // The transcript is whole: the database is sound, the rows run in order, the interrupted turn
      // and the queued message are each there once, and nothing reads as a crash.
      expect(after.integrity).toBe("ok");
      const seqs = after.events.map((e) => e.seq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      expect(after.events.filter((e) => e.type === "user_message").map((e) => e.text)).toEqual(["HANG on this", "From @cto: the build is green"]);
      expect(after.events.some((e) => e.type === "error" || e.status === "error")).toBe(false);
      // The queued message went out once, to the resumed conversation, and nothing is left queued.
      expect(after.prompts.filter((p) => p.includes("the build is green"))).toHaveLength(1);
      expect(after.prompts.filter((p) => p.includes("HANG on this"))).toHaveLength(1);
      expect(after.queued).toBe(0);
      expect(after.status).toBe("idle");
    } finally {
      // Only the servers this test started, and only those Node has not seen exit.
      for (const run of [first, second]) if (run && run.child.exitCode === null && run.child.signalCode === null) run.child.kill("SIGKILL");
    }
  }, 150_000);
});
