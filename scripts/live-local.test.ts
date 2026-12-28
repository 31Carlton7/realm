import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, onTestFinished } from "vitest";
import { tempDir } from "@realm/test-utils";
import { checkFile, cleanEnv, ensureBuild, failedLines, gitHubCommand, noRoom, sourceKey, takeTurn } from "./live-local.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The pid of a process that has ended. */
const gonePid = () => spawnSync(process.execPath, ["-e", ""]).pid;

describe("checkFile", () => {
  it("takes a check by its short name, its file name or its path", () => {
    for (const name of ["icon-row", "icon-row-live", "icon-row-live.mjs", "apps/desktop/scripts/icon-row-live.mjs"]) {
      expect(checkFile(root, name), name).toBe("icon-row-live.mjs");
    }
  });

  it("refuses one that is not there", () => {
    expect(() => checkFile(root, "no-such")).toThrow("no-such-live.mjs");
  });
});

describe.skipIf(process.platform === "win32")("takeTurn", () => {
  const place = () => {
    const dir = tempDir("realm-live-local-");
    const said: string[] = [];
    const lock = join(dir, "lock");
    return {
      lock, said, queue: join(dir, "queue"),
      take: (who: string, more: object = {}) =>
        takeTurn({ queue: join(dir, "queue"), lock, who, maxWaitMs: 5000, pollMs: 10, say: (s: string) => { said.push(s); }, above: [], ...more }),
      hold: (pid: number | null, who = "a suite") => {
        mkdirSync(lock);
        writeFileSync(join(lock, "owner"), pid ? `owner: ${who}\npid: ${pid}\n` : `${who}\n`);
      },
    };
  };

  it("gives the turn to one at a time, in the order they came", async () => {
    const { take, said, queue, lock } = place();
    const order: string[] = [];
    const first = await take("one");
    const rest = [];
    for (const who of ["two", "three"]) {
      // Two runs of one process would share a ticket, so each comes on a clock of its own.
      rest.push(take(who).then((end) => { order.push(who); expect(existsSync(lock)).toBe(true); return end; }));
      await new Promise((r) => setTimeout(r, 30));
    }
    expect(order).toEqual([]);
    expect(said[0]).toBe("Waiting for one");
    expect(said[1]).toBe("Waiting for one, and 1 ahead in line");
    first!();
    (await rest[0])!();
    (await rest[1])!();
    expect(order).toEqual(["two", "three"]);
    expect(existsSync(lock)).toBe(false);
    expect(readdirSync(queue)).toEqual([]);
  });

  it("gives up after its wait, and leaves the holder and the line as they were", async () => {
    const { take, hold, lock, queue } = place();
    hold(process.ppid);
    expect(await take("late", { maxWaitMs: 50 })).toBeNull();
    expect(readFileSync(join(lock, "owner"), "utf8")).toContain("a suite");
    expect(readdirSync(queue)).toEqual([]);
  });

  // Taking over ends in killStartedBy, which SIGKILLs from a machine-wide process list, so these run on a runner only.
  const realKill = process.env.CI ? it : it.skip;

  realKill("takes over from a holder that was killed", async () => {
    const { take, hold, said, lock } = place();
    hold(gonePid());
    const end = await take("next");
    expect(said).toEqual(["a suite is gone without ending its turn; taking over"]);
    expect(readFileSync(join(lock, "owner"), "utf8")).toContain("owner: next");
    end!();
  });

  realKill("clears what a killed run left going, and nobody else's", async () => {
    const { take, hold } = place();
    const pid = gonePid();
    const start = (id: string) => {
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", env: { ...process.env, LIVE_CHECK_ID: id } });
      onTestFinished(() => { child.kill("SIGKILL"); });
      return child;
    };
    const left = start(`${pid}-a`);
    const peer = start(`${pid}1-a`);
    const ended = new Promise((r) => { left.once("exit", (_code, signal) => r(signal)); });
    hold(pid);
    (await take("next"))!();
    expect(await ended).toBe("SIGKILL");
    expect(peer.exitCode ?? peer.signalCode).toBeNull();
  });

  it("never takes over from a holder that left no pid", async () => {
    const { take, hold, said, lock } = place();
    hold(null, "captain: release build");
    expect(await take("next", { maxWaitMs: 50 })).toBeNull();
    expect(said).toEqual(["Waiting for captain: release build"]);
    expect(existsSync(lock)).toBe(true);
  });

  it("runs at once under a parent that has the turn, and leaves it to the parent to end", async () => {
    const { take, hold, lock } = place();
    hold(process.ppid);
    const end = await take("child", { maxWaitMs: 0, above: [process.ppid] });
    end!();
    expect(existsSync(lock)).toBe(true);
  });

  it("passes a ticket whose run is gone", async () => {
    const { take, queue } = place();
    mkdirSync(queue);
    writeFileSync(join(queue, "1-1"), "gone");
    const old = new Date(Date.now() - 60_000);
    utimesSync(join(queue, "1-1"), old, old);
    const end = await take("next", { maxWaitMs: 1000 });
    expect(end).not.toBeNull();
    end!();
    expect(readdirSync(queue)).toEqual([]);
  });

  it("leaves the line when it is stopped", async () => {
    const { take, hold, queue } = place();
    hold(process.ppid);
    const stopping = new AbortController();
    const turn = take("stopped", { signal: stopping.signal });
    await new Promise((r) => setTimeout(r, 30));
    stopping.abort();
    expect(await turn).toBeNull();
    expect(readdirSync(queue)).toEqual([]);
  });
});

describe.skipIf(process.platform === "win32")("the build", () => {
  const repo = () => {
    const dir = tempDir("realm-live-local-repo-");
    const write = (file: string, text: string) => { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); };
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: dir, encoding: "utf8" });
    git("init", "-q");
    write(".gitignore", "out/\ndist/\n");
    write("apps/desktop/src/main.ts", "1");
    write("apps/desktop/scripts/row-live.mjs", "1");
    write("apps/server/src/main.ts", "1");
    write("packages/ui/src/Icon.tsx", "1");
    write("patches/a.patch", "1");
    write("package.json", "{}");
    write("pnpm-lock.yaml", "1");
    write("site/page.tsx", "1");
    git("add", "-A");
    git("commit", "-qm", "start");
    return { dir, write, git };
  };

  it("has a new key for a change the build reads, committed or not, and stages nothing", () => {
    const { dir, write, git } = repo();
    const seen = new Set([sourceKey(dir)]);
    const changes = ["apps/desktop/src/main.ts", "apps/desktop/src/new.ts", "apps/server/src/main.ts", "packages/ui/src/Icon.tsx", "patches/a.patch", "pnpm-lock.yaml"];
    changes.forEach((file, i) => { write(file, `changed ${i}`); seen.add(sourceKey(dir)); });
    expect(seen.size).toBe(changes.length + 1);
    expect(git("diff", "--cached", "--name-only")).toBe("");
    const key = sourceKey(dir);
    git("add", "-A");
    git("commit", "-qm", "the same source");
    expect(sourceKey(dir)).toBe(key);
  });

  it("sees a change of the same size made in the second the index was written", () => {
    const { dir, write, git } = repo();
    const file = "apps/server/src/main.ts";
    const then = new Date(Date.now() - 60_000);
    const stamp = (...files: string[]) => { for (const f of files) utimesSync(join(dir, f), then, then); };
    git("config", "core.trustctime", "false");
    write(file, "2");
    stamp(file);
    git("add", "-A");
    stamp(".git/index");
    const key = sourceKey(dir);
    write(file, "3");
    stamp(file);
    expect(sourceKey(dir)).not.toBe(key);
  });

  it("keeps its key for a change to a check, a test, the docs or the site", () => {
    const { dir, write } = repo();
    const key = sourceKey(dir);
    for (const file of ["apps/desktop/scripts/row-live.mjs", "apps/desktop/src/main.test.ts", "apps/desktop/scripts/README.md", "site/page.tsx"]) write(file, "changed");
    expect(sourceKey(dir)).toBe(key);
  });

  it("builds once for the same source, and again for new source or a build made by hand", async () => {
    const { dir, write } = repo();
    let builds = 0;
    const build = async () => {
      builds++;
      for (const f of ["apps/desktop/out/main/index.js", "apps/desktop/out/renderer/index.html", "apps/server/dist/main.js"]) write(f, `build ${builds}`);
    };
    const ensure = () => ensureBuild(dir, join(dir, "out/stamp"), build);
    mkdirSync(join(dir, "out"));
    expect([await ensure(), await ensure()]).toEqual([true, false]);
    write("apps/server/src/main.ts", "2");
    expect([await ensure(), await ensure()]).toEqual([true, false]);
    const later = new Date(Date.now() + 5000);
    utimesSync(join(dir, "apps/desktop/out/main/index.js"), later, later);
    expect([await ensure(), await ensure()]).toEqual([true, false]);
  });

  it("does not keep a build whose source changed under it", async () => {
    const { dir, write } = repo();
    mkdirSync(join(dir, "out"));
    const ensure = (during: () => void) => ensureBuild(dir, join(dir, "out/stamp"), async () => {
      for (const f of ["apps/desktop/out/main/index.js", "apps/desktop/out/renderer/index.html", "apps/server/dist/main.js"]) write(f, "built");
      during();
    });
    await ensure(() => write("apps/server/src/main.ts", "2"));
    write("apps/server/src/main.ts", "1");
    expect(await ensure(() => {})).toBe(true);
    expect(await ensure(() => {})).toBe(false);
  });
});

describe.skipIf(process.platform === "win32")("cleanEnv", () => {
  it("hides the person's agents, home, settings and tokens, and keeps what a check needs", () => {
    const theirs = tempDir("realm-live-local-bin-");
    for (const name of ["claude", "hermes", "ffmpeg"]) { writeFileSync(join(theirs, name), `#!/bin/sh\necho ${name}\n`); chmodSync(join(theirs, name), 0o755); }
    const env = cleanEnv({
      PATH: `${theirs}:/usr/bin`, HOME: "/Users/ada", USER: "ada", LIVE_ONLY: "menus", REALM_AGENT_SHELL: "1", REALM_LIVE_SEEN_OK: "asked to see it",
      REALM_HOME: "/Users/ada/Realm", REALM_BROWSER_DATA: "/Users/ada/Library", HERMES_HOME: "/Users/ada/.hermes", ANTHROPIC_API_KEY: "secret",
    }, tempDir("realm-live-local-home-"));
    const run = (script: string) => execFileSync("/bin/sh", ["-c", script], { env, encoding: "utf8" }).trim();
    expect(run("command -v claude || command -v hermes || echo none")).toBe("none");
    expect(run("ffmpeg")).toBe("ffmpeg");
    expect(run("node -p process.version")).toBe(process.version);
    expect(Object.keys(env).sort()).toEqual(["HOME", "LIVE_ONLY", "PATH", "REALM_AGENT_SHELL", "REALM_LIVE_SEEN_OK", "USER"]);
    expect(env.HOME).not.toBe("/Users/ada");
  });
});

describe("when it does not run or does not pass", () => {
  it("has no room when the disk or the memory is nearly gone", () => {
    expect(noRoom({ freeBytes: 2.9e9, pressure: 1 })).toBe("Only 2.9 GB of disk is free");
    expect(noRoom({ freeBytes: 50e9, pressure: 4 })).toContain("memory");
    expect(noRoom({ freeBytes: 3.1e9, pressure: 2 })).toBeNull();
  });

  it("names the same run on GitHub", () => {
    expect(gitHubCommand({ branch: "x", checks: ["a-live.mjs"], parts: "mid" })).toBe("gh workflow run live-check.yml --ref x -f ref=x -f script=a-live.mjs -f parts=mid");
    expect(gitHubCommand({ branch: "x", checks: ["a-live.mjs", "b-live.mjs"] })).toBe("gh workflow run live-check.yml --ref x -f ref=x -f scripts=a-live.mjs,b-live.mjs");
  });

  it("shows the lines that failed, or the end when none say so", () => {
    expect(failedLines("PASS a\nFAIL b 1\nTOOL FAIL no\nFATAL Error: timeout\n")).toEqual(["FAIL b 1", "FATAL Error: timeout"]);
    expect(failedLines(Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n"))).toHaveLength(15);
  });
});
