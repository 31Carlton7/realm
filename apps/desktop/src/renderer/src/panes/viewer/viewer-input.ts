import type { ViewerInput } from "@realm/contracts";

/** CDP's modifier bits, as `ViewerInput` carries them: Alt 1, Ctrl 2, Meta 4, Shift 8. */
export function modifiersOf(e: { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): number {
  return (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
}

const BUTTONS = ["left", "middle", "right"] as const;
export const buttonOf = (button: number): "left" | "middle" | "right" | "none" => BUTTONS[button] ?? "none";

/** What a key press types into the app, if anything: a printable character with no command key
 *  held, or Return's carriage return. Chromium needs it on the down press to insert the text. */
function textOf(e: { key: string; ctrlKey: boolean; metaKey: boolean }): string | undefined {
  if (e.ctrlKey || e.metaKey) return undefined;
  if (e.key === "Enter") return "\r";
  return [...e.key].length === 1 ? e.key : undefined;
}

export function keyFrame(action: "down" | "up", e: { key: string; code: string; keyCode: number; altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }): ViewerInput {
  const text = action === "down" ? textOf(e) : undefined;
  return { type: "key", action, key: e.key, code: e.code, keyCode: e.keyCode, modifiers: modifiersOf(e), ...(text === undefined ? {} : { text }) };
}

/**
 * A viewer's input socket (`Viewer.inputUrl`, dialled exactly as the server gave it). Frames sent
 * before it opens wait for it, so the first press after a pane appears is not lost; a socket that
 * closes says so once, which is how the pane learns the app may have gone.
 */
export class ViewerInputSocket {
  private ws: WebSocket;
  private queue: string[] = [];

  constructor(url: string, private readonly onClose: () => void) {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("open", () => {
      for (const m of this.queue) this.ws.send(m);
      this.queue = [];
    });
    this.ws.addEventListener("close", this.onClose, { once: true });
  }

  send(frame: ViewerInput): void {
    const text = JSON.stringify(frame);
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(text);
    else if (this.ws.readyState === WebSocket.CONNECTING) this.queue.push(text);
  }

  /** Closed by the pane, which is not news to the pane. */
  close(): void {
    this.queue = [];
    this.ws.removeEventListener("close", this.onClose);
    this.ws.close();
  }
}
