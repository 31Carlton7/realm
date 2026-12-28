import { describe, it, expect, afterEach, vi } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "@realm/test-utils";
import { HIDDEN_ANSWER, type SessionEvent, type SessionEventOf, type SessionEventType } from "@realm/contracts";
import { CODEX_SANDBOX_REFUSAL, CodexAdapter, GATEWAY_TOOL_TIMEOUT_SEC, REALM_APPLICATION_CONTEXT, codexMcpConfig, codexPolicyFor, pickCodexDecision } from "./codex-adapter";
import { GATEWAY_TOOL_TIMEOUT_MS, type AgentHandle, type StartOptions } from "../types";

/**
 * Every assertion in this file is gated on a real child process: node cold start, module load and at least one
 * round trip. vitest's 1000 ms default is routinely too tight for that on a loaded two-core CI runner, and a
 * longer bound costs nothing when the assertion passes.
 */
const waitFor = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 10_000, interval: 25 });

const FAKE = fileURLToPath(new URL("./fixtures/fake-codex-server.mjs", import.meta.url));
const newAdapter = (o: { bootTimeoutMs?: number } = {}) => new CodexAdapter({ bin: process.execPath, args: [FAKE], ...o });
const startOpts = (o: Partial<StartOptions> = {}): StartOptions => ({ cwd: process.cwd(), mcpServers: [], ...o });

/** Drains the handle's event stream into an array the assertions poll with `waitFor`. */
function drain(h: AgentHandle) {
  live.push(h);
  const evs: SessionEvent[] = [];
  const done = (async () => { for await (const e of h.events) evs.push(e); })();
  return { evs, done };
}

/** Every handle a test drained. A failing assertion skips the test's own dispose(); this stops that leaking a
 *  child process (and, with it, the shared app-server) into the rest of the run. */
const live: AgentHandle[] = [];
afterEach(async () => { for (const h of live.splice(0)) await h.dispose().catch(() => {}); });
const types = (evs: SessionEvent[]) => evs.map((e) => e.type);
const statuses = (evs: SessionEvent[]) => evs.filter((e) => e.type === "status").map((e) => e.payload.status);
const of = <T extends SessionEventType>(evs: SessionEvent[], t: T) => evs.filter((e) => e.type === t) as SessionEventOf<T>[];
const texts = (evs: SessionEvent[]) => of(evs, "assistant_text").map((e) => e.payload.text);

/** Boots a session and waits for `init`, the point after which every other call is meaningful. */
async function booted(o: Partial<StartOptions> = {}) {
  const adapter = newAdapter();
  const handle = adapter.start(startOpts(o));
  const { evs, done } = drain(handle);
  await waitFor(() => expect(types(evs)).toContain("init"));
  return { adapter, handle, evs, done };
}

describe("plan limits", () => {
  /* End to end over the fake server, which emits the notification with the live capture's shape
   * (fixtures/fake-codex-server.mjs). The mapper's own suite pins the field-by-field reading; this
   * one proves the notification survives the connection's fan-out to the session that asked. */
  it("reports both windows off a real turn, in Realm's units", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "hello", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));

    const [limits] = of(evs, "rate_limit");
    expect(limits).toBeDefined();
    expect(limits!.payload.windows).toEqual([
      { id: "primary", label: "5-hour", utilization: 12, resetsAt: 1789120863 * 1000 },
      { id: "secondary", label: "Weekly", utilization: 44, resetsAt: 1789583947 * 1000 },
    ]);
    // Inside its limits, and on an account whose planType says nothing.
    expect(limits!.payload.alert).toBe("none");
    expect(limits!.payload.subscriptionType).toBeNull();
  });
});

describe("plans", () => {
  it("carries BOTH of Codex's plan shapes, each as its own card", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PLAN it", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    const plans = of(evs, "plan");
    // The mutant: reinstating `toolNameFor`'s `default: return null` for `plan` and the notification
    // switch's `default: return []`. Both plans vanish and the turn reads as if nothing was proposed.
    const prose = plans.filter((e) => e.payload.text !== undefined);
    const steps = plans.filter((e) => e.payload.steps !== undefined);
    expect(prose).toHaveLength(1);
    expect(prose[0]!.payload.text).toBe("## Ship it\n\nRewrite the mapper first.");
    // Prose carries no steps and the step list carries no prose: neither is synthesised from the other.
    expect(prose[0]!.payload.steps).toBeUndefined();
    expect(steps.every((e) => e.payload.text === undefined)).toBe(true);
    expect(steps.at(-1)!.payload.steps).toEqual([
      { text: "Read the spec", status: "completed" }, { text: "Write the code", status: "in_progress" }]);
  });

  it("keys every revision of the step list on the turn, so the card is replaced and not repeated", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PLAN it", attachments: [] });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    const stepPlans = of(evs, "plan").filter((e) => e.payload.steps !== undefined);
    expect(stepPlans).toHaveLength(2);
    // One id for both sends. The mutant — a fresh id per notification — leaves the reader with one
    // card per step transition, all saying nearly the same thing.
    expect(new Set(stepPlans.map((e) => e.payload.planId)).size).toBe(1);
    expect(stepPlans[0]!.payload.steps![0]!.status).toBe("in_progress");
  });

  it("never emits the experimental plan deltas live, and salvages them only when the item never completes", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PLANOPEN now", attachments: [] });
    await waitFor(() => expect(of(evs, "plan").some((e) => e.payload.steps !== undefined)).toBe(true));
    // `item/plan/delta` is EXPERIMENTAL and its own doc comment forbids assuming the concatenation
    // matches the completed item, so nothing prose-shaped may appear while the item is still open.
    expect(of(evs, "plan").filter((e) => e.payload.text !== undefined)).toEqual([]);
    await handle.interrupt();
    // Now there is no completed content to differ from, and the concatenation is the only record.
    await waitFor(() => expect(of(evs, "plan").filter((e) => e.payload.text !== undefined).map((e) => e.payload.text)).toEqual(["## Ship it"]));
  });
});

describe("pickCodexDecision", () => {
  // The live capture offered ["accept", {acceptWithExecpolicyAmendment:…}, "cancel"] — no "decline" at all.
  const LIVE = ["accept", { acceptWithExecpolicyAmendment: { execpolicy_amendment: {} } }, "cancel"];

  it("maps deny to cancel when the server does not offer decline", () => {
    expect(pickCodexDecision("deny", LIVE)).toBe("cancel");
  });

  it("prefers decline over cancel when decline is offered", () => {
    expect(pickCodexDecision("deny", ["accept", "decline", "cancel"])).toBe("decline");
  });

  it("prefers acceptForSession for allow_always and falls back to accept", () => {
    expect(pickCodexDecision("allow_always", ["accept", "acceptForSession", "cancel"])).toBe("acceptForSession");
    expect(pickCodexDecision("allow_always", ["accept", "cancel"])).toBe("accept");
  });

  it("maps allow to accept", () => {
    expect(pickCodexDecision("allow", LIVE)).toBe("accept");
    expect(pickCodexDecision("allow", [])).toBe("accept");
  });

  it("never turns a deny into an accept, whatever is on offer", () => {
    expect(pickCodexDecision("deny", [])).toBe("cancel");
    expect(pickCodexDecision("deny", [{ applyNetworkPolicyAmendment: {} }])).toBe("cancel");
    expect(pickCodexDecision("deny", ["accept", "acceptForSession"])).toBe("cancel");
  });

  it("ignores non-string entries when matching", () => {
    expect(pickCodexDecision("allow_always", [{ acceptForSession: true }, "accept"])).toBe("accept");
  });
});

describe("codexPolicyFor", () => {
  it("maps plan to a read-only, untrusted thread", () => {
    expect(codexPolicyFor("plan")).toEqual({ approvalPolicy: "untrusted", sandbox: "read-only" });
  });
  it("maps bypassPermissions to never/danger-full-access", () => {
    expect(codexPolicyFor("bypassPermissions")).toEqual({ approvalPolicy: "never", sandbox: "danger-full-access" });
  });
  it("maps ask to read-only with approvals DISABLED — strictly tighter than plan", () => {
    // The mutant: giving Ask plan's `untrusted`. A write the sandbox refuses would then raise an
    // approval the user can answer "yes" to, and the escalation puts the write through — which is
    // the one thing a mode advertised as read-only must not allow.
    expect(codexPolicyFor("ask")).toEqual({ approvalPolicy: "never", sandbox: "read-only" });
    expect(codexPolicyFor("ask").sandbox).toBe(codexPolicyFor("plan").sandbox);
    expect(codexPolicyFor("ask").approvalPolicy).not.toBe(codexPolicyFor("plan").approvalPolicy);
    // …and `never` is only ever paired with read-only here, never with the bypass sandbox by accident.
    expect(codexPolicyFor("ask").sandbox).not.toBe("danger-full-access");
  });
  it("maps everything else to on-request/workspace-write", () => {
    for (const m of ["default", "acceptEdits", undefined, "", "nonsense"]) {
      expect(codexPolicyFor(m)).toEqual({ approvalPolicy: "on-request", sandbox: "workspace-write" });
    }
  });
});

describe("CodexAdapter", () => {

  it("emits init then a full streaming turn, and never a user_message", async () => {
    const { adapter, handle, evs } = await booted();
    const init = of(evs, "init")[0]!;
    expect(init.payload.providerSessionId).toMatch(/^th_/);
    expect(init.payload.model).toBe("gpt-5.2");
    expect(init.payload.cwd).toBe(process.cwd());
    expect(init.payload.tools).toEqual([]);
    expect(statuses(evs)).toEqual(["idle"]);

    await handle.send({ text: "hi", attachments: [] });
    await waitFor(() => expect(of(evs, "usage")).toHaveLength(1));
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));

    expect(of(evs, "assistant_delta").map((e) => e.payload.delta)).toEqual(["hel", "lo"]);
    expect(texts(evs)).toEqual(["hello"]);
    expect(of(evs, "usage")[0]!.payload).toMatchObject({ inputTokens: 10, outputTokens: 2, numTurns: 1 });
    // SessionService emits user_message itself; a second one from the adapter would double every message.
    expect(types(evs)).not.toContain("user_message");
    expect(statuses(evs)).toEqual(["idle", "running", "running", "idle"]);
    await handle.dispose();
    expect(adapter.processCount).toBe(0);
  });

  it("emits init first even when a notification beat the thread/start response", async () => {
    const { handle, evs } = await booted({ model: "eager" });
    // attach() flushes the thread's buffer synchronously, so init has to be pushed before attaching or the
    // transcript opens with a status change out of nowhere.
    expect(types(evs)[0]).toBe("init");
    await waitFor(() => expect(statuses(evs)).toEqual(["idle", "running"]));
    await handle.dispose();
  });

  it("accepts a send that arrives before the boot has finished", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts());
    const { evs } = drain(handle);
    await handle.send({ text: "hi", attachments: [] }); // no wait for init
    await waitFor(() => expect(texts(evs)).toEqual(["hello"]));
    expect(types(evs).indexOf("init")).toBeLessThan(types(evs).indexOf("assistant_text"));
    await handle.dispose();
  });

  it("sends text with the mandatory text_elements and maps attachments", async () => {
    const { handle, evs } = await booted();
    await handle.send({
      text: "ECHO please",
      attachments: [{ path: "/tmp/shot.png", mime: "image/png" }, { path: "/tmp/notes.txt", mime: "text/plain" }],
    });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    const input = JSON.parse(texts(evs)[0]!) as Array<Record<string, unknown>>;
    expect(input).toHaveLength(2);
    // text_elements is a non-optional array in UserInput; omitting it is a deserialize error on the real server.
    expect(input[0]).toMatchObject({ type: "text", text_elements: [] });
    expect(input[0]!.text).toContain("ECHO please");
    expect(input[0]!.text).toContain("/tmp/notes.txt"); // non-images are appended to the text as a file list
    expect(input[0]!.text).not.toContain("/tmp/shot.png");
    expect(input[1]).toEqual({ type: "localImage", path: "/tmp/shot.png" });
    await handle.dispose();
  });

  it("attachment-only: an image-only send is just the localImage item — no empty text item (Plan 14 W5)", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "", attachments: [{ path: "/tmp/shot.png", mime: "image/png" }] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!)).toEqual([{ type: "localImage", path: "/tmp/shot.png" }]);
    await handle.dispose();
  });

  it("attachment-only files: the file list stands alone, no leading blank lines (Plan 14 W5)", async () => {
    const { handle, evs } = await booted();
    // The path carries the ECHO trigger — the file list becomes the text item, which is the point.
    await handle.send({ text: "", attachments: [{ path: "/tmp/ECHO-notes.txt", mime: "text/plain" }] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!)).toEqual([{ type: "text", text: "Attached files:\n- /tmp/ECHO-notes.txt", text_elements: [] }]);
    await handle.dispose();
  });

  it("sends only a text block when there are no attachments", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ECHO", attachments: [] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!)).toEqual([{ type: "text", text: "ECHO", text_elements: [] }]);
    await handle.dispose();
  });

  describe("fast mode", () => {
    const turnParams = async (handle: AgentHandle, evs: SessionEvent[]) => {
      const before = texts(evs).length;
      await handle.send({ text: "TURN_PARAMS", attachments: [] });
      await waitFor(() => expect(texts(evs)).toHaveLength(before + 1));
      return JSON.parse(texts(evs)[before]!) as Record<string, unknown>;
    };

    it("rides on turn/start as the `priority` service tier, from the first turn of a session started with it on", async () => {
      // Verified live on 0.153.4: the catalog's Fast tier has id `priority`, and `turn/start` takes it
      // as `serviceTier`. Asked for on the FIRST turn too — a session switched on before it started
      // must not run its first prompt slow.
      const { handle, evs } = await booted({ fastMode: true });
      expect(await turnParams(handle, evs)).toMatchObject({ serviceTier: "priority" });
      await handle.dispose();
    });

    it("never names a tier for a session that has not asked for one", async () => {
      // A user's own `~/.codex/config.toml` may pick a tier; a `null` here would silently reset it.
      const { handle, evs } = await booted();
      expect(await turnParams(handle, evs)).not.toHaveProperty("serviceTier");
      await handle.dispose();
    });

    it("moves mid-session, and switching OFF clears the tier it set rather than leaving it sticky", async () => {
      // Codex writes the tier onto the thread, so a turn that merely omitted it would still run fast.
      const { handle, evs } = await booted();
      await handle.setOptions({ fastMode: true });
      expect(await turnParams(handle, evs)).toMatchObject({ serviceTier: "priority" });
      await handle.setOptions({ fastMode: false });
      expect(await turnParams(handle, evs)).toMatchObject({ serviceTier: null });
      await handle.dispose();
    });

    it("says on each usage report whether ITS turn asked, so a switch flipped mid-turn is not read as refused", async () => {
      /* The thread's echo is the truth about the tier, and it lags the switch by one `turn/start`.
         Turn one parks on an approval, the switch flips while it waits, and only the next turn asks. */
      const { handle, evs } = await booted();
      await handle.send({ text: "APPROVE USAGE", attachments: [] });
      await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
      await handle.setOptions({ fastMode: true });
      handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "allow");
      await waitFor(() => expect(of(evs, "usage")).toHaveLength(1));
      await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
      await handle.send({ text: "hi", attachments: [] });
      await waitFor(() => expect(of(evs, "usage")).toHaveLength(2));
      expect(of(evs, "usage").map((e) => e.payload.fastModeRequested)).toEqual([false, true]);
      await handle.dispose();
    });

    it("reports what the thread is on, off Codex's own echo, with the usage sample", async () => {
      const { handle, evs } = await booted({ fastMode: true });
      await handle.send({ text: "hi", attachments: [] });
      await waitFor(() => expect(of(evs, "usage")).toHaveLength(1));
      expect(of(evs, "usage")[0]!.payload).toMatchObject({ fastMode: "on" });
      await handle.dispose();
    });

    it("restates init with whether the catalog lists Fast for THIS model", async () => {
      // Not a table: the same discipline as the Claude adapter's `supportedModels()` question.
      for (const [model, expected] of [["gpt-5.6-sol", true], ["gpt-5.6-terra", false]] as const) {
        const { handle, evs } = await booted({ model });
        await waitFor(() => expect(of(evs, "init").some((e) => e.payload.supportsFastMode !== undefined)).toBe(true));
        const inits = of(evs, "init");
        const last = inits.at(-1)!;
        expect(last.payload.supportsFastMode).toBe(expected);
        // Restated WHOLE, not a partial: the persisted log must not hold an init with invented fields.
        expect(last.payload.providerSessionId).toBe(inits[0]!.payload.providerSessionId);
        expect(last.payload.cwd).toBe(inits[0]!.payload.cwd);
        await handle.dispose();
      }
    });

    it("says nothing for a model the catalog does not carry", async () => {
      // The fake's default thread runs `gpt-5.2`, which its `model/list` never mentions.
      const { handle, evs } = await booted();
      await handle.send({ text: "hi", attachments: [] });
      await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
      expect(of(evs, "init").filter((e) => e.payload.supportsFastMode !== undefined)).toEqual([]);
      await handle.dispose();
    });
  });

  describe("reasoning effort", () => {
    /* What `turn/start` was sent, off the fixture's TURN_PARAMS echo of its own params. The field is
       `effort` on `turn/start` — `TurnStartParams` in `codex app-server generate-ts` 0.154.0 — and
       `thread/start` has none, which is the whole reason this lives on the turn. */
    const sent = async (handle: AgentHandle, evs: SessionEvent[]) => {
      const before = texts(evs).length;
      await handle.send({ text: "TURN_PARAMS", attachments: [] });
      await waitFor(() => expect(texts(evs)).toHaveLength(before + 1));
      await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
      return JSON.parse(texts(evs).at(-1)!) as { effort?: string | null };
    };

    it("sends the session's level as `turn/start.effort`", async () => {
      const { handle, evs } = await booted({ model: "gpt-5.6-sol", effort: "high" });
      expect((await sent(handle, evs)).effort).toBe("high");
      await handle.dispose();
    });

    it("sends none for a session that chose none, so the model's own default stands", async () => {
      const { handle, evs } = await booted({ model: "gpt-5.6-sol" });
      expect(await sent(handle, evs)).not.toHaveProperty("effort");
      await handle.dispose();
    });

    it("sends only a level the catalog lists for this model", async () => {
      // Terra lists no `xhigh`, and Claude's `max` — kept on a session that switched agents — is no
      // Codex level at all. Either would be a turn Codex may refuse; the thread's own level stands.
      for (const effort of ["xhigh", "max"]) {
        const { handle, evs } = await booted({ model: "gpt-5.6-terra", effort });
        expect(await sent(handle, evs)).not.toHaveProperty("effort");
        await handle.dispose();
      }
    });

    it("takes a change on the next turn, and a reset back to the model's own default by name", async () => {
      const { handle, evs } = await booted({ model: "gpt-5.6-sol", effort: "high" });
      expect((await sent(handle, evs)).effort).toBe("high");
      await handle.setOptions({ effort: "low" });
      expect((await sent(handle, evs)).effort).toBe("low");
      // A null `effort` would be "no override" and leave the thread on `low`; the default goes by name.
      await handle.setOptions({ effort: null });
      expect((await sent(handle, evs)).effort).toBe("medium");
      expect(await sent(handle, evs)).not.toHaveProperty("effort"); // back on it: nothing left to say
      await handle.dispose();
    });
  });

  it("routes Realm panes to the native browser tools on every turn, including resumed threads", async () => {
    const { handle, evs } = await booted({ resume: "th_previous" });
    await handle.send({ text: "TURN_PARAMS", attachments: [] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    const params = JSON.parse(texts(evs)[0]!) as {
      additionalContext?: Record<string, { kind: string; value: string }>;
    };
    expect(params.additionalContext).toEqual({
      realm_browser_host: { kind: "application", value: REALM_APPLICATION_CONTEXT },
    });
    expect(params.additionalContext?.realm_browser_host?.value).toContain("realm-browser");
    expect(params.additionalContext?.realm_browser_host?.value).toContain("Do not use the bundled browser:control-in-app-browser skill");
    await handle.dispose();
  });

  it("each resolved @-mention rides as Codex's NATIVE skill input item beside the text, never instead of it (W4)", async () => {
    const { handle, evs } = await booted();
    await handle.send({
      text: "ECHO use mac to list reminders",
      attachments: [{ path: "/tmp/shot.png", mime: "image/png" }],
      // name ≠ id on purpose: Codex knows the skill by its FRONTMATTER name (what skills/list reports),
      // so an item built from the directory id would name a skill that does not exist.
      skills: [{ id: "mac", name: "mac-skill", path: "/lib/skills/mac/SKILL.md" }, { id: "notes", name: "notes", path: "/lib/skills/notes/SKILL.md" }],
    });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!)).toEqual([
      { type: "text", text: "ECHO use mac to list reminders", text_elements: [] },
      { type: "skill", name: "mac-skill", path: "/lib/skills/mac/SKILL.md" },
      { type: "skill", name: "notes", path: "/lib/skills/notes/SKILL.md" },
      { type: "localImage", path: "/tmp/shot.png" },
    ]);
    await handle.dispose();
  });

  it("maps Realm permission modes onto thread/start's approvalPolicy and sandbox", async () => {
    const cases = [
      ["plan", { approvalPolicy: "untrusted", sandbox: "read-only" }],
      ["bypassPermissions", { approvalPolicy: "never", sandbox: "danger-full-access" }],
      ["ask", { approvalPolicy: "never", sandbox: "read-only" }],
      ["default", { approvalPolicy: "on-request", sandbox: "workspace-write" }],
    ] as const;
    for (const [permissionMode, expected] of cases) {
      const { handle, evs } = await booted({ permissionMode, model: "reflect" });
      // `sandbox` is the SandboxMode *string* on thread/start (the structured object is turn/start's `sandboxPolicy`).
      expect(JSON.parse(of(evs, "init")[0]!.payload.model)).toMatchObject({ ...expected, sessionStartSource: "startup", cwd: process.cwd() });
      await handle.dispose();
    }
  });

  it("keeps approvals with the person on thread/start in every permission mode", async () => {
    for (const permissionMode of ["plan", "bypassPermissions", "ask", "default"]) {
      const { handle, evs } = await booted({ permissionMode, model: "reflect" });
      expect(JSON.parse(of(evs, "init")[0]!.payload.model).approvalsReviewer).toBe("user");
      await handle.dispose();
    }
  });

  it("keeps approvals with the person on thread/resume", async () => {
    const { handle, evs } = await booted({ resume: "th_previous", model: "reflect" });
    expect(JSON.parse(of(evs, "init")[0]!.payload.model).approvalsReviewer).toBe("user");
    await handle.dispose();
  });

  it("omits model when unset and config when there are no mcp servers", async () => {
    const { handle, evs } = await booted({ model: "reflect" });
    const params = JSON.parse(of(evs, "init")[0]!.payload.model) as Record<string, unknown>;
    expect(params.config).toBeUndefined();
    const plain = await booted();
    expect(of(plain.evs, "init")[0]!.payload.model).toBe("gpt-5.2"); // fixture default: no model was sent
    await handle.dispose();
    await plain.handle.dispose();
  });

  it("passes mcp servers through config.mcp_servers", async () => {
    const { handle, evs } = await booted({
      model: "reflect",
      mcpServers: [{ name: "realm", transport: "stdio" as const, command: "/usr/bin/node", args: ["/abs/realm-mcp.mjs"], env: { A: "1" } }],
    });
    const params = JSON.parse(of(evs, "init")[0]!.payload.model) as { config: { mcp_servers: Record<string, unknown> } };
    expect(params.config.mcp_servers).toEqual({ realm: { command: "/usr/bin/node", args: ["/abs/realm-mcp.mjs"], env: { A: "1" } } });
    await handle.dispose();
  });

  it("resumes an existing thread instead of starting a new one", async () => {
    const { handle, evs } = await booted({ resume: "th_previous", model: "reflect" });
    expect(of(evs, "init")[0]!.payload.providerSessionId).toBe("th_previous");
    const params = JSON.parse(of(evs, "init")[0]!.payload.model) as Record<string, unknown>;
    expect(params.threadId).toBe("th_previous");
    expect(params.sessionStartSource).toBeUndefined(); // thread/resume rejoins; it is not a new session start
    await handle.dispose();
  });

  it("rejoins a turn that was already running when the thread was resumed", async () => {
    const { handle, evs } = await booted({ resume: "th_busy" });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    // Nothing here ever called turn/start, so turn/started is the only place the turn id came from.
    await handle.interrupt();
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload.content).toBe("interrupted");
    await handle.dispose();
  });

  it("bridges a fileChange approval as apply_patch, titled by the file it changes, naming the folder it can write to", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PATCH", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.toolName).toBe("apply_patch");
    expect(req.input).toEqual({ itemId: of(evs, "tool_call")[0]!.payload.toolUseId, grantRoot: "/repo" });
    expect(req.title).toBe("Edit a.ts");
    expect(req.reason).toBe("Apply 1 edit to a.ts");
    expect(req.writeRoot).toBe("/repo");
    expect(req.suggestions).toEqual(["accept", "acceptForSession", "decline", "cancel"]);

    handle.respondPermission(req.requestId, "allow");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "edit /repo/src/a.ts\n@@\n-old\n+new", isError: false });
    await handle.dispose();
  });

  it("titles a fileChange approval by the patch as last revised", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PATCH MOVED", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    expect(of(evs, "permission_request")[0]!.payload.title).toBe("Move a.ts to b.ts");
    await handle.dispose();
  });

  it("forgets a file change's files once its item ends", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "PATCH LATE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    expect(of(evs, "permission_request")[0]!.payload.title).toBe("Apply these edits?");
    await handle.dispose();
  });

  it("bridges a command approval and produces the tool_result once allowed", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "APPROVE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    expect(statuses(evs).at(-1)).toBe("waiting_permission");

    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.toolName).toBe("exec_command");
    expect(req.input).toMatchObject({ command: "/bin/zsh -lc 'echo hi'", cwd: process.cwd() });
    expect(req.suggestions).toEqual(["accept", "cancel"]);
    expect(of(evs, "tool_call")[0]!.payload.name).toBe("exec_command");

    handle.respondPermission(req.requestId, "allow");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "permission_response")[0]!.payload).toEqual({ requestId: req.requestId, decision: "allow" });
    // exitCode 0 only happens if "accept" actually reached the child.
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "hi\n", isError: false });
    expect(statuses(evs)).toContain("waiting_permission");
    expect(statuses(evs).at(-1)).toBe("idle");
    await handle.dispose();
  });

  it("titles a command approval with the command, and keeps Codex's reason beside it", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "APPROVE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.title).toBe("/bin/zsh -lc 'echo hi'");
    expect(req.input).toEqual({ command: "/bin/zsh -lc 'echo hi'", cwd: process.cwd() });
    expect(req.reason).toBe("fake approval");
    await handle.dispose();
  });

  it("denies a command approval with a decision the server actually offers", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "APPROVE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "deny");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    // The fixture only accepts "accept"/"cancel"; a hard-coded "decline" would leave the turn wedged.
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ isError: true });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    await handle.dispose();
  });

  it("flips to waiting_permission only for the first open request, and back only after the last", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "APPROVE2", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(2));
    expect(statuses(evs).filter((s) => s === "waiting_permission")).toHaveLength(1);

    const [first, second] = of(evs, "permission_request").map((e) => e.payload.requestId);
    const beforeAnswers = statuses(evs).length;
    handle.respondPermission(first!, "allow");
    await waitFor(() => expect(of(evs, "permission_response")).toHaveLength(1));
    expect(statuses(evs)).toHaveLength(beforeAnswers); // one still open: status must not be restored yet

    handle.respondPermission(second!, "allow");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(2));
    expect(statuses(evs)[beforeAnswers]).toBe("running"); // restored exactly once, when the last one closed
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    await handle.dispose();
  });

  it("answers an unknown server request with -32601 instead of stalling the turn", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ onLog: (l) => logs.push(l) });
    await handle.send({ text: "ODDBALL", attachments: [] });
    // The fixture only finishes the turn once its odd request is answered.
    await waitFor(() => expect(texts(evs)).toEqual(["refused: -32601"]));
    expect(types(evs)).not.toContain("permission_request");
    expect(logs.some((l) => l.includes("item/tool/call"))).toBe(true);
    await handle.dispose();
  });

  it("asks Codex's own question on the card, and replies in the shape Codex reads", async () => {
    // THE MUTANT: answer requestUserInput -32601 as it was. The question then never reaches anyone,
    // and Codex carries on as if the user had nothing to say.
    const { handle, evs } = await booted();
    await handle.send({ text: "ASKUSER", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(statuses(evs).at(-1)).toBe("waiting_permission");
    expect(req.ask).toMatchObject({ asker: { kind: "agent", name: "Codex" }, mode: "question", questions: [
      { id: "base", kind: "choice", allowOther: true, options: [{ value: "main", label: "main", description: "What ships next" }, { value: "release/v2", label: "release/v2", description: "The release line" }] },
      { id: "token", kind: "text", secret: true },
    ] });
    handle.respondPermission(req.requestId, "allow", { base: "release/v2", token: "tok_live_123", ghost: "x" });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    // Codex is handed the real value it asked for — and only what the card asked.
    expect(JSON.parse(texts(evs)[0]!.slice("answered ".length))).toEqual({ answers: { base: { answers: ["release/v2"] }, token: { answers: ["tok_live_123"] } } });
    // The persisted record keeps a mark in the secret's place.
    expect(of(evs, "permission_response")[0]!.payload).toEqual({ requestId: req.requestId, decision: "allow", answers: { base: "release/v2", token: HIDDEN_ANSWER } });
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    await handle.dispose();
  });

  it("skips a question by replying with no answers, and says so in the transcript", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ASKUSER", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "deny");
    await waitFor(() => expect(texts(evs)).toEqual(["answered {\"answers\":{}}"]));
    expect(of(evs, "permission_response")[0]!.payload.decision).toBe("deny");
    await handle.dispose();
  });

  it("withdraws a question Codex resolved on its own, without answering it", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ASKAUTO", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["carried on"]));
    const [req] = of(evs, "permission_request");
    expect(of(evs, "permission_response").map((e) => e.payload)).toEqual([{ requestId: req!.payload.requestId, decision: "deny" }]);
    await handle.dispose();
  });

  it("passes on a server's form as the card, naming the server and the agent it came through", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    const req = of(evs, "permission_request")[0]!.payload;
    expect(req.ask).toMatchObject({ asker: { kind: "server", name: "notion", via: "Codex" }, mode: "form", message: "Where should the page go?",
      questions: [{ id: "parent", kind: "choice", required: true }, { id: "public", kind: "confirm" }] });
    handle.respondPermission(req.requestId, "allow", { parent: "p_notes", public: "yes" });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!.slice("elicited ".length))).toEqual({ action: "accept", content: { parent: "p_notes", public: true }, _meta: null });
    await handle.dispose();
  });

  it("declines a form that asks for a key without ever putting it to the user", async () => {
    // THE MUTANT: draw it anyway. The key would be typed into an unmasked field and logged.
    const { handle, evs } = await booted();
    await handle.send({ text: "ELICITSECRET", attachments: [] });
    await waitFor(() => expect(texts(evs)).toHaveLength(1));
    expect(JSON.parse(texts(evs)[0]!.slice("elicited ".length))).toMatchObject({ action: "decline" });
    expect(of(evs, "permission_request")[0]!.payload.ask?.refused).toMatch(/password or a key/);
    expect(statuses(evs)).not.toContain("waiting_permission");
    await handle.dispose();
  });

  it("answers a page to open with consent alone, and cancels — not declines — when the turn is stopped", async () => {
    const opened = await booted();
    await opened.handle.send({ text: "ELICITURL", attachments: [] });
    await waitFor(() => expect(of(opened.evs, "permission_request")).toHaveLength(1));
    expect(of(opened.evs, "permission_request")[0]!.payload.ask?.questions[0]).toMatchObject({ kind: "link", url: "https://www.notion.so/install-integration?id=fake" });
    opened.handle.respondPermission(of(opened.evs, "permission_request")[0]!.payload.requestId, "allow", { url: "opened" });
    await waitFor(() => expect(texts(opened.evs)).toHaveLength(1));
    expect(JSON.parse(texts(opened.evs)[0]!.slice("elicited ".length))).toEqual({ action: "accept", content: null, _meta: null });
    await opened.handle.dispose();

    const stopped = await booted();
    await stopped.handle.send({ text: "ELICIT", attachments: [] });
    await waitFor(() => expect(of(stopped.evs, "permission_request")).toHaveLength(1));
    await stopped.handle.interrupt();
    await waitFor(() => expect(texts(stopped.evs).join("")).toContain("elicited"));
    expect(texts(stopped.evs).join("")).toContain('"action":"cancel"');
    await stopped.handle.dispose();
  });

  describe("an MCP tool approval", () => {
    const reply = (evs: SessionEvent[]) => JSON.parse(texts(evs)[0]!.slice("elicited ".length)) as Record<string, unknown>;

    it("is a tool permission card naming the tool, and Allow runs it", async () => {
      const { handle, evs } = await booted();
      await handle.send({ text: "ELICITTOOL", attachments: [] });
      await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
      const req = of(evs, "permission_request")[0]!.payload;
      expect(req).toMatchObject({ toolName: "mcp__realm__realm-agent__agent_peers", input: { scope: "space" },
        title: 'Allow the realm MCP server to run tool "realm-agent__agent_peers"?', suggestions: [] });
      expect(req.ask).toBeUndefined();
      expect(statuses(evs).at(-1)).toBe("waiting_permission");
      handle.respondPermission(req.requestId, "allow");
      await waitFor(() => expect(texts(evs)).toHaveLength(1));
      expect(reply(evs)).toEqual({ action: "accept", content: {}, _meta: null });
      expect(of(evs, "permission_response")[0]!.payload).toEqual({ requestId: req.requestId, decision: "allow" });
      await handle.dispose();
    });

    it("never asks Codex to remember the grant, even for Always allow", async () => {
      const { handle, evs } = await booted();
      await handle.send({ text: "ELICITTOOL", attachments: [] });
      await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
      handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "allow_always");
      await waitFor(() => expect(texts(evs)).toHaveLength(1));
      expect(reply(evs)).toEqual({ action: "accept", content: {}, _meta: null });
      await handle.dispose();
    });

    it("declines on Deny", async () => {
      const { handle, evs } = await booted();
      await handle.send({ text: "ELICITTOOL", attachments: [] });
      await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
      handle.respondPermission(of(evs, "permission_request")[0]!.payload.requestId, "deny");
      await waitFor(() => expect(texts(evs)).toHaveLength(1));
      expect(reply(evs)).toEqual({ action: "decline", content: null, _meta: null });
      await handle.dispose();
    });

    it("cancels when the turn is stopped", async () => {
      const { handle, evs } = await booted();
      await handle.send({ text: "ELICITTOOL", attachments: [] });
      await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
      await handle.interrupt();
      await waitFor(() => expect(texts(evs).join("")).toContain("elicited"));
      expect(reply(evs)).toEqual({ action: "cancel", content: null, _meta: null });
      await handle.dispose();
    });

    it("leaves a plain empty form refused, as before", async () => {
      const { handle, evs } = await booted();
      await handle.send({ text: "ELICITEMPTY", attachments: [] });
      await waitFor(() => expect(texts(evs)).toHaveLength(1));
      expect(reply(evs)).toMatchObject({ action: "decline" });
      expect(of(evs, "permission_request")[0]!.payload.ask?.refused).toMatch(/nothing to fill in/);
      expect(statuses(evs)).not.toContain("waiting_permission");
      await handle.dispose();
    });
  });

  it("steers into a live turn rather than starting a second one", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.send({ text: "and also this", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["steered:and also this"]));
    await handle.dispose();
  });

  it("steers with the turn id from the turn/start response, before any notification arrives", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG SLOW", attachments: [] }); // notifications are 60ms behind the response
    await handle.send({ text: "immediately", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["steered:immediately"]));
    await handle.dispose();
  });

  it("falls back to turn/start when the turn ended between the check and the steer", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "GHOST", attachments: [] }); // opens a turn the server does not consider steerable
    await handle.send({ text: "second", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["hello"]));
    expect(texts(evs).some((t) => t.startsWith("steered:"))).toBe(false);
    await waitFor(() => expect(statuses(evs).at(-1)).toBe("idle"));
    await handle.dispose();
  });

  it("force-closes an open tool card on interrupt and returns to idle", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    expect(types(evs)).not.toContain("tool_result");

    await handle.interrupt();
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ toolUseId: of(evs, "tool_call")[0]!.payload.toolUseId, content: "interrupted", isError: true });
    expect(statuses(evs).at(-1)).toBe("idle");
    await handle.dispose();
  });

  it("settles a stopped turn once, as interrupted", async () => {
    // The session service keeps messages queued before Stop parked only on an interrupted idle; a
    // plain one ahead of it would drain them.
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.interrupt();
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    const settle = of(evs, "status").slice(statuses(evs).lastIndexOf("running") + 1).map((e) => e.payload);
    expect(settle).toEqual([{ status: "idle", interrupted: true }]);
    await handle.dispose();
  });

  it("denies pending permissions on interrupt", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "APPROVE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    await handle.interrupt();
    expect(of(evs, "permission_response")[0]!.payload.decision).toBe("deny");
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    await handle.dispose();
  });

  it("stops a turn whose stop came while the thread was still starting", async () => {
    // The send waits on a slow boot, so the stop lands before there is a turn to interrupt. MUTANT:
    // drop interrupt's wait for the starting send, and HANG runs on with its command open.
    const handle = newAdapter().start(startOpts({ env: { FAKE_CODEX_INITIALIZE_DELAY_MS: "300" } }));
    const { evs } = drain(handle);
    const sent = handle.send({ text: "HANG", attachments: [] });
    await handle.interrupt();
    await sent;
    await waitFor(() => expect(of(evs, "tool_result")).toHaveLength(1));
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: "interrupted", isError: true });
    expect(statuses(evs).at(-1)).toBe("idle");
    await handle.dispose();
  });

  it("does not send turn/interrupt when no turn is live", async () => {
    const { handle, evs } = await booted();
    await handle.interrupt();
    await handle.interrupt();
    // A stray turn/interrupt would make the fixture emit idle + turn/completed.
    expect(statuses(evs)).toEqual(["idle"]);
    await handle.dispose();
  });

  it("does not interrupt a turn that already completed", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "hi", attachments: [] });
    const done = ["idle", "running", "running", "idle"];
    await waitFor(() => expect(statuses(evs)).toEqual(done));
    await handle.interrupt();
    // A positive signal rather than a sleep: run a second turn to completion. A stray turn/interrupt is
    // written to the child ahead of this turn's own frames, so anything it produced is already in `evs` by
    // the time the second answer lands — and the exact sequence below has no room for it.
    await handle.send({ text: "again", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["hello", "hello"]));
    await waitFor(() => expect(statuses(evs)).toEqual([...done, "running", "running", "idle"]));
    await handle.dispose();
  });

  it("does not interrupt a turn that was over before its turn/start response was read", async () => {
    // The response and every frame of the turn arrive in one read, so turn/completed is handled before
    // the code awaiting the response runs. MUTANT: take the response's turn id regardless, and the
    // interrupt below goes to the finished turn, which the fixture answers with an extra idle pair.
    const { handle, evs } = await booted();
    await handle.send({ text: "INSTANT", attachments: [] });
    const done = ["idle", "running", "running", "idle"];
    await waitFor(() => expect(statuses(evs)).toEqual(done));
    await handle.interrupt();
    await handle.send({ text: "again", attachments: [] });
    await waitFor(() => expect(texts(evs)).toEqual(["hello", "hello"]));
    await waitFor(() => expect(statuses(evs)).toEqual([...done, "running", "running", "idle"]));
    await handle.dispose();
  });

  it("records setOptions but reports that it only applies at the next thread start", async () => {
    const logs: string[] = [];
    const { handle, evs } = await booted({ onLog: (l) => logs.push(l) });
    await handle.setOptions({ model: "gpt-5.6-sol", permissionMode: "plan" });
    expect(logs.some((l) => l.includes("gpt-5.6-sol") && l.includes("plan"))).toBe(true);
    expect(types(evs)).not.toContain("error"); // it is a limitation, not a failure
    await handle.dispose();
  });

  it("turns a revoked login into an error naming `codex login`", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts({ model: "explode" }));
    const { evs, done } = drain(handle);
    await done;
    expect(of(evs, "error")[0]!.payload.message).toMatch(/codex login/);
    expect(of(evs, "error")[0]!.payload.message).toMatch(/failed to load configuration/);
    expect(statuses(evs)).toEqual(["error", "ended"]);
    expect(types(evs)).not.toContain("init");
    expect(adapter.processCount).toBe(0); // a failed boot must not pin the process forever
    await handle.dispose();
  });

  it("does not blame the login for a boot failure that is not a login problem", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts({ model: "nope" }));
    const { evs, done } = drain(handle);
    await done;
    const text = of(evs, "error")[0]!.payload.message;
    expect(text).toMatch(/unknown model/);
    // Telling someone to re-run `codex login` over a bad model name sends them down the wrong path entirely.
    expect(text).not.toMatch(/codex login/);
    expect(adapter.processCount).toBe(0);
  });

  it("reports a failed turn/start instead of leaving the session stuck on running", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "REFUSE", attachments: [] });
    await waitFor(() => expect(statuses(evs)).toEqual(["idle", "running", "idle"]));
    expect(of(evs, "error")[0]!.payload.message).toMatch(/the model refused this turn/);
    await handle.dispose();
  });

  it("reports a steer failure that is not the stale-turn race instead of starting a second turn", async () => {
    const { handle, evs } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.send({ text: "BADSTEER", attachments: [] });
    await waitFor(() => expect(of(evs, "error")).toHaveLength(1));
    expect(of(evs, "error")[0]!.payload.message).toMatch(/internal error while steering/);
    // Retrying this as turn/start would silently run a SECOND concurrent turn against the same thread.
    expect(texts(evs)).toEqual([]);
    expect(of(evs, "tool_call")).toHaveLength(1);
    // …and the turn it could not steer into is still running: an `idle` here would settle a live turn,
    // draining the queue into it and taking Stop away while it works on.
    expect(statuses(evs).at(-1)).toBe("running");
    await handle.dispose();
  });

  it("reports a failed spawn as an error rather than hanging", async () => {
    const adapter = new CodexAdapter({ bin: "/definitely/not/a/codex/binary" });
    const handle = adapter.start(startOpts());
    const { evs, done } = drain(handle);
    await done;
    expect(of(evs, "error")).toHaveLength(1);
    expect(statuses(evs)).toEqual(["error", "ended"]);
    expect(adapter.processCount).toBe(0);
  });

  it("does not leave the refcount inflated when the process fails to start", async () => {
    const adapter = new CodexAdapter({ bin: "/definitely/not/a/codex/binary" });
    for (let i = 0; i < 2; i++) {
      const handle = adapter.start(startOpts());
      await drain(handle).done;
    }
    // A failed acquire that forgot to unwind would strand the count above zero and pin the next process,
    // and a cached rejected promise would leave `conn` set forever.
    expect(adapter.sessionCount).toBe(0);
    expect(adapter.processCount).toBe(0);
  });

  it("releases the process when a dispose races the boot", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts());
    const { evs, done } = drain(handle);
    await handle.dispose(); // before init has had any chance to land
    await done;
    expect(statuses(evs).at(-1)).toBe("ended");
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
  });

  it("gives each account's folder its own process, and shares it among that account's sessions", async () => {
    const adapter = newAdapter();
    const work = { CODEX_HOME: "/tmp/realm-codex-account-work" };
    const own = adapter.start(startOpts());
    const one = adapter.start(startOpts({ env: work }));
    const two = adapter.start(startOpts({ env: work }));
    const drained = [drain(own), drain(one), drain(two)];
    await waitFor(() => { for (const d of drained) expect(types(d.evs)).toContain("init"); });
    // One login per process: the default folder's sessions and the Work account's never share one.
    expect(adapter.processCount).toBe(2);
    await one.dispose();
    expect(adapter.processCount).toBe(2);
    await two.dispose();
    expect(adapter.processCount).toBe(1);
    await own.dispose();
    expect(adapter.processCount).toBe(0);
  });

  it("shares one process across sessions and disposes it with the last one", async () => {
    const adapter = newAdapter();
    const one = adapter.start(startOpts());
    const two = adapter.start(startOpts());
    const a = drain(one);
    const b = drain(two);
    await waitFor(() => {
      expect(types(a.evs)).toContain("init");
      expect(types(b.evs)).toContain("init");
    });
    expect(adapter.processCount).toBe(1);
    expect(of(a.evs, "init")[0]!.payload.providerSessionId).not.toBe(of(b.evs, "init")[0]!.payload.providerSessionId);

    await one.dispose();
    expect(adapter.processCount).toBe(1); // the surviving session still owns the process

    await two.send({ text: "hi", attachments: [] });
    await waitFor(() => expect(texts(b.evs)).toEqual(["hello"]));
    expect(types(a.evs)).not.toContain("assistant_text"); // and the disposed one hears nothing

    const conn = (await adapter.connection)!;
    await two.dispose();
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
    expect(conn.alive).toBe(false);
  });

  it("detaches from the shared process so a disposed session stops being reachable", async () => {
    const adapter = newAdapter();
    const one = adapter.start(startOpts());
    const two = adapter.start(startOpts());
    const a = drain(one);
    const b = drain(two);
    await waitFor(() => {
      expect(types(a.evs)).toContain("init");
      expect(types(b.evs)).toContain("init");
    });
    const conn = (await adapter.connection)!;
    expect(conn.threadCount).toBe(2);

    await one.dispose();
    // Without detach the listener, its mapper and the whole start() closure stay reachable from the
    // connection for the life of the process.
    expect(conn.threadCount).toBe(1);

    await two.dispose();
    expect(conn.threadCount).toBe(0);
    expect(conn.alive).toBe(false); // the refcount reaching zero has to actually kill the child
  });

  it("stops a closed session's running turn on a process another session still holds", async () => {
    // Detaching only stops Realm listening. With the process kept alive by the other session, the
    // turn would go on running commands and editing files with nobody watching it.
    const adapter = newAdapter();
    const one = adapter.start(startOpts());
    const two = adapter.start(startOpts());
    const a = drain(one);
    const b = drain(two);
    await waitFor(() => {
      expect(types(a.evs)).toContain("init");
      expect(types(b.evs)).toContain("init");
    });
    await one.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(types(a.evs)).toContain("tool_call"));
    await one.dispose();
    const conn = (await adapter.connection)!;
    await waitFor(async () => expect((await conn.request<{ threads: string[] }>("$test/activeTurns")).threads).toEqual([]));
    await two.dispose();
  });

  it("ends a still-attached session quietly when the shared process is deliberately torn down", async () => {
    const { adapter, evs, done } = await booted();
    const conn = (await adapter.connection)!;
    // onGone(reason, disposed: true) with a listener still attached: this is app quit. Reporting it would
    // spray "codex app-server exited" across every open Codex session.
    await conn.dispose();
    await done;
    expect(types(evs)).not.toContain("error");
    expect(statuses(evs)).toEqual(["idle", "ended"]);
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
  });

  it("ends quietly on a deliberate dispose", async () => {
    const { adapter, handle, evs, done } = await booted();
    await handle.dispose();
    await done;
    // onGone(reason, disposed: true) is us quitting; spraying "codex app-server exited" here would light up
    // every open Codex session on app quit.
    expect(types(evs)).not.toContain("error");
    expect(statuses(evs)).toEqual(["idle", "ended"]);
    expect(adapter.processCount).toBe(0);
  });

  it("is idempotent on dispose", async () => {
    const { adapter, handle, evs, done } = await booted();
    await handle.dispose();
    await handle.dispose();
    await done;
    expect(statuses(evs).filter((s) => s === "ended")).toHaveLength(1);
    expect(adapter.processCount).toBe(0);
  });

  it("closes open tool cards when the session is disposed mid-turn", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "HANG", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await handle.dispose();
    await done;
    expect(of(evs, "tool_result")).toHaveLength(1);
    expect(of(evs, "tool_result")[0]!.payload.isError).toBe(true);
    expect(types(evs)).not.toContain("error");
  });

  it("reports an unexpected process death as an error and blames the crash on the open tool card", async () => {
    const { adapter, handle, evs, done } = await booted();
    await handle.send({ text: "CRASH", attachments: [] });
    await waitFor(() => expect(of(evs, "tool_call")).toHaveLength(1));
    await done;
    expect(of(evs, "error")).toHaveLength(1);
    expect(of(evs, "error")[0]!.payload.message).toMatch(/exited/);
    // "session closed" would be a lie here — the card has to say what actually happened to it.
    expect(of(evs, "tool_result")[0]!.payload).toMatchObject({ content: expect.stringMatching(/exited/) as unknown as string, isError: true });
    expect(statuses(evs).slice(-2)).toEqual(["error", "ended"]);
    expect(adapter.processCount).toBe(0);
  });

  it("resolves a pending permission card when the session is disposed under it", async () => {
    const { handle, evs, done } = await booted();
    await handle.send({ text: "APPROVE", attachments: [] });
    await waitFor(() => expect(of(evs, "permission_request")).toHaveLength(1));
    await handle.dispose();
    await done;
    // An unanswered request leaves a dangling card in the UI and wedges that thread on a shared process.
    expect(of(evs, "permission_response")[0]!.payload).toMatchObject({ requestId: of(evs, "permission_request")[0]!.payload.requestId, decision: "deny" });
    expect(statuses(evs).at(-1)).toBe("ended");
  });

  it("bounds thread/start so a child that spawns and then answers nothing cannot hang the session", async () => {
    // No timeout here and boot stays pending forever: dispose() -> App.close() never returns and the desktop
    // main process SIGTERMs the server out from under its agent children.
    const adapter = newAdapter({ bootTimeoutMs: 200 });
    // A spawn slower than the thread budget, as on a loaded CI runner: initialize has its own budget.
    const handle = adapter.start(startOpts({ env: { FAKE_CODEX_MUTE_THREAD_START: "1", FAKE_CODEX_INITIALIZE_DELAY_MS: "400" } }));
    const conn = adapter.connection!;
    const { evs, done } = drain(handle);
    // send() awaits boot too, so a bounded boot is what stops it hanging the WebSocket call as well.
    await expect(handle.send({ text: "hi", attachments: [] })).resolves.toBeUndefined();
    await done;
    expect(of(evs, "error")).toHaveLength(1);
    expect(of(evs, "error")[0]!.payload.message).toMatch(/thread\/start within 200ms/);
    expect(statuses(evs)).toEqual(["error", "ended"]);
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
    expect((await conn).alive).toBe(false); // and the child it already spawned is gone with it
    await handle.dispose();
  });

  it("bounds thread/resume the same way", async () => {
    const adapter = newAdapter({ bootTimeoutMs: 200 });
    const handle = adapter.start(startOpts({ resume: "th_old", env: { FAKE_CODEX_MUTE_THREAD_START: "1", FAKE_CODEX_INITIALIZE_DELAY_MS: "400" } }));
    const { evs, done } = drain(handle);
    await done;
    expect(of(evs, "error")).toHaveLength(1);
    expect(of(evs, "error")[0]!.payload.message).toMatch(/thread\/resume within 200ms/);
    expect(adapter.processCount).toBe(0);
  });

  it("completes dispose even when the boot itself never settles", async () => {
    // The boot timeout is deliberately far longer than DISPOSE_TIMEOUT_MS here, so the only thing that can
    // resolve this dispose is the race in dispose() itself.
    const adapter = newAdapter({ bootTimeoutMs: 60_000 });
    const handle = adapter.start(startOpts({ env: { FAKE_CODEX_MUTE_THREAD_START: "1" } }));
    const conn = adapter.connection!;
    const { done } = drain(handle);
    const t0 = Date.now();
    await handle.dispose();
    expect(Date.now() - t0).toBeLessThan(10_000);
    await done;
    expect((await conn).alive).toBe(false); // the ref was handed back, so the shared process really died
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
  });

  it("hands the shared process back when the boot lands after dispose gave up waiting for it", async () => {
    // The window the dispose race opens: shutdown() runs before acquire() resolves, so the ref start() already
    // took is still outstanding when the process finally comes up — and nothing else will ever return it.
    const adapter = newAdapter({ bootTimeoutMs: 60_000 });
    const handle = adapter.start(startOpts({ env: { FAKE_CODEX_INITIALIZE_DELAY_MS: "3500" } }));
    const conn = adapter.connection!;
    const { done } = drain(handle);
    await handle.dispose();
    await done;
    await waitFor(() => expect(adapter.processCount).toBe(0));
    expect(adapter.sessionCount).toBe(0);
    expect((await conn).alive).toBe(false);
  });

  it("fails a send once the session is gone instead of throwing at the caller", async () => {
    const { handle, evs } = await booted();
    await handle.dispose();
    await expect(handle.send({ text: "hi", attachments: [] })).resolves.toBeUndefined();
    expect(types(evs)).not.toContain("assistant_text");
  });
});

/**
 * `skills/extraRoots/set` is per-CONNECTION, not per-thread, and CodexAdapter shares one connection across
 * every session — so these tests are as much about the union and the refcount as about the call itself.
 * The live counterpart (against the real 0.146.0 binary) is `apps/server/scripts/live-skills-check.ts`.
 */
describe("CodexAdapter skills", () => {
  const roots = async (adapter: CodexAdapter) =>
    (await (await adapter.connection!).request<{ extraRoots: string[] | null; calls: number }>("$test/extraRoots"));

  it("sets the session's skills root on the connection once the thread exists", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts({ skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" } }));
    const { evs } = drain(handle);
    await waitFor(() => expect(types(evs)).toContain("init"));
    await waitFor(async () => expect((await roots(adapter)).extraRoots).toEqual(["/tmp/realm-plugin/skills"]));
  });

  it("never calls it at all for a session with no skills", async () => {
    const { adapter, evs } = await booted();
    expect(types(evs)).toContain("init");
    expect((await roots(adapter)).calls).toBe(0);
    expect(adapter.extraRootCount).toBe(0);
  });

  it("unions the roots of every live session and drops each one as its session ends", async () => {
    const adapter = newAdapter();
    const a = adapter.start(startOpts({ skills: { pluginPath: "/tmp/a", root: "/tmp/a/skills" } }));
    const evsA = drain(a).evs;
    await waitFor(() => expect(types(evsA)).toContain("init"));
    const b = adapter.start(startOpts({ skills: { pluginPath: "/tmp/b", root: "/tmp/b/skills" } }));
    const evsB = drain(b).evs;
    await waitFor(() => expect(types(evsB)).toContain("init"));
    await waitFor(async () => expect((await roots(adapter)).extraRoots).toEqual(["/tmp/a/skills", "/tmp/b/skills"]));
    // One session ending must not take the other's skills away with it.
    await b.dispose();
    await waitFor(async () => expect((await roots(adapter)).extraRoots).toEqual(["/tmp/a/skills"]));
    expect(adapter.extraRootCount).toBe(1);
  });

  it("counts two sessions sharing one root and only drops it when the last of them goes", async () => {
    const adapter = newAdapter();
    const skills = { pluginPath: "/tmp/same", root: "/tmp/same/skills" };
    const a = adapter.start(startOpts({ skills }));
    const evsA = drain(a).evs;
    await waitFor(() => expect(types(evsA)).toContain("init"));
    const b = adapter.start(startOpts({ skills }));
    const evsB = drain(b).evs;
    await waitFor(() => expect(types(evsB)).toContain("init"));
    expect(adapter.extraRootCount).toBe(1);
    await b.dispose();
    await waitFor(async () => expect((await roots(adapter)).extraRoots).toEqual(["/tmp/same/skills"]));
  });

  it("starts the session anyway on a codex build that has no skills/extraRoots/set", async () => {
    // The whole point of the feature detection: this machine runs a preview build ahead of the public
    // release, so -32601 is the expected answer from an older binary and must cost the user nothing but skills.
    const adapter = newAdapter();
    const logs: string[] = [];
    const handle = adapter.start(startOpts({
      env: { FAKE_CODEX_NO_EXTRA_ROOTS: "1" },
      skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" },
      onLog: (l) => logs.push(l),
    }));
    const { evs } = drain(handle);
    await waitFor(() => expect(types(evs)).toContain("init"));
    expect(statuses(evs)).toContain("idle");
    expect(types(evs)).not.toContain("error");
    await waitFor(() => expect(logs.join("\n")).toContain("no skills/extraRoots/set"));
    expect(adapter.skillsSupported).toBe(false);
    // Sticky: a second session must not pay for the same round trip to learn the same thing.
    const before = logs.length;
    const b = adapter.start(startOpts({ env: { FAKE_CODEX_NO_EXTRA_ROOTS: "1" }, skills: { pluginPath: "/tmp/b", root: "/tmp/b/skills" }, onLog: (l) => logs.push(l) }));
    const evsB = drain(b).evs;
    await waitFor(() => expect(types(evsB)).toContain("init"));
    expect(logs.slice(before).join("\n")).not.toContain("no skills/extraRoots/set");
    // And the turn still runs.
    await b.send({ text: "hello", attachments: [] });
    await waitFor(() => expect(texts(evsB).join("")).toContain("hello"));
  });

  it("starts the session anyway when the method exists but fails", async () => {
    const adapter = newAdapter();
    const logs: string[] = [];
    const handle = adapter.start(startOpts({
      env: { FAKE_CODEX_EXTRA_ROOTS_FAIL: "1" },
      skills: { pluginPath: "/tmp/realm-plugin", root: "/tmp/realm-plugin/skills" },
      onLog: (l) => logs.push(l),
    }));
    const { evs } = drain(handle);
    await waitFor(() => expect(types(evs)).toContain("init"));
    expect(types(evs)).not.toContain("error");
    await waitFor(() => expect(logs.join("\n")).toContain("skills/extraRoots/set failed"));
    // A transient failure is not a missing method: the next session must try again.
    expect(adapter.skillsSupported).toBe(true);
    await handle.send({ text: "hello", attachments: [] });
    await waitFor(() => expect(texts(evs).join("")).toContain("hello"));
  });
});

describe("codexMcpConfig", () => {
  const http = { name: "vercel", transport: "http" as const, url: "https://mcp.vercel.com", headers: { Authorization: "Bearer t" } };

  it("writes an http server as url/http_headers — Codex's own key, not `headers` — which is the only shape that ever reaches here (the gateway's own entry)", () => {
    expect(codexMcpConfig([http])).toEqual({ mcp_servers: { vercel: { url: "https://mcp.vercel.com", http_headers: { Authorization: "Bearer t" }, tool_timeout_sec: GATEWAY_TOOL_TIMEOUT_SEC } } });
  });

  it("lets one of Realm's tools run past Codex's own one-minute limit — a question waits on a person", () => {
    // THE MUTANT: drop the key. Codex then cuts a `ui_ask` off at sixty seconds while its card is
    // still up, and the answer the user gives afterwards goes nowhere.
    expect(GATEWAY_TOOL_TIMEOUT_SEC).toBeGreaterThan(15 * 60);
    expect((codexMcpConfig([http])!.mcp_servers as Record<string, Record<string, unknown>>).vercel!.tool_timeout_sec).toBe(GATEWAY_TOOL_TIMEOUT_SEC);
  });

  it("waits as long as Claude does on the gateway — an agent_wait at its full hour is not cut off at sixteen minutes", () => {
    // THE MUTANT: the old 16-minute literal. A Codex lead's 30-minute agent_wait was killed half-way.
    expect(GATEWAY_TOOL_TIMEOUT_SEC * 1000).toBe(GATEWAY_TOOL_TIMEOUT_MS);
    expect(GATEWAY_TOOL_TIMEOUT_SEC).toBeGreaterThan(60 * 60);
  });

  it("omits empty args and env rather than sending empty collections", () => {
    const bare = { name: "bare", transport: "stdio" as const, command: "/bin/x", args: [], env: {} };
    expect(codexMcpConfig([bare])).toEqual({ mcp_servers: { bare: { command: "/bin/x" } } });
  });

});

/**
 * W3's memory channel on Codex: the same `StartOptions.systemContext` the Claude adapter appends to its
 * system prompt goes to Codex as `thread/start` `developerInstructions` — and the start response's
 * `instructionSources` (the exact files Codex loaded) comes back on this session's init event.
 * `model: "reflect"` makes the fixture echo the whole thread/start params as the model string, which is
 * how the tests see exactly what went on the wire.
 */
describe("CodexAdapter memory", () => {
  const reflected = (evs: SessionEvent[]) => JSON.parse(of(evs, "init")[0]!.payload.model) as Record<string, unknown>;

  it("sends systemContext as developerInstructions on thread/start", async () => {
    const { evs } = await booted({ model: "reflect", systemContext: "REALM CONTEXT 4417" });
    expect(reflected(evs).developerInstructions).toBe("REALM CONTEXT 4417");
  });

  it("omits the field entirely when there is no context, rather than sending an empty string", async () => {
    const { evs } = await booted({ model: "reflect" });
    expect("developerInstructions" in reflected(evs)).toBe(false);
  });

  it("starts an ephemeral thread when the start asks for no session file, and says nothing about it otherwise", async () => {
    const kept = await booted({ model: "reflect" });
    expect("ephemeral" in reflected(kept.evs)).toBe(false);
    const none = await booted({ model: "reflect", persistSession: false });
    expect(reflected(none.evs).ephemeral).toBe(true);
  });

  it("does not send it on thread/resume — a resumed thread keeps what it was started with", async () => {
    const { evs } = await booted({ model: "reflect", resume: "th_prior", systemContext: "REALM CONTEXT 4417" });
    const params = reflected(evs);
    expect(params.threadId).toBe("th_prior");
    expect("developerInstructions" in params).toBe(false);
  });

  it("surfaces the thread's own instructionSources on init — each session gets its own thread's list", async () => {
    // Two sessions on ONE adapter: the shared-process design is exactly where a cross-thread mixup would live.
    // The spawn needs a real cwd (the first session's); the second thread's cwd is only a thread/start param.
    const adapter = newAdapter();
    const cwdA = tempDir("realm-mem-a-");
    const cwdB = tempDir("realm-mem-b-");
    const a = adapter.start(startOpts({ cwd: cwdA }));
    const evsA = drain(a).evs;
    const b = adapter.start(startOpts({ cwd: cwdB }));
    const evsB = drain(b).evs;
    await waitFor(() => expect(types(evsA)).toContain("init"));
    await waitFor(() => expect(types(evsB)).toContain("init"));
    // The fixture derives the list from cwd, so a cross-thread mixup would show as the wrong path here.
    expect(of(evsA, "init")[0]!.payload.instructionSources).toEqual([`${cwdA}/AGENTS.md`]);
    expect(of(evsB, "init")[0]!.payload.instructionSources).toEqual([`${cwdB}/AGENTS.md`]);
  });

  it("leaves instructionSources absent when the server does not report it (older build), not []", async () => {
    const { evs } = await booted({ env: { FAKE_CODEX_NO_INSTRUCTION_SOURCES: "1" } });
    expect("instructionSources" in of(evs, "init")[0]!.payload).toBe(false);
  });
});

describe("a thread's config", () => {
  const reflected = (evs: SessionEvent[]) => JSON.parse(of(evs, "init")[0]!.payload.model) as Record<string, unknown>;
  const gateway = { name: "realm", transport: "http" as const, url: "http://127.0.0.1:1/mcp", headers: {} };

  it("names only Realm's servers and leaves the sandbox as the person set it", async () => {
    const { evs } = await booted({ model: "reflect", mcpServers: [gateway] });
    const config = reflected(evs).config as Record<string, unknown>;
    expect(config.sandbox_workspace_write).toBeUndefined();
    expect(Object.keys(config.mcp_servers as object)).toEqual(["realm"]);
  });

  it("turns Codex's own memories off for the thread where Realm keeps the session's memory, and only there", async () => {
    const kept = await booted({ model: "reflect", mcpServers: [gateway], memoryDirectory: "/realm/memory/repos/profile-p/spaces/realm" });
    const config = reflected(kept.evs).config as Record<string, unknown>;
    expect(config).toMatchObject({ features: { memories: false }, memories: { generate_memories: false, use_memories: false } });
    expect(Object.keys(config.mcp_servers as object)).toEqual(["realm"]);
    const own = await booted({ model: "reflect", mcpServers: [gateway] });
    expect("features" in (reflected(own.evs).config as object)).toBe(false);
    expect("memories" in (reflected(own.evs).config as object)).toBe(false);
  });
});

describe("CodexAdapter model catalog", () => {
  // The probe's transient app-server child inherits process.env (probe() has no env channel of its
  // own), so the fixture's hooks are toggled here and always cleaned up.
  const HOOKS = ["FAKE_CODEX_NO_MODEL_LIST", "FAKE_CODEX_MODEL_GARBAGE", "FAKE_CODEX_MODEL_PAGES"] as const;
  afterEach(() => { for (const k of HOOKS) delete process.env[k]; });

  it("probe() enumerates model/list over a transient connection and takes it down again", async () => {
    const adapter = newAdapter();
    const r = await adapter.probe();
    expect(r.kind).toBe("codex");
    expect(r.available).toBe(true);
    // The hidden preview model is exactly what `hidden` means — it must not reach the picker. Each
    // row carries what the catalog said about Fast, and the default carries its mark, so a session
    // that has not started can offer the switch on the CLI's own word — Terra's `false` included.
    expect(r.models).toEqual([
      { id: "gpt-5.6-sol", label: "GPT-5.6-Sol", fastMode: true, fastDescription: "1.5x speed, increased usage", isDefault: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
      { id: "gpt-5.6-terra", label: "GPT-5.6-Terra", fastMode: false, efforts: ["low", "medium", "high"], defaultEffort: "medium" },
    ]);
    // A probe must not leave an app-server child behind: the shared-connection refcount never saw it.
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
  });

  it("follows nextCursor across pages", async () => {
    process.env.FAKE_CODEX_MODEL_PAGES = "1";
    const r = await newAdapter().probe();
    expect(r.models).toEqual([{ id: "gpt-5.6-sol", label: "GPT-5.6-Sol", fastMode: false }, { id: "gpt-5.4-mini", label: "GPT-5.4-Mini", fastMode: false }]);
  });

  it.skipIf(process.platform === "win32")("with no bin given, asks the newest codex on PATH, not the first", async () => {
    // The measured split: brew's stale cask ahead of nvm's newer npm copy on the server's PATH. The
    // stale one here predates model/list, so running it leaves the picker without the CLI's catalog.
    const install = (version: string, hooks: string) => {
      const dir = tempDir("realm-codex-path-");
      writeFileSync(join(dir, "codex"), `#!/bin/sh\nexport FAKE_CODEX_VERSION=${version} ${hooks}\nexec "${process.execPath}" "${FAKE}" "$@"\n`, { mode: 0o755 });
      return dir;
    };
    // Only these two: a real codex on the machine's PATH may be newer than either, and would win.
    vi.stubEnv("PATH", `${install("0.146.0", "FAKE_CODEX_NO_MODEL_LIST=1")}:${install("0.166.0", "")}`);
    try {
      const r = await new CodexAdapter().probe();
      expect(r.version).toBe("codex-cli 0.166.0");
      expect(r.models?.map((m) => m.id)).toEqual(["gpt-5.6-sol", "gpt-5.6-terra"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("degrades -32601 to models:null (a build from before model/list) without failing the probe, sticky", async () => {
    process.env.FAKE_CODEX_NO_MODEL_LIST = "1";
    const adapter = newAdapter();
    const r = await adapter.probe();
    expect(r.available).toBe(true); // the CLI is fine; only enumeration is missing
    expect(r.models).toBeNull();
    expect(adapter.modelListEnumerable).toBe(false);
    // Sticky: the verdict is about the binary, so the next probe must not ask again.
    delete process.env.FAKE_CODEX_NO_MODEL_LIST;
    const again = await adapter.probe();
    expect(again.models).toBeNull();
  });

  it("re-asks after the binary changes — an upgrade takes effect without relaunching Realm", async () => {
    /* The latch is a fact about a BINARY, and the binary changes under a long-running server: you
       upgrade the CLI, the new build answers `model/list` perfectly well, and Realm goes on serving
       the static fallback until the app is restarted — with no way to tell why "Check for new
       models" keeps finding nothing. The named mutant: dropping the version comparison, which is
       exactly the state this reproduces. */
    process.env.FAKE_CODEX_NO_MODEL_LIST = "1";
    const adapter = newAdapter();
    expect((await adapter.probe()).models).toBeNull();
    expect(adapter.modelListEnumerable).toBe(false);

    // Same binary, still refused: the latch has not gone soft.
    delete process.env.FAKE_CODEX_NO_MODEL_LIST;
    expect((await adapter.probe()).models).toBeNull();

    // A new version — the upgrade — and the capability is asked about again.
    process.env.FAKE_CODEX_VERSION = "9.9.9";
    try {
      const upgraded = await adapter.probe();
      expect(upgraded.models).not.toBeNull();
      expect(adapter.modelListEnumerable).toBe(true);
    } finally { delete process.env.FAKE_CODEX_VERSION; }
  });

  it("reports models:null when the CLI itself is unavailable", async () => {
    const r = await new CodexAdapter({ bin: "/definitely/not/a/codex/binary" }).probe();
    expect(r.available).toBe(false);
    expect(r.models).toBeNull();
  });

  it("rides the shared connection when a session already holds one", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts());
    const { evs } = drain(handle);
    await waitFor(() => expect(types(evs)).toContain("init"));
    expect(adapter.processCount).toBe(1);
    const r = await adapter.probe();
    expect(r.models).not.toBeNull();
    expect(r.models!.length).toBeGreaterThan(0);
    // Still exactly the session's process: the probe neither spawned a second one nor tore this one down.
    expect(adapter.processCount).toBe(1);
    const conn = await adapter.connection!;
    const counted = await conn.request<{ calls: number }>("$test/modelList");
    expect(counted.calls).toBeGreaterThan(0); // the enumeration really went over THIS connection
    await handle.dispose();
    expect(adapter.processCount).toBe(0);
  });

  it("retires the shared process when the CLI is upgraded under it", async () => {
    /* npm replaces the files, not the running program: a session's app-server spawned before the
       upgrade is still the old build, and its `model/list` is the old catalog. Riding it after the
       version moved is how GPT-6 Luna stayed out of the picker until Realm was quit. The named
       mutant: dropping the retirement, which serves the old session's catalog here. */
    const adapter = newAdapter();
    expect((await adapter.probe()).models).toHaveLength(2);
    const old = adapter.start(startOpts());
    const { evs } = drain(old);
    await waitFor(() => expect(types(evs)).toContain("init"));
    const oldConn = await adapter.connection!;

    // The upgrade: a new version, and a new build whose catalog differs (the paged one).
    process.env.FAKE_CODEX_VERSION = "9.9.9";
    process.env.FAKE_CODEX_MODEL_PAGES = "1";
    try {
      const upgraded = await adapter.probe();
      expect(upgraded.models!.map((m) => m.id)).toEqual(["gpt-5.6-sol", "gpt-5.4-mini"]);
      // The old session keeps its process; the next session spawns the new binary beside it.
      const fresh = adapter.start(startOpts());
      const next = drain(fresh);
      await waitFor(() => expect(types(next.evs)).toContain("init"));
      expect(adapter.processCount).toBe(2);
      expect(await adapter.connection!).not.toBe(oldConn);
      await old.dispose();
      expect(adapter.processCount).toBe(1); // the retired process went with its last session
      await fresh.dispose();
      expect(adapter.processCount).toBe(0);
    } finally {
      delete process.env.FAKE_CODEX_VERSION;
      delete process.env.FAKE_CODEX_MODEL_PAGES;
    }
  });
});

describe("a resume Codex refuses", () => {
  it("starts a fresh thread instead of leaving the session permanently unstartable", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts({ resume: "th_gone" }));
    const { evs, done } = drain(handle);
    await handle.dispose();
    await done;
    // MUTANT: let the rejection through and the session is dead forever — Realm hands back the same
    // providerSessionId on every send, so every attempt fails identically with nothing said.
    expect(of(evs, "error")).toHaveLength(0);
    const init = of(evs, "init")[0]!.payload;
    expect(init.resumeRequested).toBe(true);
    expect(init.resumeOutcome).toBe("declined");
    // The NEW thread's id, never the one Codex has just said it does not have.
    expect(init.providerSessionId).not.toBe("th_gone");
    expect(init.providerSessionId).toBeTruthy();
  });

  it("reports a resume that worked as continued", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts({ resume: "th_old" }));
    const { evs, done } = drain(handle);
    await handle.dispose();
    await done;
    const init = of(evs, "init")[0]!.payload;
    expect(init.resumeRequested).toBe(true);
    expect(init.resumeOutcome).toBe("continued");
    expect(init.providerSessionId).toBe("th_old");
  });

  it("says nothing about resuming on a session's first boot", async () => {
    const adapter = newAdapter();
    const handle = adapter.start(startOpts());
    const { evs, done } = drain(handle);
    await handle.dispose();
    await done;
    const init = of(evs, "init")[0]!.payload;
    expect(init.resumeRequested).toBeUndefined();
    expect(init.resumeOutcome).toBeUndefined();
  });

  it("a resume that TIMES OUT is not a refusal — no second boot budget is spent on the same silence", async () => {
    const adapter = newAdapter({ bootTimeoutMs: 200 });
    const handle = adapter.start(startOpts({ resume: "th_old", env: { FAKE_CODEX_MUTE_THREAD_START: "1", FAKE_CODEX_INITIALIZE_DELAY_MS: "400" } }));
    const { evs, done } = drain(handle);
    await done;
    // MUTANT: fall back on any rejection and this becomes "thread/start", after waiting 400ms rather
    // than 200 — a wedged app-server answered by asking it a second question.
    expect(of(evs, "error")[0]!.payload.message).toMatch(/thread\/resume within 200ms/);
  });
});

/**
 * Codex fails CLOSED. One shared `codex app-server` cannot hold two spaces' Seatbelt policies, so a
 * session Realm was asked to confine does not start — it does not quietly start unconfined.
 */
describe("the sandbox refusal", () => {
  const wrap = (command: string, args: string[]) => ({ command: "/usr/bin/sandbox-exec", args: ["-p", "(version 1)", "--", command, ...args] });

  it("refuses to start when it is handed a wrap it cannot honour", () => {
    const adapter = newAdapter();
    // MUTANT: ignore `opts.wrap` — the shape every other adapter's `wrap` would have you expect —
    // and a Codex session in a sandboxed space runs with the user's full account while Settings says
    // it is confined. That is the exact lie the whole feature exists to prevent.
    expect(() => adapter.start(startOpts({ wrap }))).toThrow(CODEX_SANDBOX_REFUSAL);
    // Named, not generic: a person reading this has to learn why, and what to do instead.
    expect(CODEX_SANDBOX_REFUSAL).toMatch(/one `codex app-server` process/);
    expect(CODEX_SANDBOX_REFUSAL).toMatch(/No sandbox/);
  });

  it("refuses before it takes anything — no process, no refcount, nothing to release", () => {
    const adapter = newAdapter();
    expect(() => adapter.start(startOpts({ wrap }))).toThrow();
    // MUTANT: put the check after `acquire()` and a refused session strands the shared child with a
    // ref nothing will ever give back.
    expect(adapter.processCount).toBe(0);
    expect(adapter.sessionCount).toBe(0);
  });

});
