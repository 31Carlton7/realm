import { describe, expect, it, afterEach } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

/**
 * Checkpoints through the real RPC surface, against a real repository and a real database — the wiring
 * the unit tests cannot see: that `sessions.send` takes a checkpoint before the adapter is handed the
 * message, that a restore refuses while that adapter is still live, and that removing a worktree takes
 * its checkpoint refs out of the MAIN repository's ref store rather than leaving them pinned there.
 */
let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 10_000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, events, close: () => ws.close() };
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
}
function initRepo(dir: string): void {
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  git(dir, "add", "."); git(dir, "commit", "-qm", "init");
}

/** The fake agent answers "go" with one line of text and nothing else — it never touches the disk, so
 *  the test writes the files an agent would, and the checkpoint is the thing under test. "hold" parks
 *  the turn on a permission, which is the one way a fake session can be held mid-turn; "edit" makes
 *  two real edits, for the turn's own measurement. */
const script = [
  { on: "Darken the button", emit: [
    { kind: "tool" as const, name: "Edit", apply: true, input: { file_path: "a.txt", old_string: "two", new_string: "three" }, result: "ok" },
  ] },
  { on: '"file":"src/Hero.tsx","line":42', emit: [
    { kind: "tool" as const, name: "Edit", apply: true, needsPermission: true, input: { file_path: "a.txt", old_string: "one", new_string: "two" }, result: "ok" },
  ] },
  { on: "go", emit: [{ kind: "text" as const, text: "ok" }] },
  { on: "hold", emit: [{ kind: "tool" as const, name: "Bash", input: { command: "make" }, needsPermission: true, result: "made" }] },
  { on: "make deliverables", emit: [
    { kind: "tool" as const, name: "Edit", apply: true, input: { file_path: "a.txt", old_string: "one", new_string: "two" }, result: "ok" },
    { kind: "tool" as const, name: "Write", apply: true, input: { file_path: "notes.pdf", content: "pdf" }, result: "created" },
    { kind: "tool" as const, name: "Bash", input: { command: "render clip.mov" }, needsPermission: true, result: "rendered" },
    { kind: "text" as const, text: "Here are the notes.\n\n```realm-file\n- `a.txt`\nold.png\n```" },
  ] },
  { on: "write a build stamp", emit: [
    { kind: "tool" as const, name: "Write", apply: true, input: { file_path: ".build-stamp", content: "done" }, result: "created" },
  ] },
  { on: "edit", emit: [
    { kind: "tool" as const, name: "Edit", apply: true, input: { file_path: "a.txt", old_string: "one", new_string: "two" }, result: "ok" },
    { kind: "tool" as const, name: "Write", apply: true, input: { file_path: "notes/new.md", content: "# New\n\nhello\n" }, result: "created" },
    { kind: "text" as const, text: "Edited." },
  ] },
];

async function boot() {
  const home = tempDir("realm-cpint-");
  if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
  app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result;
  initRepo(sp.folderPath);
  return { home, c, sp };
}
const envOf = async (c: Any, spaceId: string) => (await c.call("environments.list", { spaceId })).result[0];
/** Poll until `get` answers something, and hand that back — `waitFor` only says that it happened. */
async function until<T>(get: () => Promise<T | null | undefined>): Promise<T> {
  let found: T | null | undefined;
  await waitFor(async () => (found = await get()) != null);
  return found as T;
}

describe("checkpoints over rpc", () => {
  it("takes a checkpoint of the state BEFORE the turn, labelled from the message", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    writeFileSync(join(sp.folderPath, "before.txt"), "existing\n");

    await c.call("sessions.send", { id: session.id, text: "go\nsecond line" });
    const env = await envOf(c, sp.id);
    const list = (await c.call("checkpoints.list", { environmentId: env.id, sessionId: session.id })).result;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ kind: "turn", label: "go", sessionId: session.id, environmentId: env.id });
    // Ordering, not just presence: the capture happens BEFORE the message reaches the adapter, so its
    // broadcast lands ahead of the `user_message` event. A capture moved after the send would record a
    // tree the agent had already started editing.
    const captured = c.events.findIndex((e: Any) => e.event === "checkpoints.changed" && e.payload.environmentId === env.id);
    const sent = c.events.findIndex((e: Any) => e.event === "session.event" && e.payload.event.type === "user_message");
    expect(captured).toBeGreaterThanOrEqual(0);
    expect(captured).toBeLessThan(sent);

    // Captured before the adapter ran, and it holds the file that existed at that moment.
    expect(git(sp.folderPath, "ls-tree", "-r", "--name-only", `${list[0].commitSha}`)).toContain("before.txt");
    c.close();
  });

  it("refuses to restore while a turn is mid-flight, and restores under an agent that is only idle", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hold" });
    const env = await envOf(c, sp.id);
    const cp = (await c.call("checkpoints.list", { environmentId: env.id, sessionId: null })).result[0];
    const request = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "permission_request"));

    writeFileSync(join(sp.folderPath, "agent.txt"), "written by the agent\n");
    const preview = (await c.call("checkpoints.preview", { id: cp.id })).result;
    expect(preview).toMatchObject({ filesChanged: 1, commitsRolledBack: 0, headMovable: true, intact: true, rewindsConversation: false });

    // Parked on a permission is still mid-turn: the call it is asking about could write next.
    const blocked = await c.call("checkpoints.restore", { id: cp.id, acknowledge: { filesChanged: 1, commitsRolledBack: 0 } });
    expect(blocked.ok).toBe(false);
    expect(blocked.error.code).toBe("CHECKPOINT_ENVIRONMENT_BUSY");
    expect(existsSync(join(sp.folderPath, "agent.txt"))).toBe(true);

    // Answered, the turn settles — and the agent stays warm for the next message, writing nothing.
    // That is the moment Undo is for, so it is no longer a refusal.
    await c.call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    const done = await c.call("checkpoints.restore", { id: cp.id, acknowledge: { filesChanged: 1, commitsRolledBack: 0 } });
    expect(done.ok).toBe(true);
    expect(done.result).toMatchObject({ environmentId: env.id, path: sp.folderPath, filesChanged: 1, filesRemoved: 1, conversationRewound: false });
    expect(done.result.undoCheckpointId).not.toBeNull();
    expect(existsSync(join(sp.folderPath, "agent.txt"))).toBe(false);

    // The restore is itself undoable, from the checkpoint it just made.
    const undoPreview = (await c.call("checkpoints.preview", { id: done.result.undoCheckpointId })).result;
    const undone = await c.call("checkpoints.restore", { id: done.result.undoCheckpointId, acknowledge: { filesChanged: undoPreview.filesChanged, commitsRolledBack: undoPreview.commitsRolledBack } });
    expect(undone.ok).toBe(true);
    expect(readFileSync(join(sp.folderPath, "agent.txt"), "utf8")).toBe("written by the agent\n");
    c.close();
  });

  it("measures what a turn changed when it settles, and serves that turn's patch for review", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "edit" });
    const changes = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "turn_changes"));
    const env = await envOf(c, sp.id);
    const cp = (await c.call("checkpoints.list", { environmentId: env.id, sessionId: session.id })).result[0];
    // The settle that closed the run — the last idle before the measurement, not the one the adapter
    // announces when it boots.
    const settle = (await c.call("sessions.events", { id: session.id })).result
      .filter((e: Any) => e.event.type === "status" && e.event.payload.status === "idle" && e.seq < changes.seq).at(-1);
    expect(changes.event.payload).toMatchObject({
      checkpointId: cp.id, settledAt: settle.event.ts, root: git(sp.folderPath, "rev-parse", "--show-toplevel").trim(), totalFiles: 2,
    });
    expect([...changes.event.payload.files].sort((a: Any, b: Any) => a.path.localeCompare(b.path))).toEqual([
      { path: "a.txt", oldPath: null, status: "modified", additions: 1, deletions: 1 },
      { path: "notes/new.md", oldPath: null, status: "added", additions: 3, deletions: 0 },
    ]);
    // After the turn, in the order it was measured: the settle first, then git's account of it.
    expect(changes.seq).toBeGreaterThan(settle.seq);

    const patch = (await c.call("checkpoints.turnDiff", { id: cp.id, afterTree: changes.event.payload.afterTree, path: "a.txt" })).result;
    expect(patch.hunks[0].lines.map((l: Any) => `${l.kind}:${l.text}`)).toEqual(["del:one", "add:two"]);
    c.close();
  });

  it("persists three files from a fake turn in deliverable order and indexes them in Library", async () => {
    const { c, sp } = await boot();
    const root = git(sp.folderPath, "rev-parse", "--show-toplevel").trim();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;

    writeFileSync(join(root, "old.png"), "already present");
    await c.call("sessions.send", { id: session.id, text: "make deliverables" });
    const request = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "permission_request"));
    writeFileSync(join(root, "clip.mov"), "v");
    await c.call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });

    const deliverables = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "turn_deliverables"));
    const settle = (await c.call("sessions.events", { id: session.id })).result
      .filter((e: Any) => e.event.type === "status" && e.event.payload.status === "idle").at(-1);
    expect(deliverables.seq).toBeGreaterThan(settle.seq);
    expect(deliverables.event.payload).toEqual({
      settledAt: settle.event.ts,
      startedAfterSeq: expect.any(Number),
      totalFiles: 3,
      files: [
        { path: join(root, "a.txt"), kind: "document", size: 4, change: "changed", named: true },
        { path: join(root, "clip.mov"), kind: "video", size: 1, change: "made" },
        { path: join(root, "notes.pdf"), kind: "pdf", size: 3, change: "made" },
      ],
    });
    const library = (await c.call("library.artifacts", { sessionId: session.id, kind: "output" })).result.entries;
    const paths = ["a.txt", "clip.mov", "notes.pdf"].map((name) => join(root, name));
    expect(library.map((entry: Any) => entry.path).sort()).toEqual(paths);

    await c.call("sessions.send", { id: session.id, text: "write a build stamp" });
    const skipped = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.seq > deliverables.seq && e.event.type === "turn_deliverables"));
    expect(skipped.event.payload.files).toEqual([]);
    const after = (await c.call("library.artifacts", { sessionId: session.id, kind: "output" })).result.entries;
    expect(after.map((entry: Any) => entry.path).sort()).toEqual(paths);
    c.close();
  });

  it("does not measure a message steered into a turn against the checkpoint of the turn it cut off", async () => {
    // A steered message takes no checkpoint of its own (the agent may be mid-write), so its turn has
    // no "before" — and must not borrow the one in front of the turn it interrupted, which would
    // count that turn's work twice and call it this one's.
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hold" });
    await until(async () => (await c.call("sessions.events", { id: session.id })).result.find((e: Any) => e.event.type === "permission_request"));
    writeFileSync(join(sp.folderPath, "b.txt"), "the first turn's work\n");
    await c.call("sessions.send", { id: session.id, text: "edit", delivery: "steer" });
    await until(async () => (await c.call("sessions.events", { id: session.id })).result.find((e: Any) => e.event.type === "assistant_text"));
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    // Long enough for a second measurement to have landed, if one were coming.
    await new Promise((r) => setTimeout(r, 1_500));
    const measured = (await c.call("sessions.events", { id: session.id })).result.filter((e: Any) => e.event.type === "turn_changes");
    expect(measured).toHaveLength(1);
    expect(measured[0].event.payload.files.map((f: Any) => f.path)).toEqual(["b.txt"]);
    c.close();
  });

  it("finishes measuring a turn a peer's message cut off before that message's turn can write", async () => {
    // The interjection interrupts first, and the turn it stops is measured at that settle — after any
    // wait at the door, so the door is the wrong place to wait. The peer's turn writes only once git
    // has finished looking, or its edits are counted as the turn it cut off.
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { session: peer } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hold" });
    await until(async () => (await c.call("sessions.events", { id: session.id })).result.find((e: Any) => e.event.type === "permission_request"));
    writeFileSync(join(sp.folderPath, "b.txt"), "the first turn's work\n");
    const { interrupted } = await app.sessions.deliverInterjection(session.id, { text: "edit", from: { sessionId: peer.id, title: "Peer" } }, { interruptFirst: true });
    expect(interrupted).toBe(true);
    await until(async () => (await c.call("sessions.events", { id: session.id })).result.find((e: Any) => e.event.type === "assistant_text"));
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    await new Promise((r) => setTimeout(r, 1_500));
    const measured = (await c.call("sessions.events", { id: session.id })).result.filter((e: Any) => e.event.type === "turn_changes");
    expect(measured).toHaveLength(1);
    expect(measured[0].event.payload.files.map((f: Any) => f.path)).toEqual(["b.txt"]);
    c.close();
  });

  it("asks git nothing about a turn that ran no tools", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await c.call("sessions.send", { id: session.id, text: "edit" });
    // Counted once the EDITING turn's measurement is in: the first to land would be the talking turn's,
    // were that one measured too, and a count taken then reads one either way.
    const events = await until(async () => {
      const all = (await c.call("sessions.events", { id: session.id })).result;
      return all.some((e: Any) => e.event.type === "turn_changes" && e.event.payload.totalFiles > 0) ? all : null;
    });
    // One measurement, for the turn that edited — the first turn only talked.
    expect(events.filter((e: Any) => e.event.type === "turn_changes")).toHaveLength(1);
    c.close();
  });

  it("measures the first turn after the agents were stopped, on an engine that says idle as it boots", async () => {
    // The fake, like Codex and the ACP agents, reports `idle` once its process is up. Coming after the
    // stopped engine's `ended`, that is a new process starting, not the turn it is about to run ending.
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "idle");
    await c.call("daemon.stopAgents", {});
    await waitFor(async () => (await c.call("sessions.get", { id: session.id })).result.status === "ended");

    await c.call("sessions.send", { id: session.id, text: "edit" });
    const changes = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "turn_changes"));
    expect(changes.event.payload.totalFiles).toBe(2);
    c.close();
  });

  it("still delivers the message when the checkout is not a git repository", async () => {
    const home = tempDir("realm-cpint-");
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result; // a plain folder
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;

    expect((await c.call("sessions.send", { id: session.id, text: "go" })).ok).toBe(true);
    await waitFor(async () => (await c.call("sessions.events", { id: session.id })).result.some((e: Any) => e.event.type === "assistant_text"));
    const env = await envOf(c, sp.id);
    expect((await c.call("checkpoints.list", { environmentId: env.id, sessionId: null })).result).toEqual([]);
    c.close();
  });

  it("lets Allow always through on a Bash card in a plain folder, and the tool runs", async () => {
    const home = tempDir("realm-cpint-");
    app = await createApp({ home, port: 0, adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
    const c = await client(app.port);
    const p = (await c.call("profiles.create", { name: "W" })).result;
    const sp = (await c.call("spaces.create", { profileId: p.id, name: "S" })).result; // a plain folder
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: session.id, text: "hold" });
    const request = await until(async () => (await c.call("sessions.events", { id: session.id })).result
      .find((e: Any) => e.event.type === "permission_request"));

    // The git side tasks around a card answer "nothing here" for a plain folder instead of failing.
    const diff = await c.call("workspace.diff", { cwd: session.cwd });
    expect(diff).toMatchObject({ ok: true, result: null });

    const answered = await c.call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow_always", scope: "command" });
    expect(answered).toMatchObject({ ok: true });
    await waitFor(async () => (await c.call("sessions.events", { id: session.id })).result
      .some((e: Any) => e.event.type === "tool_result" && JSON.stringify(e.event.payload).includes("made")));
    c.close();
  });

  it("takes a worktree's checkpoint refs out of the main repository when the worktree is removed", async () => {
    const { c, sp } = await boot();
    const worktree = (await c.call("environments.createWorktree", { spaceId: sp.id, title: "side quest" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake", environmentId: worktree.id })).result;
    await c.call("sessions.send", { id: session.id, text: "go" });

    const taken = (await c.call("checkpoints.list", { environmentId: worktree.id, sessionId: null })).result;
    expect(taken).toHaveLength(1);
    // Refs under refs/ are shared across a repository's worktrees, so the ref lives in the MAIN checkout.
    expect(git(sp.folderPath, "for-each-ref", "--format=%(refname)", "refs/realm/")).toContain(taken[0].ref);

    await c.call("sessions.delete", { id: session.id });
    // The repository has no remote, so every commit on the branch counts as unpushed — W2's
    // acknowledgement must carry the numbers git actually reports, not the ones we hoped for.
    const st = (await c.call("environments.worktreeStatus", { id: worktree.id })).result;
    const removed = await c.call("environments.removeWorktree", { id: worktree.id, acknowledge: { dirtyFiles: st.dirtyFiles, unpushedCommits: st.unpushedCommits } });
    expect(removed.error ?? null).toBeNull();

    // The directory and the row are gone; so is every object they were pinning in the user's repository.
    expect(git(sp.folderPath, "for-each-ref", "--format=%(refname)", "refs/realm/").trim()).toBe("");
    expect((await c.call("environments.list", { spaceId: sp.id })).result.map((e: Any) => e.id)).not.toContain(worktree.id);
    c.close();
  });
});

describe("browser design edits", () => {
  it("starts a scoped turn, lists it while waiting, and versions it once when files change", async () => {
    const { c, sp } = await boot();
    try {
      const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
      const { browserId } = (await c.call("browsers.create", { spaceId: sp.id, url: "http://localhost:3000" })).result;
      const env = await envOf(c, sp.id);
      const file = join(sp.folderPath, "a.txt");
      const element = {
        url: "http://localhost:3000", selector: "#trial", parents: ["body", "main"],
        rect: { x: 8, y: 12, w: 80, h: 30 }, text: "Start",
        styles: {
          type: { family: "Inter", size: "15px", weight: "600", leading: "20px", tracking: "0.2px" },
          colour: { ink: "white", fill: "blue" }, spacing: { padding: "4px", margin: "0px" },
          shape: { radius: "8px", border: ["none", "none", "none", "none"] },
        },
        source: { file: "src/Hero.tsx", line: 42, column: null },
      };
      const ask = (prompt: string) => c.call("browsers.designAsk", { browserId, sessionId: session.id, element, prompt });
      const versions = async () => (await c.call("browsers.designVersions", { sessionId: session.id })).result;
      const restore = (direction: string) => c.call("browsers.designRestore", { sessionId: session.id, direction });

      expect(await ask("Make the button round")).toMatchObject({ ok: true });
      const request = await until(async () => (await c.call("sessions.events", { id: session.id })).result
        .find((e: Any) => e.event.type === "permission_request"));
      expect((await c.call("browsers.designRuns", {})).result).toEqual([{
        sessionId: session.id, model: expect.any(String), targetFile: "src/Hero.tsx", elapsedMs: expect.any(Number),
      }]);
      expect(await restore("undo")).toMatchObject({ ok: false, error: { code: "CHECKPOINT_ENVIRONMENT_BUSY" } });

      await c.call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });
      await waitFor(async () => (await versions()).length === 1);
      expect(readFileSync(file, "utf8")).toBe("two\n");
      expect((await c.call("browsers.designRuns", {})).result).toEqual([]);
      const checkpoint = (await c.call("checkpoints.list", { environmentId: env.id, sessionId: session.id })).result;
      expect(checkpoint).toHaveLength(1);
      expect(checkpoint[0]).toMatchObject({ kind: "design" });

      expect(await restore("undo")).toMatchObject({ ok: true, result: { restored: true } });
      expect(readFileSync(file, "utf8")).toBe("one\n");
      expect((await versions())[0].applied).toBe(false);
      expect(await restore("redo")).toMatchObject({ ok: true, result: { restored: true } });
      expect(readFileSync(file, "utf8")).toBe("two\n");
      expect((await versions())[0].applied).toBe(true);

      expect(await ask("Darken the button")).toMatchObject({ ok: true });
      await waitFor(async () => (await versions()).length === 2);
      expect(readFileSync(file, "utf8")).toBe("three\n");
      for (const expected of ["two\n", "one\n"]) {
        expect((await restore("undo")).result.restored).toBe(true);
        expect(readFileSync(file, "utf8")).toBe(expected);
      }
      for (const expected of ["two\n", "three\n"]) {
        expect((await restore("redo")).result.restored).toBe(true);
        expect(readFileSync(file, "utf8")).toBe(expected);
      }

      const beforeNoop = c.events.length;
      expect(await ask("Darken the button again")).toMatchObject({ ok: true });
      await waitFor(() => c.events.slice(beforeNoop).some((e: Any) => e.event === "checkpoints.changed"));
      expect(await versions()).toHaveLength(2);
      expect((await c.call("checkpoints.list", { environmentId: env.id, sessionId: session.id })).result).toHaveLength(2);

      writeFileSync(file, "my unsaved edit\n");
      expect(await restore("undo")).toMatchObject({ ok: false, error: { code: "RESTORE_UNSAFE" } });
      expect(readFileSync(file, "utf8")).toBe("my unsaved edit\n");
      const events = (await c.call("sessions.events", { id: session.id })).result.map((e: Any) => e.event);
      expect(events.filter((event: Any) => event.type === "design_edit")).toEqual([
        expect.objectContaining({ payload: { checkpointId: checkpoint[0].id, label: "Make the button round", element: { name: "Element", selector: "#trial" }, file: "src/Hero.tsx" } }),
        expect.objectContaining({ payload: { checkpointId: expect.any(String), label: "Darken the button", element: { name: "Element", selector: "#trial" }, file: "src/Hero.tsx" } }),
      ]);
      expect(events.find((event: Any) => event.type === "user_message").payload.text).toBe("Make the button round");
    } finally { c.close(); }
  });
});
