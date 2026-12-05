import { ASSISTANT_CHORDS, KEYS_ASSISTANT_TAKES_TYPING_DEFAULT, type AssistantAction, type AssistantPageAction } from "@realm/contracts";
import type { ListeningPage } from "./listening-mark";
import type { ChordKey } from "./realm-keys";

export type AssistantKeysDeps = {
  /** RealmKeys' `registerChord`: takes the key from the app in front, and gives back the way to return it. */
  register: (key: ChordKey, run: () => void) => () => void;
  /** `open` gives the panel the keyboard; `openInactive` leaves it with the app in front. */
  panel: { isOpen(): boolean; open(): void; openInactive(): void; close(): void; move(direction: -1 | 1): void };
  /** Tells the panel's page, once it can hear it (see `pageReady`). */
  send: (action: AssistantPageAction) => void;
  /** The panel's assistant is listening (listening-mark.ts's MeetingListening). */
  listening: () => boolean;
  /** The panel's page shows the assistant rather than the chat, as the page last said. */
  shown: () => boolean;
};

/**
 * The assistant's chords (Settings ▸ Keys ▸ From anywhere), from the key to what it does.
 *
 * A key that puts something in the panel opens it first: show, listen, answer and type. Each gives
 * it the keyboard, so nothing typed while it is open reaches the app in front; with "takes typing"
 * off (`KEYS_ASSISTANT_TAKES_TYPING_KEY`) only type does, and the rest leave typing with that app.
 * One that works on what the panel shows (scrolling, moving) does nothing while it is put away, and
 * so does a Listen that would stop a run, which needs nothing on screen.
 *
 * The chords are registered while the setting is on. Listen goes through the page's Start, which puts
 * up the first-run sheet until it has been accepted, so a key never starts a run before that.
 */
export class AssistantKeys {
  private returns: (() => void)[] = [];
  private on = false;
  private takesTyping = KEYS_ASSISTANT_TAKES_TYPING_DEFAULT;

  constructor(private readonly deps: AssistantKeysDeps) {}

  /** The chords are registered now. */
  get live(): boolean { return this.returns.length > 0; }

  /** Read from the setting at each connect, and from Settings' switch. */
  set(on: boolean): void {
    this.on = on;
    this.sync();
  }

  /** Read from the setting at each connect, and from Settings' switch. */
  setTakesTyping(on: boolean): void {
    this.takesTyping = on;
  }

  private sync(): void {
    if (this.on === this.live) return;
    if (this.on) this.returns = ASSISTANT_CHORDS.map(({ key, action }) => this.deps.register(key, () => this.press(action)));
    else for (const give of this.returns.splice(0)) give();
  }

  press(action: AssistantAction): void {
    const { panel } = this.deps;
    switch (action) {
      case "toggle":
        if (panel.isOpen() && this.deps.shown()) { panel.close(); return; }
        this.openPanel();
        this.deps.send(action);
        return;
      case "listen":
        if (!this.deps.listening()) this.openPanel();
        this.deps.send(action);
        return;
      case "answer":
        this.openPanel();
        this.deps.send(action);
        return;
      case "type":
        panel.open();
        this.deps.send(action);
        return;
      case "scrollDown":
      case "scrollUp":
        if (panel.isOpen()) this.deps.send(action);
        return;
      case "moveLeft":
      case "moveRight":
        if (panel.isOpen()) panel.move(action === "moveLeft" ? -1 : 1);
        return;
    }
  }

  private openPanel(): void {
    if (this.takesTyping) this.deps.panel.open();
    else this.deps.panel.openInactive();
  }

  /** The quick chat keys (its chord, a double-tap of Command): the panel on the chat, with the
   *  keyboard, or put away when the chat is what it shows. */
  openChat(): void {
    const { panel } = this.deps;
    if (panel.isOpen() && !this.deps.shown()) { panel.close(); return; }
    panel.open();
    this.deps.send("chat");
  }
}

/** Whether the page turns to the assistant on this action: all but the chat and scrolling
 *  (renderer/meeting/assistant.ts's `key`). Main protects the panel from captures before the page
 *  has drawn the assistant, rather than on its word afterwards. */
export function pageShowsAssistant(action: AssistantPageAction): boolean {
  return action !== "chat" && action !== "scrollDown" && action !== "scrollUp";
}

/**
 * The keys for a page that has not said it listens yet: one made on the key press is still loading.
 * Only the last is kept, as the page would have ended up on it anyway.
 */
export class PageInbox<P> {
  private ready: P | null = null;
  private waiting: { page: P; action: AssistantPageAction } | null = null;
  /** The page that last said it shows the assistant. A new page starts on the chat and says nothing. */
  private showing: P | null = null;

  constructor(private readonly deliver: (page: P, action: AssistantPageAction) => void) {}

  send(page: P | null, action: AssistantPageAction): void {
    if (!page) return;
    if (page === this.ready) this.deliver(page, action);
    else this.waiting = { page, action };
  }

  /** The page's key listener is on. */
  pageReady(page: P): void {
    this.ready = page;
    const waiting = this.waiting;
    this.waiting = null;
    if (waiting?.page === page) this.deliver(page, waiting.action);
  }

  /** What the page says it shows: the assistant (true) or the chat. */
  setShown(page: P, on: boolean): void {
    if (on) this.showing = page;
    else if (this.showing === page) this.showing = null;
  }

  /** Whether this page shows the assistant, as it last said. Any other page is on the chat. */
  shown(page: P | null): boolean {
    return page !== null && page === this.showing;
  }

  /** The page is reloading or has crashed: keys wait again until it says it listens. */
  forget(page: P): void {
    if (this.ready === page) this.ready = null;
    if (this.showing === page) this.showing = null;
  }
}

/** Runs `gone` each time the page starts loading a new document in its main frame, or crashes. */
export function onPageGone(page: Pick<ListeningPage, "on">, gone: () => void): void {
  page.on("render-process-gone", gone);
  page.on("did-start-navigation", (details) => { if (details.isMainFrame && !details.isSameDocument) gone(); });
}
