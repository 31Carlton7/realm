import { APP_DRIVE_ACT_MAX_MS, APP_DRIVE_GLOBAL } from "@realm/contracts";

/**
 * Which agent, if any, is driving this window — the renderer's half of `APP_DRIVE_GLOBAL` (read its
 * comment for the invariant).
 *
 * Main calls `begin(sessionId)` over CDP before each act and `end()` after it. Between those, input
 * is the agent's. The lease `begin` takes outlives the act on purpose: an Enter the agent pressed may
 * reach the server only after an `await` (⌘⇧↩ creates the session first), and by then the act is
 * over. The lease ends only when the person presses a key or the pointer while no act is running —
 * that is input only the person can have made. So:
 *
 *   - an agent's send, however late it leaves, carries `drivenBy`;
 *   - the person's send after their own keypress, or with no agent ever having acted, does not.
 *
 * A known edge, on the safe side: a send the person starts without first pressing a key or the pointer
 * in this window (a flow begun from a global hotkey while another app had focus, say) is still credited
 * to the last driving agent, however long ago it acted. That only takes a message away from the person,
 * never gives one to them; `app-drive-lease.test.ts` pins it.
 *
 * Only real input ends it: `isTrusted` is false for events a script makes, and Realm's own code is
 * the only script here, but a synthetic event is no evidence of a person either way.
 */
type Lease = { sessionId: string };

let acting: { sessionId: string; until: number; token: string } | null = null;
let lease: Lease | null = null;

const now = () => Date.now();

const actingNow = (): boolean => acting !== null && now() <= acting.until;

/** The session driving this window, for a message about to be sent; undefined when it is the person's. */
export function appDriver(): string | undefined {
  if (actingNow()) return acting!.sessionId;
  return lease?.sessionId;
}

function onInput(e: Event): void {
  if (!e.isTrusted || actingNow()) return;
  lease = null;
}

/** Install once, before anything can be sent. Idempotent per window. */
export function installAppDriveLease(win: Window = window): void {
  if (Object.prototype.hasOwnProperty.call(win, APP_DRIVE_GLOBAL)) return;
  // Frozen and non-writable: nothing in the page can swap the object main talks to.
  Object.defineProperty(win, APP_DRIVE_GLOBAL, {
    value: Object.freeze({
      begin(sessionId: unknown, token: unknown): boolean {
        if (typeof sessionId !== "string" || typeof token !== "string") return false;
        acting = { sessionId, until: now() + APP_DRIVE_ACT_MAX_MS, token };
        lease = { sessionId };
        return true;
      },
      // Only the act that began it ends it: a late `end` from an act whose deadline handed the window
      // on must not unmark the act after it.
      end(token: unknown): void { if (acting?.token === token) acting = null; },
    }),
    writable: false, configurable: false, enumerable: false,
  });
  // Capture on the window runs before any handler in the page, so the person's own key clears the
  // lease before the prompter that key reaches can send.
  for (const type of ["keydown", "pointerdown", "mousedown", "touchstart"]) win.addEventListener(type, onInput, { capture: true });
}
