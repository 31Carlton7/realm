import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, readdir, readFile, readlink, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { BoardOpSchema, FigmaJobSchema, LibraryFileSchema, type FigmaJob } from "@realm/contracts";
import { memorySecrets } from "../../computers/secrets";
import { waitFor } from "../../test-utils";
import { BoardService } from "../board-service";
import { FigmaClient, fetchPicture } from "./client";
import { Fonts } from "./fonts";
import { FIGMA_TOKEN_SERVICE, FigmaImports, NOT_CHECKED, NotChecked, readLink, type FigmaScore } from "./import";
import type { FigmaBox, FigmaNode, FigmaNodes } from "./types";

/*
 * A made-up Figma file served by the test on localhost. Nothing here is from a real file, and no call
 * leaves this computer.
 */

const SPACE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const TOKEN = "figd_made-up-token-0123456789";
const KEY = "MadeUpFileKey0123456789";
const LINK = `https://www.figma.com/design/${KEY}/Made-Up-Kit?node-id=1-1`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0h16v16z"/></svg>';

const box = (x: number, y: number, width: number, height: number): FigmaBox => ({ x, y, width, height });
const solid = (r: number, g: number, b: number) => ({ type: "SOLID", color: { r, g, b, a: 1 } });
const frame = (id: string, name: string, b: FigmaBox, extra: Partial<FigmaNode> = {}): FigmaNode =>
  ({ id, name, type: "FRAME", absoluteBoundingBox: b, fills: [], strokes: [], effects: [], ...extra });

const variant = (id: string, name: string, x: number, fill: ReturnType<typeof solid>): FigmaNode => frame(id, name, box(x, 0, 120, 40), {
  type: "COMPONENT", fills: [fill], cornerRadius: 8,
  children: [
    { id: `${id}1`, name: "Label", type: "TEXT", characters: "Go", absoluteBoundingBox: box(x + 40, 9, 40, 22), fills: [solid(1, 1, 1)],
      style: { fontFamily: "Inter", fontWeight: 500, fontSize: 14, lineHeightPx: 22, textAutoResize: "WIDTH_AND_HEIGHT" },
      componentPropertyReferences: { characters: "Label#1:0" } },
    { id: `${id}2`, name: "Arrow", type: "VECTOR", absoluteBoundingBox: box(x + 90, 12, 16, 16), fills: [solid(1, 1, 1)] },
  ],
});

type Kit = { buttonFill: ReturnType<typeof solid>; buttonName: string; chip: boolean };

function kit(k: Partial<Kit> = {}): { file: unknown; nodes: FigmaNodes } {
  const { buttonFill = solid(0, 0.4, 1), buttonName = "Push Button", chip = true } = k;
  const set: FigmaNode = {
    id: "1:1", name: buttonName, type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40),
    componentPropertyDefinitions: { State: { type: "VARIANT", variantOptions: ["Rest", "Pressed"] }, "Label#1:0": { type: "TEXT", defaultValue: "Go" } },
    children: [variant("1:2", "State=Rest", 0, buttonFill), variant("1:3", "State=Pressed", 200, solid(0, 0.2, 0.6))],
  };
  const chipNode = frame("2:1", "Chip", box(0, 100, 80, 24), { type: "COMPONENT", fills: [solid(0.9, 0.9, 0.9)] });
  const screen = frame("3:1", "Home", box(1000, 0, 390, 844), {
    fills: [{ type: "IMAGE", imageRef: "abcdef0123456789", scaleMode: "FILL" }],
    children: [frame("3:2", "Push Button", box(1020, 100, 120, 40), {
      type: "INSTANCE", componentId: "1:3",
      componentProperties: { State: { type: "VARIANT", value: "Pressed" }, "Label#1:0": { type: "TEXT", value: "Send" } },
    })],
  });
  const meta = {
    components: { "1:2": { key: "k-rest", name: "State=Rest", componentSetId: "1:1" }, "1:3": { key: "k-pressed", name: "State=Pressed", componentSetId: "1:1" }, "2:1": { key: "k-chip", name: "Chip" } },
    componentSets: { "1:1": { key: "k-button", name: buttonName } },
  };
  const nodes: FigmaNodes = {
    "1:1": { document: set, ...meta },
    ...(chip ? { "2:1": { document: chipNode, ...meta } } : {}),
    "3:1": { document: screen, ...meta },
  };
  const file = {
    name: "Made Up Kit", version: "42", lastModified: "2026-12-30T00:00:00Z",
    document: { children: [
      { id: "0:1", name: "Components", type: "CANVAS", children: [
        { id: "1:1", name: buttonName, type: "COMPONENT_SET", absoluteBoundingBox: box(0, 0, 400, 40) },
        { id: "2:1", name: "Chip", type: "COMPONENT", absoluteBoundingBox: box(0, 100, 80, 24) },
        { id: "9:9", name: "Note", type: "TEXT" },
      ] },
      { id: "0:2", name: "Screens", type: "CANVAS", children: [{ id: "3:1", name: "Home", type: "FRAME", absoluteBoundingBox: box(1000, 0, 390, 844) }] },
    ] },
    ...meta,
  };
  return { file, nodes };
}

/* ── The fake Figma ────────────────────────────────────────────────────────────────────────────── */

type Seen = { path: string; query: URLSearchParams; token: string | undefined };
type Fake = {
  url: string; seen: Seen[];
  kit: { file: unknown; nodes: FigmaNodes };
  /** Answers a call before the normal route does; return true when it answered. */
  before?: (req: IncomingMessage, res: ServerResponse, url: URL) => boolean | Promise<boolean>;
  /** Where the picture routes point; `localhost` by default. */
  pictureUrl?: (path: string) => string;
  scopes: Set<string>;
  close(): Promise<void>;
};

async function fakeFigma(): Promise<Fake> {
  const fake = { seen: [] as Seen[], kit: kit(), scopes: new Set(["file_content:read", "library_content:read", "current_user:read"]) } as Fake;
  const json = (res: ServerResponse, status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://localhost");
    const token = req.headers["x-figma-token"] as string | undefined;
    fake.seen.push({ path: url.pathname, query: url.searchParams, token });
    if (fake.before && await fake.before(req, res, url)) return;
    const p = url.pathname;
    if (p.startsWith("/pictures/")) {
      const body = p.endsWith(".svg") ? SVG : PNG;
      res.writeHead(200); res.end(body); return;
    }
    // Figma's own words echo what it was sent, to prove Realm never passes them on with the token in.
    if (token !== TOKEN) return json(res, 403, { status: 403, err: `Invalid token ${token ?? ""}` });
    const need = (scope: string) => { if (fake.scopes.has(scope)) return false; json(res, 403, { status: 403, err: `Invalid scope(s): this endpoint requires the ${scope} scope` }); return true; };
    const picture = (path: string) => (fake.pictureUrl ?? ((x: string) => `http://localhost:${port}${x}`))(path);
    if (p === "/v1/me") { if (need("current_user:read")) return; return json(res, 200, { handle: "made-up maker", email: "maker@example.com" }); }
    const m = /^\/v1\/(files|images)\/([^/]+)(\/[a-z_]+)?$/.exec(p);
    if (!m) return json(res, 404, { status: 404, err: "Not found" });
    const [, kind, key, tail] = m;
    if (tail === "/components") { if (need("library_content:read")) return; }
    else if (need("file_content:read")) return;
    if (key !== KEY) return json(res, 404, { status: 404, err: "Not found" });
    if (kind === "files" && !tail) return json(res, 200, fake.kit.file);
    if (tail === "/nodes") {
      const ids = url.searchParams.get("ids")!.split(",");
      return json(res, 200, { name: "Made Up Kit", nodes: Object.fromEntries(ids.map((id) => [id, fake.kit.nodes[id] ?? null])) });
    }
    if (tail === "/images") return json(res, 200, { error: false, status: 200, meta: { images: { abcdef0123456789: picture("/pictures/fill.png"), ffffffffffffffff: picture("/pictures/unused.png") } } });
    if (kind === "images") {
      const ids = url.searchParams.get("ids")!.split(",");
      const ext = url.searchParams.get("format") === "svg" ? "svg" : "png";
      return json(res, 200, { err: null, images: Object.fromEntries(ids.map((id) => [id, picture(`/pictures/${encodeURIComponent(id)}.${ext}`)])) });
    }
    json(res, 404, { status: 404, err: "Not found" });
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as AddressInfo).port;
  fake.url = `http://localhost:${port}`;
  fake.close = () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });
  return fake;
}

/* ── The service under test ────────────────────────────────────────────────────────────────────── */

let root: string;
let home: string;
let fake: Fake;
let secrets: ReturnType<typeof memorySecrets>;
let boards: BoardService;
let jobs: FigmaJob[];
let figma: FigmaImports;
const BOARD = "boards/one.board";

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
  root = tempDir("realm-figma-");
  home = join(root, "home");
  await mkdir(home);
  await mkdir(join(root, BOARD), { recursive: true });
  await mkdir(join(root, "boards/two.board"), { recursive: true });
  fake = await fakeFigma();
  secrets = memorySecrets();
  boards = new BoardService({ folders: () => ({ primary: root, all: [root] }), publish: () => {}, watchDebounceMs: 5 });
  jobs = [];
  figma = service();
});

afterEach(async () => {
  figma.close();
  boards.close();
  await fake.close();
});

const connected = () => secrets.set(FIGMA_TOKEN_SERVICE, TOKEN);

async function finished(job: string): Promise<FigmaJob> {
  await waitFor(() => jobs.some((j) => j.job === job && ["done", "failed", "cancelled"].includes(j.state)), { timeout: 10_000 });
  return jobs.filter((j) => j.job === job).at(-1)!;
}

async function importInto(board = BOARD, nodes = ["1:1", "2:1", "3:1"], keep: "board" | "mine" = "mine", svc = figma): Promise<FigmaJob> {
  const { job } = await svc.start({ spaceId: SPACE, board, link: LINK, nodes, keep });
  return finished(job);
}

/** Every file under `dir`, as text. */
async function everything(dir: string): Promise<string> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(await readFile(join(e.parentPath, e.name), "utf8"));
  }
  return out.join("\n");
}

const libraryDir = () => join(home, "libraries", "made-up-kit");
const libraryJson = async (dir = libraryDir()) => LibraryFileSchema.parse(JSON.parse(await readFile(join(dir, "library.json"), "utf8")));

describe("the token", () => {
  it("is checked with Figma, then kept in the secret store and never answered or written anywhere else", async () => {
    expect(await figma.status()).toEqual({ connected: false, handle: null });
    expect(await figma.connect(TOKEN)).toEqual({ connected: true, handle: "made-up maker" });
    expect(secrets.items.get(FIGMA_TOKEN_SERVICE)).toBe(TOKEN);
    expect(await figma.status()).toEqual({ connected: true, handle: "made-up maker" });
    expect(JSON.stringify(await figma.status())).not.toContain(TOKEN);
    expect(await everything(home)).not.toContain(TOKEN);
    // Probed against a file that does not exist, once per scope an import needs.
    expect(fake.seen.map((s) => s.path)).toEqual(["/v1/files/0000000000000000000000/images", "/v1/files/0000000000000000000000/components", "/v1/me"]);
    expect(await figma.disconnect()).toEqual({ connected: false, handle: null });
    expect(secrets.items.size).toBe(0);
  });

  it("refused by Figma is not kept, and the refusal does not hold it even when Figma echoes it", async () => {
    const wrong = `${TOKEN}-wrong`;
    const err = await figma.connect(wrong).then(() => { throw new Error("kept a refused token"); }, (e: Error & { code: string }) => e);
    expect(err).toMatchObject({ code: "FIGMA_REFUSED" });
    expect(err.message).toMatch(/refused the token/);
    expect(err.message).not.toContain(wrong);
    expect(secrets.items.size).toBe(0);
  });

  it("without a scope an import needs, says which", async () => {
    fake.scopes.delete("library_content:read");
    await expect(figma.connect(TOKEN)).rejects.toMatchObject({ code: "FIGMA_SCOPE", message: expect.stringContaining("library_content:read") });
    fake.scopes = new Set(["library_content:read"]);
    await expect(figma.connect(TOKEN)).rejects.toMatchObject({ code: "FIGMA_SCOPE", message: expect.stringContaining("file_content:read") });
  });

  it("without current_user:read is still kept, with no handle", async () => {
    fake.scopes.delete("current_user:read");
    expect(await figma.connect(TOKEN)).toEqual({ connected: true, handle: null });
  });

  it("an error Figma sends with the token in it never reaches a job", async () => {
    await connected();
    fake.before = (_req, res, url) => {
      if (!url.pathname.endsWith("/nodes")) return false;
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: 500, err: `broke while reading for ${TOKEN}` }));
      return true;
    };
    const job = await importInto();
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/Figma answered 500/);
    expect(JSON.stringify(jobs)).not.toContain(TOKEN);
  });
});

describe("a link", () => {
  it("is read for its key and node, and the wrong kinds say what is wrong", () => {
    expect(readLink(LINK)).toEqual({ key: KEY, node: "1:1" });
    expect(() => readLink(`https://www.figma.com/proto/${KEY}/Made-Up`)).toThrow(/prototype link/);
    expect(() => readLink(`https://www.figma.com/design/${KEY}/branch/BranchKey0123456/Made-Up`)).toThrow(/branch/);
    expect(() => readLink(`https://www.figma.com/board/${KEY}/Jam`)).toThrow(/not to a design file/);
    expect(() => readLink("https://example.com/design/abc")).toThrow(/not a link to a Figma file/);
    expect(() => readLink("https://www.figma.com/design/..%2F..%2Fetc/x")).toThrow(/file key/);
    expect(() => readLink(`https://www.figma.com/design/${KEY}/x?node-id=1-1%26ids%3D2`)).toThrow(/node-id/);
  });

  it("looked at gives the file, its pages and what can be picked on each, the linked node first", async () => {
    await connected();
    const look = await figma.look(`https://www.figma.com/design/${KEY}/Made-Up-Kit?node-id=2-1`);
    expect(look.file).toEqual({ key: KEY, name: "Made Up Kit", version: "42", lastModified: "2026-12-30T00:00:00Z" });
    expect(look.linked).toMatchObject({ id: "2:1", kind: "component", name: "Chip" });
    expect(look.pages.map((p) => [p.name, p.picks.map((x) => `${x.kind} ${x.id}`)])).toEqual([
      ["Components", ["component 2:1", "component_set 1:1"]],
      ["Screens", ["frame 3:1"]],
    ]);
    expect(fake.seen.map((s) => [s.path, s.query.get("depth")])).toEqual([[`/v1/files/${KEY}`, "2"]]);
  });

  it("to a file the token cannot open says so", async () => {
    await connected();
    await expect(figma.look("https://www.figma.com/design/OtherFileKey0123456/x")).rejects.toMatchObject({ code: "FIGMA_NOT_FOUND" });
  });

  it("before Figma is connected asks for the token", async () => {
    await expect(figma.look(LINK)).rejects.toMatchObject({ code: "FIGMA_NOT_CONNECTED" });
  });
});

describe("an import", () => {
  beforeEach(connected);

  it("makes the calls X5 made, fetches pictures without the token, and writes the library and the screens", async () => {
    const job = await importInto();
    expect(job.state).toBe("done");
    const api = fake.seen.filter((s) => s.path.startsWith("/v1/"));
    expect(api.map((s) => `${s.path} ${[...s.query].map(([k, v]) => `${k}=${v}`).join("&")}`)).toEqual([
      `/v1/files/${KEY} depth=1`,
      `/v1/files/${KEY}/nodes ids=1:1,2:1,3:1`,
      `/v1/images/${KEY} ids=1:22,1:32&format=svg&svg_include_id=false&svg_simplify_stroke=true`,
      `/v1/files/${KEY}/images `,
    ]);
    expect(api.every((s) => s.token === TOKEN)).toBe(true);
    const pictures = fake.seen.filter((s) => s.path.startsWith("/pictures/"));
    expect(pictures.map((s) => s.path).sort()).toEqual(["/pictures/1%3A22.svg", "/pictures/1%3A32.svg", "/pictures/fill.png"]);
    expect(pictures.every((s) => s.token === undefined)).toBe(true);
    expect(job.result!.calls).toBe(4);

    const lib = await libraryJson();
    expect(lib.source).toMatchObject({ kind: "figma", file: KEY, version: "42", importedAt: "2025-12-29T09:20:00.000Z" });
    expect(lib.license).toEqual({ id: "figma-import", scope: "user-import" });
    expect(lib.components.map((c) => c.name)).toEqual(["PushButton", "Chip"]);
    // Inter is Realm's own, so it travels with the library and draws on any computer.
    expect(await readFile(join(libraryDir(), "styles.css"), "utf8")).toMatch(/^@font-face \{ font-family: 'Inter';[^}]*url\(assets\/InterVariable\.woff2\)/);
    expect((await readdir(join(libraryDir(), "assets"))).filter((f) => f.endsWith(".svg"))).toHaveLength(1);
    expect(await readdir(join(home, "libraries"))).toEqual(["made-up-kit"]);

    const state = await boards.read(SPACE, BOARD);
    expect(state.doc.libraries).toEqual([{ id: "made-up-kit", name: "Made Up Kit", source: lib.source, license: lib.license }]);
    expect(state.doc.cards).toHaveLength(1);
    const [screen] = state.doc.cards;
    expect(screen).toMatchObject({ kind: "screen", title: "Home", x: 0, y: 0, w: 390, h: 844, uses: [{ component: "made-up-kit/PushButton", variant: { State: "Pressed" } }] });
    expect(job.result!.cards).toEqual([screen!.id]);
    expect(BoardOpSchema.parse(job.result!.undo)).toEqual({ op: "card.remove", ids: [screen!.id] });
    expect(job.result!.reports.map((r) => [r.kind, r.name, r.outcome])).toEqual([
      ["component", "PushButton", "new"], ["component", "Chip", "new"], ["screen", "Home", "added"],
    ]);
    const steps = jobs.map((j) => j.step);
    expect(steps).toContain("Reading 2 components and 1 frame");
    expect(steps).toContain("Drawing pictures");
    expect(jobs.some((j) => j.step === "Drawing pictures" && j.done === 3 && j.total === 3)).toBe(true);
    expect(steps).toContain("Placing 1 screen");
  });

  it("says it is checking the fonts only while the answer is still on its way", async () => {
    let answer!: (names: string[]) => void;
    figma = service({ fonts: new Fonts(() => new Promise((r) => { answer = r; })) });
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1"], keep: "mine" });
    await waitFor(() => jobs.at(-1)?.step === "Checking which fonts are installed");
    answer(["Plain Sans"]);
    expect((await finished(job)).state).toBe("done");
    expect(jobs.map((j) => j.step)).toContain("Reading 1 component");

    jobs = [];
    await importInto(BOARD, ["2:1"], "mine", figma);
    expect(jobs.map((j) => j.step)).not.toContain("Checking which fonts are installed");
  });

  it("kept in the board writes the library into the board's own libraries folder", async () => {
    const job = await importInto(BOARD, ["1:1"], "board");
    expect(job.state).toBe("done");
    const lib = await libraryJson(join(root, BOARD, "libraries", "made-up-kit"));
    expect(lib.license.scope).toBe("board");
    await expect(readdir(join(home, "libraries"))).rejects.toThrow();
  });

  it("places screens clear of what the board holds, as they lie to each other in Figma", async () => {
    await boards.apply(SPACE, BOARD, { op: "card.add", cards: [{ card: { id: "aaaaaa", kind: "note", x: -50, y: 30, w: 200, h: 100, z: 0, title: "", by: "you", rev: 1 }, body: "hi" }] }, "you");
    const { file, nodes } = kit();
    nodes["4:1"] = { document: frame("4:1", "Settings", box(1500, 40, 390, 844)) };
    fake.kit = { file, nodes };
    const job = await importInto(BOARD, ["3:1", "4:1"]);
    const cards = (await boards.read(SPACE, BOARD)).doc.cards.filter((c) => job.result!.cards.includes(c.id));
    expect(cards.map((c) => [c.title, c.x, c.y])).toEqual([["Home", 310, 30], ["Settings", 810, 70]]);
  });

  it("waits what Retry-After says on a 429, says so, and goes on", async () => {
    let refused = false;
    fake.before = (_req, res, url) => {
      if (refused || !url.pathname.endsWith("/nodes")) return false;
      refused = true;
      res.writeHead(429, { "retry-after": "1", "x-figma-rate-limit-type": "low" });
      res.end();
      return true;
    };
    const job = await importInto();
    expect(job.state).toBe("done");
    expect(jobs.some((j) => j.state === "waiting" && /Figma asked Realm to wait/.test(j.step) && j.waitUntil === 1_767_000_001_000)).toBe(true);
    expect(fake.seen.filter((s) => s.path.endsWith("/nodes"))).toHaveLength(2);
  });

  it("stops past two minutes of waiting and says when to try again", async () => {
    fake.before = (_req, res, url) => {
      if (!url.pathname.endsWith("/nodes")) return false;
      res.writeHead(429, { "retry-after": "600" });
      res.end();
      return true;
    };
    const job = await importInto();
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/^Figma is limiting this account's calls\. Try again after /);
    expect(fake.seen.filter((s) => s.path.endsWith("/nodes"))).toHaveLength(1);
  });

  it("cancelled leaves nothing written", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    fake.before = async (_req, res, url) => {
      if (!url.pathname.startsWith("/pictures/")) return false;
      await held;
      res.writeHead(200); res.end(url.pathname.endsWith(".svg") ? SVG : PNG);
      return true;
    };
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "3:1"], keep: "mine" });
    await waitFor(() => jobs.some((j) => j.step === "Drawing pictures"));
    expect(figma.cancel(job)).toEqual({ cancelled: true });
    release();
    expect((await finished(job)).state).toBe("cancelled");
    expect(await readdir(join(home, "libraries")).catch(() => [])).toEqual([]);
    expect((await boards.read(SPACE, BOARD)).doc.cards).toEqual([]);
  });

  it("refuses a picture whose address redirects to a local address, and writes nothing", async () => {
    fake.before = (_req, res, url) => {
      if (url.pathname !== "/pictures/fill.png") return false;
      res.writeHead(302, { location: `http://127.0.0.1:${new URL(fake.url).port}/pictures/inside.png` });
      res.end();
      return true;
    };
    const job = await importInto();
    expect(job.state).toBe("failed");
    expect(job.error).toMatch(/private or local address/);
    expect(fake.seen.some((s) => s.path === "/pictures/inside.png")).toBe(false);
    expect(await readdir(join(home, "libraries")).catch(() => [])).toEqual([]);
  });

  it("stays failed when another picture lands after the one that failed", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    let landed = false;
    fake.before = async (_req, res, url) => {
      if (url.pathname.endsWith(".svg")) {
        await held;
        res.on("finish", () => { landed = true; });
        return false;
      }
      if (url.pathname !== "/pictures/fill.png") return false;
      res.writeHead(200); res.end("not a picture");
      return true;
    };
    expect((await importInto()).state).toBe("failed");
    const said = jobs.length;
    release();
    await waitFor(() => landed);
    await new Promise((r) => setTimeout(r, 50));
    expect(jobs.slice(said)).toEqual([]);
    expect((await figma.job(SPACE, BOARD))!.state).toBe("failed");
  });

  it("refuses a picture that is not what it claims", async () => {
    fake.before = (_req, res, url) => {
      if (!url.pathname.endsWith(".svg")) return false;
      res.writeHead(200); res.end("<html><script>alert(1)</script></html>");
      return true;
    };
    const job = await importInto();
    expect(job.error).toMatch(/not the SVG it was asked for/);
  });

  it("keeps a hostile name to a safe id, inside its folder, and escaped in what it writes", async () => {
    const hostile = "../../<script>alert(1)</script> Kit";
    const { file, nodes } = kit({ buttonName: hostile });
    (file as { name: string }).name = "../../../etc/passwd";
    fake.kit = { file, nodes };
    const job = await importInto(BOARD, ["1:1"]);
    expect(job.state).toBe("done");
    expect(await readdir(join(home, "libraries"))).toEqual(["etc-passwd"]);
    const lib = await libraryJson(join(home, "libraries", "etc-passwd"));
    expect(lib.components[0]!.name).toBe("ScriptAlert1ScriptKit");
    const all = await everything(join(home, "libraries"));
    expect(all).not.toContain("<script>");
  });

  it("again updates components in place, keeps one edited here, and keeps one gone from Figma", async () => {
    await importInto(BOARD, ["1:1", "2:1"]);
    const first = await libraryJson();
    const chipFile = join(libraryDir(), first.components[1]!.variants[0]!.file);
    const edited = (await readFile(chipFile, "utf8")).replace("</div>", "<b>mine</b></div>");
    await writeFile(chipFile, edited);

    // Figma's file moves on: the button is recoloured and renamed, and the chip's set is gone.
    const { file, nodes } = kit({ buttonFill: solid(1, 0, 0), buttonName: "Button Renamed", chip: true });
    fake.kit = { file, nodes };
    const job = await importInto(BOARD, ["1:1", "2:1"]);
    expect(job.state).toBe("done");
    const second = await libraryJson();
    expect(second.components.map((c) => c.name)).toEqual(["PushButton", "Chip"]);
    expect(second.components[0]!.variants.map((v) => v.file)).toEqual(first.components[0]!.variants.map((v) => v.file));
    expect(await readFile(join(libraryDir(), "styles.css"), "utf8")).toContain("rgb(255 0 0)");
    expect(await readFile(chipFile, "utf8")).toBe(edited);
    expect(job.result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "updated"], ["Chip", "kept"]]);

    // Edited here still: imported again while Figma has it, it is kept again.
    expect((await importInto(BOARD, ["1:1", "2:1"])).result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "updated"], ["Chip", "kept"]]);
    expect(await readFile(chipFile, "utf8")).toBe(edited);

    // Then the chip is gone from Figma: it stays, and the report says so.
    fake.kit = kit({ chip: false });
    const third = await importInto(BOARD, ["1:1", "2:1"]);
    expect((await libraryJson()).components.map((c) => c.name)).toEqual(["PushButton", "Chip"]);
    expect(third.result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "updated"], ["Chip", "gone"]]);
    expect(await readFile(chipFile, "utf8")).toBe(edited);
  });

  it("with Take Figma's writes over a component edited here, and keeps every other as it was", async () => {
    await importInto(BOARD, ["1:1", "2:1"]);
    const first = await libraryJson();
    const chipFile = join(libraryDir(), first.components[1]!.variants[0]!.file);
    const fromFigma = await readFile(chipFile, "utf8");
    await writeFile(chipFile, fromFigma.replace("</div>", "<b>mine</b></div>"));
    const buttonFile = join(libraryDir(), first.components[0]!.variants[0]!.file);
    await writeFile(buttonFile, (await readFile(buttonFile, "utf8")).replace("</div>", "<b>mine too</b></div>"));

    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1"], keep: "mine", replace: ["2:1"] });
    const done = await finished(job);
    expect(done.result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "kept"], ["Chip", "updated"]]);
    expect(await readFile(chipFile, "utf8")).toBe(fromFigma);
    expect(await readFile(buttonFile, "utf8")).toContain("<b>mine too</b>");
  });

  it("again keeps everything in the library that no import wrote", async () => {
    await importInto(BOARD, ["1:1"]);
    const dir = libraryDir();
    const at = (...p: string[]) => join(dir, ...p);
    const imported = await libraryJson();
    const pictures = (await readdir(at("assets"))).filter((name) => !name.endsWith(".woff2"));
    expect(pictures.length).toBeGreaterThan(0);
    const css = await readFile(at("styles.css"), "utf8");
    await writeFile(at("styles.css"), `@import url("mine.css");\n:root { --mine: 1px; }\n\n${css}\n/* My overrides */\n.mine { gap: var(--mine); }\n`);
    await writeFile(at("mine.css"), ".more { gap: 2px; }\n");
    await writeFile(at("Read me first.md"), "Notes of my own\n");
    await mkdir(at("notes"));
    await writeFile(at("notes", ".hidden"), "kept too\n");
    await symlink("mine.css", at("linked.css"));
    await writeFile(at("c", "Spare.html"), "<p>spare</p>\n");
    await writeFile(at("c", "chip.html"), "<div class=\"mine\">My chip</div>\n");
    for (const name of pictures) await writeFile(at("assets", name), "redrawn here");
    await writeFile(at("library.json"), JSON.stringify({ ...imported, note: "ours", components: [...imported.components, { name: "Chip", properties: {}, variants: [{ props: {}, file: "c/chip.html" }] }] }));

    fake.kit = kit({ buttonFill: solid(1, 0, 0), chip: true });
    for (let again = 0; again < 2; again++) {
      const job = await importInto(BOARD, ["1:1", "2:1"]);
      expect(job.state).toBe("done");
      const styles = await readFile(at("styles.css"), "utf8");
      expect(styles.startsWith(`@import url("mine.css");\n:root { --mine: 1px; }`)).toBe(true);
      expect(styles.split(":root { --mine: 1px; }")).toHaveLength(2);
      expect(styles.split("/* My overrides */\n.mine { gap: var(--mine); }")).toHaveLength(2);
      expect(styles.split("@font-face")).toHaveLength(css.split("@font-face").length);
      expect(styles).toContain("rgb(255 0 0)");
      expect(await readFile(at("mine.css"), "utf8")).toBe(".more { gap: 2px; }\n");
      expect(await readFile(at("Read me first.md"), "utf8")).toBe("Notes of my own\n");
      expect(await readFile(at("notes", ".hidden"), "utf8")).toBe("kept too\n");
      expect(await readlink(at("linked.css"))).toBe("mine.css");
      expect(await readFile(at("c", "Spare.html"), "utf8")).toBe("<p>spare</p>\n");
      expect(await readFile(at("c", "chip.html"), "utf8")).toBe("<div class=\"mine\">My chip</div>\n");
      for (const name of pictures) expect(await readFile(at("assets", name), "utf8")).toBe("redrawn here");
      const now = await libraryJson();
      expect(now).toMatchObject({ note: "ours" });
      // Figma's chip takes another name and file beside the one made here.
      expect(now.components.map((c) => [c.name, c.variants.at(-1)!.file])).toEqual([["PushButton", imported.components[0]!.variants.at(-1)!.file], ["Chip2", "c/chip-2.html"], ["Chip", "c/chip.html"]]);
    }
  });

  it("again keeps a component whose entry in library.json was changed here, and drops only the files its update replaces", async () => {
    await importInto(BOARD, ["1:1", "2:1"]);
    const first = await libraryJson();
    const [button, chip] = first.components;
    await writeFile(join(libraryDir(), "library.json"), JSON.stringify({ ...first, components: [button, { ...chip, use: "For filters" }] }));

    // The pressed variant is gone from Figma.
    const next = kit({ chip: true });
    const set = next.nodes["1:1"]!.document as { children: unknown[] };
    set.children = set.children.slice(0, 1);
    fake.kit = next;
    const job = await importInto(BOARD, ["1:1", "2:1"]);
    expect(job.result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "updated"], ["Chip", "kept"]]);
    expect((await libraryJson()).components[1]).toMatchObject({ name: "Chip", use: "For filters" });
    expect((await readdir(join(libraryDir(), "c"))).map((f) => `c/${f}`).sort()).toEqual([button!.variants[0]!.file, chip!.variants[0]!.file].sort());
  });

  it("one per board: a second into the same board is refused while the first runs; two boards run at once", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    fake.before = async (_req, _res, url) => { if (url.pathname.endsWith("/nodes")) await held; return false; };
    const a = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "3:1"], keep: "mine" });
    await expect(figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1"], keep: "mine" })).rejects.toMatchObject({ code: "BUSY" });
    const b = await figma.start({ spaceId: SPACE, board: "boards/two.board", link: LINK, nodes: ["1:1", "3:1"], keep: "mine" });
    release();
    expect((await finished(a.job)).state).toBe("done");
    expect((await finished(b.job)).state).toBe("done");
    expect(await readdir(join(home, "libraries"))).toEqual(["made-up-kit"]);
    expect((await boards.read(SPACE, "boards/two.board")).doc.cards).toHaveLength(1);
    expect((await figma.job(SPACE, BOARD))!.state).toBe("done");
  });

  it("is written beside the old library and renamed into place, so a failure leaves the old one whole", async () => {
    await importInto(BOARD, ["1:1"]);
    const before = await everything(libraryDir());
    fake.kit = kit({ buttonFill: solid(1, 0, 0) });
    const failing = service({ beforeSwap: async () => { throw new Error("disk full"); } });
    const job = await importInto(BOARD, ["1:1"], "mine", failing);
    expect(job.state).toBe("failed");
    expect(await everything(libraryDir())).toBe(before);
    expect(await readdir(join(home, "libraries"))).toEqual(["made-up-kit"]);
    failing.close();
  });
});

describe("the fidelity check", () => {
  type Run = Parameters<FigmaScore["run"]>[0];
  /** A check that marks the Chip as Figma's picture and keeps the rest, and what it was handed. */
  const check = (o: { ready?: boolean; run?: (input: Run) => ReturnType<FigmaScore["run"]> } = {}) => {
    const handed: Run[] = [];
    const score: FigmaScore = {
      ready: () => o.ready ?? true,
      run: async (input) => {
        handed.push(input);
        if (o.run) return o.run(input);
        input.progress(1, 2);
        input.progress(2, 2);
        const library = structuredClone(input.library);
        (library.components[1] as Record<string, unknown>).picture = { why: "Chip: it does not look like Figma's." };
        return { library, files: input.files, scores: new Map([["1:1", { kind: "editable" as const, why: "Every variant looks like Figma's." }], ["2:1", { kind: "picture" as const, why: "Chip: it does not look like Figma's." }]]) };
      },
    };
    return { score, handed };
  };
  const pngCalls = () => fake.seen.filter((s) => s.path.startsWith("/v1/images/") && s.query.get("format") === "png");

  it("scores every component against Figma's picture of each variant, and says how far it has got", async () => {
    await connected();
    const { score, handed } = check();
    const svc = service({ score });
    const job = await importInto(BOARD, ["1:1", "2:1"], "mine", svc);
    expect(job.state).toBe("done");
    expect(pngCalls()[0]!.query.get("ids")!.split(",").sort()).toEqual(["1:2", "1:3", "2:1"]);
    expect([...handed[0]!.pngs.keys()].sort()).toEqual(["1:2", "1:3", "2:1"]);
    expect(jobs.filter((j) => j.step.startsWith("Checking")).map((j) => [j.step, j.done, j.total])).toEqual([
      ["Checking components against Figma", 0, 2], ["Checking components against Figma", 1, 2], ["Checking components against Figma", 2, 2],
    ]);
    expect(job.result!.reports.map((r) => [r.name, r.score?.kind])).toEqual([["PushButton", "editable"], ["Chip", "picture"]]);
    expect(job.result!.notices).not.toContain(NOT_CHECKED);
    const saved = LibraryFileSchema.parse(JSON.parse(await readFile(join(home, "libraries/made-up-kit/library.json"), "utf8")));
    expect(saved.components[1]).toHaveProperty("picture");
    svc.close();
  });

  it("with no window to draw in, asks Figma for no picture and brings the components in as converted, saying so once", async () => {
    await connected();
    const { score, handed } = check({ ready: false });
    const svc = service({ score });
    const job = await importInto(BOARD, ["1:1", "2:1"], "mine", svc);
    expect(job.state).toBe("done");
    expect(handed).toEqual([]);
    expect(pngCalls()).toEqual([]);
    expect(job.result!.notices.filter((n) => n === NOT_CHECKED)).toHaveLength(1);
    expect(job.result!.reports.every((r) => r.score === undefined)).toBe(true);
    svc.close();
  });

  it("goes on as converted when the window goes while it checks", async () => {
    await connected();
    const { score } = check({ run: async () => { throw new NotChecked("gone"); } });
    const svc = service({ score });
    const job = await importInto(BOARD, ["1:1", "2:1"], "mine", svc);
    expect(job.state).toBe("done");
    expect(job.result!.notices).toContain(NOT_CHECKED);
    svc.close();
  });

  it("stops when cancelled while it checks, and writes nothing", async () => {
    await connected();
    let started!: () => void;
    const checking = new Promise<void>((r) => { started = r; });
    const { score } = check({
      run: (input) => new Promise((_, reject) => {
        started();
        input.signal.addEventListener("abort", () => reject(input.signal.reason), { once: true });
      }),
    });
    const svc = service({ score });
    const { job } = await svc.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1"], keep: "mine" });
    await checking;
    expect(svc.cancel(job)).toEqual({ cancelled: true });
    expect((await finished(job)).state).toBe("cancelled");
    expect(await readdir(join(home, "libraries"))).toEqual([]);
    svc.close();
  });
});

describe("the client", () => {
  it("never puts the token in what it throws, even when Figma's answer holds it", async () => {
    fake.before = (_req, res) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: 500, err: `could not read for ${TOKEN}` }));
      return true;
    };
    const err = await new FigmaClient({ token: TOKEN, base: fake.url }).nodes(KEY, ["1:1"]).catch((e: Error) => e);
    expect(err.message).toMatch(/^Figma answered 500: could not read for …\.$/);
  });
});

describe("a picture's address", () => {
  it("is fetched over https only, and never from a private or local address", async () => {
    await expect(fetchPicture("http://example.com/a.png", "png")).rejects.toThrow(/not https/);
    for (const host of ["127.0.0.1", "10.0.0.8", "192.168.1.2", "169.254.169.254", "[::1]", "[::ffff:127.0.0.1]", "[::ffff:a00:1]", "0.0.0.0", "0.1.2.3"]) {
      await expect(fetchPicture(`https://${host}/a.png`, "png")).rejects.toThrow(/private or local address/);
    }
  });
});
