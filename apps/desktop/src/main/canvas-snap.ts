import { BrowserWindow, session, type BrowserWindowConstructorOptions, type NativeImage, type Session } from "electron";
import { AGENT_VIEW_ALLOW, AGENT_VIEW_BLINK_FEATURES, AGENT_VIEW_SANDBOX } from "@realm/contracts";
import { agentViewRequestAllowed } from "./agent-view-requests";

/**
 * Pictures of a board's screen cards (Boards C6). One hidden window frames a served card exactly as
 * the board does, sandboxed to scripts alone, and captures it at the card's size. Jobs run one at a
 * time: a picture nobody is waiting on runs only while the person is not using the Mac, and an
 * agent's or a Save goes ahead of them. A page that never finishes loading is captured as far as it
 * got. The window is made on the first job and goes once it has been idle a while.
 *
 * The window has no preload, its own in-memory session, every permission refused, no navigation,
 * popup or download, and one request allowed: the card's own page. The server serves the page before
 * a job and releases its address after it.
 *
 * A picture's colours are the page's own sRGB values on any display. The window is offscreen, and
 * Electron's offscreen view reports a screen with the default colour space, sRGB, whatever profile
 * the Mac's display has; a shown window would follow the display, and on a Display P3 Mac a
 * green came back 61 redder. The page's fonts have loaded before it is captured, and it is taken from the
 * first paint known to be whole and sharp (`markJs`).
 */

/** Device pixels per board unit unless the caller asks for another. */
export const SNAP_SCALE = 2;
/** How long a card has to load and draw before it is captured as far as it got. */
export const SNAP_GIVE_UP_MS = 10_000;
/** How long a card has to take the mark on or off. */
const MARK_ANSWER_MS = 2_000;
/** How long a card that says it has drawn has to be painted: a kit's sheet took over 4 s on a Mac without a GPU. */
const DRAW_WAIT_MS = 8_000;
/** How long a card that never said so has to paint something. */
const UNSAID_WAIT_MS = 3_000;
/** How long a page may paint nothing before it is asked to. */
const PAINT_AGAIN_MS = 250;
/** How long a capture may take in all before the window is given up on. */
const SNAP_CAPTURE_MS = 2 * (MARK_ANSWER_MS + DRAW_WAIT_MS) + 2_000;
/**
 * Run in the card's frame: answers once its fonts have loaded, its pictures are decoded and two
 * frames have gone by, so what it shows has been drawn.
 */
export const DRAWN_JS = "document.fonts.ready" +
  ".then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))" +
  ".then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))";
/**
 * A mark over the corner of the card nearest the picture's top left, stripes two picture pixels wide
 * starting half way through one, put on and taken off by a sheet of its own so the card's elements never
 * change.
 *
 * A card says it has drawn (`DRAWN_JS`) before the window has painted it: for seconds, on a Mac without
 * a GPU, the window can still show nothing of it. Both colours at full strength mean the card is on
 * screen at the picture's own scale, and the first paint without them is a whole one made after that.
 */
const MARK = { long: 16, short: 4 };
export function markJs(on: boolean, job: Pick<SnapJob, "w" | "h" | "scale" | "bounds">): string {
  const px = (n: number) => `${n / job.scale}px`;
  const across = job.w >= job.h;
  // Bounds smaller than the card start inside it.
  const inside = (n = 0) => `${Math.max(0, -n)}px`;
  const css = "html::after { all: initial !important; content: '' !important; position: fixed !important;" +
    ` left: ${inside(job.bounds?.x)} !important; top: ${inside(job.bounds?.y)} !important; z-index: 2147483647 !important;` +
    ` width: ${px(across ? MARK.long : MARK.short)} !important; height: ${px(across ? MARK.short : MARK.long)} !important;` +
    ` background: repeating-linear-gradient(${across ? 90 : 180}deg, #f0f 0 ${px(1)}, #0f0 ${px(1)} ${px(3)}, #f0f ${px(3)} ${px(4)}) !important; }`;
  return "{ document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => !s.realmMark);" +
    (on ? ` const s = Object.assign(new CSSStyleSheet(), { realmMark: true }); s.replaceSync(${JSON.stringify(css)}); document.adoptedStyleSheets.push(s);` : "") +
    " true }";
}

/** Whether both of the mark's colours are in a bitmap at full strength. One drawn small and stretched has them mixed. */
export function hasMark(bitmap: Buffer): boolean {
  let pink = false, green = false;
  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    const [a, g, b] = [bitmap[i]!, bitmap[i + 1]!, bitmap[i + 2]!];
    if (a > 215 && b > 215 && g < 40) pink = true;
    if (a < 40 && b < 40 && g > 215) green = true;
  }
  return pink && green;
}

/** How long the window is kept with nothing to do. */
export const SNAP_CLOSE_AFTER_MS = 30_000;
/** How often a waiting picture asks whether the person has stopped using the Mac. */
const IDLE_POLL_MS = 500;
/** No "persist:" prefix, so it is held in memory and gone with the app. */
export const SNAP_PARTITION = "realm-card-snap";

/**
 * Where the card sits in a picture bigger than it, in board units: the picture is `w` × `h` with the
 * card at `x`, `y`. Figma's picture of a node takes in its shadows, so ours is drawn the same size.
 */
export type SnapBounds = { w: number; h: number; x: number; y: number };

export type SnapJob = {
  url: string; w: number; h: number; scale: number; urgent: boolean; deadline?: number; bounds?: SnapBounds;
};

/** The hidden window, as the queue uses it. `frame` resolves once the card's page has loaded. */
export type SnapPage = {
  frame(job: SnapJob): Promise<void>;
  capture(job: SnapJob): Promise<Buffer>;
  /** Unload the card, so nothing of it runs between pictures. */
  clear(): Promise<void>;
  destroy(): void;
};

type Queued = { job: SnapJob; resolve: (png: Buffer) => void; reject: (e: Error) => void };

export class CardSnapper {
  private readonly jobs: Queued[] = [];
  private running = false;
  private page: SnapPage | null = null;
  private closer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly o: {
    open: () => SnapPage;
    /** Whether the person has stopped using the Mac for now. */
    idle: () => boolean;
    now?: () => number;
    giveUpMs?: number;
    closeAfterMs?: number;
  }) {}

  /** A PNG of the card at `url`. An urgent job goes after the urgent ones already waiting and ahead of the rest. */
  snap(job: SnapJob): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const queued = { job, resolve, reject };
      const at = job.urgent ? this.jobs.findIndex((q) => !q.job.urgent) : -1;
      if (at < 0) this.jobs.push(queued); else this.jobs.splice(at, 0, queued);
      void this.run();
    });
  }

  /** Jobs waiting, for the live check and tests. */
  get waiting(): number { return this.jobs.length; }
  get open(): boolean { return this.page !== null; }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    clearTimeout(this.closer);
    try {
      while (this.jobs.length) {
        const head = this.jobs[0]!;
        if (!head.job.urgent && !this.o.idle()) { await sleep(IDLE_POLL_MS); continue; }
        this.jobs.shift();
        if (head.job.deadline !== undefined && (this.o.now ?? Date.now)() > head.job.deadline) {
          head.reject(new Error("the picture was no longer wanted"));
          continue;
        }
        try {
          head.resolve(await this.take(head.job));
        } catch (e) {
          // A window that failed once is made again for the next job rather than trusted.
          this.page?.destroy();
          this.page = null;
          head.reject(e instanceof Error ? e : new Error(String(e)));
        }
      }
    } finally {
      this.running = false;
      if (this.page) this.closer = setTimeout(() => { this.page?.destroy(); this.page = null; }, this.o.closeAfterMs ?? SNAP_CLOSE_AFTER_MS);
    }
  }

  private async take(job: SnapJob): Promise<Buffer> {
    const page = (this.page ??= this.o.open());
    const giveUp = this.o.giveUpMs ?? SNAP_GIVE_UP_MS;
    // A page that never loads is captured as far as it got; a load that fails is captured too, as
    // what the board itself would show.
    await Promise.race([page.frame(job).catch(() => {}), sleep(giveUp)]);
    try {
      return await within(page.capture(job), SNAP_CAPTURE_MS, "the hidden window did not answer");
    } finally {
      await within(page.clear(), giveUp, "").catch(() => {});
    }
  }
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function within<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  return Promise.race([p, sleep(ms).then(() => { throw new Error(why); })]);
}

const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** Whether a bitmap, four bytes to a pixel, is one colour all over: a page that has drawn nothing yet. */
export const isFlat = (bitmap: Buffer): boolean => bitmap.subarray(4).equals(bitmap.subarray(0, Math.max(0, bitmap.length - 4)));

/**
 * The window's own page: the card in a frame at its size, with the board's sandbox and permissions,
 * on white as a live screen is. It runs no script of its own, and may frame only the card's origin.
 * With `bounds` the page is their size and the card sits inside it where they say.
 */
export function snapHostPage(url: string, w: number, h: number, scale = 1, bounds?: SnapBounds): string {
  const origin = new URL(url).origin;
  const page = bounds ?? { w, h, x: 0, y: 0 };
  // The window draws at SNAP_SCALE by itself. Only a picture at another scale is stretched: a stretched card
  // is drawn at its own size first, and that soft paint was kept.
  const k = scale / SNAP_SCALE;
  const at = bounds ? ` position: absolute; left: ${bounds.x * k}px; top: ${bounds.y * k}px;` : "";
  return `<!doctype html><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${attr(origin)}">` +
    `<style>html, body { margin: 0; width: ${page.w * k}px; height: ${page.h * k}px; overflow: hidden; background: #fff; }` +
    ` iframe { display: block; border: 0; width: ${w}px; height: ${h}px; color-scheme: light;${at}` +
    `${k === 1 ? "" : ` transform: scale(${k}); transform-origin: 0 0;`} }</style>` +
    `<iframe src="${attr(url)}" sandbox="${AGENT_VIEW_SANDBOX}" allow="${attr(AGENT_VIEW_ALLOW)}" referrerpolicy="no-referrer"></iframe>`;
}

/**
 * The one request the window lets through: the card's own document, asked for by the window's page.
 * Everything a card asks for itself (a picture, a fetch, its own reload or a move of the top window)
 * comes from inside the card's frame and is refused, as main's guard refuses it on the board.
 */
export function snapRequestAllowed(allowed: string | null, details: Parameters<typeof agentViewRequestAllowed>[0]): boolean {
  if (details.url.startsWith("data:")) return details.frame === null || details.frame.parent === null;
  return allowed !== null && details.url === allowed && agentViewRequestAllowed(details);
}

export const SNAP_WINDOW: BrowserWindowConstructorOptions = {
  show: false,
  frame: false,
  useContentSize: true,
  width: 390,
  height: 844,
  webPreferences: {
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webSecurity: true,
    spellcheck: false,
    offscreen: { deviceScaleFactor: SNAP_SCALE },
    backgroundThrottling: false,
    partition: SNAP_PARTITION,
    enableBlinkFeatures: AGENT_VIEW_BLINK_FEATURES,
  },
};

let allowed: string | null = null;
let shut: Session | null = null;

/** The window's session, its rules set once: every permission refused, no download, one request. */
function snapSession(): Session {
  if (shut) return shut;
  const ses = session.fromPartition(SNAP_PARTITION);
  ses.setPermissionRequestHandler((_wc, _permission, answer) => answer(false));
  ses.setPermissionCheckHandler(() => false);
  ses.setDevicePermissionHandler(() => false);
  ses.on("will-download", (e) => e.preventDefault());
  ses.webRequest.onBeforeRequest((details, answer) => {
    let frame: Parameters<typeof agentViewRequestAllowed>[0]["frame"] = null;
    try { frame = details.frame ?? null; } catch { /* the frame is gone */ }
    answer({ cancel: !snapRequestAllowed(allowed, { url: details.url, resourceType: details.resourceType, frame }) });
  });
  return (shut = ses);
}

/** The hidden window Electron draws the pictures in. */
export function openSnapWindow(): SnapPage {
  snapSession();
  const win = new BrowserWindow(SNAP_WINDOW);
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.on("will-redirect", (e) => e.preventDefault());
  wc.on("will-frame-navigate", (e) => { if (e.url !== allowed && !e.url.startsWith("data:") && e.url !== "about:blank") e.preventDefault(); });
  wc.setAudioMuted(true);
  // No debugger here: another one may already hold every web contents (a live check's does), and a second
  // attach throws. The window draws at the picture's scale, and the picture is its own last paint:
  // capturePage on an offscreen window can answer with an empty frame.
  const sized = (job: SnapJob) => {
    const { w, h } = job.bounds ?? job;
    return { width: Math.max(1, Math.round(w * job.scale)), height: Math.max(1, Math.round(h * job.scale)) };
  };
  let painted: NativeImage | null = null;
  // Whether the card's frame answered that it has drawn. One that did not is taken as far as it got.
  let drew = false;
  wc.on("paint", (_e, _dirty, image) => { painted = image; });
  /** Waits for the next paint, and asks for one when none comes: a page that has settled paints no more by itself. */
  const nextPaint = () => new Promise<void>((r) => {
    const done = () => { clearTimeout(t); wc.off("paint", done); r(); };
    const t = setTimeout(() => { wc.invalidate(); done(); }, PAINT_AGAIN_MS);
    wc.on("paint", done);
  });
  /** Waits up to `ms` for a paint that will do. */
  const paintedUntil = async (will: (image: NativeImage) => boolean, ms: number): Promise<boolean> => {
    const until = Date.now() + ms;
    while (!painted || !will(painted)) {
      if (Date.now() >= until) return false;
      await nextPaint();
    }
    return true;
  };
  /** Whether a paint shows the mark (`markJs`) where the card's corner is. */
  const marked = (job: SnapJob, image: NativeImage): boolean => {
    const { width, height } = image.getSize();
    const at = (units = 0) => Math.max(0, Math.floor(units * job.scale));
    const x = at(job.bounds?.x), y = at(job.bounds?.y), side = MARK.long + 1;
    if (x >= width || y >= height) return false;
    return hasMark(image.crop({ x, y, width: Math.min(side, width - x), height: Math.min(side, height - y) }).toBitmap());
  };

  return {
    async frame(job) {
      allowed = job.url;
      const { width, height } = sized(job);
      win.setContentSize(Math.ceil(width / SNAP_SCALE), Math.ceil(height / SNAP_SCALE));
      painted = null;
      drew = false;
      // Resolves on the page's load event, which waits for the card's frame to load.
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(snapHostPage(job.url, job.w, job.h, job.scale, job.bounds))}`);
      // A font is fetched once text asks for it, which can be after the load event, and a picture is
      // decoded after it. The card's own script could hold this forever: the queue waits SNAP_GIVE_UP_MS and no more.
      const said = !!(await wc.mainFrame.frames[0]?.executeJavaScript(DRAWN_JS).catch(() => false));
      // A page given up on can answer while the next one loads.
      if (allowed === job.url) drew = said;
      // And a moment for what the card's own script draws after its load.
      await sleep(100);
    },
    async capture(job) {
      const { width, height } = sized(job);
      const card = wc.mainFrame.frames[0];
      if (drew && card) {
        const mark = (on: boolean) => within(card.executeJavaScript(markJs(on, job)), MARK_ANSWER_MS, "").catch(() => {});
        await mark(true);
        await paintedUntil((image) => marked(job, image), DRAW_WAIT_MS);
        await mark(false);
        if (!(await paintedUntil((image) => !marked(job, image), DRAW_WAIT_MS))) throw new Error("the card was not painted again");
      } else {
        await paintedUntil((image) => !isFlat(image.toBitmap()), UNSAID_WAIT_MS);
      }
      const image = painted ?? (await wc.capturePage());
      const shown = image.getSize();
      // The window is whole units wide, so an odd picture is a pixel smaller than its paint.
      return (shown.width === width && shown.height === height ? image : image.crop({ x: 0, y: 0, width, height })).toPNG();
    },
    async clear() {
      allowed = null;
      await win.loadURL("data:text/html;charset=utf-8,");
    },
    destroy() {
      allowed = null;
      if (!win.isDestroyed()) win.destroy();
    },
  };
}
