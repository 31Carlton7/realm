import { SPACE_COLORS } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import markUrl from "../assets/realm-mark.svg";
import { tildePath } from "../panes/documents/home-model";
import { folderName, useApp } from "../state/store";
import { IconPicker } from "./IconPicker";
import { SpacePicture, useSpacePicture } from "./SpaceIcon";
import { useSpaceTint } from "./sidebar/use-sidebar-model";
import { useFileDrop } from "./use-file-drop";

/*
 * The fields a space is made from, shared by first run's "Name your space" step and the New space
 * sheet — so the control someone meets on their first launch is the one they meet every time after,
 * and the two cannot drift into two ideas of what a space is.
 */

/** What a new space wears until someone says otherwise. */
export const DEFAULT_SPACE_ICON = "cube";

/**
 * A space's name, with how it will look beside it.
 *
 * The icon is a tile left of the field, flush with it at 44 — the glyph, in the colour, that the
 * sidebar will draw — and the tile is also the control: a click opens the picker (symbols, emoji,
 * generated, uploaded, and the colours), and an image dropped on it becomes the icon. Until another
 * icon is picked the tile shows Realm's own three-plane cube. The host focuses `nameRef`: the name is the one field anybody
 * has to type, and a sheet focuses its first control, which is the tile.
 */
export function SpaceIdentityField({ name, onName, placeholder, icon, onIcon, color, onColor, profileId, nameRef, className }: {
  name: string; onName: (name: string) => void; placeholder: string;
  icon: string; onIcon: (icon: string) => void;
  color: string; onColor: (color: string) => void;
  /** Whose icon library the picker offers: the profile the space is being made in. */
  profileId: string;
  nameRef?: Ref<HTMLInputElement>; className?: string;
}) {
  const tint = useSpaceTint(color);
  const picture = useSpacePicture(icon);
  const id = useId();
  return (
    <div className={className ? `space-identity ${className}` : "space-identity"}>
      <div className="space-identity-row">
        <IconPicker variant="tile" tint={tint} icon={icon} profileId={profileId} onPick={onIcon}
          face={picture ? <SpacePicture src={picture} />
            : icon === DEFAULT_SPACE_ICON ? <img className="space-mark" src={markUrl} alt="" width={24} height={29} draggable={false} /> : undefined}
          footer={<SpaceColorSwatches color={color} onColor={onColor} />} />
        <input id={id} ref={nameRef} className="space-name" aria-label="Space name" value={name} placeholder={placeholder}
          spellCheck={false} autoComplete="off" onChange={(e) => onName(e.target.value)} />
      </div>
    </div>
  );
}

/** A choice of `n` as one radio group: a single stop for Tab, and the arrows move the choice. */
export function useRadioKeys<T>(options: readonly T[], at: number, pick: (v: T) => void) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    const next = (at + step + options.length) % options.length;
    pick(options[next]!);
    buttons.current[next]?.focus();
  };
  return { buttons, onKeyDown };
}

/** The palette as one radio group. */
export function SpaceColorSwatches({ color, onColor }: { color: string; onColor: (color: string) => void }) {
  // A colour from outside the palette (typed as hex on the space's page) checks nothing; the first
  // swatch is still where Tab lands.
  const at = Math.max(0, SPACE_COLORS.findIndex((c) => c === color));
  const { buttons, onKeyDown } = useRadioKeys(SPACE_COLORS, at, onColor);
  return (
    <div className="swatches" role="radiogroup" aria-label="Color" onKeyDown={onKeyDown}>
      {SPACE_COLORS.map((c, i) => (
        <button key={c} ref={(el) => { buttons.current[i] = el; }} type="button" role="radio" aria-checked={color === c}
          aria-label={`Color ${c}`} tabIndex={i === at ? 0 : -1} className="swatch" data-selected={color === c || undefined}
          style={{ background: c }} onClick={() => onColor(c)} />
      ))}
    </div>
  );
}

/**
 * The folder a space works in: optional, chosen through the dialog or dropped from the Finder. With
 * none, the field says where the space's sessions WILL run — the folder Realm makes for it, named by
 * the server as the name changes, since the slug and its `-2` are the server's to decide. A space's
 * files landing somewhere nobody was told about is not a surprise a local tool should spring.
 *
 * The whole field takes the drop, and says so only while something is over it.
 */
export function SpaceFolderField({ folder, onFolder, profileId, name, className }: {
  folder: string | null; onFolder: (folder: string | null) => void;
  /** The profile and the name the space will have — between them, the folder Realm would make. */
  profileId: string; name: string; className?: string;
}) {
  const pickFolder = useApp((s) => s.pickFolder);
  const pathForFile = useApp((s) => s.pathForFile);
  const run = useApp((s) => s.run);
  // Chromium hands a dropped directory over as a File with an empty type; the bridge names its path.
  const drop = useFileDrop((files) => {
    const path = files.map((f) => pathForFile(f)).find(Boolean);
    if (path) onFolder(path);
  }, true);
  const choose = () => run(async () => { const p = await pickFolder(); if (p) onFolder(p); });
  const made = useMadeFolder(profileId, folder ? "" : name);
  return (
    <div className={className ? `space-folder ${className}` : "space-folder"} data-dropping={drop.dropping || undefined} {...drop.handlers}>
      <div className="space-folder-control" data-chosen={folder !== null || undefined}>
        {folder ? (
          <>
            <Icon name="folder" size={16} />
            <span className="space-folder-chosen" title={folder}>
              <span className="space-folder-name">{folderName(folder)}</span>
              <span className="space-folder-path">{tildePath(folder)}</span>
            </span>
            <button type="button" className="icon-btn" aria-label="Remove folder" title="Remove folder" onClick={() => onFolder(null)}>
              <Icon name="close" size={12} />
            </button>
          </>
        ) : (
          <>
            <span className="space-folder-note">{drop.dropping ? "Drop to use this folder" : "Drop a folder or choose one"}</span>
            <button type="button" className="btn space-folder-choose" onClick={choose}>Choose…</button>
          </>
        )}
      </div>
      {!folder && made && (
        // The path is the data and gets the line; the sentence around it is the same on every first
        // run, so it is the tooltip and the accessible name.
        <p className="space-folder-default" title={`Without one, sessions run in ${made}`}>
          <Icon name="folder" size={12} />
          <span className="visually-hidden">Without one, sessions run in </span>
          <span className="space-folder-made">{tildePath(made)}</span>
        </p>
      )}
    </div>
  );
}

/** How long typing has to pause before the folder is asked for again — a name is typed a key at a
 *  time, and every key is not a question worth a round trip. */
const ASK_AFTER_MS = 120;

/** The folder `spaces.create` would make for this name, or null until there is a name to make one
 *  from. A failed ask draws nothing rather than a guess. */
export function useMadeFolder(profileId: string, name: string): string | null {
  const folderFor = useApp((s) => s.spaceFolderFor);
  const [made, setMade] = useState<string | null>(null);
  const n = name.trim();
  useEffect(() => {
    if (!profileId || !n) { setMade(null); return; }
    let live = true;
    const t = setTimeout(() => {
      folderFor(profileId, n).then((p) => { if (live) setMade(p); }, () => { if (live) setMade(null); });
    }, ASK_AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [profileId, n, folderFor]);
  return made;
}
