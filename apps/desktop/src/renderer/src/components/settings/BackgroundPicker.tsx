import { useEffect, useState, type DragEvent } from "react";
import { DEFAULT_BACKGROUND, MINE_PREFIX, type BackgroundEffect, type BackgroundImage, type BackgroundsAdded } from "@realm/contracts";
import { Icon, type Mode } from "@realm/ui";
import { EmptyState } from "../EmptyState";
import { RadioMark } from "../Radio";
import { FoldedList } from "./FoldedList";
import { useApp } from "../../state/store";
import { GALLERY, prefCanMove, type GalleryLook } from "../../panes/session/backdrop-gallery";
import { LOOKS, lookThumbnail, readPalette } from "../../panes/session/hero-backdrop";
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
function Tile({ value, chosen, name, title, moves, onPick, picture, children }: {
  value: string; chosen: boolean; name: string; title?: string; moves?: boolean; onPick: (v: string) => void; picture?: boolean; children: React.ReactNode;
}) {
  return (
    <label className={picture ? "sp-pic" : "backdrop-opt"} data-selected={chosen || undefined} title={title}>
      <input type="radio" name="settings-background" value={value} checked={chosen} onChange={() => onPick(value)}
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
function LookThumb({ look, mode }: { look: GalleryLook; mode: Mode }) {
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

/** The two ways a picture is shown once a chat has begun. Theme tint is Realm 3.0's wallpaper: black
 *  and white, dithered, washed in the theme's ground. Original colours keeps the picture's own. */
const TREATMENT_CHOICES = [
  { original: false, title: "Theme tint", caption: "Black and white, in your theme's colours" },
  { original: true, title: "Original colours", caption: "The picture as it is" },
] as const;

/**
 * Settings ▸ Appearance ▸ Background, the card's body: Off, Shuffle and every look Realm ships, each a
 * tile (picking one is what the next empty session shows, and the one on screen), then how a picture
 * is treated. The person's own pictures, the credits and Motion are rows of their own below it.
 */
export function PicturePicker({ mode }: { mode: Mode }) {
  const pref = useApp((s) => s.background);
  const setBackground = useApp((s) => s.setBackground);
  const original = useApp((s) => s.backgroundOriginal);
  const setBackgroundOriginal = useApp((s) => s.setBackgroundOriginal);
  const run = useApp((s) => s.run);
  const pick = (v: string) => run(() => setBackground(v));
  const chosenLook = GALLERY.find((g) => g.id === pref) ?? null;
  // A generated picture has no maker to name under the grid; Picture credits still says how it was made.
  const credit = chosenLook?.credit.includes("OpenAI image generation") ? "" : chosenLook?.credit;
  const shown = chosenLook ?? GALLERY[0]!;
  const preview = mode === "dark" ? shown.dark : shown.light;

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
      <div className="sp-divide" />
      <div className="sp-sub">Picture treatment
        <span className="sp-info" title="The picture is turned black and white, given a fine dither, then washed in your theme's ground colour so it blends with the app.">
          <Icon name="info" size={14} />
        </span>
      </div>
      <fieldset className="sp-treat" aria-label="Picture treatment">
        {TREATMENT_CHOICES.map((t) => (
          <label key={t.title} className="sp-opt" data-selected={original === t.original || undefined}>
            <input type="radio" name="settings-picture-treatment" checked={original === t.original}
              onChange={() => run(() => setBackgroundOriginal(t.original))} />
            <RadioMark on={original === t.original} />
            <span className="pv" data-tint={!t.original || undefined} style={{ backgroundImage: `url(${preview})` }}>
              {!t.original && <><span className="wash" /><span className="dither" /></>}
              <span className="ui" />
            </span>
            <span className="t">{t.title}</span>
            <span className="c">{t.caption}</span>
          </label>
        ))}
      </fieldset>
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
