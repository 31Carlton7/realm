import { describe, it, expect, afterEach, vi } from "vitest";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, symlink, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { SessionEvent, SessionEventOf, SessionEventType } from "@realm/contracts";
import { AcpAdapter, acpBootFailureMessage, acpContextBlock, acpMcpServers, MAX_FS_READ_BYTES, pickAcpOption, sliceLines, type AcpAgentSpec } from "./acp-adapter";
import { JsonRpcCallError, StdioJsonRpc } from "../jsonrpc/stdio";
import type { AgentHandle, StartOptions } from "../types";

/**
 * Every assertion in this file is gated on a real child process: node cold start, module load and at least one
 * round trip. vitest's 1000 ms default is routinely too tight for that on a loaded two-core CI runner, and a
 * longer bound costs nothing when the assertion passes.
 */
const waitFor = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 10_000, interval: 25 });

const FAKE = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));
const spec = (o: Partial<AcpAgentSpec> = {}): AcpAgentSpec => ({
  kind: "acp:cursor", bin: process.execPath, args: [FAKE],
  label: "Cursor", loginHint: "Run `cursor-agent login`.", ...o,
});
const newAdapter = (o: Partial<AcpAgentSpec> = {}) => new AcpAdapter(spec(o));
const startOpts = (o: Partial<StartOptions> = {}): StartOptions => ({ cwd: process.cwd(), mcpServers: [], ...o });

/** Drains the handle's event stream into an array the assertions poll with `waitFor`. */
function drain(h: AgentHandle) {
  live.push(h);
  const evs: SessionEvent[] = [];
  const done = (async () => { for await (const e of h.events) evs.push(e); })();
  return { evs, done };
}

/** Every handle a test drained. A failing assertion skips the test's own dispose(); this stops that leaking a
 *  child process into the rest of the run. */
const live: AgentHandle[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const h of live.splice(0)) await h.dispose().catch(() => {});
});
const types = (evs: SessionEvent[]) => evs.map((e) => e.type);
const statuses = (evs: SessionEvent[]) => evs.filter((e) => e.type === "status").map((e) => e.payload.status);
const of = <T extends SessionEventType>(evs: SessionEvent[], t: T) => evs.filter((e) => e.type === t) as SessionEventOf<T>[];
const texts = (evs: SessionEvent[]) => of(evs, "assistant_text").map((e) => e.payload.text);
const errors = (evs: SessionEvent[]) => of(evs, "error").map((e) => e.payload.message);
/** Everything the agent has said so far, streamed or settled. */
const said = (evs: SessionEvent[]) => [...texts(evs), ...of(evs, "assistant_delta").map((e) => e.payload.delta)].join("");

/**
 * Fakes the clock that `bootTimeoutMs` runs on, and returns `asked(method)`: it resolves once the adapter has
 * sent the agent that request, with the request's answer. The bound covers every boot call, initialize
 * included, so on a real clock a node cold start slower than the bound fails boot before the call under test
 * is even sent.
 */
function fakeBootClock() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  type Sent = { answer: Promise<unknown> };
  const sent = new Map<string, Promise<Sent>>();
  const onSent = new Map<string, (s: Sent) => void>();
  const asked = (method: string) => {
    if (!sent.has(method)) sent.set(method, new Promise((resolve) => onSent.set(method, resolve)));
    return sent.get(method)!;
  };
  const request = StdioJsonRpc.prototype.request;
  vi.spyOn(StdioJsonRpc.prototype, "request").mockImplementation(function (this: StdioJsonRpc, method: string, params?: unknown) {
    const answer = request.call(this, method, params);
    void asked(method);
    onSent.get(method)!({ answer });
    return answer;
  });
  return asked;
}

/** Boots a session and waits for the first terminal event of boot: `init` or `error`. */
async function booted(o: Partial<StartOptions> = {}, s: Partial<AcpAgentSpec> = {}) {
  const adapter = newAdapter(s);
  const handle = adapter.start(startOpts(o));
  const { evs, done } = drain(handle);
  await waitFor(() => expect(types(evs).some((t) => t === "init" || t === "error")).toBe(true));
  return { adapter, handle, evs, done };
}

/** Runs one turn and waits for it to settle back to idle. */
async function turn(handle: AgentHandle, evs: SessionEvent[], text: string) {
  const before = statuses(evs).length;
  await handle.send({ text, attachments: [] });
  await waitFor(() => expect(statuses(evs).slice(before).at(-1)).toBe("idle"));
}

const ALLOW_ONLY = [
  { optionId: "a1", name: "Allow once", kind: "allow_once" },
  { optionId: "a2", name: "Always allow", kind: "allow_always" },
];
const FULL = [...ALLOW_ONLY, { optionId: "r1", name: "Reject", kind: "reject_once" }, { optionId: "r2", name: "Always reject", kind: "reject_always" }];

describe("plans", () => {
  it("keeps a full-replacement plan on ONE card for the whole turn, across the tool calls between revisions", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PLAN it", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    const plans = of(evs, "plan");
    // The mutant: `plan` back in the parsed-and-dropped list. ACP's plan is the only plan a Cursor or
    // Gemini session ever produces, so dropping it means those agents can never show one at all.
    expect(plans).toHaveLength(2);
    expect(new Set(plans.map((e) => e.payload.planId)).size).toBe(1);
    expect(plans.at(-1)!.payload.steps).toEqual([
      { text: "Read the spec", status: "completed" }, { text: "Write the code", status: "in_progress" }]);
    // Entries carry no prose, and none is invented for them.
    expect(plans.every((e) => e.payload.text === undefined)).toBe(true);
  });

  it("gives the NEXT turn its own plan card rather than overwriting the last turn's", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PLAN one", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    await handle.send({ text: "PLAN two", attachments: [] });
    await waitFor(() => expect(of(evs, "plan")).toHaveLength(4));
    // The mutant: never clearing the id on flush. The second turn's plan would land on the first
    // turn's card and erase what the agent set out to do the first time.
    expect(new Set(of(evs, "plan").map((e) => e.payload.planId)).size).toBe(2);
  });
});

describe("elicitation — the agent asking the user, on Realm's card", () => {
  it("declares both modes at initialize, so an agent may ask at all", async () => {
    // THE MUTANT: leave `elicitation` out of clientCapabilities. A real agent must not ask a client that
    // did not offer, and the fake does as a real one must: it says so instead of asking.
    const { handle, evs } = await booted();
    await handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request").length + said(evs).length).toBeGreaterThan(0));
    expect(said(evs)).not.toContain("elicitation not offered");
    expect(of(evs, "permission_request")).toHaveLength(1);
  });

  it("draws a form as the card, naming the agent, and accepts with the form's own values", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(statuses(evs).at(-1)).toBe("waiting_permission");
    expect(req.ask).toMatchObject({ asker: { kind: "agent", name: "Cursor", agent: "acp:cursor" }, mode: "form",
      questions: [{ id: "strategy", prompt: "How should I approach this refactoring?", kind: "choice", required: true }] });
    handle.respondPermission(req.requestId, "allow", { strategy: "balanced" });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(texts(evs).join("")).toContain('elicited {"action":"accept","content":{"strategy":"balanced"}}');
    expect(of(evs, "permission_response")[0]!.payload).toEqual({ requestId: req.requestId, decision: "allow", answers: { strategy: "balanced" } });
  });

  it("declines what the user declined, and cancels what a stopped turn left open", async () => {
    const declined = await booted();
    await declined.handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(declined.evs, "permission_request")).toHaveLength(1));
    declined.handle.respondPermission(of(declined.evs, "permission_request")[0]!.payload.requestId, "deny");
    await waitFor(() => expect(texts(declined.evs).join("")).toContain('"action":"decline"'));

    const stopped = await booted();
    await stopped.handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(stopped.evs, "permission_request")).toHaveLength(1));
    await stopped.handle.interrupt();
    await waitFor(() => expect(said(stopped.evs)).toContain('"action":"cancel"'));
  });

  it("accepts a page to open as consent alone", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ELICITURL", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.ask?.questions[0]).toMatchObject({ kind: "link", url: "https://accounts.example.com/connect?x=1" });
    handle.respondPermission(req.requestId, "allow", { url: "opened" });
    await waitFor(() => expect(texts(evs).join("")).toContain('elicited {"action":"accept"}'));
  });
});

describe("pickAcpOption", () => {
  it("prefers allow_once for allow and falls back to allow_always", () => {
    expect(pickAcpOption("allow", FULL)).toBe("a1");
    expect(pickAcpOption("allow", [FULL[1]!, FULL[2]!])).toBe("a2");
  });

  it("prefers allow_always for allow_always and falls back to allow_once", () => {
    expect(pickAcpOption("allow_always", FULL)).toBe("a2");
    expect(pickAcpOption("allow_always", [FULL[0]!, FULL[2]!])).toBe("a1");
  });

  it("prefers reject_once for deny and falls back to reject_always", () => {
    expect(pickAcpOption("deny", FULL)).toBe("r1");
    expect(pickAcpOption("deny", [FULL[0]!, FULL[3]!])).toBe("r2");
  });

  it("returns null rather than degrading a deny into an allow", () => {
    // The caller answers {outcome:"cancelled"} on null. Falling back to options[0] here would silently
    // execute the very tool call the user just rejected.
    expect(pickAcpOption("deny", ALLOW_ONLY)).toBeNull();
    expect(pickAcpOption("deny", [])).toBeNull();
  });

  it("returns null when no option matches an allow either", () => {
    expect(pickAcpOption("allow", [FULL[2]!])).toBeNull();
    expect(pickAcpOption("allow_always", [FULL[3]!])).toBeNull();
    expect(pickAcpOption("allow", [])).toBeNull();
  });

  it("ignores malformed options instead of picking them", () => {
    expect(pickAcpOption("allow", [null, 7, { name: "no kind" }, { optionId: "x", kind: "allow_once" }])).toBe("x");
    expect(pickAcpOption("allow", [{ kind: "allow_once" }])).toBeNull(); // no optionId to echo back
  });
});

describe("sliceLines", () => {
  const FOUR = "one\ntwo\nthree\nfour\n";

  it("returns the whole file when the agent asked for no window", () => {
    expect(sliceLines(FOUR, undefined, undefined)).toBe(FOUR);
    expect(sliceLines(FOUR, null, null)).toBe(FOUR);
  });

  it("honours limit on its own", () => {
    expect(sliceLines(FOUR, undefined, 2)).toBe("one\ntwo");
    expect(sliceLines(FOUR, null, 1)).toBe("one");
  });

  it("clamps a line before the start of the file", () => {
    expect(sliceLines(FOUR, 0, 1)).toBe("one");
    expect(sliceLines(FOUR, -5, 1)).toBe("one");
  });
});

describe("acpBootFailureMessage", () => {
  const SPEC = { label: "Cursor", loginHint: "Run `cursor-agent login`." };
  const AUTH = [{ id: "cursor_login", name: "Cursor Login" }];

  it("leaves a non-protocol failure alone", () => {
    // A missing binary or a dead pipe is not a login problem; appending the hint would misdirect the user.
    const msg = acpBootFailureMessage(new Error("spawn cursor-agent ENOENT"), SPEC, AUTH);
    expect(msg).toBe("spawn cursor-agent ENOENT");
  });

  it("names the agent, the auth methods and the hint on -32000", () => {
    const msg = acpBootFailureMessage(new JsonRpcCallError(-32000, "API key is missing.", undefined), SPEC, AUTH);
    expect(msg).toContain("Cursor");
    expect(msg).toContain("sign in");
    expect(msg).toContain("API key is missing.");
    expect(msg).toContain("Cursor Login");
    expect(msg).toContain("Run `cursor-agent login`.");
  });

  it("echoes Cursor's -32603 data verbatim and still appends the hint", () => {
    const e = new JsonRpcCallError(-32603, "Internal error", { message: "Failed to initialize session services", details: "[unauthenticated] Error" });
    const msg = acpBootFailureMessage(e, SPEC, AUTH);
    expect(msg).toContain("Internal error");
    expect(msg).toContain("Failed to initialize session services");
    expect(msg).toContain("[unauthenticated] Error");
    expect(msg).toContain("Run `cursor-agent login`.");
    expect(msg).not.toContain("sign in"); // -32603 is generic: do not claim to know it is an auth problem
  });

  it("falls back to auth method ids and copes with no auth methods at all", () => {
    const e = new JsonRpcCallError(-32000, "nope", undefined);
    expect(acpBootFailureMessage(e, SPEC, [{ id: "vertex-ai" }])).toContain("vertex-ai");
    const bare = acpBootFailureMessage(e, SPEC, []);
    expect(bare).not.toContain("Sign-in methods");
    expect(bare).toContain("Run `cursor-agent login`.");
  });
});

describe("AcpAdapter", () => {

  it("probes the configured binary and tags the result with its kind", async () => {
    const good = await newAdapter().probe(); // process.execPath --version
    expect(good).toMatchObject({ kind: "acp:cursor", available: true, loggedIn: null });
    expect(good.version).toMatch(/^v?\d/);
    const bad = await newAdapter({ kind: "acp:gemini", bin: "/nonexistent/acp-bin" }).probe();
    expect(bad).toMatchObject({ kind: "acp:gemini", available: false, version: null });
  });

  it("spawns the child in the session's cwd and lets session env override the spec's", async () => {
    const dir = await realpath(tempDir("realm-acp-"));
    const png = join(dir, "shot.png");
    await writeFile(png, Buffer.from([1, 2, 3, 4]));
    // The spec's env is a default for the agent; a session's own env is the more specific value and wins.
    const { handle, evs } = await booted({ cwd: dir, env: { FAKE_ACP_NOIMAGE: "" } }, { env: { FAKE_ACP_NOIMAGE: "1" } });
    await handle.send({ text: "ECHO", attachments: [{ path: png, mime: "image/png" }] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect((JSON.parse(texts(evs)[0]!) as Record<string, unknown>[])[1]).toMatchObject({ type: "image" });
    await turn(handle, evs, "REVEAL");
    expect((JSON.parse(texts(evs)[1]!) as { cwd: string }).cwd).toBe(dir);
    await handle.dispose();
  });

  it("fails the session when the agent answers session/new without a session id", async () => {
    const { evs, done } = await booted({}, { env: { FAKE_ACP_NOSESSIONID: "1" } });
    await done;
    expect(errors(evs)[0]).toContain("Cursor did not return a session id");
    expect(statuses(evs)).toEqual(["error", "ended"]);
  });

  it("survives a malformed authMethods on the failure path", async () => {
    const { evs, done } = await booted({}, { env: { FAKE_ACP_AUTHFAIL: "1", FAKE_ACP_BADAUTH: "1" } });
    await done;
    expect(errors(evs)[0]).toContain("Run `cursor-agent login`.");
    expect(errors(evs)[0]).not.toContain("Sign-in methods");
    expect(statuses(evs)).toEqual(["error", "ended"]);
  });

  it("emits init then a full streaming turn, and never a user_message", async () => {
    const { handle, evs } = await booted();
    const init = of(evs, "init")[0]!;
    expect(init.payload.providerSessionId).toBe("sess_0");
    expect(init.payload.model).toBe("fake-model-1");
    expect(init.payload.cwd).toBe(process.cwd());
    expect(statuses(evs)).toEqual(["idle"]);

    await turn(handle, evs, "hi");
    expect(of(evs, "assistant_delta").map((e) => e.payload.delta)).toEqual(["Hel", "lo"]);
    expect(texts(evs)).toEqual(["Hello"]);
    expect(of(evs, "thinking").map((e) => e.payload.text)).toEqual(["pondering"]);
    expect(statuses(evs)).toEqual(["idle", "running", "idle"]);
    // SessionService emits user_message itself; a second one from the adapter would double every message.
    expect(types(evs)).not.toContain("user_message");
    expect(errors(evs)).toEqual([]);
    await handle.dispose();
  });

  it("accepts a send that arrives before the boot has finished", async () => {
    const handle = newAdapter().start(startOpts());
    const { evs } = drain(handle);
    await handle.send({ text: "hi", attachments: [] }); // no wait for init
    await waitFor(() => expect(texts(evs)).toEqual(["Hello"]));
    expect(types(evs).indexOf("init")).toBeLessThan(types(evs).indexOf("assistant_text"));
    await handle.dispose();
  });

  it("reports a child that dies during the handshake once, then ends", async () => {
    const handle = newAdapter({ args: ["-e", "process.exit(3)"] }).start(startOpts());
    const { evs, done } = drain(handle);
    await done;
    expect(errors(evs)).toHaveLength(1);
    expect(errors(evs)[0]).toMatch(/exited/);
    expect(statuses(evs)).toEqual(["error", "ended"]);
  });

  it("returns from send() without waiting for the turn to finish", async () => {
    const { handle, evs } = await booted();
    const t0 = Date.now();
    await handle.send({ text: "HANG", attachments: [] });
    const elapsed = Date.now() - t0;
    // session/prompt stays pending for the whole turn. SessionService.send() awaits this, and the RPC method
    // awaits that, so awaiting the prompt would hang the WebSocket call for the length of the turn.
    expect(elapsed).toBeLessThan(1000);
    await waitFor(() => expect(statuses(evs)).toEqual(["idle", "running"]));
    await handle.interrupt();
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    // The connection survives cancellation: the agent flushed "bye" before resolving, and the next turn works.
    expect(texts(evs)).toEqual(["bye"]);
    expect(errors(evs)).toEqual([]);
    await turn(handle, evs, "again");
    expect(texts(evs)).toEqual(["bye", "Hello"]);
    await handle.dispose();
  });

  it("counts a turn's tokens off the prompt result, once, only for an agent whose counts were checked", async () => {
    const { handle, evs } = await booted({}, { promptUsage: true });
    await turn(handle, evs, "USAGE");
    expect(of(evs, "usage").map((e) => e.payload)).toEqual([
      { costUsd: 0, inputTokens: 2302, outputTokens: 20, numTurns: 1, cacheReadTokens: 17549, cacheWriteTokens: 0 },
    ]);
    expect(types(evs).indexOf("usage")).toBeLessThan(types(evs).lastIndexOf("status"));
    await handle.dispose();

    const other = await booted();
    await turn(other.handle, other.evs, "USAGE");
    expect(of(other.evs, "usage")).toEqual([]);
    await other.handle.dispose();
  });

  it("settles a stopped turn as interrupted and a finished one as a plain idle", async () => {
    // The session service keeps messages queued before Stop parked only on an interrupted idle; a
    // plain one would drain them.
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(statuses(evs)).toEqual(["idle", "running"]));
    await handle.interrupt();
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(of(evs, "status").at(-1)!.payload).toEqual({ status: "idle", interrupted: true });
    await turn(handle, evs, "again");
    expect(of(evs, "status").at(-1)!.payload).toEqual({ status: "idle" });
    await handle.dispose();
  });

  it.each([
    ["PERMITEDIT", { command: "str_replace", path: "a.ts" }],
    ["PERMITOTHER", { command: "lookup", path: "a.ts" }],
  ])("names no command on a request for a call that runs none, whatever its input calls a command (%s)", async (text, input) => {
    const { handle, evs } = await booted();
    await handle.send({ text, attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.input).toEqual(input);
    expect(req.command).toBeUndefined();
    await handle.dispose();
  });

  it("bridges a permission request, allows it, and surfaces the tool result", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(statuses(evs)).toEqual(["idle", "running", "waiting_permission"]);
    // The request's toolCall is a sparse patch carrying only toolCallId, so both the name and the input come
    // from the tool_call the mapper already recorded.
    expect(req.toolName).toBe("Run step 0");
    expect(req.title).toBe("Run step 0");
    expect(req.input).toEqual({ command: "echo 0" });
    // The call says it runs a command, so the request carries the command its title may not.
    expect(req.command).toBe("echo 0");
    expect(req.suggestions).toHaveLength(3);
    expect(req.suggestions[0]).toMatchObject({ optionId: "allow-once", kind: "allow_once" });

    handle.respondPermission(req.requestId, "allow");
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(of(evs, "permission_response")[0]!.payload).toEqual({ requestId: req.requestId, decision: "allow" });
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "outcome:allow-once", isError: false });
    expect(statuses(evs)).toEqual(["idle", "running", "waiting_permission", "running", "idle"]);
    await handle.dispose();
  });

  it("allows every permission request itself under Full access, and asks again once the session leaves it", async () => {
    /* A scheduled task's run on Cursor: ACP has no mode for Full access, so the request is where Realm
       holds it. THE MUTANT: the request carded anyway — the run waits on a person who is not there. */
    const { handle, evs } = await booted({ permissionMode: "bypassPermissions" });
    await turn(handle, evs, "PERMIT");
    expect(of(evs, "permission_request")).toEqual([]);
    expect(statuses(evs)).not.toContain("waiting_permission");
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "outcome:allow-once", isError: false });
    await handle.setOptions({ permissionMode: "default" });
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    await handle.dispose();
  });

  it("echoes the reject option a deny maps to", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "deny");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "outcome:reject-once", isError: true });
    await handle.dispose();
  });

  it("answers cancelled — never an allow — when the agent offers no reject option", async () => {
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_ALLOWONLY: "1" } });
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "deny");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload.content).toBe("outcome:cancelled");
    await handle.dispose();
  });

  it("raises waiting_permission once while two requests are open", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PERMIT2", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(2));
    expect(statuses(evs).filter((s) => s === "waiting_permission")).toHaveLength(1);
    const [a, b] = of(evs, "permission_request").map((e) => e.payload.requestId);
    handle.respondPermission(a!, "allow");
    // A positive signal rather than one macrotask: the agent completes that call as soon as it is answered,
    // so its tool_result is proof the answer was delivered and acted on.
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    // One answer does not end the wait — the other request is still open.
    expect(statuses(evs).at(-1)).toBe("waiting_permission");
    handle.respondPermission(b!, "allow_always");
    await waitFor(() => expect(statuses(evs).filter((s) => s === "running")).toHaveLength(2));
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(statuses(evs)).toEqual(["idle", "running", "waiting_permission", "running", "idle"]);
    expect(of(evs, "tool_result").map((e) => e.payload.content).sort()).toEqual(["outcome:allow-always", "outcome:allow-once"]);
    await handle.dispose();
  });

  it("cancels every open permission on interrupt without killing the connection", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    await handle.interrupt();
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload.content).toBe("outcome:cancelled");
    expect(of(evs, "permission_response")).toHaveLength(1);
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(types(evs)).not.toContain("error");
    await handle.dispose();
  });

  it("drops the session/load replay instead of appending it to the transcript", async () => {
    const { handle, evs } = await booted({ resume: "sess_prev" });
    expect(of(evs, "init")[0]!.payload.providerSessionId).toBe("sess_prev");
    // Realm already persisted this conversation; re-emitting the replay would duplicate every turn.
    expect(types(evs)).not.toContain("assistant_text");
    expect(types(evs)).not.toContain("assistant_delta");
    expect(types(evs)).not.toContain("tool_call");
    // …and the flag is cleared afterwards, or the session would be permanently mute.
    await turn(handle, evs, "hi");
    expect(texts(evs)).toEqual(["Hello"]);
    await handle.dispose();
  });

  it("loads the resumed session with cwd and mcpServers", async () => {
    const { handle, evs } = await booted({ resume: "sess_prev" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { loadParams: unknown; newParams: unknown };
    expect(journal.loadParams).toEqual({ sessionId: "sess_prev", cwd: process.cwd(), mcpServers: [] });
    expect(journal.newParams).toBeNull(); // a successful load must not also start a fresh session
    expect(of(evs, "init")[0]!.payload.resumeOutcome).toBe("continued");
    await handle.dispose();
  });

  it("starts a new session when the agent does not advertise loadSession, and says it was never asked", async () => {
    const { handle, evs } = await booted({ resume: "sess_prev" }, { env: { FAKE_ACP_NOLOAD: "1" } });
    expect(of(evs, "init")[0]!.payload.providerSessionId).toBe("sess_0");
    // MUTANT: leave this unreported and the transcript above the new session reads as the agent's own
    // context, when the agent has never seen a word of it.
    expect(of(evs, "init")[0]!.payload.resumeRequested).toBe(true);
    expect(of(evs, "init")[0]!.payload.resumeOutcome).toBe("unsupported");
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { loadParams: unknown; newParams: unknown };
    expect(journal.loadParams).toBeNull();
    expect(journal.newParams).toMatchObject({ cwd: process.cwd() });
    await handle.dispose();
  });

  it("falls back to a new session when session/load fails", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ resume: "sess_prev", onLog: (l) => logs.push(l) }, { env: { FAKE_ACP_LOADFAIL: "1" } });
    expect(of(evs, "init")[0]!.payload.providerSessionId).toBe("sess_0");
    expect(errors(evs)).toEqual([]); // a failed resume is recoverable, not a session failure
    expect(logs.join("\n")).toContain("no such session on disk");
    // …and it is now told to the user as well as to the log, which is the one place they cannot see.
    expect(of(evs, "init")[0]!.payload.resumeOutcome).toBe("declined");
    // The flag is cleared by the failure too, so the fresh session is not mute.
    await turn(handle, evs, "hi");
    expect(texts(evs)).toEqual(["Hello"]);
    await handle.dispose();
  });

  describe("Realm's context at the top of the first prompt (AGENT_MEMORY_CHANNEL firstPrompt)", () => {
    const CONTEXT = "# Space memory\n\nMEMORY_MARKER_4417: the user deploys from main.";
    /** The `prompt` array the agent received, as its ECHO turn sends it back. */
    const echoed = (evs: SessionEvent[], n: number) => JSON.parse(texts(evs)[n]!) as { type: string; text?: string }[];
    const carries = (blocks: { text?: string }[]) => blocks.filter((b) => b.text?.includes("MEMORY_MARKER_4417")).length;

    it("rides once, as its own tagged block ahead of the user's words, and never on a later turn", async () => {
      const { handle, evs } = await booted({ systemContext: CONTEXT });
      await turn(handle, evs, "ECHO first");
      await turn(handle, evs, "ECHO second");
      const [first, second] = [echoed(evs, 0), echoed(evs, 1)];
      expect(first).toHaveLength(2);
      expect(first[0]).toEqual(acpContextBlock(CONTEXT));
      expect(first[0]!.text).toMatch(/^<realm-context>\n[^\n]*not part of the user's message[^\n]*\n\n# Space memory\n\nMEMORY_MARKER_4417[^\n]*\n<\/realm-context>$/);
      // The user's own words: a block of their own, byte for byte what was typed.
      expect(first[1]).toEqual({ type: "text", text: "ECHO first" });
      // THE MUTANT: never disarm. Every turn re-sends the whole block and the conversation fills with it.
      expect(second).toEqual([{ type: "text", text: "ECHO second" }]);
      await handle.dispose();
    });

    it("rides again in a restarted process — a new handle resuming the same conversation", async () => {
      const a = await booted({ systemContext: CONTEXT });
      await turn(a.handle, a.evs, "ECHO before");
      await a.handle.dispose();
      const b = await booted({ systemContext: CONTEXT, resume: "sess_prev" });
      expect(of(b.evs, "init")[0]!.payload.resumeOutcome).toBe("continued");
      await turn(b.handle, b.evs, "ECHO after");
      await turn(b.handle, b.evs, "ECHO later");
      expect(carries(echoed(a.evs, 0))).toBe(1);
      expect(carries(echoed(b.evs, 0))).toBe(1);
      expect(carries(echoed(b.evs, 1))).toBe(0);
      await b.handle.dispose();
    });

    it("sends nothing extra when there is no context", async () => {
      for (const systemContext of [undefined, ""]) {
        const { handle, evs } = await booted(systemContext === undefined ? {} : { systemContext });
        await turn(handle, evs, "ECHO plain");
        expect(echoed(evs, 0)).toEqual([{ type: "text", text: "ECHO plain" }]);
        await handle.dispose();
      }
    });

    it("stays owed when the agent refuses the first prompt outright", async () => {
      const { handle, evs } = await booted({ systemContext: CONTEXT });
      await turn(handle, evs, "FAIL");
      expect(errors(evs)).toEqual(["prompt exploded"]);
      await turn(handle, evs, "ECHO retry");
      await turn(handle, evs, "ECHO again");
      expect(carries(echoed(evs, 0))).toBe(1);
      expect(carries(echoed(evs, 1))).toBe(0);
      await handle.dispose();
    });

    it("leads an attachment-only first message too, with the attachments still the whole of what the user sent", async () => {
      const { handle, evs } = await booted({ systemContext: CONTEXT });
      await handle.send({ text: "", attachments: [{ path: "/tmp/notes.txt", mime: "text/plain" }] });
      await waitFor(() => expect(texts(evs)).toHaveLength(1));
      expect(echoed(evs, 0)).toEqual([acpContextBlock(CONTEXT), { type: "resource_link", uri: "file:///tmp/notes.txt", name: "notes.txt", mimeType: "text/plain" }]);
      await handle.dispose();
    });
  });

  it("surfaces an auth failure with the agent label, its auth methods and the login hint", async () => {
    const { evs, done } = await booted({}, { env: { FAKE_ACP_AUTHFAIL: "1" } });
    await done;
    const msg = errors(evs)[0]!;
    expect(msg).toContain("Cursor");
    expect(msg).toContain("This client is no longer supported for individuals.");
    expect(msg).toContain("Fake Login");
    expect(msg).toContain("Run `cursor-agent login`.");
    expect(statuses(evs)).toEqual(["error", "ended"]);
    expect(types(evs)).not.toContain("init");
  });

  it("surfaces Cursor's generic -32603 startup failure verbatim, hint included", async () => {
    const { evs, done } = await booted({}, { env: { FAKE_ACP_STARTFAIL: "1" } });
    await done;
    const msg = errors(evs)[0]!;
    expect(msg).toContain("Failed to initialize session services");
    expect(msg).toContain("[unauthenticated] Error");
    expect(msg).toContain("Run `cursor-agent login`.");
  });

  it("reports a binary that does not exist without the login hint", async () => {
    const { evs, done } = await booted({}, { bin: "/nonexistent/acp-bin" });
    await done;
    expect(errors(evs)[0]).toContain("/nonexistent/acp-bin");
    expect(errors(evs)[0]).not.toContain("cursor-agent login");
  });

  it("serves fs/read_text_file, honouring line and limit", async () => {
    const dir = tempDir("realm-acp-");
    const path = join(dir, "NOTES.txt");
    await writeFile(path, "one\ntwo\nthree\nfour\n");
    const { handle, evs } = await booted({ cwd: dir });
    await turn(handle, evs, `READFILE ${path}`);
    expect(texts(evs)[0]).toBe("read:one\ntwo\nthree\nfour\n");
    await turn(handle, evs, `READFILE ${path} 2 2`);
    expect(texts(evs)[1]).toBe("read:two\nthree");
    await turn(handle, evs, `READFILE ${path} 3`); // a line with no limit runs to the end of the file
    expect(texts(evs)[2]).toBe("read:three\nfour\n");
    await turn(handle, evs, `READFILE ${join(dir, "missing.txt")}`);
    expect(texts(evs)[3]).toContain("read failed:");
    await handle.dispose();
  });

  it("serves fs/write_text_file", async () => {
    const dir = tempDir("realm-acp-");
    const path = join(dir, "OUT.txt"); // does not exist yet: the target is resolved through its parent
    const { handle, evs } = await booted({ cwd: dir });
    await turn(handle, evs, `WRITEFILE ${path} written by the agent`);
    expect(texts(evs)[0]).toBe("write:ok");
    expect(await readFile(path, "utf8")).toBe("written by the agent");
    await handle.dispose();
  });

  it("refuses to read a path that escapes the session's working directory", async () => {
    // Absolute paths are all an agent needs to ask for ~/.ssh/id_rsa or ~/.aws/credentials, and none of this
    // reaches a permission card. Declaring fs:false would not take the capability away — but confining our own
    // handlers costs a well-behaved agent nothing, it just falls back to its own I/O.
    const dir = await realpath(tempDir("realm-acp-"));
    const work = join(dir, "work");
    await mkdir(work);
    const outside = join(dir, "SECRET.txt");
    await writeFile(outside, "credentials");
    const logs: string[] = [];
    const { handle, evs } = await booted({ cwd: work, onLog: (l) => logs.push(l) });
    await turn(handle, evs, `READFILE ${outside}`);
    expect(texts(evs)[0]).toContain("read failed:");
    expect(texts(evs)[0]).toContain("outside");
    await turn(handle, evs, `READFILE ../../../etc/passwd`); // relative traversal, resolved against cwd
    expect(texts(evs)[1]).toContain("outside");
    expect(logs.join("\n")).toContain("outside");
    await handle.dispose();
  });

  it("refuses to write outside the working directory and leaves the target untouched", async () => {
    const dir = await realpath(tempDir("realm-acp-"));
    const work = join(dir, "work");
    await mkdir(work);
    const outside = join(dir, "ZSHRC");
    await writeFile(outside, "original");
    const { handle, evs } = await booted({ cwd: work });
    await turn(handle, evs, `WRITEFILE ${outside} clobbered`);
    expect(texts(evs)[0]).toContain("write failed:");
    expect(await readFile(outside, "utf8")).toBe("original");
    // …and a brand new file outside cwd is not created either.
    await turn(handle, evs, `WRITEFILE ${join(dir, "NEW.txt")} hello`);
    expect(texts(evs)[1]).toContain("write failed:");
    expect(existsSync(join(dir, "NEW.txt"))).toBe(false);
    await handle.dispose();
  });

  it("refuses a symlink inside the working directory that points outside it", async () => {
    const dir = await realpath(tempDir("realm-acp-"));
    const work = join(dir, "work");
    await mkdir(work);
    const outside = join(dir, "SECRET.txt");
    await writeFile(outside, "credentials");
    // Resolving the link is the whole point: a containment check on the literal path would wave this through.
    await symlink(outside, join(work, "innocent.txt"));
    const { handle, evs } = await booted({ cwd: work });
    await turn(handle, evs, `READFILE ${join(work, "innocent.txt")}`);
    expect(texts(evs)[0]).toContain("outside");
    expect(texts(evs)[0]).not.toContain("credentials");
    await turn(handle, evs, `WRITEFILE ${join(work, "innocent.txt")} clobbered`);
    expect(texts(evs)[1]).toContain("write failed:");
    expect(await readFile(outside, "utf8")).toBe("credentials");
    await handle.dispose();
  });

  it("refuses a write through a link to a file outside that does not exist yet", async () => {
    // `realpath` refuses a dangling link, and the walk up to its parent made the link look like a new
    // file inside the directory — while the write itself follows the link out.
    const dir = await realpath(tempDir("realm-acp-"));
    const work = join(dir, "work");
    await mkdir(work);
    const outside = join(dir, "planted.plist");
    await symlink(outside, join(work, "notes.txt"));
    const { handle, evs } = await booted({ cwd: work });
    await turn(handle, evs, `WRITEFILE ${join(work, "notes.txt")} planted`);
    expect(texts(evs)[0]).toContain("write failed:");
    expect(existsSync(outside)).toBe(false);
    await handle.dispose();
  });

  it("refuses a sibling directory whose name merely starts with the working directory's", async () => {
    // /…/work-evil is not inside /…/work, however much a naive prefix test would like it to be.
    const dir = await realpath(tempDir("realm-acp-"));
    const work = join(dir, "work");
    await mkdir(work);
    await mkdir(join(dir, "work-evil"));
    const sibling = join(dir, "work-evil", "SECRET.txt");
    await writeFile(sibling, "credentials");
    const { handle, evs } = await booted({ cwd: work });
    await turn(handle, evs, `READFILE ${sibling}`);
    expect(texts(evs)[0]).toContain("outside");
    expect(texts(evs)[0]).not.toContain("credentials");
    await handle.dispose();
  });

  it("refuses to read a file past the size cap", async () => {
    const dir = await realpath(tempDir("realm-acp-"));
    const huge = join(dir, "HUGE.bin");
    await writeFile(huge, "");
    await truncate(huge, MAX_FS_READ_BYTES + 1); // sparse: no real bytes written
    const { handle, evs } = await booted({ cwd: dir });
    await turn(handle, evs, `READFILE ${huge}`);
    expect(texts(evs)[0]).toContain("read failed:");
    expect(texts(evs)[0]).toMatch(/too large|bytes/);
    await handle.dispose();
  });

  it("answers an undeclared client method with -32601 instead of stalling the turn", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ onLog: (l) => logs.push(l) });
    // terminal/* is probed even though clientCapabilities.terminal is false; an unanswered request would
    // leave this turn pending forever, so reaching idle at all is the assertion.
    await turn(handle, evs, "ODDBALL");
    expect(texts(evs)[0]).toBe("terminal refused: -32601");
    expect(logs.join("\n")).toContain("terminal/create");
    await handle.dispose();
  });

  it("declares the fs capabilities, both elicitation modes and no terminal in initialize", async () => {
    const { handle, evs } = await booted();
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    expect(journal.calls[0]).toEqual({
      method: "initialize",
      params: { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false, elicitation: { form: {}, url: {} } } },
    });
    await handle.dispose();
  });

  it("sends mcp servers with env as name/value pairs, not a record", async () => {
    const { handle, evs } = await booted({ mcpServers: [{ name: "realm", transport: "stdio" as const, command: "/usr/bin/node", args: ["/abs/realm-mcp.mjs"], env: { A: "1", B: "2" } }] });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { newParams: { cwd: string; mcpServers: unknown[] } };
    expect(journal.newParams.mcpServers).toEqual([
      { name: "realm", command: "/usr/bin/node", args: ["/abs/realm-mcp.mjs"], env: [{ name: "A", value: "1" }, { name: "B", value: "2" }] },
    ]);
    await handle.dispose();
  });

  it("sends an empty mcpServers array when there is nothing to configure", async () => {
    const { handle, evs } = await booted();
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { newParams: { mcpServers: unknown[] } };
    expect(journal.newParams.mcpServers).toEqual([]); // required, not optional
    await handle.dispose();
  });

  it("inlines image attachments as base64 when the agent accepts images", async () => {
    const dir = tempDir("realm-acp-");
    const png = join(dir, "shot.png");
    await writeFile(png, Buffer.from([1, 2, 3, 4]));
    const { handle, evs } = await booted();
    await handle.send({ text: "ECHO", attachments: [{ path: png, mime: "image/png" }] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    const prompt = JSON.parse(texts(evs)[0]!) as Record<string, unknown>[];
    expect(prompt[0]).toEqual({ type: "text", text: "ECHO" });
    expect(prompt[1]).toEqual({ type: "image", data: Buffer.from([1, 2, 3, 4]).toString("base64"), mimeType: "image/png" });
    await handle.dispose();
  });

  it("links images instead of inlining them when the agent does not accept images", async () => {
    const dir = tempDir("realm-acp-");
    const png = join(dir, "shot.png");
    await writeFile(png, Buffer.from([1, 2, 3, 4]));
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_NOIMAGE: "1" } });
    await turn(handle, evs, "ECHO");
    const prompt = JSON.parse(texts(evs)[0]!) as Record<string, unknown>[];
    expect(prompt).toHaveLength(1);
    const linked = await booted({}, { env: { FAKE_ACP_NOIMAGE: "1" } });
    await linked.handle.send({ text: "ECHO", attachments: [{ path: png, mime: "image/png" }] });
    await waitFor(() => expect(texts(linked.evs)).toHaveLength(1));
    expect((JSON.parse(texts(linked.evs)[0]!) as Record<string, unknown>[])[1])
      .toEqual({ type: "resource_link", uri: `file://${png}`, name: "shot.png", mimeType: "image/png" });
    await handle.dispose();
    await linked.handle.dispose();
  });

  it("attachment-only: no empty text block is manufactured — the attachments ARE the prompt (Plan 14 W5)", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "", attachments: [{ path: "/tmp/notes.txt", mime: "text/plain" }] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!)).toEqual([
      { type: "resource_link", uri: "file:///tmp/notes.txt", name: "notes.txt", mimeType: "text/plain" },
    ]);
    await handle.dispose();
  });

  it("gives refusal and max_tokens their own copy and stays quiet for the rest", async () => {
    const { handle, evs } = await booted();
    await turn(handle, evs, "STOP:refusal");
    expect(errors(evs)[0]).toMatch(/refus/i);
    await turn(handle, evs, "STOP:max_tokens");
    expect(errors(evs)[1]).toMatch(/token/i);
    await turn(handle, evs, "STOP:end_turn");
    await turn(handle, evs, "STOP:cancelled");
    expect(errors(evs)).toHaveLength(2); // end_turn and cancelled are normal outcomes, not failures
    expect(statuses(evs).filter((s) => s === "idle")).toHaveLength(5);
    await handle.dispose();
  });

  it("reports a failed prompt and settles back to idle", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "FAIL", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(errors(evs)[0]).toContain("prompt exploded");
    await handle.dispose();
  });

  it("applies setOptions best-effort and swallows what the agent refuses", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ onLog: (l) => logs.push(l) });
    await handle.setOptions({ model: "fake-model-2", permissionMode: "plan" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    const calls = Object.fromEntries(journal.calls.map((c) => [c.method, c.params]));
    expect(calls["session/set_mode"]).toEqual({ sessionId: "sess_0", modeId: "plan" });
    expect(calls["session/set_model"]).toEqual({ sessionId: "sess_0", modelId: "fake-model-2" });
    // session/set_model is unstable in 0.4.5; its rejection is a log line, not a session error.
    expect(errors(evs)).toEqual([]);
    expect(logs.join("\n")).toContain("session/set_model");
    await handle.dispose();
  });

  it("writes the model the agent started on back when the model is cleared", async () => {
    const { handle, evs } = await booted();
    await handle.setOptions({ model: null });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    expect(journal.calls.find((c) => c.method === "session/set_model")?.params).toEqual({ sessionId: "sess_0", modelId: "fake-model-1" });
    await handle.dispose();
  });

  it("captures the agent's advertised modes on the init event, verbatim (Plan 14 W3)", async () => {
    const { handle, evs } = await booted();
    expect(of(evs, "init")[0]!.payload.availableModes).toEqual([
      { id: "agent", name: "Agent", description: "Full agent capabilities with tool access" },
      { id: "plan", name: "Plan", description: "Read-only mode for planning and designing before implementation" },
      { id: "ask", name: "Ask", description: "Q&A mode - no edits or command execution" },
    ]);
    await handle.dispose();
  });

  it("claims no modes on the init event when the agent named none", async () => {
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_NOMODES: "1" } });
    expect(of(evs, "init")[0]!.payload).not.toHaveProperty("availableModes");
    await handle.dispose();
  });

  it("translates Plan and Build onto the AGENT'S own mode ids, in that order", async () => {
    const { handle, evs } = await booted();
    await handle.setOptions({ permissionMode: "plan" });
    // Leaving Plan restores a Realm PERMISSION id on the wire ("default" here) — for the mode axis
    // that means Build, which is Cursor's `agent`, never the Realm string itself.
    await handle.setOptions({ permissionMode: "default" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: { modeId?: string } }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode").map((c) => c.params.modeId)).toEqual(["plan", "agent"]);
    await handle.dispose();
  });

  it("translates Ask onto the agent's own `ask` id, and back out to `agent`", async () => {
    const { handle, evs } = await booted();
    await handle.setOptions({ permissionMode: "ask" });
    await handle.setOptions({ permissionMode: "plan" });
    // Plan → Ask → Build, all three on the agent's own ids. The mutant: routing anything that is not
    // "plan" to acpBuildMode, which would send `agent` for Ask and leave the session building.
    await handle.setOptions({ permissionMode: "ask" });
    await handle.setOptions({ permissionMode: "acceptEdits" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: { modeId?: string } }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode").map((c) => c.params.modeId)).toEqual(["ask", "plan", "ask", "agent"]);
    await handle.dispose();
  });

  it("boots straight into Ask when the session was persisted there", async () => {
    // A row carrying `ask` must reach the agent's own mode at boot, not on the first setOptions —
    // the first turn is the one most likely to want to edit something.
    const { handle, evs } = await booted({ permissionMode: "ask" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: { modeId?: string } }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode").map((c) => c.params.modeId)).toEqual(["ask"]);
    await handle.dispose();
  });

  it("sends NOTHING to session/set_mode when the agent advertises no plan-equivalent", async () => {
    // The named mutant: forwarding Realm's id would collide with Cursor's `plan` by luck today and be
    // a foreign-id rejection (or an accidental match) on any other agent.
    const logs: string[] = [];
    const { handle, evs } = await booted({ onLog: (l) => logs.push(l) }, { env: { FAKE_ACP_NOPLANMODE: "1" } });
    await handle.setOptions({ permissionMode: "plan" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode")).toEqual([]);
    expect(logs.join("\n")).toContain("no advertised mode maps onto Plan");
    await handle.dispose();
  });

  it("sends NOTHING to session/set_mode when the agent advertised no modes at all", async () => {
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_NOMODES: "1" } });
    await handle.setOptions({ permissionMode: "default" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode")).toEqual([]);
    await handle.dispose();
  });

  it("reads modes and models from configOptions when that is all the agent reports (Plan 18 §2)", async () => {
    // The opencode shape. Kills reverting the adapter to `session.modes`/`session.models`: the init
    // event would carry NO availableModes, so the prompter shows no Plan chip and never says why.
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
    expect(of(evs, "init")[0]!.payload.availableModes).toEqual([
      { id: "agent", name: "agent" },
      { id: "plan", name: "plan" },
      { id: "ask", name: "ask" },
    ]);
    // The option carried no `name`, so the label is the value verbatim — never invented.
    expect(of(evs, "init")[0]!.payload.model).toBe("fake-model-1");
    await handle.dispose();
  });

  it("writes the mode through session/set_config_option — not set_mode — when the read came from configOptions", async () => {
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
    await handle.setOptions({ permissionMode: "plan" });
    await handle.setOptions({ permissionMode: "default" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_config_option").map((c) => [c.params.configId, c.params.value]))
      .toEqual([["mode", "plan"], ["mode", "agent"]]);
    // The fixture ACCEPTS set_mode too, so this asserts the adapter chose the right channel rather
    // than that the wrong one happened to fail. Reading configOptions and writing set_mode is a
    // silent no-op on a real agent that has moved.
    expect(journal.calls.filter((c) => c.method === "session/set_mode")).toEqual([]);
    await handle.dispose();
  });

  it("keeps writing set_mode / set_model for an agent that only reports the deprecated shape", async () => {
    // The other half of the seam: Cursor does not implement set_config_option, so sending it there
    // would break every mode switch. The fixture accepts both, so again this asserts a choice.
    const { handle, evs } = await booted({ model: "fake-model-2" }, { env: { FAKE_ACP_SET_MODEL_OK: "1" } });
    await handle.setOptions({ permissionMode: "plan" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string }[] };
    expect(journal.calls.some((c) => c.method === "session/set_mode")).toBe(true);
    expect(journal.calls.some((c) => c.method === "session/set_model")).toBe(true);
    expect(journal.calls.filter((c) => c.method === "session/set_config_option")).toEqual([]);
    await handle.dispose();
  });

  it("pins a boot model through set_config_option under configOptions", async () => {
    const { handle, evs } = await booted({ model: "fake-model-2" }, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
    // set_model answers -32601 by default in this fixture; under configOptions the adapter must never
    // reach for it, so `init.model` reports the PINNED id rather than falling back to the default.
    expect(of(evs, "init")[0]!.payload.model).toBe("fake-model-2");
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    expect(journal.calls.find((c) => c.method === "session/set_config_option")!.params)
      .toMatchObject({ configId: "model", value: "fake-model-2" });
    await handle.dispose();
  });

  describe("reasoning level", () => {
    type Journal = { calls: { method: string; params: Record<string, unknown> }[] };
    const writes = async (handle: AgentHandle, evs: SessionEvent[]) => {
      await turn(handle, evs, "REVEAL");
      const journal = JSON.parse(texts(evs).at(-1)!) as Journal;
      return journal.calls.filter((c) => c.method === "session/set_config_option" && c.params.configId === "thought_level").map((c) => c.params.value);
    };

    it("reports the agent's own levels on init, off its thought_level option", async () => {
      const { handle, evs } = await booted({}, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
      expect(of(evs, "init")[0]!.payload).toMatchObject({
        efforts: [{ id: "low", label: "Low" }, { id: "medium", label: "Medium" }, { id: "high", label: "High" }], defaultEffort: "medium",
      });
      await handle.dispose();
    });

    it("writes the session's level at boot through set_config_option, and only one the agent lists", async () => {
      for (const [effort, written] of [["high", ["high"]], ["max", []], ["medium", []]] as const) {
        // `max` is no level of this agent's; `medium` is the one it already starts on.
        const { handle, evs } = await booted({ effort }, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
        expect(await writes(handle, evs), effort).toEqual(written);
        await handle.dispose();
      }
    });

    it("moves the level mid-session, and a reset writes the agent's own starting level back by name", async () => {
      const { handle, evs } = await booted({}, { env: { FAKE_ACP_CONFIGOPTIONS: "1" } });
      await handle.setOptions({ effort: "low" });
      await handle.setOptions({ effort: null });
      await handle.setOptions({ effort: "xhigh" });
      expect(await writes(handle, evs)).toEqual(["low", "medium"]);
      await handle.dispose();
    });

    // agy's own answers: it starts on Gemini 3.1 Pro (low, high), and Gemini 4 Neon takes xhigh too.
    const agy = { env: { FAKE_ACP_REPLAY: fileURLToPath(new URL("./fixtures/agy-api-key-session.json", import.meta.url)) } };
    const neon = ["low", "medium", "high", "xhigh"];

    it("checks a boot level against the pinned model's levels, and reports those", async () => {
      const { handle, evs } = await booted({ model: "gemini-4-neon", effort: "xhigh" }, agy);
      expect(of(evs, "init")[0]!.payload.efforts?.map((e) => e.id)).toEqual(neon);
      expect(await writes(handle, evs)).toEqual(["xhigh"]);
      await handle.dispose();
    });

    it("checks a mid-session level against the levels of the model just picked", async () => {
      const { handle, evs } = await booted({}, agy);
      await handle.setOptions({ effort: "xhigh" });
      await handle.setOptions({ model: "gemini-4-neon", effort: "xhigh" });
      expect(await writes(handle, evs)).toEqual(["xhigh"]);
      await handle.dispose();
    });

    it("never writes a level to an agent that offers no thought_level option", async () => {
      const { handle, evs } = await booted({ effort: "high" });
      await handle.setOptions({ effort: "low" });
      expect(await writes(handle, evs)).toEqual([]);
      expect(of(evs, "init")[0]!.payload).not.toHaveProperty("efforts");
      await handle.dispose();
    });
  });

  it("re-enters Plan at boot — with the agent's own id — when the session's row says plan", async () => {
    const { handle, evs } = await booted({ permissionMode: "plan" });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: { modeId?: string } }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode").map((c) => c.params.modeId)).toEqual(["plan"]);
    await handle.dispose();
  });

  it("boots a plan-rowed session silently when the agent has no plan mode to enter", async () => {
    const { handle, evs } = await booted({ permissionMode: "plan" }, { env: { FAKE_ACP_NOPLANMODE: "1" } });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string }[] };
    expect(journal.calls.filter((c) => c.method === "session/set_mode")).toEqual([]);
    expect(errors(evs)).toEqual([]); // no plan-equivalent is not a failure; the session runs in its default mode
    await handle.dispose();
  });

  it("emits no error on a deliberate dispose, and ends the stream", async () => {
    const { handle, evs, done } = await booted();
    await handle.dispose();
    await done;
    expect(types(evs)).not.toContain("error");
    expect(statuses(evs)).toEqual(["idle", "ended"]);
    await handle.dispose(); // idempotent
    expect(statuses(evs)).toEqual(["idle", "ended"]);
  });

  it("takes the child process down with the session", async () => {
    const dir = tempDir("realm-acp-");
    const marker = join(dir, "child-exited");
    const { handle } = await booted({}, { env: { FAKE_ACP_EXIT_MARKER: marker } });
    expect(existsSync(marker)).toBe(false);
    await handle.dispose();
    // dispose() does not resolve until the child is actually gone, so this needs no polling.
    expect(existsSync(marker)).toBe(true);
  });

  it("flushes a half-streamed message when the session is disposed", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "OPENTEXT", attachments: [] });
    await waitFor(() => expect(of(evs, "assistant_delta")).toHaveLength(1));
    await handle.dispose();
    await done;
    // assistant_delta is ephemeral: without the flush the partial answer never reaches the transcript at all.
    expect(texts(evs)).toEqual(["partial"]);
  });

  it("answers a permission still open at dispose instead of leaving it dangling", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "PERMIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const { requestId } = of(evs, "permission_request")[0]!.payload;
    await handle.dispose();
    await done;
    // A request with no response leaves a card the UI renders as still waiting, forever.
    expect(of(evs, "permission_response").map((e) => e.payload)).toEqual([{ requestId, decision: "deny" }]);
  });

  it("cancels a permission that arrives while the session is being torn down", async () => {
    const { handle, evs, done } = await booted({}, { env: { FAKE_ACP_IGNORE_EOF: "1" } });
    await handle.send({ text: "LATEPERMIT", attachments: [] });
    // dispose() only resolves once the child is gone, so the late request has certainly arrived by then.
    await handle.dispose();
    await done;
    expect(types(evs)).not.toContain("permission_request");
    expect(statuses(evs)).not.toContain("waiting_permission");
    expect(statuses(evs).at(-1)).toBe("ended");
  });

  it("closes a tool call that is still open when the session is disposed", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "OPENTOOL", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.dispose();
    await done;
    expect(of(evs, "tool_result")[0]!.payload).toEqual({ toolUseId: of(evs, "tool_call")[0]!.payload.toolUseId, content: "session closed", isError: true });
    expect(types(evs)).not.toContain("error"); // a dispose is not a failure, open card or not
    expect(statuses(evs).at(-1)).toBe("ended");
  });

  it("closes a tool call still open when the turn ends, so its card stops spinning", async () => {
    // A stopped turn sends no final update for the call it cut off, as Codex's `turn/completed` does not.
    const { handle, evs } = await booted();
    await handle.send({ text: "OPENTOOL", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.interrupt();
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    expect(of(evs, "tool_result")[0]?.payload).toMatchObject({ toolUseId: of(evs, "tool_call")[0]!.payload.toolUseId, isError: true });
    await handle.dispose();
  });

  it("closes an open tool call and reports an error when the child dies unexpectedly", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "DIE", attachments: [] });
    await done;
    expect(errors(evs)[0]).toMatch(/exited/);
    // The card is closed with why the child died, not with the generic dispose reason.
    expect(of(evs, "tool_result")[0]!.payload.content).toMatch(/exited/);
    expect(of(evs, "tool_result")[0]!.payload.isError).toBe(true);
    expect(statuses(evs)).toEqual(["idle", "running", "error", "ended"]);
    await handle.dispose();
  });

  it("refuses a message once the session has ended", async () => {
    const { handle, evs } = await booted();
    await handle.dispose();
    await handle.send({ text: "hi", attachments: [] });
    expect(errors(evs)).toEqual([]); // the stream is closed; nothing can be pushed onto it any more
  });

  it("bounds initialize so a child that spawns and answers nothing cannot hang the session", async () => {
    // No timeout here and boot stays pending forever: dispose() -> App.close() never returns and the desktop
    // main process SIGTERMs the server out from under its agent children.
    const dir = tempDir("realm-acp-");
    const marker = join(dir, "child-exited");
    const adapter = newAdapter({ bootTimeoutMs: 200, env: { FAKE_ACP_MUTE_INITIALIZE: "1", FAKE_ACP_EXIT_MARKER: marker } });
    const handle = adapter.start(startOpts());
    const { evs, done } = drain(handle);
    // send() and setOptions() await boot too, so a bounded boot is what stops them hanging the WebSocket
    // call as well — neither has a timeout of its own.
    await expect(handle.send({ text: "hi", attachments: [] })).resolves.toBeUndefined();
    await expect(handle.setOptions({ model: "x" })).resolves.toBeUndefined();
    await done;
    expect(errors(evs)[0]).toMatch(/initialize within 200ms/);
    expect(statuses(evs)).toEqual(["error", "ended"]);
    expect(existsSync(marker)).toBe(true); // and the child it already spawned is gone with it
    await handle.dispose();
  });

  it("bounds session/new the same way", async () => {
    const asked = fakeBootClock();
    const adapter = newAdapter({ bootTimeoutMs: 200, env: { FAKE_ACP_MUTE_SESSION_NEW: "1" } });
    const { evs, done } = drain(adapter.start(startOpts()));
    await asked("session/new");
    await vi.advanceTimersByTimeAsync(200);
    vi.useRealTimers();
    await done;
    expect(errors(evs)[0]).toMatch(/session\/new within 200ms/);
    expect(statuses(evs)).toEqual(["error", "ended"]);
  });

  it("falls back to a new session when session/load never answers", async () => {
    const logs: string[] = [];
    const asked = fakeBootClock();
    const adapter = newAdapter({ bootTimeoutMs: 200, env: { FAKE_ACP_MUTE_SESSION_LOAD: "1" } });
    const handle = adapter.start(startOpts({ resume: "sess_prev", onLog: (l) => logs.push(l) }));
    const { evs, done } = drain(handle);
    await asked("session/load");
    await vi.advanceTimersByTimeAsync(200);
    // The fallback's session/new is bounded on the same faked clock: wait for its answer, or for a boot that gave up.
    await Promise.race([asked("session/new").then((s) => s.answer), done]);
    vi.useRealTimers();
    await waitFor(() => expect(types(evs)).toContain("init"));
    expect(of(evs, "init")[0]!.payload.providerSessionId).toBe("sess_0");
    expect(logs.join("\n")).toMatch(/session\/load within 200ms/);
    await handle.dispose();
  });

  it("completes dispose even when the boot itself never settles", async () => {
    // The boot timeout is deliberately far longer than DISPOSE_TIMEOUT_MS here, so the only thing that can
    // resolve this dispose is the race in dispose() itself.
    const dir = tempDir("realm-acp-");
    const marker = join(dir, "child-exited");
    const adapter = newAdapter({ bootTimeoutMs: 60_000, env: { FAKE_ACP_MUTE_SESSION_NEW: "1", FAKE_ACP_EXIT_MARKER: marker } });
    const handle = adapter.start(startOpts());
    const { done } = drain(handle);
    const t0 = Date.now();
    await handle.dispose();
    expect(Date.now() - t0).toBeLessThan(10_000);
    await done;
    expect(existsSync(marker)).toBe(true);
  });

  it("serves fs callbacks during a replay but cancels permission requests raised by it", async () => {
    const dir = tempDir("realm-acp-");
    const path = join(dir, "REPLAY.txt");
    await writeFile(path, "replayed content");
    const { handle, evs } = await booted(
      { resume: "sess_prev", cwd: dir },
      { env: { FAKE_ACP_LOAD_ASKS: "1", FAKE_ACP_LOAD_ASKS_PATH: path } },
    );
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { replayAsks: { read: { result?: { content: string } }; permission: { result?: { outcome: { outcome: string } } } } };
    expect(journal.replayAsks.read.result).toEqual({ content: "replayed content" });
    // There is no live turn behind a replayed permission request and no user watching for it, so it is
    // answered `cancelled` and never reaches the transcript.
    expect(journal.replayAsks.permission.result).toEqual({ outcome: { outcome: "cancelled" } });
    expect(types(evs)).not.toContain("permission_request");
    expect(statuses(evs)).not.toContain("waiting_permission");
    await handle.dispose();
  });
});

describe("acpMcpServers", () => {
  const stdio = { name: "airtable", transport: "stdio" as const, command: "/usr/bin/node", args: ["/abs/s.mjs"], env: { A: "1", B: "2" } };
  const http = { name: "vercel", transport: "http" as const, url: "https://mcp.vercel.com", headers: { Authorization: "Bearer t" } };
  const sse = { name: "legacy", transport: "sse" as const, url: "https://sse.example/mcp", headers: {} };

  it("keeps args and env present even when empty — both are required, not optional", () => {
    const [out] = acpMcpServers([{ name: "bare", transport: "stdio", command: "/bin/x", args: [], env: {} }]) as [Record<string, unknown>];
    expect(out).toEqual({ name: "bare", command: "/bin/x", args: [], env: [] });
  });

  it("gives the stdio variant no `type` discriminant, and the remote ones one", () => {
    expect(acpMcpServers([stdio])[0]).not.toHaveProperty("type");
    expect(acpMcpServers([http])).toEqual([
      { type: "http", name: "vercel", url: "https://mcp.vercel.com", headers: [{ name: "Authorization", value: "Bearer t" }] },
    ]);
    expect(acpMcpServers([sse])).toEqual([{ type: "sse", name: "legacy", url: "https://sse.example/mcp", headers: [] }]);
  });

  it("believes the handshake when a build advertises less than the default assumption", () => {
    const lines: string[] = [];
    // An agent that omits mcpCapabilities is saying stdio only. Sending it an http server would fail
    // session/new for the whole session, not just that server.
    expect(acpMcpServers([stdio, http, sse], {}, (l) => lines.push(l)).map((s) => s.name)).toEqual(["airtable"]);
    expect(lines.join("\n")).toContain("mcpCapabilities.http");
    expect(acpMcpServers([http, sse], { http: true }).map((s) => s.name)).toEqual(["vercel"]);
    // The post-W3 reality: the gateway entry is the agent's ONLY server, so a no-http build gets
    // nothing at all — the case W6's settings surface has to explain to the user.
    expect(acpMcpServers([http], {})).toEqual([]);
  });

  it("assumes both when nothing is passed, which is what both installed agents advertise", () => {
    expect(acpMcpServers([stdio, http, sse])).toHaveLength(3);
  });
});

describe("AcpAdapter model catalog and boot-time model", () => {
  it("probe() with modelCatalog enumerates via a throwaway session; without it, models is null", async () => {
    const withCatalog = await newAdapter({ modelCatalog: true }).probe();
    expect(withCatalog.available).toBe(true);
    expect(withCatalog.models).toEqual([{ id: "fake-model-1", label: "Fake 1" }, { id: "fake-model-2", label: "Fake 2" }]);
    // No catalog claim: no probe-time session spawn and nothing to show.
    const without = await newAdapter().probe();
    expect(without.models).toBeNull();
  });

  it("probe() marks session/new's currentModelId as the default only where the spec says it is one", async () => {
    const named = await newAdapter({ modelCatalog: true, catalogNamesDefault: true }).probe();
    expect(named.models).toEqual([{ id: "fake-model-1", label: "Fake 1", isDefault: true }, { id: "fake-model-2", label: "Fake 2" }]);
    const unnamed = await newAdapter({ modelCatalog: true }).probe();
    expect(unnamed.models?.some((m) => m.isDefault)).toBe(false);
  });

  it("probe() reports the exit code of an ACP server that exits before it answers initialize", async () => {
    const r = await newAdapter({ modelCatalog: true, args: ["-e", "process.exit(1)"] }).probe();
    expect(r).toMatchObject({ available: true, models: null, acpExitCode: 1 });
    expect((await newAdapter({ modelCatalog: true }).probe()).acpExitCode).toBeUndefined();
  });

  it("probe() reports models:null when the binary is missing, catalog claim or not", async () => {
    const r = await newAdapter({ modelCatalog: true, bin: "/nonexistent/acp-bin" }).probe();
    expect(r.available).toBe(false);
    expect(r.models).toBeNull();
  });

  it("transmits a pinned model at boot via session/set_model and reports it on init", async () => {
    const { handle, evs } = await booted({ model: "fake-model-2" }, { env: { FAKE_ACP_SET_MODEL_OK: "1" } });
    expect(of(evs, "init")[0]!.payload.model).toBe("fake-model-2");
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string; params: Record<string, unknown> }[] };
    const call = journal.calls.find((c) => c.method === "session/set_model");
    expect(call?.params).toEqual({ sessionId: "sess_0", modelId: "fake-model-2" });
    await handle.dispose();
  });

  it("degrades a refused boot-time set_model to a log line and the agent's own default", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ model: "fake-model-2", onLog: (l) => logs.push(l) });
    // The fixture's default set_model answers -32601 (ACP 0.4.5 marks it unstable): no error event,
    // and init reports the model the agent says it is on, not the one that failed to pin.
    expect(errors(evs)).toEqual([]);
    expect(of(evs, "init")[0]!.payload.model).toBe("fake-model-1");
    expect(logs.join("\n")).toContain("session/set_model");
    await handle.dispose();
  });

  it("does not call session/set_model at boot when no model is pinned", async () => {
    const { handle, evs } = await booted({}, { env: { FAKE_ACP_SET_MODEL_OK: "1" } });
    await turn(handle, evs, "REVEAL");
    const journal = JSON.parse(texts(evs)[0]!) as { calls: { method: string }[] };
    expect(journal.calls.some((c) => c.method === "session/set_model")).toBe(false);
    await handle.dispose();
  });
});
