import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { createHash } from "node:crypto";
import { CardPictures, PICTURE_MAX_SIDE, pictureKey, type CardPageServed, type PictureBounds } from "./card-picture";

let dir: string;
beforeEach(() => { dir = tempDir("card-pictures-"); });

let n = 0;
/** The page as card-page.ts serves it: a fresh nonce on every serving. */
const served = (body: string): CardPageServed => {
  const nonce = `nonce${++n}`;
  return { html: `<script nonce="${nonce}">first()</script>${body}`, csp: `default-src 'none'; script-src 'nonce-${nonce}'` };
};

function harness(files: Record<string, string>, o: { fail?: boolean } = {}) {
  const live = new Set<string>();
  const drawn: { url: string; w: number; h: number; scale: number; urgent: boolean; bounds?: PictureBounds; mayBePlain?: boolean }[] = [];
  let next = 0;
  const pictures = new CardPictures({
    dir: join(dir, "cache", "card-pictures"),
    page: async (_space, _board, card) => served(files[card]!),
    serve: () => { const url = `http://k${++next}.agent-view.localhost:4100/v/t`; live.add(url); return { url }; },
    release: (url) => { live.delete(url); },
    snap: async (job) => {
      drawn.push(job);
      if (o.fail) throw new Error("the window is gone");
      return Buffer.from(`png of ${job.url} ${job.w}x${job.h}`);
    },
  });
  return { pictures, live, drawn, files };
}

describe("CardPictures", () => {
  it("draws a card once and keeps the picture in the cache folder", async () => {
    const h = harness({ "cards/a.html": "<h1>A</h1>" });
    const first = await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 844 });
    const again = await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 844 });
    expect(again.equals(first)).toBe(true);
    expect(h.drawn).toHaveLength(1);
    expect(h.drawn[0]).toMatchObject({ w: 390, h: 844, scale: 2, urgent: false });
    expect(h.drawn[0]!.mayBePlain).toBeUndefined();
    expect((await readdir(join(dir, "cache", "card-pictures"))).filter((f) => f.endsWith(".png"))).toHaveLength(1);
  });

  it("draws a page it is told not to keep every time, lets it go once drawn, and keeps nothing", async () => {
    for (const fail of [false, true]) {
      const h = harness({}, { fail });
      const page = served("<div>importing</div>");
      const bounds = { w: 44, h: 24, x: 2, y: 1 };
      for (let i = 0; i < 2; i++) {
        const drawn = h.pictures.pictureOf(page, { w: 40, h: 20, scale: 2, bounds, urgent: true, keep: false });
        if (fail) await expect(drawn).rejects.toThrow("the window is gone"); else await drawn;
      }
      expect(h.drawn).toHaveLength(2);
      expect(h.drawn[0]).toMatchObject({ w: 40, h: 20, scale: 2, urgent: true, bounds, mayBePlain: true });
      expect(h.live.size).toBe(0);
      expect(await readdir(join(dir, "cache", "card-pictures")).catch(() => [])).toEqual([]);
    }
  });

  it("draws a changed file again rather than showing its old picture", async () => {
    const h = harness({ "cards/a.html": "<h1>A</h1>" });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 844 });
    h.files["cards/a.html"] = "<h1>B</h1>";
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 844 });
    expect(h.drawn).toHaveLength(2);
  });

  it("draws a new size again", async () => {
    const h = harness({ "cards/a.html": "<h1>A</h1>" });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 844 });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 400, h: 844 });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 400, h: 844, scale: 1 });
    expect(h.drawn).toHaveLength(3);
  });

  it("draws a tall or a wide card smaller rather than past the cap", async () => {
    const h = harness({ "cards/a.html": "<h1>A</h1>" });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 390, h: 20_000 });
    await h.pictures.picture("sp", "b.board", "cards/a.html", { w: 40_000, h: 300, scale: 4 });
    expect(h.drawn.map((j) => Math.max(j.w, j.h) * j.scale)).toEqual([PICTURE_MAX_SIDE, PICTURE_MAX_SIDE]);
  });

  it("gives back every address it served, when the picture is taken and when it fails", async () => {
    const ok = harness({ "a.html": "A", "b.html": "B" });
    await Promise.all([ok.pictures.picture("sp", "b.board", "a.html", { w: 10, h: 10 }), ok.pictures.picture("sp", "b.board", "b.html", { w: 10, h: 10 })]);
    expect(ok.drawn).toHaveLength(2);
    expect(ok.live.size).toBe(0);
    // A page not drawn above, so the cache cannot answer for it.
    const bad = harness({ "a.html": "never drawn" }, { fail: true });
    await expect(bad.pictures.picture("sp", "b.board", "a.html", { w: 10, h: 10 })).rejects.toThrow(/gone/);
    expect(bad.live.size).toBe(0);
  });

  it("draws a page in bounds bigger than it, as a component is set against Figma's picture with its shadow", async () => {
    const h = harness({});
    const bounds = { w: 44, h: 24, x: 2, y: 1 };
    await h.pictures.pictureOf(served("<button>Save</button>"), { w: 40, h: 20, bounds, urgent: true });
    await h.pictures.pictureOf(served("<button>Save</button>"), { w: 40, h: 20, urgent: true });
    expect(h.drawn).toEqual([
      expect.objectContaining({ w: 40, h: 20, scale: 2, bounds }),
      expect.not.objectContaining({ bounds: expect.anything() }),
    ]);
    await h.pictures.pictureOf(served("<p>tall</p>"), { w: 40, h: 20, bounds: { w: 40, h: 20_000, x: 0, y: 0 } });
    expect(h.drawn[2]!.scale * 20_000).toBe(PICTURE_MAX_SIDE);
  });

  it("draws a card asked for twice at once only once", async () => {
    const h = harness({ "a.html": "A" });
    await Promise.all([1, 2, 3].map(() => h.pictures.picture("sp", "b.board", "a.html", { w: 10, h: 10, urgent: true })));
    expect(h.drawn).toHaveLength(1);
    expect(h.drawn[0]!.urgent).toBe(true);
  });
});

describe("pictureKey", () => {
  it("is the same page served twice, whatever its nonce", () => {
    expect(pictureKey(served("<p>x</p>"), 10, 10, 2)).toBe(pictureKey(served("<p>x</p>"), 10, 10, 2));
  });

  it("changes with what was served: the card, its pictures, the policy, the size and the scale", () => {
    const base = served("<p>x</p>");
    const key = pictureKey(base, 10, 10, 2);
    expect(pictureKey(served("<p>y</p>"), 10, 10, 2)).not.toBe(key);
    expect(pictureKey(served(`<img src="data:image/png;base64,AAAB">`), 10, 10, 2)).not.toBe(pictureKey(served(`<img src="data:image/png;base64,AAAC">`), 10, 10, 2));
    expect(pictureKey({ ...base, csp: `${base.csp}; img-src data:` }, 10, 10, 2)).not.toBe(key);
    expect(pictureKey(base, 11, 10, 2)).not.toBe(key);
    expect(pictureKey(base, 10, 11, 2)).not.toBe(key);
    expect(pictureKey(base, 10, 10, 1)).not.toBe(key);
    expect(pictureKey(base, 10, 10, 2, { w: 12, h: 12, x: 1, y: 1 })).not.toBe(key);
    expect(pictureKey(base, 10, 10, 2, { w: 12, h: 12, x: 1, y: 1 })).not.toBe(pictureKey(base, 10, 10, 2, { w: 12, h: 12, x: 0, y: 1 }));
  });

  it("is never a key a picture drawn before the window waited for fonts was kept by", () => {
    const page = { html: "<p>x</p>", csp: "default-src 'none'" };
    const before = createHash("sha256").update(JSON.stringify([page.html, page.csp, 10, 10, 2])).digest("hex");
    expect(pictureKey(page, 10, 10, 2)).not.toBe(before);
  });
});
