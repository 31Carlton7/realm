import { toViewBounds, type KeyInput, type ViewRect } from "./browser-host";

/** The second view a page's DevTools are drawn in, docked inside its pane. */
export type DevToolsSurface = {
  setBounds(r: ViewRect): void;
  setVisible(visible: boolean): void;
  focus(): void;
  /** Closes the page's DevTools (when the page is still there) and takes the view down. */
  destroy(): void;
};

/**
 * Each browser's docked DevTools: open or not, and where its view stands.
 *
 * Chromium's own DevTools, not a window of their own: the page's webContents draws its front end into
 * a `WebContentsView` main lays beside the page (`setDevToolsWebContents`), so DevTools sit in the
 * pane as a page does and go where the pane goes. The renderer lays out the split — it owns the pane —
 * and sends this view's rect as it sends the page's. Open state lives here, per browser, so a pane that
 * unmounts and comes back (a tab switch, a space switch) finds its DevTools as it left them.
 *
 * The page's debugger is not taken: Chromium serves the DevTools front end and the agent's CDP client
 * side by side (measured on Electron 37 and 45: `Runtime.evaluate` and `Input.dispatchMouseEvent`
 * answer with DevTools open, and an attach while they are open succeeds).
 */
export class DevToolsDock {
  private docks = new Map<string, { surface: DevToolsSurface; host: ViewRect | null; visible: boolean }>();

  constructor(private o: {
    /** DevTools for this browser's page, drawn into a new surface — null when there is no page. */
    open(id: string): DevToolsSurface | null;
    /** Select the element at page CSS px (x, y) in the open DevTools. */
    inspect(id: string, x: number, y: number): void;
    /** Tell the renderer whether this browser's DevTools are open. */
    send(id: string, open: boolean): void;
    scaleFactor(): number;
  }) {}

  isOpen(id: string): boolean { return this.docks.has(id); }

  open(id: string, at?: { x: number; y: number }): void {
    let dock = this.docks.get(id);
    if (!dock) {
      const surface = this.o.open(id);
      if (!surface) return;
      dock = { surface, host: null, visible: false };
      this.docks.set(id, dock);
      this.o.send(id, true);
    } else {
      dock.surface.focus();
    }
    if (at) this.o.inspect(id, at.x, at.y);
  }

  close(id: string): void {
    const dock = this.docks.get(id);
    if (!dock) return;
    this.docks.delete(id);
    dock.surface.destroy();
    this.o.send(id, false);
  }

  toggle(id: string): void {
    if (this.docks.has(id)) this.close(id);
    else this.open(id);
  }

  /** The rect the pane gives DevTools (renderer CSS px), and whether they are on screen. Hidden until
   *  the first rect lands, so a view never flashes at the window's corner. */
  setBounds(id: string, rect: ViewRect, dpr: number, visible: boolean): void {
    const dock = this.docks.get(id);
    if (!dock) return;
    dock.host = toViewBounds(rect, dpr, this.o.scaleFactor());
    dock.surface.setBounds(dock.host);
    dock.visible = visible && dock.host.width > 0 && dock.host.height > 0;
    dock.surface.setVisible(dock.visible);
  }

  /** The pane went away with its browser still open (`retain`): DevTools stay open, out of sight. */
  hide(id: string): void {
    const dock = this.docks.get(id);
    if (!dock) return;
    dock.visible = false;
    dock.surface.setVisible(false);
  }

  closeAll(): void {
    for (const id of [...this.docks.keys()]) this.close(id);
  }
}

/**
 * DevTools' own chord, read off a page's (or DevTools') `before-input-event`: ⌥⌘I on a Mac, ⌃⇧I
 * elsewhere, as Chrome has it. Read by the physical key, because Option turns the I into "ˆ".
 */
export function isDevToolsShortcut(input: KeyInput & { code?: string }, platform: string): boolean {
  if (input.type !== "keyDown" || (input.code !== "KeyI" && input.key.toLowerCase() !== "i")) return false;
  return platform === "darwin"
    ? input.meta && input.alt && !input.control && !input.shift
    : input.control && input.shift && !input.meta && !input.alt;
}
