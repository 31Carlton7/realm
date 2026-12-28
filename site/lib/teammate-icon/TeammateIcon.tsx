import { useId } from "react";
import { BADGE, EYE, eyeStrokes, leadStar } from "./marks";
import { SHAPE_GEO, type TeammateShape } from "./shapes";

/** The app's icon (packages/ui/src/teammate-icon), on the dark face, the only one this site has. */
export type TeammateIconSpec = { shape: TeammateShape; hue: number; chroma: number };

/**
 * A teammate's mark: one flat shape in its colour and two short eye strokes. Nothing else — no
 * outline, gradient, shading, motion or mood. It says who, never how it is doing; state is the dot
 * beside it.
 *
 * `size` is the rendered square in px, and the eyes are laid on that size's pixel grid.
 */
export function TeammateIcon({ icon, size, lead = false }: {
  icon: TeammateIconSpec;
  size: number;
  lead?: boolean;
}) {
  const mask = `tm${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const geo = SHAPE_GEO[icon.shape];
  const eyes = eyeStrokes(geo.face, size);
  const star = leadStar(size);
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden
      style={{ display: "block", flex: "none", overflow: "visible" }}>
      {lead && (
        <mask id={mask} maskUnits="userSpaceOnUse" x="-8" y="-8" width="80" height="80">
          <rect x="-8" y="-8" width="80" height="80" fill="#fff" />
          <path d={star.d} fill="#000" stroke="#000" strokeWidth={star.cut} strokeLinejoin="round" />
        </mask>
      )}
      <g mask={lead ? `url(#${mask})` : undefined}>
        <g style={{ fill: `oklch(0.645 ${icon.chroma} ${icon.hue})` }}>
          {geo.prims.map((p, i) => ("circle" in p
            ? <circle key={i} cx={p.circle[0]} cy={p.circle[1]} r={p.circle[2]} />
            : <path key={i} d={p.d} />))}
        </g>
        <path d={eyes.d} fill="none" strokeWidth={eyes.width} strokeLinecap="round"
          style={{ stroke: EYE }} />
      </g>
      {lead && (
        <path d={star.d} strokeLinejoin="round" strokeWidth={star.soften}
          style={{ fill: BADGE, stroke: BADGE }} />
      )}
    </svg>
  );
}
