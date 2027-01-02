import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useApp } from "../state/store";
import { useResolvedMode, type ThemePref } from "../theme/useTheme";
import { GALLERY } from "../panes/session/backdrop-gallery";
import { SessionBackdrop } from "../panes/session/HeroBackdrop";
import { AppIconPicker, canChooseAppIcon, useAppIcon } from "./settings/AppIconPicker";
import { LookThumb } from "./settings/BackgroundPicker";
import { RadioMark } from "./Radio";
import { ms } from "./edge-blur";

export const THEME_CHOICES: Record<ThemePref, string> = { system: "Match the Mac", light: "Light", dark: "Dark" };

/** The short row Make it yours offers. The whole gallery stays in Settings ▸ Appearance. */
export const SETUP_LOOKS = ["wave", "sky-and-cliffs", "monet", "aurora", "synth-coast"] as const;

/** How long a repaint may hold the old frame while the new picture is drawn. */
const DRAW_WAIT_MS = 400;
const wait = (duration: number) => new Promise((r) => setTimeout(r, duration));

/**
 * Applies a look so the change washes across the window from the choice that made it: the old
 * window is held as a picture and the new one opens out from the pick over it. Under Reduce motion
 * the two cross-fade, and where the renderer has no view transitions the change is a cut.
 */
export async function washTo(origin: Element | null, apply: () => Promise<unknown>, look?: string): Promise<void> {
  const doc = document as Document & { startViewTransition?: (update: () => Promise<void>) => { ready: Promise<void>; finished: Promise<void> } };
  if (!doc.startViewTransition) { await apply(); return; }
  const root = document.documentElement;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const box = origin?.getBoundingClientRect();
  const x = box ? box.left + box.width / 2 : window.innerWidth / 2;
  const y = box ? box.top + box.height / 2 : window.innerHeight / 2;
  root.dataset.wash = reduce ? "fade" : "open";
  let applied: Promise<unknown> = Promise.resolve();
  const transition = doc.startViewTransition(async () => {
    flushSync(() => { applied = apply(); });
    applied.catch(() => {});
    await wait(0);
    // A new picture is drawn once its file is decoded: hold the old frame until it is, briefly.
    const until = performance.now() + DRAW_WAIT_MS;
    while (look && performance.now() < until && !document.querySelector(`.ob-backdrop .hero-backdrop:is([data-look="${look}"], [data-look^="${look}~"])`)) await wait(16);
    await wait(32);
  });
  if (!reduce) {
    void transition.ready.then(() => {
      const css = getComputedStyle(root);
      const reach = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
      root.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${reach}px at ${x}px ${y}px)`] }, {
        duration: ms(css.getPropertyValue("--dur-wallpaper")) || 420,
        easing: css.getPropertyValue("--ease-out").trim() || "ease-out",
        pseudoElement: "::view-transition-new(root)",
      });
    }, () => {});
  }
  await transition.finished.catch(() => {});
  delete root.dataset.wash;
  // The look is on screen either way; a setting that could not be saved is the caller's to report.
  await applied;
}

/** The picture behind the panel on Make it yours and after: the background picked, as a new session
 *  will print it. */
export function SetupBackdrop() {
  return <div className="ob-backdrop" aria-hidden="true"><SessionBackdrop sessionId="setup" hero /></div>;
}

/**
 * Make it yours: Match the Mac, Light or Dark, and a short row of backgrounds. Each pick is written
 * at once to the settings it names and repaints the window behind the panel.
 */
export function MakeItYours() {
  const appIcon = useAppIcon();
  const theme = useApp((s) => s.themePref);
  const setTheme = useApp((s) => s.setThemePref);
  const background = useApp((s) => s.background);
  const setBackground = useApp((s) => s.setBackground);
  const run = useApp((s) => s.run);
  const mode = useResolvedMode(theme);
  // The row, with the background Realm already had if it is another one. Kept as the step opened it.
  const [looks] = useState(() => GALLERY.filter((g) => (SETUP_LOOKS as readonly string[]).includes(g.id) || g.id === background));
  const busy = useRef(false);

  // Decode the row's pictures now, so a pick repaints without waiting on a file.
  useEffect(() => {
    for (const g of looks) for (const src of [g.light, g.dark]) {
      const image = new Image();
      image.src = src;
      void image.decode?.().catch(() => {});
    }
  }, [looks]);

  const repaint = (origin: Element, apply: () => Promise<unknown>, look?: string) => {
    if (busy.current) { run(apply); return; }
    busy.current = true;
    run(() => washTo(origin, apply, look).finally(() => { busy.current = false; }));
  };

  return <>
    <fieldset className="theme-choices" aria-label="Appearance">
      {(Object.keys(THEME_CHOICES) as ThemePref[]).map((pref) => (
        <label key={pref} className="ob-choice theme-choice">
          <input type="radio" name="appearance" checked={theme === pref}
            onChange={(e) => repaint(e.currentTarget.parentElement!, () => setTheme(pref))} />
          <span className={`theme-preview ${pref}`} aria-hidden="true">
            <span className="mini-rail"><i /><i /><i /></span>
            <span className="mini-side"><i /><i /><i /></span>
            <span className="mini-main"><i /><i /><b /></span>
          </span>
          <span>{THEME_CHOICES[pref]}</span><RadioMark on={theme === pref} />
        </label>
      ))}
    </fieldset>
    <fieldset className="look-choices" aria-label="Background">
      <label className="look-choice">
        <input type="radio" name="setup-background" value="off" checked={background === "off"} aria-label="No background"
          onChange={(e) => repaint(e.currentTarget.parentElement!, () => setBackground("off"))} />
        <span className="look-thumb look-off">None</span>
      </label>
      {looks.map((g) => (
        <label key={g.id} className="look-choice" title={g.name}>
          <input type="radio" name="setup-background" value={g.id} checked={background === g.id} aria-label={g.name}
            onChange={(e) => repaint(e.currentTarget.parentElement!, () => setBackground(g.id), g.id)} />
          <span className="look-thumb"><LookThumb look={g} mode={mode} /></span>
        </label>
      ))}
    </fieldset>
    {canChooseAppIcon() && <div className="setup-icons">
      <span>Dock icon</span>
      <AppIconPicker {...appIcon} />
    </div>}
  </>;
}
