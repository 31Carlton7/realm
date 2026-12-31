import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SnapBounds, SnapJob } from "./canvas-snap";

/*
 * The hidden window's own wait, on a stand-in Electron: the window paints every 50 ms, or only
 * when told to `invalidate`, and `card.paint` says what of the card a paint shows at that moment.
 */

type Px = [number, number, number, number];
const BLANK: Px = [255, 255, 255, 255], INK: Px = [20, 20, 20, 255], SOFT: Px = [90, 90, 90, 255];
const PINK: Px = [255, 0, 255, 255], GREEN: Px = [0, 255, 0, 255];
/** The mark as drawn at one pixel to a unit and stretched to two: its colours run into each other. */
const RUN_TOGETHER: Px[] = [[191, 64, 191, 255], [64, 191, 64, 255]];

type Paint = { px: Px; mark?: "sharp" | "soft" };
const card = { says: true, saysAfter: 0, still: false, markOn: false, markJs: [] as string[], crops: [] as unknown[], size: { width: 80, height: 40 }, paint: (): Paint => ({ px: BLANK }) };

const image = ({ px, mark }: Paint) => ({
  getSize: () => card.size,
  toBitmap: () => Buffer.from([px, px, px].flat()),
  crop: (at: unknown) => {
    card.crops.push(at);
    return { toPNG: () => Buffer.from("cropped"), toBitmap: () => Buffer.from([px, ...(mark === "sharp" ? [PINK, GREEN] : mark === "soft" ? RUN_TOGETHER : []), px].flat()) };
  },
  toPNG: () => Buffer.from(mark ? "marked" : px),
});

vi.mock("electron", () => {
  class BrowserWindow {
    private readonly events = new EventEmitter();
    private readonly paint = () => this.events.emit("paint", {}, {}, image(card.paint()));
    webContents = Object.assign(this.events, {
      setWindowOpenHandler: () => {}, setAudioMuted: () => {},
      invalidate: () => { setTimeout(this.paint, 5); },
      mainFrame: { frames: [{ executeJavaScript: async (js: string) => {
        if (js.includes("document.fonts")) {
          await new Promise((r) => setTimeout(r, card.saysAfter));
          if (card.says) return true;
          throw new Error("the frame is gone");
        }
        card.markJs.push(js);
        card.markOn = js.includes("html::after");
      } }] },
      capturePage: async () => image(card.paint()),
    });
    private readonly ticker = setInterval(() => { if (!card.still) this.paint(); }, 50);
    setContentSize() {}
    async loadURL() {}
    isDestroyed() { return false; }
    destroy() { clearInterval(this.ticker); }
  }
  const ses = {
    setPermissionRequestHandler: () => {}, setPermissionCheckHandler: () => {}, setDevicePermissionHandler: () => {},
    on: () => {}, webRequest: { onBeforeRequest: () => {} },
  };
  return { BrowserWindow, session: { fromPartition: () => ses } };
});

const { CardSnapper, hasMark, markJs, openSnapWindow } = await import("./canvas-snap");
const JOB: SnapJob = { url: "http://k1.agent-view.localhost:4100/v/t", w: 40, h: 20, scale: 2, urgent: true };

async function taken(bounds?: SnapBounds): Promise<{ ms: number; png?: Buffer; error?: Error }> {
  const job = { ...JOB, ...(bounds ? { bounds } : {}) };
  const page = openSnapWindow();
  const start = Date.now();
  let end: { ms: number; png?: Buffer; error?: Error } | undefined;
  void page.frame(job).then(() => page.capture(job))
    .then((png) => { end = { ms: Date.now() - start, png }; }, (error: Error) => { end = { ms: Date.now() - start, error }; });
  while (!end) await vi.advanceTimersByTimeAsync(50);
  page.destroy();
  return end;
}
/** What the window shows of a card that is whole: its ink, and the mark while it is on. */
const whole = (px: Px): Paint => ({ px, ...(card.markOn ? { mark: "sharp" as const } : {}) });

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(card, { says: true, saysAfter: 0, still: false, markOn: false, markJs: [], crops: [], size: { width: 80, height: 40 } });
});
afterEach(() => { vi.useRealTimers(); });

describe("the hidden window's wait", () => {
  it("takes the card without the mark, soon after it is drawn", async () => {
    card.paint = () => whole(INK);
    const { ms, png } = await taken();
    expect([...png!]).toEqual(INK);
    expect(card.markOn).toBe(false);
    expect(ms).toBeLessThan(500);
  });

  it("takes a card of one colour as soon as any other", async () => {
    card.paint = () => whole(BLANK);
    const { ms, png } = await taken();
    expect([...png!]).toEqual(BLANK);
    expect(ms).toBeLessThan(500);
  });

  it("does not take a heavy card blank when it says it has drawn long before the window paints it", async () => {
    const from = Date.now();
    card.paint = () => (Date.now() - from > 5_000 ? whole(INK) : { px: BLANK });
    expect([...(await taken()).png!]).toEqual(INK);
  });

  it("waits for a heavy card to say it has drawn, and does not take a paint from before it does", async () => {
    const from = Date.now();
    card.saysAfter = 7_000;
    card.paint = () => (Date.now() - from > 7_000 ? whole(INK) : { px: SOFT });
    let png: Buffer | undefined;
    void new CardSnapper({ open: openSnapWindow, idle: () => true }).snap(JOB).then((p) => { png = p; });
    while (!png) await vi.advanceTimersByTimeAsync(50);
    expect([...png]).toEqual(INK);
  });

  it("asks a window that paints nothing more to paint again", async () => {
    card.still = true;
    card.paint = () => whole(INK);
    expect([...(await taken()).png!]).toEqual(INK);
  });

  it("does not take a card still drawn small and stretched", async () => {
    const from = Date.now();
    card.paint = () => (Date.now() - from > 900 ? whole(INK) : { px: SOFT, ...(card.markOn ? { mark: "soft" as const } : {}) });
    expect([...(await taken()).png!]).toEqual(INK);
  });

  it("never hands over a picture with the mark in it", async () => {
    card.paint = () => ({ px: INK, ...(card.markJs.length ? { mark: "sharp" as const } : {}) });
    const { error, png } = await taken();
    expect(png).toBeUndefined();
    expect(error!.message).toMatch(/not painted again/);
  });

  it("takes a card that never shows the mark as far as it got", async () => {
    card.paint = () => ({ px: INK });
    expect([...(await taken()).png!]).toEqual(INK);
  });

  it("waits for a card that never said it drew to paint something, and no mark is put on it", async () => {
    const from = Date.now();
    card.says = false;
    card.paint = () => ({ px: Date.now() - from > 1_000 ? INK : BLANK });
    expect([...(await taken()).png!]).toEqual(INK);
    expect(card.markJs).toEqual([]);
  });

  it("looks for the mark at the card's corner, or at the picture's when that is inside the card", async () => {
    card.paint = () => whole(INK);
    card.size = { width: 120, height: 60 };
    await taken({ w: 60, h: 30, x: 10, y: 5 });
    expect(card.crops[0]).toEqual({ x: 20, y: 10, width: 17, height: 17 });
    card.crops = [];
    card.size = { width: 40, height: 20 };
    await taken({ w: 20, h: 10, x: -10, y: -5 });
    expect(card.crops[0]).toEqual({ x: 0, y: 0, width: 17, height: 17 });
    expect(card.markJs.at(-2)).toContain("left: 10px !important; top: 5px !important;");
  });

  it("cuts the paint to the picture, which is a pixel smaller when its size is odd", async () => {
    card.paint = () => whole(INK);
    card.size = { width: 82, height: 40 };
    expect((await taken()).png!.toString()).toBe("cropped");
    expect(card.crops.at(-1)).toEqual({ x: 0, y: 0, width: 80, height: 40 });
  });
});

describe("the mark", () => {
  it("is there only with both its colours at full strength", () => {
    const bitmap = (...px: Px[]) => Buffer.from(px.flat());
    expect(hasMark(bitmap(INK, PINK, GREEN))).toBe(true);
    expect(hasMark(bitmap(INK, PINK, PINK))).toBe(false);
    expect(hasMark(bitmap(INK, GREEN, GREEN))).toBe(false);
    expect(hasMark(bitmap(INK, ...RUN_TOGETHER))).toBe(false);
  });

  it("is striped along the card's longer side, two picture pixels to a stripe from half way through one", () => {
    const stripes = "#f0f 0 0.5px, #0f0 0.5px 1.5px, #f0f 1.5px 2px";
    expect(markJs(true, { w: 40, h: 20, scale: 2 })).toContain(`90deg, ${stripes}`);
    expect(markJs(true, { w: 1, h: 20, scale: 2 })).toContain(`180deg, ${stripes}`);
    expect(markJs(false, { w: 40, h: 20, scale: 2 })).not.toContain("html::after");
  });
});
