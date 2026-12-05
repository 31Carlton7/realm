import { useId } from "react";
import { REALM_MARK_PATH } from "./RealmMark";

/** The three faces of resources/icon-src/mark.svg, top, left wall and right wall, which
 *  loading-mark.test.tsx holds this copy to. */
export const MARK_FACES: readonly { fill: string; d: string }[] = [
  { fill: "#9cc1ff", d: "M20 24L0 24L10 6.6795L30 6.6795Z" },
  { fill: "#4f8cf5", d: "M20 24L30 41.3205L10 41.3205L0 24Z" },
  { fill: "#2457c4", d: "M20 24L30 6.6795L40 24L30 41.3205Z" },
];

/**
 * A surface waiting on its first answer: the blue three-plane mark centred in whatever it fills, with
 * a white glow crossing it at the boot mark's tempo. The glow is clipped to the mark and blooms only
 * where it crosses it, so it is never a band over an empty pane. Under Reduce motion the mark is simply
 * drawn.
 */
export function LoadingMark({ label = "Loading" }: { label?: string }) {
  const id = useId().replace(/[^a-zA-Z0-9-]/g, "");
  const shape = `${id}-shape`;
  const shine = `${id}-shine`;
  return (
    <div className="loading-mark" role="status" aria-label={label}>
      <svg viewBox="0 0 40 48" fill="none" aria-hidden="true">
        <defs>
          <clipPath id={shape}><path clipRule="evenodd" d={REALM_MARK_PATH} /></clipPath>
          <linearGradient id={shine} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset=".3" stopColor="#fff" stopOpacity=".2" />
            <stop offset=".5" stopColor="#fff" stopOpacity=".9" />
            <stop offset=".7" stopColor="#fff" stopOpacity=".2" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g clipPath={`url(#${shape})`}>
          {MARK_FACES.map((face) => <path key={face.fill} fill={face.fill} d={face.d} />)}
        </g>
        <g className="loading-mark-glow">
          <g clipPath={`url(#${shape})`}><rect className="loading-mark-shine" x="-44" y="-4" width="44" height="56" fill={`url(#${shine})`} /></g>
        </g>
      </svg>
    </div>
  );
}
