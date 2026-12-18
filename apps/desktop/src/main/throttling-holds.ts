/**
 * Background throttling for hidden browser panes, held off by name.
 *
 * A pane's view is made with `backgroundThrottling: false` (browser-pane.ts says why: a throttled
 * hidden page ticks at about 1 Hz and reads as hidden, and an agent's page stalls). That was every
 * pane, for its whole life, so eleven pages nobody had looked at in hours ran at full rate. Chromium
 * has one switch per page, so each reason a page must keep running holds it by name, and the page is
 * throttled only once the last hold is released (as t3code's `holdBackgroundThrottlingOff` does).
 *
 * - `shown`: the pane is on screen.
 * - `recent`: hidden less than `THROTTLE_AFTER_MS`; the person who just left it is the likeliest to
 *   come back, and an agent's flow that hid it is likely mid-step.
 * - `agent`: an agent's op reached it within `AGENT_GRACE_MS`, the same grace that spares it from a
 *   discard. Set the moment the op arrives, before the op runs.
 * - `media`: it is playing sound.
 * - `devtools`, `popup`, `session`, `loading`: its guard keeps it from a discard for these, and each
 *   needs the page running (an inspector, an opener waiting on its popup, a live sign-in, a load a
 *   throttled page would stall).
 * - `user`: Settings ▸ RAM says hidden panes are never discarded; that choice keeps them running too.
 *
 * Electron-free: the host passes in what flips the switch.
 */
export type ThrottleHold = "shown" | "recent" | "agent" | "media" | "devtools" | "popup" | "session" | "loading" | "user";

/** How long a hidden pane runs at full rate before it may be throttled, with nothing else holding it. */
export const THROTTLE_AFTER_MS = 5 * 60_000;

export class ThrottlingHolds {
  private holds = new Set<ThrottleHold>();
  private throttled = false;

  /** `set(true)` throttles the page, `set(false)` lets it run. Starts unthrottled with `initial` held. */
  constructor(private readonly set: (throttled: boolean) => void, initial: ThrottleHold[] = []) {
    for (const h of initial) this.holds.add(h);
  }

  hold(reason: ThrottleHold, held: boolean): void {
    if (held) this.holds.add(reason);
    else this.holds.delete(reason);
    const throttled = this.holds.size === 0;
    if (throttled === this.throttled) return;
    this.throttled = throttled;
    this.set(throttled);
  }

  isThrottled(): boolean { return this.throttled; }
  reasons(): ThrottleHold[] { return [...this.holds]; }
}
