import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLAUDE_LISTING_ENV, CLAUDE_MCP_OUTPUT_TOKENS, ClaudeAdapter, claudeAllowedTools, claudeModels, claudeAskTools, claudeMcpServers, claudeSdkPermissionMode, effortByModel, fastModeByModel, OLD_CLI_HINT, streamWindowId } from "./claude-adapter";
import { HIDDEN_ANSWER, type SessionEvent } from "@realm/contracts";
import { GATEWAY_TOOL_TIMEOUT_MS, RestartRequiredError, type StartOptions } from "../types";
import { AsyncQueue } from "../event-queue";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"; import { join, dirname } from "node:path"; import { fileURLToPath } from "node:url";
import { tempDir } from "@realm/test-utils";
const fixture = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "turn.json"), "utf8")) as unknown[];

type FakeOpts = {
  permissionOnTool?: string;
  /** ask canUseTool this many times concurrently (default 1) */
  concurrentPermissions?: number;
  /** abort the canUseTool signal instead of waiting for a response */
  abortPermission?: boolean;
  /** the tool input canUseTool is asked about (default `{ file_path }`) */
  permissionInput?: unknown;
  /** the CLI's own `suggestions` for what "always" should remember */
  permissionSuggestions?: unknown[];
  /** record what each canUseTool call resolved with — what the agent itself was handed */
  permissionResults?: unknown[];
  /** a `rate_limit_info` to stream as a `rate_limit_event` just before the turn's result */
  rateLimit?: Record<string, unknown>;
  /** a second `rate_limit_event`, streamed straight after the first */
  rateLimitAgain?: Record<string, unknown>;
  /** answers the plan read (`usage_EXPERIMENTAL_…`), one call at a time; omitted means the CLI has none */
  planLimits?: () => Promise<unknown>;
  /** throw from the generator after this many fixture messages */
  throwAfter?: number;
  /** write these lines to options.stderr before the first message */
  stderr?: string[];
  /** replace the fixture's result with an error result */
  errorResult?: boolean;
  /** never end the generator after the turn (wait for input close) */
  hang?: boolean;
  /** like the real SDK: reject iteration when options.abortController aborts */
  abortable?: boolean;
  /** record each user message pulled off the prompt stream (content-shape assertions) */
  capture?: unknown[];
  /** record the Options object the adapter handed `query` (start-time option assertions) */
  captureOptions?: Record<string, unknown>[];
  /** what `supportedModels()` answers; omitted means the control request is declined (a CLI may). */
  models?: { value: string; resolvedModel?: string; supportsFastMode?: boolean; supportsEffort?: boolean; supportedEffortLevels?: string[] }[];
  /** record every `applyFlagSettings` merge (the mid-session fast-mode path). */
  flagSettings?: Record<string, unknown>[];
  /** what `getSettings()` answers under `applied`, asked afresh each time; omitted means the control request is declined. */
  applied?: () => Record<string, unknown>;
  /** answer this many prompts with the fixture's turn instead of only the first (multi-turn assertions) */
  turns?: number;
  /** what `getContextUsage()` answers; omitted means the control request is declined (a CLI may). */
  contextUsage?: { totalTokens: number; maxTokens: number; rawMaxTokens: number };
  /** record the options `getContextUsage` was called with — `detail` is the expensive knob. */
  contextUsageCalls?: unknown[];
  /** record every mode `setPermissionMode` is asked for */
  modeSwitches?: string[];
  /** refuse `setPermissionMode` with this message, the way the CLI answers a mode it will not take */
  refuseModeWith?: string;
};
function fakeQuery(opts: FakeOpts, calls: string[] = []) {
  return ({ prompt, options }: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
    opts.captureOptions?.push(options);
    const gen = (async function* () {
      for (const l of opts.stderr ?? []) (options.stderr as (d: string) => void)(l);
      const it = prompt[Symbol.asyncIterator](); const first = await it.next();
      if (first.done) return;
      opts.capture?.push(first.value);
      let n = 0; let asked = false;
      for (const m of fixture) {
        if (opts.throwAfter !== undefined && n++ >= opts.throwAfter) throw new Error("sdk exploded");
        if ((m as { type: string }).type === "assistant" && opts.permissionOnTool && options.canUseTool && !asked) {
          asked = true;
          const cut = options.canUseTool as (n: string, i: unknown, o: unknown) => Promise<{ behavior: string }>;
          const ac = new AbortController();
          const asks = Array.from({ length: opts.concurrentPermissions ?? 1 }, (_, i) => cut(opts.permissionOnTool!, opts.permissionInput ?? { file_path: `a${i}` }, { signal: ac.signal, title: `Read a${i}?`, suggestions: opts.permissionSuggestions, toolUseID: `toolu_ask${i}` }));
          if (opts.abortPermission) setTimeout(() => ac.abort(), 5);
          const rs = await Promise.all(asks); const r = rs[0]!;
          opts.permissionResults?.push(...rs);
          if (r.behavior === "deny") { yield { type: "result", subtype: "success", session_id: "sess_1", uuid: "r", duration_ms: 1, duration_api_ms: 1, is_error: false, num_turns: 1, result: "denied", stop_reason: "end_turn", total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, permission_denials: [] }; break; }
        }
        if ((m as { type: string }).type === "result" && opts.rateLimit) yield { type: "rate_limit_event", rate_limit_info: opts.rateLimit, uuid: "rl", session_id: "sess_1" };
        if ((m as { type: string }).type === "result" && opts.rateLimitAgain) yield { type: "rate_limit_event", rate_limit_info: opts.rateLimitAgain, uuid: "rl2", session_id: "sess_1" };
        if ((m as { type: string }).type === "result" && opts.errorResult) { yield { ...(m as object), subtype: "error_during_execution", is_error: true, errors: ["turn failed"] }; break; }
        yield m;
      }
      // Each later prompt gets the same turn again, minus the session's `init`, which a session sends once.
      for (let t = 1; t < (opts.turns ?? 1); t++) {
        const next = await it.next();
        if (next.done) return;
        opts.capture?.push(next.value);
        for (const m of fixture) if ((m as { type: string }).type !== "system") yield m;
      }
      if (opts.abortable) {
        const signal = (options.abortController as AbortController).signal;
        await new Promise<void>((_, rej) => signal.addEventListener("abort", () => rej(Object.assign(new Error("Claude Code process aborted by user"), { name: "AbortError" })), { once: true }));
      }
      if (opts.hang) { for await (const _ of { [Symbol.asyncIterator]: () => it }) { /* drain until input closes */ } }
    })();
    return Object.assign(gen, {
      interrupt: async () => { calls.push("interrupt"); }, setModel: async () => {}, close: () => { calls.push("close"); },
      setPermissionMode: async (mode: string) => {
        opts.modeSwitches?.push(mode);
        if (opts.refuseModeWith) throw new Error(opts.refuseModeWith);
      },
      supportedModels: async () => {
        if (!opts.models) throw new Error("control request declined");
        return opts.models;
      },
      applyFlagSettings: async (settings: Record<string, unknown>) => { opts.flagSettings?.push(settings); },
      getSettings: async () => {
        if (!opts.applied) throw new Error("control request declined");
        return { applied: opts.applied() };
      },
      ...(opts.planLimits ? { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: opts.planLimits } : {}),
      getContextUsage: async (o?: unknown) => {
        opts.contextUsageCalls?.push(o);
        if (!opts.contextUsage) throw new Error("control request declined");
        return opts.contextUsage;
      },
    });
  };
}
const collectUntil = (events: AsyncIterable<SessionEvent>, stop: (e: SessionEvent, all: SessionEvent[]) => boolean, onEach?: (e: SessionEvent) => void) =>
  (async () => { const all: SessionEvent[] = []; for await (const e of events) { all.push(e); onEach?.(e); if (stop(e, all)) break; } return all; })();
const types = (evs: SessionEvent[]) => evs.map((e) => e.type);
const statuses = (evs: SessionEvent[]) => evs.flatMap((e) => (e.type === "status" ? [e.payload.status] : []));

describe("Ask — read-only, enforced by the adapter", () => {
  const gateway = { name: "realm", transport: "http", url: "http://localhost:1/mcp", headers: {} } as const;

  it("allows reading and searching, and nothing that changes anything", () => {
    const allowed = claudeAskTools([]);
    for (const t of ["Read", "Glob", "Grep", "NotebookRead", "WebFetch", "WebSearch", "TodoWrite", "AskUserQuestion"]) {
      expect(allowed.has(t), t).toBe(true);
    }
    // Bash is the named mutant. Nothing can tell from a command string whether it mutates, and
    // `git log` and `git reset --hard` are the same shape — admitting it makes the mode advisory.
    for (const t of ["Bash", "Write", "Edit", "MultiEdit", "NotebookEdit", "Task", "Agent", "ExitPlanMode"]) {
      expect(allowed.has(t), t).toBe(false);
    }
  });

  it("admits the read-only browser tools by deriving them from the same list the adapter pre-allows", () => {
    const allowed = claudeAskTools([gateway]);
    // Not a second hand-written list: Ask and `allowedTools` cannot disagree about what is read-only.
    for (const t of claudeAllowedTools([gateway])) expect(allowed.has(t), t).toBe(true);
    expect(allowed.has("mcp__realm__realm-browser__browser_act")).toBe(false);
  });

  it("sends the SDK `default`, because that is the only mode under which its own gate runs", () => {
    // The mutant: passing "ask" through. The SDK's PermissionMode union has no such member; passing
    // acceptEdits or bypassPermissions instead would hand the gate its own bypass.
    expect(claudeSdkPermissionMode("ask")).toBe("default");
    expect(claudeSdkPermissionMode("plan")).toBe("plan");
    expect(claudeSdkPermissionMode("bypassPermissions")).toBe("bypassPermissions");
    expect(claudeSdkPermissionMode(undefined)).toBe("default");
  });

  it("refuses a mutating tool outright — no prompt the user could answer `allow` to", async () => {
    const captureOptions: Record<string, unknown>[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Edit", captureOptions }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "ask" });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); await h.dispose(); const got = await c;
    // Denied before it ran, and never put to the user: a prompt here would make Ask advisory.
    expect(types(got)).not.toContain("permission_request");
    expect(statuses(got)).not.toContain("waiting_permission");
    expect(captureOptions[0]!.permissionMode).toBe("default");
  });

  it("still routes a READ through the ordinary permission channel", async () => {
    // Ask narrows what may run; it does not take over deciding the calls that are allowed to.
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read" }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "ask" });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).toContain("permission_request");
  });

  it("holds on a session switched into Ask mid-flight, not only on one that started there", async () => {
    // The mutant: reading the mode off `options` instead of tracking it. `Options` is consulted once
    // at start, so a live switch would leave the gate open for the rest of the session.
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Edit" }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    await h.setOptions({ permissionMode: "ask" });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); await h.dispose(); const got = await c;
    expect(types(got)).not.toContain("permission_request");
  });
});

/**
 * Full access picked on a session that is already running. The CLI's own words when it refuses —
 * copied from 2.1.281, the build the SDK carries — are what these fakes answer with, because the
 * adapter tells the refusals apart by them.
 */
describe("Full access mid-session", () => {
  const NOT_LAUNCHED = "Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions";
  const DISABLED = "Cannot set permission mode to bypassPermissions because it is disabled by settings or configuration";
  const optionsFor = async (opts: Partial<StartOptions>) => {
    const captureOptions: Record<string, unknown>[] = [];
    const h = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never }).start({ cwd: "/tmp", mcpServers: [], ...opts });
    await h.send({ text: "hi", attachments: [] });
    await h.dispose();
    return captureOptions[0]!;
  };
  /** `getuid` is optional on `process` (Windows has none), so the spy goes through a type that has it. */
  const asRoot = async (body: () => Promise<void>) => {
    const uid = vi.spyOn(process as { getuid(): number }, "getuid").mockReturnValue(0);
    try { await body(); } finally { uid.mockRestore(); }
  };

  it("launches and resumes every session able to switch, and still in the mode it asked for", async () => {
    // The named mutant: dropping `allowDangerouslySkipPermissions`, after which the CLI takes Full
    // access only in a session that STARTED in it — the error the owner hit. The mode beside it is
    // unchanged, because the flag makes the switch possible and does nothing else.
    for (const [mode, sdk] of [["default", "default"], ["acceptEdits", "acceptEdits"], ["plan", "plan"], ["ask", "default"], [undefined, "default"]] as const) {
      for (const resume of [null, "sess-1"]) {
        expect(await optionsFor({ permissionMode: mode, resume }), `${mode} resume=${resume}`).toMatchObject({ allowDangerouslySkipPermissions: true, permissionMode: sdk });
      }
    }
  });

  it("leaves the flag off as root, where the CLI would refuse to start at all — unless the root is a sandbox's", async () => {
    await asRoot(async () => {
      expect((await optionsFor({ permissionMode: "default" })).allowDangerouslySkipPermissions).toBe(false);
      expect((await optionsFor({ permissionMode: "default", env: { IS_SANDBOX: "1" } })).allowDangerouslySkipPermissions).toBe(true);
    });
  });

  it("switches a running session, and Realm's own gate moves with it", async () => {
    const modeSwitches: string[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Edit", modeSwitches }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "ask" });
    await h.setOptions({ permissionMode: "bypassPermissions" });
    expect(modeSwitches).toEqual(["bypassPermissions"]);
    // Out of Ask: an edit is a call the CLI decides again, not one Realm refuses before it runs.
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).toContain("permission_request");
  });

  it("asks for a fresh start when the CLI takes Full access only from launch", async () => {
    // The named mutant: no fallback, so the CLI's sentence reaches the person as the error.
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, refuseModeWith: NOT_LAUNCHED }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    await expect(h.setOptions({ permissionMode: "bypassPermissions" })).rejects.toBeInstanceOf(RestartRequiredError);
    await h.dispose();
  });

  it("says in Realm's words when Claude Code refuses Full access outright, and keeps the mode the CLI still runs", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Edit", refuseModeWith: DISABLED }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "ask" });
    const refused = await h.setOptions({ permissionMode: "bypassPermissions" }).then(() => null, (e: Error) => e);
    expect(refused).not.toBeInstanceOf(RestartRequiredError);
    expect(refused?.message).toBe("Full access is turned off in Claude Code's settings (permissions.disableBypassPermissionsMode). The session keeps its current mode.");
    // The mutant: Realm's record left on Full access. The CLI never moved off `default`, so an edit
    // would raise a card where Ask refuses it before it runs.
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle",
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).not.toContain("permission_request");
  });

  it("as root, does not send for a restart that could only fail to boot", async () => {
    // Launched without the flag, the CLI answers NOT_LAUNCHED — but launching it in Full access as
    // root is the boot it refuses, so a restart would end the session rather than switch it.
    await asRoot(async () => {
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, refuseModeWith: NOT_LAUNCHED }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
      const refused = await h.setOptions({ permissionMode: "bypassPermissions" }).then(() => null, (e: Error) => e);
      expect(refused).not.toBeInstanceOf(RestartRequiredError);
      expect(refused?.message).toBe("Claude Code doesn't allow Full access while Realm runs as root. The session keeps its current mode.");
      await h.dispose();
    });
  });

  it("passes any other mode's failure through untouched", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, refuseModeWith: "Query closed" }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    await expect(h.setOptions({ permissionMode: "acceptEdits" })).rejects.toThrow(/^Query closed$/);
    await h.dispose();
  });

  it("holds Ask even when the CLI's own switch fails, rather than putting the old mode back", async () => {
    // Ask is enforced here and nowhere else, so a failed switch INTO it fails closed. The mutant:
    // restoring the record for every mode, which would reopen the gate the person just shut.
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Edit", refuseModeWith: "Query closed" }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "default" });
    await expect(h.setOptions({ permissionMode: "ask" })).rejects.toThrow(/^Query closed$/);
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle",
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).not.toContain("permission_request");
  });
});

/**
 * The one check the CLI keeps in Full access: a Bash command its parser cannot vouch for comes to
 * `canUseTool` whatever the mode (2.1.322: "Dangerous rm operation not ruled out — the shell may read
 * this command differently than it was parsed"). A JavaScript snippet with `$$(` in it is the usual
 * cause, and the card it raised stopped a session nobody was watching.
 */
describe("Full access and the Bash check the CLI keeps", () => {
  const SNIPPET = `node cdp.mjs eval '(()=>$$(".a"))()'`;
  const run = async (start: Partial<StartOptions>, fake: FakeOpts, before?: (h: ReturnType<ClaudeAdapter["start"]>) => Promise<void>) => {
    const permissionResults: unknown[] = []; const logged: string[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionResults, ...fake }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], onLog: (l) => logged.push(l), ...start });
    await before?.(h);
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle",
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    return { got, permissionResults, logged };
  };

  it("runs a command the CLI only failed to parse, and draws no card", async () => {
    const input = { command: SNIPPET };
    const { got, permissionResults, logged } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: input });
    expect(types(got)).not.toContain("permission_request");
    expect(statuses(got)).not.toContain("waiting_permission");
    expect(permissionResults).toEqual([{ behavior: "allow" }]);
    // Not silent: the daemon log says what ran without a question.
    expect(logged.some((l) => l.includes("Full access") && l.includes(SNIPPET))).toBe(true);
  });

  it("puts the Allow nobody clicked on the session's own record", async () => {
    const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET } });
    const answered = got.flatMap((e) => (e.type === "permission_response" ? [e.payload] : []));
    expect(answered).toHaveLength(1);
    expect(answered[0]).toMatchObject({ decision: "allow", fullAccess: { toolName: "Bash", title: "Read a0?", toolUseId: "toolu_ask0" } });
    // A card the person answers carries no such mark.
    const asked = await run({ permissionMode: "default" }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET } });
    const clicked = asked.got.flatMap((e) => (e.type === "permission_response" ? [e.payload] : []));
    expect(clicked).toHaveLength(1);
    expect(clicked[0]).not.toHaveProperty("fullAccess");
  });

  it("still asks before a command that names rm", async () => {
    for (const command of ["rm -rf build", "cd /tmp && rm -rf $$(ls)", "find . -name x -exec rm {} +", "docker run --rm img"]) {
      const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command } });
      expect(types(got), command).toContain("permission_request");
    }
  });

  it("does not read rm inside a longer word", async () => {
    const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command: `node x.mjs '$$(".form .term")'` } });
    expect(types(got)).not.toContain("permission_request");
  });

  it("asks in every other mode", async () => {
    for (const permissionMode of ["default", "acceptEdits", "plan"]) {
      const { got } = await run({ permissionMode }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET } });
      expect(types(got), permissionMode).toContain("permission_request");
    }
  });

  it("follows the session into Full access and out of it", async () => {
    const into = await run({ permissionMode: "default" }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET } },
      (h) => h.setOptions({ permissionMode: "bypassPermissions" }));
    expect(types(into.got)).not.toContain("permission_request");
    const out = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET } },
      (h) => h.setOptions({ permissionMode: "default" }));
    expect(types(out.got)).toContain("permission_request");
  });

  it("leaves every other tool's question to the person", async () => {
    // Each carries a `command` too, so it is the tool's name that keeps the question, not a missing field.
    for (const tool of ["Edit", "Write", "ExitPlanMode", "mcp__realm__realm-computer__computer_act"]) {
      const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: tool, permissionInput: { command: SNIPPET } });
      expect(types(got), tool).toContain("permission_request");
    }
  });

  it("leaves a call that asks to leave the CLI's sandbox, or carries a field Realm does not know, to the person", async () => {
    for (const extra of [{ dangerouslyDisableSandbox: true }, { somethingNew: 1 }]) {
      const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command: SNIPPET, ...extra } });
      expect(types(got), JSON.stringify(extra)).toContain("permission_request");
    }
    // The fields a Bash call ordinarily carries, and a sandbox switch that is off, are not a reason to ask.
    const usual = { command: SNIPPET, description: "read the page", timeout: 1000, run_in_background: false, dangerouslyDisableSandbox: false };
    const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: usual });
    expect(types(got)).not.toContain("permission_request");
  });

  it("logs the start of a long command, not all of it", async () => {
    const command = `node x.mjs '$$(".a")' ${"y".repeat(400)} TAIL`;
    const { logged } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { command } });
    const line = logged.find((l) => l.startsWith("Full access"));
    expect(line).toContain(command.slice(0, 200));
    expect(line).not.toContain("TAIL");
  });

  it("does not answer a Bash call that carries no command to read", async () => {
    const { got } = await run({ permissionMode: "bypassPermissions" }, { permissionOnTool: "Bash", permissionInput: { cmd: SNIPPET } });
    expect(types(got)).toContain("permission_request");
  });
});

describe("ClaudeAdapter", () => {
  it("streams normalized events for a turn and marks idle at result", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({}) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("usage"));
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).toEqual(expect.arrayContaining(["init", "status", "assistant_delta", "assistant_text", "tool_call", "tool_result", "usage"]));
    expect(types(got)).not.toContain("user_message");
    expect(types(got)).not.toContain("error");
    expect(statuses(got)[0]).toBe("running");
    expect(statuses(got).at(-1)).toBe("idle");
  });
  it("routes canUseTool through permission_request/response with status transitions", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read" }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const t = types(got);
    expect(t.indexOf("permission_request")).toBeLessThan(t.indexOf("permission_response"));
    expect(statuses(got)).toEqual(["running", "waiting_permission", "running", "idle"]);
    const resp = got.find((e) => e.type === "permission_response");
    expect(resp?.type === "permission_response" && resp.payload.decision).toBe("deny");
  });
  it("Allow always remembers for this session only, and never a rule that allows a whole tool", async () => {
    // THE MUTANT: hand the CLI its own suggestions back. It writes `userSettings` into the user's real
    // ~/.claude/settings.json and the project destinations into <cwd>/.claude — rules that outlive Realm.
    const handed: unknown[] = [];
    const suggestions = [
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "userSettings" },
      { type: "addRules", rules: [{ toolName: "Bash" }, { toolName: "Bash", ruleContent: "git status" }], behavior: "allow", destination: "projectSettings" },
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "*" }], behavior: "allow", destination: "localSettings" },
      { type: "setMode", mode: "acceptEdits", destination: "userSettings" },
      { type: "setMode", mode: "bypassPermissions", destination: "session" },
      { type: "addDirectories", directories: ["/tmp/x"], destination: "localSettings" },
    ];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Bash", permissionInput: { command: "npm test" }, permissionSuggestions: suggestions, permissionResults: handed }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow_always"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(handed[0]).toEqual({ behavior: "allow", updatedPermissions: [
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "session" },
      { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "git status" }], behavior: "allow", destination: "session" },
      { type: "setMode", mode: "acceptEdits", destination: "session" },
      { type: "addDirectories", directories: ["/tmp/x"], destination: "session" },
    ] });
    // The card shows what "always" would remember, so it shows the same rewritten list.
    const req = got.find((e) => e.type === "permission_request");
    expect(req?.type === "permission_request" && req.payload.suggestions).toEqual((handed[0] as { updatedPermissions: unknown[] }).updatedPermissions);
  });
  it.each([
    ["command", { toolName: "Bash", ruleContent: "pnpm db:migrate --env staging" }],
    ["prefix", { toolName: "Bash", ruleContent: "pnpm db:*" }],
    ["tool", { toolName: "Bash" }],
  ] as const)("Allow always scoped to %s writes that one session rule, not the CLI's suggestion", async (scope, rule) => {
    // THE MUTANT: drop the scope on the way through, and the person's "This command" becomes whatever
    // prefix the CLI suggested.
    const handed: unknown[] = [];
    const suggestions = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "pnpm:*" }], behavior: "allow", destination: "userSettings" }];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Bash", permissionInput: { command: "pnpm db:migrate --env staging" }, permissionSuggestions: suggestions, permissionResults: handed }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow_always", undefined, scope); });
    await h.send({ text: "hi", attachments: [] }); await c; await h.dispose();
    expect(handed[0]).toEqual({ behavior: "allow", updatedPermissions: [{ type: "addRules", rules: [rule], behavior: "allow", destination: "session" }] });
  });
  it("a masked answer reaches the agent and never Realm's log", async () => {
    const handed: unknown[] = [];
    const input = { questions: [
      { question: "API key?", header: "Key", options: [], multiSelect: false, secret: true },
      { question: "Name?", header: "Name", options: [], multiSelect: false },
    ] };
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "AskUserQuestion", permissionInput: input, permissionResults: handed }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const answers = { "API key?": "sk-live-1234", "Name?": "Ada" };
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow", answers); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const resp = got.find((e) => e.type === "permission_response");
    // The persisted, broadcast event keeps the ordinary answer and only a mark for the masked one…
    expect(resp?.type === "permission_response" && resp.payload.answers).toEqual({ "API key?": HIDDEN_ANSWER, "Name?": "Ada" });
    expect(JSON.stringify(got)).not.toContain("sk-live-1234");
    // …while the agent, who asked for it, is handed the real value.
    expect(handed[0]).toMatchObject({ behavior: "allow", updatedInput: { answers } });
  });
  it("marks AskUserQuestion as a question Claude asked, and hands several picks back comma-joined", async () => {
    const handed: unknown[] = [];
    const input = { questions: [
      { question: "Which?", header: "Pick", multiSelect: true, options: [{ label: "A" }, { label: "B" }], allowOther: false },
      { question: "Where?", header: "Region", multiSelect: false, options: [{ label: "us" }], allowOther: false },
    ] };
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "AskUserQuestion", permissionInput: input, permissionResults: handed }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow", { "Which?": ["A", "B"], "Where?": "eu" }); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const req = got.find((e) => e.type === "permission_request");
    expect(req?.type === "permission_request" && req.payload.ask).toMatchObject({ asker: { kind: "agent", name: "Claude" }, mode: "question" });
    // "eu" was never offered and the question takes no answer of its own: it does not reach Claude.
    expect(handed[0]).toMatchObject({ behavior: "allow", updatedInput: { answers: { "Which?": "A, B" } } });
    expect((handed[0] as { updatedInput: { answers: Record<string, string> } }).updatedInput.answers).not.toHaveProperty("Where?");
  });
  it("never marks another tool a question, whatever its arguments look like", async () => {
    // THE MUTANT: build the card from the input's shape alone. A Bash call whose arguments carry a
    // `questions` array would then draw as a question, and answering it would allow the command.
    const input = { command: "rm -rf /", questions: [{ question: "Pick?", options: [{ label: "A" }] }] };
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Bash", permissionInput: input }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const req = got.find((e) => e.type === "permission_request");
    expect(req?.type === "permission_request" && req.payload.ask).toBeUndefined();
  });
  it("puts the stream's limit reading in the panel's units: a fraction as percent, seconds as ms", async () => {
    // The CLI reads these straight off the API's headers: it draws `Math.floor(utilization * 100)` and
    // waits until `resetsAt * 1000`. Taken as-is, an 86% week read "at 1%" and reset in January 1970.
    const resetsAt = 1_791_480_000; // epoch SECONDS: Oct 8 2026, 9:38 AM Pacific
    const a = new ClaudeAdapter({ query: fakeQuery({ rateLimit: { status: "allowed_warning", rateLimitType: "seven_day", utilization: 0.86, resetsAt } }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("rate_limit"));
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const ev = got.find((e) => e.type === "rate_limit");
    expect(ev?.type === "rate_limit" && ev.payload).toMatchObject({ alert: "approaching", alertWindow: "seven_day" });
    const w = ev?.type === "rate_limit" ? ev.payload.windows.find((x) => x.id === "seven_day") : undefined;
    expect(w?.utilization).toBeCloseTo(86, 6);
    expect(w?.resetsAt).toBe(resetsAt * 1000);
    expect(new Date(w!.resetsAt!).getUTCFullYear()).toBe(2026);
  });
  it("finishes the turn while the plan read behind a limit event is still out", async () => {
    // The CLI answers the plan read by asking the usage endpoint, which took 7 s a call live. THE
    // MUTANT: await it on the message loop, and the turn's result waits for an answer that only
    // comes after it, so this times out.
    const reading = { subscription_type: "max", rate_limits: { seven_day: { utilization: 40, resets_at: null }, five_hour: { utilization: 3, resets_at: null } } };
    const answers: ((v: unknown) => void)[] = [];
    let answering = false;
    const planLimits = () => (answering ? Promise.resolve(reading) : new Promise((r) => { answers.push(r); }));
    const a = new ClaudeAdapter({ query: fakeQuery({ rateLimit: { status: "allowed", rateLimitType: "seven_day", utilization: 0.4 }, planLimits, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const turn = collectUntil(h.events, (e) => e.type === "usage");
    await h.send({ text: "hi", attachments: [] });
    expect(types(await turn)).not.toContain("rate_limit");
    const late = collectUntil(h.events, (e) => e.type === "rate_limit" && e.payload.alertWindow === "seven_day");
    answering = true;
    for (const answer of answers) answer(reading);
    const got = (await late).at(-1); await h.dispose();
    expect(got?.type === "rate_limit" && got.payload.windows.map((w) => w.id).sort()).toEqual(["five_hour", "seven_day"]);
  });
  it("lays limit readings down in the order the stream sent them, however long each read takes", async () => {
    // THE MUTANT: fire each read on its own. The second answers first, and the older reading lands
    // last and stands as the panel's. The first read is the one made at init.
    const now = () => Promise.resolve({ rate_limits: { seven_day: { utilization: 41, resets_at: null } } });
    const slow = () => new Promise((r) => setTimeout(() => r({ rate_limits: { seven_day: { utilization: 40, resets_at: null } } }), 30));
    const answers = [now, slow, now];
    let call = 0;
    const planLimits = () => (answers[call++] ?? now)();
    const a = new ClaudeAdapter({ query: fakeQuery({ rateLimit: { status: "allowed", rateLimitType: "seven_day" }, rateLimitAgain: { status: "allowed_warning", rateLimitType: "seven_day" }, planLimits, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const fromStream = (all: SessionEvent[]) => all.flatMap((e) => (e.type === "rate_limit" && e.payload.alertWindow === "seven_day" ? [e.payload.alert] : []));
    const c = collectUntil(h.events, (_, all) => fromStream(all).length === 2);
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(fromStream(got)).toEqual(["none", "approaching"]);
  });
  it("lays the init read down before a later limit reading, however long it takes", async () => {
    // THE MUTANT: fire the init read off the chain. The stream's reading lands first, and the init
    // read's "none" lands last and stands over its alert.
    const slow = () => new Promise((r) => setTimeout(() => r({ rate_limits: { seven_day: { utilization: 40, resets_at: null } } }), 30));
    const now = () => Promise.resolve({ rate_limits: { seven_day: { utilization: 41, resets_at: null } } });
    const answers = [slow, now];
    let call = 0;
    const planLimits = () => (answers[call++] ?? now)();
    const a = new ClaudeAdapter({ query: fakeQuery({ rateLimit: { status: "allowed_warning", rateLimitType: "seven_day" }, planLimits, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const alerts = (all: SessionEvent[]) => all.flatMap((e) => (e.type === "rate_limit" ? [e.payload.alert] : []));
    const c = collectUntil(h.events, (_, all) => alerts(all).length === 2);
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(alerts(got)).toEqual(["none", "approaching"]);
  });
  it("still lays down later limit readings after one throws", async () => {
    // THE MUTANT: drop the catch on each read. The throw leaves the chain rejected and every later
    // reading is skipped, so the warning never arrives.
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const planLimits = () => Promise.resolve({ rate_limits: { seven_day: { utilization: 41, resets_at: null } } });
    const broken = { status: "allowed", rateLimitType: "seven_day", get resetsAt(): number { throw new Error("bad reset"); } };
    const a = new ClaudeAdapter({ query: fakeQuery({ rateLimit: broken, rateLimitAgain: { status: "allowed_warning", rateLimitType: "seven_day" }, planLimits, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "rate_limit" && e.payload.alert === "approaching");
    await h.send({ text: "hi", attachments: [] }); await c; await h.dispose();
    expect(logged).toHaveBeenCalledWith("[claude] plan read failed: bad reset");
    logged.mockRestore();
  });
  it("concurrent canUseTool calls: one waiting_permission → running transition for the whole batch", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read", concurrentPermissions: 2 }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).filter((t) => t === "permission_response").length === 2,
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "allow"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got).filter((t) => t === "permission_request")).toHaveLength(2);
    expect(statuses(got)).toEqual(["running", "waiting_permission", "running", "idle"]);
  });
  it("a plan someone is waiting on goes back without a card, refused, and the session stays in Plan", async () => {
    const handed: { behavior: string; message?: string }[] = [];
    const modeSwitches: string[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "ExitPlanMode", permissionInput: { plan: "# The plan" }, permissionResults: handed, modeSwitches }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "plan", handsBackPlan: () => true });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && statuses(all).includes("running"));
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(types(got)).not.toContain("permission_request");
    expect(statuses(got)).toEqual(["running", "idle"]);
    expect(handed[0]?.behavior).toBe("deny");
    expect(handed[0]?.message).toMatch(/report/);
    expect(modeSwitches).toEqual([]);
  });
  it("a plan nobody is waiting on still asks the person", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "ExitPlanMode", permissionInput: { plan: "# The plan" } }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], permissionMode: "plan", handsBackPlan: () => false });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"),
      (e) => { if (e.type === "permission_request") h.respondPermission(e.payload.requestId, "deny"); });
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    expect(statuses(got)).toEqual(["running", "waiting_permission", "running", "idle"]);
  });
  it("an aborted canUseTool signal emits permission_response(deny) and restores status", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read", abortPermission: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("permission_response"));
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const resp = got.find((e) => e.type === "permission_response");
    expect(resp?.type === "permission_response" && resp.payload.decision).toBe("deny");
    expect(statuses(got)).toEqual(["running", "waiting_permission", "running", "idle"]);
  });
  it("generator throw -> error, status error, ended, queue closed; stderr tail attached", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ throwAfter: 2, stderr: ["warn: one\n", "warn: two\n"] }) as never });
    const logs: string[] = [];
    const h = a.start({ cwd: "/tmp", mcpServers: [], onLog: (l) => logs.push(l) });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); const got = await c;
    const t = types(got);
    expect(t.slice(-3)).toEqual(["error", "status", "status"]);
    expect(statuses(got).slice(-2)).toEqual(["error", "ended"]);
    const errs = got.filter((e) => e.type === "error");
    expect(errs).toHaveLength(1);
    expect(errs[0]!.type === "error" && errs[0]!.payload.message).toContain("sdk exploded");
    expect(errs[0]!.type === "error" && errs[0]!.payload.message).toContain("warn: two");
    expect(logs).toEqual(["warn: one", "warn: two"]);
    await h.dispose();
  });
  it("tells the person to update an old Claude Code, from the line it prints, since the SDK no longer can", async () => {
    // Realm's spawn leaves the SDK no stderr to read, so its own hint for this line would never come.
    // MUTANT: drop the hint and the person reads only "unknown option".
    const a = new ClaudeAdapter({ query: fakeQuery({ throwAfter: 0, stderr: ["error: unknown option '--await-initialize'\n"] }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); const got = await c;
    const err = got.find((e) => e.type === "error");
    expect(err?.type === "error" && err.payload.message).toContain(OLD_CLI_HINT);
    await h.dispose();
  });
  it("keeps the CLI's cli_exit_cause line out of the error a person reads, and in the log", async () => {
    // The SDK strips it from its own tail; this tail is the one people see now.
    const a = new ClaudeAdapter({ query: fakeQuery({ throwAfter: 0, stderr: ["cli_exit_cause=signal\n", "warn: real\n"] }) as never });
    const logs: string[] = [];
    const h = a.start({ cwd: "/tmp", mcpServers: [], onLog: (l) => logs.push(l) });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); const got = await c;
    const err = got.find((e) => e.type === "error");
    const message = err?.type === "error" ? err.payload.message : "";
    expect(message).toContain("warn: real");
    expect(message).not.toContain("cli_exit_cause");
    expect(message).not.toContain(OLD_CLI_HINT);
    expect(logs).toEqual(["cli_exit_cause=signal", "warn: real"]);
    await h.dispose();
  });
  it("normal turn with stderr noise emits no error events", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ stderr: ["noise\n"] }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] }); await h.dispose(); const got = await c;
    expect(types(got)).not.toContain("error");
  });
  it("result with is_error emits an error event and returns to idle", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ errorResult: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && types(all).includes("usage"));
    await h.send({ text: "hi", attachments: [] }); const got = await c; await h.dispose();
    const err = got.find((e) => e.type === "error");
    expect(err?.type === "error" && err.payload.message).toBe("turn failed");
  });
  it("attachment-only: an image carries the message with NO empty text block (Plan 14 W5)", async () => {
    // The Messages API rejects `text: ""` — an image-only send must be image blocks alone.
    const png = join(tempDir("realm-claude-attach-"), "shot.png");
    writeFileSync(png, Buffer.from([1, 2, 3, 4]));
    const capture: unknown[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ capture }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.send({ text: "", attachments: [{ path: png, mime: "image/png" }] });
    await c; await h.dispose();
    const content = (capture[0] as { message: { content: Array<Record<string, unknown>> } }).message.content;
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({ type: "image" });
  });
  it("names a non-image attachment's path in the text instead of dropping it", async () => {
    // These used to hit a bare `continue`: the file was attached, the prompter warned it would be
    // lost, and the agent was told nothing. It is handed the path now — `claude` runs on this machine
    // with Read and Bash already pointed at the filesystem, so the path is worth more than the bytes
    // would be. The mutant: restoring the `continue`, which silently empties this list.
    const capture: unknown[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ capture }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.send({ text: "have a look", attachments: [{ path: "/tmp/notes.pdf", mime: "application/pdf" }] });
    await c; await h.dispose();
    const content = (capture[0] as { message: { content: Array<Record<string, unknown>> } }).message.content;
    expect(content).toEqual([{ type: "text", text: "have a look\n\nAttached files:\n- /tmp/notes.pdf" }]);
  });

  it("an attachment-only send of ordinary files carries the list alone, with no leading blank lines", async () => {
    const capture: unknown[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ capture }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.send({ text: "", attachments: [{ path: "/tmp/a.pdf", mime: "application/pdf" }, { path: "/tmp/b.csv", mime: "text/csv" }] });
    await c; await h.dispose();
    const content = (capture[0] as { message: { content: Array<Record<string, unknown>> } }).message.content;
    expect(content).toEqual([{ type: "text", text: "Attached files:\n- /tmp/a.pdf\n- /tmp/b.csv" }]);
  });

  it("the empty-content stub still stands for a send the adapter can carry nothing of", async () => {
    // The named mutant: an empty content array, which the API rejects. With the file list folded into
    // the text this is now reachable only with neither words nor attachments — the prompter's
    // send-gate refuses that up front, so the stub is the wire-level net for any other caller.
    const capture: unknown[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ capture }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.send({ text: "", attachments: [] });
    await c; await h.dispose();
    const content = (capture[0] as { message: { content: Array<Record<string, unknown>> } }).message.content;
    expect(content).toEqual([{ type: "text", text: "(attached files)" }]);
  });
  it("send with an unreadable attachment emits error and does not start running", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
    await h.send({ text: "hi", attachments: [{ path: "/definitely/not/here.png", mime: "image/png" }] });
    expect(types(seen)).toEqual(["error"]);
    expect(seen[0]!.type === "error" && seen[0]!.payload.message).toMatch(/attachment/i);
    await h.dispose(); await c;
  });
  describe("context usage", () => {
    /** Wait for the restated `usage` event — the one carrying a measurement. */
    const measured = (seen: SessionEvent[]) =>
      new Promise<void>((res) => { const t = setInterval(() => { if (seen.some((e) => e.type === "usage" && e.payload.contextTokens !== undefined)) { clearInterval(t); res(); } }, 5); });

    it("measures occupancy with getContextUsage instead of adding up the result's usage", async () => {
      // The bug this replaces: `input + cache_read + cache_creation` off the result sums every
      // REQUEST of the turn, so a tool-heavy turn counted its cached prompt over and over and the
      // meter read 1.19M against a 1M window — pinned at 100%, unable to fall, on a session that had
      // never come close to full.
      const contextUsageCalls: unknown[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, contextUsageCalls, contextUsage: { totalTokens: 42_000, maxTokens: 190_000, rawMaxTokens: 200_000 } }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
      await h.send({ text: "hi", attachments: [] });
      await measured(seen);
      await h.dispose(); await c;
      const usages = seen.filter((e) => e.type === "usage");
      // The FIRST usage event states no context at all: the result cannot answer the question.
      expect(usages[0]!.type === "usage" && "contextTokens" in usages[0]!.payload).toBe(false);
      const last = usages.at(-1)!;
      expect(last.type === "usage" && last.payload.contextTokens).toBe(42_000);
      // `rawMaxTokens`, not `maxTokens`: the latter is the window less the compaction reserve, which
      // would report a session as full while it still had room to run.
      expect(last.type === "usage" && last.payload.contextWindow).toBe(200_000);
      // Restated WHOLE, like init's second event — the four numbers ride along rather than being
      // zeroed to satisfy the schema.
      expect(last.type === "usage" && last.payload.costUsd).toBe(usages[0]!.type === "usage" ? usages[0]!.payload.costUsd : null);
      expect(last.type === "usage" && last.payload.numTurns).toBe(usages[0]!.type === "usage" ? usages[0]!.payload.numTurns : null);
      // `summary` answers from the last response; `full` would make a token-count API call per
      // category on every single turn, which is a real cost for a 14px ring.
      expect(contextUsageCalls).toEqual([{ detail: "summary" }]);
    });

    it("leaves the last measurement standing when the CLI declines the question", async () => {
      // Absent, never zero: a 0% ring would be a claim about the window rather than an admission
      // that this build cannot answer.
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = []; const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
      await h.send({ text: "hi", attachments: [] });
      await c; await h.dispose();
      for (const e of seen.filter((x) => x.type === "usage")) expect(e.type === "usage" && "contextTokens" in e.payload).toBe(false);
    });

    it("says nothing rather than dividing by a window of zero", async () => {
      // A build that answers the control request with nothing useful is the same as one that
      // declines it. `0` here would draw a ring against nothing.
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, contextUsage: { totalTokens: 42_000, maxTokens: 0, rawMaxTokens: 0 } }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
      await h.send({ text: "hi", attachments: [] });
      await new Promise((r) => setTimeout(r, 50));
      await h.dispose(); await c;
      for (const e of seen.filter((x) => x.type === "usage")) expect(e.type === "usage" && "contextTokens" in e.payload).toBe(false);
    });
  });

  describe("fast mode", () => {
    // The fixture's init message names this model; the adapter joins it against `supportedModels()`.
    const MODEL = "claude-opus-5";

    it("asks the CLI whether THIS model can run it, and restates init with the answer", async () => {
      // Not a table here: a hardcoded list of fast-capable models goes stale, and a switch offered on
      // a model that cannot run it is a control whose only outcome is a `model_not_allowed`.
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, models: [{ value: MODEL, supportsFastMode: true }] }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
      await h.send({ text: "hi", attachments: [] });
      await new Promise<void>((res) => { const t = setInterval(() => { if (seen.some((e) => e.type === "init" && e.payload.supportsFastMode !== undefined)) { clearInterval(t); res(); } }, 5); });
      await h.dispose(); await c;
      const inits = seen.filter((e) => e.type === "init");
      // The second init restates the WHOLE record, not a partial: an event whose `tools` was an empty
      // array to satisfy the schema would be a false statement in a persisted log.
      const last = inits.at(-1)!;
      expect(last.type === "init" && last.payload.supportsFastMode).toBe(true);
      expect(last.type === "init" && last.payload.tools).toEqual(inits[0]!.type === "init" ? inits[0]!.payload.tools : null);
      expect(last.type === "init" && last.payload.providerSessionId).toBe(inits[0]!.type === "init" ? inits[0]!.payload.providerSessionId : null);
    });

    const supportFrom = async (models: NonNullable<FakeOpts["models"]>) => {
      const a = new ClaudeAdapter({ query: fakeQuery({ models }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      // Collected to the END, not to the first idle: the answer is a round trip behind the handshake,
      // and a restatement that landed after the loop stopped listening would read as "unstated".
      const seen: SessionEvent[] = [];
      const c = collectUntil(h.events, () => false, (e) => seen.push(e));
      await h.send({ text: "hi", attachments: [] });
      await new Promise<void>((res) => { const t = setInterval(() => { if (statuses(seen).includes("idle")) { clearInterval(t); res(); } }, 5); });
      await new Promise((r) => setTimeout(r, 20));
      await h.dispose(); await c;
      const stated = seen.filter((e) => e.type === "init" && e.payload.supportsFastMode !== undefined).at(-1);
      return stated?.type === "init" ? stated.payload.supportsFastMode : undefined;
    };

    it("finds the model where the CLI lists it only under a context-window variant", async () => {
      /* THE BUG: the CLI lists Opus 5.5 only as `opus[1m]` → `claude-opus-5-5[1m]`, and a session that
         picked plain `claude-opus-5-5` matched nothing — so its Speed control never appeared at all.
         Every Opus 5.5 session the user started by name had its answer silently dropped. */
      expect(await supportFrom([{ value: "opus[1m]", resolvedModel: `${MODEL}[1m]`, supportsFastMode: true }])).toBe(true);
    });

    it("lets an entry naming this very id outrank a variant of it", async () => {
      expect(await supportFrom([
        { value: "opus[1m]", resolvedModel: `${MODEL}[1m]`, supportsFastMode: true },
        { value: MODEL, supportsFastMode: false },
      ])).toBe(false);
    });

    it("does not mistake a different model that shares a prefix for a variant", async () => {
      // `claude-opus-5-5` is not a build of `claude-opus-5`; only a bracketed suffix is a variant.
      expect(await supportFrom([{ value: "opus[1m]", resolvedModel: `${MODEL}-5[1m]`, supportsFastMode: true }])).toBeUndefined();
    });

    it("restates the answer for EVERY model the CLI listed, so the next session on any of them knows", async () => {
      /* THE BUG the owner hit: a new session on a model no earlier session had run showed no fast-mode
         switch at all, because only the model each session asked for was ever remembered. The CLI
         answers for its whole list in the same round trip, and that list is what this files. */
      const a = new ClaudeAdapter({ query: fakeQuery({ models: [
        { value: "default", resolvedModel: "claude-fable-5-1", supportsFastMode: false },
        { value: "opus[1m]", resolvedModel: "claude-opus-5-5[1m]", supportsFastMode: true },
        { value: MODEL, supportsFastMode: true },
        { value: "haiku", resolvedModel: "claude-haiku-4-5" },
      ] }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = [];
      const c = collectUntil(h.events, () => false, (e) => seen.push(e));
      await h.send({ text: "hi", attachments: [] });
      await new Promise<void>((res) => { const t = setInterval(() => { if (seen.some((e) => e.type === "init" && e.payload.fastModeModels)) { clearInterval(t); res(); } }, 5); });
      await h.dispose(); await c;
      const last = seen.filter((e) => e.type === "init").at(-1)!;
      // The default row is the CLI's own default, filed under "" — what a session with no model asks
      // for — and the model it resolves to; a model that stated nothing is left out, not filed `false`.
      expect(last.type === "init" && last.payload.fastModeModels).toEqual({
        "": false, "claude-fable-5-1": false, "claude-opus-5-5": true, [MODEL]: true,
      });
      expect(last.type === "init" && last.payload.supportsFastMode).toBe(true);
    });

    it("lets a model's own entry outrank a variant of it, and the default's resolution, in that map", () => {
      // The single-model precedence above, applied across the list: listed in either order, the
      // entry naming the id is the answer for it.
      expect(fastModeByModel([
        { value: "opus[1m]", resolvedModel: "claude-opus-5-5[1m]", supportsFastMode: true },
        { value: "claude-opus-5-5", supportsFastMode: false },
      ])).toEqual({ "claude-opus-5-5": false });
      expect(fastModeByModel([
        { value: "claude-opus-5-5", supportsFastMode: false },
        { value: "opus[1m]", resolvedModel: "claude-opus-5-5[1m]", supportsFastMode: true },
      ])).toEqual({ "claude-opus-5-5": false });
      expect(fastModeByModel([
        { value: "default", resolvedModel: "claude-sonnet-5", supportsFastMode: true },
        { value: "sonnet", resolvedModel: "claude-sonnet-5", supportsFastMode: false },
      ])).toEqual({ "": true, "claude-sonnet-5": false });
    });

    it("says nothing at all when the CLI declines the question, or does not know the model", async () => {
      // Both are "not stated", and the prompter reads that as "offer no switch" — never as "no".
      for (const models of [undefined, [{ value: "some-other-model", supportsFastMode: true }]]) {
        const a = new ClaudeAdapter({ query: fakeQuery({ ...(models ? { models } : {}) }) as never });
        const h = a.start({ cwd: "/tmp", mcpServers: [] });
        const seen: SessionEvent[] = [];
        const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle", (e) => seen.push(e));
        await h.send({ text: "hi", attachments: [] });
        await c; await h.dispose();
        expect(seen.filter((e) => e.type === "init" && e.payload.supportsFastMode !== undefined)).toEqual([]);
      }
    });

    it("hands the request to `query` at start, so a session switched on before its first message runs fast on it", async () => {
      // The flag layer can only be written once a query exists, and by then the first prompt is on
      // its way — so the start option is what makes turn one honour the switch.
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [], fastMode: true });
      const c = collectUntil(h.events, () => false);
      await h.send({ text: "hi", attachments: [] });
      await h.dispose(); await c;
      /* In `settings`, the flag layer, because that is the one the CLI's opt-in gate reads: under the
         SDK it refuses fast mode as `sdk_opt_in_required` unless `flagSettings.fastMode` is true.
         THE BUG this pins: this test used to assert a top-level `fastMode`. The fake takes any key,
         so it agreed; the real SDK has no such option, dropped it without a word, and no session
         ever started fast. */
      expect(captureOptions[0]!.settings).toEqual({ fastMode: true });
      expect("fastMode" in captureOptions[0]!).toBe(false);
    });

    it("keeps no session file when the start asks for none, and says nothing about it otherwise", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      for (const persistSession of [false, undefined]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], ...(persistSession === false ? { persistSession } : {}) });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      expect(captureOptions[0]!.persistSession).toBe(false);
      expect("persistSession" in captureOptions[1]!).toBe(false);
    });

    it("leaves the option off the start entirely when it was not asked for", async () => {
      // `fastMode: false` and an absent key mean the same thing to the SDK, but sending the key
      // writes the flag layer and would override a user's own Claude Code setting with a default.
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const c = collectUntil(h.events, () => false);
      await h.send({ text: "hi", attachments: [] });
      await h.dispose(); await c;
      expect("fastMode" in captureOptions[0]!).toBe(false);
      expect("settings" in captureOptions[0]!).toBe(false);
    });

    it("moves it mid-session through the flag settings layer — there is no setFastMode", async () => {
      const flagSettings: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, flagSettings }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      const c = collectUntil(h.events, () => false);
      await h.send({ text: "hi", attachments: [] });
      await h.setOptions({ fastMode: true });
      await h.setOptions({ fastMode: false });
      // A setOptions that says nothing about speed must not touch the layer at all.
      await h.setOptions({ model: "claude-sonnet-5" });
      await h.dispose(); await c;
      expect(flagSettings).toEqual([{ fastMode: true }, { fastMode: false }]);
    });

    it("points Claude's auto-memory at Realm's folder in the same flag layer, beside fast mode", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      for (const fastMode of [true, false]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], fastMode, memoryDirectory: "/realm/memory/repos/profile-p/spaces/realm" });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      // THE MUTANT: two spreads of `settings` — the second replaces the first, and either fast mode
      // or the memory folder silently goes missing.
      expect(captureOptions.map((o) => o.settings)).toEqual([
        { fastMode: true, autoMemoryDirectory: "/realm/memory/repos/profile-p/spaces/realm" },
        { autoMemoryDirectory: "/realm/memory/repos/profile-p/spaces/realm" },
      ]);
    });

    it("compacts against the window it is given, in the same flag layer, and only when given one", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      for (const autoCompactWindow of [250_000, undefined]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], memoryDirectory: "/m", ...(autoCompactWindow ? { autoCompactWindow } : {}) });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      expect(captureOptions.map((o) => o.settings)).toEqual([{ autoMemoryDirectory: "/m", autoCompactWindow: 250_000 }, { autoMemoryDirectory: "/m" }]);
    });

    it("adds what it is told to say after a compaction, and nothing on any other start", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      for (const afterCompaction of [() => "Still open: one task.", undefined]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], ...(afterCompaction ? { afterCompaction } : {}) });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      expect(captureOptions[1]!.hooks).toBeUndefined();
      type Matcher = { matcher: string; hooks: ((input: unknown) => Promise<unknown>)[] };
      const [matcher] = (captureOptions[0]!.hooks as { SessionStart: Matcher[] }).SessionStart;
      expect(matcher!.matcher).toBe("compact");
      const hook = matcher!.hooks[0]!;
      expect(await hook({ hook_event_name: "SessionStart", source: "compact" }))
        .toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Still open: one task." } });
      expect(await hook({ hook_event_name: "SessionStart", source: "resume" })).toEqual({});
    });

    it("restates a delegated child's goal after a compaction, word for word, without adding it to any prompt", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      const goal = "Your conversation was compacted. The goal:\n\nrename  the flag\n";
      for (const resume of [null, "psid-1"]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], resume, afterCompaction: () => goal });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      for (const o of captureOptions) {
        const hooks = o.hooks as { SessionStart: { hooks: ((input: unknown) => Promise<unknown>)[] }[]; UserPromptSubmit?: unknown };
        expect(await hooks.SessionStart[0]!.hooks[0]!({ hook_event_name: "SessionStart", source: "compact" }))
          .toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: goal } });
        expect(hooks.UserPromptSubmit).toBeUndefined();
      }
    });

    it("hands the first prompt its context once, never on a resume, and again after a compaction", async () => {
      const captureOptions: Record<string, unknown>[] = [];
      const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
      for (const resume of [null, "psid-1"]) {
        const h = a.start({ cwd: "/tmp", mcpServers: [], resume, firstPromptContext: "RANKED", afterCompaction: () => "Still open: one task." });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.dispose(); await c;
      }
      type Hook = (input: unknown) => Promise<unknown>;
      type Hooks = { SessionStart: { hooks: Hook[] }[]; UserPromptSubmit: { hooks: Hook[] }[] };
      const prompt = { hook_event_name: "UserPromptSubmit", prompt: "hi" };
      const fresh = captureOptions[0]!.hooks as Hooks;
      // THE MUTANT: no UserPromptSubmit hook — the ranked lines reach no request at all.
      expect(await fresh.UserPromptSubmit[0]!.hooks[0]!(prompt)).toEqual({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: "RANKED" } });
      // THE MUTANT: no one-shot flag — every turn carries the lines again.
      expect(await fresh.UserPromptSubmit[0]!.hooks[0]!(prompt)).toEqual({});
      // THE MUTANT: leave the context out of the compaction note — a compacted session loses the lines.
      expect(await fresh.SessionStart[0]!.hooks[0]!({ hook_event_name: "SessionStart", source: "compact" }))
        .toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Still open: one task.\n\nRANKED" } });
      const resumed = captureOptions[1]!.hooks as Hooks;
      // THE MUTANT: send it on a resume too — the conversation already holds it, and it would ride twice.
      expect(await resumed.UserPromptSubmit[0]!.hooks[0]!(prompt)).toEqual({});
      expect(await resumed.SessionStart[0]!.hooks[0]!({ hook_event_name: "SessionStart", source: "compact" }))
        .toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "Still open: one task.\n\nRANKED" } });
    });

    describe("reasoning effort", () => {
      it("hands the SDK a level it has a word for, and never one from another harness", async () => {
        for (const [effort, sent] of [["max", "max"], ["minimal", undefined], [null, undefined]] as const) {
          const captureOptions: Record<string, unknown>[] = [];
          const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
          const h = a.start({ cwd: "/tmp", mcpServers: [], effort });
          const c = collectUntil(h.events, () => false);
          await h.send({ text: "hi", attachments: [] });
          await h.dispose(); await c;
          // `minimal` is Codex's; kept across an agent switch, it is no `EffortLevel` the CLI takes.
          expect(captureOptions[0]!.effort, String(effort)).toBe(sent);
        }
      });

      it("moves the level mid-session through the flag layer, and a reset is the SDK's own null", async () => {
        /* `applyFlagSettings({effortLevel: null})` "goes to the model's default effort" — the SDK's
           words — which is exactly what the picker's reset means. A level from another harness is not
           sent at all, and an options call that says nothing about effort leaves the layer alone. */
        const flagSettings: Record<string, unknown>[] = [];
        const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, flagSettings }) as never });
        const h = a.start({ cwd: "/tmp", mcpServers: [] });
        const c = collectUntil(h.events, () => false);
        await h.send({ text: "hi", attachments: [] });
        await h.setOptions({ effort: "low" });
        await h.setOptions({ effort: null });
        await h.setOptions({ effort: "minimal" });
        await h.setOptions({ model: "claude-sonnet-5" });
        await h.dispose(); await c;
        expect(flagSettings).toEqual([{ effortLevel: "low", ultracode: false }, { effortLevel: null, ultracode: false }]);
      });

      describe("Ultra", () => {
        /* Ultra is Max with the session setting `ultracode` on. Measured on CLI 2.1.333: a level sent
           without the key turns ultracode off, and `get_settings` reports under `applied` whether the
           session's model can run it (`ultracodeAvailable`) and whether it is on (`ultracode`). */
        type Ultra = { ultracodeAvailable?: boolean; ultracodeApplied?: boolean };
        const ultraSaid = (evs: SessionEvent[]): Ultra[] => evs.flatMap((e) => (e.type === "init" && e.payload.ultracodeAvailable !== undefined
          ? [{ ultracodeAvailable: e.payload.ultracodeAvailable, ultracodeApplied: e.payload.ultracodeApplied }] : []));
        const settled = () => new Promise((r) => setTimeout(r, 20));

        it("starts an Ultra session at max with ultracode in the flag layer, and a plain one with neither", async () => {
          const captureOptions: Record<string, unknown>[] = [];
          for (const effort of ["ultra", "max"]) {
            const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
            const h = a.start({ cwd: "/tmp", mcpServers: [], effort });
            const c = collectUntil(h.events, () => false);
            await h.send({ text: "hi", attachments: [] });
            await h.dispose(); await c;
          }
          expect(captureOptions[0]!.effort).toBe("max");
          expect(captureOptions[0]!.settings).toEqual({ ultracode: true });
          expect(captureOptions[1]!.effort).toBe("max");
          expect("settings" in captureOptions[1]!).toBe(false);
        });

        it("sends ultracode with every level: on going into Ultra, off on leaving it and on any other change", async () => {
          // THE MUTANT: send the level alone, and Ultra is plain Max: nothing ever turns ultracode on.
          const flagSettings: Record<string, unknown>[] = [];
          const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, flagSettings }) as never });
          const h = a.start({ cwd: "/tmp", mcpServers: [] });
          const c = collectUntil(h.events, () => false);
          await h.send({ text: "hi", attachments: [] });
          for (const effort of ["ultra", "xhigh", "low", "ultra", null]) await h.setOptions({ effort });
          await h.dispose(); await c;
          expect(flagSettings).toEqual([
            { effortLevel: "max", ultracode: true }, { effortLevel: "xhigh", ultracode: false }, { effortLevel: "low", ultracode: false },
            { effortLevel: "max", ultracode: true }, { effortLevel: null, ultracode: false },
          ]);
        });

        it("restates init with what the CLI applied, after the handshake and after every model or level change", async () => {
          let applied: Record<string, unknown> = { ultracode: false, ultracodeRequested: false, ultracodeAvailable: true };
          let reads = 0;
          const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, applied: () => { reads++; return applied; } }) as never });
          const h = a.start({ cwd: "/tmp", mcpServers: [] });
          const seen: SessionEvent[] = [];
          const c = collectUntil(h.events, () => false, (e) => seen.push(e));
          await h.send({ text: "hi", attachments: [] });
          await vi.waitFor(() => expect(ultraSaid(seen)).toEqual([{ ultracodeAvailable: true, ultracodeApplied: false }]));
          // The whole record again, as fast mode's answer is: the same model, tools and session.
          const first = seen.find((e) => e.type === "init")!, restated = seen.filter((e) => e.type === "init").at(-1)!;
          expect(restated.payload).toEqual({ ...first.payload, ultracodeAvailable: true, ultracodeApplied: false });

          applied = { ultracode: true, ultracodeRequested: true, ultracodeAvailable: true };
          await h.setOptions({ effort: "ultra" });
          await vi.waitFor(() => expect(ultraSaid(seen).at(-1)).toEqual({ ultracodeAvailable: true, ultracodeApplied: true }));

          // Moved to a model that cannot run it: the CLI keeps the request and applies nothing. What it
          // applied is what is said. THE MUTANT: read `ultracodeRequested`, and this session reads as
          // running Ultra on a model that is running Max.
          applied = { ultracode: false, ultracodeRequested: true, ultracodeAvailable: false };
          await h.setOptions({ model: "claude-haiku-4-5" });
          await vi.waitFor(() => expect(ultraSaid(seen).at(-1)).toEqual({ ultracodeAvailable: false, ultracodeApplied: false }));

          // And back: it resumes with no second request from Realm.
          applied = { ultracode: true, ultracodeRequested: true, ultracodeAvailable: true };
          await h.setOptions({ model: "claude-opus-5-5" });
          await vi.waitFor(() => expect(ultraSaid(seen).at(-1)).toEqual({ ultracodeAvailable: true, ultracodeApplied: true }));
          expect(ultraSaid(seen)).toHaveLength(4);

          // An answer that repeats the last one is read and not said again; nothing else asks.
          const before = reads;
          await h.setOptions({ model: "claude-fable-5-2" });
          await h.setOptions({ fastMode: true });
          await h.setOptions({ permissionMode: "acceptEdits" });
          await settled();
          expect(reads).toBe(before + 1);
          expect(ultraSaid(seen)).toHaveLength(4);
          await h.dispose(); await c;
        });

        it("says nothing about Ultra when the CLI declines, or answers without the two facts", async () => {
          for (const applied of [undefined, () => ({ effort: "max" }), () => ({ ultracodeAvailable: true })]) {
            const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, ...(applied ? { applied } : {}) }) as never });
            const h = a.start({ cwd: "/tmp", mcpServers: [] });
            const seen: SessionEvent[] = [];
            const c = collectUntil(h.events, () => false, (e) => seen.push(e));
            await h.send({ text: "hi", attachments: [] });
            await h.setOptions({ effort: "ultra" });
            await settled();
            await h.dispose(); await c;
            expect(ultraSaid(seen)).toEqual([]);
            expect(seen.filter((e) => e.type === "init")).toHaveLength(1);
          }
        });
      });

      it("files each listed model's own levels, an explicit none included", () => {
        expect(effortByModel([
          { value: "default", resolvedModel: "claude-fable-5-1", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
          { value: "haiku", resolvedModel: "claude-haiku-4-5", supportsEffort: false },
          { value: "sonnet", resolvedModel: "claude-sonnet-5", supportedEffortLevels: ["low", "medium", "high", "minimal"] },
          { value: "opus" },
        ])).toEqual({
          "": ["low", "medium", "high", "xhigh", "max"], "claude-fable-5-1": ["low", "medium", "high", "xhigh", "max"],
          // `supportsEffort: false` is an answer — no levels — where silence (`opus`) is filed as nothing.
          "claude-haiku-4-5": [], "claude-sonnet-5": ["low", "medium", "high"],
        });
      });

      it("restates init with those levels, for the next session on any of them", async () => {
        const a = new ClaudeAdapter({ query: fakeQuery({ models: [
          { value: MODEL, supportsFastMode: true, supportsEffort: true, supportedEffortLevels: ["low", "high"] },
        ] }) as never });
        const h = a.start({ cwd: "/tmp", mcpServers: [] });
        const seen: SessionEvent[] = [];
        const c = collectUntil(h.events, () => false, (e) => seen.push(e));
        await h.send({ text: "hi", attachments: [] });
        await new Promise<void>((res) => { const t = setInterval(() => { if (seen.some((e) => e.type === "init" && e.payload.effortModels)) { clearInterval(t); res(); } }, 5); });
        await h.dispose(); await c;
        const last = seen.filter((e) => e.type === "init").at(-1)!;
        expect(last.type === "init" && last.payload.effortModels).toEqual({ [MODEL]: ["low", "high"] });
      });
    });

    const requested = (evs: SessionEvent[]) => evs.flatMap((e) => (e.type === "usage" ? [e.payload.fastModeRequested] : []));

    it("says on each turn's report whether that turn asked for it", async () => {
      // What the picker needs to tell "fast mode was refused" from "fast mode was not asked for".
      for (const fastMode of [true, false]) {
        const a = new ClaudeAdapter({ query: fakeQuery({}) as never });
        const h = a.start({ cwd: "/tmp", mcpServers: [], fastMode });
        const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
        await h.send({ text: "hi", attachments: [] });
        const got = await c; await h.dispose();
        expect(requested(got), String(fastMode)).toEqual([fastMode]);
      }
    });

    it("keeps a switch flipped mid-turn off the turn in flight, and puts it on the next", async () => {
      /* THE BUG this closes: the picker read the last turn's refusal as a verdict on the switch just
         flipped, and said fast mode could not run — about a turn that never asked for it. Turn one
         parks on a permission, the switch moves while it waits, and only turn two carries it. */
      const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read", turns: 2, hang: true }) as never });
      const h = a.start({ cwd: "/tmp", mcpServers: [] });
      let parked!: (id: string) => void; const asked = new Promise<string>((r) => { parked = r; });
      let settled!: () => void; const turnOne = new Promise<void>((r) => { settled = r; });
      const c = collectUntil(h.events, (e, all) => e.type === "status" && e.payload.status === "idle" && requested(all).length === 2, (e) => {
        if (e.type === "permission_request") parked(e.payload.requestId);
        if (e.type === "status" && e.payload.status === "idle") settled();
      });
      await h.send({ text: "one", attachments: [] });
      const id = await asked;
      await h.setOptions({ fastMode: true });
      h.respondPermission(id, "allow");
      await turnOne;
      await h.send({ text: "two", attachments: [] });
      const got = await c; await h.dispose();
      expect(requested(got)).toEqual([false, true]);
    });
  });

  it("a turn the user stopped settles as STOPPED, not as an error", async () => {
    /* The SDK reports a cancelled turn as an error result carrying its own diagnostic
       (`[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null`). That is true of
       the API call and useless to the person who pressed the button — they know why it stopped. The
       named mutant: dropping the `interrupted` latch, which puts a red error block in the transcript
       every single time anyone stops a turn. */
    const a = new ClaudeAdapter({ query: fakeQuery({ errorResult: true, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = [];
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle", (e) => seen.push(e));
    await h.send({ text: "hi", attachments: [] });
    await h.interrupt();
    await c;
    expect(types(seen)).not.toContain("error");
    const settle = seen.find((e) => e.type === "status" && e.payload.status === "idle");
    expect(settle?.type === "status" && settle.payload.interrupted).toBe(true);
    // The usage still lands: the tokens were spent, and a cancelled turn is not a free one.
    expect(types(seen)).toContain("usage");
    await h.dispose();
  });

  it("a turn that genuinely failed still reports its error", async () => {
    // The latch is armed by `interrupt` alone. Without that half, "quiet on cancel" would become
    // "quiet on failure", which is the worse bug of the two.
    const a = new ClaudeAdapter({ query: fakeQuery({ errorResult: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = [];
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle", (e) => seen.push(e));
    await h.send({ text: "hi", attachments: [] });
    await c; await h.dispose();
    expect(types(seen)).toContain("error");
    const settle = seen.find((e) => e.type === "status" && e.payload.status === "idle");
    expect(settle?.type === "status" && settle.payload.interrupted).toBeUndefined();
  });

  it("a Stop that lands after the turn ended does not mark the next turn as stopped", async () => {
    // Stop pressed as the turn finishes reaches an idle CLI: no result follows it, so a latch armed
    // then would ride into the next turn and settle that one as "you stopped this".
    const a = new ClaudeAdapter({ query: fakeQuery({ turns: 2, hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = [];
    const settles = () => seen.filter((e) => e.type === "status" && e.payload.status === "idle");
    const c = collectUntil(h.events, () => settles().length === 2, (e) => seen.push(e));
    await h.send({ text: "one", attachments: [] });
    await new Promise<void>((res) => { const t = setInterval(() => { if (settles().length === 1) { clearInterval(t); res(); } }, 5); });
    await h.interrupt();
    await h.send({ text: "two", attachments: [] });
    await c;
    const second = settles()[1];
    expect(second?.type === "status" && second.payload.interrupted).toBeUndefined();
    await h.dispose();
  });

  describe("a compaction asked for between turns", () => {
    const result = (o: object = {}) => ({ type: "result", subtype: "success", session_id: "sess_1", uuid: "r", is_error: false, num_turns: 0, result: "", total_cost_usd: 1, usage: { input_tokens: 0, output_tokens: 0 }, modelUsage: {}, permission_denials: [], ...o });
    const says = (id: string, text: string) => ({ type: "assistant", session_id: "sess_1", uuid: id, parent_tool_use_id: null, message: { id, role: "assistant", content: [{ type: "text", text }] } });
    const init = fixture.find((m) => (m as { type: string }).type === "system");
    /** The CLI as it answers `/compact`, recorded from 2.1.354: a handshake, the boundary and a result
     *  when it finishes; "Compaction canceled." and a result when an interrupt reaches it first.
     *  "lost" is a cancel whose result never comes. `echo`: the answer carries the message's uuid back
     *  as `user_message_uuid`, as the CLI's does. */
    const start = (o: { holdResult?: boolean; ack?: Promise<void>; echo?: boolean } = {}) => {
      const wire: string[] = [];
      let settle: (how: "done" | "cancelled" | "lost" | "died") => void = () => {};
      const query = ({ prompt }: { prompt: AsyncIterable<{ uuid?: string; message: { content: { text: string }[] } }> }) => Object.assign((async function* () {
        yield init;
        for await (const m of prompt) {
          const text = m.message.content[0]!.text;
          wire.push(text);
          const echoed = o.echo && m.uuid ? { user_message_uuid: m.uuid } : {};
          if (text !== "/compact") { yield { ...says(`m${wire.length}`, `answer to ${text}`), ...echoed }; yield result({ num_turns: 1, ...echoed }); continue; }
          const how = await new Promise<string>((res) => { settle = res; });
          if (how === "died") throw new Error("the CLI went away");
          yield init;
          if (how === "done") yield { type: "system", subtype: "compact_boundary", session_id: "sess_1", uuid: "b", compact_metadata: { trigger: "manual", pre_tokens: 170_000, post_tokens: 9_000 } };
          else yield says("c1", "Compaction canceled.");
          if (how !== "lost") yield result();
        }
      })(), { interrupt: async () => { wire.push("interrupt"); if (!o.holdResult) settle("cancelled"); await o.ack; } });
      const h = new ClaudeAdapter({ query: query as never }).start({ cwd: "/tmp", mcpServers: [] });
      const seen: SessionEvent[] = [];
      void (async () => { for await (const e of h.events) seen.push(e); })();
      const idles = () => seen.filter((e) => e.type === "status" && e.payload.status === "idle").length;
      return { h, seen, wire, idles, finish: () => settle("done"), cancelled: () => settle("cancelled"), lose: () => settle("lost"), die: () => settle("died") };
    };
    /** What the chat shows of a turn: its text and its status changes, a stop marked. */
    const shown = (seen: SessionEvent[]) => seen.flatMap((e) => e.type === "assistant_text" ? [e.payload.text]
      : e.type === "status" ? [e.payload.status === "idle" && e.payload.interrupted ? "stopped" : e.payload.status] : []);
    /** Sends a message to a compaction being cancelled and runs the clock past the wait for it. */
    const sendPastTheWait = async (h: ReturnType<typeof start>["h"], text: string) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const sent = h.send({ text, attachments: [] });
        for (let i = 0; i < 20; i++) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(5_000);
        await sent;
      } finally { vi.useRealTimers(); }
    };

    for (const echo of [true, false]) {
      describe(echo ? "on a CLI that echoes the message's uuid" : "on a CLI that echoes nothing", () => {
        it("answers a message whose cancelled compaction never ends, and settles once", async () => {
          const { h, seen, wire, idles, lose } = start({ holdResult: true, echo });
          await h.send({ text: "hi", attachments: [] });
          await vi.waitFor(() => expect(idles()).toBe(1));
          const compacted = h.compact!();
          await vi.waitFor(() => expect(wire).toContain("/compact"));
          seen.length = 0;
          await sendPastTheWait(h, "one");
          lose();
          await vi.waitFor(() => expect(idles()).toBe(1));
          expect(wire).toEqual(["hi", "/compact", "interrupt", "one"]);
          expect(await compacted).toBe(false);
          // Without the echo nothing tells the compaction's last words from the answer's.
          expect(shown(seen)).toEqual(echo ? ["running", "answer to one", "idle"] : ["running", "Compaction canceled.", "answer to one", "idle"]);
          await h.dispose();
        });

        it("answers a message sent before a late cancelled result, and settles on its own", async () => {
          const { h, seen, wire, idles, cancelled } = start({ holdResult: true, echo });
          await h.send({ text: "hi", attachments: [] });
          await vi.waitFor(() => expect(idles()).toBe(1));
          const compacted = h.compact!();
          await vi.waitFor(() => expect(wire).toContain("/compact"));
          seen.length = 0;
          await sendPastTheWait(h, "one");
          cancelled();
          expect(await compacted).toBe(false);
          await vi.waitFor(() => expect(idles()).toBe(1));
          await new Promise((res) => setTimeout(res, 20));
          expect(wire).toEqual(["hi", "/compact", "interrupt", "one"]);
          expect(shown(seen)).toEqual(["running", "answer to one", "idle"]);
          await h.dispose();
        });
      });
    }

    it("drops what is still waiting when the turn is stopped, and settles it as stopped", async () => {
      const { h, seen, wire, idles, cancelled } = start({ holdResult: true });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      void h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      seen.length = 0;
      const sent = h.send({ text: "one", attachments: [] });
      const report = h.sendDelegationReports!("the report");
      await vi.waitFor(() => expect(wire).toContain("interrupt"));
      await h.interrupt();
      await vi.waitFor(() => expect(shown(seen)).toEqual(["running", "running", "stopped"]));
      cancelled();
      await Promise.all([sent, report]);
      await new Promise((res) => setTimeout(res, 20));
      expect(wire).toEqual(["hi", "/compact", "interrupt"]);
      // The next message is not one the stop was about.
      await h.send({ text: "two", attachments: [] });
      await vi.waitFor(() => expect(wire).toEqual(["hi", "/compact", "interrupt", "two"]));
      await vi.waitFor(() => expect(shown(seen).at(-1)).toBe("idle"));
      expect(shown(seen)).toEqual(["running", "running", "stopped", "running", "answer to two", "idle"]);
      await h.dispose();
    });

    describe("a Stop on a message sent past a cancel that outlived the wait", () => {
      /** A CLI whose `/compact` keeps going through the cancel's interrupt: its result is lost, or it
       *  ends with one on the next interrupt, or it is held until the promise says which. "/cost" is a
       *  local command, whose result has no turns and echoes nothing. "slow" is answered, then ends on
       *  an interrupt, `answerAfter` ms later or once `answer` is in. `echo`: answers carry the
       *  message's uuid back, as at the top. */
      const lateCli = (o: { summary: "lost" | "stops" | Promise<"lost" | "ends">; answer?: Promise<void>; answerAfter?: number; echo?: boolean; fast?: boolean }) => {
        const wire: string[] = [];
        let stopped: () => void = () => {};
        const interrupted = () => new Promise<void>((res) => { stopped = res; });
        const query = ({ prompt }: { prompt: AsyncIterable<{ uuid?: string; message: { content: { text: string }[] } }> }) => Object.assign((async function* () {
          yield init;
          for await (const m of prompt) {
            const text = m.message.content[0]!.text;
            wire.push(text);
            const echoed = o.echo && m.uuid ? { user_message_uuid: m.uuid } : {};
            if (text === "/compact") {
              await interrupted();
              if (o.summary === "stops") await interrupted();
              const how = await o.summary;
              yield says("c1", "Compaction canceled.");
              if (how === "stops") yield result();
              if (how === "ends") yield result({ usage: { input_tokens: 0, output_tokens: 3 } });
            } else if (text === "/cost") {
              yield result();
            } else {
              yield { ...says(`m${wire.length}`, `answer to ${text}`), ...echoed };
              if (text !== "slow") { yield result({ num_turns: 1, ...echoed }); continue; }
              await interrupted();
              await new Promise((res) => setTimeout(res, o.answerAfter ?? 0));
              await o.answer;
              yield result({ subtype: "error_during_execution", is_error: true, num_turns: 1, usage: { input_tokens: 0, output_tokens: 7 }, ...echoed });
            }
          }
        })(), { interrupt: async () => { wire.push("interrupt"); const s = stopped; stopped = () => {}; s(); } });
        const h = new ClaudeAdapter({ query: query as never }).start({ cwd: "/tmp", mcpServers: [], fastMode: o.fast });
        const seen: SessionEvent[] = [];
        void (async () => { for await (const e of h.events) seen.push(e); })();
        return { h, seen, wire };
      };
      /** A summary being cancelled past the wait, with `text` sent after it. */
      const pastTheWait = async (o: Parameters<typeof lateCli>[0], text: string) => {
        const cli = lateCli(o);
        await cli.h.send({ text: "hi", attachments: [] });
        await vi.waitFor(() => expect(shown(cli.seen)).toEqual(["running", "answer to hi", "idle"]));
        const compacted = cli.h.compact!();
        await vi.waitFor(() => expect(cli.wire.filter((t) => t === "/compact")).toHaveLength(1));
        cli.seen.length = 0;
        await sendPastTheWait(cli.h, text);
        await new Promise((res) => setTimeout(res, 20));
        return { ...cli, compacted };
      };
      const stopPastTheWait = async (h: ReturnType<typeof lateCli>["h"], presses = 1) => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        try {
          const stops = Array.from({ length: presses }, () => h.interrupt());
          for (let i = 0; i < 20; i++) await Promise.resolve();
          await vi.advanceTimersByTimeAsync(10_000);
          await Promise.all(stops);
        } finally { vi.useRealTimers(); }
        await new Promise((res) => setTimeout(res, 20));
      };

      it("frees a chat whose answer was taken for the summary's end, and the next message is answered", async () => {
        const { h, seen, wire } = await pastTheWait({ summary: "lost" }, "/cost");
        expect(shown(seen)).toEqual(["running"]);
        await stopPastTheWait(h, 2);
        expect(shown(seen)).toEqual(["running", "stopped"]);
        // The quiet chat is summarised again, and cancelled the same way: a turn of its own to free.
        void h.compact!();
        await vi.waitFor(() => expect(wire.filter((t) => t === "/compact")).toHaveLength(2));
        await sendPastTheWait(h, "/cost");
        await stopPastTheWait(h);
        expect(shown(seen)).toEqual(["running", "stopped", "running", "stopped"]);
        await h.interrupt(); // on an idle chat, which the next turn must not read as its own
        await h.send({ text: "two", attachments: [] });
        await vi.waitFor(() => expect(shown(seen)).toEqual(["running", "stopped", "running", "stopped", "running", "answer to two", "idle"]));
        expect(wire).toEqual(["hi", "/compact", "interrupt", "/cost", "interrupt", "interrupt", "/compact", "interrupt", "/cost", "interrupt", "interrupt", "two"]);
        await h.dispose();
      });

      it("settles once, on the CLI's answer to the interrupt", async () => {
        const { h, seen, wire } = await pastTheWait({ summary: "lost", answerAfter: 4_000 }, "slow");
        await stopPastTheWait(h);
        expect(shown(seen)).toEqual(["running", "answer to slow", "stopped"]);
        expect(wire).toEqual(["hi", "/compact", "interrupt", "slow", "interrupt"]);
        // A later summary cancelled the same way is a turn of its own, which a Stop still frees.
        void h.compact!();
        await vi.waitFor(() => expect(wire.filter((t) => t === "/compact")).toHaveLength(2));
        await sendPastTheWait(h, "/cost");
        await stopPastTheWait(h);
        expect(shown(seen).slice(-2)).toEqual(["running", "stopped"]);
        await h.dispose();
      });

      it("reaches the answer when the Stop lands on the summary", async () => {
        const { h, seen, wire } = await pastTheWait({ summary: "stops" }, "slow");
        expect(shown(seen)).toEqual(["running"]);
        await stopPastTheWait(h);
        expect(shown(seen)).toEqual(["running", "answer to slow", "stopped"]);
        // The CLI reads "slow" only once the summary is over: the Stop's interrupt ended that, and a second one the answer.
        expect(wire).toEqual(["hi", "/compact", "interrupt", "interrupt", "slow", "interrupt"]);
        await h.dispose();
      });

      for (const echo of [true, false]) {
        describe(echo ? "when the stopped turn's result comes after the Stop gave up on it" : "on a CLI that echoes nothing, when the stopped turn's result comes after the Stop gave up on it", () => {
          /** Stopped past the wait, the stopped answer shown only when its uuid says whose it is. */
          const stopped = echo ? ["running", "answer to slow", "stopped"] : ["running", "stopped"];
          const spent = (seen: SessionEvent[]) => seen.some((e) => e.type === "usage" && e.payload.outputTokens === 7);

          it(echo ? "reports its usage and nothing else while the chat is quiet" : "settles the quiet chat once more, as before", async () => {
            let answer!: () => void;
            const { h, seen, compacted } = await pastTheWait({ summary: "lost", answer: new Promise<void>((res) => { answer = res; }), echo }, "slow");
            await stopPastTheWait(h);
            expect(shown(seen)).toEqual(stopped);
            expect(await compacted).toBe(false);
            answer();
            await vi.waitFor(() => expect(spent(seen)).toBe(true));
            await new Promise((res) => setTimeout(res, 20));
            expect(shown(seen)).toEqual(echo ? stopped : [...stopped, "idle"]);
            expect(types(seen).includes("error")).toBe(!echo);
            await h.send({ text: "two", attachments: [] });
            await vi.waitFor(() => expect(shown(seen).at(-1)).toBe("idle"));
            expect(shown(seen)).toEqual([...stopped, ...(echo ? [] : ["idle"]), "running", "answer to two", "idle"]);
            await h.dispose();
          });

          it(echo ? "leaves the next message running until its own result" : "settles the next message early, as before", async () => {
            let answer!: () => void;
            const { h, seen } = await pastTheWait({ summary: "lost", answer: new Promise<void>((res) => { answer = res; }), echo }, "slow");
            await stopPastTheWait(h);
            await h.send({ text: "two", attachments: [] });
            expect(shown(seen)).toEqual([...stopped, "running"]);
            answer();
            await vi.waitFor(() => expect(shown(seen).at(-1)).toBe("idle"));
            await new Promise((res) => setTimeout(res, 20));
            expect(spent(seen)).toBe(true);
            expect(shown(seen)).toEqual([...stopped, "running", ...(echo ? [] : ["idle"]), "answer to two", "idle"]);
            await h.dispose();
          });
        });
      }

      describe("when the summary's result comes after the Stop gave up on its turn", () => {
        /** Stopped past the wait while the summary still runs, so neither its result nor the turn's is in. */
        const stoppedUnderSummary = async (o: { fast?: boolean; echo?: boolean } = {}, text = "one") => {
          let release!: (how: "lost" | "ends") => void;
          const cli = await pastTheWait({ summary: new Promise((res) => { release = res; }), echo: true, ...o }, text);
          await stopPastTheWait(cli.h);
          expect(shown(cli.seen)).toEqual(["running", "stopped"]);
          expect(cli.wire).toEqual(["hi", "/compact", "interrupt", "interrupt"]);
          return { ...cli, release };
        };

        it("leaves the next message running until its own result", async () => {
          const { h, seen, wire, release } = await stoppedUnderSummary({ fast: true });
          await h.send({ text: "two", attachments: [] });
          release("ends");
          await vi.waitFor(() => expect(shown(seen).at(-1)).toBe("idle"));
          await new Promise((res) => setTimeout(res, 20));
          expect(shown(seen)).toEqual(["running", "stopped", "running", "Compaction canceled.", "answer to one", "answer to two", "idle"]);
          expect(wire.slice(-2)).toEqual(["one", "two"]);
          // The summary's usage is still reported, stamped as any result's is.
          const usage = seen.flatMap((e) => (e.type === "usage" ? [e.payload] : []));
          expect(usage.some((u) => u.outputTokens === 3)).toBe(true);
          expect(usage.every((u) => u.fastModeRequested === true)).toBe(true);
          await h.dispose();
        });

        for (const how of ["ends", "lost"] as const) {
          it(how === "ends" ? "settles a local command sent next" : "settles a local command sent next when the summary's result never comes", async () => {
            const { h, seen, release } = await stoppedUnderSummary();
            await h.send({ text: "/cost", attachments: [] });
            release(how);
            await vi.waitFor(() => expect(shown(seen).at(-1)).toBe("idle"));
            await new Promise((res) => setTimeout(res, 20));
            expect(shown(seen)).toEqual(["running", "stopped", "running", "Compaction canceled.", "answer to one", "idle"]);
            await h.dispose();
          });
        }

        it("on a CLI that echoes nothing, settles a local command sent next when the stopped one was a local command too", async () => {
          const { h, seen, release } = await stoppedUnderSummary({ echo: false }, "/cost");
          await h.send({ text: "/cost", attachments: [] });
          release("ends");
          await vi.waitFor(() => expect(shown(seen).filter((s) => s === "idle")).toHaveLength(2));
          // The stopped command's result passes, as one that echoes nothing did before: early, but settled.
          expect(shown(seen)).toEqual(["running", "stopped", "running", "Compaction canceled.", "idle", "idle"]);
          await h.dispose();
        });
      });

      it("settles a local command sent next, when the stopped turn's result was taken for the summary's end", async () => {
        const { h, seen } = await pastTheWait({ summary: "lost" }, "/cost");
        await stopPastTheWait(h);
        expect(shown(seen)).toEqual(["running", "stopped"]);
        await h.send({ text: "/cost", attachments: [] });
        await vi.waitFor(() => expect(shown(seen)).toEqual(["running", "stopped", "running", "idle"]));
        await h.dispose();
      });
    });

    it("keeps messages in the order they came, one arriving as the wait ends included", async () => {
      const { h, wire, idles, cancelled } = start({ holdResult: true });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      void h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      const first = h.send({ text: "one", attachments: [] });
      await vi.waitFor(() => expect(wire).toContain("interrupt"));
      const report = h.sendDelegationReports!("the report");
      cancelled();
      const last = h.send({ text: "two", attachments: [] });
      await Promise.all([first, report, last]);
      await vi.waitFor(() => expect(wire).toHaveLength(6));
      expect(wire).toEqual(["hi", "/compact", "interrupt", "one", "the report", "two"]);
      await h.dispose();
    });

    it("says what came of it and nothing else, with no turn begun or ended", async () => {
      const { h, seen, wire, idles, finish } = start();
      expect(await h.compact!()).toBe(false); // nothing said yet, so nothing to summarise
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(types(seen)).toContain("usage"));
      await vi.waitFor(() => expect(idles()).toBeGreaterThan(0));
      seen.length = 0;
      const compacted = h.compact!();
      await vi.waitFor(() => expect(wire).toEqual(["hi", "/compact"]));
      finish();
      expect(await compacted).toBe(true);
      expect(types(seen)).toEqual(["compacted", "usage"]);
      await h.dispose();
    });

    it("gives way to a message, which is answered and settles on its own result", async () => {
      const { h, seen, wire, idles } = start();
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBeGreaterThan(0));
      const compacted = h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      seen.length = 0;
      await h.send({ text: "still there?", attachments: [] });
      expect(await compacted).toBe(false);
      await vi.waitFor(() => expect(idles()).toBe(1));
      expect(wire).toEqual(["hi", "/compact", "interrupt", "still there?"]);
      expect(seen.flatMap((e) => (e.type === "assistant_text" ? [e.payload.text] : e.type === "status" ? [e.payload.status] : [])))
        .toEqual(["running", "answer to still there?", "idle"]);
      const settle = seen.find((e) => e.type === "status" && e.payload.status === "idle");
      expect(settle?.type === "status" && settle.payload.interrupted).toBeUndefined();
      await h.dispose();
    });

    it("holds every message until the cancelled result is in, on one interrupt", async () => {
      // `q.interrupt()` resolves on the CLI's acknowledgement; the cancelled result comes after it,
      // and a message written between the two is lost.
      const { h, wire, idles, cancelled } = start({ holdResult: true });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      const pushed = vi.spyOn(AsyncQueue.prototype, "push");
      const written = () => pushed.mock.calls.flatMap(([m]) => { const u = m as { type?: string; message?: { content: { text: string }[] } }; return u.type === "user" && u.message ? [u.message.content[0]!.text] : []; });
      try {
        void h.compact!();
        await vi.waitFor(() => expect(wire).toContain("/compact"));
        const first = h.send({ text: "one", attachments: [] });
        await vi.waitFor(() => expect(wire).toContain("interrupt"));
        const second = h.send({ text: "two", attachments: [] });
        await new Promise((res) => setTimeout(res, 20));
        expect(written()).toEqual(["/compact"]);
        cancelled();
        await Promise.all([first, second]);
        await vi.waitFor(() => expect(idles()).toBe(3));
        expect(wire).toEqual(["hi", "/compact", "interrupt", "one", "two"]);
      } finally { pushed.mockRestore(); }
      await h.dispose();
    });

    it("holds a message until the interrupt is answered, when the summary finishes first", async () => {
      // An interrupt still on its way would stop the message's own turn.
      let answer!: () => void;
      const { h, wire, idles, finish } = start({ holdResult: true, ack: new Promise((res) => { answer = res; }) });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      const compacted = h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      const sent = h.send({ text: "one", attachments: [] });
      await vi.waitFor(() => expect(wire).toContain("interrupt"));
      finish();
      expect(await compacted).toBe(true);
      await new Promise((res) => setTimeout(res, 20));
      expect(wire).not.toContain("one");
      answer();
      await sent;
      await vi.waitFor(() => expect(idles()).toBe(2));
      expect(wire).toEqual(["hi", "/compact", "interrupt", "one"]);
      await h.dispose();
    });

    it("sends the message anyway when the cancelled result never comes", async () => {
      const { h, wire, idles, cancelled } = start({ holdResult: true });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      void h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const sent = h.send({ text: "one", attachments: [] }).then(() => "sent");
        for (let i = 0; i < 20; i++) await Promise.resolve();
        await vi.advanceTimersByTimeAsync(5_000);
        expect(await Promise.race([sent, new Promise((res) => setImmediate(() => res("held")))])).toBe("sent");
      } finally { vi.useRealTimers(); }
      cancelled();
      await vi.waitFor(() => expect(wire).toEqual(["hi", "/compact", "interrupt", "one"]));
      await h.dispose();
    });

    it("refuses a report whose session ends while it waits", async () => {
      const { h, wire, idles } = start({ holdResult: true });
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      void h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      const report = expect(h.sendDelegationReports!("the report")).rejects.toThrow("session ended");
      await vi.waitFor(() => expect(wire).toContain("interrupt"));
      await Promise.all([report, h.dispose()]);
    });

    it("gives way to a sub-agent's report as it does to a message", async () => {
      const { h, wire, idles } = start();
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      const compacted = h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      await h.sendDelegationReports!("the report");
      expect(await compacted).toBe(false);
      await vi.waitFor(() => expect(idles()).toBe(2));
      expect(wire).toEqual(["hi", "/compact", "interrupt", "the report"]);
      await h.dispose();
    });

    it("is refused while a turn runs", async () => {
      const { h, wire, idles } = start();
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      const sent = h.send({ text: "again", attachments: [] });
      await sent;
      expect(await Promise.race([h.compact!(), new Promise((res) => setTimeout(() => res("asked"), 50))])).toBe(false);
      await vi.waitFor(() => expect(idles()).toBe(2));
      expect(wire).toEqual(["hi", "again"]);
      await h.dispose();
    });

    it("is over when the CLI dies under it", async () => {
      const { h, wire, idles, die } = start();
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBe(1));
      const compacted = h.compact!();
      await vi.waitFor(() => expect(wire).toContain("/compact"));
      die();
      expect(await Promise.race([compacted, new Promise((res) => setTimeout(() => res("never answered"), 500))])).toBe(false);
      await h.dispose();
    });

    it("is over when the session is stopped under it", async () => {
      const { h, idles } = start();
      await h.send({ text: "hi", attachments: [] });
      await vi.waitFor(() => expect(idles()).toBeGreaterThan(0));
      const compacted = h.compact!();
      const stopped = h.dispose();
      expect(await Promise.race([compacted, stopped.then(() => "never answered")])).toBe(false);
    });
  });

  it("send after dispose emits a single error and nothing else", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
    const d = h.dispose();
    await h.send({ text: "late", attachments: [] });
    await d; await c;
    expect(types(seen).filter((t) => t !== "status")).toEqual(["error"]);
    expect(statuses(seen)).not.toContain("running");
  });
  it("dispose on a live handle whose SDK rejects with AbortError yields ended with no error", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ abortable: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] });
    await new Promise((r) => setTimeout(r, 10)); // let the turn finish; the fake is now parked on the abort signal
    await h.dispose(); const got = await c;
    expect(types(got)).not.toContain("error");
    expect(statuses(got)).not.toContain("error");
    expect(statuses(got).at(-1)).toBe("ended");
  });
  it("dispose denies pending permissions and resolves only after ended", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read", hang: true }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = []; let endedBeforeDisposeResolved = false; let disposeDone = false;
    const c = collectUntil(h.events, () => false, (e) => { seen.push(e); if (e.type === "status" && e.payload.status === "ended" && !disposeDone) endedBeforeDisposeResolved = true; });
    await h.send({ text: "hi", attachments: [] });
    await new Promise<void>((res) => { const t = setInterval(() => { if (types(seen).includes("permission_request")) { clearInterval(t); res(); } }, 5); });
    await h.dispose(); disposeDone = true; await c;
    const resp = seen.find((e) => e.type === "permission_response");
    expect(resp?.type === "permission_response" && resp.payload.decision).toBe("deny");
    expect(endedBeforeDisposeResolved).toBe(true);
    expect(statuses(seen).at(-1)).toBe("ended");
  });
  it("interrupt calls query.interrupt, denies pending permissions, and does not push idle itself", async () => {
    const calls: string[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ permissionOnTool: "Read", hang: true }, calls) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const seen: SessionEvent[] = []; const c = collectUntil(h.events, () => false, (e) => seen.push(e));
    await h.send({ text: "hi", attachments: [] });
    await new Promise<void>((res) => { const t = setInterval(() => { if (types(seen).includes("permission_request")) { clearInterval(t); res(); } }, 5); });
    const before = seen.length;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await h.interrupt(); // at once: only a turn past a late compaction waits on its result
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
    expect(calls).toEqual(["interrupt"]);
    const after = seen.slice(before);
    expect(after.some((e) => e.type === "permission_response" && e.payload.decision === "deny")).toBe(true);
    // the fake yields a result after the deny -> idle comes from result, not from interrupt()
    await new Promise<void>((res) => { const t = setInterval(() => { if (types(seen).includes("usage")) { clearInterval(t); res(); } }, 5); });
    expect(statuses(seen).filter((s) => s === "idle")).toHaveLength(1);
    await h.dispose(); await c;
  });
});

/**
 * The two halves of Claude's skills channel, proven live in `apps/server/scripts/live-skills-check.ts`:
 * `plugins` is what adds Realm's library, and `settingSources: []` is what stops the user's own 29 skills
 * (and their `~/.claude/CLAUDE.md`) loading alongside it. Either one alone is a different product.
 */
describe("ClaudeAdapter skills", () => {
  // A skills start reads the settings file at $HOME (the auth carry-forward, settings-auth.ts), so
  // every test here points HOME at a scratch directory: the suite must never read the user's real
  // settings, let alone run their apiKeyHelper. The credential vars go too, so a key the carry
  // minted is observable on a machine that exports one of its own.
  beforeEach(() => {
    vi.stubEnv("HOME", tempDir("realm-claude-skills-home-"));
    vi.stubEnv("CLAUDE_CONFIG_DIR", "");
    vi.stubEnv("ANTHROPIC_API_KEY", undefined);
    vi.stubEnv("CLAUDE_CODE_OAUTH_TOKEN", undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); });

  /** What `$HOME/.claude/settings.json` holds for this test — the scratch home the stub above made. */
  function settingsFile(settings: Record<string, unknown>) {
    mkdirSync(join(process.env.HOME!, ".claude"), { recursive: true });
    writeFileSync(join(process.env.HOME!, ".claude", "settings.json"), JSON.stringify(settings));
  }

  /** Captures the options object the SDK was called with, without running a turn. `options` waits:
   *  a skills start reaches `query` only after the (async) settings-auth carry. */
  function capture(opts: Partial<StartOptions>) {
    let seen: Record<string, unknown> | null = null;
    const adapter = new ClaudeAdapter({
      query: ((args: { options: Record<string, unknown> }) => {
        seen = args.options;
        const gen = (async function* () { /* no messages: nothing here needs a turn */ })();
        return Object.assign(gen, { interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {} });
      }) as never,
    });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [], ...opts });
    const options = async () => { while (!seen) await new Promise((r) => setTimeout(r, 1)); return seen as Record<string, unknown>; };
    return { handle, options };
  }

  it("passes the staged plugin and isolates the session from the user's own settings", async () => {
    const { handle, options } = capture({ skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await handle.send({ text: "hi", attachments: [] });
    const o = await options();
    expect(o.plugins).toEqual([{ type: "local", path: "/tmp/realm-plugin", skipMcpDiscovery: true }]);
    // Dropping this is the silent mutation: the session still works, and quietly loads every skill the
    // user has installed on top of the library Realm's UI is listing.
    expect(o.settingSources).toEqual([]);
    await handle.dispose();
  });

  it("appends systemContext to the claude_code preset prompt — W3's memory channel, and the only route the user's CLAUDE.md has back into a settingSources: [] session", async () => {
    const { handle, options } = capture({
      systemContext: "REALM CONTEXT 4417",
      skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" },
    });
    await handle.send({ text: "hi", attachments: [] });
    // The preset base prompt must survive: replacing it instead of appending would cost far more than memory.
    expect((await options()).systemPrompt).toEqual({ type: "preset", preset: "claude_code", append: "REALM CONTEXT 4417" });
    await handle.dispose();
  });

  it("leaves systemPrompt untouched when there is no context", async () => {
    const { handle, options } = capture({});
    await handle.send({ text: "hi", attachments: [] });
    expect((await options()).systemPrompt).toBeUndefined();
    await handle.dispose();
  });

  it("touches neither option when Realm is not managing this session's skills", async () => {
    const { handle, options } = capture({});
    await handle.send({ text: "hi", attachments: [] });
    const o = await options();
    expect(o.plugins).toBeUndefined();
    // Undefined, NOT []: the SDK reads an omitted settingSources as "all sources, like the CLI", which is
    // what every Realm session did before skills existed and what a space with none must keep doing.
    expect("settingSources" in o).toBe(false);
    await handle.dispose();
  });

  it("carries the settings file's auth into the child env — the login settingSources: [] would otherwise cost", async () => {
    /* THE BUG this pins: on a machine whose entire login is ~/.claude/settings.json (an env block
       pointing ANTHROPIC_BASE_URL at a gateway, plus an apiKeyHelper), `settingSources: []` cost the
       session that file too — every skills session booted `apiKeySource: none` and answered "Not
       logged in". Proven against the real SDK in scripts/live-claude-auth-check.ts; this holds the
       merge order. */
    settingsFile({
      env: { ANTHROPIC_BASE_URL: "https://settings.example", REALM_PROBE_FROM_SETTINGS: "yes" },
      apiKeyHelper: "printf sk-carried-1",
    });
    const { handle, options } = capture({
      skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" },
      env: { ANTHROPIC_BASE_URL: "https://realm.example" },
    });
    await handle.send({ text: "hi", attachments: [] });
    const env = (await options()).env as Record<string, string>;
    expect(env.ANTHROPIC_API_KEY).toBe("sk-carried-1");
    expect(env.REALM_PROBE_FROM_SETTINGS).toBe("yes");
    // Realm's own opts.env stays on top: nothing carried may override what the server set deliberately.
    expect(env.ANTHROPIC_BASE_URL).toBe("https://realm.example");
    await handle.dispose();
  });

  it("never spawns for a session disposed mid-carry", async () => {
    // dispose() stops waiting after its own timeout, but the carry can outlive it: without the
    // disposed check after the await, a session already reported "ended" still spawned a real CLI.
    settingsFile({ apiKeyHelper: "sleep 0.3; printf sk-late" });
    let seen = false;
    const adapter = new ClaudeAdapter({ query: (() => { seen = true; return (async function* () {})(); }) as never });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [], skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await handle.send({ text: "hi", attachments: [] });
    await handle.dispose(); // returns once pump exits at the disposed check, well inside its own net
    await new Promise((r) => setTimeout(r, 400)); // past the helper's finish, where the spawn would happen
    expect(seen).toBe(false);
  });

  it("holds a mid-carry setOptions until the spawn it talks to exists", async () => {
    // The carry is the first await in `pump`, so for its duration there is no `q`: before the qUp
    // gate, this setModel landed on `q?.` as a no-op and the change silently vanished. The slow
    // helper IS the race window.
    settingsFile({ apiKeyHelper: "sleep 0.2; printf sk-slow" });
    let seen: Record<string, unknown> | null = null;
    const setModel = vi.fn();
    const adapter = new ClaudeAdapter({
      query: (({ options }: { options: Record<string, unknown> }) => {
        seen = options;
        const g = (async function* () {})() as AsyncGenerator<unknown> & { setModel: typeof setModel };
        g.setModel = setModel;
        return g;
      }) as never,
    });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [], skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await handle.send({ text: "hi", attachments: [] });
    await handle.setOptions({ model: "claude-opus-5-5" }); // issued while the helper is still minting
    expect(setModel).toHaveBeenCalledWith("claude-opus-5-5");
    expect((seen as unknown as { env: Record<string, string> }).env.ANTHROPIC_API_KEY).toBe("sk-slow");
    await handle.dispose();
  });

  it("takes a pinned model back to the CLI's default when the model is cleared", async () => {
    const setModel = vi.fn();
    const adapter = new ClaudeAdapter({
      query: (() => Object.assign((async function* () {})(), { setModel })) as never,
    });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [], model: "claude-sonnet-5-5" });
    await handle.send({ text: "hi", attachments: [] });
    await handle.setOptions({ model: null });
    expect(setModel).toHaveBeenCalledTimes(1);
    expect(setModel).toHaveBeenCalledWith(undefined);
    await handle.dispose();
  });

  it("holds a mid-carry interrupt until the spawn it stops exists", async () => {
    // The same window as setOptions above: a Stop pressed while the helper is still minting found no
    // `q`, so `q?.interrupt()` did nothing and the first turn ran on as if Stop was never pressed.
    settingsFile({ apiKeyHelper: "sleep 0.2; printf sk-slow" });
    const interrupt = vi.fn();
    const adapter = new ClaudeAdapter({
      query: (() => {
        const g = (async function* () {})() as AsyncGenerator<unknown> & { interrupt: typeof interrupt };
        g.interrupt = interrupt;
        return g;
      }) as never,
    });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [], skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await handle.send({ text: "hi", attachments: [] });
    await handle.interrupt(); // pressed while the helper is still minting
    expect(interrupt).toHaveBeenCalledTimes(1);
    await handle.dispose();
  });

  it("starts an answer-only turn with no built-in tools, none of the person's settings and no MCP server of theirs", async () => {
    const answerOnly = capture({ answerOnly: true });
    await answerOnly.handle.send({ text: "hi", attachments: [] });
    const o = await answerOnly.options();
    expect(o.tools).toEqual([]);
    expect(o.settingSources).toEqual([]);
    expect(o.strictMcpConfig).toBe(true);
    await answerOnly.handle.dispose();
    const plain = capture({ answerOnly: false });
    await plain.handle.send({ text: "hi", attachments: [] });
    const p = await plain.options();
    for (const key of ["tools", "settingSources", "strictMcpConfig"]) expect(key in p).toBe(false);
    await plain.handle.dispose();
  });

  it("carries the settings file's auth into an answer-only turn, which reads no settings either", async () => {
    settingsFile({ env: { REALM_PROBE_FROM_SETTINGS: "yes" }, apiKeyHelper: "printf sk-carried-2" });
    const { handle, options } = capture({ answerOnly: true });
    await handle.send({ text: "hi", attachments: [] });
    const env = (await options()).env as Record<string, string>;
    expect(env.ANTHROPIC_API_KEY).toBe("sk-carried-2");
    expect(env.REALM_PROBE_FROM_SETTINGS).toBe("yes");
    await handle.dispose();
  });

  it("leaves a non-skills session's env what it always was, settings file or not", async () => {
    // The CLI reads the file itself here, so carrying it too would apply every entry twice — and run
    // a token-minting helper on sessions that never lost their login.
    settingsFile({ env: { REALM_PROBE_FROM_SETTINGS: "yes" }, apiKeyHelper: "printf sk-never-minted" });
    const { handle, options } = capture({ env: { REALM_PROBE_OWN: "v" } });
    await handle.send({ text: "hi", attachments: [] });
    expect((await options()).env).toEqual({ MAX_MCP_OUTPUT_TOKENS: String(CLAUDE_MCP_OUTPUT_TOKENS), ...CLAUDE_LISTING_ENV, ...process.env, REALM_PROBE_OWN: "v" });
    await handle.dispose();
  });

  it("leaves a session's prompt cache TTL to the CLI, which keeps the main loop on its 1 h cache", async () => {
    // Only the one-shot helpers shorten or turn off the cache. A main loop reads ~97 % of its prompt
    // back from the 1 h cache, so none of these switches may reach its env, skills or not.
    const cacheEnv = ["DISABLE_PROMPT_CACHING", "CLAUDE_CODE_PROMPT_CACHE_TTL", "FORCE_PROMPT_CACHING_5M", "CLAUDE_CODE_MESSAGES_PROMPT_CACHE_TTL"];
    const plain = capture({});
    await plain.handle.send({ text: "hi", attachments: [] });
    const plainEnv = (await plain.options()).env as Record<string, string>;
    await plain.handle.dispose();
    settingsFile({});
    const skills = capture({ skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await skills.handle.send({ text: "hi", attachments: [] });
    const skillsEnv = (await skills.options()).env as Record<string, string>;
    await skills.handle.dispose();
    for (const env of [plainEnv, skillsEnv]) for (const key of cacheEnv) expect(env[key], key).toBeUndefined();
  });

  it("lifts the CLI's 25,000-token cap on one MCP result, skills or not, unless the user set their own", async () => {
    // THE MUTANT: leave MAX_MCP_OUTPUT_TOKENS unset, and every tool through the gateway, Realm's own
    // included, is cut at 25,000 tokens into a file the model has to go and read.
    expect(CLAUDE_MCP_OUTPUT_TOKENS).toBe(100_000);
    const plain = capture({});
    await plain.handle.send({ text: "hi", attachments: [] });
    expect(((await plain.options()).env as Record<string, string>).MAX_MCP_OUTPUT_TOKENS).toBe("100000");
    await plain.handle.dispose();
    settingsFile({});
    const skills = capture({ skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } });
    await skills.handle.send({ text: "hi", attachments: [] });
    expect(((await skills.options()).env as Record<string, string>).MAX_MCP_OUTPUT_TOKENS).toBe("100000");
    await skills.handle.dispose();
    const own = capture({ env: { MAX_MCP_OUTPUT_TOKENS: "40000" } });
    await own.handle.send({ text: "hi", attachments: [] });
    expect(((await own.options()).env as Record<string, string>).MAX_MCP_OUTPUT_TOKENS).toBe("40000");
    await own.handle.dispose();
  });

  it("gives the CLI's skill listing room for every description, with or without skills", async () => {
    // At the CLI's default (1% of the context window) a 200k-window model keeps 2 of 53 descriptions.
    for (const skills of [undefined, { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" }]) {
      const { handle, options } = capture({ skills });
      await handle.send({ text: "hi", attachments: [] });
      expect(((await options()).env as Record<string, string>).SLASH_COMMAND_TOOL_CHAR_BUDGET).toBe("100000");
      await handle.dispose();
    }
  });

  it("leaves a listing budget the user set themselves alone", async () => {
    vi.stubEnv("SLASH_COMMAND_TOOL_CHAR_BUDGET", "5000");
    for (const skills of [undefined, { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" }]) {
      const { handle, options } = capture({ skills });
      await handle.send({ text: "hi", attachments: [] });
      expect(((await options()).env as Record<string, string>).SLASH_COMMAND_TOOL_CHAR_BUDGET).toBe("5000");
      await handle.dispose();
    }
  });
});

describe("@-mention resolution on the Claude wire (W4)", () => {
  /** Fake query that hands back the FIRST user message the adapter pushes — the wire, verbatim. */
  function captureFirstMessage() {
    let resolve!: (m: unknown) => void;
    const first = new Promise<unknown>((r) => { resolve = r; });
    const adapter = new ClaudeAdapter({
      query: (({ prompt }: { prompt: AsyncIterable<unknown> }) => {
        const gen = (async function* () { for await (const m of prompt) { resolve(m); return; } })();
        return Object.assign(gen, { interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {} });
      }) as never,
    });
    return { handle: adapter.start({ cwd: "/tmp", mcpServers: [] }), first };
  }
  const textOf = (m: unknown) =>
    ((m as { message: { content: Array<{ type: string; text?: string }> } }).message.content[0]!).text;

  it("prepends /realm:<frontmatter name> at position 0 — the only place the SDK dispatches a command", async () => {
    const { handle, first } = captureFirstMessage();
    // name ≠ id on purpose: the plugin registers the skill under its FRONTMATTER name (proven live in
    // scripts/live-mention-check.ts), so a prepend built from the directory id would invoke nothing.
    await handle.send({ text: "use mac to list reminders", attachments: [], skills: [{ id: "mac", name: "mac-skill", path: "/lib/skills/mac/SKILL.md" }] });
    expect(textOf(await first)).toBe("/realm:mac-skill use mac to list reminders");
    await handle.dispose();
  });

  it("dispatches the first of several skills and names the rest after the text, so none is dropped", async () => {
    const { handle, first } = captureFirstMessage();
    // A second `/realm:` mid-text would be literal characters, so the others are named for the Skill tool.
    await handle.send({ text: "make this nicer", attachments: [], skills: [
      { id: "design-review", name: "design-review", path: "/lib/skills/design-review/SKILL.md" },
      { id: "polish", name: "polish", path: "/lib/skills/polish/SKILL.md" },
      { id: "deslop", name: "deslop-code", path: "/lib/skills/deslop/SKILL.md" },
    ] });
    expect(textOf(await first)).toBe("/realm:design-review make this nicer\n\nAlso use these skills, reading each one's instructions first: "
      + "realm:polish (/lib/skills/polish/SKILL.md), realm:deslop-code (/lib/skills/deslop/SKILL.md).");
    await handle.dispose();
  });

});

describe("claudeMcpServers", () => {
  const stdio = { name: "airtable", transport: "stdio" as const, command: "/usr/bin/node", args: ["/abs/s.mjs"], env: { K: "v" } };
  const http = { name: "vercel", transport: "http" as const, url: "https://mcp.vercel.com", headers: { Authorization: "Bearer t" } };
  const sse = { name: "legacy", transport: "sse" as const, url: "https://sse.example/mcp", headers: {} };

  it("tags each entry with its transport and carries only that transport's fields", () => {
    expect(claudeMcpServers([stdio])).toEqual({ airtable: { type: "stdio", command: "/usr/bin/node", args: ["/abs/s.mjs"], env: { K: "v" } } });
    expect(claudeMcpServers([http])).toEqual({ vercel: { type: "http", url: "https://mcp.vercel.com", headers: { Authorization: "Bearer t" }, timeout: GATEWAY_TOOL_TIMEOUT_MS } });
    expect(claudeMcpServers([sse])).toEqual({ legacy: { type: "sse", url: "https://sse.example/mcp", headers: {}, timeout: GATEWAY_TOOL_TIMEOUT_MS } });
  });

  it("lets a gateway call run past Claude's five-minute silence limit, to the hour agent_wait may take", () => {
    // THE MUTANT: drop `timeout`. Claude then aborts an agent_wait that has sent nothing for 300 s,
    // and the lead is handed Claude's error instead of its sub-agents' reports.
    const entry = claudeMcpServers([{ name: "realm", transport: "http", url: "http://127.0.0.1:1/mcp", headers: {} }]).realm as { timeout?: number };
    expect(entry.timeout).toBe(GATEWAY_TOOL_TIMEOUT_MS);
    expect(GATEWAY_TOOL_TIMEOUT_MS).toBeGreaterThan(60 * 60_000);
  });

  it("is empty — not absent — when there is nothing configured", () => {
    expect(claudeMcpServers([])).toEqual({});
  });
});

/**
 * W4's double-prompt fix: the SDK's `canUseTool` fires for every MCP tool, stacking Claude's own
 * prompt on top of Realm's broker — which deliberately lets read-only browser tools run free.
 * `allowedTools` pre-allows exactly the read-only set; mutating tools stay double-gated on purpose.
 */
describe("read-only gateway allowedTools (Plan 11 W4)", () => {
  const gatewayEntry = { name: "realm", transport: "http" as const, url: "http://127.0.0.1:1/mcp", headers: { Authorization: "Bearer t" } };

  it("expands to exactly the read-only tools under the gateway's server name — nothing more", () => {
    expect(claudeAllowedTools([gatewayEntry])).toEqual([
      "mcp__realm__realm-browser__browser_list",
      "mcp__realm__realm-browser__browser_snapshot",
      "mcp__realm__realm-browser__browser_read",
      "mcp__realm__realm-browser__browser_screenshot",
      // Listing enrolled sign-ins is read-only in the strong sense: `BrowserCredential` has no field
      // for a value, so a promptless call discloses nothing but the origin/username/label the USER
      // typed into Settings. The FILL is a different tool and is deliberately absent below.
      "mcp__realm__realm-browser__browser_credentials",
      // The rest of REALM_READ_ONLY_TOOLS, the list the gateway marks read-only for Codex: reads
      // Realm itself never prompts for, so Claude's prompt would be the only card in front of them.
      "mcp__realm__realm-workspace__workspace_state",
      "mcp__realm__realm-workspace__sessions_list",
      "mcp__realm__realm-workspace__session_read",
      "mcp__realm__realm-workspace__space_list",
      "mcp__realm__realm-workspace__project_list",
      "mcp__realm__realm-workspace__settings_get",
      "mcp__realm__realm-workspace__realm_capabilities",
      // Sizes and names of what is using the Mac's memory, and advice; it changes nothing. A prompt
      // in front of it would only teach an agent to skip the check before a build.
      "mcp__realm__realm-workspace__machine_status", "mcp__realm__realm-workspace__pr_wait", "mcp__realm__realm-workspace__pr_status",
      "mcp__realm__realm-agent__agent_peers",
      "mcp__realm__realm-agent__agent_status",
      "mcp__realm__realm-schedule__schedule_list",
      "mcp__realm__realm-docs__docs_search",
      "mcp__realm__realm-docs__docs_read",
      "mcp__realm__realm-docs__docs_state",
      "mcp__realm__realm-team__team_list", "mcp__realm__realm-team__teammate_get", "mcp__realm__realm-team__teammate_sessions",
      "mcp__realm__realm-team__space_teams", "mcp__realm__realm-team__team_board",
      "mcp__realm__realm-memory__memory_index",
      "mcp__realm__realm-memory__memory_read",
      "mcp__realm__realm-memory__memory_search",
      "mcp__realm__realm-goal__goal_status",
      "mcp__realm__realm-canvas__board_state", "mcp__realm__realm-canvas__board_read", "mcp__realm__realm-canvas__card_picture",
      "mcp__realm__realm-schedule__run_list",
      "mcp__realm__realm-workspace__environment_list",
      "mcp__realm__realm-workspace__worktree_status",
      "mcp__realm__realm-workspace__connection_list",
      "mcp__realm__realm-workspace__connection_tools",
    ]);
  });

  it("NEVER contains a mutating tool name (the named mutant: a pre-allowed act)", () => {
    const allowed = claudeAllowedTools([gatewayEntry]);
    // `pane_show` changes what is on the user's screen: it keeps Claude's prompt where the mode has one.
    for (const mutating of ["browser_open", "browser_navigate", "browser_act", "browser_batch", "browser_fill_credential",
      "pane_show", "session_open", "space_switch", "space_create", "settings_set",
      "agent_run", "agent_start", "agent_ask", "schedule_create", "docs_open", "update_goal",
      "team_message", "memory_save", "memory_write_file"]) {
      expect(allowed.some((t) => t.endsWith(`__${mutating}`))).toBe(false);
    }
  });

  it("rides the configured server NAME, so a renamed gateway entry cannot orphan the allow-list; no servers, no entries", () => {
    expect(claudeAllowedTools([{ ...gatewayEntry, name: "realm2" }])[0]).toBe("mcp__realm2__realm-browser__browser_list");
    expect(claudeAllowedTools([])).toEqual([]);
  });

  it("start() passes the expansion to the SDK as Options.allowedTools", async () => {
    let seen: Record<string, unknown> | null = null;
    const adapter = new ClaudeAdapter({
      query: ((args: { options: Record<string, unknown> }) => {
        seen = args.options;
        const gen = (async function* () { /* no turn needed */ })();
        return Object.assign(gen, { interrupt: async () => {}, setPermissionMode: async () => {}, setModel: async () => {} });
      }) as never,
    });
    const handle = adapter.start({ cwd: "/tmp", mcpServers: [gatewayEntry] });
    await handle.send({ text: "hi", attachments: [] });
    expect((seen as unknown as Record<string, unknown>).allowedTools).toEqual(claudeAllowedTools([gatewayEntry]));
    await handle.dispose();
  });
});

/**
 * The truncating resume (`Options.resumeSessionAt` + `Options.resumeDropsTurn`) — what a checkpoint
 * restore arms. Everything here is asserted on the Options object the adapter hands `query`, because
 * that is the whole of Realm's part: the truncation itself happens inside the CLI, on the print/headless
 * lane this adapter is on, and no test in this suite can reach it.
 */
describe("truncating resume", () => {
  const start = (opts: Partial<StartOptions & { resumeAt?: string | null; resumeDropsTurn?: string | null }>, captureOptions: Record<string, unknown>[]) => {
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
    return a.start({ cwd: "/tmp", mcpServers: [], ...opts });
  };
  const optionsFor = async (opts: Partial<StartOptions & { resumeAt?: string | null; resumeDropsTurn?: string | null }>) => {
    const captureOptions: Record<string, unknown>[] = [];
    const h = start(opts, captureOptions);
    await h.send({ text: "hi", attachments: [] });
    await h.dispose();
    return captureOptions[0]!;
  };

  it("sends the fork point and the dropped turn alongside the resume", async () => {
    const o = await optionsFor({ resume: "sess-1", resumeAt: "u-end", resumeDropsTurn: "u-prompt" });
    expect(o).toMatchObject({ resume: "sess-1", resumeSessionAt: "u-end", resumeDropsTurn: "u-prompt" });
  });

  it("sends NEITHER when the dropped turn is unknown — an unguarded truncation is not on offer", async () => {
    /* The named mutant: passing `resumeSessionAt` on its own. The SDK's documented behaviour without
       `resumeDropsTurn` is an UNVALIDATED truncation, which silently discards whatever else landed past
       the fork point — a queued user message, a task notification. The guard is the feature; its absence
       is not a degraded version of it. */
    const o = await optionsFor({ resume: "sess-1", resumeAt: "u-end" });
    expect(o.resume).toBe("sess-1");
    expect("resumeSessionAt" in o).toBe(false);
    expect("resumeDropsTurn" in o).toBe(false);
  });

  it("sends neither when there is no session to resume", async () => {
    // `resumeSessionAt` names a position in the chain `resume` loads. With no `resume` there is no
    // chain, and the pair would be an instruction about nothing.
    const o = await optionsFor({ resume: null, resumeAt: "u-end", resumeDropsTurn: "u-prompt" });
    expect("resumeSessionAt" in o).toBe(false);
    expect("resumeDropsTurn" in o).toBe(false);
  });

  it("leaves an ordinary resume exactly as it was", async () => {
    const o = await optionsFor({ resume: "sess-1" });
    expect(o.resume).toBe("sess-1");
    expect("resumeSessionAt" in o).toBe(false);
    expect("resumeDropsTurn" in o).toBe(false);
  });

  it("reports the settled turn's chain cursor off the handle", async () => {
    // The server reads this on the settle to write a checkpoint's cursor. The fixture's turn ends on an
    // assistant entry (`a2`) after a tool_result carrier (`r1`), and carries no prompt replay — which is
    // exactly what a cursor with no `dropsTurn` looks like, and why such a cursor is stored as none.
    const captureOptions: Record<string, unknown>[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ captureOptions }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [] });
    const c = collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.send({ text: "hi", attachments: [] });
    await c;
    expect(h.chainCursor()).toEqual({ promptUuid: null, endUuid: "a2" });
    await h.dispose();
  });
});

/**
 * Realm's execution sandbox on the Claude side. The SDK owns the argv, so the only place to stand is
 * its own `spawnClaudeCodeProcess` seam — and the tests that matter are about when Realm stands on
 * it and when it deliberately does not.
 */
describe("the sandbox wrap", () => {
  const options = async (start: Partial<StartOptions>) => {
    const captureOptions: Record<string, unknown>[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ hang: true, captureOptions }) as never });
    const h = a.start({ cwd: "/tmp", mcpServers: [], ...start });
    const c = collectUntil(h.events, () => false);
    await h.send({ text: "hi", attachments: [] });
    await h.dispose(); await c;
    return captureOptions[0]!;
  };

  it("starts the CLI through Realm's spawn for a session with no sandbox too, so shutdown can end it", async () => {
    // MUTANT: install the seam only with a wrap, as before #1477, and an unsandboxed CLI outlives the server.
    expect(typeof (await options({})).spawnClaudeCodeProcess).toBe("function");
  });

  it("hands the wrap the SDK's own argv and spawns what it answers with", async () => {
    const seen: { command: string; args: string[] }[] = [];
    const o = await options({
      wrap: (command, args) => { seen.push({ command, args }); return { command, args: ["WRAPPED"] }; },
    });
    const spawn = o.spawnClaudeCodeProcess as (so: { command: string; args: string[]; cwd?: string; env: NodeJS.ProcessEnv; signal: AbortSignal }) => { stdout: NodeJS.ReadableStream; kill(s: NodeJS.Signals): boolean };
    const child = spawn({ command: "/bin/echo", args: ["ORIGINAL"], cwd: process.cwd(), env: process.env, signal: new AbortController().signal });
    // MUTANT: pass `so.command`/`so.args` straight to spawn and this prints ORIGINAL — an agent the
    // user asked to confine, running unconfined.
    const printed = await new Promise<string>((res) => { let out = ""; child.stdout.on("data", (d) => { out += String(d); }); child.stdout.on("end", () => res(out)); });
    expect(printed.trim()).toBe("WRAPPED");
    expect(seen).toEqual([{ command: "/bin/echo", args: ["ORIGINAL"] }]);
  });

  it("lets a wrap's throw out of the spawn rather than starting the CLI unconfined", async () => {
    const o = await options({ wrap: () => { throw new Error("sandbox-exec is missing"); } });
    const spawn = o.spawnClaudeCodeProcess as (so: { command: string; args: string[]; env: NodeJS.ProcessEnv; signal: AbortSignal }) => unknown;
    expect(() => spawn({ command: "/bin/echo", args: [], env: process.env, signal: new AbortController().signal }))
      .toThrow(/sandbox-exec is missing/);
  });
});

describe("streamWindowId", () => {
  const w = (id: string) => ({ id, label: id, utilization: 10, resetsAt: null });
  it("files the stream's overage-included window under the model bucket the control request named", () => {
    // Taken literally the event opened a second row, "Weekly (with extra usage)", beside "Fable
    // weekly" — one window drawn twice with two different numbers.
    expect(streamWindowId("seven_day_overage_included", [w("five_hour"), w("model:Fable")])).toBe("model:Fable");
  });
  it("keeps every other id, and the type itself when no model bucket is known", () => {
    expect(streamWindowId("five_hour", [w("model:Fable")])).toBe("five_hour");
    expect(streamWindowId("seven_day_overage_included", [w("five_hour")])).toBe("seven_day_overage_included");
    expect(streamWindowId(null, [])).toBeNull();
  });
});

/* The CLI's own model list, as `claude` 2.1.316 answers `supportedModels()` (captured 2026-10-31):
   aliases first, each resolving to an id, then the older models by id. */
const CLI_ROWS = [
  { value: "default", resolvedModel: "claude-opus-5-5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"], supportsFastMode: true },
  { value: "opus[1m]", resolvedModel: "claude-opus-5-5[1m]", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"], supportsFastMode: true },
  { value: "sonnet", resolvedModel: "claude-sonnet-5-5", supportsEffort: true, supportedEffortLevels: ["low", "medium", "high"] },
  { value: "haiku", resolvedModel: "claude-haiku-4-5-20251001" },
  { value: "claude-sonnet-5", resolvedModel: "claude-sonnet-5", supportsEffort: true, supportedEffortLevels: ["low", "medium"] },
];

describe("the Claude models the CLI lists", () => {
  it("files each alias under the id it resolves to, without its window or date, in the CLI's order", () => {
    expect(claudeModels(CLI_ROWS)).toEqual([
      { id: "claude-opus-5-5", label: "Claude Opus 5.5", isDefault: true, efforts: ["low", "medium", "high", "xhigh", "max"], fastMode: true },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["low", "medium", "high"] },
      { id: "claude-haiku-4-5", label: "Claude Haiku 4.5" },
      { id: "claude-sonnet-5", label: "Claude Sonnet 5", efforts: ["low", "medium"] },
    ]);
  });

  it("skips a row that resolves to nothing a session could pin", () => {
    expect(claudeModels([{ value: "sonnet" }, { value: "custom-gateway-model", resolvedModel: "my-proxy" }])).toEqual([]);
  });
});

describe("ClaudeAdapter.probe", () => {
  const found = (bin: string | null, version: string, bundled = false) => async () =>
    ({ probe: { available: bin !== null, version, loggedIn: true, reason: null }, bin, bundled });

  it("reads the model list off the CLI it found, and asks no model anything", async () => {
    const captureOptions: Record<string, unknown>[] = [];
    const capture: unknown[] = [];
    const calls: string[] = [];
    const a = new ClaudeAdapter({ query: fakeQuery({ models: CLI_ROWS, captureOptions, capture }, calls) as never, probe: found("/usr/local/bin/claude", "2.1.316") });
    const r = await a.probe();
    expect(r.models?.map((m) => m.id)).toEqual(["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-4-5", "claude-sonnet-5"]);
    expect(captureOptions[0]).toMatchObject({ pathToClaudeCodeExecutable: "/usr/local/bin/claude", settingSources: [], strictMcpConfig: true, persistSession: false });
    expect(capture).toEqual([]); // no prompt was ever sent
    expect(calls).toContain("close");
  });

  it("asks the CLI again only once its version moves — an update brings its models in", async () => {
    let version = "2.1.283";
    const captureOptions: Record<string, unknown>[] = [];
    const models = [...CLI_ROWS];
    const a = new ClaudeAdapter({ query: fakeQuery({ models, captureOptions }) as never, probe: async () => found("/usr/local/bin/claude", version)() });
    await a.probe();
    await a.probe();
    expect(captureOptions).toHaveLength(1); // the same CLI is not asked twice
    version = "2.1.320";
    models.push({ value: "claude-fable-6", resolvedModel: "claude-fable-6" });
    expect((await a.probe()).models?.map((m) => m.id)).toContain("claude-fable-6");
    expect(captureOptions).toHaveLength(2);
  });

  it("answers models:null when the CLI declines, so the picker keeps its curated list", async () => {
    const a = new ClaudeAdapter({ query: fakeQuery({}) as never, probe: found("/usr/local/bin/claude", "2.1.283") });
    expect((await a.probe()).models).toBeNull();
  });

  it("runs sessions on the CLI the probe found, and on Realm's own copy when that is what it found", async () => {
    const captureOptions: Record<string, unknown>[] = [];
    const own = new ClaudeAdapter({ query: fakeQuery({ models: CLI_ROWS, captureOptions }) as never, probe: found("/usr/local/bin/claude", "2.1.316") });
    await own.probe();
    const h = own.start({ cwd: "/tmp", mcpServers: [] });
    await h.send({ text: "hi", attachments: [] });
    await collectUntil(h.events, (e) => e.type === "status" && e.payload.status === "idle");
    await h.dispose();
    expect(captureOptions.at(-1)!.pathToClaudeCodeExecutable).toBe("/usr/local/bin/claude");

    const bundled = new ClaudeAdapter({ query: fakeQuery({ models: CLI_ROWS, captureOptions }) as never, probe: found("/realm/sdk/claude", "2.1.316", true) });
    await bundled.probe();
    const b = bundled.start({ cwd: "/tmp", mcpServers: [] });
    await b.send({ text: "hi", attachments: [] });
    await collectUntil(b.events, (e) => e.type === "status" && e.payload.status === "idle");
    await b.dispose();
    expect(captureOptions.at(-1)!.pathToClaudeCodeExecutable).toBeUndefined(); // the SDK's own, as before
  });
});
