import { DEFAULT_NOTIFICATION_SOUND_VOLUME } from "@realm/contracts";
import { DEFAULT_SELECTION, applyTheme, paletteFor, type Mode, type ThemeName } from "@realm/ui";
import "../theme/tokens/index.css";
import "./opening.css";
import { readPalette } from "../panes/session/hero-backdrop";
import { playOpeningSound, renderOpeningSound, wavBytes, type SoundHandle } from "./sound";
import { createStage, type OpeningStage } from "./stage";
import { OPENING, SKIP_TO, stillHandoverAt, timelineAt } from "./timeline";
import type { OpeningPalette, OpeningRect } from "./types";

/**
 * The see-through layer's page (main/first-launch.ts): it paints before Realm's server is up, so it
 * needs no store, only the theme's tokens, the timeline and the stage. Main tells it the window's
 * rectangle once the window's wall is drawn (`onReady`), hears when the burst has ended (`handover`),
 * and tells it when the window is showing (`onRelease`).
 *
 * `?capture` is the clip's: nothing plays by the clock, and `window.__opening` draws the frame it is
 * asked for.
 */
const params = new URLSearchParams(location.search);
const capture = params.has("capture");
const root = document.documentElement;
const mode: Mode = (params.get("mode") as Mode | null) ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
applyTheme({ space: "", mode, theme: (params.get("theme") as ThemeName | null) ?? paletteFor(DEFAULT_SELECTION, mode) }, root);
const reduced = params.has("reduced") ? params.get("reduced") === "1" : matchMedia("(prefers-reduced-motion: reduce)").matches;
const volume = params.has("volume") ? Number(params.get("volume")) : DEFAULT_NOTIFICATION_SOUND_VOLUME;
/** Where Realm's window will open, on a first launch, so the mark gathers in its middle. */
const [x, y, w, h] = (params.get("window") ?? "").split(",").map(Number);
const expected: OpeningRect | null = w && h ? { x: x!, y: y!, w, h } : null;
const api = window.realm?.opening;

async function start() {
  const host = document.getElementById("opening")!;
  if (capture) {
    // Made at the first `ready`, after the clip has set the page's size and pixel ratio.
    let stage: OpeningStage | null = null;
    Object.assign(window, {
      __opening: {
        ready: async (rect: OpeningRect, palette: OpeningPalette) => {
          stage ??= await createStage(host, palette.accent);
          stage.setAccent(palette.accent);
          return stage.ready(rect, palette, 0);
        },
        render: (t: number) => { stage!.render(t, t); },
        renderStill: (t: number, readyAt: number) => { stage!.renderStill(t, readyAt); },
        palette: () => readPalette(root),
        sound: async (v: number) => {
          const bytes = wavBytes(await renderOpeningSound(v));
          let text = "";
          for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return btoa(text);
        },
        releasedAt: (alpha: number) => stage!.releasedAt(alpha),
      },
    });
    document.body.dataset.ready = "";
    return;
  }
  const stage = await createStage(host, readPalette(root).accent, expected);

  const t0 = performance.now();
  // A skip before Realm is ready lands the clock on the held mark.
  let offset = 0;
  let readyAt: number | null = null;
  let skipPending = false;
  let handed = false;
  let released = false;
  let audio: AudioContext | null = null;
  let sound: SoundHandle | null = null;
  if (!reduced && volume > 0) {
    try { audio = new AudioContext(); sound = playOpeningSound(audio, audio.currentTime, volume); } catch { audio = null; }
  }
  const elapsed = () => performance.now() - t0 + offset;
  /** Where the show is, for a check to read (first-launch-live.mjs). */
  const seen = { t: 0, grains: 0, readyAt: null as number | null, handedAt: null as number | null, skipped: false, reduced, sound: sound !== null, rect: null as OpeningRect | null };
  Object.assign(window, { __openingState: seen });
  const tick = () => {
    if (released) return;
    const e = elapsed();
    if (reduced) {
      seen.t = e;
      seen.grains = stage.renderStill(e, readyAt).count;
      if (!handed && readyAt !== null && e >= stillHandoverAt(readyAt)) { handed = true; api?.handover(); }
    } else {
      const t = timelineAt(e, readyAt);
      if (sound && audio && t >= OPENING.hold && sound.endsAt() === null && readyAt !== null) sound.burst(audio.currentTime);
      seen.t = t;
      seen.grains = stage.render(t, e).count;
      if (!handed && t >= OPENING.burst) { handed = true; seen.handedAt = t; api?.handover(); }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  api?.onReady(({ rect, palette }) => {
    void stage.ready(rect, palette, timelineAt(elapsed(), null)).then(() => {
      readyAt = elapsed();
      seen.readyAt = readyAt;
      seen.rect = rect;
      if (skipPending) { seen.skipped = true; api?.skip(); }
    });
  });
  api?.onRelease(({ skipped }) => {
    released = true;
    if (skipped && audio) sound?.stop(audio.currentTime, 0.15);
    void stage.release(skipped ? 150 : 600).then(async () => {
      const left = sound && audio ? (sound.endsAt() ?? audio.currentTime) - audio.currentTime : 0;
      if (left > 0) await new Promise((r) => setTimeout(r, left * 1000));
      api?.finished();
    });
  });
  // Any key or click jumps to the button: at once when Realm is ready, else to the held mark, which
  // hands over the moment it is.
  const skip = () => {
    if (handed || released) return;
    if (readyAt !== null) { handed = true; seen.skipped = true; api?.skip(); return; }
    skipPending = true;
    offset = Math.max(offset, SKIP_TO - (performance.now() - t0));
  };
  addEventListener("keydown", (e) => { e.preventDefault(); skip(); });
  addEventListener("pointerdown", skip);
}

void start().catch((e) => {
  // A layer that cannot draw is not shown: main closes it, and the window opens as it always has.
  console.error("[opening]", e);
  api?.skip();
});
