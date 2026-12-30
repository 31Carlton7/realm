import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
import { KEY, LINK, PNG, SPACE, SVG, TOKEN, box, fakeFigma, frame, kit, solid, type Fake } from "./figma-fixture";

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
    // The calls that need nothing of each other go side by side, so only which calls were made is fixed, not their order.
    expect(api.map((s) => `${s.path} ${[...s.query].map(([k, v]) => `${k}=${v}`).join("&")}`).sort()).toEqual([
      `/v1/files/${KEY} depth=1`,
      `/v1/files/${KEY}/images `,
      `/v1/files/${KEY}/nodes ids=1:1,2:1,3:1`,
      `/v1/images/${KEY} ids=1:22,1:32&format=svg&svg_include_id=false&svg_simplify_stroke=true`,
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
    expect(job.result!.undo.map((op) => BoardOpSchema.parse(op))).toEqual([{ op: "card.remove", ids: [screen!.id] }]);
    expect(job.result!.reports.map((r) => [r.kind, r.name, r.outcome])).toEqual([
      ["component", "PushButton", "new"], ["component", "Chip", "new"], ["screen", "Home", "added"],
    ]);
    // Figma's own name goes with a part whose made name differs, for the Done list and the Library to show.
    expect(job.result!.reports.map((r) => r.figmaName)).toEqual(["Push Button", undefined, undefined]);
    expect(lib.components.map((c) => (c as { figma?: { name?: string } }).figma?.name)).toEqual(["Push Button", undefined]);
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

  it("asks for the file and its nodes, then the three lists of pictures, side by side", async () => {
    const asked = (path: string) => fake.seen.some((s) => s.path === path);
    const alongside: string[] = [];
    fake.before = async (_req, _res, url) => {
      // Each holds its answer until the call it needs nothing of has been asked: one after another, it never is.
      const other = url.pathname === `/v1/files/${KEY}/nodes` ? `/v1/files/${KEY}`
        : url.pathname === `/v1/images/${KEY}` ? `/v1/files/${KEY}/images` : null;
      if (other) await waitFor(() => asked(other), { timeout: 2_000 }).then(() => alongside.push(url.pathname), () => {});
      return false;
    };
    const job = await importInto();
    expect(job.state).toBe("done");
    expect(alongside).toEqual([`/v1/files/${KEY}/nodes`, `/v1/images/${KEY}`]);
  });

  it("waits once for every call Figma refused at the same time, and each goes on after it", async () => {
    const refused = new Set<string>();
    fake.before = (_req, res, url) => {
      if (!url.pathname.endsWith("/images") && !url.pathname.startsWith("/v1/images/")) return false;
      if (refused.has(url.pathname)) return false;
      refused.add(url.pathname);
      res.writeHead(429, { "retry-after": "1" });
      res.end();
      return true;
    };
    const job = await importInto();
    expect(job.state).toBe("done");
    expect(refused.size).toBe(2);
    expect(new Set(jobs.filter((j) => j.state === "waiting").map((j) => j.waitUntil))).toEqual(new Set([1_767_000_001_000]));
    expect(fake.seen.filter((s) => s.path === `/v1/images/${KEY}`)).toHaveLength(2);
    expect(fake.seen.filter((s) => s.path === `/v1/files/${KEY}/images`)).toHaveLength(2);
  });

  it("cancelled while Figma asked it to wait, stops every call that waits", async () => {
    fake.before = (_req, res, url) => {
      if (!url.pathname.endsWith("/images") && !url.pathname.startsWith("/v1/images/")) return false;
      res.writeHead(429, { "retry-after": "60" });
      res.end();
      return true;
    };
    const { job } = await figma.start({ spaceId: SPACE, board: BOARD, link: LINK, nodes: ["1:1", "2:1", "3:1"], keep: "mine" });
    await waitFor(() => jobs.some((j) => j.state === "waiting"));
    const sent = fake.seen.length;
    expect(figma.cancel(job)).toEqual({ cancelled: true });
    expect((await finished(job)).state).toBe("cancelled");
    expect(fake.seen.length).toBe(sent);
  });

  it("never runs its progress backwards", async () => {
    const job = await importInto();
    expect(job.state).toBe("done");
    for (const step of new Set(jobs.map((j) => j.step))) {
      const counts = jobs.filter((j) => j.step === step && j.total > 0).map((j) => j.done);
      expect(counts).toEqual([...counts].sort((a, b) => a - b));
    }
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

    // Edited here still: imported again while Figma has it, it is kept again, and the button Figma left as it was is unchanged.
    expect((await importInto(BOARD, ["1:1", "2:1"])).result!.reports.map((r) => [r.name, r.outcome])).toEqual([["PushButton", "unchanged"], ["Chip", "kept"]]);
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

  it("draws a component brought in alone with those the library already holds, and leaves theirs whole", async () => {
    await connected();
    const styled = (chip: boolean) => {
      const styles = { "S:1": { key: "s1", name: "Brand", styleType: "FILL" }, "S:2": { key: "s2", name: "Quiet", styleType: "FILL" } };
      const { file, nodes } = kit();
      const icon = (id: string) => frame(id, "Icon", box(0, 0, 8, 8), { type: "INSTANCE", componentId: "9:1", fills: [solid(1, 1, 1)], componentPropertyReferences: { mainComponent: "Icon#1:9" } });
      for (const v of nodes["1:1"]!.document.children!) Object.assign(v, { styles: { fill: "S:1" }, children: [...v.children!, icon(`${v.id}9`)] });
      const doc = nodes["2:1"]!.document;
      doc.styles = { fill: "S:2" };
      if (chip) doc.children = [frame("2:2", "Push Button", box(0, 100, 80, 24), { type: "INSTANCE", componentId: "1:2", componentProperties: { "Label#1:0": { type: "TEXT", value: "Hi" }, "Icon#1:9": { type: "INSTANCE_SWAP", value: "9:1" } }, children: [icon("I2:2;1:29")] })];
      for (const id of ["1:1", "2:1"]) nodes[id]!.styles = styles;
      return { file, nodes };
    };
    fake.kit = styled(false);
    const { score, handed } = check({ run: async (input) => ({ library: input.library, files: input.files, scores: new Map() }) });
    const svc = service({ score });
    await importInto(BOARD, ["1:1", "2:1"], "mine", svc);
    const before = await libraryJson();
    fake.kit = styled(true);
    await importInto(BOARD, ["2:1"], "mine", svc);

    const { files, folder, fonts } = handed[1]!;
    const text = (path: string) => Buffer.from(folder.get(path) ?? "").toString("utf8");
    const button = before.components[0]!;
    // The icon is the one the button holds, so the instance need not say it.
    expect(text("c/chip.html")).toMatch(/data-rc="made-up-kit\/PushButton" data-variant="State=Rest" data-prop-label="Hi"><\/div>/);
    expect(LibraryFileSchema.parse(JSON.parse(text("library.json"))).components.map((c) => c.name)).toEqual(["Chip", "PushButton"]);
    for (const v of button.variants) expect(text(v.file)).toBe(await readFile(join(libraryDir(), v.file), "utf8"));
    expect([...folder.keys()].filter((f) => f.endsWith(".svg"))).toHaveLength(1);
    expect(text("styles.css")).toContain("/* PushButton */");
    expect(fonts.map((f) => f.family)).toEqual(["Inter"]);
    expect([...files.keys()]).not.toContain(button.variants[0]!.file);

    // What the button is drawn with is still there: its font, and the token only it names.
    const styles = await readFile(join(libraryDir(), "styles.css"), "utf8");
    expect(styles.split("@font-face")).toHaveLength(2);
    const tokens = JSON.parse(await readFile(join(libraryDir(), "tokens.json"), "utf8")) as { color: Record<string, string> };
    expect(Object.keys(tokens.color).sort()).toEqual(["brand", "quiet"]);
    svc.close();
  });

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
    // A picture says how many of its variants did not match and which differed most.
    expect(job.result!.reports[1]!.score).toMatchObject({ failed: 1, variants: 1, worst: { name: "Chip", what: "it does not look like Figma's" } });
    expect(job.result!.reports[0]!.score).not.toHaveProperty("failed");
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
  it("keeps to four calls in flight however many are asked for", async () => {
    let now = 0, most = 0;
    fake.before = async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 20));
      now--;
      return false;
    };
    const client = new FigmaClient({ token: TOKEN, base: fake.url });
    await Promise.all(Array.from({ length: 10 }, () => client.nodes(KEY, ["1:1"])));
    expect(most).toBe(4);
    expect(client.calls).toBe(10);
  });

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
