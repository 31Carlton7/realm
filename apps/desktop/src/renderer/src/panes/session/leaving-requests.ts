import { useEffect, useMemo, useState } from "react";
import { prefersReducedMotion } from "../../reduced-motion";
import type { PendingPermission } from "./transcript-model";

/** A card's fade: `--dur-exit`, as the approval stack's (`ApprovalStack.tsx`). Under Reduce motion
 *  that is all there is, and it goes when the fade ends. */
export const EXIT_MS = 140;
/** How long the room a leaving card leaves takes to close: `--dur-move`, the rung the approval
 *  stack's cards move on, outlasting its fade. The card goes when its fold ends (`left`). */
export const FOLD_MS = 320;
/** How long past its fold's own clock a card waits for the fold to end before it goes anyway. The
 *  fold starts on the first frame after the press renders, so it ends a frame or more after the
 *  clock; a card that ended on the clock went with the last few px of its room still open, and the
 *  column jumped them. With no fold to end (a hidden window), it goes this late. */
export const LATE_MS = 200;
/** How long the pressed option holds before its card leaves: `--dur-press`. */
export const HOLD_MS = 120;

/** A request as it was last shown: live, or on its way out until `until`. */
type Row = { permission: PendingPermission; leaving: boolean; chosen: boolean; until: number };
export type ShownRequest = { permission: PendingPermission; leaving: boolean; chosen: boolean };

const NO_IDS: ReadonlySet<string> = new Set();
const idOf = (p: PendingPermission) => p.requestId;
const sameIds = (a: readonly PendingPermission[], b: readonly PendingPermission[]) => a.length === b.length && a.every((p, i) => idOf(p) === idOf(b[i]!));

/**
 * The transcript's requests, with the ones on their way out kept mounted until their exit ends.
 *
 * A request answered here (`choose`) leaves on the press, after its pressed option has held for a
 * beat; the answer itself is already on its way. One answered anywhere else (the corner stack,
 * another window, the CLI) drops out of `requests` and leaves the same way without the hold. Only
 * the requests `leaves` accepts get an exit; the rest are cut as before. A card goes when its fold
 * ends (`left`), or on a timer when no fold runs: under Reduce motion that is the fade's end. A send
 * that fails (`unchoose`) brings its card back, as the request is still waiting.
 */
export function useLeavingRequests(requests: readonly PendingPermission[], leaves: (p: PendingPermission) => boolean) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NO_IDS);
  const live = useMemo(() => (chosen.size === 0 ? requests : requests.filter((p) => !chosen.has(idOf(p)))), [requests, chosen]);

  // Worked out while rendering, so the card that leaves is the element that was there, in the state
  // it was pressed in. Each card keeps its place in the list as last shown, leaving ones included, so
  // two answered in quick succession leave where they stood rather than trading places.
  const [rows, setRows] = useState<readonly Row[]>(() => live.map((permission) => ({ permission, leaving: false, chosen: false, until: 0 })));
  const liveRows = rows.filter((r) => !r.leaving).map((r) => r.permission);
  if (!sameIds(liveRows, live)) {
    const ids = new Set(live.map(idOf));
    const now = Date.now(), stays = prefersReducedMotion() ? EXIT_MS : FOLD_MS + LATE_MS;
    const next: Row[] = [];
    for (const r of rows) {
      // A card whose send failed is still waiting, and comes back where it stood.
      if (ids.has(idOf(r.permission))) next.push({ ...r, leaving: false });
      else if (r.leaving) next.push(r);
      else if (leaves(r.permission)) {
        const pressed = chosen.has(idOf(r.permission));
        next.push({ permission: r.permission, leaving: true, chosen: pressed, until: now + stays + (pressed ? HOLD_MS : 0) });
      }
    }
    // A new request goes in after the live one before it, or ahead of the first live one.
    live.forEach((p, i) => {
      if (next.some((r) => idOf(r.permission) === idOf(p))) return;
      const at = i > 0 ? next.findIndex((r) => idOf(r.permission) === idOf(live[i - 1]!)) + 1 : next.findIndex((r) => !r.leaving);
      next.splice(at < 0 ? next.length : at, 0, { permission: p, leaving: false, chosen: false, until: 0 });
    });
    // The live slots take the requests in their own order, so this list and `live` always agree.
    let k = 0;
    setRows(next.map((r) => (r.leaving ? r : { permission: live[k++]!, leaving: false, chosen: false, until: 0 })));
  }
  const leaving = useMemo(() => rows.filter((r) => r.leaving), [rows]);
  useEffect(() => {
    if (leaving.length === 0) return;
    const next = Math.min(...leaving.map((l) => l.until));
    const t = setTimeout(() => { const now = Date.now(); setRows((cur) => cur.filter((r) => !r.leaving || r.until > now)); }, Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => {
    // A pressed request is forgotten once it has left the transcript and the session.
    if (chosen.size === 0) return;
    const keep = new Set([...requests, ...leaving.map((l) => l.permission)].map(idOf));
    if ([...chosen].some((id) => !keep.has(id))) setChosen((cur) => new Set([...cur].filter((id) => keep.has(id))));
  }, [requests, leaving, chosen]);

  // A live card is drawn from this render's request, which may be a newer object with the same id.
  const byId = new Map(live.map((p) => [idOf(p), p]));
  const shown: ShownRequest[] = rows.map((r) => ({ permission: r.leaving ? r.permission : byId.get(idOf(r.permission)) ?? r.permission, leaving: r.leaving, chosen: r.chosen }));

  const choose = (requestId: string) => setChosen((cur) => new Set(cur).add(requestId));
  const unchoose = (requestId: string) => setChosen((cur) => { const next = new Set(cur); next.delete(requestId); return next; });
  /** A leaving card's fold has ended, so its room is closed and it goes now. */
  const left = (requestId: string) => setRows((cur) => cur.filter((r) => !r.leaving || idOf(r.permission) !== requestId));
  return { shown, choose, unchoose, left };
}
