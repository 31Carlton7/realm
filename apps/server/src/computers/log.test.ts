import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { CtlError } from "../ctl/errors";
import type { Shell, ShellResult } from "./driver";
import { ComputerLog, KEEP_MS, loggedShell, OUTPUT_TAIL, redact } from "./log";

const TOKEN = `rlm_${"Qx7_k2-Zp9".repeat(4)}abc`;
const DAY = 24 * 60 * 60_000;
const T0 = Date.parse("2026-12-22T10:00:00.000Z");

function clockedLog(o: { maxBytes?: number } = {}) {
  let now = T0;
  const log = new ComputerLog(join(tempDir("realm-computer-log-"), "computers"), { now: () => now, ...o });
  mkdirSync(log.dir, { mode: 0o700 });
  return { log, at: (t: number) => { now = t; }, read: (name = "h1.log") => readFileSync(join(log.dir, name), "utf8") };
}

function shellThat(reply: Partial<ShellResult> | Error): Shell {
  return {
    run: async () => {
      if (reply instanceof Error) throw reply;
      return { code: 0, stdout: "", stderr: "", ...reply };
    },
    put: async () => { if (reply instanceof Error) throw reply; },
    close: async () => {},
  };
}

describe("redact", () => {
  it("takes out an access token, a token-like run, and a private key", () => {
    const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAEbm9uZQ==\n-----END OPENSSH PRIVATE KEY-----";
    expect(redact(`{"token":"${TOKEN}"}`)).toBe('{"token":"[redacted]"}');
    expect(redact(`Authorization: Bearer ${"a".repeat(40)}`)).toBe("Authorization: Bearer [redacted]");
    expect(redact(`before\n${key}\nafter`)).toBe("before\n[redacted]\nafter");
    expect(redact("exit 0 on debian x64, Realm 3.2.0")).toBe("exit 0 on debian x64, Realm 3.2.0");
  });
});

describe("ComputerLog", () => {
  it("writes each computer to its own file, timestamped and redacted, at 0600", () => {
    const { log, read } = clockedLog();
    log.write("h1", `token create said ${TOKEN}`);
    log.write("h2", "tunnel up on 127.0.0.1:50123");
    log.write("h1", "$ uname -sm\nexit 0\nLinux x86_64");
    expect(read()).toBe(`2026-12-22T10:00:00.000Z token create said [redacted]\n2026-12-22T10:00:00.000Z $ uname -sm\n    exit 0\n    Linux x86_64\n`);
    expect(read("h2.log")).toBe("2026-12-22T10:00:00.000Z tunnel up on 127.0.0.1:50123\n");
    expect(statSync(log.file("h1")).mode & 0o777).toBe(0o600);
  });

  it("makes its folder at 0700 when there is none", () => {
    const log = new ComputerLog(join(tempDir("realm-computer-log-"), "logs", "computers"));
    log.write("h1", "first");
    expect(statSync(log.dir).mode & 0o777).toBe(0o700);
  });

  it("moves the file to .log.1 once its first line is 7 days old, so nothing older than 14 days is kept", () => {
    const { log, at, read } = clockedLog();
    log.write("h1", "day 0");
    at(T0 + 7 * DAY - 1);
    log.write("h1", "day 6");
    expect(existsSync(`${log.file("h1")}.1`)).toBe(false);
    at(T0 + 7 * DAY);
    log.write("h1", "day 7");
    expect(read("h1.log.1")).toContain("day 0");
    expect(read("h1.log.1")).toContain("day 6");
    expect(read()).toBe("2026-12-29T10:00:00.000Z day 7\n");
    at(T0 + 14 * DAY);
    log.write("h1", "day 14");
    expect(read("h1.log.1")).not.toContain("day 0");
    expect(read("h1.log.1")).toContain("day 7");
  });

  it("reads when a file was begun from its first line, so a restart keeps the 7-day turn", () => {
    const { log, read } = clockedLog();
    writeFileSync(log.file("h1"), "2026-12-14T10:00:00.000Z written by an earlier run\n");
    log.write("h1", "after the restart");
    expect(read("h1.log.1")).toContain("written by an earlier run");
    expect(read()).toBe("2026-12-22T10:00:00.000Z after the restart\n");
  });

  it("moves the file to .log.1 when it reaches its size, keeping one earlier file", () => {
    const { log, read } = clockedLog({ maxBytes: 200 });
    for (let i = 0; i < 12; i++) log.write("h1", `line ${i} ${"x".repeat(20)}`);
    expect(statSync(log.file("h1")).size).toBeLessThan(200 + 60);
    expect(read("h1.log.1")).toContain("line ");
    expect(read()).toContain("line 11");
    expect(read() + read("h1.log.1")).not.toContain("line 0 ");
  });

  it("deletes the files of a computer nothing has written about for 14 days, and keeps the rest", () => {
    const { log } = clockedLog();
    log.write("old", "removed a while ago");
    writeFileSync(`${log.file("old")}.1`, "older still");
    log.write("new", "still here");
    writeFileSync(join(log.dir, "notes.txt"), "not a log");
    const stale = (T0 - KEEP_MS - 1000) / 1000;
    for (const f of [log.file("old"), `${log.file("old")}.1`, join(log.dir, "notes.txt")]) utimesSync(f, stale, stale);
    log.prune();
    expect(existsSync(log.file("old"))).toBe(false);
    expect(existsSync(`${log.file("old")}.1`)).toBe(false);
    expect(existsSync(log.file("new"))).toBe(true);
    expect(existsSync(join(log.dir, "notes.txt"))).toBe(true);
  });

  it("never throws when the folder cannot be written", () => {
    const parent = tempDir("realm-computer-log-");
    writeFileSync(join(parent, "logs"), "a file where the folder should be");
    expect(() => new ComputerLog(join(parent, "logs", "computers")).write("h1", "lost")).not.toThrow();
  });
});

describe("loggedShell", () => {
  it("logs each command with its exit code and output, and returns what the command did", async () => {
    const lines: string[] = [];
    const r = await loggedShell(shellThat({ code: 3, stdout: "out\n", stderr: "no passwordless sudo\n" }), (t) => lines.push(t)).run("sudo -n true");
    expect(r).toEqual({ code: 3, stdout: "out\n", stderr: "no passwordless sudo\n" });
    expect(lines).toEqual(["$ sudo -n true\nexit 3\nout\nno passwordless sudo"]);
  });

  it("keeps the last 4 KB of output, and a token cut by that edge is still taken out whole", async () => {
    const lines: string[] = [];
    const head = "h".repeat(10_000);
    // The token straddles the 4 KB edge: cut first, its last 30 characters would be too short to look like one.
    const stdout = `${head}\n${TOKEN}${" ".repeat(OUTPUT_TAIL - 31)}end`;
    await loggedShell(shellThat({ stdout }), (t) => lines.push(t)).run("cat big");
    const output = lines[0]!.split("\n").slice(2).join("\n");
    expect(output.length).toBeLessThanOrEqual(OUTPUT_TAIL);
    expect(output.endsWith("end")).toBe(true);
    expect(output).not.toContain(TOKEN.slice(-20));
  });

  it("logs a command or a copy that ssh could not finish, and throws what it threw", async () => {
    const lines: string[] = [];
    const shell = loggedShell(shellThat(new CtlError("HOST_UNREACHABLE", "Connection refused")), (t) => lines.push(t));
    await expect(shell.run("uname -sm")).rejects.toMatchObject({ code: "HOST_UNREACHABLE" });
    await expect(shell.put("/tmp/a.tgz", "/home/realm/a.tgz")).rejects.toMatchObject({ code: "HOST_UNREACHABLE" });
    expect(lines).toEqual(["$ uname -sm\nstopped: Connection refused", "copy of /tmp/a.tgz to /home/realm/a.tgz failed: Connection refused"]);
  });
});
