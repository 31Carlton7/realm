import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeAdapter } from "@realm/adapters";
import { teammateUsageWindow, type BoardRow, type QueuedPrompt, type Teammate } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { fakeGh, pr, type FakeGh } from "../code-review/fake-gh.test-fakes";
import type { ProviderCallContext } from "../mcp/gateway";
import { ProfilesStore } from "../store/profiles";
import { SpacesStore } from "../store/spaces";
import { waitFor } from "../test-utils";
import { BoardStore } from "./board-store";

/**
 * The team board over the real app, its watcher and a fake `gh`: a request a teammate's session opens
 * gets a row, the row follows GitHub, and only whoever has to act is woken. A new holder on the
 * watcher reads the request at once, which is how these tests move GitHub on without its clock.
 */

let app: App | undefined;
afterEach(async () => { vi.restoreAllMocks(); await app?.close(); app = undefined; });

const ref = { owner: "acme", repo: "widgets", number: 7 };
const URL = "https://github.com/acme/widgets/pull/7";
const sha = (c: string) => c.repeat(40);
const GATHER = 40;

type Checks = "none" | "running" | "failed" | "passed";
const check = (state: Checks) => (state === "none" ? [] : [{
  __typename: "CheckRun", name: "unit tests", workflowName: "CI", startedAt: "2026-12-06T10:00:00Z",
  ...(state === "running" ? { status: "IN_PROGRESS", conclusion: "" } : { status: "COMPLETED", completedAt: "2026-12-06T10:05:00Z", conclusion: state === "failed" ? "FAILURE" : "SUCCESS" }),
}]);
const github = (head: string, checks: Checks, over: { state?: string; mergeable?: string } = {}) => ({ prs: { "acme/widgets#7": pr("acme", "widgets", 7, {
  title: "Faster search", ...(over.state ? { state: over.state } : {}), view: { headRefOid: sha(head), statusCheckRollup: check(checks), ...(over.mergeable ? { mergeable: over.mergeable } : {}) },
}) } });

class Hears extends FakeAdapter {
  readonly sent: string[] = [];
  override start(opts: Parameters<FakeAdapter["start"]>[0]) {
    const h = super.start(opts);
    const send = h.send.bind(h);
    return { ...h, send: (m: Parameters<typeof h.send>[0]) => { this.sent.push(m.text); return send(m); } };
  }
}

async function start(home: string, gh: FakeGh) {
  if (app) { const was = app; app = undefined; await was.close(); }
  const fake = new Hears({ script: [
    { on: "open it", emit: [{ kind: "tool", name: "Bash", input: { command: "gh pr create --fill" }, result: URL }, { kind: "text", text: "Opened." }] },
    { on: "open and hold", emit: [{ kind: "tool", name: "Bash", input: { command: "gh pr create --fill" }, result: URL },
      { kind: "tool", name: "Bash", input: { command: "x" }, needsPermission: true, result: "x" }] },
    { on: "", emit: [{ kind: "text", text: "Done." }] },
  ] });
  app = await createApp({ home, port: 0, adapters: { fake, claude: fake }, agentRun: { fallbackKind: "fake" }, codeReview: { gh: gh.command }, teammates: { boardGatherMs: GATHER } });
  return { server: app, fake };
}

async function boot() {
  const home = tempDir("realm-board-");
  const gh = fakeGh(github("a", "none"));
  const { server, fake } = await start(home, gh);
  const profile = new ProfilesStore(server.db).create({ name: "P", icon: "x", color: "#000" });
  const space = new SpacesStore(server.db, home).create({ profileId: profile.id, name: "Widgets", icon: "folder" });
  const make = (name: string) => server.team.create({ spaceId: space.id, name, brief: `You are ${name}.`, agentKind: "fake" });
  return { home, gh, server, fake, spaceId: space.id, cto: make("CTO"), review: make("Review") };
}

let n = 0;
/** GitHub says `next` now, and Realm has read it. */
async function moves(server: App, gh: FakeGh, next: ReturnType<typeof github>) {
  gh.set(next);
  const holder = `agent:test${++n}`;
  await server.prWatcher.watch(ref, holder);
  server.prWatcher.unwatch(ref, holder);
}
const row = (server: App, spaceId: string) => new BoardStore(server.db).list(spaceId, true)[0]!;
const text = (r: { content: unknown[] }) => (r.content as { text: string }[]).map((c) => c.text).join("\n");
const call = async (server: App, who: Teammate, tool: "team_board" | "team_board_update", args: Record<string, unknown> = {}) => {
  const ctx = { sessionId: who.homeSessionId!, spaceId: who.spaceId } as ProviderCallContext;
  const r = await (tool === "team_board" ? server.board.read(ctx, args) : server.board.update(ctx, args));
  return { text: text(r), isError: r.isError === true };
};
/** Every message that began a turn in a teammate's chat, in order. */
const turns = (server: App, who: Teammate) => server.sessions.events(who.homeSessionId!, 0, 1_000)
  .flatMap(({ event: e }) => (e.type === "user_message" && !e.payload.joined ? [e.payload.text] : []));
const quiet = async (server: App, ...who: Teammate[]) => {
  await new Promise((r) => setTimeout(r, GATHER * 3));
  await waitFor(() => who.every((t) => server.sessions.get(t.homeSessionId!).status === "idle" && server.sessions.queuedFor(t.homeSessionId!).length === 0));
};
const opened = async (server: App, cto: Teammate, spaceId: string) => {
  await server.team.message(cto.id, "open it");
  await waitFor(() => row(server, spaceId)?.headSha === sha("a"));
  await quiet(server, cto);
};
const fyis = async (server: App, who: Teammate) =>
  (await server.rpc.call("sessions.queued", { id: who.homeSessionId }) as { queued: QueuedPrompt[] }).queued.filter((q) => q.fyi).map((q) => q.text);

describe("the board's rows", () => {
  it("one request's life wakes only who acts next: seven messages became four turns", async () => {
    const { server, gh, spaceId, cto, review } = await boot();
    await opened(server, cto, spaceId);
    expect(row(server, spaceId)).toMatchObject({ title: "Faster search", ownerId: cto.id, sessionId: cto.homeSessionId, state: "open", checks: "none" });

    await moves(server, gh, github("a", "running"));
    await moves(server, gh, github("a", "failed"));
    await quiet(server, cto, review);
    expect(turns(server, cto).slice(1)).toEqual([expect.stringContaining('acme/widgets#7 "Faster search" checks failed at aaaaaaa: unit tests.')]);

    await moves(server, gh, github("b", "running"));
    await moves(server, gh, github("b", "passed"));
    await quiet(server, cto, review);
    expect(turns(server, cto)).toHaveLength(2); // nobody is next, so nobody is woken

    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await quiet(server, cto, review);
    expect(turns(server, review)).toEqual([expect.stringContaining("The team board has you next")]);

    await call(server, review, "team_board_update", { pr: 7, verdict: "needs fixes", note: "the empty query crashes" });
    await quiet(server, cto, review);
    expect(row(server, spaceId)).toMatchObject({ next: cto.id, verdict: "needs fixes", verdictHead: sha("b"), verdictBy: "@review" });
    expect(turns(server, cto)[2]).toContain("the empty query crashes");

    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await quiet(server, cto, review);
    await moves(server, gh, github("c", "running"));
    expect((await call(server, cto, "team_board")).text).toContain("checks running at ccccccc · owner @cto · next @review · verdict \"needs fixes\" by @review at bbbbbbb, out of date");
    expect(turns(server, review)).toHaveLength(2);

    await call(server, review, "team_board_update", { pr: 7, verdict: "ready" });
    await moves(server, gh, github("c", "passed"));
    expect((await call(server, cto, "team_board")).text).toContain("ready to merge at ccccccc");
    await moves(server, gh, github("c", "passed", { state: "MERGED" }));
    await quiet(server, cto, review);

    // Today: opened, CI red, fixed, needs fixes, fixed, ready, merged, each a message and a turn. Seven.
    const woken = [cto, review].flatMap((t) => turns(server, t)).filter((t) => t !== "open it");
    expect(woken).toHaveLength(4);
    expect(await fyis(server, cto)).toEqual(['Team board: acme/widgets#7 "Faster search" merged.']);
    expect((await call(server, cto, "team_board")).text).toBe("The board is empty.");
    expect((await call(server, cto, "team_board", { filter: "all" })).text).toContain("merged at ccccccc");
    expect(server.prWatcher.holders(ref)).toEqual([]);
    const [usage] = await server.team.usage({ spaceId, id: cto.id, ...teammateUsageWindow(1, Date.now()) });
    expect(usage!.wakes).toMatchObject({ person: 1, board: 1, teammate: 1 });
  });

  it("is the space's own, and another repository's request with its number is not taken for it", async () => {
    const { server, spaceId, cto } = await boot();
    await opened(server, cto, spaceId);
    const other = new SpacesStore(server.db, tempDir("realm-board-other-")).create({ profileId: new ProfilesStore(server.db).list()[0]!.id, name: "Site", icon: "folder" });
    const ops = server.team.create({ spaceId: other.id, name: "Ops", brief: "Ops.", agentKind: "fake" });
    expect((await call(server, ops, "team_board")).text).toBe("The board is empty.");
    expect(await call(server, ops, "team_board_update", { row: row(server, spaceId).id, note: "x" })).toMatchObject({ isError: true });
    expect(row(server, spaceId).note).toBeNull();
  });
});

describe("who is woken by what Realm sees", () => {
  it("the owner on a conflict, in one turn with the checks that failed beside it, marked as Realm's", async () => {
    const { server, fake, gh, spaceId, cto, review } = await boot();
    await opened(server, cto, spaceId);
    await moves(server, gh, github("a", "failed", { mergeable: "CONFLICTING" }));
    await quiet(server, cto, review);
    expect(turns(server, cto)).toHaveLength(2);
    expect(turns(server, cto)[1]).toMatch(/checks failed at aaaaaaa[\s\S]*conflicts with main/);
    expect(turns(server, review)).toEqual([]);
    expect(fake.sent.at(-1)).toContain("The team board sent this, not the person.");
    expect(server.team.turnOrigin(cto.homeSessionId!)).toBe("Realm's team board");
    expect(server.sessions.personStartedTurn(cto.homeSessionId!)).toBe(false);
  });

  it("whoever is next when the checks pass", async () => {
    const { server, gh, spaceId, cto, review } = await boot();
    await opened(server, cto, spaceId);
    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await quiet(server, review);
    await moves(server, gh, github("a", "passed"));
    await quiet(server, cto, review);
    expect(turns(server, review)).toHaveLength(2);
    expect(turns(server, review)[1]).toContain("every check passed at aaaaaaa");
    expect(turns(server, cto)).toEqual(["open it"]);
  });

  const holding = async (server: App, cto: Teammate, spaceId: string) => {
    await server.team.message(cto.id, "open and hold");
    await waitFor(() => row(server, spaceId)?.headSha === sha("a") && server.sessions.get(cto.homeSessionId!).status === "waiting_permission");
  };
  /** Nothing waits for the teammate's running turn, and then that turn ends. */
  const ends = async (server: App, cto: Teammate) => {
    await new Promise((r) => setTimeout(r, GATHER * 3));
    expect(server.sessions.queuedFor(cto.homeSessionId!)).toEqual([]);
    const requestId = server.sessions.events(cto.homeSessionId!, 0, 1_000).flatMap(({ event: e }) => (e.type === "permission_request" ? [e.payload.requestId] : [])).at(-1)!;
    await server.sessions.respondPermission(cto.homeSessionId!, requestId, "allow");
    await quiet(server, cto);
  };

  it("the owner once its session that opened the request ends its turn, when the checks still fail", async () => {
    const { server, gh, spaceId, cto } = await boot();
    await holding(server, cto, spaceId);
    await moves(server, gh, github("a", "failed"));
    await ends(server, cto);
    await waitFor(() => turns(server, cto).length === 2);
    expect(turns(server, cto)[1]).toContain("checks failed at aaaaaaa");
    await moves(server, gh, github("a", "failed"));
    await quiet(server, cto);
    expect(turns(server, cto)).toHaveLength(2);
  });

  it("nobody when that session pushed again before its turn ended", async () => {
    const { server, gh, spaceId, cto } = await boot();
    await holding(server, cto, spaceId);
    await moves(server, gh, github("a", "failed"));
    gh.set(github("b", "running")); // which the board has not read
    await ends(server, cto);
    await waitFor(() => row(server, spaceId).headSha === sha("b"));
    await quiet(server, cto);
    expect(turns(server, cto)).toEqual(["open and hold"]);
  });

  it("the opener's own teammate when it is next and the checks pass, once its turn ends", async () => {
    const { server, gh, spaceId, cto } = await boot();
    await holding(server, cto, spaceId);
    await call(server, cto, "team_board_update", { pr: 7, next: "cto" });
    await moves(server, gh, github("a", "passed"));
    await ends(server, cto);
    await waitFor(() => turns(server, cto).length === 2);
    expect(turns(server, cto)[1]).toContain("every check passed at aaaaaaa");
  });

  it("not whoever is next while the branch conflicts, and then when it is clear", async () => {
    const { server, gh, spaceId, cto, review } = await boot();
    await opened(server, cto, spaceId);
    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await quiet(server, review);
    await moves(server, gh, github("a", "passed", { mergeable: "CONFLICTING" }));
    await quiet(server, cto, review);
    expect(turns(server, review)).toHaveLength(1);
    expect(turns(server, cto)).toHaveLength(2);
    await moves(server, gh, github("b", "passed"));
    await quiet(server, cto, review);
    expect(turns(server, review)).toHaveLength(2);
    expect(turns(server, review)[1]).toContain("every check passed at bbbbbbb");
  });

  it("not somebody handed a request whose checks had passed a second time, for the same head", async () => {
    const { server, gh, spaceId, cto, review } = await boot();
    await holding(server, cto, spaceId);
    await call(server, cto, "team_board_update", { pr: 7, next: "cto" });
    await moves(server, gh, github("a", "passed")); // owed to @cto, who is at work and hands it on
    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await moves(server, gh, github("a", "passed"));
    await quiet(server, review);
    expect(turns(server, review)).toEqual([expect.stringContaining("The team board has you next")]);
  });

  it("asks what is known after a second failed round, and starts over once the checks pass", async () => {
    const { server, gh, spaceId, cto } = await boot();
    await opened(server, cto, spaceId);
    for (const [head, checks] of [["a", "failed"], ["b", "failed"], ["c", "passed"], ["d", "failed"]] as const) {
      await moves(server, gh, github(head, checks));
      await quiet(server, cto);
    }
    const asks = turns(server, cto).slice(1).map((t) => t.includes("Before another push"));
    expect(asks).toEqual([false, true, false]);
  });

  it("nobody again after a restart for what was told, and the owner for what happened while Realm was closed", async () => {
    const { home, server, gh, spaceId, cto } = await boot();
    await opened(server, cto, spaceId);
    await moves(server, gh, github("a", "failed"));
    await quiet(server, cto);
    expect(turns(server, cto)).toHaveLength(2);

    // The failed job is running again as Realm comes back, and fails again at the same head.
    gh.set(github("a", "running"));
    const { server: next } = await start(home, gh);
    await waitFor(() => row(next, spaceId).checks === "running");
    await moves(next, gh, github("a", "failed"));
    await quiet(next, cto);
    expect(turns(next, cto)).toHaveLength(2);

    gh.set(github("b", "failed"));
    const { server: third } = await start(home, gh);
    await waitFor(() => row(third, spaceId).headSha === sha("b"));
    await quiet(third, cto);
    await waitFor(() => turns(third, cto).length === 3);
    expect(turns(third, cto)[2]).toMatch(/checks failed at bbbbbbb.*That is 2 failed CI rounds in a row/);
  });

  it("whoever is next for checks that passed while Realm was closed, and nobody for a request that came to the board failed", async () => {
    const { home, server, gh, spaceId, cto, review } = await boot();
    gh.set(github("a", "failed"));
    await opened(server, cto, spaceId);
    await moves(server, gh, github("a", "failed"));
    await quiet(server, cto);
    expect(row(server, spaceId).checks).toBe("failed");
    expect(turns(server, cto)).toEqual(["open it"]);
    await call(server, cto, "team_board_update", { pr: 7, next: "review" });
    await quiet(server, review);

    gh.set(github("b", "passed"));
    const { server: next } = await start(home, gh);
    await waitFor(() => turns(next, review).length === 2);
    expect(turns(next, review)[1]).toContain("every check passed at bbbbbbb");
  });

  it("makes no notification for the person", async () => {
    const { server, gh, spaceId, cto } = await boot();
    await opened(server, cto, spaceId);
    const board = server.prWatcher.holders(ref);
    expect(board).toEqual([`board:${row(server, spaceId).id}`]);
    await moves(server, gh, github("a", "failed"));
    await quiet(server, cto);
    expect(server.db.prepare("SELECT count(*) AS n FROM notifications WHERE title LIKE '%failed on #7'").get()).toEqual({ n: 0 });
  });
});

describe("team_board_update", () => {
  it("adds work without a pull request, wakes who it names, and wakes nobody for the same call again", async () => {
    const { server, spaceId, cto, review } = await boot();
    const added = await call(server, cto, "team_board_update", { title: "Write the release notes", next: "@review", note: "from the changelog" });
    expect(added.text).toContain('"Write the release notes" · open · owner @cto · next @review · note: from the changelog');
    await quiet(server, review);
    expect(turns(server, review)).toHaveLength(1);
    const { id } = row(server, spaceId);
    expect((await call(server, cto, "team_board_update", { row: id, next: "review" })).text).toContain("Nobody was woken");
    await quiet(server, review);
    expect(turns(server, review)).toHaveLength(1);

    expect((await call(server, review, "team_board", { filter: "next" })).text).toContain("release notes");
    expect((await call(server, review, "team_board", { filter: "mine" })).text).toBe("You own nothing open on the board.");
    await call(server, review, "team_board_update", { row: id, next: "person" });
    expect((await call(server, cto, "team_board")).text).toContain("next the person");
    await call(server, review, "team_board_update", { row: id, done: true });
    expect((await call(server, cto, "team_board")).text).toBe("The board is empty.");
    await quiet(server, cto, review);
    expect(turns(server, cto)).toEqual([]);
  });

  it("pins a verdict to the commit it names, and a push makes it out of date", async () => {
    const { server, gh, spaceId, cto, review } = await boot();
    await opened(server, cto, spaceId);
    await moves(server, gh, github("b", "passed"));
    const r = await call(server, review, "team_board_update", { pr: URL, verdict: "ready", head: "aaaaaaaa" });
    expect(r.text).toContain('verdict "ready" by @review at aaaaaaa, out of date');
    expect(r.text).toContain("checks passed at bbbbbbb");
    expect((await call(server, review, "team_board_update", { pr: "acme/widgets#7", verdict: "ready" })).text).toContain("ready to merge at bbbbbbb");
  });

  it("changes nothing when it names somebody who is not here", async () => {
    const { server, spaceId, cto } = await boot();
    const r = await call(server, cto, "team_board_update", { title: "New work", next: "nobody-here" });
    expect(r).toMatchObject({ isError: true, text: expect.stringContaining("Teammates here: @cto, @review") });
    expect(row(server, spaceId)).toBeUndefined();
  });
});

describe("teams.board", () => {
  const read = (server: App, spaceId: string) => server.rpc.call("teams.board", { spaceId }) as Promise<BoardRow[]>;

  it("answers one space's rows, and says so in every window when one is added or changed", async () => {
    const { server, spaceId, cto, review, home } = await boot();
    const other = new SpacesStore(server.db, home).create({ profileId: new ProfilesStore(server.db).list()[0]!.id, name: "Other", icon: "folder" });
    const said = vi.spyOn(server.rpc, "broadcast");
    const changes = () => said.mock.calls.filter(([e]) => e === "teams.board.changed").map(([, p]) => p);

    await call(server, cto, "team_board_update", { title: "Write the plan" });
    expect(changes()).toEqual([{ spaceId }]);
    expect(await read(server, spaceId)).toMatchObject([{ title: "Write the plan", ownerId: cto.id, sessionId: cto.homeSessionId, state: "open" }]);
    expect(await read(server, other.id)).toEqual([]);

    await call(server, review, "team_board_update", { row: 1, done: true });
    expect(changes()).toHaveLength(2);
    expect(await read(server, spaceId)).toMatchObject([{ state: "done" }]);
    // Said again and nothing moved: no window reads it again.
    await call(server, review, "team_board_update", { row: 1, done: true });
    expect(changes()).toHaveLength(2);
    await expect(read(server, "01ARZ3NDEKTSV4RRFFQ69G5FAV")).rejects.toThrow(/space/);
  });
});
