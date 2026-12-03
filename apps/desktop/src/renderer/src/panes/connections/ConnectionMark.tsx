import { Icon } from "@realm/ui";
import type { Dot } from "./connection-state";

/** A connection's mark in its well, with the status dot on its corner. The well is near-white in
 *  both themes: brand marks are drawn for white ground. */
export function ConnectionMark({ icon, size, dot }: { icon: string; size: number; dot?: Dot }) {
  return (
    <span className="cx-mark" style={{ width: size, height: size }}>
      <Icon name={icon} size={Math.round(size * 0.62)} colored />
      {dot && <span className={`sdot ${dot}`} data-dot={dot} />}
    </span>
  );
}

/** The little cube tile a space wears in the filters and beside a connection's reach. */
export function SpaceTileMark({ glyph }: { glyph: number }) {
  return (
    <span className="space-tile" style={{ background: "var(--fill-3)" }}>
      {/* off-ladder: the cube is sized by its 14 or 16px tile, a rung below the smallest glyph. */}
      <Icon name="cube" size={glyph} />
    </span>
  );
}
