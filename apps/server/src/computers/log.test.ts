import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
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

  it("keeps a host key's whole fingerprint, and still takes out a token beside it", () => {
    const fp = "SHA256:abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
    expect(redact(`was ${fp}, now ${fp} ${TOKEN}`)).toBe(`was ${fp}, now ${fp} [redacted]`);
    expect(redact(`SHA256:${"a".repeat(40)}`)).toBe("SHA256:[redacted]");
    expect(redact(`SHA256:${"a".repeat(60)}`)).toBe("SHA256:[redacted]");
  });

  it("takes out a private key whose end was cut off, to the end of the text", () => {
    // Short runs with + and / in them, so the token rule alone would leave every line of it.
    const cut = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow+IBAAK/CAQEA\nq9+Zx/3kLm+Wd";
    expect(redact(`before\n${cut}`)).toBe("before\n[redacted]");
  });
});

describe("ComputerLog", () => {
  afterEach(() => { vi.useRealTimers(); });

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

  it("deletes each file once its first line is 14 days old, however recently it was written, and keeps the rest", () => {
    const { log, at } = clockedLog();
    log.write("h1", "day 0");
    at(T0 + 7 * DAY - 1);
    log.write("h1", "day 6");
    // As on a real Mac: the earlier file was last written just before it turned over.
    const lastWrite = (T0 + 7 * DAY - 1) / 1000;
    at(T0 + 7 * DAY);
    log.write("h1", "day 7");
    utimesSync(`${log.file("h1")}.1`, lastWrite, lastWrite);
    writeFileSync(log.file("old"), "2026-12-01T10:00:00.000Z removed a while ago\n");
    writeFileSync(join(log.dir, "notes.txt"), "2026-12-01T10:00:00.000Z not a log\n");

    at(T0 + 14 * DAY - 1);
    log.prune();
    expect(existsSync(`${log.file("h1")}.1`)).toBe(true);
    at(T0 + 14 * DAY);
    log.prune();
    expect(existsSync(`${log.file("h1")}.1`)).toBe(false);
    expect(existsSync(log.file("h1"))).toBe(true);
    expect(existsSync(log.file("old"))).toBe(false);
    expect(existsSync(join(log.dir, "notes.txt"))).toBe(true);
  });

  it("goes by when a file was last written when it has no timestamp to read", () => {
    const { log } = clockedLog();
    writeFileSync(log.file("old"), "");
    writeFileSync(log.file("new"), "");
    const stale = (T0 - KEEP_MS) / 1000;
    utimesSync(log.file("old"), stale, stale);
    log.prune();
    expect(existsSync(log.file("old"))).toBe(false);
    expect(existsSync(log.file("new"))).toBe(true);
  });

  it("prunes when a file turns over, so a server that never restarts still drops old lines", () => {
    const { log, at } = clockedLog();
    writeFileSync(`${log.file("gone")}.1`, "2026-12-01T10:00:00.000Z removed a while ago\n");
    log.write("h1", "day 0");
    expect(existsSync(`${log.file("gone")}.1`)).toBe(true);
    at(T0 + 7 * DAY);
    log.write("h1", "day 7");
    expect(existsSync(`${log.file("gone")}.1`)).toBe(false);
  });

  it("prunes on its clock until stopped", () => {
    vi.useFakeTimers();
    const { log } = clockedLog();
    const old = `${log.file("gone")}.1`;
    const stop = log.pruneEvery(60_000);
    writeFileSync(old, "2026-12-01T10:00:00.000Z removed a while ago\n");
    vi.advanceTimersByTime(60_000);
    expect(existsSync(old)).toBe(false);
    stop();
    writeFileSync(old, "2026-12-01T10:00:00.000Z removed a while ago\n");
    vi.advanceTimersByTime(120_000);
    expect(existsSync(old)).toBe(true);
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

  it("keeps an exec Shell's named processes and file reads, logging the process it starts but never what a file holds", async () => {
    const lines: string[] = [];
    const spawned: string[] = [];
    const exec = { ...shellThat({}), spawn: async (name: string, cmd: string) => { spawned.push(`${name}: ${cmd}`); }, running: async () => true, read: async () => `{"token":"${TOKEN}"}` };
    const logged = loggedShell(exec, (t) => lines.push(t));
    await logged.spawn!("realm-serve", "exec realm serve");
    expect(await logged.running!("realm-serve")).toBe(true);
    expect(await logged.read!("/home/realm/.realm/mac-token.json")).toBe(`{"token":"${TOKEN}"}`);
    expect(spawned).toEqual(["realm-serve: exec realm serve"]);
    expect(lines).toEqual(["$ exec realm serve (as realm-serve)"]);
    expect(loggedShell(shellThat({}), () => {})).not.toHaveProperty("spawn");
  });

  it("keeps the last 4096 characters of output", async () => {
    const lines: string[] = [];
    const stdout = `${Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n")}\nend`;
    await loggedShell(shellThat({ stdout }), (t) => lines.push(t)).run("cat big");
    expect(lines[0]).toBe(`$ cat big\nexit 0\n${stdout.slice(-OUTPUT_TAIL)}`);
  });

  it("drops half a surrogate pair the cut would leave", async () => {
    const lines: string[] = [];
    const rest = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n").slice(0, OUTPUT_TAIL - 1);
    await loggedShell(shellThat({ stdout: `line before\n\u{1F600}${rest}` }), (t) => lines.push(t)).run("cat big");
    expect(lines[0]).toBe(`$ cat big\nexit 0\n${rest}`);
  });

  it("takes out a token cut by the 4096-character edge whole", async () => {
    const lines: string[] = [];
    const head = Array.from({ length: 2000 }, (_, i) => `line ${i}`).join("\n");
    // The token straddles the edge: cut first, its last 30 characters would be too short to look like one.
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
