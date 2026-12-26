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

/** What the turn-media tests share: a real server on a home of its own, turns held open on a permission, and
 *  the cells of one session making a picture and another looking at it. The cells run from three test files,
 *  one per timing, because vitest gives a file to one CI slice and all 750 took longer than a whole slice should. */
let app: App;
afterEach(async () => { await app?.close(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;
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
export const scratch = realpathSync(tempDir("realm-tmint-"));
export const decks = join(scratch, "other-space/decks");
export const shared = join(scratch, "shared/decks");
/** A folder two sessions in different spaces both reach: one writes screenshots into a folder of its own
 *  under it, the other only names the parent (#1259). */
export const tmpRoot = join(scratch, "tmp");
export const shots = join(tmpRoot, "shots-a1b2");
/** A folder two sessions in different spaces both name, one rendering into it and one listing it (#1274). */
export const tied = join(scratch, "tied/renders");
/** The same folder by its Data-volume name, which `realpath` does not fold into the short one. */
const firmlinked = join("/System/Volumes/Data", scratch, "firm");

/** "make" names the deck folder from a shell command and parks on its permission, which is the one way
 *  a fake turn can be held open while the test writes the picture the command would have; "talk" runs
 *  no tool at all; "write" indexes a picture through a Write call of its own. */
export const script: { on: string; emit: Any[] }[] = [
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

export async function boot() {
  const home = tempDir("realm-tmint-home-");
  if (!resolve(home).startsWith(resolve(tmpdir()))) throw new Error(`refusing to run against ${home}`);
  app = await createApp({ home, port: 0, userHome: tempDir("realm-tmint-user-"), adapters: { fake: new FakeAdapter({ script, delayMs: 5 }) } });
  const c = await client(app.port);
  const p = (await c.call("profiles.create", { name: "W" })).result;
  const sp = (await c.call("spaces.create", { profileId: p.id, name: "Realm" })).result;
  return { c, sp };
}

export const eventsOf = async (c: Any, id: string): Promise<Any[]> => (await c.call("sessions.events", { id })).result;
/** Idle, and done measuring the turn: its `files_made` and `turn_deliverables` are written after the settle. */
export const idle = async (c: Any, id: string) => {
  await waitFor(async () => (await c.call("sessions.get", { id })).result.status === "idle");
  await (app.sessions as unknown as { measuring: Map<string, Promise<void>> }).measuring.get(id);
};
/** Hold the turn on its permission, run `during` while it is open, then let it settle. */
export async function heldTurn(c: Any, id: string, text: string, during: () => void): Promise<void> {
  await c.call("sessions.send", { id, text });
  let request: Any;
  await waitFor(async () => (request = (await eventsOf(c, id)).find((e) => e.event.type === "permission_request")) != null);
  during();
  await c.call("sessions.respondPermission", { id, requestId: request.event.payload.requestId, decision: "allow" });
  await idle(c, id);
}
const answered = new Set<string>();
/** Start a turn and wait for it to park on its permission; returns the request to answer later. */
export async function openTurn(c: Any, id: string, text: string): Promise<Any> {
  await c.call("sessions.send", { id, text });
  let request: Any;
  await waitFor(async () => (request = (await eventsOf(c, id)).find((e) => e.event.type === "permission_request" && !answered.has(e.event.payload.requestId))) != null);
  answered.add(request.event.payload.requestId);
  return request;
}
export const filesOf = async (c: Any, sessionId: string) =>
  (await c.call("library.artifacts", { sessionId, perFile: true })).result.entries.map((e: Any) => e.name).sort();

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

export const vitest = () => ({ name: "Bash", input: { command: "pnpm vitest run" } });
/** Runs one cell and returns whose card the picture is on. With `long`, the looker's call is already
 *  running when the picture is written. `makerCwd` and `lookerCwd` put a session in a worktree. With
 *  `reply`, the looker also names the picture's folder in a reply, before its call or after it. */
type Run = Omit<Cell, "look" | "place" | "timing"> & {
  look: Any; place?: Cell["place"]; timing?: Cell["timing"]; long?: boolean; makerCwd?: () => string; lookerCwd?: () => string;
  reply?: "before the save" | "after the save";
};
export async function ownerOf(cell: Run): Promise<string> {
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

/**
 * Every way a session can look at a picture another session made, through the real settle (#1277).
 * The maker's turn is open while the picture is written; the looker's turn starts after it, as a
 * look does. The picture is the maker's, or nobody's, and never the looker's. Each cell boots its
 * own server.
 */
export function testCells(timing: Cell["timing"]): void {
  describe("a picture one session makes and another looks at", () => {
    for (const cell of cells.filter((c) => c.timing === timing)) {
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
  });
}
