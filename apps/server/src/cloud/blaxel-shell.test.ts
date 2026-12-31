import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Shell } from "../computers/driver";
import { blaxelShell, PART_BYTES, WAIT_SECONDS } from "./blaxel-shell";

const BASE = "https://sbx-realm-h1.us-pdx-1.bl.run";
const SIGN_IN = { authorization: "Bearer bl-secret", "x-blaxel-workspace": "ws-one" };

type Call = { method: string; path: string; json?: Record<string, unknown>; body?: BodyInit | null; headers: Record<string, string>; redirect?: RequestRedirect };
type Answer = Response | Record<string, unknown> | number;

/** A sandbox API that answers each request from `answer`, and keeps every request it was sent. A number
 *  is a bare status. The request's signal aborts its answer, as fetch does. */
function fakeSandbox(answer: (call: Call, calls: Call[]) => Answer | Promise<Answer>) {
  const calls: Call[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const call: Call = { method: init.method!, path: url.slice(BASE.length), headers: init.headers as Record<string, string>, redirect: init.redirect };
    if (typeof init.body === "string") call.json = JSON.parse(init.body); else call.body = init.body;
    calls.push(call);
    if (init.signal?.aborted) throw new DOMException("aborted", "AbortError");
    const a = await Promise.race([
      answer(call, calls),
      new Promise<never>((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    ]);
    if (a instanceof Response) return a;
    if (typeof a === "number") return new Response(null, { status: a });
    return Response.json(a);
  }) as typeof fetch;
  return { http, calls, said: () => calls.map((c) => `${c.method} ${c.path.replace(/realm-[0-9a-f-]{36}/, "<name>")}`) };
}

const done = (o: { exitCode?: number; stdout?: string; stderr?: string } = {}) => ({ status: o.exitCode === 0 || o.exitCode === undefined ? "completed" : "failed", exitCode: 0, stdout: "", stderr: "", ...o });

/** Answers every command at once with `finished`, and anything else with an empty 200. */
const runsAtOnce = (finished: Record<string, unknown>) => fakeSandbox((c) => (c.path.includes("/wait") ? finished : {}));

describe("running a command in a Blaxel sandbox", () => {
  it("returns its exit code, stdout and stderr, and takes a non-zero exit as the command's own", async () => {
    const s = runsAtOnce(done({ exitCode: 3, stdout: "out\n", stderr: "no such file\n" }));
    expect(await blaxelShell(BASE, SIGN_IN, s.http).run("ls /nowhere")).toEqual({ code: 3, stdout: "out\n", stderr: "no such file\n" });
    expect(s.said()).toEqual(["POST /process", `GET /process/<name>/wait?timeout=${WAIT_SECONDS}`]);
    expect(s.calls[0]!.headers).toMatchObject(SIGN_IN);
  });

  it("gives the command no time limit and does not hold the start open: a long command is waited on in calls under a minute, again and again", async () => {
    let waits = 0;
    const s = fakeSandbox((c) => (c.path.includes("/wait") ? (++waits < 4 ? { status: "running" } : done({ stdout: "built" })) : {}));
    expect(await blaxelShell(BASE, SIGN_IN, s.http).run("make all")).toMatchObject({ code: 0, stdout: "built" });
    expect(waits).toBe(4);
    const start = s.calls[0]!.json!;
    expect(start).not.toHaveProperty("waitForCompletion");
    expect(start).not.toHaveProperty("timeout");
    expect(start).not.toHaveProperty("keepAlive");
    expect(WAIT_SECONDS).toBeLessThan(60);
  });

  it("keeps the command out of Blaxel's process list: a random name, and the command only in its process's variables", async () => {
    const s = runsAtOnce(done());
    const shell = blaxelShell(BASE, SIGN_IN, s.http);
    await shell.run("echo sk-live-123 > ~/.key");
    await shell.run("echo sk-live-123 > ~/.key");
    const [a, b] = [s.calls[0]!.json!, s.calls[2]!.json!];
    expect(a).toEqual({ name: expect.stringMatching(/^realm-[0-9a-f-]{36}$/), command: 'eval "$REALM_COMMAND"', env: { REALM_COMMAND: "echo sk-live-123 > ~/.key" } });
    expect(b.name).not.toBe(a.name);
  });

  it("says what Blaxel refused without its reply, which may quote the command, or the sign-in", async () => {
    const s = fakeSandbox(() => Response.json({ code: "PROCESS_FAILED", error: "could not start: echo sk-live-123" }, { status: 422 }));
    const err = await blaxelShell(BASE, SIGN_IN, s.http).run("echo sk-live-123").catch((e: Error) => e);
    expect(err).toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: "The sandbox refused POST /process: 422 PROCESS_FAILED" });
    const gone = fakeSandbox(() => { throw new Error(`connect ECONNREFUSED ${BASE} Bearer bl-secret`); });
    const unreachable = await blaxelShell(BASE, SIGN_IN, gone.http).run("echo sk-live-123").catch((e: Error) => e);
    expect(unreachable).toMatchObject({ code: "HOST_UNREACHABLE" });
    for (const e of [err, unreachable]) expect((e as Error).message).not.toMatch(/sk-live|bl-secret|ws-one/);
  });

  it("follows no redirect, which would send the command and its stdin on to another host", async () => {
    const s = fakeSandbox((c) => (c.path.endsWith("/stdin") ? new Response(null, { status: 307, headers: { location: "https://elsewhere.example/" } }) : {}));
    await expect(blaxelShell(BASE, SIGN_IN, s.http).run("cat", { stdin: "sk-live-123" })).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: expect.stringMatching(/: 307$/) });
    expect(s.calls.map((c) => c.redirect)).toEqual(s.calls.map(() => "manual"));
  });

  it("feeds stdin through a pipe it closes after, in writes Blaxel accepts", async () => {
    const s = runsAtOnce(done({ stdout: "read" }));
    const stdin = "x".repeat(9 * 1024 * 1024);
    await blaxelShell(BASE, SIGN_IN, s.http).run("wc -c", { stdin });
    expect(s.calls[0]!.json).toMatchObject({ stdin: true });
    expect(s.said()).toEqual(["POST /process", "POST /process/<name>/stdin", "POST /process/<name>/stdin", "POST /process/<name>/stdin", "DELETE /process/<name>/stdin", `GET /process/<name>/wait?timeout=${WAIT_SECONDS}`]);
    const written = s.calls.filter((c) => c.path.endsWith("/stdin") && c.method === "POST").map((c) => (c.body as Buffer).length);
    expect(written.reduce((a, b) => a + b)).toBe(stdin.length);
    expect(Math.max(...written)).toBeLessThan(8 * 1024 * 1024);
    const none = runsAtOnce(done());
    await blaxelShell(BASE, SIGN_IN, none.http).run("true");
    expect(none.calls[0]!.json).not.toHaveProperty("stdin");
  });

  it("reads output past what Blaxel inlines whole, and says so when the sandbox no longer has its start", async () => {
    const tail = "y".repeat(64 * 1024);
    const whole = "x".repeat(200_000) + tail;
    const s = fakeSandbox((c) => {
      if (c.path.includes("/wait")) return done({ stdout: tail, stderr: "short" });
      if (c.path.includes("/logs/raw")) return new Response(whole, { headers: { "x-log-retained-offset": "0" } });
      return {};
    });
    expect(await blaxelShell(BASE, SIGN_IN, s.http).run("cat big")).toEqual({ code: 0, stdout: whole, stderr: "short" });
    expect(s.said()).toContain("GET /process/<name>/logs/raw?stream=stdout");
    const lost = fakeSandbox((c) => (c.path.includes("/wait") ? done({ stdout: tail }) : c.path.includes("/logs/raw") ? new Response(tail, { headers: { "x-log-retained-offset": "4096" } }) : {}));
    await expect(blaxelShell(BASE, SIGN_IN, lost.http).run("cat huge")).rejects.toMatchObject({ code: "OUTPUT_LOST" });
  });

  it("takes a process Blaxel killed, which has no exit code of its own, as a failure", async () => {
    const s = runsAtOnce({ status: "killed", exitCode: -1, stdout: "", stderr: "" });
    expect((await blaxelShell(BASE, SIGN_IN, s.http).run("sleep 1")).code).toBe(1);
  });

  it("kills the command when its signal aborts, and starts nothing for a signal already aborted", async () => {
    const ac = new AbortController();
    const s = fakeSandbox((c) => {
      if (c.path.includes("/wait")) { setTimeout(() => ac.abort(), 10); return new Promise<never>(() => {}); }
      return {};
    });
    await expect(blaxelShell(BASE, SIGN_IN, s.http).run("sleep 600", { signal: ac.signal })).rejects.toMatchObject({ code: "STEP_STOPPED" });
    expect(s.said()).toEqual(["POST /process", `GET /process/<name>/wait?timeout=${WAIT_SECONDS}`, "DELETE /process/<name>/kill"]);
    expect(s.calls[2]!.path).toBe(`/process/${s.calls[0]!.json!.name}/kill`);
    const none = runsAtOnce(done());
    await expect(blaxelShell(BASE, SIGN_IN, none.http).run("true", { signal: AbortSignal.abort() })).rejects.toMatchObject({ code: "STEP_STOPPED" });
    expect(none.calls).toHaveLength(0);
  });
});

describe("a Blaxel command that fails part way", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["its stdin write", (c: { path: string; method: string }) => c.path.endsWith("/stdin") && c.method === "POST"],
    ["its wait", (c: { path: string }) => c.path.includes("/wait")],
    ["reading its output", (c: { path: string }) => c.path.includes("/logs/raw")],
  ])("kills the process when %s fails, and reports that failure, not the kill's", async (_what, fails) => {
    const s = fakeSandbox((c) => {
      if (c.path.endsWith("/kill")) return 500;
      if (fails(c)) return Response.json({ code: "BROKEN" }, { status: 502 });
      return c.path.includes("/wait") ? done({ stdout: "x".repeat(64 * 1024) }) : {};
    });
    const err = await blaxelShell(BASE, SIGN_IN, s.http).run("cat", { stdin: "input" }).catch((e: Error) => e);
    expect(err).toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: expect.stringMatching(/: 502 BROKEN$/) });
    expect(s.said().at(-1)).toBe("DELETE /process/<name>/kill");
    expect(s.calls.at(-1)!.path).toBe(`/process/${s.calls[0]!.json!.name}/kill`);
  });

  it.each([
    ["a command's kill", /\/kill$/, (shell: Shell) => shell.run("sleep 600")],
    ["an upload's abort", /\/abort$/, (shell: Shell, file: string) => shell.put(file, "/home/realm/it.bin")],
    ["the .part's removal", /\/wait/, (shell: Shell, file: string) => shell.put(file, "/home/realm/it.bin")],
  ])("reports the failure even when %s never answers", async (_what, silent, fail) => {
    const soon = AbortSignal.timeout(20);
    vi.spyOn(AbortSignal, "timeout").mockReturnValue(soon);
    let broken = false;
    const s = fakeSandbox((c) => {
      if (broken && silent.test(c.path)) return new Promise<never>(() => {});
      if (c.path.includes("/initiate/")) return { uploadId: "up-1" };
      if (c.path.includes("partNumber") || (c.path.includes("/wait") && silent.source.includes("kill"))) { broken = true; return Response.json({ code: "BROKEN" }, { status: 502 }); }
      return c.path.includes("/wait") ? done() : {};
    });
    const file = join(tempDir("realm-blaxel-put-"), "it.bin");
    writeFileSync(file, "it");
    await expect(fail(blaxelShell(BASE, SIGN_IN, s.http), file)).rejects.toMatchObject({ message: expect.stringMatching(/: 502 BROKEN$/) });
  });
});

describe("Blaxel processes a sandbox keeps running", () => {
  it("gives every process the home it is given, besides the command", async () => {
    const s = runsAtOnce(done());
    await blaxelShell(BASE, SIGN_IN, s.http, "/home/realm").run("ls");
    expect(s.calls[0]!.json!.env).toEqual({ REALM_COMMAND: "ls", HOME: "/home/realm" });
  });

  it("starts a named process in place of one of that name, without waiting for it or keeping the sandbox awake", async () => {
    const s = fakeSandbox((c) => (c.path.endsWith("/kill") ? 404 : {}));
    await blaxelShell(BASE, SIGN_IN, s.http, "/home/realm").spawn!("realm-serve", "exec realm serve");
    expect(s.said()).toEqual(["DELETE /process/realm-serve/kill", "POST /process"]);
    expect(s.calls[1]!.json).toEqual({ name: "realm-serve", command: 'eval "$REALM_COMMAND"', env: { REALM_COMMAND: "exec realm serve", HOME: "/home/realm" } });
  });

  it("asks the process list whether a named process runs: one Blaxel has not got does not", async () => {
    const answer = (status: string | null) => fakeSandbox(() => (status === null ? 404 : { name: "realm-serve", status }));
    expect(await blaxelShell(BASE, SIGN_IN, answer("running").http).running!("realm-serve")).toBe(true);
    for (const status of ["completed", "failed", "killed", null]) expect(await blaxelShell(BASE, SIGN_IN, answer(status).http).running!("realm-serve")).toBe(false);
    const broken = fakeSandbox(() => 500);
    await expect(blaxelShell(BASE, SIGN_IN, broken.http).running!("realm-serve")).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED" });
    expect(broken.said()).toEqual(["GET /process/realm-serve"]);
  });

  it("reads a file through the filesystem API, so its content is in no process's output", async () => {
    const s = fakeSandbox(() => new Response('{"token":"rlm_x"}'));
    expect(await blaxelShell(BASE, SIGN_IN, s.http).read!("/home/realm/.realm/mac-token.json")).toBe('{"token":"rlm_x"}');
    expect(s.said()).toEqual(["GET /filesystem/%2Fhome/realm/.realm/mac-token.json"]);
    expect(s.calls[0]!.headers).toMatchObject({ ...SIGN_IN, accept: "application/octet-stream" });
    await expect(blaxelShell(BASE, SIGN_IN, s.http).read!("mac-token.json")).rejects.toMatchObject({ code: "USAGE" });
  });
});

describe("copying a file into a Blaxel sandbox", () => {
  /** A sandbox whose commands all succeed and whose multipart upload hands out etags. */
  function uploads(o: { failPart?: number; abortOn?: AbortController } = {}) {
    return fakeSandbox((c) => {
      if (c.path.includes("/wait")) return done();
      if (c.path.startsWith("/filesystem-multipart/initiate/")) return { uploadId: "up-1" };
      const part = /partNumber=(\d+)/.exec(c.path)?.[1];
      if (part) {
        if (Number(part) === o.failPart) return 500;
        if (Number(part) === 2) o.abortOn?.abort();
        return { etag: `etag-${part}` };
      }
      return {};
    });
  }
  const commands = (calls: Call[]) => calls.filter((c) => c.path === "/process").map((c) => (c.json!.env as { REALM_COMMAND: string }).REALM_COMMAND);
  const local = (bytes: number) => { const f = join(tempDir("realm-blaxel-put-"), "realm.tar.gz"); writeFileSync(f, Buffer.alloc(bytes, 7)); return f; };

  it("sends it up in parts to a private .part beside the destination, and moves it into place only when all of it is there", async () => {
    const size = 2 * PART_BYTES + 1234;
    const s = uploads();
    const seen: number[] = [];
    await blaxelShell(BASE, SIGN_IN, s.http).put(local(size), "/home/realm/.realm/download/realm 1.tar.gz", { onProgress: (n, total) => { expect(total).toBe(size); seen.push(n); } });
    const initiate = s.calls.find((c) => c.path.includes("/initiate/"))!;
    expect(initiate.path).toBe("/filesystem-multipart/initiate/%2Fhome/realm/.realm/download/realm%201.tar.gz.part");
    expect(initiate.json).toEqual({ permissions: "0600" });
    const parts = s.calls.filter((c) => c.path.includes("partNumber"));
    expect(parts.map((c) => ((c.body as FormData).get("file") as Blob).size)).toEqual([PART_BYTES, PART_BYTES, 1234]);
    expect(s.calls.find((c) => c.path.endsWith("/complete"))!.json).toEqual({ parts: [1, 2, 3].map((n) => ({ partNumber: n, etag: `etag-${n}` })) });
    expect(seen).toEqual([PART_BYTES, 2 * PART_BYTES, size]);
    const ran = commands(s.calls);
    expect(ran[0]).toBe("umask 077 && mkdir -p /home/realm/.realm/download");
    expect(ran[1]).toBe(`[ $(wc -c < '/home/realm/.realm/download/realm 1.tar.gz.part') -eq ${size} ] && mv '/home/realm/.realm/download/realm 1.tar.gz.part' '/home/realm/.realm/download/realm 1.tar.gz' || { rm -f '/home/realm/.realm/download/realm 1.tar.gz.part'; exit 1; }`);
  });

  it("drops the upload and the .part when a part fails, and never moves anything into place", async () => {
    const s = uploads({ failPart: 2 });
    await expect(blaxelShell(BASE, SIGN_IN, s.http).put(local(2 * PART_BYTES), "/home/realm/it.bin")).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED" });
    expect(s.said()).toContain("DELETE /filesystem-multipart/up-1/abort");
    expect(s.said()).not.toContain("POST /filesystem-multipart/up-1/complete");
    expect(commands(s.calls).at(-1)).toBe("rm -f /home/realm/it.bin.part");
    expect(commands(s.calls).some((c) => c.includes("mv "))).toBe(false);
  });

  it("stops a copy when its signal aborts, and leaves nothing half-written in place", async () => {
    const ac = new AbortController();
    const s = uploads({ abortOn: ac });
    await expect(blaxelShell(BASE, SIGN_IN, s.http).put(local(3 * PART_BYTES), "/home/realm/it.bin", { signal: ac.signal })).rejects.toMatchObject({ code: "STEP_STOPPED" });
    expect(s.said()).toContain("DELETE /filesystem-multipart/up-1/abort");
    expect(s.said()).not.toContain("POST /filesystem-multipart/up-1/complete");
    expect(commands(s.calls).some((c) => c.includes("mv "))).toBe(false);
  });

  it("copies only to a full path, as Blaxel's routes read a relative one from somewhere else", async () => {
    await expect(blaxelShell(BASE, SIGN_IN, uploads().http).put(local(1), "it.bin")).rejects.toMatchObject({ code: "USAGE" });
  });
});
