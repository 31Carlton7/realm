import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { OPENING_DEADLINE_MS, OPENING_ENV, OPENING_LAYER_OPTIONS, Opening, READY_DEADLINE_MS, RELEASE_DEADLINE_MS, SHOWN_WAIT_MS, firstWindowPlace, openingMotionAsked, openingOn, type HeldWindow, type LayerHandle } from "./first-launch";
import type { OpeningPalette, OpeningSound } from "../renderer/src/opening/types";

const fresh = { packaged: true, quiet: false, scratch: false, env: {}, played: false, homeHasDatabase: false, ranBefore: false };

describe("when the opening plays", () => {
  it("plays on a packaged Realm's first launch", () => {
    expect(openingOn(fresh)).toBe(true);
  });

  it("never plays for someone updating, or once it has played", () => {
    expect(openingOn({ ...fresh, homeHasDatabase: true })).toBe(false);
    expect(openingOn({ ...fresh, ranBefore: true })).toBe(false);
    expect(openingOn({ ...fresh, played: true })).toBe(false);
  });

  it("is off whenever Realm runs unpackaged, quiet or on a scratch home, which every live script does", () => {
    expect(openingOn({ ...fresh, packaged: false })).toBe(false);
    expect(openingOn({ ...fresh, quiet: true })).toBe(false);
    expect(openingOn({ ...fresh, scratch: true })).toBe(false);
    expect(openingOn({ ...fresh, packaged: false, quiet: true, scratch: true, env: { [OPENING_ENV]: "0" } })).toBe(false);
  });

  it("plays there only when the run's own script asks, and still only once", () => {
    const asked = { ...fresh, packaged: false, quiet: true, scratch: true, env: { [OPENING_ENV]: "1" } };
    expect(openingOn(asked)).toBe(true);
    expect(openingOn({ ...asked, played: true })).toBe(false);
  });

  it("is decided in main from the quiet and scratch switches and both homes, before the server makes a database", () => {
    const main = readFileSync(join(__dirname, "index.ts"), "utf8");
    const call = /const openingPlays = openingOn\(\{([\s\S]*?)\}\);/.exec(main)?.[1] ?? "";
    expect(call).toContain("packaged: app.isPackaged");
    expect(call).toMatch(/\bquiet\b/);
    expect(call).toContain("scratch: liveScratch(");
    expect(call).toContain("env: process.env");
    expect(call).toContain("PLAYED_FILE");
    expect(call).toContain('"realm.db"');
    // At load, not in whenReady after the server has started.
    expect(main.indexOf("const openingPlays")).toBeLessThan(main.indexOf("app.whenReady()"));
  });

  it("lets a check set the layer's motion only when it has asked for the opening", () => {
    expect(openingMotionAsked({ REALM_OPENING_MOTION: "full" })).toEqual({});
    expect(openingMotionAsked({ [OPENING_ENV]: "1", REALM_OPENING_MOTION: "full" })).toEqual({ reduced: "0" });
    expect(openingMotionAsked({ [OPENING_ENV]: "1", REALM_OPENING_MOTION: "reduced" })).toEqual({ reduced: "1" });
    expect(openingMotionAsked({ [OPENING_ENV]: "1" })).toEqual({});
  });

  it("opens a layer that is see-through, frameless and allowed to sound with no gesture behind it", () => {
    expect(OPENING_LAYER_OPTIONS).toMatchObject({ transparent: true, frame: false, show: false, hasShadow: false });
    expect(readFileSync(join(__dirname, "index.ts"), "utf8")).toContain('autoplayPolicy: "no-user-gesture-required"');
  });
});

function fakes({ loads = true } = {}) {
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const layers: (LayerHandle & { sent: [string, unknown][]; destroyed: boolean; through: boolean; sound: OpeningSound | null; up(): void })[] = [];
  const markPlayed = vi.fn();
  const opening = new Opening({
    openLayer: (sound) => {
      let up!: () => void;
      const loaded = new Promise<void>((r) => { up = r; });
      if (loads) up();
      const l = { sent: [] as [string, unknown][], destroyed: false, through: false, sound, loaded, up,
        send(c: string, p?: unknown) { l.sent.push([c, p]); }, passThrough() { l.through = true; }, destroy() { l.destroyed = true; } };
      layers.push(l);
      return l;
    },
    setTimer: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
    clearTimer: (t) => { (t as { live: boolean }).live = false; },
    markPlayed,
    log: () => {},
  });
  const win = (): HeldWindow & { sent: [string, unknown][]; shows: number } => {
    const w = { sent: [] as [string, unknown][], shows: 0, send(c: string, p?: unknown) { w.sent.push([c, p]); }, show() { w.shows++; }, rect: () => ({ x: 10, y: 20, w: 800, h: 600 }) };
    return w;
  };
  /** Fire the live timer that was armed last. */
  const fire = () => { const t = timers.filter((x) => x.live).at(-1)!; t.live = false; t.fn(); return t.ms; };
  const armed = () => timers.filter((x) => x.live).map((t) => t.ms);
  return { opening, layers, timers, markPlayed, win, fire, armed };
}
const palette: OpeningPalette = { ground: [0.1, 0.1, 0.1], ink: [0.9, 0.9, 0.9], accent: [0.2, 0.5, 1], dark: true };
const sound: OpeningSound = { theme: "realm", mode: "dark", volume: 0.5, reduced: false };
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("a first launch's window", () => {
  const size = { width: 1400, height: 900, minWidth: 900, minHeight: 600 };
  it("opens centred in the work area, which is where the mark gathers", () => {
    expect(firstWindowPlace({ x: 0, y: 25, width: 1920, height: 985 }, size)).toEqual({ x: 260, y: 68, width: 1400, height: 900 });
  });
  it("keeps clear of the menu bar and the Dock on a small display, and never goes under its least size", () => {
    expect(firstWindowPlace({ x: 0, y: 33, width: 1440, height: 797 }, size)).toEqual({ x: 24, y: 57, width: 1392, height: 749 });
    expect(firstWindowPlace({ x: 0, y: 0, width: 800, height: 500 }, size)).toMatchObject({ width: 900, height: 600 });
  });
});

describe("the opening's course", () => {
  it("opens the layer at launch, tells it the window's rectangle once its wall is drawn, and hands over", async () => {
    const { opening, layers, win, markPlayed } = fakes();
    opening.start();
    expect(layers).toHaveLength(1);
    const w = win();
    opening.drawn(w, palette, sound);
    await flush();
    expect(layers[0]!.sent).toContainEqual(["opening:ready", { rect: { x: 10, y: 20, w: 800, h: 600 }, palette }]);
    expect(w.shows).toBe(0);
    opening.handover();
    expect(w.sent).toContainEqual(["opening:handed", { skipped: false }]);
    expect(w.shows).toBe(1);
    expect(markPlayed).toHaveBeenCalled();
    opening.shown();
    expect(layers[0]!.through).toBe(true);
    expect(layers[0]!.sent).toContainEqual(["opening:release", { skipped: false }]);
    expect(layers[0]!.destroyed).toBe(false);
    opening.finished();
    expect(layers[0]!.destroyed).toBe(true);
    expect(opening.active).toBe(false);
  });

  it("does not hand over before the window is ready", () => {
    const { opening, win } = fakes();
    opening.start();
    opening.handover();
    const w = win();
    expect(w.shows).toBe(0);
  });

  it("jumps to the button on a skip once the window is ready", () => {
    const { opening, layers, win, markPlayed } = fakes();
    opening.start();
    const w = win();
    opening.drawn(w, palette, sound);
    opening.skip();
    expect(w.sent).toContainEqual(["opening:handed", { skipped: true }]);
    expect(w.shows).toBe(1);
    expect(markPlayed).toHaveBeenCalled();
    opening.shown();
    expect(layers[0]!.sent).toContainEqual(["opening:release", { skipped: true }]);
  });

  it("does not count as played when it goes before handing over, so a crash halfway plays it again", () => {
    const { opening, markPlayed } = fakes();
    opening.start();
    opening.close("the layer's page went away");
    expect(markPlayed).not.toHaveBeenCalled();
  });

  it("closes on its deadline if the window never becomes ready", () => {
    const { opening, layers, fire } = fakes();
    opening.start();
    expect(fire()).toBe(OPENING_DEADLINE_MS);
    expect(layers[0]!.destroyed).toBe(true);
  });

  it("closes on its deadline after the window is ready, whatever the page does, and shows the window", async () => {
    const { opening, layers, win, fire } = fakes();
    opening.start();
    const w = win();
    opening.drawn(w, palette, sound);
    await flush();
    expect(fire()).toBe(READY_DEADLINE_MS);
    expect(layers[0]!.destroyed).toBe(true);
    expect(w.sent).toContainEqual(["opening:handed", { skipped: true }]);
    expect(w.shows).toBe(1);
    expect(opening.active).toBe(false);
  });

  it("counts the show's deadline from its page being up, not from when a slow page was asked for", async () => {
    const { opening, win, armed, layers } = fakes({ loads: false });
    const w = win();
    opening.replay(w);
    opening.drawn(w, palette, sound);
    await flush();
    expect(armed()).toEqual([OPENING_DEADLINE_MS]);
    layers[0]!.up();
    await flush();
    expect(armed()).toEqual([READY_DEADLINE_MS]);
  });

  it("does not start the show over for a page that comes up after a skip", async () => {
    const { opening, win, armed, layers } = fakes({ loads: false });
    const w = win();
    opening.replay(w);
    opening.drawn(w, palette, sound);
    opening.skip();
    layers[0]!.up();
    await flush();
    expect(armed()).toEqual([SHOWN_WAIT_MS]);
    expect(layers[0]!.sent).toEqual([]);
  });

  it("lets the layer go if the window never says its wall is up, and ends if the layer never finishes", () => {
    const { opening, layers, win, fire } = fakes();
    opening.start();
    opening.drawn(win(), palette, sound);
    opening.handover();
    expect(fire()).toBe(SHOWN_WAIT_MS);
    expect(layers[0]!.sent.map(([c]) => c)).toContain("opening:release");
    expect(fire()).toBe(RELEASE_DEADLINE_MS);
    expect(layers[0]!.destroyed).toBe(true);
  });

  it.each(["the layer's page went away", "the layer's page did not load", "the displays changed", "a maintenance notice", "start-up failed"])(
    "goes at once when %s, and the window shows its last frame when it is ready", (why) => {
      const { opening, layers, win, armed, markPlayed } = fakes();
      opening.start();
      opening.close(why);
      expect(layers[0]!.destroyed).toBe(true);
      expect(armed()).toEqual([]);
      const w = win();
      opening.drawn(w, palette, sound);
      expect(w.sent).toContainEqual(["opening:handed", { skipped: true }]);
      expect(w.shows).toBe(1);
      expect(layers).toHaveLength(1);
      expect(opening.active).toBe(false);
      expect(markPlayed).not.toHaveBeenCalled();
    });

  it("goes at once mid-show and shows the window that was waiting", () => {
    const { opening, layers, win } = fakes();
    opening.start();
    const w = win();
    opening.drawn(w, palette, sound);
    opening.close("the layer's page went away");
    expect(layers[0]!.destroyed).toBe(true);
    expect(w.shows).toBe(1);
    expect(w.sent).toContainEqual(["opening:handed", { skipped: true }]);
  });

  it("closes when the layer gives up before the window is ready", () => {
    const { opening, layers } = fakes();
    opening.start();
    opening.skip();
    expect(layers[0]!.destroyed).toBe(true);
  });

  it("plays again from Help over the window in front: drawn unseen first, then the layer with that window's sound", async () => {
    const { opening, layers, win } = fakes();
    const w = win();
    opening.replay(w);
    expect(w.sent).toEqual([["opening:replay", undefined]]);
    expect(layers).toHaveLength(0);
    opening.drawn(w, palette, { ...sound, volume: 0 });
    expect(layers).toHaveLength(1);
    expect(layers[0]!.sound).toEqual({ ...sound, volume: 0 });
    await flush();
    expect(layers[0]!.sent[0]![0]).toBe("opening:ready");
    opening.handover();
    expect(w.sent).toContainEqual(["opening:handed", { skipped: false }]);
  });

  it("plays once at a time", () => {
    const { opening, layers, win } = fakes();
    opening.start();
    opening.start();
    opening.replay(win());
    expect(layers).toHaveLength(1);
  });
});
