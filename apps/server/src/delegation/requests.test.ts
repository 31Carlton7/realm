import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, afterEach } from "vitest";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type FakeScript } from "@realm/adapters";
import { SETTING_LEADS_ANSWER_SUB_AGENTS, type AskCard, type SessionEventPayload } from "@realm/contracts";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createApp, type App } from "../app";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { SettingsStore } from "../store/settings";
import { waitFor } from "../test-utils";
import { leadAnswerable } from "./requests";

type Card = SessionEventPayload<"permission_request">;

const card = (toolName: string, input: Record<string, unknown> = {}, extra: Partial<Card> = {}): Card =>
  ({ requestId: `r-${toolName}`, toolName, input, title: `Allow ${toolName}?`, suggestions: [], ...extra });

const question = (prompt: string, more: Partial<AskCard["questions"][number]> = {}, mode?: AskCard["mode"]): Card =>
  card("AskUserQuestion", {}, { ask: { asker: { kind: "agent", name: "Fake", agent: "fake" }, ...(mode ? { mode } : {}),
    questions: [{ id: prompt, prompt, kind: "choice", options: [{ label: "Yes" }, { label: "No" }], ...more }] } as AskCard });

/** An elicitation's card: a plain choice, nothing the other rules would catch. */
const elicitation = (asker: AskCard["asker"], mode: AskCard["mode"]): Card =>
  card("mcp_elicitation", {}, { ask: { asker, mode, questions: [{ id: "env", prompt: "Which environment?", kind: "choice", options: [{ label: "staging" }, { label: "prod" }] }] } as AskCard });

/** A broker card, as `BrowserPermissionBroker` would answer about it. */
const brokerCard = (toolName: string, o: { personOnly?: boolean; bypassable?: boolean } = {}) => ({
  card: card(toolName, {}, { requestId: `bperm_${toolName}` }),
  broker: { owns: (id: string) => id.startsWith("bperm_"), personOnly: () => o.personOnly === true, skippedUnderBypass: () => o.bypassable !== false },
});

describe("leadAnswerable: the person's things are never a lead's to answer", () => {
  // Each row is one class the spec names as the person's. THE MUTANT for each: drop its rule, and a
  // lead in Full access (which would otherwise answer anything it runs itself) answers it.
  const PERSONS: [string, Card, string][] = [
    ["a saved password", card("mcp__realm__realm-browser__browser_fill_credential", { credentialId: "c1" }), "password"],
    ["a password read from the keychain", card("Bash", { command: "security find-generic-password -s github -w" }), "password"],
    ["a question with a masked field", question("Token for the API", { secret: true, kind: "text" }), "password"],
    ["a question asking for a password", question("What is the database password?", { kind: "text" }), "password"],
    ["a sign-in code", card("mcp__realm__realm-browser__browser_fill_code", { code: "123456" }), "sign-in"],
    ["a sign-in page to open", question("Sign in to Linear", { kind: "link", url: "https://linear.app/oauth" }, "url"), "sign-in"],
    ["a payment", card("mcp__stripe__create_payment_intent", { amount: 4200 }), "payment"],
    ["a purchase", card("mcp__shop__buy_item", { sku: "x" }), "payment"],
    ["an email sent under their name", card("mcp__gmail__send_message", { to: "a@b.c" }), "under their name"],
    ["a post", card("mcp__x__post_tweet", { text: "hi" }), "under their name"],
    ["a PR comment", card("Bash", { command: "gh pr comment 12 --body 'lgtm'" }), "under their name"],
    ["a push", card("Bash", { command: "git push origin main" }), "under their name"],
    ["something that cannot be taken back", card("mcp__realm__realm-terminal__terminal_write", { text: "ls\n" }), "cannot be taken back"],
    ["an upload to a page", card("mcp__realm__realm-browser__browser_upload", { path: "/a" }), "cannot be taken back"],
    ["a tool nobody has classed", card("mcp__someserver__do_thing", {}), "cannot be taken back"],
    ["an MCP server's form", elicitation({ kind: "server", name: "linear" }, "form"), "MCP server"],
    ["an MCP server's form, through Codex", elicitation({ kind: "server", name: "linear", via: "Codex" }, "form"), "MCP server"],
    ["an agent's MCP form (ACP)", elicitation({ kind: "agent", name: "Gemini", agent: "acp:gemini" }, "form"), "MCP server"],
    ["a server's question, whatever its mode", elicitation({ kind: "server", name: "linear" }, "question"), "MCP server"],
  ];
  for (const [what, c, why] of PERSONS) {
    it(`${what}: refused even to a lead in Full access`, () => {
      const v = leadAnswerable(c, "bypassPermissions");
      expect(v.answerable).toBe(false);
      if (!v.answerable) { expect(v.why).toContain(why); expect(v.theirs).toBe(true); }
    });
  }

  it("a card Realm marked personOnly", () => {
    const { card: c, broker } = brokerCard("browser_act", { personOnly: true });
    const v = leadAnswerable(c, "bypassPermissions", { broker });
    expect(v).toMatchObject({ answerable: false, theirs: true });
  });

  it("an ordinary question is the lead's to answer, in every mode, read-only ones included", () => {
    for (const mode of ["plan", "ask", "default", "acceptEdits", "bypassPermissions"])
      expect(leadAnswerable(question("Which folder should I survey first?"), mode).answerable, mode).toBe(true);
  });
});

// The child's worktree, a folder beside it, and a link inside it that leads out.
const ROOT = tempDir("realm-req-paths-");
const WT = join(ROOT, "wt");
const OUTSIDE = join(ROOT, "outside");
mkdirSync(join(WT, "src"), { recursive: true });
mkdirSync(OUTSIDE);
symlinkSync(OUTSIDE, join(WT, "out"));

describe("leadAnswerable: Accept edits covers edits inside the child's own folder only", () => {
  // THE MUTANT: allow any Edit/Write under Accept edits whatever its path, and every row marked false
  // lets a lead approve a write anywhere on the Mac.
  const ROWS: [string, Card, boolean][] = [
    ["Edit inside", card("Edit", { file_path: join(WT, "src", "a.ts") }), true],
    ["Write of a new file in a new folder inside", card("Write", { file_path: join(WT, "new", "deep", "b.ts") }), true],
    ["NotebookEdit inside", card("NotebookEdit", { notebook_path: join(WT, "n.ipynb") }), true],
    ["Edit climbing out with ..", card("Edit", { file_path: join(WT, "src", "..", "..", "outside", "a.ts") }), false],
    ["Write climbing out with .. through a folder that is not there", card("Write", { file_path: `${WT}/nope/../../outside/a.ts` }), false],
    ["Edit at an absolute path outside", card("Edit", { file_path: "/etc/hosts" }), false],
    ["Write to a sibling that shares the folder's name", card("Write", { file_path: `${WT}-secrets/a.ts` }), false],
    ["Write through a link inside that leads out", card("Write", { file_path: join(WT, "out", "a.ts") }), false],
    ["MultiEdit outside", card("MultiEdit", { file_path: join(OUTSIDE, "a.ts") }), false],
    ["NotebookEdit outside", card("NotebookEdit", { notebook_path: join(OUTSIDE, "n.ipynb") }), false],
    ["Edit at a relative path", card("Edit", { file_path: "a.ts" }), false],
    ["Edit with no path", card("Edit", {}), false],
  ];
  for (const [what, c, answerable] of ROWS) {
    it(what, () => {
      const v = leadAnswerable(c, "acceptEdits", { childCwd: WT });
      expect(v.answerable).toBe(answerable);
      if (!v.answerable) expect(v.theirs).toBe(false);
    });
  }

  it("a relative path is not read against the server's own folder", () => {
    expect(leadAnswerable(card("Edit", { file_path: "a.ts" }), "acceptEdits", { childCwd: process.cwd() }).answerable).toBe(false);
  });

  it("an edit inside, when the child's folder is not known, is not the lead's", () => {
    expect(leadAnswerable(card("Edit", { file_path: join(WT, "a.ts") }), "acceptEdits").answerable).toBe(false);
  });

  it("Full access still answers an edit anywhere, as it would run one itself", () => {
    expect(leadAnswerable(card("Edit", { file_path: "/etc/hosts" }), "bypassPermissions", { childCwd: WT }).answerable).toBe(true);
  });
});

describe("leadAnswerable: never broader than the lead's own mode", () => {
  // The rule: a lead may allow a child's call only when its own mode would have run the same call
  // without asking. THE MUTANT: answer `true` for any tool permission, and every row marked false
  // here lets a child escalate through its lead.
  const ROWS: [string, Card, string, boolean][] = [
    ["Bash, lead asks each time", card("Bash", { command: "ls" }), "default", false],
    ["Bash, lead accepts edits", card("Bash", { command: "ls" }), "acceptEdits", false],
    ["Bash, lead in Full access", card("Bash", { command: "ls" }), "bypassPermissions", true],
    ["Bash rm, lead in Full access (Claude still asks it)", card("Bash", { command: "rm -rf build" }), "bypassPermissions", false],
    ["Edit, lead accepts edits", card("Edit", { file_path: join(WT, "a.ts") }), "acceptEdits", true],
    ["Edit outside the workspace, lead accepts edits", card("Edit", { file_path: "/etc/x" }, { writeRoot: "/etc" }), "acceptEdits", false],
    ["Edit, lead asks each time", card("Edit", { file_path: "a.ts" }), "default", false],
    ["Edit, lead in Plan", card("Edit", { file_path: "a.ts" }), "plan", false],
    ["Edit, lead in Ask", card("Edit", { file_path: "a.ts" }), "ask", false],
    ["Bash, lead in Plan", card("Bash", { command: "ls" }), "plan", false],
    ["a plan to approve, lead accepts edits", card("ExitPlanMode", { plan: "1. do it" }), "acceptEdits", true],
    ["a plan to approve, lead in Plan", card("ExitPlanMode", { plan: "1. do it" }), "plan", false],
    ["a plan to approve, lead in Ask", card("ExitPlanMode", { plan: "1. do it" }), "ask", false],
  ];
  for (const [what, c, mode, answerable] of ROWS) {
    it(what, () => {
      const v = leadAnswerable(c, mode, { childCwd: WT });
      expect(v.answerable).toBe(answerable);
      if (!v.answerable) expect(v.theirs).toBe(false);
    });
  }

  it("a broker card: only a lead in Full access, and only one Full access would not have asked", () => {
    const plain = brokerCard("browser_act");
    expect(leadAnswerable(plain.card, "bypassPermissions", { broker: plain.broker }).answerable).toBe(true);
    expect(leadAnswerable(plain.card, "acceptEdits", { broker: plain.broker }).answerable).toBe(false);
    const asksAnyway = brokerCard("computer_act", { bypassable: false });
    expect(leadAnswerable(asksAnyway.card, "bypassPermissions", { broker: asksAnyway.broker }).answerable).toBe(false);
  });
});

/* ------------------------------------ through the real app ------------------------------------ */

let app: App;
afterEach(async () => { await app?.close(); });

const CHILD = "You are a delegated agent.";
const childAsking = (...steps: FakeScript[number]["emit"]): FakeScript => [{ on: CHILD, emit: [...steps, { kind: "text", text: "FINAL: done" }] }];
const BASH_LS = { kind: "tool" as const, name: "Bash", input: { command: "ls" }, needsPermission: true, result: "a.txt" };
const PAYMENT = { kind: "tool" as const, name: "mcp__stripe__create_payment_intent", input: { amount: 4200 }, needsPermission: true, result: "pi_1", title: "Payment approval" };
const ASK = { kind: "tool" as const, name: "AskUserQuestion", needsPermission: true, result: "answered",
  input: { questions: [{ question: "Which folder first?", header: "Folder", options: [{ label: "src" }, { label: "docs" }], multiSelect: false }] } };

/** `leadsAnswer` is the stored setting; "unset" is a fresh home that never touched it. */
async function boot(script: FakeScript, leadMode: string, leadsAnswer: boolean | "unset" = true) {
  const home = tempDir("realm-req-");
  const fake = new FakeAdapter({ script, delayMs: 5 });
  app = await createApp({
    home, port: 0, adapters: { fake, claude: fake, codex: fake, "acp:gemini": fake },
    agentRun: { fallbackKind: "fake", timeouts: { baseMs: 20_000, perTurnMs: 0, pollMs: 20 } },
    childRequests: { batchMs: 50 },
  });
  const profile = new ProfilesStore(app.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(app.db, home).create({ profileId: profile.id, name: "S", icon: "folder" });
  const lead = app.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: leadMode });
  const settings = new SettingsStore(app.db);
  if (leadsAnswer !== "unset") settings.set(SETTING_LEADS_ANSWER_SUB_AGENTS, leadsAnswer);
  return { ctx: { sessionId: lead.session.id, spaceId: space.id }, settings };
}

const text = (r: CallToolResult): string => r.content.map((c) => (c.type === "text" ? c.text : "")).join("\n");
const handleIn = (r: CallToolResult): string => /(?:Started|Accepted) delegated agent (\S+) \(/.exec(text(r))![1]!;

/** Start one child in Ask each time under the lead, and wait for the card it raises. */
async function childWithCard(ctx: { sessionId: string; spaceId: string }): Promise<{ child: string; card: Card }> {
  const child = handleIn(await app.agentRuns.start(ctx, { goal: "go", constraints: { permissionMode: "default" } }));
  let found: Card | undefined;
  await waitFor(() => {
    const ev = app.sessions.events(child, 0, 500).map((e) => e.event).find((e) => e.type === "permission_request");
    found = ev?.type === "permission_request" ? ev.payload : undefined;
    return found !== undefined;
  });
  return { child, card: found! };
}

const responseOf = (child: string, requestId: string) => {
  const ev = app.sessions.events(child, 0, 500).map((e) => e.event).find((e) => e.type === "permission_response" && e.payload.requestId === requestId);
  return ev?.type === "permission_response" ? ev.payload : undefined;
};

describe("a child's card reaches its lead", () => {
  it("ends the lead's agent_wait early with the card, and the lead's agent_reply answers it, marked as the lead's", async () => {
    const { ctx } = await boot(childAsking(BASH_LS), "bypassPermissions");
    const child = handleIn(await app.agentRuns.start(ctx, { goal: "go", constraints: { permissionMode: "default" } }));
    const waited = text(await app.agentRuns.wait(ctx, { handles: [child], timeoutMs: 15_000 }));
    expect(waited).toContain("waiting on a card you may answer, so this wait returned early");
    expect(waited).toContain("is asking");
    // Woken by the card itself: a lead already listening is not also sent a message about it.
    await new Promise((r) => setTimeout(r, 200));
    expect(app.sessions.events(ctx.sessionId, 0, 500).some((e) => e.event.type === "user_message")).toBe(false);
    const requestId = /requestId: (\S+?)\./.exec(waited)![1]!;
    const replied = await app.childRequests.reply(ctx, { handle: child, requestId, decision: "allow", note: "listing is fine" });
    expect(replied.isError).toBe(false);
    await waitFor(() => responseOf(child, requestId) !== undefined);
    expect(responseOf(child, requestId)).toMatchObject({ decision: "allow", answeredBy: { kind: "lead", sessionId: ctx.sessionId, note: "listing is fine" } });
    const done = text(await app.agentRuns.wait(ctx, { handles: [child], timeoutMs: 15_000 }));
    expect(done).toContain("FINAL: done");
  }, 30_000);

  it("refuses a lead whose own mode would have asked, and leaves the card with the person", async () => {
    // The lead accepts edits; the child asks to run a command. Allowing it would be broader than the
    // lead's own access.
    const { ctx } = await boot(childAsking(BASH_LS), "acceptEdits");
    const { child, card: c } = await childWithCard(ctx);
    const r = await app.childRequests.reply(ctx, { handle: child, requestId: c.requestId, decision: "allow" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("Accept edits");
    expect(responseOf(child, c.requestId)).toBeUndefined();
    expect(text(app.agentRuns.status(ctx))).toContain("waiting on the user for: Allow Bash?");
  }, 30_000);

  it("refuses a payment to a lead in Full access, says why, and the card stays pending", async () => {
    const { ctx } = await boot(childAsking(PAYMENT), "bypassPermissions");
    const { child, card: c } = await childWithCard(ctx);
    const r = await app.childRequests.reply(ctx, { handle: child, requestId: c.requestId, decision: "allow" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("only the user can answer this (payment)");
    expect(responseOf(child, c.requestId)).toBeUndefined();
    expect(app.sessions.get(child).status).toBe("waiting_permission");
  }, 30_000);

  it("wakes an idle lead with one queued message naming the card, and its answers reach the child", async () => {
    const { ctx } = await boot(childAsking(ASK), "default");
    const { child, card: c } = await childWithCard(ctx);
    await waitFor(() => app.sessions.events(ctx.sessionId, 0, 500).some((e) => e.event.type === "user_message" && e.event.payload.text.includes(c.requestId)));
    const told = app.sessions.events(ctx.sessionId, 0, 500).map((e) => e.event).filter((e) => e.type === "user_message" && e.payload.text.includes("is waiting on you"));
    expect(told).toHaveLength(1);
    const r = await app.childRequests.reply(ctx, { handle: child, requestId: c.requestId, answers: { "Which folder first?": "src" } });
    expect(r.isError).toBe(false);
    await waitFor(() => responseOf(child, c.requestId) !== undefined);
    expect(responseOf(child, c.requestId)).toMatchObject({ decision: "allow", answers: { "Which folder first?": "src" }, answeredBy: { kind: "lead" } });
  }, 30_000);

  it("the first answer wins: a lead answering after the person is told who did", async () => {
    const { ctx } = await boot(childAsking(BASH_LS), "bypassPermissions");
    const { child, card: c } = await childWithCard(ctx);
    await app.sessions.respondPermission(child, c.requestId, "deny", undefined, "person");
    await waitFor(() => responseOf(child, c.requestId) !== undefined);
    const r = await app.childRequests.reply(ctx, { handle: child, requestId: c.requestId, decision: "allow" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("already answered by the user");
  }, 30_000);

  it("refuses a session that is not the caller's own sub-agent", async () => {
    const { ctx } = await boot(childAsking(BASH_LS), "bypassPermissions");
    const { child, card: c } = await childWithCard(ctx);
    const other = app.sessions.create({ spaceId: ctx.spaceId, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "bypassPermissions" }).session.id;
    const r = await app.childRequests.reply({ sessionId: other, spaceId: ctx.spaceId }, { handle: child, requestId: c.requestId, decision: "allow" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("not one of your sub-agents");
    expect(responseOf(child, c.requestId)).toBeUndefined();
  }, 30_000);

  it.each<[string, boolean | "unset"]>([["a fresh home, where the setting was never touched", "unset"], ["a stored false", false]])(
    "with Let leads answer their sub-agents off (%s), the lead is not told and cannot answer", async (_name, stored) => {
      const { ctx } = await boot(childAsking(ASK), "bypassPermissions", stored);
      const { child, card: c } = await childWithCard(ctx);
      await new Promise((r) => setTimeout(r, 300));
      expect(app.sessions.events(ctx.sessionId, 0, 500).some((e) => e.event.type === "user_message")).toBe(false);
      const r = await app.childRequests.reply(ctx, { handle: child, requestId: c.requestId, answers: { "Which folder first?": "src" } });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("not turned on");
      expect(responseOf(child, c.requestId)).toBeUndefined();
    }, 30_000);
});
