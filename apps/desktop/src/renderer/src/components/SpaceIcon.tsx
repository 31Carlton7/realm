import DOMPurify from "dompurify";
import { parseSpaceIcon } from "@realm/contracts";
import { Icon, tileGlyph } from "@realm/ui";
import { useMemo, type CSSProperties } from "react";
import { useApp } from "../state/store";
import { ShellGlyph } from "./ShellGlyph";

/**
 * Renders a `Space.icon` string regardless of which of the four sources it names — built-in glyph,
 * emoji, or a saved `IconAsset` (upload or AI-generated), via `parseSpaceIcon`. The one place that
 * union gets resolved, so every call site that used to do `<Icon name={space.icon} />` (SpacePage,
 * the sidebar's space sections, the command palette, ...) does `<SpaceIcon icon={space.icon} />` instead.
 *
 * `asset:` sanitization happens HERE, on every render — not once at generation/upload time — because
 * that is the actual XSS boundary: a stored SVG is untrusted on the way back out just as much as it
 * was on the way in (see `validateGeneratedSvg` on the server, which is a sanity filter, not this).
 */
export function SpaceIcon({ icon, size = 16, className, shell = false, solid = false }: {
  icon: string; size?: number; className?: string; shell?: boolean;
  /** The glyph is a space's tile: its Solid Standard drawing, the folder a missing picture stands in
   *  with included. An emoji or a picture draws the same either way. */
  solid?: boolean;
}) {
  const ref = parseSpaceIcon(icon);
  // Looked up by id across every profile's fetched library, not just the active space's profile —
  // callers here (sidebar rows, the command palette) render spaces from any profile, and asset ids
  // are ULIDs (globally unique), so there is no ambiguity in searching all of them. A profile whose
  // library was never fetched this session just degrades to the folder glyph below, the same as a
  // deleted asset — `refreshIconAssets` is what actually populates a profile's entry.
  const asset = useIconAsset(ref);

  if (shell && !solid && ref.kind === "hugeicon" && ref.name === "home-09") {
    return <ShellGlyph name={ref.name} size={size} className={className} />;
  }
  if (ref.kind === "hugeicon") return <Icon name={ref.name} size={size} className={className} solid={solid} />;
  if (ref.kind === "emoji") return <span className={className} style={{ fontSize: size, lineHeight: 1 }} role="img" aria-label="icon">{ref.char}</span>;

  // ref.kind === "asset": missing/deleted (or not yet loaded for this space's profile) degrades to
  // the folder glyph, the same graceful-fallback posture `Icon` already has for an unknown name.
  if (!asset) return <Icon name="folder" size={size} className={className} solid={solid} />;
  if (asset.mime === "image/svg+xml") return <SanitizedSvg svg={asset.dataText} size={size} className={className} />;
  // eslint-disable-next-line jsx-a11y/alt-text -- decorative glyph, same posture as Icon's own svgs
  return <img src={asset.dataText} width={size} height={size} className={className} />;
}

/**
 * The uploaded picture a space wears, when its icon is one. A tile with a picture is the picture,
 * edge to edge, with no colour under it, so a caller drops the space's colour when this is set.
 * A generated icon is a glyph, not a picture, and keeps the colour tile.
 */
export function useSpacePicture(icon: string): string | undefined {
  const asset = useIconAsset(parseSpaceIcon(icon));
  return asset?.kind === "image" && asset.mime !== "image/svg+xml" ? asset.dataText : undefined;
}

/** A space's picture filling the tile it is laid in, on the tile's own curve. */
export function SpacePicture({ src }: { src: string }) {
  return <img className="space-picture" src={src} alt="" draggable={false} />;
}

/**
 * A space's tile, as the sidebar draws it, wherever a space is named: its picture edge to edge with
 * no colour under it, or its own glyph, solid, on its colour. One drawing (`.space-tile-mark`) so a
 * surface cannot draw the space its own way. The corner is the rung the code gives a tile that size:
 * `--r-xs` up to 16px, `--sq-sm` up to the sidebar's 28px rail tile, `--sq-md` for a page's hero.
 */
export function SpaceTile({ icon, color, size, glyph, className, title }: {
  icon: string; color: string; size: number; glyph: number; className?: string; title?: string;
}) {
  const picture = useSpacePicture(icon);
  const rung = size <= 16 ? "xs" : size <= 28 ? "sm" : "md";
  const style = { "--space-tile-size": `${size}px`, ...(picture ? {} : { backgroundColor: color, color: tileGlyph(color) }) } as CSSProperties;
  return (
    <span className={className ? `space-tile-mark ${className}` : "space-tile-mark"} data-rung={rung}
      data-picture={picture ? "" : undefined} style={style} title={title} aria-hidden="true">
      {picture ? <SpacePicture src={picture} /> : <SpaceIcon icon={icon} size={glyph} solid />}
    </span>
  );
}

function useIconAsset(ref: ReturnType<typeof parseSpaceIcon>) {
  const iconAssets = useApp((s) => s.iconAssets);
  return ref.kind === "asset" ? Object.values(iconAssets).flat().find((a) => a.id === ref.id) : undefined;
}

function SanitizedSvg({ svg, size, className }: { svg: string; size: number; className?: string }) {
  const clean = useMemo(() => DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } }), [svg]);
  return <span className={className} style={{ display: "inline-flex", width: size, height: size }} dangerouslySetInnerHTML={{ __html: clean }} />;
}
