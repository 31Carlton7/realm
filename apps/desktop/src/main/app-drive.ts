import { randomUUID } from "node:crypto";
import { ActTurns, APP_DRIVE_GLOBAL, BrowserActorSchema, NO_AGENT_ATTR, untilDeadline, type BrowserAction, type BrowserActor, type BrowserActResult, type BrowserSnapshotResult, type BrowserSnapshotScope } from "@realm/contracts";
import { CursorSlots, cursorIdentity } from "./agent-cursor";
import { DEFAULT_AGENT_ACCENT, buildSnapshot, markAct, performAct, type CdpSend, type SnapshotIndex } from "./browser-agent";

/**
 * Realm driving its OWN interface: a snapshot of this window's DOM, and acts dispatched into it.
 *
 * ## Why this reuses the browser agent wholesale
 *
 * A browser pane is a `WebContentsView` driven over `webContents.debugger`; Realm's window is a
 * `BrowserWindow` with a `webContents` and the same debugger on it. `buildSnapshot`, `performAct`
 * and `markAct` never knew which of those they were pointed at — they take a `CdpSend` — so pointing
 * them here is a binding, not a port. Everything that path has learned stays true: refs resolved
 * against live geometry, the occlusion check, the agent cursor drawn at the point the input went to,
 * and the controlled-screen frame around the thing being driven.
 *
 * That last one is why no separate overlay is drawn for this. The frame `markAct` injects is
 * `position: fixed; inset: 0` in the document it is injected into, and the document here IS Realm's
 * window — so the mark that says "an agent is controlling this" lands around the whole app, drawn by
 * exactly the code that draws it around a page. `DriveFrame`'s pane scope stays what it is for: a
 * single pty inside a window nobody is otherwise driving.
 *
 * ## The one thing that must never be clickable
 *
 * An agent that can click Realm's buttons can click Realm's OWN permission dialog — approving, on
 * the user's behalf, the very request it is blocked on. There is no permission model that survives
 * that, because every approval in Realm ultimately renders as a button in this window.
 *
 * So the renderer declares what is off limits, with `data-no-agent` on the surfaces that grant
 * things, and `forbiddenAncestor` refuses any ref inside one. The check runs HERE, against the live
 * DOM at act time, for the reason the browser's password refusal runs in the executor: a snapshot
 * taken before a permission card appeared is a fact about a different screen.
 *
 * Marking it in the DOM rather than matching on labels is deliberate. A label is text — it gets
 * reworded, translated, and shared with buttons that grant nothing — while the attribute is a claim
 * the component makes about itself, in the file where someone changing that component will see it.
 *
 * `computer-use` refuses to drive Realm at all (`COMPUTER_FORBIDDEN_BUNDLE_IDS`), and that refusal
 * is what this file is the sanctioned door through. Opening one means inheriting its reason.
 */

/** What a refusal calls a region that carries the attribute with no value, and what it calls one it
 *  could not read at all — the two cases where Realm knows to refuse but not what to name. */
const UNNAMED_REGION = "protected surface";

export type AppDriveDeps = {
  /** CDP into the app window, or null when there is no window (the daemon runs headless). */
  attach(): { send: CdpSend } | null;
  /** Whether the person is pointing at a part of the window for their prompter (app-pick.ts). Every
   *  act waits that out: a click landing while they aim would be taken as THEIR pick. */
  picking?(): boolean;
};

/** What an act is told while the person is picking. A plain failure rather than `realm_protected`:
 *  it is over in a moment, and trying again afterwards is exactly right. */
export const PICKING_REFUSAL = "the user is pointing at a part of Realm's window for their prompt, and nothing in it can be pressed until they have — try again in a moment.";

/** What an act is told when the window could not be marked as driven by it — a window still loading,
 *  most likely. Nothing was pressed, and trying again in a moment is right. */
export const UNMARKED_REFUSAL = "Realm's window could not be marked as driven by this session (it may still be loading), so nothing was pressed — try again in a moment.";

/** Mark the window as driven by `sessionId` for one act. True only when the renderer says it took it. */
async function beginDrive(send: CdpSend, sessionId: string, token: string): Promise<boolean> {
  const expression = `(function () { var d = window[${JSON.stringify(APP_DRIVE_GLOBAL)}]; return !!(d && d.begin(${JSON.stringify(sessionId)}, ${JSON.stringify(token)})); })()`;
  try {
    const res = (await send("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: unknown } };
    return res.result?.value === true;
  } catch {
    return false;
  }
}

/** The act is over: the window's next real input is the person's again. */
async function endDrive(send: CdpSend, token: string): Promise<void> {
  const expression = `(function () { var d = window[${JSON.stringify(APP_DRIVE_GLOBAL)}]; if (d) d.end(${JSON.stringify(token)}); })()`;
  await send("Runtime.evaluate", { expression }).catch(() => {});
}

/** One window, so one queue of turns. */
const WINDOW = "window";
const TURN_EXPIRED = "another act on Realm's window has not finished, and this act's time ran out while it waited its turn, so nothing was done";

export class AppDriveHost {
  /** The previous snapshot's fingerprints, so `*[new]` markers mean the same thing here as in a
   *  page. One window, so one index — unlike the browser host, which keys them per view. */
  private index: SnapshotIndex | null = null;
  private accent = DEFAULT_AGENT_ACCENT;
  /** Which colour each session's cursor holds in this window, as the browser host keeps per page. */
  private readonly cursorSlots = new CursorSlots();
  /** Acts on the window take turns, as acts on a page do: a second session's scroll landing between
   *  another's geometry read and its click would send that click somewhere else. */
  private readonly turns = new ActTurns(TURN_EXPIRED);

  /** Acts under way. While one is, a click or key in an agent view is the agent's, not the person's. */
  private running = 0;
  get acting(): boolean { return this.running > 0; }

  constructor(private readonly d: AppDriveDeps) {}

  async snapshot(scope: BrowserSnapshotScope = {}): Promise<BrowserSnapshotResult> {
    const cdp = this.require();
    const { index, ...snapshot } = await buildSnapshot(cdp.send, this.index, scope);
    this.index = index;
    return snapshot;
  }

  /** The live theme's accent, from the renderer — so Realm's own marks are the colour the user
   *  chose, exactly as the browser executor's are. Until one arrives the marks take Realm's default
   *  blue, which is what `DEFAULT_AGENT_ACCENT` is for. */
  setAccent(accent: string): void { if (accent) this.accent = accent; }

  /** `actor` is the session acting, as the server sent it; one it could not name is drawn unnamed.
   *  `driver` is the session the window's sends are attributed to while this act runs (see
   *  `APP_DRIVE_GLOBAL`). `deadline` is when the server stops waiting, which bounds this act's turn
   *  and every send in it. */
  async act(action: BrowserAction, actor?: unknown, deadline?: number, driver?: unknown): Promise<BrowserActResult> {
    const parsed = BrowserActorSchema.safeParse(actor);
    const who = parsed.success ? parsed.data : null;
    return this.turns.take(WINDOW, deadline, async () => {
      if (this.d.picking?.()) return { ok: false, error: PICKING_REFUSAL };
      const raw = this.require().send;
      const send = untilDeadline(raw, deadline);
      /* The window is told who is driving BEFORE any input goes in, over the same CDP session the input
         takes, so the renderer has it by the time a dispatched Enter reaches a prompter. An act the
         renderer did not acknowledge does not happen: unmarked, the Enter would be the person's. */
      const sessionId = typeof driver === "string" && driver ? driver : who?.sessionId ?? "";
      const token = randomUUID();
      this.running++;
      try {
        if (!(await beginDrive(send, sessionId, token))) return { ok: false, error: UNMARKED_REFUSAL };
        return await this.drive(send, action, who);
      } finally {
        // Ended even when `begin` failed (it may have run and only its answer been lost), and not bound
        // by the deadline: a window left marked as mid-act would take the person's own keys for the
        // agent's until the renderer's own limit ran out.
        await endDrive(raw, token);
        this.running--;
      }
    });
  }

  private async drive(send: CdpSend, action: BrowserAction, who: BrowserActor | null): Promise<BrowserActResult> {
    const ref = refOf(action);
    // A key with no ref lands on whatever has focus — so Tab, Tab, Return would press a protected
    // button without ever naming it. Asked of the focused element instead.
    const forbidden = (ref !== null ? await forbiddenAncestor(send, ref) : action.kind === "key" ? await forbiddenFocus(send) : null)
      ?? (action.kind === "key" && picksLitRow(action.key) ? await forbiddenLitRow(send, ref) : null);
    if (forbidden) return protectedRefusal(forbidden);
    // The mark first, then the act, exactly as the browser path orders them: the press flash is what
    // marks the moment, so drawing after would depict the act late.
    await markAct(send, action, this.accent, cursorIdentity(who, this.cursorSlots.take(who?.sessionId ?? "", who?.agentKind), this.accent));
    // The check above is of where the act starts. A key can move the focus on its own (a letter in an
    // open menu goes to the row it starts), so the next key may land somewhere the first could not:
    // "del" typed into a menu's Rename row, then Return, presses Delete. Each key asks again, and a
    // key that picks a lit row asks of the row too: "/share" typed with submit, or ending in "\n",
    // lights the row and then presses Return on it.
    let refusedIn: string | null = null;
    const keys: CdpSend = async (method, params) => {
      if (method === "Input.insertText" || (method === "Input.dispatchKeyEvent" && params?.type !== "keyUp")) {
        refusedIn = await forbiddenFocus(send)
          ?? (method === "Input.dispatchKeyEvent" && picksLitRow(String(params?.key ?? "")) ? await forbiddenLitRow(send, null) : null);
        if (refusedIn) throw new Error(refusedIn);
      }
      return send(method, params);
    };
    const result = await performAct(keys, action);
    return refusedIn ? protectedRefusal(refusedIn) : result;
  }

  /** The window went away (closed, or never opened). The next snapshot starts fresh. */
  forget(): void { this.index = null; }

  private require(): { send: CdpSend } {
    const cdp = this.d.attach();
    if (!cdp) throw new Error("Realm's window is not open, so there is nothing to drive.");
    return cdp;
  }
}

function protectedRefusal(region: string): BrowserActResult {
  return {
    ok: false,
    refused: "realm_protected",
    error:
      `that element is inside Realm's ${region}, which no agent may act in. `
      + "Realm never lets an agent answer its own permission request. Say what you need in your reply and let the user click it.",
  };
}

/** The ref an action addresses, or null for one that addresses a point rather than an element. */
function refOf(action: BrowserAction): number | null {
  switch (action.kind) {
    case "click": case "type": return action.ref;
    case "key": case "scroll": return action.ref ?? null;
  }
}

/** Keys a list picks its lit row with while focus stays in the field (the prompter's slash list). */
const PICKING_KEYS = new Set(["Enter", "NumpadEnter", "Return", "Tab", "ArrowRight"]);

export function picksLitRow(key: string): boolean {
  return PICKING_KEYS.has(key.length > 1 ? key.slice(key.lastIndexOf("+") + 1) : key);
}

/**
 * The forbidden region of the row a field has lit, or null. A list that keeps focus in its field (the
 * prompter's slash list) names its lit row with `aria-activedescendant`, and Return picks that row
 * without focus ever reaching it, so neither the field nor the focused element says what is pressed.
 * The field is the ref when the key names one, else the focused element. A failure refuses.
 */
async function forbiddenLitRow(send: CdpSend, ref: number | null): Promise<string | null> {
  const fn = `function () {
    try {
      var id = this && this.getAttribute && this.getAttribute("aria-activedescendant");
      var row = id ? document.getElementById(id) : null;
      var hit = row && row.closest("[${NO_AGENT_ATTR}]");
      return hit ? (hit.getAttribute("${NO_AGENT_ATTR}") || UNNAMED) : null;
    } catch (e) { return UNNAMED; }
  }`.replace(/UNNAMED/g, JSON.stringify(UNNAMED_REGION));
  try {
    if (ref === null) {
      const res = (await send("Runtime.evaluate", { expression: `(${fn}).call(document.activeElement)`, returnByValue: true })) as { result?: { value?: string | null } };
      return res.result?.value ?? null;
    }
    const { object } = (await send("DOM.resolveNode", { backendNodeId: ref })) as { object?: { objectId?: string } };
    if (!object?.objectId) return UNNAMED_REGION;
    const res = (await send("Runtime.callFunctionOn", { objectId: object.objectId, functionDeclaration: fn, returnByValue: true })) as { result?: { value?: string | null } };
    return res.result?.value ?? null;
  } catch {
    return UNNAMED_REGION;
  }
}

/**
 * The name of the forbidden region this ref sits in, or null.
 *
 * Asked of the DOM rather than of the snapshot, because `closest()` walks ancestors and a snapshot
 * line carries no ancestry at all — a button inside a permission card and a button beside one are
 * the same line. The attribute's VALUE is the region's name, so the refusal can say which surface it
 * was, rather than "a forbidden one".
 *
 * A failure here is a refusal, not a pass: this runs on the path that decides whether an agent may
 * press Realm's own Approve button, and "the check errored" is not a reason to let it through.
 */
async function forbiddenFocus(send: CdpSend): Promise<string | null> {
  const expression = `(function () {
    try {
      var a = document.activeElement;
      var hit = a && a.closest && a.closest("[${NO_AGENT_ATTR}]");
      return hit ? (hit.getAttribute("${NO_AGENT_ATTR}") || UNNAMED) : null;
    } catch (e) { return UNNAMED; }
  })()`.replace(/UNNAMED/g, JSON.stringify(UNNAMED_REGION));
  try {
    const res = (await send("Runtime.evaluate", { expression, returnByValue: true })) as { result?: { value?: string | null } };
    return res.result?.value ?? null;
  } catch {
    return UNNAMED_REGION;
  }
}

async function forbiddenAncestor(send: CdpSend, ref: number): Promise<string | null> {
  const fn = `function () {
    try {
      var hit = this.closest && this.closest("[${NO_AGENT_ATTR}]");
      return hit ? (hit.getAttribute("${NO_AGENT_ATTR}") || UNNAMED) : null;
    } catch (e) { return UNNAMED; }
  }`.replace(/UNNAMED/g, JSON.stringify(UNNAMED_REGION));
  try {
    const { object } = (await send("DOM.resolveNode", { backendNodeId: ref })) as { object?: { objectId?: string } };
    // A ref that does not resolve is a ref this code cannot vouch for, on the path that decides
    // whether an agent may press Realm's own Approve button. Refuse.
    if (!object?.objectId) return UNNAMED_REGION;
    const res = (await send("Runtime.callFunctionOn", {
      objectId: object.objectId, functionDeclaration: fn, returnByValue: true,
    })) as { result?: { value?: string | null } };
    return res.result?.value ?? null;
  } catch {
    return UNNAMED_REGION;
  }
}
