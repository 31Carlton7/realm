import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

/*
 * The hidden window's own wait, on a stand-in Electron: the card is painted as it is then on each
 * `invalidate` and every 50 ms, and its frame answers `DRAWN_JS` as the test says.
 */

const card = { answer: (): Promise<unknown> => Promise.resolve(true), pixels: (): number[] => [255, 255, 255, 255] };

const image = (px: number[]) => ({
  toBitmap: () => Buffer.from(Array.from({ length: 16 }, () => px).flat()),
  getSize: () => ({ width: 2, height: 2 }),
  toPNG: () => Buffer.from(px),
  resize: () => image(px),
});

vi.mock("electron", () => {
  const paints = (wc: EventEmitter) => () => wc.emit("paint", {}, {}, image(card.pixels()));
  class BrowserWindow {
    private readonly events = new EventEmitter();
    webContents = Object.assign(this.events, {
      setWindowOpenHandler: () => {}, setAudioMuted: () => {},
      invalidate: () => { setTimeout(paints(this.events), 5); },
      mainFrame: { frames: [{ executeJavaScript: () => card.answer() }] },
      capturePage: async () => image(card.pixels()),
    });
    // A live page paints on its own as it changes; this one every 50 ms.
    private readonly ticker = setInterval(paints(this.events), 50);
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

const { openSnapWindow } = await import("./canvas-snap");
const JOB = { url: "http://k1.agent-view.localhost:4100/v/t", w: 1, h: 1, scale: 2, urgent: true };

async function timed(job: typeof JOB & { still?: boolean } = JOB): Promise<{ ms: number; png: Buffer }> {
  const page = openSnapWindow();
  const start = Date.now();
  await page.frame(job);
  const png = await page.capture(job);
  page.destroy();
  return { ms: Date.now() - start, png };
}

describe("the hidden window's wait", () => {
  it("takes a card of one colour at once when the card says it has drawn", async () => {
    card.answer = () => Promise.resolve(true);
    card.pixels = () => [255, 255, 255, 255];
    const { ms, png } = await timed();
    expect([...png]).toEqual([255, 255, 255, 255]);
    expect(ms).toBeLessThan(1_500);
  });

  it("takes a page with no script of its own at its first paint once it has drawn, and waits a while more for one with", async () => {
    card.answer = () => Promise.resolve(true);
    card.pixels = () => [20, 20, 20, 255];
    expect((await timed({ ...JOB, still: true })).ms).toBeLessThan(90);
    expect((await timed()).ms).toBeGreaterThanOrEqual(100);
  });

  it("still waits out a page of one colour whose card never said it drew, until it draws", async () => {
    const from = Date.now();
    card.answer = () => Promise.reject(new Error("the frame is gone"));
    card.pixels = () => (Date.now() - from > 1_000 ? [20, 20, 20, 255] : [255, 255, 255, 255]);
    const { ms, png } = await timed();
    expect([...png]).toEqual([20, 20, 20, 255]);
    expect(ms).toBeGreaterThan(1_000);
  });
});
