import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { createApp, type App } from "../app";
import { EnvironmentsStore } from "../store/environments";
import { waitFor } from "../test-utils";

/**
 * The turn-media sweep through the real RPC surface and a real database: a picture a shell command made
 * in a folder that is not the session's own reaches the session's files in the Library, by way of a
 * `files_made` event the server writes at the settle.
 */
let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 10_000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

/** The deck folder lives outside every space, as the Versed deck did for the Realm-space session that made it.
 *  Resolved, because the sweep reports `/var/…` as `/private/var/…`. */
const scratch = realpathSync(tempDir("realm-tmint-"));
const decks = join(scratch, "other-space/decks");
const shared = join(scratch, "shared/decks");
/** A folder two sessions in different spaces both reach: one writes screenshots into a folder of its own
 *  under it, the other only names the parent (#1259). */
const tmpRoot = join(scratch, "tmp");
const shots = join(tmpRoot, "shots-a1b2");
/** A folder two sessions in different spaces both name, one rendering into it and one listing it (#1274). */
const tied = join(scratch, "tied/renders");
/** The same folder by its Data-volume name, which `realpath` does not fold into the short one. */
const firmlinked = join("/System/Volumes/Data", scratch, "firm");

/** "make" names the deck folder from a shell command and parks on its permission, which is the one way
 *  a fake turn can be held open while the test writes the picture the command would have; "talk" runs
 *  no tool at all; "write" indexes a picture through a Write call of its own. */
const script: { on: string; emit: Any[] }[] = [
  { on: "make", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `cd ${decks} && node compose.mjs deck v1` }, needsPermission: true, result: "made" }] },
  { on: "talk", emit: [{ kind: "text" as const, text: "ok" }] },
  { on: "share", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `ls ${shared}` }, needsPermission: true, result: "made" }] },
  { on: "loop", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `mkdir -p ${shots} && for i in 1 2 3; do screencapture -x ${shots}/$i.png; done` }, needsPermission: true, result: "ok" }] },
  { on: "peek", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `ls ${tmpRoot}` }, needsPermission: true, result: "shots-a1b2" }] },
  { on: "volume-save", emit: [{ kind: "tool" as const, name: "Write", input: { file_path: join(scratch, "firm/sub/claimed.png"), content: "x" }, needsPermission: true, result: "ok" }] },
  { on: "volume-list", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `ls ${firmlinked}` }, needsPermission: true, result: "sub" }] },
  { on: "render-tied", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `node render.mjs --out ${tied}` }, needsPermission: true, result: "ok" }] },
  { on: "list-tied", emit: [{ kind: "tool" as const, name: "Bash", input: { command: `ls ${tied}` }, needsPermission: true, result: "" }] },
  { on: "render-here", emit: [{ kind: "tool" as const, name: "Bash", input: { command: "node render.mjs" }, needsPermission: true, result: "ok" }] },
  { on: "ls-here", emit: [{ kind: "tool" as const, name: "Bash", input: { command: "ls && file chart-two.png" }, needsPermission: true, result: "chart-two.png" }] },
  { on: "file-here", emit: [{ kind: "tool" as const, name: "Bash", input: { command: "file chart-two.png" }, needsPermission: true, result: "PNG image data" }] },
  { on: "shot-here", emit: [{ kind: "tool" as const, name: "mcp__realm__realm-simulator__simulator_screenshot", input: { simulatorId: "s", save: true }, needsPermission: true, result: "saved" }] },
  { on: "chart-here", emit: [{ kind: "tool" as const, name: "mcp__charts__render_chart", input: { title: "Q3" }, needsPermission: true, result: "ok" }] },
  { on: "write", emit: [{ kind: "tool" as const, name: "Write", input: { file_path: join(shared, "sub/claimed.png"), content: "x" }, needsPermission: true, result: "ok" }] },
];

async function boot() {
  const home = tempDir("realm-tmint-home-");
  if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
  app = await createApp({ home, port: 0, userHome: tempDir("realm-tmint-user-"), adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "Realm" })).result;
  return { c, sp };
}

const eventsOf = async (c: Any, id: string): Promise<Any[]> => (await c.call("sessions.events", { id })).result;
/** Idle, and done measuring the turn: its `files_made` and `turn_deliverables` are written after the settle. */
const idle = async (c: Any, id: string) => {
  await waitFor(async () => (await c.call("sessions.get", { id })).result.status === "idle");
  await (app.sessions as unknown as { measuring: Map<string, Promise<void>> }).measuring.get(id);
};
/** Hold the turn on its permission, run `during` while it is open, then let it settle. */
async function heldTurn(c: Any, id: string, text: string, during: () => void): Promise<void> {
  await c.call("sessions.send", { id, text });
  let request: Any;
  await waitFor(async () => (request = (await eventsOf(c, id)).find((e) => e.event.type === "permission_request")) != null);
  during();
  await c.call("sessions.respondPermission", { id, requestId: request.event.payload.requestId, decision: "allow" });
  await idle(c, id);
}
const answered = new Set<string>();
/** Start a turn and wait for it to park on its permission; returns the request to answer later. */
async function openTurn(c: Any, id: string, text: string): Promise<Any> {
  await c.call("sessions.send", { id, text });
  let request: Any;
  await waitFor(async () => (request = (await eventsOf(c, id)).find((e) => e.event.type === "permission_request" && !answered.has(e.event.payload.requestId))) != null);
  answered.add(request.event.payload.requestId);
  return request;
}
const filesOf = async (c: Any, sessionId: string) =>
  (await c.call("library.artifacts", { sessionId, perFile: true })).result.entries.map((e: Any) => e.name).sort();

describe("the media a turn left on disk", () => {
  it("lists a picture a shell command made in a folder outside the session's own, once the turn settles", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await heldTurn(c, session.id, "make", () => {
      mkdirSync(join(decks, "deck/v1"), { recursive: true });
      writeFileSync(join(decks, "deck/v1/01.png"), "png");
    });
    // THE mutants: no recordTurnMedia at the settle; and the old `toolTurns.delete(id) && fronting`
    // shape, which never measures this space — its folder is not a git repository.
    await waitFor(async () => (await eventsOf(c, session.id)).some((e) => e.event.type === "files_made"));
    const made = (await eventsOf(c, session.id)).filter((e) => e.event.type === "files_made");
    expect(made).toHaveLength(1);
    expect(made[0].event.payload).toMatchObject({ files: [{ path: join(decks, "deck/v1/01.png"), size: 3 }], totalFiles: 1 });
    expect(await filesOf(c, session.id)).toEqual(["01.png"]);
    c.close();
  });

  it("does not look after a turn that ran no tool", async () => {
    const { c, sp } = await boot();
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    writeFileSync(join(sp.folderPath, "fresh.png"), "png");
    await c.call("sessions.send", { id: session.id, text: "talk" });
    await idle(c, session.id);
    await new Promise((r) => setTimeout(r, 100));
    // THE mutant: sweeping on every settle, which would claim this picture for a turn of prose.
    expect((await eventsOf(c, session.id)).filter((e) => e.event.type === "files_made")).toEqual([]);
    c.close();
  });

  it("leaves a picture to the session that already indexed it, and to the turn's own Write", async () => {
    const { c, sp } = await boot();
    const { session: writer } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { session: looker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    await c.call("sessions.send", { id: looker.id, text: "share" });
    let request: Any;
    await waitFor(async () => (request = (await eventsOf(c, looker.id)).find((e) => e.event.type === "permission_request")) != null);
    // While the looker's turn is open, the writer writes a picture through Write, which indexes it.
    // (In a folder of its own under the shared one, so the writer's sweep never reaches mine.png.)
    await heldTurn(c, writer.id, "write", () => {
      mkdirSync(join(shared, "sub"), { recursive: true });
      writeFileSync(join(shared, "sub/claimed.png"), "png");
    });
    // Clear of the writer's Write: a file dated inside it could be the writer's, and goes on no card. Linux
    // dates a file up to a clock tick behind Date.now, so one written a millisecond later can be.
    await new Promise((r) => setTimeout(r, 20));
    writeFileSync(join(shared, "mine.png"), "png");
    await c.call("sessions.respondPermission", { id: looker.id, requestId: request.event.payload.requestId, decision: "allow" });
    await idle(c, looker.id);
    await waitFor(async () => (await eventsOf(c, looker.id)).some((e) => e.event.type === "files_made"));
    const made = (await eventsOf(c, looker.id)).find((e) => e.event.type === "files_made");
    // THE mutant: no cross-session dedupe — the looker would list claimed.png as its own too.
    expect(made.event.payload.files.map((f: Any) => f.path)).toEqual([join(shared, "mine.png")]);
    // The writer's own sweep skips what its Write already indexed, so it writes no files_made at all.
    await new Promise((r) => setTimeout(r, 100));
    expect((await eventsOf(c, writer.id)).filter((e) => e.event.type === "files_made")).toEqual([]);
    expect(await filesOf(c, writer.id)).toEqual(["claimed.png"]);
    c.close();
  });

  it("leaves out pictures another space's session is still writing into a folder this turn only named (#1259)", async () => {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const { session: writer } = (await c.call("sessions.create", { spaceId: other.id, agentKind: "fake" })).result;
    const { session: looker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    // The writer's turn opens first and is still running when the looker's settles: none of its
    // screenshots is indexed anywhere yet, so the old "another session indexed it" check had nothing to match.
    const writing = await openTurn(c, writer.id, "loop");
    const peeking = await openTurn(c, looker.id, "peek");
    mkdirSync(shots, { recursive: true });
    for (const n of [1, 2, 3]) writeFileSync(join(shots, `${n}.png`), "png");
    await c.call("sessions.respondPermission", { id: looker.id, requestId: peeking.event.payload.requestId, decision: "allow" });
    await idle(c, looker.id);
    await new Promise((r) => setTimeout(r, 300));
    // THE mutant: no look at other sessions' turns in flight; the looker lists 1.png..3.png as its own.
    expect((await eventsOf(c, looker.id)).filter((e) => e.event.type === "files_made")).toEqual([]);
    expect((await eventsOf(c, looker.id)).find((e) => e.event.type === "turn_deliverables")?.event.payload.files ?? []).toEqual([]);
    expect(await filesOf(c, looker.id)).toEqual([]);
    await c.call("sessions.respondPermission", { id: writer.id, requestId: writing.event.payload.requestId, decision: "allow" });
    await idle(c, writer.id);
    // The writer named the screenshots' own folder, closer than the looker's parent: they are its.
    await waitFor(async () => (await eventsOf(c, writer.id)).some((e) => e.event.type === "files_made"));
    expect(await filesOf(c, writer.id)).toEqual(["1.png", "2.png", "3.png"]);
    c.close();
  });

  /** A writer whose own command names each screenshot, and a session beside it that only looks at
   *  their folder (`look`), both turns open while the files appear. Returns what each one listed. */
  async function writerBesideLooker(name: string, look: (shots: string) => Any) {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const { session: writer } = (await c.call("sessions.create", { spaceId: other.id, agentKind: "fake" })).result;
    const { session: looker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const dir = join(scratch, name, "shots");
    script.push({ on: `shoot-${name}`, emit: [{ kind: "tool", name: "Bash", input: { command: `mkdir -p ${dir} && screencapture -x ${dir}/1.png && screencapture -x ${dir}/2.png` }, needsPermission: true, result: "ok" }] });
    script.push({ on: `glance-${name}`, emit: [{ kind: "tool", needsPermission: true, ...look(dir) }] });
    const writing = await openTurn(c, writer.id, `shoot-${name}`);
    const looking = await openTurn(c, looker.id, `glance-${name}`);
    mkdirSync(dir, { recursive: true });
    for (const n of [1, 2]) writeFileSync(join(dir, `${n}.png`), "png");
    await c.call("sessions.respondPermission", { id: looker.id, requestId: looking.event.payload.requestId, decision: "allow" });
    await idle(c, looker.id);
    await c.call("sessions.respondPermission", { id: writer.id, requestId: writing.event.payload.requestId, decision: "allow" });
    await idle(c, writer.id);
    await new Promise((r) => setTimeout(r, 300));
    const madeBy = async (id: string) => (await eventsOf(c, id)).filter((e) => e.event.type === "files_made").flatMap((e) => e.event.payload.files.map((f: Any) => f.path));
    const made = { writer: await madeBy(writer.id), looker: await madeBy(looker.id), dir };
    c.close();
    return made;
  }

  // THE mutant for all three: a tie with another turn's folder drops the file even from the turn whose
  // own command named it, so the session taking the screenshots shows none.
  it("keeps a writer's screenshots when another session lists their folder mid-turn", async () => {
    const made = await writerBesideLooker("ls", (dir) => ({ name: "Bash", input: { command: `ls ${dir}` }, result: "1.png\n2.png" }));
    expect(made.writer.sort()).toEqual([join(made.dir, "1.png"), join(made.dir, "2.png")]);
    expect(made.looker).toEqual([]);
  });

  it("keeps a writer's screenshots when another session's find prints them", async () => {
    const made = await writerBesideLooker("find", (dir) => ({
      name: "Bash", input: { command: `find ${join(dir, "..")} -name '*.png'` }, result: `${join(dir, "1.png")}\n${join(dir, "2.png")}`,
    }));
    expect(made.writer.sort()).toEqual([join(made.dir, "1.png"), join(made.dir, "2.png")]);
    expect(made.looker).toEqual([]);
  });

  it("keeps a sub-agent's screenshots when its coordinator named their folder in agent_start", async () => {
    const made = await writerBesideLooker("coord", (dir) => ({
      name: "mcp__realm__realm-agent__agent_start", input: { goal: `Take two screenshots into ${dir}/ and report back.` }, result: "started",
    }));
    expect(made.writer.sort()).toEqual([join(made.dir, "1.png"), join(made.dir, "2.png")]);
    expect(made.looker).toEqual([]);
  });

  it("gives a file two turns name the same folder for to the one whose command was running when it was written (#1274)", async () => {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const { session: maker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { session: lister } = (await c.call("sessions.create", { spaceId: other.id, agentKind: "fake" })).result;
    mkdirSync(tied, { recursive: true });
    const rendering = await openTurn(c, maker.id, "render-tied");
    const listing = await openTurn(c, lister.id, "list-tied");
    await c.call("sessions.respondPermission", { id: lister.id, requestId: listing.event.payload.requestId, decision: "allow" });
    await idle(c, lister.id);
    await new Promise((r) => setTimeout(r, 50));
    writeFileSync(join(tied, "chart.png"), "png");
    await c.call("sessions.respondPermission", { id: maker.id, requestId: rendering.event.payload.requestId, decision: "allow" });
    await idle(c, maker.id);
    // THE mutant: the turn's own writes not handed to the tie-break, so the file is on neither card again.
    await waitFor(async () => (await eventsOf(c, maker.id)).some((e) => e.event.type === "files_made"));
    expect(await filesOf(c, maker.id)).toEqual(["chart.png"]);
    expect(await filesOf(c, lister.id)).toEqual([]);
    c.close();
  });

  // Two sessions in one space, both working in its folder: the maker writes a picture there and the
  // reader only looks at it, by a bare name or by a Read of its absolute path. Whichever turn settles
  // first, the picture is the maker's (#1277).
  for (const read of ["ls-here", "file-here", "read-here"]) {
    for (const readerFirst of [true, false]) {
      it(`gives a picture in a shared space folder to the session that made it, not one that read it (${read}, ${readerFirst ? "reader" : "maker"} settles first)`, async () => {
        const { c, sp } = await boot();
        const { session: maker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
        const { session: reader } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
        const rendering = await openTurn(c, maker.id, "render-here");
        writeFileSync(join(sp.folderPath, "chart-two.png"), "png");
        const text = read === "read-here" ? `read-here-${readerFirst ? "a" : "b"}` : read;
        if (read === "read-here") {
          script.push({ on: text, emit: [{ kind: "tool", name: "Read", input: { file_path: join(realpathSync(sp.folderPath), "chart-two.png") }, needsPermission: true, result: "" }] });
        }
        const reading = await openTurn(c, reader.id, text);
        const settle = async (id: string, request: Any) => {
          await c.call("sessions.respondPermission", { id, requestId: request.event.payload.requestId, decision: "allow" });
          await idle(c, id);
        };
        // THE mutant: files under a session's own folder kept without asking who else reaches them;
        // the reader settling first takes the maker's picture.
        if (readerFirst) { await settle(reader.id, reading); await settle(maker.id, rendering); }
        else { await settle(maker.id, rendering); await settle(reader.id, reading); }
        await waitFor(async () => (await eventsOf(c, maker.id)).some((e) => e.event.type === "files_made"));
        await new Promise((r) => setTimeout(r, 100));
        expect(await filesOf(c, maker.id)).toEqual(["chart-two.png"]);
        expect(await filesOf(c, reader.id)).toEqual([]);
        c.close();
      });
    }
  }

  // The maker saves the picture with one of Realm's own tools, or with one Realm does not know, and
  // never names it; the reader only lists the folder. A known writer keeps its picture; an unknown
  // one leaves it on no card, even when the reader's `ls` was running as it landed.
  for (const { make, readerEarly, maker: makerFiles } of [
    { make: "shot-here", readerEarly: false, maker: ["chart-two.png"] },
    { make: "chart-here", readerEarly: true, maker: [] },
  ]) {
    for (const readerFirst of [true, false]) {
      it(`does not give the reader a picture the maker saved with ${make === "shot-here" ? "a Realm screenshot" : "a tool Realm does not know"} (${readerFirst ? "reader" : "maker"} settles first)`, async () => {
        const { c, sp } = await boot();
        const { session: maker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
        const { session: reader } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
        const making = await openTurn(c, maker.id, make);
        const reading = readerEarly ? await openTurn(c, reader.id, "ls-here") : null;
        writeFileSync(join(sp.folderPath, "chart-two.png"), "png");
        const read = reading ?? await openTurn(c, reader.id, "ls-here");
        const settle = async (id: string, request: Any) => {
          await c.call("sessions.respondPermission", { id, requestId: request.event.payload.requestId, decision: "allow" });
          await idle(c, id);
        };
        // THE mutants: only shell and edit tools counted as writers, so the screenshot is a tie no one
        // wins; and an unknown tool taken as a reader, so the reader's `ls` takes the chart.
        if (readerFirst) { await settle(reader.id, read); await settle(maker.id, making); }
        else { await settle(maker.id, making); await settle(reader.id, read); }
        if (makerFiles.length > 0) await waitFor(async () => (await eventsOf(c, maker.id)).some((e) => e.event.type === "files_made"));
        await new Promise((r) => setTimeout(r, 300));
        expect(await filesOf(c, maker.id)).toEqual(makerFiles);
        expect(await filesOf(c, reader.id)).toEqual([]);
        c.close();
      });
    }
  }

  it.runIf(process.platform === "darwin")("matches another session's indexed picture when this turn named its folder by the Data volume's path (#1259)", async () => {
    const { c, sp } = await boot();
    const { session: writer } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { session: looker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const peeking = await openTurn(c, looker.id, "volume-list");
    await heldTurn(c, writer.id, "volume-save", () => {
      mkdirSync(join(scratch, "firm/sub"), { recursive: true });
      writeFileSync(join(scratch, "firm/sub/claimed.png"), "png");
    });
    await c.call("sessions.respondPermission", { id: looker.id, requestId: peeking.event.payload.requestId, decision: "allow" });
    await idle(c, looker.id);
    await new Promise((r) => setTimeout(r, 300));
    // `realpath` keeps /System/Volumes/Data/… as it is, so the writer's indexed path never matched.
    expect((await eventsOf(c, looker.id)).filter((e) => e.event.type === "files_made")).toEqual([]);
    c.close();
  });

  it("still lists a render in another space's folder while a session elsewhere is mid-turn", async () => {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const { session: busy } = (await c.call("sessions.create", { spaceId: other.id, agentKind: "fake" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const busyTurn = await openTurn(c, busy.id, "loop");
    // THE mutant: dropping every named folder's files whenever any other turn is running.
    await heldTurn(c, session.id, "make", () => {
      mkdirSync(join(decks, "deck/v2"), { recursive: true });
      writeFileSync(join(decks, "deck/v2/01.png"), "png");
    });
    await waitFor(async () => (await eventsOf(c, session.id)).some((e) => e.event.type === "files_made"));
    const made = (await eventsOf(c, session.id)).find((e) => e.event.type === "files_made");
    expect(made.event.payload.files.map((f: Any) => f.path)).toContain(join(decks, "deck/v2/01.png"));
    await c.call("sessions.respondPermission", { id: busy.id, requestId: busyTurn.event.payload.requestId, decision: "allow" });
    await idle(c, busy.id);
    c.close();
  });

  it.runIf(process.platform === "darwin")("leaves a picture in the shared space folder to the session that wrote it by the Data volume's path", async () => {
    const { c, sp } = await boot();
    const { session: writer } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const { session: looker } = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const folder = realpathSync(sp.folderPath);
    script.push({ on: "space-save", emit: [{ kind: "tool", name: "Write", input: { file_path: join("/System/Volumes/Data", folder, "theirs.png"), content: "x" }, needsPermission: true, result: "ok" }] });
    script.push({ on: "space-list", emit: [{ kind: "tool", name: "Bash", input: { command: `ls ${folder}` }, needsPermission: true, result: "" }] });
    const peeking = await openTurn(c, looker.id, "space-list");
    await heldTurn(c, writer.id, "space-save", () => writeFileSync(join(folder, "theirs.png"), "png"));
    await c.call("sessions.respondPermission", { id: looker.id, requestId: peeking.event.payload.requestId, decision: "allow" });
    await idle(c, looker.id);
    await new Promise((r) => setTimeout(r, 300));
    const madeBy = async (id: string) => (await eventsOf(c, id)).filter((e) => e.event.type === "files_made").flatMap((e) => e.event.payload.files.map((f: Any) => f.path));
    // THE mutants: comparing the indexed path as it was written. The space folder is both sessions'
    // own, so the writer would list its own Write a second time, and the looker would claim it.
    expect(await madeBy(writer.id)).toEqual([]);
    expect(await madeBy(looker.id)).toEqual([]);
    c.close();
  });
});

/**
 * Every way a session can look at a picture another session made, through the real settle (#1277).
 * The maker's turn is open while the picture is written; the looker's turn starts after it, as a
 * look does. The picture is the maker's, or nobody's, and never the looker's. Each cell boots its
 * own server.
 */
describe("a picture one session makes and another looks at", () => {
  const writes = {
    "Write tool": (file: string) => ({ name: "Write", input: { file_path: file, content: "x" } }),
    "shell naming it": (file: string) => ({ name: "Bash", input: { command: `node render.mjs --out ${file}` } }),
    "shell not naming it": () => ({ name: "Bash", input: { command: "node render.mjs" } }),
  };
  const looks = {
    "Read by path": (file: string) => ({ name: "Read", input: { file_path: file } }),
    "file by path": (file: string) => ({ name: "Bash", input: { command: `file ${file}` } }),
    "ls of the folder": (file: string) => ({ name: "Bash", input: { command: `ls ${join(file, "..")}` } }),
    "Glob of the folder": (file: string) => ({ name: "Glob", input: { pattern: "*.png", path: join(file, "..") } }),
    "find that prints it": (file: string) => ({ name: "Bash", input: { command: "find . -name '*.png'" }, result: file }),
  };
  /** Where the picture sits: in the maker's folder, below it, in a build folder no card shows (`out`), or
   *  outside it, where only a name reaches it. A looker that names a folder below the maker's is closer to
   *  the picture than the maker's folder is. */
  const places = {
    "in the maker's folder": (cwd: string) => cwd,
    "one level down": (cwd: string) => join(cwd, "renders"),
    "two levels down": (cwd: string) => join(cwd, "renders/shots"),
    "in its out folder": (cwd: string) => join(cwd, "out"),
    "outside the maker's folder": () => join(scratch, "outside", `p${++n}`),
  };
  /** When the looker's turn runs: after the write, with an unrelated test run of its own already open
   *  over the write, or only once the maker's turn has settled (within the sweep's slack of it). */
  const timings = ["after the write", "with a test run open over the write", "after the maker settled"] as const;
  type Cell = {
    write: keyof typeof writes; look: keyof typeof looks; space: "same space" | "other space"; first: "maker" | "looker";
    place: keyof typeof places; timing: (typeof timings)[number];
  };
  const cells: Cell[] = [];
  for (const timing of timings) {
    for (const place of Object.keys(places) as Cell["place"][]) {
      for (const write of Object.keys(writes) as Cell["write"][]) {
        for (const look of Object.keys(looks) as Cell["look"][]) {
          for (const space of ["same space", "other space"] as const) {
            for (const first of ["maker", "looker"] as const) {
              if (timing !== "after the maker settled" || first === "maker") cells.push({ write, look, space, first, place, timing });
            }
          }
        }
      }
    }
  }
  let n = 0;

  const vitest = () => ({ name: "Bash", input: { command: "pnpm vitest run" } });
  /** Runs one cell and returns whose card the picture is on. With `long`, the looker's call is already
   *  running when the picture is written. `makerCwd` and `lookerCwd` put a session in a worktree. With
   *  `reply`, the looker also names the picture's folder in a reply, before its call or after it. */
  type Run = Omit<Cell, "look" | "place" | "timing"> & {
    look: Any; place?: Cell["place"]; timing?: Cell["timing"]; long?: boolean; makerCwd?: () => string; lookerCwd?: () => string;
    reply?: "before the save" | "after the save";
  };
  async function ownerOf(cell: Run): Promise<string> {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const environments = new EnvironmentsStore(app.db);
    const session = async (spaceId: string, cwd?: string) => {
      if (cwd) mkdirSync(cwd, { recursive: true });
      const environmentId = cwd ? environments.create({ spaceId, path: cwd, kind: "worktree", branch: `realm/w${++n}` }).id : null;
      return (await c.call("sessions.create", { spaceId, agentKind: "fake", environmentId })).result.session;
    };
    const maker = await session(sp.id, cell.makerCwd?.());
    const looker = await session(cell.space === "same space" ? sp.id : other.id, cell.lookerCwd?.());
    const folder = places[cell.place ?? "in the maker's folder"](realpathSync(maker.cwd));
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "chart.png");
    const id = ++n;
    const testRun = cell.timing === "with a test run open over the write";
    script.push({ on: `cell${id}m`, emit: [{ kind: "tool", needsPermission: true, result: "ok", ...writes[cell.write](file) }] });
    const looked: Any[] = testRun
      ? [{ kind: "tool", needsPermission: true, result: "", ...vitest() }, { kind: "tool", result: "", ...cell.look(file) }]
      : [{ kind: "tool", needsPermission: true, result: "", ...cell.look(file) }];
    const said = { kind: "text", text: `The shots are in ${folder}/` };
    script.push({ on: `cell${id}l`, emit: cell.reply === "before the save" ? [said, ...looked] : cell.reply === "after the save" ? [...looked, said] : looked });
    const settle = async (sessionId: string, request: Any) => {
      await c.call("sessions.respondPermission", { id: sessionId, requestId: request.event.payload.requestId, decision: "allow" });
      await idle(c, sessionId);
    };
    const looking = cell.long || testRun ? await openTurn(c, looker.id, `cell${id}l`) : null;
    const making = await openTurn(c, maker.id, `cell${id}m`);
    writeFileSync(file, "png");
    if (cell.timing === "after the maker settled") {
      await settle(maker.id, making);
      await settle(looker.id, await openTurn(c, looker.id, `cell${id}l`));
    } else {
      const turns = [[maker.id, making], [looker.id, looking ?? await openTurn(c, looker.id, `cell${id}l`)]] as const;
      for (const [sessionId, request] of cell.first === "maker" ? turns : [...turns].reverse()) await settle(sessionId, request);
    }
    await new Promise((r) => setTimeout(r, 300));
    // A Write is on its session's card through the Library; a picture the sweep found, through `files_made`,
    // which the Library leaves out for a file outside the session's space.
    const has = async (sessionId: string) => (await filesOf(c, sessionId)).includes("chart.png")
      || (await eventsOf(c, sessionId)).some((e) => e.event.type === "files_made" && e.event.payload.files.some((f: Any) => f.path === file));
    const owners = [...(await has(maker.id) ? ["maker"] : []), ...(await has(looker.id) ? ["looker"] : [])];
    c.close();
    return owners.join("+") || "none";
  }

  for (const cell of cells) {
    // A build folder's files are on a card only when the command named them, and nothing of a maker whose
    // command never named the picture reaches it outside its folder. A looker in the maker's own folder
    // with a command running over the write could have written the picture too, so one the maker's
    // command did not name is on no card.
    const inSharedFolder = cell.space === "same space" && cell.place !== "outside the maker's folder";
    const unseen = cell.place === "in its out folder" ? cell.write !== "shell naming it"
      : cell.write === "shell not naming it" && (cell.place === "outside the maker's folder" || (inSharedFolder && cell.timing === "with a test run open over the write"));
    const owner = unseen ? "none" : "maker";
    const where = cell.place === "in the maker's folder" ? "" : `, ${cell.place}`;
    const when = cell.timing === "after the write" ? "" : `, ${cell.timing}`;
    const order = cell.timing === "after the maker settled" ? "" : `, ${cell.first} settling first`;
    it(`${cell.write}, looked at by ${cell.look} from the ${cell.space}${order}${where}${when}: ${owner}`, async () => {
      expect(await ownerOf({ ...cell, look: looks[cell.look] })).toBe(owner);
    });
  }

  // A peer with a long shell call running over the write, in a folder that does not hold the picture,
  // takes no part in it: one in another space, and one in the maker's own space but another worktree.
  it("keeps the maker's picture beside a long shell call in an unrelated folder of another space", async () => {
    expect(await ownerOf({ write: "shell not naming it", look: vitest, space: "other space", first: "maker", long: true, lookerCwd: () => join(scratch, "elsewhere", `w${++n}`) })).toBe("maker");
  });
  it("keeps the maker's picture beside a long shell call in another worktree of the same space", async () => {
    expect(await ownerOf({
      write: "shell not naming it", look: vitest, space: "same space", first: "maker", long: true,
      makerCwd: () => join(scratch, "worktrees", `maker${++n}`), lookerCwd: () => join(scratch, "worktrees", `peer${++n}`),
    })).toBe("maker");
  });
  // The cost of the rule: a peer whose space folder holds the picture, with a shell call running over
  // the write, could have written it, so the picture is on no card.
  it("puts the picture on no card when a peer in the same space folder had a shell call running over the write", async () => {
    expect(await ownerOf({ write: "shell not naming it", look: vitest, space: "same space", first: "maker", long: true })).toBe("none");
  });

  // A peer in another space with a test run open over the save, which names the picture's folder in a
  // reply. Named after the save, the folder only shows where the peer looked: the picture is the maker's.
  // Named before it, the peer could have been writing there too, and the two tie: the picture is on no card.
  for (const first of ["maker", "looker"] as const) {
    it(`keeps the maker's picture when a peer in another space names its folder in a reply after the save (${first} settling first)`, { timeout: 20_000 }, async () => {
      // THE mutant: a reply counted however late it came, so the peer's test run reaches the picture and ties the maker.
      expect(await ownerOf({ write: "shell not naming it", look: vitest, space: "other space", first, long: true, place: "two levels down", reply: "after the save" })).toBe("maker");
    });
    it(`puts the picture on no card when a peer in another space named its folder in a reply before the save (${first} settling first)`, { timeout: 20_000 }, async () => {
      // THE mutant: a reply never counted toward writing, so the maker keeps a picture the peer may have made.
      expect(await ownerOf({ write: "shell not naming it", look: vitest, space: "other space", first, long: true, place: "two levels down", reply: "before the save" })).toBe("none");
    });
  }
});

/**
 * The files a turn's card lists (`turn_deliverables`) when two sessions share a folder (#1284). The
 * looker's turn is open across the maker's write, so in a git folder the checkpoint diff of each shows
 * the new files, and the looker's reply may name them. Only the maker lists them; outside git, nothing
 * puts `report.md` on its card, which only the sweep's pictures reach.
 */
describe("the files one session makes in a folder another shares", () => {
  let n = 0;
  type Run = { first: "maker" | "looker"; space?: "same space" | "other space"; git?: boolean; names?: boolean; makerNames?: boolean };
  async function listed(run: Run): Promise<{ maker: string[]; looker: string[] }> {
    const { c, sp } = await boot();
    const other = (await c.call("spaces.create", { profileId: sp.profileId, name: "Other" })).result;
    const repo = realpathSync(sp.folderPath);
    if (run.git) {
      const { execFileSync } = await import("node:child_process");
      const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args]);
      git("init", "-q");
      writeFileSync(join(repo, "README.md"), "x");
      git("add", ".");
      git("commit", "-qm", "init");
    }
    const maker = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const looker = (await c.call("sessions.create", { spaceId: run.space === "other space" ? other.id : sp.id, agentKind: "fake" })).result.session;
    const files = [join(repo, "chart.png"), join(repo, "report.md")];
    const fence = `\`\`\`realm-file\n${files.join("\n")}\n\`\`\``;
    const id = ++n;
    script.push({ on: `pair${id}m`, emit: [
      { kind: "tool", needsPermission: true, result: "ok", name: "Bash", input: { command: "node report.mjs" } },
      ...(run.makerNames ? [{ kind: "text", text: fence }] : []),
    ] });
    script.push({ on: `pair${id}l`, emit: [
      { kind: "tool", needsPermission: true, result: "x", name: "Read", input: { file_path: join(repo, "README.md") } },
      ...(run.names ? [{ kind: "text", text: `Here they are:\n${fence}` }] : []),
    ] });
    const settle = async (sessionId: string, request: Any) => {
      await c.call("sessions.respondPermission", { id: sessionId, requestId: request.event.payload.requestId, decision: "allow" });
      await idle(c, sessionId);
    };
    const looking = await openTurn(c, looker.id, `pair${id}l`);
    const making = await openTurn(c, maker.id, `pair${id}m`);
    for (const file of files) writeFileSync(file, "made");
    const turns = [[maker.id, making], [looker.id, looking]] as const;
    for (const [sessionId, request] of run.first === "maker" ? turns : [...turns].reverse()) await settle(sessionId, request);
    await new Promise((r) => setTimeout(r, 300));
    const deliverables = async (sessionId: string) => (await eventsOf(c, sessionId))
      .filter((e) => e.event.type === "turn_deliverables")
      .flatMap((e) => e.event.payload.files.map((f: Any) => f.path.slice(repo.length + 1))).sort();
    const out = { maker: await deliverables(maker.id), looker: await deliverables(looker.id) };
    c.close();
    return out;
  }

  for (const first of ["maker", "looker"] as const) {
    it(`lists a new file in a shared git folder only on the turn that wrote it, ${first} settling first`, async () => {
      expect(await listed({ first, git: true })).toEqual({ maker: ["chart.png", "report.md"], looker: [] });
    });
    for (const space of ["same space", "other space"] as const) {
      it(`does not list another session's files a reply names, from the ${space}, ${first} settling first`, async () => {
        expect(await listed({ first, space, names: true })).toEqual({ maker: ["chart.png"], looker: [] });
      });
    }
  }
  it("lists the files a turn made and named in its own reply", async () => {
    expect(await listed({ first: "maker", git: true, makerNames: true })).toEqual({ maker: ["chart.png", "report.md"], looker: [] });
  });
});

/** A turn running alone: nothing alongside it, so everything it made is its own (`keepOwnMedia`). */
describe("the files a turn makes when no other turn runs", () => {
  async function aloneListed(run: { git: boolean; names: boolean }): Promise<string[]> {
    const { c, sp } = await boot();
    const repo = realpathSync(sp.folderPath);
    if (run.git) {
      const { execFileSync } = await import("node:child_process");
      const git = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.email=t@example.com", "-c", "user.name=t", ...args]);
      git("init", "-q");
      writeFileSync(join(repo, "README.md"), "x");
      git("add", ".");
      git("commit", "-qm", "init");
    }
    const session = (await c.call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result.session;
    const file = join(repo, "report.md");
    const text = run.names ? [{ kind: "text", text: `Made it:\n\`\`\`realm-file\n${file}\n\`\`\`` }] : [];
    script.push({ on: `alone-${run.git}-${run.names}`, emit: [
      { kind: "tool", needsPermission: true, result: "ok", name: "Bash", input: { command: "node report.mjs" } }, ...text,
    ] });
    const request = await openTurn(c, session.id, `alone-${run.git}-${run.names}`);
    writeFileSync(file, "made");
    await c.call("sessions.respondPermission", { id: session.id, requestId: request.event.payload.requestId, decision: "allow" });
    await idle(c, session.id);
    await new Promise((r) => setTimeout(r, 300));
    const listed = (await eventsOf(c, session.id)).filter((e) => e.event.type === "turn_deliverables")
      .flatMap((e) => e.event.payload.files.map((f: Any) => f.path.slice(repo.length + 1))).sort();
    c.close();
    return listed;
  }

  it("lists a file a shell command made in a git folder", { timeout: 20_000 }, async () => {
    expect(await aloneListed({ git: true, names: false })).toEqual(["report.md"]);
  });

  it("lists a file a shell command made outside git that the reply names", { timeout: 20_000 }, async () => {
    expect(await aloneListed({ git: false, names: true })).toEqual(["report.md"]);
  });
});
