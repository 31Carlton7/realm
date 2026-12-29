import { useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Icon } from "@realm/ui";
import { isOpenablePath } from "@realm/contracts";
import { SpaceTile } from "../SpaceIcon";
import { Spinner } from "../Spinner";
import { Menu, type MenuItem } from "../Menu";
import { useThumbnail } from "../use-thumbnail";
import { FileMark } from "../file-icon";
import { fileMenuItems, isMenuKey } from "../file-menu";
import { useAppStoreMaybe } from "../../state/store";
import { cardKindOf, CARD_GLYPH, kindLabel, OPENS_ON_THE_RIGHT, sizeLabel, splitName, type CardKind } from "./file-card-model";

/** What a space looks like on a card's meta line (and the turn row's head). */
export type CardSpace = { name: string; color: string; icon: string };

export type CardState = "ready" | "missing" | "writing";

/**
 * One file in a reply, as a row of the reply's set of files, or under a turn as an
 * icon on its shelf (`layout="icon"`, option B of 65-session-files.html): a 72px square, the picture
 * cropped to it or the file's own mark with no tile, and the name centred under it. The look lives in
 * `styles/file-cards.css` under `.fc`; B (wide thumbnail) and C (poster) are variants of that one
 * block, so swapping the recommendation is a class and not a second component.
 *
 * Ready and opens: the row is the button that opens the file in the right pane, and it ends in Open
 * with a chevron, one control with a second target on it (the owner's reference, 12-29): the word is
 * part of the row's own button, and the chevron is a button of its own laid over the word's end that
 * opens the file's menu, Open with the default app and Reveal among it. The right-click is the same
 * menu, as on a Library row. Missing and writing: a plain row without the
 * pane affordance, and without a size, since there is nothing yet to measure; a missing one's menu
 * keeps Reveal and Copy path, and Reveal says nothing is there, as a path in prose does.
 */
export function DeliverableCard({ path, size, state = "ready", open = false, layout = "row", folder, kind, poster, onOpen }: {
  path: string; size?: number; state?: CardState; open?: boolean; layout?: "row" | "icon";
  /** The folder a file outside the session's checkout is in, already shortened; the session's own
   *  files say nothing there, since every card in a reply shares the session's space. */
  folder?: string; kind?: CardKind; poster?: string | null; onOpen?: (path: string) => void;
}) {
  const store = useAppStoreMaybe();
  const openRef = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | "key" | "more" | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const name = path.split("/").pop() ?? path;
  const k = kind ?? cardKindOf(path);
  const [stem, ext] = splitName(name);
  const unavailable = state !== "ready";
  const opens = !unavailable && !!onOpen;
  const icon = layout === "icon";
  const picked = useThumbnail(!unavailable && !poster && (k === "vid" || k === "img") ? path : null, "shelf");
  const stateWord = state === "missing" ? "Moved or deleted" : "Writing…";
  const meta = size === undefined || unavailable ? kindLabel(path, k) : `${kindLabel(path, k)} · ${sizeLabel(size)}`;
  const mark = state === "writing" ? <Spinner size={16} />
    : <Icon name={state === "missing" ? "unlink" : CARD_GLYPH[k]} size={20} />;
  const shown = poster ?? picked;
  const pictured = !!shown && !unavailable;
  const picture = pictured
    ? <span className="ft thumb" aria-hidden="true"><img src={shown} alt="" /></span>
    : <span className="ft" data-kind={k} aria-hidden="true">{mark}</span>;
  const contents = icon ? <>
    {pictured
      ? <span className="sq" style={{ backgroundImage: `url(${shown})` }} aria-hidden="true">
        {/* off-ladder: the play mark fits inside its 18px badge, as the Library list's does. */}
        {k === "vid" && <span className="play"><Icon name="play" size={10} /></span>}</span>
      : <span className="sq" aria-hidden="true">{state === "ready" ? <FileMark path={path} size={48} /> : mark}</span>}
    <span className="nm" title={path}>{name}</span>
  </> : <>
    {picture}
    <span className="txt">
      <span className="nm" title={path}><span className="stem">{stem}</span><span>{ext}</span></span>
      <span className="meta">
        <span>{meta}</span>
        {unavailable && <span className="meta-group file-state"><span aria-hidden="true">·</span>{stateWord}</span>}
        {folder && <span className="meta-group"><span aria-hidden="true">·</span><span className="where">{folder}</span></span>}
      </span>
    </span>
    {opens && <span className="fc-open-word" aria-hidden="true" title={OPENS_ON_THE_RIGHT}>Open</span>}
  </>;
  const classes = `fc${icon ? " icon" : ""}${opens ? " opens" : ""}${open ? " open" : ""}${state === "missing" ? " missing" : ""}${state === "writing" ? " writing" : ""}`;
  const onMissing = () => store?.getState().toast({ tone: "error", text: `Nothing is at ${path}. It may have been moved or deleted.` });
  const onContextMenu = opens || state === "missing"
    ? (e: MouseEvent) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY }); } : undefined;
  const onKeyDown = (e: KeyboardEvent) => { if (isMenuKey(e)) { e.preventDefault(); setMenu("key"); } };
  const anchored = typeof menu === "string";
  const anchor = menu === "more" ? moreRef : openRef;
  const items = (): MenuItem[] => {
    const all = fileMenuItems({ path, onOpen: () => onOpen?.(path), shareFrom: () => (anchored ? anchor.current : menu),
      onMissing, missing: state === "missing" });
    // The file's own app sits under Open, as the viewer offers it. macOS `open` RUNS an `.app`, so it
    // stays behind the mime table.
    const toApp = window.realm?.openAttachment;
    if (state === "missing" || !toApp || !isOpenablePath(path)) return all;
    return [all[0]!, { label: "Open with the default app", onSelect: () => { void toApp(path); } }, ...all.slice(1)];
  };
  const fileMenu = menu !== null && (
    <Menu label={name} onClose={() => setMenu(null)} {...(anchored ? { anchorRef: anchor, align: menu === "more" ? "right" as const : "left" as const } : { at: menu })}
      items={items()} />
  );
  const picturedIcon = icon && pictured ? "" : undefined;
  if (!opens) return <div className={classes} data-picture={picturedIcon} title={icon && unavailable ? stateWord : undefined} onContextMenu={onContextMenu}>{contents}{fileMenu}</div>;
  return (
    <div className={classes} data-picture={picturedIcon} onContextMenu={onContextMenu}>
      <button ref={openRef} type="button" className="fc-open" aria-label={`Open ${name} in the right pane`}
        aria-description={folder ? `${meta} · ${folder}` : meta} onClick={() => onOpen(path)} onKeyDown={onKeyDown}>{contents}</button>
      {!icon && <button ref={moreRef} type="button" className="icon-btn fc-open-more" aria-label={`More ways to open ${name}`}
        title="Open with, reveal and more" aria-haspopup="menu" aria-expanded={menu === "more"}
        onClick={() => setMenu(menu === "more" ? null : "more")} onKeyDown={onKeyDown}>
        <Icon name="chevronDown" size={12} /></button>}
      {fileMenu}
    </div>
  );
}

export function SpaceLabel({ space }: { space: CardSpace }) {
  // off-ladder: the glyph is sized by its 14px tile, as the approval card's and the composer's are.
  return <span className="spc"><SpaceTile icon={space.icon} color={space.color} size={14} glyph={9} />{space.name}</span>;
}
