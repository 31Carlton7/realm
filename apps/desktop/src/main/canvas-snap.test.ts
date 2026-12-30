import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ BrowserWindow: class {}, session: {} }));
const { CardSnapper, isFlat, SNAP_PARTITION, SNAP_SCALE, SNAP_WINDOW, snapHostPage, snapRequestAllowed } = await import("./canvas-snap");
type SnapJob = import("./canvas-snap").SnapJob;
type SnapPage = import("./canvas-snap").SnapPage;

const CARD = "http://k1.agent-view.localhost:4100/v/token1";
const job = (url: string, urgent = false): SnapJob => ({ url, w: 390, h: 844, scale: 2, urgent });

/** A window that records what it framed, and whose loads finish only when told. */
function fakePage(o: { hang?: boolean } = {}) {
  const log: string[] = [];
  let destroyed = 0;
  const page: SnapPage = {
    frame: async (j) => { log.push(`frame ${j.url}`); if (o.hang) await new Promise(() => {}); },
    capture: async (j) => { log.push(`capture ${j.url}`); return Buffer.from(`png ${j.url}`); },
    clear: async () => { log.push("clear"); },
    destroy: () => { destroyed++; },
  };
  return { page, log, destroyed: () => destroyed };
}

describe("CardSnapper", () => {
  it("frames, captures and clears one card at a time", async () => {
    const f = fakePage();
    const s = new CardSnapper({ open: () => f.page, idle: () => true, closeAfterMs: 10 });
    const [a, b] = await Promise.all([s.snap(job("a")), s.snap(job("b"))]);
    expect(a.toString()).toBe("png a");
    expect(b.toString()).toBe("png b");
    expect(f.log).toEqual(["frame a", "capture a", "clear", "frame b", "capture b", "clear"]);
  });

  it("puts an agent's picture and a Save ahead of the pictures nobody waits on", async () => {
    const f = fakePage();
    let idle = false;
    const s = new CardSnapper({ open: () => f.page, idle: () => idle, closeAfterMs: 10 });
    const done: string[] = [];
    const bg = [s.snap(job("bg1")), s.snap(job("bg2"))].map((p) => p.then((b) => done.push(b.toString())));
    const urgent = s.snap(job("agent", true)).then((b) => done.push(b.toString()));
    await urgent;
    // The person is still at the Mac, so only the urgent picture has been taken.
    expect(done).toEqual(["png agent"]);
    idle = true;
    await Promise.all(bg);
    expect(done).toEqual(["png agent", "png bg1", "png bg2"]);
  });

  it("captures a page that never finishes as far as it got, and the next job still runs", async () => {
    const f = fakePage({ hang: true });
    const s = new CardSnapper({ open: () => f.page, idle: () => true, giveUpMs: 20, closeAfterMs: 10 });
    const png = await s.snap(job("slow"));
    expect(png.toString()).toBe("png slow");
    expect((await s.snap(job("next"))).toString()).toBe("png next");
  });

  it("closes the window once it has been idle", async () => {
    const f = fakePage();
    const s = new CardSnapper({ open: () => f.page, idle: () => true, closeAfterMs: 5 });
    await s.snap(job("a"));
    expect(s.open).toBe(true);
    await new Promise((r) => setTimeout(r, 30));
    expect(s.open).toBe(false);
    expect(f.destroyed()).toBe(1);
  });

  it("drops a job its caller stopped waiting for", async () => {
    const f = fakePage();
    const s = new CardSnapper({ open: () => f.page, idle: () => true, now: () => 2_000, closeAfterMs: 10 });
    await expect(s.snap({ ...job("late"), deadline: 1_000 })).rejects.toThrow(/no longer wanted/);
    expect(f.log).toEqual([]);
  });
});

describe("the hidden window", () => {
  it("frames the card with scripts alone and no permissions, at the card's size", () => {
    const html = snapHostPage(CARD, 390, 844);
    const frames = [...html.matchAll(/<iframe\b[^>]*>/g)].map((m) => m[0]);
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatch(/\ssandbox="allow-scripts"[\s>]/);
    expect(frames[0]).toContain(`src="${CARD}"`);
    expect(frames[0]).toContain(`allow="focus-without-user-activation 'none'"`);
    expect(html).toContain("frame-src http://k1.agent-view.localhost:4100\"");
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain("width: 390px; height: 844px");
  });

  it("draws the card at its own size, for the window to draw at the picture's scale", () => {
    const html = snapHostPage(CARD, 390, 844, 2);
    expect(html).toContain("html, body { margin: 0; width: 390px; height: 844px;");
    expect(html).toContain("width: 390px; height: 844px; color-scheme: light; }");
    // A stretched card is painted soft before it is painted sharp, and the soft paint was kept.
    expect(html).not.toContain("transform");
    expect(SNAP_WINDOW.webPreferences!.offscreen).toEqual({ deviceScaleFactor: SNAP_SCALE });
  });

  it("shrinks the card for a picture at a smaller scale", () => {
    const html = snapHostPage(CARD, 400, 800, 1);
    expect(html).toContain("html, body { margin: 0; width: 200px; height: 400px;");
    expect(html).toContain("width: 400px; height: 800px; color-scheme: light; transform: scale(0.5); transform-origin: 0 0; }");
  });

  it("places the card inside bounds bigger than it, and the page takes their size", () => {
    const html = snapHostPage(CARD, 40, 20, 2, { w: 44, h: 24, x: 2, y: 1 });
    expect(html).toContain("html, body { margin: 0; width: 44px; height: 24px;");
    expect(html).toContain("width: 40px; height: 20px; color-scheme: light; position: absolute; left: 2px; top: 1px; }");
  });

  it("draws offscreen, where Electron paints sRGB whatever the display's profile", () => {
    // A shown window, or an offscreen one painting to a shared texture, would follow the display or
    // another colour space, and a picture's colours would differ from Mac to Mac.
    expect(SNAP_WINDOW.webPreferences!.offscreen).toBeTruthy();
    expect(SNAP_WINDOW.webPreferences!.offscreen).not.toHaveProperty("useSharedTexture");
  });

  it("tells a page that has drawn nothing from one that has, by a single pixel", () => {
    const page = Buffer.alloc(40 * 30 * 4, 0xff);
    expect(isFlat(page)).toBe(true);
    page[page.length - 2] = 0xfe;
    expect(isFlat(page)).toBe(false);
  });

  it("has no preload, an in-memory session and no Node", () => {
    const p = SNAP_WINDOW.webPreferences!;
    expect(p.preload).toBeUndefined();
    expect(p.sandbox).toBe(true);
    expect(p.contextIsolation).toBe(true);
    expect(p.nodeIntegration).toBe(false);
    expect(p.partition).toBe(SNAP_PARTITION);
    expect(SNAP_PARTITION.startsWith("persist:")).toBe(false);
    expect(SNAP_WINDOW.show).toBe(false);
  });

  it("lets through the card's own page and nothing the card asks for", () => {
    const host = { url: "data:text/html,…", parent: null };
    const card = { url: CARD, parent: host };
    const blank = { url: "", parent: host };
    expect(snapRequestAllowed(CARD, { url: CARD, resourceType: "subFrame", frame: blank })).toBe(true);
    // Its own reload, a picture from the web, a second card, and anything once the picture is taken.
    expect(snapRequestAllowed(CARD, { url: CARD, resourceType: "subFrame", frame: card })).toBe(false);
    expect(snapRequestAllowed(CARD, { url: "https://example.com/a.png", resourceType: "image", frame: card })).toBe(false);
    expect(snapRequestAllowed(CARD, { url: "http://k2.agent-view.localhost:4100/v/t", resourceType: "subFrame", frame: blank })).toBe(false);
    expect(snapRequestAllowed(null, { url: CARD, resourceType: "subFrame", frame: blank })).toBe(false);
    // The window's own page, and nothing else written as data.
    expect(snapRequestAllowed(null, { url: "data:text/html,x", resourceType: "mainFrame", frame: null })).toBe(true);
    expect(snapRequestAllowed(CARD, { url: "data:text/html,x", resourceType: "subFrame", frame: card })).toBe(false);
  });
});
