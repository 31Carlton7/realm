import { useEffect, useState, type DragEvent } from "react";
import { DEFAULT_BACKGROUND, EFFECT_CHOICES, MINE_PREFIX, type BackgroundEffect, type BackgroundImage, type BackgroundsAdded, type EffectChoice } from "@realm/contracts";
import { Icon, type Mode } from "@realm/ui";
import { EmptyState } from "../EmptyState";
import { FoldedList } from "./FoldedList";
import { useApp } from "../../state/store";
import { GALLERY, prefCanMove, resolveBackdrop, type GalleryLook } from "../../panes/session/backdrop-gallery";
import { applyEffect } from "../../panes/session/backdrop-effects";
import { LOOKS, lookThumbnail, readPalette } from "../../panes/session/hero-backdrop";
import { COLOR_LOOKS, ditherColor } from "../../panes/session/hero-backdrop-color";
import {
  addYourBackgrounds, pickYourBackgrounds, removeYourBackground, updateYourBackground, useYourBackgrounds, yourBackgroundUrl,
} from "../../state/your-backgrounds";

const TREATMENTS: { effect: BackgroundEffect; label: string }[] = [
  { effect: "dither-color", label: "Colour" },
  { effect: "dither", label: "Two-tone" },
  { effect: "halftone", label: "Halftone" },
];

/** Off, Shuffle, then every look, as the values the Background grid offers in order. */
const CHOICES = ["off", "shuffle", ...GALLERY.map((g) => g.id)];

/** A choice's tile. One that moves (a loop, or a picture that drifts) wears the play mark in its
 *  corner, and its name says so. `picture` is the Background card's own tile (a picture over its
 *  name); the default is the folded grid's, which Your images still uses. */
function Tile({ value, chosen, name, title, moves, onPick, picture, group = "settings-background", disabled, children }: {
  value: string; chosen: boolean; name: string; title?: string; moves?: boolean; onPick: (v: string) => void; picture?: boolean; group?: string; disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className={picture ? "sp-pic" : "backdrop-opt"} data-selected={chosen || undefined} title={title}>
      <input type="radio" name={group} value={value} checked={chosen} disabled={disabled} onChange={() => onPick(value)}
        aria-label={moves ? `${name}, moves` : undefined} />
      <span className={picture ? "im" : "backdrop-thumb"}>
        {children}
        {moves && <span className="backdrop-moves"><Icon name="play" size={12} /></span>}
      </span>
      <span className={picture ? "nm" : "backdrop-name"}>{name}</span>
    </label>
  );
}

/** A gallery look's tile: the look as it prints in this window's palette, or its picture as it is
 *  for a colour-kept look (and wherever WebGL is not there to print it). */
export function LookThumb({ look, mode }: { look: GalleryLook; mode: Mode }) {
  const src = mode === "dark" ? look.dark : look.light;
  // Undefined while it prints, so the tile never flashes the source first.
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (look.effect === "dither-color") return;
    let live = true;
    void lookThumbnail(LOOKS[look.effect], src, readPalette(document.documentElement)).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [look.effect, src, mode]);
  if (look.effect !== "dither-color" && url === undefined) return null;
  return <img src={url ?? src} alt="" draggable={false} />;
}

function MineThumb({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void yourBackgroundUrl(id, "thumb").then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [id]);
  return url ? <img src={url} alt="" draggable={false} /> : null;
}

/**
 * Settings ▸ Appearance ▸ Background, the card's body: Off, Shuffle and every look Realm ships, each a
 * tile (picking one is what the next empty session shows, and the one on screen). The person's own
 * pictures, the credits and Motion are rows of their own below it.
 */
export function PicturePicker({ mode }: { mode: Mode }) {
  const pref = useApp((s) => s.background);
  const setBackground = useApp((s) => s.setBackground);
  const run = useApp((s) => s.run);
  const pick = (v: string) => run(() => setBackground(v));
  const chosenLook = GALLERY.find((g) => g.id === pref) ?? null;
  // A generated picture has no maker to name under the grid; Picture credits still says how it was made.
  const credit = chosenLook?.credit.includes("OpenAI image generation") ? "" : chosenLook?.credit;

  return (
    <div data-setting="background">
      <FoldedList items={CHOICES} keyOf={(c) => c} chosen={pref} listClass="sp-pics" label="Background" rows={1} moreClass="sp-btn ghost sm"
        head={(more) => <div className="sp-sub">New sessions<span className="end">{more}</span></div>}
        render={(c) => {
          if (c === "off") {
            return (
              <Tile picture value="off" chosen={pref === "off"} name="Off" onPick={pick}>
                <Icon name="close" size={16} />
              </Tile>
            );
          }
          if (c === "shuffle") {
            return (
              <Tile picture value="shuffle" chosen={pref === "shuffle"} name="Shuffle" title="A different one for each new session, kept for that session." onPick={pick}>
                <span className="backdrop-mosaic">
                  {GALLERY.slice(0, 4).map((g) => <LookThumb key={g.id} look={g} mode={mode} />)}
                </span>
              </Tile>
            );
          }
          const g = GALLERY.find((look) => look.id === c)!;
          return (
            <Tile picture value={g.id} chosen={pref === g.id} name={g.name} title={g.mood || undefined} moves={g.motion} onPick={pick}>
              <LookThumb look={g} mode={mode} />
            </Tile>
          );
        }} />
      {credit && <span className="settings-row-desc" data-testid="background-credit">{credit}</span>}
      {pref !== "off" && <EffectPicker mode={mode} />}
    </div>
  );
}

const EFFECT_NAMES: Record<EffectChoice, string> = { dither: "Dither", halftone: "Halftone", pixel: "Pixel", smoke: "Smoke", ribbed: "Ribbed glass" };

const TILE = { w: 240, h: 150 };
const effectThumbs = new Map<string, Promise<string | null>>();

/** A colour-kept or as-is picture printed through `fx` at a tile's size, as a PNG data: URL. The tile is
 *  drawn at half a CSS px a device px, so a dot, cell or rib reads at the size it has in a window. */
function colourThumbnail(url: string, print: "dither-color" | "as-is", fx: EffectChoice): Promise<string | null> {
  const key = `${url}|${print}|${fx}`;
  let hit = effectThumbs.get(key);
  if (!hit) {
    hit = (async () => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = TILE.w;
      canvas.height = TILE.h;
      const g = canvas.getContext("2d", { willReadFrequently: true })!;
      const scale = Math.max(TILE.w / img.naturalWidth, TILE.h / img.naturalHeight);
      g.drawImage(img, (TILE.w - img.naturalWidth * scale) / 2, (TILE.h - img.naturalHeight * scale) / 2, img.naturalWidth * scale, img.naturalHeight * scale);
      if (print === "dither-color") {
        const data = g.getImageData(0, 0, TILE.w, TILE.h);
        if (fx === "dither") ditherColor(data.data, TILE.w, TILE.h, COLOR_LOOKS["dither-color"].depth);
        else data.data.set(applyEffect(data.data, TILE.w, TILE.h, fx, 0.5));
        g.putImageData(data, 0, 0);
      }
      return canvas.toDataURL("image/png");
    })().catch(() => null);
    effectThumbs.set(key, hit);
  }
  return hit;
}

/** The chosen background through one effect, for its tile. Shuffle shows the default look. */
function EffectThumb({ fx, mode }: { fx: EffectChoice; mode: Mode }) {
  const pref = useApp((s) => s.background);
  const mine = useYourBackgrounds();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const b = resolveBackdrop(pref === "shuffle" ? DEFAULT_BACKGROUND : pref, "settings", false, mine ?? [], GALLERY, fx);
    if (!b) return;
    let live = true;
    void (async () => {
      const src = "mine" in b.image ? await yourBackgroundUrl(b.image.mine, "thumb") : mode === "dark" ? b.image.dark : b.image.light;
      if (!src) return null;
      if (b.effect === "dither" || b.effect === "halftone") return lookThumbnail(LOOKS[b.effect], src, readPalette(document.documentElement), fx, 0.5);
      return colourThumbnail(src, b.effect, fx);
    })().then((u) => { if (live) setUrl(u ?? null); }, () => {});
    return () => { live = false; };
  }, [pref, mine, fx, mode]);
  return url ? <img src={url} alt="" draggable={false} /> : null;
}

/**
 * The effect every background is printed through, whichever is showing: Dither (each picture's own
 * print), Halftone, Pixel, Smoke or Ribbed glass, each a tile of the chosen background through it. A
 * picture of your own shown as it is takes none.
 */
function EffectPicker({ mode }: { mode: Mode }) {
  const pref = useApp((s) => s.background);
  const fx = useApp((s) => s.backgroundEffect);
  const setBackgroundEffect = useApp((s) => s.setBackgroundEffect);
  const run = useApp((s) => s.run);
  const mine = useYourBackgrounds() ?? [];
  const asIs = pref.startsWith(MINE_PREFIX) && !!mine.find((m) => `${MINE_PREFIX}${m.id}` === pref)?.asIs;
  return (
    <div className="sp-effects" data-setting="background-effect" data-off={asIs || undefined}>
      <div className="sp-sub">Effect</div>
      <div className="sp-pics" role="radiogroup" aria-label="Effect"
        title={asIs ? "This picture is shown as it is, so it takes no effect." : undefined}>
        {EFFECT_CHOICES.map((e) => (
          <Tile key={e} picture group="settings-background-effect" value={e} chosen={fx === e} name={EFFECT_NAMES[e]} disabled={asIs}
            onPick={(v) => run(() => setBackgroundEffect(v as EffectChoice))}>
            <EffectThumb fx={e} mode={mode} />
          </Tile>
        ))}
      </div>
    </div>
  );
}

/** Picture credits: who made each picture Realm ships, and under what licence. */
export function PictureCredits() {
  return (
    <ul className="settings-disclosure-body backdrop-credits" data-setting="background-credits">
      {GALLERY.filter((g) => g.credit).map((g) => <li key={g.id}><strong>{g.name}</strong>. {g.credit}</li>)}
    </ul>
  );
}

/** The person's own pictures. Pictures, videos and GIFs are added by dropping them on the list or
 *  through Add image…, which is the system's dialog; main keeps a copy and reads nothing else. A video
 *  or a GIF that moves plays as a loop while Motion is on, its first frame standing in wherever it
 *  does not. */
export function YourImages() {
  const pref = useApp((s) => s.background);
  const setBackground = useApp((s) => s.setBackground);
  const run = useApp((s) => s.run);
  const toast = useApp((s) => s.toast);
  const pathForFile = useApp((s) => s.pathForFile);
  const mine = useYourBackgrounds() ?? [];
  const [dropping, setDropping] = useState(false);
  const pick = (v: string) => run(() => setBackground(v));
  const chosenMine = pref.startsWith(MINE_PREFIX) ? mine.find((m) => `${MINE_PREFIX}${m.id}` === pref) ?? null : null;

  const added = (r: BackgroundsAdded) => {
    const last = r.added.at(-1);
    if (last) pick(`${MINE_PREFIX}${last.id}`);
    for (const f of r.refused) toast({ tone: "warning", text: `Couldn't add ${f.name}. ${f.reason}` });
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDropping(false);
    const paths = Array.from(e.dataTransfer.files).map((f) => pathForFile(f)).filter(Boolean);
    if (paths.length) run(async () => added(await addYourBackgrounds(paths)));
  };
  const choose = () => run(async () => added(await pickYourBackgrounds()));

  return (
    <>
      <div className="settings-row" data-stack data-setting="background-images">
        <div className="backdrop-drop" data-dropping={dropping || undefined}
          onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setDropping(true); } }}
          onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
          onDrop={onDrop}>
          {mine.length === 0 ? (
            <EmptyState icon="image" title="No images yet"
              actions={<button type="button" className="btn" onClick={choose}>Add image…</button>}>
              Drop pictures or videos here. Each is drawn in your theme's colours unless you show it as it is.
            </EmptyState>
          ) : (
            <FoldedList items={mine} keyOf={(m) => `${MINE_PREFIX}${m.id}`} chosen={pref} listClass="backdrop-grid" label="Your images"
              lead={(
                <button type="button" className="backdrop-opt backdrop-add" onClick={choose}>
                  <span className="backdrop-thumb"><Icon name="add" size={16} /></span>
                  <span className="backdrop-name">Add image…</span>
                </button>
              )}
              render={(m) => (
                <Tile value={`${MINE_PREFIX}${m.id}`} chosen={pref === `${MINE_PREFIX}${m.id}`} name={m.name} moves={m.loop !== null} onPick={pick}>
                  <MineThumb id={m.id} />
                </Tile>
              )} />
          )}
        </div>
      </div>
      {chosenMine && <YourImageRows key={chosenMine.id} image={chosenMine} onRemoved={() => pick(DEFAULT_BACKGROUND)} />}
    </>
  );
}

/** Whether a background that can move does. Inert for one that cannot. */
export function BackgroundMotionRow() {
  const pref = useApp((s) => s.background);
  const motion = useApp((s) => s.backgroundMotion);
  const setBackgroundMotion = useApp((s) => s.setBackgroundMotion);
  const run = useApp((s) => s.run);
  const mine = useYourBackgrounds() ?? [];
  const canMove = prefCanMove(pref, GALLERY, mine);
  return (
    <div className="sp-row sp-set" data-setting="background-motion">
      <div className="txt"><div className="lbl">Background motion</div></div>
      <input type="checkbox" role="switch" className="switch" aria-label="Background motion"
        title={canMove ? "Plays the background's loop, or lets the picture drift. Both hold still under Reduce motion, Low power and the Mac's Low Power Mode, and while the window is hidden. A drift also holds still while the window is not in front or nobody has touched it for half a minute. A loop plays on behind other apps until the window is covered, its display sleeps or the screen locks." : "This background has no motion."}
        checked={motion && canMove} disabled={!canMove} onChange={(e) => run(() => setBackgroundMotion(e.target.checked))} />
    </div>
  );
}

function YourImageRows({ image, onRemoved }: { image: BackgroundImage; onRemoved: () => void }) {
  const run = useApp((s) => s.run);
  const [name, setName] = useState(image.name);
  const rename = () => { if (name.trim() && name.trim() !== image.name) run(() => updateYourBackground(image.id, { name })); else setName(image.name); };
  return (
    <>
      <div className="settings-row" data-setting="background-name">
        <div className="settings-row-main"><span className="settings-row-name">Name</span></div>
        <input className="settings-text" type="text" aria-label="Image name" value={name} maxLength={60}
          onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
      </div>
      <div className="settings-row" data-setting="background-as-is">
        <div className="settings-row-main"><span className="settings-row-name">Show the picture as it is</span></div>
        <input type="checkbox" role="switch" className="switch" aria-label="Show the picture as it is"
          title="Its own pixels, with no dither. It still softens under the greeting until the words read, and around the prompter."
          checked={image.asIs} onChange={(e) => run(() => updateYourBackground(image.id, { asIs: e.target.checked }))} />
      </div>
      {!image.asIs && (
        <div className="settings-row" data-setting="background-treatment">
          <div className="settings-row-main"><span className="settings-row-name">Print</span></div>
          <fieldset className="settings-tabs" aria-label="Print"
            title={image.loop ? "A video is printed in its own colours, or shown as it is." : undefined}>
            {TREATMENTS.filter((t) => !image.loop || t.effect === "dither-color").map((t) => (
              <label key={t.effect} className="settings-tab" data-selected={image.effect === t.effect || undefined}>
                <input type="radio" name="settings-background-print" value={t.effect} checked={image.effect === t.effect}
                  onChange={() => run(() => updateYourBackground(image.id, { effect: t.effect }))} />
                {t.label}
              </label>
            ))}
          </fieldset>
        </div>
      )}
      <div className="settings-row" data-setting="background-remove">
        <div className="settings-row-main"><span className="settings-row-name">Remove {image.name}</span></div>
        <button type="button" className="btn-quiet danger" title="Deletes Realm's copy. The file you added it from is left where it was."
          onClick={() => run(async () => { await removeYourBackground(image.id); onRemoved(); })}>Remove</button>
      </div>
    </>
  );
}
