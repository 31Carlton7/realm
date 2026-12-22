import { useEffect, useMemo, useState } from "react";
import { prefersReducedMotion } from "../../reduced-motion";
import type { PendingPermission } from "./transcript-model";

/** A card's fade: `--dur-exit`, as the approval stack's (`ApprovalStack.tsx`). Under Reduce motion
 *  that is all there is, and it goes when the fade ends. */
export const EXIT_MS = 140;
/** How long a leaving card stays mounted: the room it leaves closes on `--dur-move`, the rung the
 *  approval stack's cards move on, outlasting its fade. */
export const FOLD_MS = 320;
/** How long the pressed option holds before its card leaves: `--dur-press`. */
export const HOLD_MS = 120;

type Leaving = { permission: PendingPermission; chosen: boolean; index: number; until: number };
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
 * the requests `leaves` accepts get an exit; the rest are cut as before. A send that fails
 * (`unchoose`) brings its card back, as the request is still waiting.
 */
export function useLeavingRequests(requests: readonly PendingPermission[], leaves: (p: PendingPermission) => boolean) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(NO_IDS);
  const live = useMemo(() => (chosen.size === 0 ? requests : requests.filter((p) => !chosen.has(idOf(p)))), [requests, chosen]);

  // Worked out while rendering, so the card that leaves is the element that was there, in the state
  // it was pressed in.
  const [seen, setSeen] = useState(live);
  const [leaving, setLeaving] = useState<readonly Leaving[]>([]);
  if (!sameIds(seen, live)) {
    setSeen(live);
    const ids = new Set(live.map(idOf));
    const gone = seen.filter((p) => !ids.has(idOf(p)) && leaves(p));
    if (gone.length > 0 || leaving.some((l) => ids.has(idOf(l.permission)))) {
      const now = Date.now(), stays = prefersReducedMotion() ? EXIT_MS : FOLD_MS;
      setLeaving((cur) => [
        ...cur.filter((l) => !ids.has(idOf(l.permission))),
        ...gone.map((p) => {
          const pressed = chosen.has(idOf(p));
          return { permission: p, chosen: pressed, index: seen.indexOf(p), until: now + stays + (pressed ? HOLD_MS : 0) };
        }),
      ]);
    }
  }
  useEffect(() => {
    if (leaving.length === 0) return;
    const next = Math.min(...leaving.map((l) => l.until));
    const t = setTimeout(() => { const now = Date.now(); setLeaving((cur) => cur.filter((l) => l.until > now)); }, Math.max(0, next - Date.now()));
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => {
    // A pressed request is forgotten once it has left the transcript and the session.
    if (chosen.size === 0) return;
    const keep = new Set([...requests, ...leaving.map((l) => l.permission)].map(idOf));
    if ([...chosen].some((id) => !keep.has(id))) setChosen((cur) => new Set([...cur].filter((id) => keep.has(id))));
  }, [requests, leaving, chosen]);

  const shown: ShownRequest[] = live.map((permission) => ({ permission, leaving: false, chosen: false }));
  for (const l of leaving) shown.splice(Math.min(l.index, shown.length), 0, { permission: l.permission, leaving: true, chosen: l.chosen });

  const choose = (requestId: string) => setChosen((cur) => new Set(cur).add(requestId));
  const unchoose = (requestId: string) => setChosen((cur) => { const next = new Set(cur); next.delete(requestId); return next; });
  return { shown, choose, unchoose };
}
