import { Icon } from "@realm/ui";
import { BRANDS } from "./brands";
import type { Dot } from "./connection-state";

/** The app's own names for two vendors' marks, by the mockup's brand key. */
const BRAND_OF_ICON: Record<string, string> = { googleDrive: "drive", atlassian: "jira" };

/** A connection's brand tile, in the vendor's own colours (the mockup's `.brand`), with the status
 *  dot on its corner. A server with no brand of its own gets the plug on a neutral tile. */
export function ConnectionMark({ icon, size, dot }: { icon: string; size: number; dot?: Dot }) {
  const brand = BRANDS[BRAND_OF_ICON[icon] ?? icon];
  const tile = brand
    ? <span className={brand.ring ? "brand bring" : "brand"} style={{ width: size, height: size, background: brand.bg }} dangerouslySetInnerHTML={{ __html: brand.svg }} />
    : <span className="brand brand-plain" style={{ width: size, height: size }}><Icon name="plug-01" size={Math.round(size / 2)} /></span>;
  return dot ? <span className="lw">{tile}<span className={`sdot ${dot}`} data-dot={dot} /></span> : tile;
}

/** The little cube tile a space wears in the filters and beside a connection's reach. */
export function SpaceTileMark({ glyph, color }: { glyph: number; color: string }) {
  return (
    <span className="space-tile" style={{ background: color, color: "#fff" }}>
      {/* off-ladder: the cube is sized by its 14 or 16px tile, a rung below the smallest glyph. */}
      <Icon name="cube" size={glyph} solid />
    </span>
  );
}
