import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Device pixels per board unit in a picture the board shows. */
export const PICTURE_SCALE = 2;
/** The longest side a picture may have, in pixels. A card can be any height, and its picture is a window's paint. */
export const PICTURE_MAX_SIDE = 8192;

/** The scale a card is drawn at: the one asked for, or less where its longest side would pass the cap. */
export const pictureScale = (w: number, h: number, asked = PICTURE_SCALE): number => Math.min(asked, PICTURE_MAX_SIDE / Math.max(w, h));

export type CardPageServed = { html: string; csp: string };

/** A picture `w` × `h` board units with the card at `x`, `y` inside it, as `main/canvas-snap.ts` takes it. */
export type PictureBounds = { w: number; h: number; x: number; y: number };

/**
 * What the hidden window draws differently from before, in every key: a picture made before it may
 * differ in its pixels, so it is never shown again. 2: the window waits for the card's fonts.
 * 3: a heavy page is no longer taken blank.
 */
const DRAWING = 3;

export type CardPicturesDeps = {
  /**
   * Realm's cache folder for pictures. Never a board's own folder. A picture of a screen holds what the
   * screen drew, Apple's symbols included (`symbols.ts`), as any screenshot of the Mac does; the masks
   * the page drew them with are never kept.
   */
  dir: string;
  /** The card as the views listener serves it (`card-page.ts`). */
  page(spaceId: string, board: string, card: string): Promise<CardPageServed>;
  serve(page: CardPageServed): { url: string };
  release(url: string): void;
  /** Main's hidden window drawing the served page (`main/canvas-snap.ts`), as a PNG. */
  snap(job: { url: string } & SnapSize): Promise<Buffer>;
};

/**
 * Pictures of a board's screen cards (Boards C6), kept in Realm's cache by what was served: the
 * card's page with its pictures and fonts written in, Realm's first script, the policy it ran under,
 * and the size and scale it was drawn at. A changed file, picture or font is a new page and so a new
 * picture; the old one is never shown for it. The page's address is held only while it is drawn.
 */
export class CardPictures {
  private readonly making = new Map<string, Promise<Buffer>>();

  constructor(private readonly d: CardPicturesDeps) {}

  /** A PNG of the card at its size. `urgent` is an agent's or a Save, which goes ahead of the rest. */
  async picture(spaceId: string, board: string, card: string, o: { w: number; h: number; scale?: number; urgent?: boolean }): Promise<Buffer> {
    return this.pictureOf(await this.d.page(spaceId, board, card), o);
  }

  /**
   * A PNG of a page served as a card is, such as a library's sheet (`libraryPage`) or one component
   * of a library being imported. With `bounds` the picture is their size, the card inside it where
   * they say. With `keep: false` the picture is drawn every time and never kept: a component being
   * imported is drawn once, from a page no board holds, and may well be one colour all over.
   */
  async pictureOf(page: CardPageServed, o: { w: number; h: number; scale?: number; urgent?: boolean; bounds?: PictureBounds; keep?: boolean }): Promise<Buffer> {
    const w = Math.max(1, Math.round(o.w)), h = Math.max(1, Math.round(o.h));
    const scale = o.bounds ? pictureScale(o.bounds.w, o.bounds.h, o.scale) : pictureScale(w, h, o.scale);
    const job = { w, h, scale, urgent: o.urgent === true, ...(o.bounds ? { bounds: o.bounds } : {}) };
    if (o.keep === false) return this.draw(page, { ...job, mayBePlain: true });
    const key = pictureKey(page, w, h, scale, o.bounds);
    const file = join(this.d.dir, `${key}.png`);
    const kept = await readFile(file).catch(() => null);
    if (kept) return kept;
    let made = this.making.get(key);
    if (!made) {
      made = this.make(page, job, file).finally(() => this.making.delete(key));
      this.making.set(key, made);
    }
    return made;
  }

  private async make(page: CardPageServed, job: SnapSize, file: string): Promise<Buffer> {
    const png = await this.draw(page, job);
    await mkdir(this.d.dir, { recursive: true });
    // Written beside and renamed, so a picture read while another is written is never half of one.
    const part = `${file}.${randomBytes(4).toString("hex")}.part`;
    await writeFile(part, png);
    await rename(part, file);
    return png;
  }

  /** Serves the page only while it is drawn. */
  private async draw(page: CardPageServed, job: SnapSize): Promise<Buffer> {
    const { url } = this.d.serve(page);
    try {
      return await this.d.snap({ url, ...job });
    } finally {
      this.d.release(url);
    }
  }
}

type SnapSize = { w: number; h: number; scale: number; urgent: boolean; bounds?: PictureBounds; mayBePlain?: boolean };

/** What a picture is kept by: how it is drawn, the served page and its policy with their nonce taken out, its size, scale and bounds. */
export function pictureKey(page: CardPageServed, w: number, h: number, scale: number, bounds?: PictureBounds): string {
  const nonce = /'nonce-([^']+)'/.exec(page.csp)?.[1];
  const plain = (s: string) => (nonce ? s.split(nonce).join("") : s);
  const at = bounds ? [bounds.w, bounds.h, bounds.x, bounds.y] : null;
  return createHash("sha256").update(JSON.stringify([DRAWING, plain(page.html), plain(page.csp), w, h, scale, at])).digest("hex");
}
