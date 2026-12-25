import { acceleratorForChord, platformCapabilities, type QuickChatShortcutState } from "@realm/contracts";
import { restoredBounds, type SavedWindow } from "./window-state";

/**
 * The quick chat panel: the Quick Chat in a small window of its own, over whatever app is in front.
 *
 * It is not one of Realm's windows (window-registry.ts). It shows no space, has no browser pane and
 * is never restored, so it is made here and kept out of that registry; it opens with no Realm window
 * open, and opening it brings none forward.
 *
 * How it opens was measured on macOS 27.3 with Electron 45.3.0 (spike K0, 2026-11-20): a
 * `type: "panel"` window shown with `showInactive()` and then given the keyboard with `focus()`
 * left the front app as it was, and a page in the app behind heard no `blur` and no
 * `visibilitychange`. `hide()` gives the keyboard back.
 *
 * Electron-free, so the rules below are held by a unit test rather than by a live run.
 */

/**
 * The bar the panel opens as, and the most its shapes grow to. The bar is ChatGPT's companion bar as
 * measured on 2026-11-25 (330 × 40 pt, a capsule); the ceiling is the card the panel used to be.
 */
export const QUICK_CHAT_BAR = { width: 330, height: 40 } as const;
export const QUICK_CHAT_PANEL_MAX_HEIGHT = 520;

/** The clear margin round the shapes, which holds their shadow. The window is transparent there. */
export const QUICK_CHAT_PANEL_INSET = 16;

/** How far the bar sits from the display's right and bottom edges when it has not been dragged. */
const EDGE = 16;

/** The window at its smallest: the bar and its margin. */
export const QUICK_CHAT_PANEL_SIZE = {
  width: QUICK_CHAT_BAR.width + 2 * QUICK_CHAT_PANEL_INSET,
  height: QUICK_CHAT_BAR.height + 2 * QUICK_CHAT_PANEL_INSET,
} as const;

/** What the panel's renderer is told it is (`window.realm.surface`). */
export const QUICK_CHAT_SURFACE = "quick-chat";

/**
 * The options that gave a panel which takes typing without changing the front app. The title is
 * empty because a window kept out of a capture is still listed by name to the app capturing. It is
 * transparent and draws no shadow of its own: the page draws the bar and the card, with their
 * shadow, and the corners around them are clear.
 */
export const QUICK_CHAT_PANEL_OPTIONS = {
  frame: false, show: false, focusable: true, skipTaskbar: true, title: "",
  resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
  transparent: true, hasShadow: false, roundedCorners: false, backgroundColor: "#00000000",
  ...QUICK_CHAT_PANEL_SIZE,
} as const;

type Rect = { x: number; y: number; width: number; height: number };

/**
 * Where the panel opens: where it was dragged to while enough of that is still on a display,
 * otherwise in the bottom-right corner of the display the pointer is on, which is the one the person
 * is working on. A saved place is kept by its bottom edge, since the window grows upward from the bar
 * and was saved at whatever height it had then.
 */
export function quickChatPanelPlace(saved: SavedWindow | null, displays: Rect[], current: Rect): { x: number; y: number } {
  const bar = saved && { ...saved, ...QUICK_CHAT_PANEL_SIZE, y: saved.y + saved.height - QUICK_CHAT_PANEL_SIZE.height };
  const kept = restoredBounds(bar, displays,
    { ...QUICK_CHAT_PANEL_SIZE, minWidth: QUICK_CHAT_PANEL_SIZE.width, minHeight: QUICK_CHAT_PANEL_SIZE.height });
  if (!kept.center) return { x: kept.x, y: kept.y };
  const margin = EDGE - QUICK_CHAT_PANEL_INSET;
  return {
    x: current.x + current.width - QUICK_CHAT_PANEL_SIZE.width - margin,
    y: current.y + current.height - QUICK_CHAT_PANEL_SIZE.height - margin,
  };
}

/**
 * The meeting assistant's place. Under the assistant the panel is a pill 440 × 40 pt hung at the top
 * centre of the main display, where Cluely's sits, and its card drops from under it. Its own size,
 * place and saved state: the quick chat is ChatGPT's panel and keeps the bottom-right one above.
 */
export const ASSISTANT_BAR = { width: 440, height: 40 } as const;
export const ASSISTANT_PANEL_SIZE = {
  width: ASSISTANT_BAR.width + 2 * QUICK_CHAT_PANEL_INSET,
  height: ASSISTANT_BAR.height + QUICK_CHAT_PANEL_INSET,
} as const;

/** The native material behind the assistant's shapes. */
export const ASSISTANT_MATERIAL = "hud";

/** How far under the top edge the pill hangs on a display with no notch, so it overlaps the menu bar. */
const TOP_GAP = 6;
/** A menu bar this tall or taller is a notch's: the notch is black and draws nothing, so a pill
 *  hung across it would lose its middle. The pill hangs from the menu bar's lower edge instead. */
const NOTCHED_MENU_BAR = 32;

type DisplayRects = { bounds: Rect; workArea: Rect };

/** The window's top edge on a display: under the menu bar when that is a notch's, else a few points
 *  below the display's top edge. Taken from the display's own bounds, not its work area, so the pill
 *  can overlap the menu bar. */
export function assistantPanelTop({ bounds, workArea }: DisplayRects): number {
  const menuBar = workArea.y - bounds.y;
  return bounds.y + (menuBar >= NOTCHED_MENU_BAR ? menuBar + 2 : TOP_GAP);
}

/** Where the assistant opens: where it was dragged to while enough of that is still on a display
 *  (the displays' own bounds), otherwise centred at the top of the main one. */
export function assistantPanelPlace(saved: SavedWindow | null, displays: Rect[], main: DisplayRects): { x: number; y: number } {
  const kept = restoredBounds(saved && { ...saved, ...ASSISTANT_PANEL_SIZE }, displays,
    { ...ASSISTANT_PANEL_SIZE, minWidth: ASSISTANT_PANEL_SIZE.width, minHeight: ASSISTANT_PANEL_SIZE.height });
  if (!kept.center) return { x: kept.x, y: kept.y };
  return { x: Math.round(main.bounds.x + (main.bounds.width - ASSISTANT_PANEL_SIZE.width) / 2), y: assistantPanelTop(main) };
}

/** The assistant's bounds for shapes `height` tall: the pill alone, or the pill with the card under
 *  it. The top edge stays where it is, and the bottom never falls past the display's bottom edge. */
export function assistantPanelFit(bounds: Rect, height: number, area: Rect): Rect {
  const shapes = Math.min(QUICK_CHAT_PANEL_MAX_HEIGHT, Math.max(ASSISTANT_BAR.height, Math.round(height || 0)));
  const tall = Math.max(ASSISTANT_PANEL_SIZE.height, Math.min(shapes + QUICK_CHAT_PANEL_INSET, area.y + area.height - bounds.y));
  return { x: bounds.x, y: bounds.y, width: ASSISTANT_PANEL_SIZE.width, height: tall };
}

/**
 * The window's bounds for shapes `height` tall: the bar alone, or the bar with the conversation above
 * it. The bottom edge stays where it is, so the bar does not move and the card grows up out of it,
 * and the top never rises past the display's work area.
 */
export function quickChatPanelFit(bounds: Rect, height: number, area: Rect): Rect {
  const shapes = Math.min(QUICK_CHAT_PANEL_MAX_HEIGHT, Math.max(QUICK_CHAT_BAR.height, Math.round(height || 0)));
  const bottom = bounds.y + bounds.height;
  const tall = Math.max(QUICK_CHAT_PANEL_SIZE.height, Math.min(shapes + 2 * QUICK_CHAT_PANEL_INSET, bottom - area.y));
  return { x: bounds.x, y: bottom - tall, width: QUICK_CHAT_PANEL_SIZE.width, height: tall };
}

/**
 * Where Fn , and Fn . move the panel: the next of three places along its display, its left edge, the
 * middle and its right edge, at the height it is at. Between two places it goes to the next one in
 * that direction; at an edge it stays.
 */
export function quickChatPanelStep(x: number, area: Rect, direction: -1 | 1, width: number = QUICK_CHAT_PANEL_SIZE.width): number {
  const stops = [area.x, Math.round(area.x + (area.width - width) / 2), area.x + area.width - width];
  if (direction < 0) return [...stops].reverse().find((stop) => stop < x) ?? stops[0]!;
  return stops.find((stop) => stop > x) ?? stops[2]!;
}

/** A window on screen as the window list reports it: the app that owns it and its level. */
export type ListedWindow = { owner: string; layer: number };

/** The apps whose overlay takes the keyboard while a screenshot is framed: macOS's own (⌘⇧3/4/5 and
 *  the Screenshot app) and the common third-party ones. */
const CAPTURE_OWNERS = new Set(["screencapture", "screencaptureui", "Screenshot", "CleanShot X", "Shottr", "Xnapper", "Snagit 2024", "Snagit 2025"]);

/** The level the panel itself floats at (`setAlwaysOnTop(true, "screen-saver")`). */
const PANEL_LAYER = 1000;

/**
 * Whether a screenshot is being framed: a capture app's window is on screen above the ordinary
 * layer, or some other app's window stands above the panel itself, which only a shield does. That
 * overlay takes the keyboard, so the panel is blurred without being dismissed.
 */
export function captureOverlayUp(windows: readonly ListedWindow[], self: string): boolean {
  return windows.some((w) => w.owner !== self && w.layer > 0 && (CAPTURE_OWNERS.has(w.owner) || w.layer > PANEL_LAYER));
}

/**
 * Whether a blur puts the empty bar away. A capture overlay can be ordered in a moment after the
 * keyboard leaves, so the window list is read twice, `settle` ms apart, and only a blur with no
 * overlay either time is a dismissal: Escape, the shortcut, or a click in another app.
 */
export async function blurDismisses(list: () => Promise<readonly ListedWindow[]>, self: string, settle = 150): Promise<boolean> {
  const up = async () => captureOverlayUp(await list().catch(() => []), self);
  if (await up()) return false;
  await new Promise((r) => setTimeout(r, settle));
  return !(await up());
}

export type PanelWindow = {
  isDestroyed(): boolean;
  isVisible(): boolean;
  showInactive(): void;
  focus(): void;
  hide(): void;
  destroy(): void;
  setContentProtection(on: boolean): void;
  webContents: { focus(): void; send(channel: string): void };
};

/**
 * Whether the panel made ahead waits for the first Realm window to draw. Made at launch, its renderer
 * loaded beside the main window's: 104 to 136 MB working set against 77 to 85 MB for a browser pane
 * (the built app, 5 launches, 2026-11-23). `REALM_QUICK_CHAT_PREPARE_AT_LAUNCH=1` makes it at launch
 * again, for the live script that measures the two.
 */
export function quickChatPanelWaitsForDraw(env: Record<string, string | undefined>): boolean {
  return env.REALM_QUICK_CHAT_PREPARE_AT_LAUNCH !== "1";
}

export class QuickChatPanel<W extends PanelWindow> {
  private made: { win: W; ready: Promise<unknown> } | null = null;
  private wanted = false;
  private hiddenFromSharing = false;
  private assistant = false;
  private waiting: boolean;
  private askedAhead = false;

  /** `create` makes the window, hidden, and says when its page has loaded. Null while it cannot be
   *  made (no server to connect its page to). Off macOS (`platformCapabilities().quickChatPanel`)
   *  no window is ever made. With `waitForDraw`, nothing is made ahead until `windowDrawn()`. */
  constructor(private readonly create: () => { win: W; ready: Promise<unknown> } | null, private readonly platform = "darwin", { waitForDraw = false } = {}) {
    this.waiting = waitForDraw;
  }

  /** A Realm window has drawn: a panel asked for ahead of time is made now. */
  windowDrawn(): void {
    if (!this.waiting) return;
    this.waiting = false;
    if (this.askedAhead) this.prepare();
  }

  /** The window, once it has been made and until it is destroyed. */
  window(): W | null {
    return this.made && !this.made.win.isDestroyed() ? this.made.win : null;
  }

  isOpen(): boolean {
    return this.wanted && this.window() !== null;
  }

  /** Open it, or put it away. */
  toggle(): void {
    if (this.isOpen()) this.close();
    else this.open();
  }

  /** Make the window now, hidden, so the first open does not wait on a page load: made on the key
   *  press, the first open measured 151 to 347 ms to the panel on screen against 3 to 11 ms for the
   *  next (the built app, 2026-11-20). Nothing is shown and no chat is started until it opens. */
  prepare(): void {
    if (!platformCapabilities(this.platform).quickChatPanel || this.window()) return;
    if (this.waiting) { this.askedAhead = true; return; }
    const made = this.make();
    if (made) void made.ready.catch(() => this.forget(made));
  }

  /** Made ahead while a key opens it from another app: its chord, a double-tap of Command, the
   *  assistant's chords, or a call starting with "Start the assistant when a call starts" on. With
   *  none, a window made ahead is destroyed rather than kept hidden, so no renderer is held for a
   *  panel nothing can open; one that is open is left to be put away, and so is one whose page is
   *  listening, which would end the run and lose its notes. */
  prepareFor(keys: { chord: boolean; doubleTap: boolean; assistant?: boolean; autoStart?: boolean }, listening = false): void {
    if (keys.chord || keys.doubleTap || keys.assistant || keys.autoStart) {
      this.prepare();
      return;
    }
    this.askedAhead = false;
    if (this.made && !this.isOpen() && !listening) this.forget(this.made);
  }

  /** The window is made on the first open, unless `prepare` made it already, and kept, so the next
   *  one does not wait on a page load. */
  open(): void {
    this.show(true);
  }

  /** Open it and leave the keyboard with the app in front: the assistant's keys but its type key. */
  openInactive(): void {
    this.show(false);
  }

  private show(focus: boolean): void {
    if (!platformCapabilities(this.platform).quickChatPanel) return;
    if (!this.window()) this.make();
    const made = this.made;
    if (!made) return;
    this.wanted = true;
    void made.ready.then(() => {
      const win = this.window();
      if (!this.wanted || win !== made.win) return;
      win.setContentProtection(this.protected());
      win.showInactive();
      if (focus) {
        win.focus();
        win.webContents.focus();
      }
      win.webContents.send("quick-chat-panel:shown");
    }, () => this.forget(made));
  }

  /** A new page starts on the chat. */
  private make(): { win: W; ready: Promise<unknown> } | null {
    this.assistant = false;
    return (this.made = this.create());
  }

  /** A page that failed to load is not kept: the next open makes a new window, and loads again. */
  private forget(made: { win: W; ready: Promise<unknown> }): void {
    if (this.made !== made) return;
    this.wanted = false;
    this.made = null;
    if (!made.win.isDestroyed()) made.win.destroy();
  }

  close(): void {
    this.wanted = false;
    const win = this.window();
    if (!win?.isVisible()) return;
    win.webContents.send("quick-chat-panel:hidden");
    win.hide();
  }

  /** Whether the quick chat is left out of screen shares and recordings. Applied at once to a panel
   *  that exists, and to each one made after. */
  setHiddenFromSharing(on: boolean): void {
    this.hiddenFromSharing = on;
    this.window()?.setContentProtection(this.protected());
  }

  /** Whether the panel shows the meeting assistant, which is always left out of captures: being
   *  unseen is what it is for. Back on the chat, the quick chat's switch decides again. */
  setAssistant(on: boolean): void {
    this.assistant = on;
    this.window()?.setContentProtection(this.protected());
  }

  private protected(): boolean {
    return this.assistant || this.hiddenFromSharing;
  }
}

/**
 * The system-wide chord that toggles the panel, through Electron's `globalShortcut`.
 *
 * `registered: false` is what Settings reports: the system refused the chord. Another app holding the
 * same chord is not that case on macOS: measured on 27.3, a second process registering a chord
 * this one held was told yes as well.
 */
export class QuickChatShortcut {
  private state: QuickChatShortcutState = { chord: null, registered: false };
  private held: string | null = null;

  constructor(private readonly deps: {
    register: (accelerator: string, press: () => void) => boolean;
    unregister: (accelerator: string) => void;
    press: () => void;
    platform?: string;
  }) {}

  current(): QuickChatShortcutState {
    return this.state;
  }

  /** Replace the chord. `null`, or a chord that cannot be a system-wide key, leaves none registered,
   *  and so does any chord off macOS, where there is no panel for it to open. */
  set(chord: string | null): QuickChatShortcutState {
    this.release();
    const offered = platformCapabilities(this.deps.platform ?? "darwin").quickChatPanel;
    const accelerator = chord === null || !offered ? null : acceleratorForChord(chord, this.deps.platform);
    if (accelerator === null) return (this.state = { chord: null, registered: false });
    let registered = false;
    try { registered = this.deps.register(accelerator, this.deps.press); } catch { /* an accelerator Electron cannot parse */ }
    if (registered) this.held = accelerator;
    return (this.state = { chord, registered });
  }

  /** Give the chord back to the system. */
  release(): void {
    if (this.held !== null) this.deps.unregister(this.held);
    this.held = null;
  }
}
