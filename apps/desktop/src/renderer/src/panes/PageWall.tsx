import { useMemo, type ReactNode } from "react";
import type { Item } from "@realm/contracts";
import { useApp } from "../state/store";
import { useYourBackgrounds } from "../state/your-backgrounds";
import { resolveBackdrop } from "./session/backdrop-gallery";
import { WallBackdrop } from "./session/WallBackdrop";
import { PAGE_LOOK } from "./session/wall-gl";

/** The panes that are a full page: they show the space's wallpaper behind them, as a session does. */
export const PAGE_KINDS: ReadonlySet<Item["kind"]> = new Set([
  "library-page", "documents", "connections-page", "schedules-page", "code-review-page", "settings-page", "profile-page", "you-page", "space-page",
]);

/**
 * A full page over its wallpaper (shell.css, "Wallpaper behind full-page screens"): the canvas is a
 * sibling under the page, in a stacking context of its own, so nothing the page holds takes a filter,
 * mask or opacity from it and the glass inside still blurs it. Nothing is drawn when the background is Off.
 */
export function PageWall({ item, shown, children }: { item: Item; shown: boolean; children: ReactNode }) {
  const pref = useApp((s) => s.background);
  const motion = useApp((s) => s.backgroundMotion);
  const fx = useApp((s) => s.backgroundEffect);
  const spaceId = useApp((s) => s.activeSpaceId);
  const mine = useYourBackgrounds();
  const backdrop = useMemo(() => resolveBackdrop(pref, spaceId ?? item.id, motion, mine, undefined, fx), [pref, spaceId, item.id, motion, mine, fx]);
  return <div className="page-wall-host">
    {backdrop && <WallBackdrop backdrop={backdrop} shown={shown} looks={PAGE_LOOK} />}
    {children}
  </div>;
}
