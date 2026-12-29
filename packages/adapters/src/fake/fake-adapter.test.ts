import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import type { SessionEvent } from "@realm/contracts";
import { FakeAdapter, fakeStandIn } from "./fake-adapter";
describe("FakeAdapter", () => {
  it("scripts a turn: text, tool call needing permission, result", async () => {
    const a = new FakeAdapter({ script: [
      { on: "hi", emit: [{ kind: "text", text: "Hello!" }, { kind: "tool", name: "Bash", input: { command: "ls" }, needsPermission: true, result: "a b" }, { kind: "text", text: "Done." }] },
    ] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const got: string[] = []; const collect = (async () => { for await (const e of h.events) { got.push(e.type); if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); if (e.type === "status" && e.payload.status === "idle" && got.includes("tool_result")) break; } })();
    h.send({ text: "hi", attachments: [] });
    await collect;
    expect(got).toEqual(expect.arrayContaining(["init", "status", "assistant_text", "tool_call", "permission_request", "permission_response", "tool_result", "usage"]));
    expect(got.indexOf("permission_request")).toBeLessThan(got.indexOf("tool_result"));
    await h.dispose();
  });
  it("raises a request under the step's own title, and states the call's kind, as an ACP agent does", async () => {
    // THE MUTANT: the title or the kind ignored, so a script cannot stand in for an ACP agent.
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "tool", name: "Run step 1", title: "Run step 1", toolKind: "execute", input: { command: "echo 1" }, needsPermission: true, result: "1" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const got: SessionEvent[] = [];
    const collect = (async () => { for await (const e of h.events) { got.push(e); if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); if (e.type === "tool_result") break; } })();
    h.send({ text: "x", attachments: [] });
    await collect;
    expect(got.find((e) => e.type === "permission_request")?.payload).toMatchObject({ toolName: "Run step 1", title: "Run step 1" });
    expect(got.find((e) => e.type === "tool_call")?.payload).toMatchObject({ kind: "execute" });
    await h.dispose();
  });
  it("runs a scripted permission without a card under Full access, set at start or later, and still asks a question", async () => {
    // THE MUTANT: needsPermission ignores the mode — a Full access child would hold on a card the
    // real agents never raise, and a live check could not prove a child inherited Full access.
    const script = [{ on: "go", emit: [
      { kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "a b" },
      { kind: "tool" as const, name: "AskUserQuestion", input: { questions: [{ question: "Which?", header: "Pick", multiSelect: false, options: [{ label: "A", description: "a" }, { label: "B", description: "b" }] }] }, needsPermission: true, result: "answered" },
    ] }];
    const turn = async (h: ReturnType<FakeAdapter["start"]>): Promise<string[]> => {
      const asked: string[] = [];
      const done = (async () => { for await (const e of h.events) {
        if (e.type === "permission_request") { asked.push(e.payload.toolName); h.respondPermission(e.payload.requestId, "allow"); }
        if (e.type === "status" && e.payload.status === "idle" && asked.includes("AskUserQuestion")) break;
      } })();
      await h.send({ text: "go", attachments: [] });
      await done;
      return asked;
    };
    const born = new FakeAdapter({ script }).start({ cwd: "/tmp", mcpServers: [], permissionMode: "bypassPermissions" });
    expect(await turn(born)).toEqual(["AskUserQuestion"]);
    await born.dispose();
    const raised = new FakeAdapter({ script }).start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    await raised.setOptions({ permissionMode: "bypassPermissions" });
    expect(await turn(raised)).toEqual(["AskUserQuestion"]);
    await raised.dispose();
    const asks = new FakeAdapter({ script }).start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    expect(await turn(asks)).toEqual(["Bash", "AskUserQuestion"]);
    await asks.dispose();
  });

  it("paces a text step a word at a time when asked, and ends it on the whole text", async () => {
    const a = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "one two  three", paceMs: 5 }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const deltas: string[] = []; const at: number[] = []; let final = "";
    const c = (async () => { for await (const e of h.events) {
      if (e.type === "assistant_delta") { deltas.push(e.payload.delta); at.push(Date.now()); }
      if (e.type === "assistant_text") final = e.payload.text;
      if (e.type === "status" && e.payload.status === "idle" && final) break;
    } })();
    await h.send({ text: "go", attachments: [] }); await c;
    // Words keep their own trailing space, so the deltas join back into exactly the text.
    expect(deltas).toEqual(["one ", "two  ", "three"]);
    expect(final).toBe("one two  three");
    // Paced, not burst: the last word lands at least two paces after the first.
    expect(at.at(-1)! - at[0]!).toBeGreaterThanOrEqual(8);
    await h.dispose();
  });

  it("ends a paced message where a stop caught it", async () => {
    const a = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "a b c d e f g h", paceMs: 20 }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); let final: string | null = null;
    const c = (async () => { for await (const e of h.events) {
      if (e.type === "assistant_delta" && e.payload.delta === "b ") void h.interrupt();
      if (e.type === "assistant_text") final = e.payload.text;
      if (e.type === "status" && e.payload.status === "idle" && final !== null) break;
    } })();
    await h.send({ text: "go", attachments: [] }); await c;
    expect(final).toBe("a b ");
    await h.dispose();
  });

  it("scripts a plan and its revision on one id, so the dev prompter can reach the plan card", async () => {
    // The `plan` event is drawn by a card of its own, and the scripted adapter is what UI development
    // runs against — without this step that card is unreachable offline.
    const a = new FakeAdapter({ script: [{ on: "plan", emit: [
      { kind: "plan", planId: "p1", steps: [{ text: "A", status: "in_progress" }] },
      { kind: "plan", planId: "p1", text: "## A", steps: [{ text: "A", status: "completed" }] },
    ] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const evs: { type: string; payload: unknown }[] = [];
    const c = (async () => { for await (const e of h.events) { evs.push(e); if (e.type === "status" && e.payload.status === "idle" && evs.some((x) => x.type === "plan")) break; } })();
    h.send({ text: "plan it", attachments: [] }); await c;
    const plans = evs.filter((e) => e.type === "plan").map((e) => e.payload);
    expect(plans).toEqual([
      { planId: "p1", steps: [{ text: "A", status: "in_progress" }] },
      { planId: "p1", text: "## A", steps: [{ text: "A", status: "completed" }] },
    ]);
    await h.dispose();
  });
  it("deny closes the tool call with an error result and reports error text", async () => {
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "tool", name: "Bash", input: {}, needsPermission: true, result: "never" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); const types: string[] = []; const results: unknown[] = [];
    const c = (async () => { for await (const e of h.events) { types.push(e.type); if (e.type === "tool_result") results.push(e.payload); if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); if (e.type === "status" && e.payload.status === "idle" && types.includes("permission_response")) break; } })();
    h.send({ text: "x", attachments: [] }); await c;
    expect(results).toEqual([expect.objectContaining({ content: "User denied", isError: true })]); await h.dispose();
  });
});
describe("FakeAdapter, scripting a goal", () => {
  /** The text of every whole message one turn of `text` produced. */
  async function say(a: FakeAdapter, text: string): Promise<string[]> {
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const said: string[] = []; let running = false;
    const c = (async () => { for await (const e of h.events) {
      if (e.type === "status" && e.payload.status === "running") running = true;
      if (e.type === "assistant_text") said.push(e.payload.text);
      if (e.type === "status" && e.payload.status === "idle" && running) break;
    } })();
    await h.send({ text, attachments: [] }); await c;
    await h.dispose();
    return said;
  }

  it("picks a goal's turn by its number, and falls back to the objective's own entry", async () => {
    // THE mutant ignores `turn`: the first entry for the objective answers every continuation, and a
    // live check cannot script "turn 3 closes the goal".
    const a = new FakeAdapter({ script: [
      { on: "ship it", turn: 3, emit: [{ kind: "text", text: "third" }] },
      { on: "ship it", emit: [{ kind: "text", text: "any other" }] },
    ] });
    expect(await say(a, "Continue working towards this objective:\n\nship it\n\nThis is turn 3. You have used 0 tokens.")).toEqual(["third"]);
    expect(await say(a, "Continue working towards this objective:\n\nship it\n\nThis is turn 30. You have used 0 tokens.")).toEqual(["any other"]);
    expect(await say(a, "ship it")).toEqual(["any other"]);
  });

  it("idles: one line and no tool call", async () => {
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "idle" }] }] });
    expect(await say(a, "x")).toEqual(["Nothing has changed since the last turn."]);
  });

  it("calls a tool with the arguments the message ends with, over the scripted ones", async () => {
    const a = new FakeAdapter({ script: [{ on: "read", emit: [{ kind: "call", tool: "realm-browser__browser_read", input: { kind: "text", browserId: "unset" }, argsFromMessage: true }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const calls: unknown[] = [];
    const c = (async () => { for await (const e of h.events) { if (e.type === "tool_call") calls.push(e.payload.input); if (e.type === "tool_result") break; } })();
    await h.send({ text: 'S6 read {"browserId": "b42"}', attachments: [] }); await c;
    // THE MUTANT: the scripted input as written. The live check can then never name a pane it only
    // learned the id of at run time.
    expect(calls).toEqual([{ kind: "text", browserId: "b42" }]);
    await h.dispose();
  });

  it("reads the arguments off their own line, past a note Realm adds under the message", async () => {
    const a = new FakeAdapter({ script: [{ on: "read", emit: [{ kind: "call", tool: "realm-browser__browser_read", input: {}, argsFromMessage: true }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const calls: unknown[] = [];
    const c = (async () => { for await (const e of h.events) { if (e.type === "tool_call") calls.push(e.payload.input); if (e.type === "tool_result" || e.type === "error") break; } })();
    // A lead's message carries Realm's note on its sub-agents after the text it was sent.
    await h.send({ text: 'read {"browserId": "b42"}\n\n[Realm] Separately, an FYI was left for you {not json}.', attachments: [] }); await c;
    expect(calls).toEqual([{ browserId: "b42" }]);
    await h.dispose();
  });

  it("says why it cannot list tools when it was handed no gateway", async () => {
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "list" }] }] });
    expect(await say(a, "x")).toEqual(["tools/list failed: no Realm gateway was handed to this session"]);
  });
});
describe("FakeAdapter lifecycle", () => {
  it("dispose resolves pending permissions as deny and ends the stream", async () => {
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "tool", name: "Bash", input: {}, needsPermission: true, result: "never" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); const types: string[] = []; const decisions: string[] = [];
    const c = (async () => { for await (const e of h.events) { types.push(e.type); if (e.type === "permission_response") decisions.push(e.payload.decision); if (e.type === "permission_request") void h.dispose(); } })();
    await h.send({ text: "x", attachments: [] }); await c;
    expect(decisions).toEqual(["deny"]); expect(types.at(-1)).toBe("status"); expect(types).not.toContain("tool_result");
  });
  it("holds a tool call open for holdMs, and a stop ends it as interrupted", async () => {
    const a = new FakeAdapter({ script: [{ on: "go", emit: [
      { kind: "tool", name: "Bash", input: { command: "pnpm test" }, result: "passed", holdMs: 60_000 },
      { kind: "text", text: "never said" },
    ] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const got: SessionEvent[] = [];
    const done = (async () => { for await (const e of h.events) {
      got.push(e);
      if (e.type === "tool_call") setTimeout(() => void h.interrupt(), 100);
      if (e.type === "status" && e.payload.status === "idle" && got.some((x) => x.type === "tool_call")) break;
    } })();
    const began = Date.now();
    h.send({ text: "go", attachments: [] });
    await done;
    expect(Date.now() - began).toBeLessThan(5_000);
    expect(got.find((e) => e.type === "tool_result")).toMatchObject({ payload: { content: "Interrupted by user", isError: true } });
    expect(got.some((e) => e.type === "assistant_text")).toBe(false);
    expect(got.at(-1)).toMatchObject({ type: "status", payload: { status: "idle", interrupted: true } });
    await h.dispose();
  });
  it("a stop sent before the turn's first step runs ends the turn there, with no card raised", async () => {
    // The first step is held a whole second, so the stop always lands before it. MUTANT: drop the
    // check after the step's wait, and the card is raised anyway and waits for an answer for good.
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "tool", name: "Bash", input: {}, needsPermission: true, result: "never" }] }], delayMs: 1_000 });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const got: SessionEvent[] = [];
    const done = (async () => { for await (const e of h.events) { got.push(e); if (e.type === "permission_request" || (e.type === "status" && e.payload.status === "idle" && got.some((x) => x.type === "usage"))) break; } })();
    await h.send({ text: "x", attachments: [] });
    await h.interrupt();
    await done;
    expect(got.map((e) => e.type)).not.toContain("permission_request");
    expect(got.at(-1)).toMatchObject({ type: "status", payload: { status: "idle", interrupted: true } });
    await h.dispose();
  });
  it("interrupt stops the running script without pushing idle itself; the turn ends naturally", async () => {
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "tool", name: "Bash", input: {}, needsPermission: true, result: "never" }, { kind: "text", text: "after" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); const got: string[] = []; const st: string[] = [];
    const c = (async () => { for await (const e of h.events) { got.push(e.type); if (e.type === "status") st.push(e.payload.status); if (e.type === "permission_request") void h.interrupt(); if (e.type === "status" && e.payload.status === "idle" && got.includes("permission_response")) break; } })();
    await h.send({ text: "x", attachments: [] }); await c;
    expect(got).not.toContain("tool_result"); expect(got).not.toContain("assistant_text"); expect(got).toContain("usage");
    expect(st).toEqual(["idle", "running", "waiting_permission", "idle"]);
    await h.dispose();
  });
  it("dispose does not wait for a gateway call the server has not answered", async () => {
    // A gateway that takes every request and answers none, like one whose agent_start is still
    // delivering the child's goal. MUTANT: leave the call's POST unaborted and dispose waits for good.
    const server = createServer(() => {});
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as AddressInfo;
    const a = new FakeAdapter({ script: [{ on: "x", emit: [{ kind: "call", tool: "realm-agent__agent_start", input: { goal: "g" } }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [{ name: "realm", transport: "http", url: `http://127.0.0.1:${port}/mcp`, headers: {} }] });
    let asked = false;
    server.once("request", () => { asked = true; });
    await h.send({ text: "x", attachments: [] });
    while (!asked) await new Promise((r) => setTimeout(r, 10));
    const began = Date.now();
    await h.dispose();
    expect(Date.now() - began).toBeLessThan(1_000);
    server.closeAllConnections(); server.close();
  });
  it("dispose does not wait for a question the turn raises after it", async () => {
    // Disposed while the turn sleeps before its step, the turn must not go on to raise a card nothing
    // will answer. MUTANT: drop the check after the step's sleep and dispose waits for good.
    const a = new FakeAdapter({ delayMs: 50, script: [{ on: "x", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "violet", input: { questions: [] } }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    await h.send({ text: "x", attachments: [] });
    await new Promise((r) => setTimeout(r, 10));
    const disposed = h.dispose().then(() => "disposed");
    const waited = new Promise((r) => setTimeout(() => r("still waiting"), 1_000));
    expect(await Promise.race([disposed, waited])).toBe("disposed");
  });
  it("send after dispose emits an error and does not run", async () => {
    const a = new FakeAdapter(); const h = a.start({ cwd: "/tmp", mcpServers: [] });
    await h.dispose();
    await h.send({ text: "late", attachments: [] });
    const got: string[] = []; for await (const e of h.events) got.push(e.type);
    expect(got).toEqual(["init", "status", "status"]);
  });
  it("a failing step settles the turn in error, as a real agent's failed turn does, and the handle stays usable", async () => {
    const a = new FakeAdapter({ script: [{ on: "fail", emit: [{ kind: "fail", message: "the build broke" }, { kind: "text", text: "never said" }] }, { on: "ok", emit: [{ kind: "text", text: "fine" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); const got: string[] = []; const said: string[] = [];
    const c = (async () => { for await (const e of h.events) {
      got.push(e.type === "status" ? `status:${e.payload.status}` : e.type);
      if (e.type === "assistant_text") { said.push(e.payload.text); if (e.payload.text === "fine") break; }
    } })();
    await h.send({ text: "fail", attachments: [] }); await h.send({ text: "ok", attachments: [] }); await c;
    // THE MUTANT: settle idle after the error, as `throw` does, and no failure ever stands in Needs you.
    expect(got.slice(0, 6)).toEqual(["init", "status:idle", "status:running", "error", "status:error", "status:running"]);
    expect(said).toEqual(["fine"]);
    await h.dispose();
  });
  it("a throwing step emits error and the handle stays usable", async () => {
    const a = new FakeAdapter({ script: [{ on: "boom", emit: [{ kind: "throw", message: "kaboom" }] }, { on: "ok", emit: [{ kind: "text", text: "fine" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] }); const got: string[] = []; let errMsg = "";
    const c = (async () => { for await (const e of h.events) { got.push(e.type); if (e.type === "error") errMsg = e.payload.message; if (e.type === "assistant_text" && e.payload.text === "fine") break; } })();
    await h.send({ text: "boom", attachments: [] }); await h.send({ text: "ok", attachments: [] }); await c;
    expect(errMsg).toBe("kaboom"); expect(got.filter((t) => t === "error")).toHaveLength(1);
    await h.dispose();
  });
});

describe("the fake standing in for Claude", () => {
  it("answers about Ultra as Claude Code does: by the model in force, applied only where it can run", async () => {
    const claude = fakeStandIn(new FakeAdapter(), "claude", null, (model) => model !== "claude-haiku-4-5");
    const h = claude.start({ cwd: "/tmp", mcpServers: [], model: "claude-opus-5-5" });
    const said: unknown[] = [];
    const collect = (async () => { for await (const e of h.events) if (e.type === "init") said.push([e.payload.model, e.payload.ultracodeAvailable, e.payload.ultracodeApplied]); })();
    await h.setOptions({ effort: "ultra" });
    await h.setOptions({ model: "claude-haiku-4-5" });
    await h.setOptions({ permissionMode: "acceptEdits" });
    await h.setOptions({ model: "claude-opus-5-5" });
    await h.setOptions({ effort: "max" });
    await h.dispose(); await collect;
    // The handshake's own model throughout, as the real adapter restates it.
    expect(said).toEqual([
      ["claude-opus-5-5", true, false], ["claude-opus-5-5", true, true], ["claude-opus-5-5", false, false],
      ["claude-opus-5-5", true, true], ["claude-opus-5-5", true, false],
    ]);
  });

  it("says nothing about Ultra for any other session", async () => {
    const h = new FakeAdapter().start({ cwd: "/tmp", mcpServers: [], effort: "ultra" });
    const inits: SessionEvent[] = [];
    const collect = (async () => { for await (const e of h.events) if (e.type === "init") inits.push(e); })();
    await h.setOptions({ effort: "max" });
    await h.dispose(); await collect;
    expect(inits).toHaveLength(1);
    expect(inits[0]!.payload).not.toHaveProperty("ultracodeAvailable");
  });
});

describe("FakeAdapter edits that land", () => {
  /** Run one scripted turn and collect it, up to the settle. */
  const turn = async (a: FakeAdapter, cwd: string, text: string) => {
    const h = a.start({ cwd, mcpServers: [] });
    const evs: SessionEvent[] = [];
    const c = (async () => { for await (const e of h.events) { evs.push(e); if (e.type === "status" && e.payload.status === "idle" && evs.some((x) => x.type === "tool_result")) break; } })();
    await h.send({ text, attachments: [] }); await c; await h.dispose();
    return evs.flatMap((e) => (e.type === "tool_result" ? [e.payload] : []));
  };

  it("writes and edits for real in the working directory, so a checkout has something to measure", async () => {
    const cwd = tempDir("realm-fake-edit-");
    writeFileSync(join(cwd, "a.ts"), "export const a = 1;\n");
    const a = new FakeAdapter({ script: [{ on: "go", emit: [
      { kind: "tool", name: "Edit", apply: true, input: { file_path: "a.ts", old_string: "a = 1", new_string: "a = 2" }, result: "ok" },
      { kind: "tool", name: "Write", apply: true, input: { file_path: "lib/b.ts", content: "export const b = 3;\n" }, result: "created" },
    ] }] });
    expect(await turn(a, cwd, "go")).toEqual([{ toolUseId: expect.any(String), content: "ok", isError: false }, { toolUseId: expect.any(String), content: "created", isError: false }]);
    expect(readFileSync(join(cwd, "a.ts"), "utf8")).toBe("export const a = 2;\n");
    expect(readFileSync(join(cwd, "lib/b.ts"), "utf8")).toBe("export const b = 3;\n");
  });

  it("settles an edit whose text is not there as a failed call, and never writes outside the directory", async () => {
    const cwd = tempDir("realm-fake-edit-");
    writeFileSync(join(cwd, "a.ts"), "x\n");
    const a = new FakeAdapter({ script: [{ on: "go", emit: [
      { kind: "tool", name: "Edit", apply: true, input: { file_path: "a.ts", old_string: "missing", new_string: "y" }, result: "ok" },
      { kind: "tool", name: "Write", apply: true, input: { file_path: "../escape.ts", content: "no" }, result: "ok" },
    ] }] });
    const results = await turn(a, cwd, "go");
    expect(results.map((r) => r.isError)).toEqual([true, true]);
    expect(readFileSync(join(cwd, "a.ts"), "utf8")).toBe("x\n");
    expect(existsSync(join(cwd, "..", "escape.ts"))).toBe(false);
  });
  it("an echo step says back the message it was handed, attachments and all", async () => {
    const a = new FakeAdapter({ script: [{ on: "plan", emit: [{ kind: "echo" }] }] });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    await h.send({ text: "a plan with <tab kind=\"browser\">", attachments: [{ path: "/tmp/shot.png", mime: "image/png" }] });
    const said: string[] = [];
    for await (const e of h.events) { if (e.type === "assistant_text") said.push(e.payload.text); if (e.type === "status" && e.payload.status === "idle" && said.length) break; }
    expect(said).toEqual(["echo: a plan with <tab kind=\"browser\">\nattached: /tmp/shot.png (image/png)"]);
    await h.dispose();
  });
});
