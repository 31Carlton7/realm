import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cp, mkdir, readFile, readdir, rename, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { z } from "zod";
import { BoardOpSchema, shownSections, type CanvasChangedSchema } from "@realm/contracts";
import { hashText } from "../documents/files";
import { waitFor } from "../test-utils";
import { BoardService } from "./board-service";

/** How long a card's write takes to return once the file is in place. */
const slow = vi.hoisted(() => ({ ms: 0 }));
vi.mock("../documents/files", async (original) => {
  const real = await original<typeof import("../documents/files")>();
  return {
    ...real,
    writeDocument: async (...args: Parameters<typeof real.writeDocument>) => {
      const out = await real.writeDocument(...args);
      if (slow.ms) await new Promise((r) => setTimeout(r, slow.ms));
      return out;
    },
  };
});

const SPACE = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const FIXTURES = join(__dirname, "fixtures");

let root: string;
let events: z.infer<typeof CanvasChangedSchema>[];
let svc: BoardService;
const file = (...p: string[]) => join(root, "boards", ...p);
const text = (...p: string[]) => readFile(file(...p), "utf8");
/** Through the schema first, as an op arrives over the wire. */
const apply = async (board: string, op: z.input<typeof BoardOpSchema>, by = "you") => svc.apply(SPACE, `boards/${board}`, BoardOpSchema.parse(op), by);
const read = (board: string, bodies: string[] = []) => svc.read(SPACE, `boards/${board}`, bodies);
/** Saved the way an agent's Edit tool saves: a whole new file renamed into place. */
const put = async (path: string, body: string) => { await writeFile(join(root, "put.tmp"), body); await rename(join(root, "put.tmp"), path); };
const quiet = () => new Promise((r) => setTimeout(r, 120));
const card = (id: string, extra: Record<string, unknown> = {}) => ({ card: { id, kind: "note", x: 0, y: 0, w: 100, h: 100, ...extra }, body: `# ${id}\n` });

beforeEach(async () => {
  root = tempDir("realm-boards-");
  await cp(FIXTURES, join(root, "boards"), { recursive: true });
  events = [];
  svc = new BoardService({
    folders: () => ({ primary: root, all: [root] }),
    publish: (e) => { events.push(e); },
    now: () => 1_767_000_000_000,
    watchDebounceMs: 5,
  });
});
afterEach(() => { slow.ms = 0; svc.close(); });

describe("reading", () => {
  it("reads the cards, their bodies on request, and comments, without touching the file", async () => {
    const before = await text("settings.board", "board.json");
    const s = await read("settings.board", ["9b03de"]);
    expect(s.board).toBe("boards/settings.board");
    expect(s.doc.cards.map((c) => c.id)).toEqual(["c7f2a1", "9b03de"]);
    expect(s.bodies).toEqual([{ id: "9b03de", text: "# Why A\n\nOne column reads in one pass.\n", hash: expect.any(String) }]);
    expect(s.comments.threads[0]!.messages[0]!.text).toBe("Bigger title?");
    await svc.select(SPACE, "boards/settings.board", ["c7f2a1"]);
    expect((await read("settings.board")).selection).toEqual(["c7f2a1"]);
    expect(await text("settings.board", "board.json")).toBe(before);
  });

  it("reads a section with no whole place as costing only itself: kept in the file, not drawn, and given a place by section.set", async () => {
    const s = await read("half-section.board");
    expect(s.broken).toBeNull();
    expect(shownSections(s.doc.sections).map((x) => x.id)).toEqual(["5ec001"]);
    await apply("half-section.board", { op: "board.set", title: "Renamed" });
    const doc = JSON.parse(await text("half-section.board", "board.json"));
    expect(doc.sections[1]).toEqual({ id: "5ec002", name: "No width", x: 700, y: 0, h: 400 });
    await apply("half-section.board", { op: "section.set", id: "5ec002", fields: { w: 300 } });
    expect(shownSections((await read("half-section.board")).doc.sections).map((x) => x.id)).toEqual(["5ec001", "5ec002"]);
  });

  it("removes a section with no place with nothing to put back", async () => {
    const r = await apply("half-section.board", { op: "section.remove", ids: ["5ec002"] });
    expect(r.inverse).toBeNull();
    expect((await read("half-section.board")).doc.sections.map((x) => x.id)).toEqual(["5ec001"]);
  });

  it("keeps a later version's fields and cards through a write", async () => {
    await apply("later.board", { op: "card.set", id: "0a0a0a", fields: { x: 50 } });
    const doc = JSON.parse(await text("later.board", "board.json"));
    expect(doc.grid).toEqual({ snap: 8, visible: true });
    expect(doc.sections[0].cards).toEqual(["0a0a0a"]);
    expect(doc.cards[0]).toMatchObject({ x: 50, colour: "teal", locked: true, rev: 2 });
    expect(doc.cards[1]).toMatchObject({ kind: "table", columns: ["a", "b"] });
    expect(doc.variants[0].port).toBe(5174);
  });
});

describe("one writer", () => {
  it("adds thirty cards in one write and one event, and its inverse removes them", async () => {
    await read("settings.board");
    const out = await apply("settings.board", { op: "card.add", cards: Array.from({ length: 30 }, (_, i) => card(i.toString(16).padStart(6, "0"))) }, "agent");
    expect(events).toHaveLength(1);
    expect(events[0]!.cards).toHaveLength(30);
    const doc = JSON.parse(await text("settings.board", "board.json"));
    expect(doc.cards).toHaveLength(32);
    expect(doc.cards[2]).toMatchObject({ file: "cards/000000.md", by: "agent", rev: 1 });
    expect(await text("settings.board", "cards", "00001d.md")).toBe("# 00001d\n");
    expect(out.inverse).toEqual({ op: "card.remove", ids: out.cards });
  });

  it("re-reads an outside write first, so moving a card keeps what someone else changed in it", async () => {
    await read("settings.board");
    const doc = JSON.parse(await text("settings.board", "board.json"));
    doc.cards[0].title = "A: one column, by the agent";
    doc.cards[1].title = "Why A, by the agent";
    await writeFile(file("settings.board", "board.json"), JSON.stringify(doc));
    await apply("settings.board", { op: "card.set", id: "c7f2a1", fields: { x: 200, y: 40 } });
    const after = JSON.parse(await text("settings.board", "board.json"));
    expect(after.cards[0]).toMatchObject({ title: "A: one column, by the agent", x: 200, y: 40, rev: 5 });
    expect(after.cards[1].title).toBe("Why A, by the agent");
  });

  it("refuses to set a card's own fields or a variant's path", async () => {
    await expect(apply("settings.board", { op: "card.set", id: "c7f2a1", fields: { file: "../x" } as never })).rejects.toMatchObject({ code: "BAD_FIELD" });
    await expect(apply("settings.board", { op: "board.set", variants: [{ id: "b", name: "B", branch: "b", platform: "web", path: "/Users/x/wt" }] })).rejects.toMatchObject({ code: "BAD_FIELD" });
  });

  it("answers each op with its inverse", async () => {
    const set = await apply("settings.board", { op: "card.set", id: "9b03de", fields: { x: 9, title: "New" } });
    expect(set.inverse).toEqual({ op: "card.set", id: "9b03de", fields: { x: 0, title: "Why A" } });
    await apply("settings.board", set.inverse!);
    expect(JSON.parse(await text("settings.board", "board.json")).cards[1]).toMatchObject({ x: 0, title: "Why A" });
    const titled = await apply("settings.board", { op: "board.set", title: "Renamed" });
    expect(titled.inverse).toEqual({ op: "board.set", title: "Settings page options" });
  });
});

describe("card bodies", () => {
  it("writes through the base hash, and answers a stale save with what is there instead of writing", async () => {
    const { hash } = (await read("settings.board", ["9b03de"])).bodies[0]!;
    await writeFile(file("settings.board", "cards", "9b03de.md"), "# The agent's version\n");
    const stale = await apply("settings.board", { op: "card.body", id: "9b03de", text: "# Mine\n", baseHash: hash });
    expect(stale.conflict).toEqual({ id: "9b03de", currentText: "# The agent's version\n", currentHash: hashText("# The agent's version\n") });
    expect(await text("settings.board", "cards", "9b03de.md")).toBe("# The agent's version\n");
    const mine = await apply("settings.board", { op: "card.body", id: "9b03de", text: "# Mine\n", baseHash: stale.conflict!.currentHash });
    expect(mine.conflict).toBeNull();
    expect(await text("settings.board", "cards", "9b03de.md")).toBe("# Mine\n");
    expect(mine.inverse).toEqual({ op: "card.body", id: "9b03de", text: "# The agent's version\n", baseHash: hashText("# Mine\n") });
  });
});

describe("a broken board.json", () => {
  it("is never written over: the last good board shows read-only, and restore keeps the broken file first", async () => {
    await read("settings.board");
    const broken = '{\n  "format": "realm-board/1",\n  "cards": [\n';
    await writeFile(file("settings.board", "board.json"), broken);
    const s = await read("settings.board");
    expect(s.broken).toMatchObject({ file: "board.json", line: 3 });
    expect(s.doc.cards).toHaveLength(2);
    await expect(apply("settings.board", { op: "card.set", id: "c7f2a1", fields: { x: 1 } })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
    await expect(apply("settings.board", { op: "card.remove", ids: ["c7f2a1"] })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
    expect(await text("settings.board", "board.json")).toBe(broken);
    expect(await text("settings.board", "cards", "c7f2a1.html")).toContain("Settings");

    const restored = await svc.restore(SPACE, "boards/settings.board");
    expect(restored.broken).toBeNull();
    expect(await text("settings.board", "board.json.broken")).toBe(broken);
    expect(JSON.parse(await text("settings.board", "board.json")).cards).toHaveLength(2);

    await writeFile(file("settings.board", "board.json"), "{ second");
    await svc.restore(SPACE, "boards/settings.board");
    expect(await text("settings.board", "board.json.broken")).toBe(broken);
    expect(await text("settings.board", "board.json-2.broken")).toBe("{ second");
  });

  it("is well again once a read that failed works, even with the file unchanged", async () => {
    await read("settings.board");
    await rename(file("settings.board", "board.json"), file("settings.board", "aside.json"));
    await mkdir(file("settings.board", "board.json"));
    expect((await read("settings.board")).broken).not.toBeNull();
    await rename(file("settings.board", "board.json"), file("settings.board", "folder"));
    await rename(file("settings.board", "aside.json"), file("settings.board", "board.json"));
    expect((await read("settings.board")).broken).toBeNull();
  });

  it("with no last good board, restores nothing and leaves the file as it is", async () => {
    const before = await text("broken.board", "board.json");
    const s = await read("broken.board");
    expect(s.broken).toMatchObject({ line: 5, message: "Unexpected end of JSON input" });
    await expect(svc.restore(SPACE, "boards/broken.board")).rejects.toMatchObject({ code: "NO_LAST_GOOD" });
    await expect(apply("broken.board", { op: "card.add", cards: [card("abcdef")] })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
    expect(await text("broken.board", "board.json")).toBe(before);
    expect(await readdir(file("broken.board"))).toEqual(["board.json"]);
  });
});

describe("the bin", () => {
  it("moves a removed card's file into .bin, under a new name on a clash, and restores it", async () => {
    await mkdir(file("settings.board", ".bin"));
    await writeFile(file("settings.board", ".bin", "9b03de.md"), "an older card by this name");
    const out = await apply("settings.board", { op: "card.remove", ids: ["9b03de"] });
    expect(out.inverse).toEqual({ op: "card.restore", ids: ["9b03de"] });
    expect(await text("settings.board", ".bin", "9b03de-2.md")).toBe("# Why A\n\nOne column reads in one pass.\n");
    expect(await text("settings.board", ".bin", "9b03de.md")).toBe("an older card by this name");
    const doc = JSON.parse(await text("settings.board", "board.json"));
    expect(doc.cards.map((c: { id: string }) => c.id)).toEqual(["c7f2a1"]);
    expect(doc.removed[0]).toMatchObject({ card: { id: "9b03de", file: "cards/9b03de.md" }, bin: ".bin/9b03de-2.md" });

    await apply("settings.board", out.inverse!);
    expect(await text("settings.board", "cards", "9b03de.md")).toBe("# Why A\n\nOne column reads in one pass.\n");
    expect(await text("settings.board", ".bin", "9b03de.md")).toBe("an older card by this name");
    expect(JSON.parse(await text("settings.board", "board.json")).removed).toEqual([]);
  });
});

describe("removing and restoring", () => {
  it("takes a card named twice off once, and leaves the others", async () => {
    const out = await apply("settings.board", { op: "card.remove", ids: ["9b03de", "9b03de"] });
    expect(out.cards).toEqual(["9b03de"]);
    const { doc } = await read("settings.board");
    expect(doc.cards.map((c) => c.id)).toEqual(["c7f2a1"]);
    expect(doc.removed).toHaveLength(1);
  });

  it("leaves a file where it is while another card uses it", async () => {
    const twin = { id: "aaaaaa", kind: "note", file: "cards/9b03de.md", x: 0, y: 0, w: 100, h: 100, title: "", by: "you" };
    await apply("settings.board", { op: "card.add", cards: [{ card: twin }] });
    await apply("settings.board", { op: "card.remove", ids: ["9b03de"] });
    expect((await read("settings.board", ["aaaaaa"])).bodies[0]!.text).toMatch(/^# Why A/);
    await apply("settings.board", { op: "card.remove", ids: ["aaaaaa"] });
    expect(await readdir(file("settings.board", ".bin"))).toEqual(["9b03de.md"]);
  });

  it("moves nothing out of the bin when one of the ids is not in it", async () => {
    await apply("settings.board", { op: "card.remove", ids: ["9b03de"] });
    await expect(apply("settings.board", { op: "card.restore", ids: ["9b03de", "ffffff"] })).rejects.toThrow(/ffffff/);
    expect(await readdir(file("settings.board", ".bin"))).toEqual(["9b03de.md"]);
    await apply("settings.board", { op: "card.restore", ids: ["9b03de"] });
    expect((await read("settings.board", ["9b03de"])).bodies).toHaveLength(1);
  });
});

describe("safety", () => {
  it("makes no folder outside the board through a linked folder", async () => {
    const outside = tempDir("realm-boards-out-");
    await symlink(outside, file("settings.board", "cards", "out"));
    await expect(apply("settings.board", { op: "card.add", cards: [card("aaaaaa", { file: "cards/out/new/a.md" })] })).rejects.toThrow(/leads out of the board/);
    expect(await readdir(outside)).toEqual([]);
  });

  it("refuses a card file that links to an imported library or the bin inside the same board", async () => {
    const lib = { id: "ios27", name: "Kit", source: { kind: "figma" }, license: { id: "kit", scope: "user-import" } };
    await apply("settings.board", { op: "board.set", libraries: [lib] });
    await mkdir(file("settings.board", "libraries", "ios27"), { recursive: true });
    await mkdir(file("settings.board", ".bin"), { recursive: true });
    await symlink(file("settings.board", "libraries", "ios27"), file("settings.board", "cards", "kit"));
    await symlink(file("settings.board", ".bin"), file("settings.board", "cards", "old"));
    for (const at of ["cards/kit/a.md", "cards/old/a.md"]) {
      await expect(apply("settings.board", { op: "card.add", cards: [card("aaaaaa", { file: at })] }), at).rejects.toThrow(/leads to a file that is/);
    }
    expect(await readdir(file("settings.board", "libraries", "ios27"))).toEqual([]);
  });

  it("opens only a real .board folder inside the space's folders", async () => {
    const outside = tempDir("realm-boards-out-");
    await cp(join(FIXTURES, "settings.board"), join(outside, "x.board"), { recursive: true });
    await symlink(join(outside, "x.board"), file("link.board"));
    await mkdir(file("plain"));
    await expect(read("link.board")).rejects.toMatchObject({ code: "BAD_PATH" });
    await expect(svc.read(SPACE, join(outside, "x.board"))).rejects.toMatchObject({ code: "BAD_PATH" });
    await expect(svc.read(SPACE, "boards/plain")).rejects.toMatchObject({ code: "BAD_PATH" });
    await expect(svc.read(SPACE, "../x.board")).rejects.toMatchObject({ code: expect.stringMatching(/BAD_PATH|NOT_FOUND/) });
  });

  it("never reads or writes a card file that leads out of the board", async () => {
    const outside = tempDir("realm-boards-out-");
    await writeFile(join(outside, "secret.md"), "not yours");
    await symlink(join(outside, "secret.md"), file("settings.board", "cards", "evil.md"));
    const doc = JSON.parse(await text("settings.board", "board.json"));
    doc.cards.push(
      { id: "eeeee1", kind: "note", file: "cards/evil.md", x: 0, y: 0, w: 1, h: 1 },
      { id: "eeeee2", kind: "note", file: "../../secret.md", x: 0, y: 0, w: 1, h: 1 },
      { id: "eeeee3", kind: "note", file: ".env", x: 0, y: 0, w: 1, h: 1 },
    );
    await writeFile(file("settings.board", "board.json"), JSON.stringify(doc));
    const s = await read("settings.board", ["eeeee1", "eeeee2", "eeeee3"]);
    expect(s.bodies).toEqual([]);
    expect(s.notices).toHaveLength(3);
    for (const id of ["eeeee1", "eeeee2", "eeeee3"]) {
      await expect(apply("settings.board", { op: "card.body", id, text: "x", baseHash: null })).rejects.toMatchObject({ code: "BAD_PATH" });
    }
    await apply("settings.board", { op: "card.remove", ids: ["eeeee1", "eeeee2"] });
    expect(await readFile(join(outside, "secret.md"), "utf8")).toBe("not yours");
    await expect(apply("settings.board", { op: "card.add", cards: [{ card: { kind: "note", file: "../../x.md", x: 0, y: 0, w: 1, h: 1 }, body: "x" }] })).rejects.toMatchObject({ code: "BAD_PATH" });
  });

  describe("the board's own files are never read or written through a link", () => {
    /** The board's file swapped for a link to one outside it that holds `body`. */
    const linkOut = async (name: string, body: unknown) => {
      const target = join(tempDir("realm-boards-out-"), "outside.json");
      const held = JSON.stringify(body);
      await writeFile(target, held);
      await rename(file("settings.board", name), file("settings.board", `${name}.was`)).catch(() => {});
      await symlink(target, file("settings.board", name));
      return { target, untouched: async () => expect(await readFile(target, "utf8")).toBe(held) };
    };
    const inBoardText = async () => (await Promise.all((await readdir(file("settings.board"), { withFileTypes: true }))
      .filter((e) => e.isFile()).map((e) => text("settings.board", e.name)))).join("\n");

    it("board.json", async () => {
      const out = await linkOut("board.json", { format: "realm-board/1", token: "outside-token" });
      const s = await read("settings.board");
      expect(s.broken).toMatchObject({ file: "board.json", message: expect.stringMatching(/is a link/) });
      expect(JSON.stringify(s)).not.toContain("outside-token");
      await expect(apply("settings.board", { op: "card.add", cards: [card("aaaaaa")] })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
      await out.untouched();
    });

    it("board.json swapped for a link after it was read, on restore too", async () => {
      await read("settings.board");
      const out = await linkOut("board.json", { format: "realm-board/1", token: "outside-token" });
      await expect(svc.restore(SPACE, "boards/settings.board")).rejects.toMatchObject({ code: "BAD_PATH" });
      expect(await inBoardText()).not.toContain("outside-token");
      await out.untouched();
    });

    it("comments.json", async () => {
      const out = await linkOut("comments.json", { threads: [], token: "outside-token" });
      const s = await read("settings.board");
      expect(JSON.stringify(s)).not.toContain("outside-token");
      expect(s.notices).toEqual([expect.stringMatching(/^comments\.json is a link/)]);
      await expect(apply("settings.board", { op: "comment.add", card: "9b03de", at: { x: 0, y: 0 }, text: "hi" })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
      await out.untouched();
    });

    it("tokens.json", async () => {
      await linkOut("tokens.json", { token: "outside-token" });
      const s = await read("settings.board");
      expect(s.tokens).toBeNull();
      expect(s.notices).toEqual([expect.stringMatching(/^tokens\.json is a link/)]);
    });

    it("a link to another file of the same board is refused as well", async () => {
      await symlink(file("settings.board", "board.json"), file("settings.board", "tokens.json"));
      expect((await read("settings.board")).tokens).toBeNull();
    });
  });

  it("never takes a comments.json it cannot read for one with no comments", async () => {
    await rename(file("settings.board", "comments.json"), file("settings.board", "comments.was"));
    await mkdir(file("settings.board", "comments.json"));
    expect((await read("settings.board")).notices).toEqual([expect.stringMatching(/^comments\.json is not a file/)]);
    await expect(apply("settings.board", { op: "comment.add", card: "9b03de", at: { x: 0, y: 0 }, text: "hi" })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
  });

  it("keeps a user-import library out of the board folder", async () => {
    await expect(apply("later.board", { op: "card.add", cards: [{ card: { kind: "screen", file: "libraries/ios27/c/button.html", x: 0, y: 0, w: 1, h: 1 }, body: "<b>" }] })).rejects.toMatchObject({ code: "BAD_PATH" });
    const lib = { id: "ios27", name: "iOS", source: { kind: "figma" }, license: { id: "apple", scope: "user-import" } };
    await expect(apply("later.board", { op: "board.set", libraries: [{ ...lib, components: [{ name: "Button" }] }] })).rejects.toMatchObject({ code: "USER_IMPORT" });
    await apply("later.board", { op: "board.set", libraries: [lib] });
    await mkdir(file("later.board", "libraries", "ios27", "c"), { recursive: true });
    await writeFile(file("later.board", "libraries", "ios27", "c", "button.html"), "<b>");
    expect((await read("later.board")).notices).toEqual([expect.stringMatching(/^libraries\/ios27 holds files of a library licensed for this Mac only/)]);
  });
});

describe("outside edits", () => {
  it("hears a card's file and board.json change, and names the cards", async () => {
    await read("settings.board");
    await put(file("settings.board", "cards", "c7f2a1.html"), "<main>Changed by an agent's Edit</main>");
    await waitFor(() => events.length >= 1);
    expect(events[0]).toMatchObject({ board: "boards/settings.board", cards: ["c7f2a1"], broken: null });
    const doc = JSON.parse(await text("settings.board", "board.json"));
    doc.cards[1].x = 999;
    await put(file("settings.board", "board.json"), JSON.stringify(doc));
    await waitFor(() => events.length >= 2);
    expect(events[1]!.cards).toEqual(["9b03de"]);
    await writeFile(file("settings.board", "cards", "new.md"), "not on the board");
    await quiet();
    expect(events).toHaveLength(2);
  });

  it("does not hear its own writes as someone else's", async () => {
    await apply("settings.board", { op: "card.set", id: "c7f2a1", fields: { x: 3 } });
    await quiet();
    expect(events).toHaveLength(1);
  });
});

describe("Realm's own writes", () => {
  const body = async (text: string) => {
    const { bodies } = await read("settings.board", ["9b03de"]);
    await apply("settings.board", { op: "card.body", id: "9b03de", text, baseHash: bodies[0]!.hash });
  };

  it("are said once, though the watcher reads the file before the write returns", async () => {
    slow.ms = 80;
    await body("Mine\n");
    await quiet();
    expect(events).toHaveLength(1);
  });

  it("are said once each, though the second is made before the watcher's word of the first is heard", async () => {
    const { bodies } = await read("settings.board", ["9b03de"]);
    const save = (to: string, baseHash: string) => apply("settings.board", { op: "card.body", id: "9b03de", text: to, baseHash });
    slow.ms = 80;
    const first = save("One\n", bodies[0]!.hash);
    await vi.waitFor(async () => expect(await text("settings.board", "cards", "9b03de.md")).toBe("One\n"), { interval: 2 });
    await Promise.all([first, save("Two\n", hashText("One\n"))]);
    await quiet();
    expect(events).toHaveLength(2);
  });

  it("are an outside change when the agent puts the same text back over its own", async () => {
    const path = file("settings.board", "cards", "9b03de.md");
    await body("Mine\n");
    await put(path, "The agent's\n");
    await waitFor(() => events.length === 2);
    await put(path, "Mine\n");
    await waitFor(() => events.length === 3);
    expect(events[2]!.cards).toEqual(["9b03de"]);
  });
});

describe("comments", () => {
  it("adds, replies and resolves, writing comments.json only", async () => {
    const before = await text("settings.board", "board.json");
    await apply("settings.board", { op: "comment.add", card: "9b03de", at: { x: 4, y: 8 }, text: "Shorter?" }, "agent");
    const id = JSON.parse(await text("settings.board", "comments.json")).threads[1].id;
    await apply("settings.board", { op: "comment.reply", thread: id, text: "Done" });
    const resolved = await apply("settings.board", { op: "comment.resolve", thread: id, resolved: true });
    expect(resolved.inverse).toEqual({ op: "comment.resolve", thread: id, resolved: false });
    const thread = JSON.parse(await text("settings.board", "comments.json")).threads[1];
    expect(thread).toMatchObject({ card: "9b03de", resolved: true, messages: [{ by: "agent", text: "Shorter?" }, { by: "you", text: "Done" }] });
    expect(await text("settings.board", "board.json")).toBe(before);
  });

  const comments = async () => JSON.parse(await text("settings.board", "comments.json"));
  /** Apply `op`, then its inverse, then that one's inverse, and answer comments.json after each. */
  const andBack = async (op: z.input<typeof BoardOpSchema>, by = "you") => {
    const done = await apply("settings.board", op, by);
    const after = await comments();
    const undone = await apply("settings.board", done.inverse!, by);
    const back = await comments();
    await apply("settings.board", undone.inverse!, by);
    return { done, after, back, again: await comments() };
  };

  it("takes back each change by its inverse, and does it again by that one's", async () => {
    const start = await comments();
    const added = await andBack({ op: "comment.add", card: "9b03de", text: "Shorter?" });
    expect(added.done.inverse).toMatchObject({ op: "comment.remove" });
    const id = (added.done.inverse as { thread: string }).thread;
    expect(added.after.threads.map((t: { id: string }) => t.id)).toEqual(["t1", id]);
    expect(added.back.threads).toEqual(start.threads);
    expect(added.back.removed.map((t: { id: string }) => t.id)).toEqual([id]);
    expect(added.again.threads.map((t: { id: string }) => t.id)).toEqual(["t1", id]);

    const replied = await andBack({ op: "comment.reply", thread: "t1", text: "Made it 32px" });
    expect(replied.after.threads[0].messages.map((m: { text: string }) => m.text)).toEqual(["Bigger title?", "Made it 32px"]);
    expect(replied.back.threads[0].messages[1].retracted).toBe(true);
    expect(replied.again.threads[0].messages[1].retracted).toBeUndefined();

    const resolved = await andBack({ op: "comment.resolve", thread: "t1", resolved: true });
    expect([resolved.after.threads[0].resolved, resolved.back.threads[0].resolved, resolved.again.threads[0].resolved]).toEqual([true, false, true]);

    const removed = await andBack({ op: "comment.remove", thread: "t1" });
    expect(removed.after.threads.some((t: { id: string }) => t.id === "t1")).toBe(false);
    expect(removed.back.threads.some((t: { id: string }) => t.id === "t1")).toBe(true);
    expect(removed.again.removed.some((t: { id: string }) => t.id === "t1")).toBe(true);
  });

  it("signs each message as whoever sent it, and lets only them take it back", async () => {
    const opened = await apply("settings.board", { op: "comment.add", card: "c7f2a1", at: { selector: "main > h1", x: 380, y: 40 }, text: "Is this the title?" }, "Claude");
    const id = (opened.inverse as { thread: string }).thread;
    const answer = await apply("settings.board", { op: "comment.reply", thread: id, text: "Yes" });
    const thread = (await comments()).threads.find((t: { id: string }) => t.id === id);
    expect(thread.messages.map((m: { by: string }) => m.by)).toEqual(["Claude", "you"]);
    expect(thread.at).toEqual({ selector: "main > h1", x: 380, y: 40 });
    await expect(apply("settings.board", { op: "comment.remove", thread: id })).rejects.toMatchObject({ code: "NOT_YOURS" });
    await expect(apply("settings.board", answer.inverse!, "Claude")).rejects.toMatchObject({ code: "NOT_YOURS" });
    await expect(apply("settings.board", { op: "comment.remove", thread: "t1" }, "Claude")).rejects.toMatchObject({ code: "NOT_YOURS" });
    const first = thread.messages[0].id;
    await expect(apply("settings.board", { op: "comment.retract", thread: id, message: first, retracted: true }, "Claude")).rejects.toMatchObject({ code: "BAD_OP" });
  });

  it("goes to the bin with its card and comes back with it", async () => {
    await apply("settings.board", { op: "comment.add", card: "9b03de", text: "On the note" });
    const gone = await apply("settings.board", { op: "card.remove", ids: ["c7f2a1"] });
    let c = await comments();
    expect(c.threads.map((t: { card: string }) => t.card)).toEqual(["9b03de"]);
    expect(c.removed.map((t: { id: string }) => t.id)).toEqual(["t1"]);
    const entry = JSON.parse(await text("settings.board", "board.json")).removed.at(-1);
    expect(entry.threads).toEqual(["t1"]);
    await expect(apply("settings.board", { op: "comment.restore", thread: "t1" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await apply("settings.board", gone.inverse!);
    c = await comments();
    expect(c.threads.map((t: { id: string }) => t.id).sort()).toEqual(expect.arrayContaining(["t1"]));
    expect(c.removed).toEqual([]);
  });

  it("leaves the board working when comments.json is broken", async () => {
    await writeFile(file("settings.board", "comments.json"), "{ not json");
    const s = await read("settings.board");
    expect(s.notices).toEqual([expect.stringMatching(/comments\.json does not parse/)]);
    expect(s.broken).toBeNull();
    await apply("settings.board", { op: "card.set", id: "9b03de", fields: { x: 12 } });
    const gone = await apply("settings.board", { op: "card.remove", ids: ["c7f2a1"] });
    await apply("settings.board", gone.inverse!);
    expect(await text("settings.board", "comments.json")).toBe("{ not json");
    await expect(apply("settings.board", { op: "comment.add", card: "9b03de", text: "hi" })).rejects.toMatchObject({ code: "BOARD_BROKEN" });
    expect((await read("settings.board")).doc.cards.map((x) => x.id).sort()).toEqual(["9b03de", "c7f2a1"]);
  });
});

describe("component libraries", () => {
  const kit = (rel: string, body: string) => mkdir(join(file("settings.board", "libraries", "kit"), rel, ".."), { recursive: true })
    .then(() => writeFile(file("settings.board", "libraries", "kit", rel), body));
  const screen = (id: string, body: string) => ({ card: { id, kind: "screen", x: 0, y: 0, w: 390, h: 844 }, body });
  const usesIn = async (id: string) => JSON.parse(await text("settings.board", "board.json")).cards.find((c: { id: string }) => c.id === id).uses;

  beforeEach(async () => {
    await kit("library.json", JSON.stringify({
      id: "kit", name: "Test kit", source: { kind: "file" }, license: { id: "test", scope: "board" },
      components: [{ name: "Button", variants: [{ file: "c/button.html" }] }, { name: "Icon", variants: [{ file: "c/icon.html" }] }],
    }));
    await kit("c/button.html", `<button style="color: var(--color-ink)"><slot name="label">Button</slot></button>`);
    await kit("c/icon.html", `<i>*</i>`);
  });

  it("keeps a screen's uses in step with its HTML, whoever wrote it", async () => {
    await apply("settings.board", { op: "card.add", cards: [screen("aaaaaa", `<div data-rc="kit/Button" data-variant="Style=Plain"></div>`)] });
    expect(await usesIn("aaaaaa")).toEqual([{ component: "kit/Button", variant: { Style: "Plain" } }]);
    const { hash } = (await read("settings.board", ["aaaaaa"])).bodies[0]!;
    await apply("settings.board", { op: "card.body", id: "aaaaaa", text: `<p>none</p>`, baseHash: hash });
    expect(await usesIn("aaaaaa")).toBeUndefined();
    await read("settings.board", ["aaaaaa"]);
    await put(file("settings.board", "cards", "aaaaaa.html"), `<span data-rc="kit/Icon"></span>`);
    await waitFor(async () => JSON.stringify(await usesIn("aaaaaa")) === JSON.stringify([{ component: "kit/Icon", variant: {} }]));
    await expect(apply("settings.board", { op: "card.set", id: "aaaaaa", fields: { uses: [] } })).rejects.toMatchObject({ code: "BAD_FIELD" });
  });

  it("keeps an outside board.json that lands with a screen's file, and names both files' cards", async () => {
    await apply("settings.board", { op: "card.add", cards: [screen("aaaaaa", `<p>none</p>`)] });
    await read("settings.board", ["aaaaaa"]);
    events.length = 0;
    const doc = JSON.parse(await text("settings.board", "board.json"));
    doc.cards.find((c: { id: string }) => c.id === "9b03de").x = 999;
    await put(file("settings.board", "cards", "aaaaaa.html"), `<span data-rc="kit/Icon"></span>`);
    await put(file("settings.board", "board.json"), JSON.stringify(doc));
    await waitFor(async () => (await usesIn("aaaaaa")) !== undefined);
    await quiet();
    const after = JSON.parse(await text("settings.board", "board.json"));
    expect(after.cards.find((c: { id: string }) => c.id === "9b03de").x).toBe(999);
    expect(await usesIn("aaaaaa")).toEqual([{ component: "kit/Icon", variant: {} }]);
    expect(events.flatMap((e) => e.cards)).toEqual(expect.arrayContaining(["aaaaaa", "9b03de"]));
  });

  it("loads again only the screens drawn from a changed component or the tokens", async () => {
    await writeFile(file("settings.board", "tokens.json"), JSON.stringify({ color: { ink: "#111" } }));
    await apply("settings.board", { op: "card.add", cards: [
      screen("b00000", `<div data-rc="kit/Button"></div>`),
      screen("100000", `<div data-rc="kit/Icon"></div>`),
      screen("700000", `<p style="color: var(--color-ink)">tokens only</p>`),
      screen("000000", `<p>plain</p>`),
    ] });
    const looks = async () => Object.fromEntries((await read("settings.board", ["b00000", "100000", "700000", "000000"])).bodies.map((b) => [b.id, b.look]));
    const first = await looks();
    await quiet();
    events = [];

    await put(file("settings.board", "libraries", "kit", "c", "button.html"), `<button>changed</button>`);
    await waitFor(() => events.length >= 1);
    await quiet();
    expect(events.map((e) => e.cards)).toEqual([["b00000"]]);
    const second = await looks();
    expect(second.b00000).not.toBe(first.b00000);
    expect({ ...second, b00000: null }).toEqual({ ...first, b00000: null });

    events = [];
    await put(file("settings.board", "tokens.json"), JSON.stringify({ color: { ink: "#222" } }));
    await waitFor(() => events.length >= 1);
    await quiet();
    // The button no longer names a token; the screen that does is the only one drawn from them.
    expect(events.map((e) => e.cards)).toEqual([["700000"]]);
  });

  it("lists the libraries the board can use", async () => {
    const { libraries } = await svc.libraries(SPACE, "boards/settings.board");
    expect(libraries).toEqual([{ id: "kit", name: "Test kit", place: "board", source: { kind: "file" }, license: { id: "test", scope: "board" },
      components: [{ name: "Button", properties: {}, texts: [{ name: "label", words: "Button" }] }, { name: "Icon", properties: {}, texts: [] }] }]);
  });
});

describe("components from the Library panel", () => {
  const PAGE = `<main>\n  <h1>Settings</h1>\n  <section id="list"><p>One</p><p>Two</p></section>\n</main>\n`;
  const screen = async (body = PAGE) => {
    await mkdir(file("settings.board", "libraries", "kit", "c"), { recursive: true });
    await writeFile(file("settings.board", "libraries", "kit", "library.json"), JSON.stringify({
      id: "kit", name: "Test kit", source: { kind: "file" }, license: { id: "test", scope: "board" },
      components: [{ name: "Button", properties: { Style: ["Filled", "Plain"] }, variants: [{ props: { Style: "Filled" }, file: "c/filled.html" }, { props: { Style: "Plain" }, file: "c/plain.html" }] }],
    }));
    await writeFile(file("settings.board", "libraries", "kit", "c", "filled.html"), `<button class="f" onclick="x()"><slot name="label">Button</slot></button><script>bad()</script>`);
    await writeFile(file("settings.board", "libraries", "kit", "c", "plain.html"), `<a class="p"><slot name="label">Button</slot><slot></slot></a>`);
    await apply("settings.board", { op: "card.add", cards: [{ card: { id: "e2e2e2", kind: "screen", x: 0, y: 0, w: 390, h: 844 }, body }] });
    return file("settings.board", "cards", "e2e2e2.html");
  };
  const insert = (into: string | null, at: number | null) => ({ op: "card.component" as const, id: "e2e2e2", insert: { component: "kit/Button", into, at } });

  it("puts the instance in the element the drop named, before the child it named, in one write", async () => {
    const path = await screen();
    events.length = 0;
    const r = await apply("settings.board", insert("#list", 1));
    const after = await readFile(path, "utf8");
    expect(after).toBe(PAGE.replace("<p>One</p><p>Two</p>", `<p>One</p><div data-rc="kit/Button"></div><p>Two</p>`));
    expect(r.hash).toBe(hashText(after));
    expect(events.map((e) => e.cards)).toEqual([["e2e2e2"]]);
    expect(JSON.parse(await text("settings.board", "board.json")).cards.find((c: { id: string }) => c.id === "e2e2e2").uses).toEqual([{ component: "kit/Button", variant: {} }]);
  });

  it("puts it at the end of the element, or of the page, when no place is named", async () => {
    const path = await screen();
    await apply("settings.board", insert("main", null));
    expect(await readFile(path, "utf8")).toBe(PAGE.replace("</section>\n</main>", `</section>\n<div data-rc="kit/Button"></div></main>`));
    await apply("settings.board", insert(null, null));
    expect((await readFile(path, "utf8")).endsWith(`</main>\n<div data-rc="kit/Button"></div>\n`)).toBe(true);
  });

  it("refuses an element the file does not have, writing nothing", async () => {
    const path = await screen();
    const r = await apply("settings.board", insert("#made-by-script", null));
    expect(r.refused).toBe("This element is made by the page's script; ask the agent to change it.");
    expect(await readFile(path, "utf8")).toBe(PAGE);
  });

  it("undo takes the instance out again, and redo puts it back", async () => {
    const path = await screen();
    const r = await apply("settings.board", insert("#list", 0));
    const back = await apply("settings.board", r.inverse!);
    expect(await readFile(path, "utf8")).toBe(PAGE);
    await apply("settings.board", back.inverse!);
    expect(await readFile(path, "utf8")).toContain(`<section id="list"><div data-rc="kit/Button"></div><p>One</p>`);
  });

  it("undo writes nothing, and says so, once the file has changed since", async () => {
    const path = await screen();
    const r = await apply("settings.board", insert("#list", 0));
    const theirs = (await readFile(path, "utf8")).replace("Settings", "Agent's title");
    await put(path, theirs);
    const back = await apply("settings.board", r.inverse!);
    expect(back.refused).toBe("This element has changed since that edit, so Realm left it as it is.");
    expect(await readFile(path, "utf8")).toBe(theirs);
  });

  it("changes an axis and keeps the instance's texts, and an empty text takes its prop out", async () => {
    const path = await screen(`<div data-rc="kit/Button" id="go" data-variant="Style=Filled" data-prop-label="Save" data-prop-hint="x"></div>`);
    await apply("settings.board", { op: "card.component", id: "e2e2e2", instance: { selector: "#go", variant: { Style: "Plain" }, props: { hint: "" } } });
    expect(await readFile(path, "utf8")).toBe(`<div data-rc="kit/Button" id="go" data-variant="Style=Plain" data-prop-label="Save"></div>`);
    expect(JSON.parse(await text("settings.board", "board.json")).cards.find((c: { id: string }) => c.id === "e2e2e2").uses).toEqual([{ component: "kit/Button", variant: { Style: "Plain" } }]);
  });

  it("changes a text and keeps the axis the file has now", async () => {
    const path = await screen(`<div data-rc="kit/Button" id="go" data-variant="Style=Plain" data-prop-label="Save"></div>`);
    await apply("settings.board", { op: "card.component", id: "e2e2e2", instance: { selector: "#go", variant: {}, props: { label: "Done" } } });
    expect(await readFile(path, "utf8")).toBe(`<div data-rc="kit/Button" id="go" data-variant="Style=Plain" data-prop-label="Done"></div>`);
  });

  it("changes the words the card gave a slot as a child in that child, and an empty text takes the child out", async () => {
    const path = await screen(`<div data-rc="kit/Button" id="go"><i slot="icon"><svg></svg></i><span slot="label">Save</span><b slot="hint">x</b></div>`);
    await apply("settings.board", { op: "card.component", id: "e2e2e2", instance: { selector: "#go", variant: {}, props: { label: "Save <all>", hint: "", icon: "y" } } });
    expect(await readFile(path, "utf8")).toBe(`<div data-rc="kit/Button" id="go" data-prop-icon="y"><i slot="icon"><svg></svg></i><span slot="label">Save &lt;all&gt;</span></div>`);
  });

  it("detaches an instance into its variant's markup, its slots filled and nothing that runs", async () => {
    const path = await screen(`<div><div data-rc="kit/Button" data-prop-label="Save"></div></div>`);
    const r = await apply("settings.board", { op: "card.component", id: "e2e2e2", detach: { selector: "div > div" } });
    expect(await readFile(path, "utf8")).toBe(`<div><button class="f" data-rc-styles="kit">Save</button></div>`);
    await apply("settings.board", r.inverse!);
    expect(await readFile(path, "utf8")).toBe(`<div><div data-rc="kit/Button" data-prop-label="Save"></div></div>`);
  });

  it("detach keeps what the instance held in its slots", async () => {
    const path = await screen(`<div data-rc="kit/Button" id="b" data-variant="Style=Plain"><b>Bold</b><i slot="label">Go</i></div>`);
    await apply("settings.board", { op: "card.component", id: "e2e2e2", detach: { selector: "#b" } });
    expect(await readFile(path, "utf8")).toBe(`<a class="p" data-rc-styles="kit"><i slot="label">Go</i><b>Bold</b></a>`);
  });

  it("takes exactly one change, and only on a screen", async () => {
    await screen();
    await expect(apply("settings.board", { ...insert(null, null), detach: { selector: "#list" } })).rejects.toThrow(/one of insert, instance, detach or undo/);
    await expect(apply("settings.board", { op: "card.component", id: "9b03de", insert: { component: "kit/Button", into: null, at: null } })).rejects.toThrow(/not a screen/);
  });
});

describe("inspector edits", () => {
  const PAGE = `<main>\n  <h1 class="title">Settings</h1>\n  <button id="save" style="color: #111111">Save</button>\n  <p>Last saved today</p>\n</main>\n`;
  const screen = async () => {
    await apply("settings.board", { op: "card.add", cards: [{ card: { id: "e1e1e1", kind: "screen", x: 0, y: 0, w: 390, h: 844 }, body: PAGE }] });
    return file("settings.board", "cards", "e1e1e1.html");
  };
  const fill = (value: string) => ({ op: "card.edit" as const, id: "e1e1e1", selector: "#save", styles: [{ prop: "background-color" as const, value }] });

  it("changes only the element's bytes, and answers the file's new hash", async () => {
    const path = await screen();
    const r = await apply("settings.board", fill("#ff0000"));
    const after = await readFile(path, "utf8");
    expect(after).toBe(PAGE.replace(`style="color: #111111"`, `style="color: #111111; background-color: #ff0000"`));
    expect(r.hash).toBe(hashText(after));
    expect(r.refused).toBeUndefined();
    expect(events.at(-1)!.cards).toEqual(["e1e1e1"]);
  });

  it("reads the file again, so an agent's write a moment before is kept", async () => {
    const path = await screen();
    await read("settings.board", ["e1e1e1"]);
    await put(path, PAGE.replace("Last saved today", "Saved by the agent"));
    await apply("settings.board", fill("#00ff00"));
    const after = await readFile(path, "utf8");
    expect(after).toContain("Saved by the agent");
    expect(after).toContain("background-color: #00ff00");
  });

  it("retypes a text with what the page showed, and refuses one the script made, writing nothing", async () => {
    const path = await screen();
    await apply("settings.board", { op: "card.edit", id: "e1e1e1", selector: "main > h1", text: { was: "Settings", to: "Preferences" } });
    expect(await readFile(path, "utf8")).toBe(PAGE.replace(">Settings<", ">Preferences<"));
    const rev = events.length;
    const r = await apply("settings.board", { op: "card.edit", id: "e1e1e1", selector: "main > p", text: { was: "Saved 2 min ago", to: "x" } });
    expect(r.refused).toBe("This text is made by the page's script; ask the agent to change it.");
    expect(r.inverse).toBeNull();
    expect(events.length).toBe(rev);
    expect(await readFile(path, "utf8")).toBe(PAGE.replace(">Settings<", ">Preferences<"));
  });

  it("undo puts the element back byte for byte, and keeps the agent's other edits to the file", async () => {
    const path = await screen();
    const r = await apply("settings.board", fill("#ff0000"));
    await apply("settings.board", r.inverse!);
    expect(await readFile(path, "utf8")).toBe(PAGE);

    const again = await apply("settings.board", fill("#0000ff"));
    await put(path, (await readFile(path, "utf8")).replace("Last saved today", "Agent wrote this"));
    const back = await apply("settings.board", again.inverse!);
    expect(back.refused).toBeUndefined();
    expect(await readFile(path, "utf8")).toBe(PAGE.replace("Last saved today", "Agent wrote this"));
  });

  it("undo says so plainly, and writes nothing, when the agent changed the element since", async () => {
    const path = await screen();
    const r = await apply("settings.board", fill("#ff0000"));
    const theirs = (await readFile(path, "utf8")).replace("background-color: #ff0000", "background-color: #222222");
    await put(path, theirs);
    const back = await apply("settings.board", r.inverse!);
    expect(back.refused).toBe("This element has changed since that edit, so Realm left it as it is.");
    expect(await readFile(path, "utf8")).toBe(theirs);
  });

  it("a card.body answers the file's new hash, which the next save names as its base", async () => {
    const s = await read("settings.board", ["9b03de"]);
    const first = await apply("settings.board", { op: "card.body", id: "9b03de", text: "# One\n", baseHash: s.bodies[0]!.hash });
    expect(first.hash).toBe(hashText("# One\n"));
    const second = await apply("settings.board", { op: "card.body", id: "9b03de", text: "# Two\n", baseHash: first.hash! });
    expect(second.conflict).toBeNull();
    expect(await text("settings.board", "cards", "9b03de.md")).toBe("# Two\n");
  });

  describe("a text typed in place since a hash", () => {
    const typed = (was: string, to: string, base: string) => ({ op: "card.edit" as const, id: "e1e1e1", selector: "main > h1", text: { was, to, base } });

    it("is written as before while the file is as it was", async () => {
      const path = await screen();
      const r = await apply("settings.board", typed("Settings", "Preferences", hashText(PAGE)));
      expect(r.conflict).toBeNull();
      expect(await readFile(path, "utf8")).toBe(PAGE.replace(">Settings<", ">Preferences<"));
    });

    it("keeps the agent's edit to another element and writes only this one", async () => {
      const path = await screen();
      await put(path, PAGE.replace("Last saved today", "Saved by the agent"));
      const r = await apply("settings.board", typed("Settings", "Preferences", hashText(PAGE)));
      expect(r.conflict).toBeNull();
      expect(await readFile(path, "utf8")).toBe(PAGE.replace("Last saved today", "Saved by the agent").replace(">Settings<", ">Preferences<"));
    });

    it("writes nothing when the agent changed the same element, and answers their text and hash", async () => {
      const path = await screen();
      const theirs = PAGE.replace(">Settings<", ">Account<");
      await put(path, theirs);
      const before = events.length;
      const r = await apply("settings.board", typed("Settings", "Preferences", hashText(PAGE)));
      expect(r.conflict).toEqual({ id: "e1e1e1", currentText: theirs, currentHash: hashText(theirs), theirs: "Account" });
      expect(r.inverse).toBeNull();
      expect(r.refused).toBeUndefined();
      expect(events.length).toBe(before);
      expect(await readFile(path, "utf8")).toBe(theirs);
    });

    it("Keep mine writes over the agent's text by its newer hash, and its undo puts theirs back", async () => {
      const path = await screen();
      const theirs = PAGE.replace(">Settings<", ">Account<");
      await put(path, theirs);
      const { conflict } = await apply("settings.board", typed("Settings", "Preferences", hashText(PAGE)));
      const mine = await apply("settings.board", typed(conflict!.theirs!, "Preferences", conflict!.currentHash));
      expect(mine.conflict).toBeNull();
      expect(await readFile(path, "utf8")).toBe(PAGE.replace(">Settings<", ">Preferences<"));
      await apply("settings.board", mine.inverse!);
      expect(await readFile(path, "utf8")).toBe(theirs);
    });

    it("an element the agent took apart answers the conflict without a text to keep", async () => {
      const path = await screen();
      await put(path, PAGE.replace(`<h1 class="title">Settings</h1>`, `<h1 class="title"><b>Settings</b></h1>`));
      const r = await apply("settings.board", typed("Settings", "Preferences", hashText(PAGE)));
      expect(r.conflict).toMatchObject({ id: "e1e1e1" });
      expect(r.conflict!.theirs).toBeUndefined();
    });
  });

  it("a check answers whether the element can be retyped, and writes nothing", async () => {
    const path = await screen();
    const before = events.length;
    const ok = await apply("settings.board", { op: "card.edit", id: "e1e1e1", selector: "main > h1", text: { was: "Settings", to: "Settings", check: true } });
    expect(ok).toMatchObject({ conflict: null, inverse: null, cards: [] });
    expect(ok.refused).toBeUndefined();
    const made = await apply("settings.board", { op: "card.edit", id: "e1e1e1", selector: "main > p", text: { was: "Saved 2 min ago", to: "Saved 2 min ago", check: true } });
    expect(made.refused).toBe("This text is made by the page's script; ask the agent to change it.");
    const more = await apply("settings.board", { op: "card.edit", id: "e1e1e1", selector: "main", text: { was: "Settings", to: "Settings", check: true } });
    expect(more.refused).toBe("This element holds more than text; ask the agent to change it.");
    expect(events.length).toBe(before);
    expect(await readFile(path, "utf8")).toBe(PAGE);
  });

  it("takes exactly one of styles, text or undo, and only on a screen", async () => {
    await screen();
    await expect(apply("settings.board", { ...fill("#ff0000"), text: { was: "Save", to: "Go" } })).rejects.toThrow(/one of styles, text or undo/);
    await expect(apply("settings.board", { op: "card.edit", id: "9b03de", selector: "p", text: { was: "a", to: "b" } })).rejects.toThrow(/not a screen/);
  });
});

describe("sections and arrows", () => {
  const doc = async () => JSON.parse(await text("settings.board", "board.json"));

  it("reads a board from before them as having none, and a write keeps every card as it was", async () => {
    const before = JSON.parse(await text("settings.board", "board.json"));
    expect((await read("settings.board")).doc).toMatchObject({ sections: [], arrows: [] });
    await apply("settings.board", { op: "section.add", sections: [{ name: "Flow", x: 0, y: 0, w: 500, h: 500 }] });
    expect((await doc()).cards).toEqual(before.cards);
  });

  it("takes back each op with its inverse, in one write each", async () => {
    const added = await apply("settings.board", { op: "section.add", sections: [{ id: "5ec7a0", name: "Sign in", x: 0, y: 0, w: 500, h: 500 }] });
    expect(added.inverse).toEqual({ op: "section.remove", ids: ["5ec7a0"] });
    const moved = await apply("settings.board", { op: "section.set", id: "5ec7a0", fields: { x: 40, name: "Log in" } });
    expect(moved.inverse).toEqual({ op: "section.set", id: "5ec7a0", fields: { x: 0, name: "Sign in" } });
    await apply("settings.board", moved.inverse!);
    expect((await doc()).sections).toEqual([{ id: "5ec7a0", name: "Sign in", x: 0, y: 0, w: 500, h: 500 }]);
    const gone = await apply("settings.board", { op: "section.remove", ids: ["5ec7a0"] });
    expect((await doc()).sections).toEqual([]);
    expect((await doc()).cards).toHaveLength(2);
    await apply("settings.board", gone.inverse!);
    expect((await doc()).sections).toHaveLength(1);

    const arrow = await apply("settings.board", { op: "arrow.add", arrows: [{ id: "a77a00", from: "c7f2a1", to: "9b03de" }] });
    const label = await apply("settings.board", { op: "arrow.set", id: "a77a00", label: "Why" });
    expect((await doc()).arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de", label: "Why" }]);
    await apply("settings.board", label.inverse!);
    expect((await doc()).arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de" }]);
    await apply("settings.board", arrow.inverse!);
    expect((await doc()).arrows).toEqual([]);
    const n = events.length;
    await apply("settings.board", { op: "arrow.add", arrows: [{ from: "c7f2a1", to: "9b03de" }, { from: "9b03de", to: "c7f2a1" }] });
    expect(events.length).toBe(n + 1);
  });

  it("refuses an arrow to itself, a second one the same way, and one to a card not there", async () => {
    await expect(apply("settings.board", { op: "arrow.add", arrows: [{ from: "c7f2a1", to: "c7f2a1" }] })).rejects.toThrow(/itself/);
    await expect(apply("settings.board", { op: "arrow.add", arrows: [{ from: "c7f2a1", to: "9b03de" }, { from: "c7f2a1", to: "9b03de" }] })).rejects.toThrow(/already/);
    await expect(apply("settings.board", { op: "arrow.add", arrows: [{ from: "c7f2a1", to: "abcdef" }] })).rejects.toThrow(/no card/);
    expect((await doc()).arrows ?? []).toEqual([]);
  });

  it("an arrow goes with its card to the bin and comes back with it", async () => {
    await apply("settings.board", { op: "arrow.add", arrows: [{ id: "a77a00", from: "c7f2a1", to: "9b03de", label: "Why" }] });
    const removed = await apply("settings.board", { op: "card.remove", ids: ["9b03de"] });
    let d = await doc();
    expect(d.arrows).toEqual([]);
    expect(d.removed[0].arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de", label: "Why" }]);
    await apply("settings.board", removed.inverse!);
    d = await doc();
    expect(d.arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de", label: "Why" }]);
    expect(d.removed).toEqual([]);
  });

  it("an arrow between two cards removed together waits for both", async () => {
    await apply("settings.board", { op: "arrow.add", arrows: [{ id: "a77a00", from: "c7f2a1", to: "9b03de" }] });
    await apply("settings.board", { op: "card.remove", ids: ["c7f2a1", "9b03de"] });
    await apply("settings.board", { op: "card.restore", ids: ["c7f2a1"] });
    let d = await doc();
    expect(d.arrows).toEqual([]);
    expect(d.removed[0].arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de" }]);
    await apply("settings.board", { op: "card.restore", ids: ["9b03de"] });
    d = await doc();
    expect(d.arrows).toEqual([{ id: "a77a00", from: "c7f2a1", to: "9b03de" }]);
  });

  it("keeps a variant's `of` and an arrow naming a card that is not there", async () => {
    const raw = await doc();
    raw.cards[1].of = "c7f2a1";
    raw.arrows = [{ id: "x1", from: "c7f2a1", to: "ffffff", bend: 2 }];
    await writeFile(file("settings.board", "board.json"), JSON.stringify(raw));
    const s = await read("settings.board");
    expect(s.broken).toBeNull();
    await apply("settings.board", { op: "card.set", id: "c7f2a1", fields: { x: 5 } });
    const d = await doc();
    expect(d.cards[1].of).toBe("c7f2a1");
    expect(d.arrows).toEqual([{ id: "x1", from: "c7f2a1", to: "ffffff", bend: 2 }]);
  });
});
