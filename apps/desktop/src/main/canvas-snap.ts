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
 * green came back 61 redder. The page's fonts have loaded before it is captured.
 */

/** Device pixels per board unit unless the caller asks for another. */
export const SNAP_SCALE = 2;
/** How long a page has to load before it is captured as far as it got. */
export const SNAP_GIVE_UP_MS = 4_000;
/** How long a card's fonts and pictures have to load after the page has. */
const SNAP_FONTS_MS = 2_000;
/** How long a loaded page has to draw something. Within the give-up, which would fail the job. */
const DRAW_WAIT_MS = 3_000;
/** How long a card that may be one colour all over has to paint something else once it says it drew. */
const PLAIN_WAIT_MS = 500;
/**
 * Run in the card's frame: answers once its fonts have loaded, its pictures are decoded and two
 * frames have gone by, so what it shows has been drawn.
 */
export const DRAWN_JS = "document.fonts.ready" +
  ".then(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))))" +
  ".then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))))";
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
  /** One colour all over is a likely answer (a divider being compared with Figma's), so it is not waited out. */
  mayBePlain?: boolean;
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
      return await within(page.capture(job), giveUp, "the hidden window did not answer");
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
  const at = bounds ? ` position: absolute; left: ${bounds.x * scale}px; top: ${bounds.y * scale}px;` : "";
  return `<!doctype html><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; frame-src ${attr(origin)}">` +
    `<style>html, body { margin: 0; width: ${page.w * scale}px; height: ${page.h * scale}px; overflow: hidden; background: #fff; }` +
    ` iframe { display: block; border: 0; width: ${w}px; height: ${h}px; color-scheme: light;${at}` +
    ` transform: scale(${scale}); transform-origin: 0 0; }</style>` +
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
    offscreen: true,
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
  // attach throws. The host page scales the card itself, and the picture is the window's own last paint:
  // capturePage on an offscreen window can answer with an empty frame.
  const sized = (job: SnapJob) => {
    const { w, h } = job.bounds ?? job;
    return { width: Math.max(1, Math.round(w * job.scale)), height: Math.max(1, Math.round(h * job.scale)) };
  };
  let painted: NativeImage | null = null;
  // When the card said it had drawn, and the paints since. The first can still be without the card's
  // frame in it, and a heavy page's next few can be too.
  let drawnAt = 0;
  let paintsSinceDrawn = -1;
  const nextPaint = (ms: number) => new Promise<void>((r) => {
    const done = () => { clearTimeout(t); wc.off("paint", done); r(); };
    const t = setTimeout(done, ms);
    wc.on("paint", done);
  });
  wc.on("paint", (_e, _dirty, image) => {
    painted = image;
    if (paintsSinceDrawn >= 0) paintsSinceDrawn++;
  });

  return {
    async frame(job) {
      allowed = job.url;
      const { width, height } = sized(job);
      win.setContentSize(width, height);
      painted = null;
      paintsSinceDrawn = -1;
      // Resolves on the page's load event, which waits for the card's frame to load.
      await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(snapHostPage(job.url, job.w, job.h, job.scale, job.bounds))}`);
      // A font is fetched once text asks for it, which can be after the load event, and a picture is
      // decoded after it. The card's own script could hold this forever, so it is given a while and no more.
      const card = wc.mainFrame.frames[0];
      if (card && await within(card.executeJavaScript(DRAWN_JS), SNAP_FONTS_MS, "").catch(() => false)) {
        drawnAt = Date.now();
        paintsSinceDrawn = 0;
      }
      // Loaded is not yet painted: ask for a fresh frame and wait for it, then once more for what the
      // card's own script drew after its load.
      wc.invalidate();
      await nextPaint(500);
      await sleep(100);
      wc.invalidate();
      await nextPaint(250);
    },
    async capture(job) {
      const { width, height } = sized(job);
      // A heavy page, such as a library's sheet, can take longer over its first paint than `frame` allows,
      // and the picture is kept on disk: one of a single colour is taken only of a page that stays so.
      const until = Date.now() + DRAW_WAIT_MS;
      const plain = () => job.mayBePlain === true && paintsSinceDrawn >= 2 && Date.now() - drawnAt >= PLAIN_WAIT_MS;
      while ((!painted || (isFlat(painted.toBitmap()) && !plain())) && Date.now() < until) await nextPaint(250);
      const image = painted ?? (await wc.capturePage());
      // The paint comes at the screen's own scale, which can be 2 on a Retina Mac.
      const shown = image.getSize();
      return (shown.width === width && shown.height === height ? image : image.resize({ width, height, quality: "best" })).toPNG();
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
