import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterEach, describe, expect, it } from "vitest";
import { claimPorts, freePort, reapPort, repoRoot } from "./lib/live-app.mjs";

const children: ChildProcess[] = [];
afterEach(() => { for (const child of children.splice(0)) child.kill("SIGKILL"); });

/** A process listening on `port` whose command line names this worktree, as a live run's server's does. */
async function listen(port: number) {
  const child = spawn(process.execPath, ["-e", `require("node:net").createServer().listen(${port}, "127.0.0.1", () => console.log("up"))`, repoRoot], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  await once(child.stdout!, "data");
  return child;
}

const gone = (child: ChildProcess) => Promise.race([once(child, "exit").then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 500))]);

describe.skipIf(process.platform !== "darwin")("a live run reaps only the ports it took", () => {
  it("leaves a listener that held the port before the run claimed it", async () => {
    const port = await freePort();
    const peer = await listen(port);
    expect(claimPorts([port])).toEqual([]);
    reapPort(port);
    expect(await gone(peer)).toBe(false);
  });

  it("leaves a listener on a port the run never claimed", async () => {
    const port = await freePort();
    const peer = await listen(port);
    reapPort(port);
    expect(await gone(peer)).toBe(false);
  });

  it("kills what listens on a port that was free when claimed, and again after a relaunch", async () => {
    const port = await freePort();
    expect(claimPorts([port])).toEqual([port]);
    const server = await listen(port);
    expect(claimPorts([port])).toEqual([port]);
    reapPort(port);
    expect(await gone(server)).toBe(true);
  });
});
