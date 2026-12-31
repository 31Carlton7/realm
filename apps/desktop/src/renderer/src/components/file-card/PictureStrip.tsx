import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Menu } from "../Menu";
import { useDissolve } from "../ScrollFades";
import { useThumbnail } from "../use-thumbnail";
import { fileMenuItems, isMenuKey } from "../file-menu";
import { squirclePath } from "../../panes/machine/squircle-path";
import { useAppStoreMaybe } from "../../state/store";

/**
 * The pictures a reply names, as the pictures themselves: one row at one height, each at its own
 * shape, scrolling sideways when they run past the column. No name, size or frame; the name is the
 * button's accessible name and its tooltip. A click opens the file where its card would, and the
 * right-click is the file's menu, Reveal included.
 */
export function PictureStrip({ paths, onOpen }: { paths: readonly string[]; onOpen: (path: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  useDissolve(strip, "x");
  return <div className="fc-strip" ref={strip}>{paths.map((p) => <StripPicture key={p} path={p} onOpen={onOpen} />)}</div>;
}

/** `card-top`: a thumbnail minted at the strip's height on a 2x screen, never the file decoded whole. */
function StripPicture({ path, onOpen }: { path: string; onOpen: (path: string) => void }) {
  return <Picture path={path} src={useThumbnail(path, "card-top")} onOpen={onOpen} />;
}

/**
 * One picture of the strip, drawn from `src` once there is one. `edge` traces the picture's hairline on
 * its own corner, for a picture small enough that its edge is what separates it from the ground.
 */
export function Picture({ path, src, onOpen, edge = false }: { path: string; src: string | null; onOpen: (path: string) => void; edge?: boolean }) {
  const store = useAppStoreMaybe();
  const openRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | "key" | null>(null);
  const [cutPath, setCutPath] = useState<string>();
  const clip = cutPath ? `path("${cutPath}")` : undefined;
  const name = path.split("/").pop() ?? path;
  const onMissing = () => store?.getState().toast({ tone: "error", text: `Nothing is at ${path}. It may have been moved or deleted.` });
  // The paint worklet cannot clip a picture, so its corner is cut as a path once its width is known.
  const cut = (img: HTMLImageElement) => {
    const corner = parseFloat(getComputedStyle(img).getPropertyValue("--r-sm")) || 0;
    setCutPath(squirclePath(img.offsetWidth, img.offsetHeight, corner) || undefined);
  };
  return (
    <>
      <button ref={openRef} type="button" className="fc-pic" aria-label={name} title={name} data-loaded={src ? "" : undefined}
        onClick={() => onOpen(path)}
        onContextMenu={(e: MouseEvent) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); }}
        onKeyDown={(e: KeyboardEvent) => { if (isMenuKey(e)) { e.preventDefault(); setMenu("key"); } }}>
        {src && <img src={src} alt="" draggable={false} style={clip ? { clipPath: clip } : undefined} onLoad={(e) => cut(e.currentTarget)} />}
        {src && edge && cutPath && <svg className="fc-pic-edge" aria-hidden style={{ clipPath: clip }}><path d={cutPath} /></svg>}
      </button>
      {menu !== null && <Menu label={name} onClose={() => setMenu(null)} {...(menu === "key" ? { anchorRef: openRef } : { at: menu })}
        items={fileMenuItems({ path, onOpen: () => onOpen(path), shareFrom: () => (menu === "key" ? openRef.current : menu), onMissing })} />}
    </>
  );
}
