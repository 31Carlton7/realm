import { useId } from "react";
import type { BrandMark } from "./brand-icons";

/**
 * A brand mark drawn in its vendor's full colour: the silhouette in `color`, and over it each `art`
 * layer blurred and masked to the silhouette, as the vendor's own SVG does. The mask's and filters'
 * ids come from `useId`, so two of the same mark on a page never borrow each other's defs.
 */
export function BrandArt({ name, mark, art, width, height, viewBox, className }: {
  name: string; mark: BrandMark; art: NonNullable<BrandMark["art"]>;
  width: number; height: number; viewBox: string; className?: string;
}) {
  // React's ids carry characters (`«»`, `:`) that a `url(#…)` reference does not take unescaped.
  const id = useId().replace(/[^\w-]/g, "");
  const paths: readonly string[] = typeof mark.d === "string" ? [mark.d] : mark.d;
  const fillRule = mark.evenOdd ? "evenodd" : undefined;
  const [x, y, w, h] = viewBox.split(/[\s,]+/).map(Number);
  return (
    <svg className={className} data-brand={name} width={width} height={height} viewBox={viewBox}
      xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
      <defs>
        <mask id={`${id}-mask`} maskUnits="userSpaceOnUse" x={x} y={y} width={w} height={h} style={{ maskType: "alpha" }}>
          {paths.map((d, i) => <path key={i} d={d} fill="#000" fillRule={fillRule} />)}
        </mask>
        {art.map((layer, i) => {
          const [fx, fy, fw, fh] = layer.region;
          return (
            <filter key={i} id={`${id}-blur${i}`} x={fx} y={fy} width={fw} height={fh}
              filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
              <feGaussianBlur stdDeviation={layer.blur} />
            </filter>
          );
        })}
      </defs>
      {paths.map((d, i) => <path key={i} d={d} fill={mark.color ?? "currentColor"} fillRule={fillRule} />)}
      <g mask={`url(#${id}-mask)`}>
        {art.map((layer, i) => (
          <g key={i} filter={`url(#${id}-blur${i})`}>
            {"d" in layer
              ? <path d={layer.d} transform={layer.transform} fill={layer.fill} />
              : <ellipse cx={layer.cx} cy={layer.cy} rx={layer.rx} ry={layer.ry} transform={layer.transform} fill={layer.fill} />}
          </g>
        ))}
      </g>
    </svg>
  );
}
