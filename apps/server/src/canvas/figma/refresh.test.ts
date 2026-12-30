import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { tempDir } from "@realm/test-utils";
import { FigmaJobSchema, figmaDoneLine, figmaSinceLine, type BoardOp, type FigmaJob } from "@realm/contracts";
import { memorySecrets } from "../../computers/secrets";
import { waitFor } from "../../test-utils";
import { BoardService } from "../board-service";
import { createCanvasAgentProvider } from "../agent-tools";
import { Fonts } from "./fonts";
import { FIGMA_TOKEN_SERVICE, FigmaImports, type FigmaScore } from "./import";
import { KEY, LINK, SPACE, TOKEN, fakeFigma, kit, type Fake } from "./figma-fixture";

/* Get the latest from Figma, against the made-up Figma the import's own tests use. No call leaves this computer. */

const BOARD = "boards/one.board";
let root: string;
let home: string;
let fake: Fake;
let secrets: ReturnType<typeof memorySecrets>;
let boards: BoardService;
let jobs: FigmaJob[];
let figma: FigmaImports;

function service(extra: Partial<ConstructorParameters<typeof FigmaImports>[0]> = {}): FigmaImports {
  return new FigmaImports({
    home, secrets, boards,
    publish: (j) => { jobs.push(FigmaJobSchema.parse(structuredClone(j))); },
    fonts: new Fonts(async () => ["Plain Sans"]),
    api: fake.url,
    pictures: { protocols: ["http:"], allowAddress: (_address, host) => host === "localhost" },
    now: () => 1_767_000_000_000,
    ...extra,
  });
}

beforeEach(async () => {
  root = tempDir("realm-figma-refresh-");
  home = join(root, "home");
  await mkdir(home);
  await mkdir(join(root, BOARD), { recursive: true });
  fake = await fakeFigma();
  boards = new BoardService({ folders: () => ({ primary: root, all: [root] }), publish: () => {}, watchDebounceMs: 5 });
  jobs = [];
  secrets = memorySecrets();
  await secrets.set(FIGMA_TOKEN_SERVICE, TOKEN);
  figma = service();
});

afterEach(async () => {
  figma.close();
  boards.close();
  await fake.close();
});

async function finished(job: string): Promise<FigmaJob> {
  await waitFor(() => jobs.some((j) => j.job === job && ["done", "failed", "cancelled"].includes(j.state)), { timeout: 10_000 });
  return jobs.filter((j) => j.job === job).at(-1)!;
}

/** The first import: the button set, the chip and the Home frame, into the board's own libraries. */
async function first(): Promise<FigmaJob> {
  const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1", "3:1"], keep: "board" });
  return finished(job);
}

async function latest(target: { library: string } | { card: string }): Promise<FigmaJob> {
  const { job } = await figma.refresh({ spaceId: SPACE, board: BOARD, ...target });
  expect(job).not.toBeNull();
  return finished(job!);
}

const read = (bodies: string[] = []) => boards.read(SPACE, BOARD, bodies);
const home1 = async () => (await read()).doc.cards.find((c) => c.figma?.node === "3:1")!;
const body = async (id: string) => (await read([id])).bodies[0]!.text;
const outcomes = (j: FigmaJob) => j.result!.reports.map((r) => [r.kind, r.name, r.outcome]);

describe("a frame imported again", () => {
  it("updates its card in place: same id and place, new body and size, its comments and arrows kept", async () => {
    const one = await first();
    const card = await home1();
    expect(card.figma).toMatchObject({ file: KEY, node: "3:1", version: "42", name: "Home" });
    const before = await body(card.id);
    const note = (await boards.apply(SPACE, BOARD, { op: "card.add", cards: [{ card: { kind: "note", title: "Why", x: 0, y: 1000, w: 200, h: 100, z: 0, by: "you" }, body: "why" }] }, "you")).cards[0]!;
    await boards.apply(SPACE, BOARD, { op: "arrow.add", arrows: [{ from: note, to: card.id, label: "opens" }] }, "you");
    await boards.apply(SPACE, BOARD, { op: "comment.add", card: card.id, text: "Bigger title" }, "you");
    await boards.apply(SPACE, BOARD, { op: "card.set", id: card.id, fields: { x: 700, y: 50 } }, "you");

    fake.kit = kit({ homeName: "Home v2", homeWidth: 402, version: "43" });
    const again = await latest({ library: one.result!.library.id });
    expect(again.state).toBe("done");
    const after = await read();
    const screens = after.doc.cards.filter((c) => c.kind === "screen");
    expect(screens.map((c) => c.id)).toEqual([card.id]);
    const now = screens[0]!;
    expect(now).toMatchObject({ x: 700, y: 50, w: 402, h: 844, title: "Home v2" });
    expect(now.figma).toMatchObject({ version: "43", name: "Home v2" });
    expect(await body(card.id)).not.toBe(before);
    expect(after.doc.arrows).toEqual([expect.objectContaining({ from: note, to: card.id, label: "opens" })]);
    expect(after.comments.threads.map((t) => t.card)).toEqual([card.id]);
    expect(again.result!.cards).toEqual([card.id]);
    expect(outcomes(again)).toContainEqual(["screen", "Home v2", "updated"]);
    expect(figmaDoneLine(again.result!)).toBe("1 screen updated.");
  });

  it("keeps a title renamed here", async () => {
    const one = await first();
    const card = await home1();
    await boards.apply(SPACE, BOARD, { op: "card.set", id: card.id, fields: { title: "Start" } }, "you");
    fake.kit = kit({ homeName: "Home v2", homeWidth: 402, version: "43" });
    await latest({ library: one.result!.library.id });
    expect(await home1()).toMatchObject({ title: "Start", w: 402 });
  });

  it("keeps a card whose body was edited here, says so, and Take Figma's writes Figma's over it", async () => {
    const one = await first();
    const card = await home1();
    const was = await read([card.id]);
    const mine = was.bodies[0]!.text.replace("</body>", "<p>mine</p></body>") + "<!-- mine -->";
    await boards.apply(SPACE, BOARD, { op: "card.body", id: card.id, text: mine, baseHash: was.bodies[0]!.hash }, "you");

    fake.kit = kit({ homeWidth: 402, version: "43" });
    const again = await latest({ library: one.result!.library.id });
    expect(outcomes(again)).toContainEqual(["screen", "Home", "kept"]);
    expect(await body(card.id)).toBe(mine);
    expect((await home1()).w).toBe(390);
    expect(figmaDoneLine(again.result!)).toBe("1 kept because you changed it here.");

    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["3:1"], keep: "board", replace: ["3:1"] });
    const taken = await finished(job);
    expect(outcomes(taken)).toEqual([["screen", "Home", "updated"]]);
    expect(await body(card.id)).not.toContain("mine");
    expect((await home1())).toMatchObject({ id: card.id, w: 402 });
  });

  it("brings a frame whose card is in the bin in as a new card, and leaves the bin as it was", async () => {
    await first();
    const card = await home1();
    await boards.apply(SPACE, BOARD, { op: "card.remove", ids: [card.id] }, "you");
    // A card in the bin is not one of the board's, so Get the latest leaves its frame alone; the sheet brings it in again.
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["3:1"], keep: "board" });
    const again = await finished(job);
    const after = await read();
    const screens = after.doc.cards.filter((c) => c.kind === "screen");
    expect(screens).toHaveLength(1);
    expect(screens[0]!.id).not.toBe(card.id);
    expect(after.doc.removed.map((r) => r.card.id)).toEqual([card.id]);
    expect(outcomes(again)).toContainEqual(["screen", "Home", "added"]);
  });

  it("keeps the card of a frame gone from Figma, and says so", async () => {
    const one = await first();
    const card = await home1();
    const before = await body(card.id);
    fake.kit = kit({ home: false, version: "43" });
    const again = await latest({ library: one.result!.library.id });
    expect((await home1()).id).toBe(card.id);
    expect(await body(card.id)).toBe(before);
    expect(outcomes(again)).toContainEqual(["screen", "Home", "gone"]);
    expect(again.result!.notices.join(" ")).not.toContain("3:1");
  });

  it("is one step of undo: its inverses, last first, put every card back as it was", async () => {
    const one = await first();
    const card = await home1();
    const before = { card: await home1(), body: await body(card.id) };
    fake.kit = kit({ homeName: "Home v2", homeWidth: 402, version: "43" });
    // A second frame, so the step adds a card as well as updating one.
    const second = structuredClone(fake.kit.nodes["3:1"]!);
    second.document = { ...second.document, id: "4:1", name: "Settings" };
    fake.kit.nodes["4:1"] = second;
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1", "3:1", "4:1"], keep: "board" });
    const again = await finished(job);
    expect(again.result!.cards).toHaveLength(2);
    expect((await read()).doc.cards.filter((c) => c.kind === "screen")).toHaveLength(2);

    for (const op of [...again.result!.undo].reverse()) await boards.apply(SPACE, BOARD, op as BoardOp, "you");
    const after = await read();
    expect(after.doc.cards.filter((c) => c.kind === "screen").map((c) => c.id)).toEqual([card.id]);
    const { rev: _a, ...was } = before.card;
    const { rev: _b, ...now } = (await home1());
    expect(now).toEqual(was);
    expect(await body(card.id)).toBe(before.body);
    expect(one.result!.undo).toHaveLength(1);
  });
});

describe("get the latest", () => {
  it("asks Figma once and stops when the file's version is the one already here", async () => {
    const one = await first();
    const calls = fake.seen.length;
    const answer = await figma.refresh({ spaceId: SPACE, board: BOARD, library: one.result!.library.id });
    expect(answer).toEqual({ job: null, since: "2026-12-30T00:00:00Z" });
    expect(fake.seen.slice(calls).map((s) => s.path)).toEqual([`/v1/files/${KEY}`]);
    expect(fake.seen.at(-1)!.query.get("depth")).toBe("1");
  });

  it("imports again exactly what the library and the board's screens came from, asking for the file once", async () => {
    const one = await first();
    fake.kit = kit({ version: "43" });
    const calls = fake.seen.length;
    const again = await latest({ library: one.result!.library.id });
    const made = fake.seen.slice(calls);
    expect(made.filter((s) => s.path === `/v1/files/${KEY}`)).toHaveLength(1);
    expect(made.find((s) => s.path.endsWith("/nodes"))!.query.get("ids")!.split(",").sort()).toEqual(["1:1", "2:1", "3:1"]);
    expect(outcomes(again)).toEqual([["component", "PushButton", "unchanged"], ["component", "Chip", "unchanged"], ["screen", "Home", "unchanged"]]);
    expect(figmaDoneLine(again.result!)).toBe("Figma's file changed, but nothing this board uses did.");
  });

  it("for a card, asks for its frame alone", async () => {
    await first();
    const card = await home1();
    fake.kit = kit({ homeWidth: 402, version: "43" });
    const calls = fake.seen.length;
    const again = await latest({ card: card.id });
    expect(fake.seen.slice(calls).find((s) => s.path.endsWith("/nodes"))!.query.get("ids")).toBe("3:1");
    expect(outcomes(again)).toEqual([["screen", "Home", "updated"]]);
  });

  it("keeps a card's components linked when the card is brought up to date alone", async () => {
    await first();
    const card = await home1();
    fake.kit = kit({ homeWidth: 402, version: "43" });
    await latest({ card: card.id });
    const { doc, bodies } = await read([card.id]);
    expect(doc.cards.find((c) => c.id === card.id)).toMatchObject({ w: 402, uses: [{ component: "made-up-kit/PushButton", variant: { State: "Pressed" } }] });
    expect(bodies[0]!.text).toContain('data-rc="made-up-kit/PushButton" data-variant="State=Pressed" data-prop-label="Send"');
  });

  it("still gets the rest of the library after one frame alone was brought up to date", async () => {
    const one = await first();
    const library = one.result!.library.id;
    fake.kit = kit({ homeWidth: 402, version: "43" });
    await latest({ card: (await home1()).id });
    const again = await latest({ library });
    expect(outcomes(again)).toEqual([["component", "PushButton", "unchanged"], ["component", "Chip", "unchanged"], ["screen", "Home", "unchanged"]]);
    expect(await figma.refresh({ spaceId: SPACE, board: BOARD, library })).toMatchObject({ job: null });
  });

  it("still gets the screens after a component alone was brought in at the newer version", async () => {
    const one = await first();
    fake.kit = kit({ homeWidth: 402, version: "43" });
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1"], keep: "board" });
    await finished(job);
    expect(outcomes(await latest({ library: one.result!.library.id }))).toContainEqual(["screen", "Home", "updated"]);
  });

  it("offers Figma's again for what was kept, and not for what is gone", async () => {
    const one = await first();
    const library = one.result!.library.id;
    const card = await home1();
    const was = (await read([card.id])).bodies[0]!;
    await boards.apply(SPACE, BOARD, { op: "card.body", id: card.id, text: `${was.text}<!-- mine -->`, baseHash: was.hash }, "you");
    fake.kit = kit({ homeWidth: 402, version: "43" });
    await latest({ library });
    expect(outcomes(await latest({ library }))).toContainEqual(["screen", "Home", "kept"]);

    fake.kit = kit({ home: false, chip: false, version: "44" });
    await latest({ library });
    expect(await figma.refresh({ spaceId: SPACE, board: BOARD, library })).toMatchObject({ job: null });
  });

  it("refuses a card or a library that did not come from Figma, and one named both ways", async () => {
    const note = (await boards.apply(SPACE, BOARD, { op: "card.add", cards: [{ card: { kind: "note", title: "n", x: 0, y: 0, w: 10, h: 10, z: 0, by: "you" }, body: "n" }] }, "you")).cards[0]!;
    await expect(figma.refresh({ spaceId: SPACE, board: BOARD, card: note })).rejects.toThrow("That card did not come from Figma.");
    await expect(figma.refresh({ spaceId: SPACE, board: BOARD, library: "kit" })).rejects.toThrow("That library did not come from Figma.");
    await expect(figma.refresh({ spaceId: SPACE, board: BOARD, library: "kit", card: note })).rejects.toThrow("Name a library or a card");
  });

  it("signed out, refuses with the code the sheet opens Connect on, before asking Figma", async () => {
    const one = await first();
    await secrets.delete(FIGMA_TOKEN_SERVICE);
    const calls = fake.seen.length;
    await expect(figma.refresh({ spaceId: SPACE, board: BOARD, library: one.result!.library.id })).rejects.toMatchObject({ code: "FIGMA_NOT_CONNECTED" });
    expect(fake.seen.length).toBe(calls);
  });

  it("cancelled, leaves the board as it was", async () => {
    const one = await first();
    const card = await home1();
    const before = { doc: JSON.stringify((await read()).doc), body: await body(card.id) };
    fake.kit = kit({ homeWidth: 402, version: "43" });
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    fake.before = async (_req, _res, url) => { if (url.pathname.endsWith("/nodes")) await held; return false; };
    const calls = fake.seen.length;
    const { job } = await figma.refresh({ spaceId: SPACE, board: BOARD, library: one.result!.library.id });
    await waitFor(() => fake.seen.slice(calls).some((s) => s.path.endsWith("/nodes")));
    expect(figma.cancel(job!)).toEqual({ cancelled: true });
    release();
    expect((await finished(job!)).state).toBe("cancelled");
    expect(JSON.stringify((await read()).doc)).toBe(before.doc);
    expect(await body(card.id)).toBe(before.body);
  });
});

describe("the agent's figma_refresh", () => {
  const provider = () => createCanvasAgentProvider({
    mcp: { providerEnabled: () => true }, boards,
    folders: () => ({ primary: root, all: [root] }), openBoards: () => [], authorOf: () => "Claude", figma,
  });
  const text = (r: CallToolResult) => (r.content as { text: string }[]).map((c) => c.text).join("\n");
  const call = (args: Record<string, unknown>) => provider().call({ sessionId: "s1", spaceId: SPACE }, "figma_refresh", args);

  it("is listed with the board's tools, and answers with Done's line", async () => {
    expect((await provider().tools({ sessionId: "s1", spaceId: SPACE })).map((t) => t.name)).toContain("figma_refresh");
    const one = await first();
    expect(text(await call({ board: BOARD, library: one.result!.library.id }))).toBe(figmaSinceLine("2026-12-30T00:00:00Z"));
    fake.kit = kit({ homeWidth: 402, version: "43" });
    expect(text(await call({ board: BOARD, card: (await home1()).id }))).toBe("1 screen updated.");
  });

  it("cannot connect Figma: signed out, it says what is wrong", async () => {
    const one = await first();
    await secrets.delete(FIGMA_TOKEN_SERVICE);
    const r = await call({ board: BOARD, library: one.result!.library.id });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("Connect Figma first");
  });
});

describe("a component Figma gave no picture of", () => {
  it("is named in a notice, so Done's Also group says it went unchecked", async () => {
    const score: FigmaScore = {
      ready: () => true,
      run: async ({ library, files }) => ({ library, files, scores: new Map([["1:1", { kind: "editable", why: "Matches Figma's picture." }]]) }),
    };
    figma.close();
    figma = service({ score });
    const done = await first();
    expect(done.result!.notices).toContain("Figma gave no picture of Chip, so Realm could not check it against Figma.");
  });
});
