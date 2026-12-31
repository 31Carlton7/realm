import { describe, expect, it, beforeEach, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BOOT_SPLASH_LIMIT_MS, armBootSplashLimit, bootColors, dismissBootSplash, dismissBootSplashOncePainted, resetBootSplashForTests } from "./boot-splash";
import { bootColorsCss } from "../../main/boot-colors";
import { REALM_MARK_PATH } from "./components/RealmMark";

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, "../index.html"), "utf8");
const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
const bootSvg = html.slice(html.indexOf('<svg class="boot-mark"'), html.indexOf("</svg>", html.indexOf('<svg class="boot-mark"')));
/** The declarations of one rule in the boot mark's stylesheet, by its exact selector. */
const rule = (selector: string) => style.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`))?.[1] ?? "";

describe("the boot mark's markup", () => {
  /* It exists to cover the window between the frame appearing and Realm having anything in it. Every
     assertion here is about that one job: if the mark needed the bundle, the stylesheet, or a file
     from disk, it would arrive on the far side of the gap it is for and show nothing. */
  it("is in the document before #root, not rendered by React", () => {
    expect(html.indexOf('id="boot"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="boot"')).toBeLessThan(html.indexOf('id="root"'));
  });

  it("fetches nothing — the geometry and the style are both inline", () => {
    const body = html.slice(html.indexOf("<body"));
    // No <img>, no external stylesheet, no url() pointing anywhere. An inline <svg> and an inline
    // <style> are the only two forms that are on screen in the first frame.
    expect(body).not.toMatch(/<img\b/);
    expect(body).toMatch(/<svg class="boot-mark"/);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/);
    expect(style).not.toMatch(/url\(/);
  });

  it("carries no inline script, because the CSP forbids one", () => {
    // `script-src 'self'` — an inline <script> here would be silently blocked, so the dismissal has
    // to come from the bundle (boot-splash.ts) and never from this file.
    expect(html).toMatch(/script-src 'self'/);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/);
  });

  it("drops the sweep under reduced motion but keeps the mark", () => {
    const rm = html.slice(html.indexOf("prefers-reduced-motion"));
    expect(rm).toMatch(/\.boot-shine\s*\{\s*display:\s*none/);
    // The mutant: hiding #boot entirely, which would answer the preference by deleting the content.
    expect(rm.slice(0, 240)).not.toMatch(/#boot\s*\{\s*display:\s*none/);
  });

  it("clips the sweep to the mark, so it is never a band crossing an empty window", () => {
    expect(bootSvg).toMatch(/<g clip-path="url\(#b-shape\)"><rect class="boot-shine"/);
    expect(bootSvg).toMatch(/<clipPath id="b-shape">/);
  });

  it("keeps every clip and gradient the mark references", () => {
    // A rename that drops a definition leaves the sweep clipped to, or filled with, url(#…) pointing
    // at nothing.
    const declared = new Set([...html.matchAll(/<(?:linearGradient|clipPath) id="([^"]+)"/g)].map((m) => m[1]!));
    const used = [...html.matchAll(/(?:fill|clip-path)="url\(#([^)]+)\)"/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThanOrEqual(2); // the sweep's clip, the sweep
    expect(used.filter((id) => !declared.has(id))).toEqual([]);
  });

  /* The boot mark is a copy — it may fetch nothing, so it cannot point at the file — and a copy that
     drifts from the mark is a second logo. render.mjs writes it from resources/icon-src/mark.mjs. */
  it("is the new flat mark in one ink, not the three blue planes", () => {
    const flat = readFileSync(join(here, "../../../../../resources/icon-src/mark-flat.svg"), "utf8");
    // THE MUTANT: the old three-plane mark put back, faces and all.
    expect(bootSvg).toContain(`<path fill="currentColor" fill-rule="evenodd" d="${REALM_MARK_PATH}"/>`);
    expect(flat).toContain(`d="${REALM_MARK_PATH}"`);
    expect(bootSvg).toContain(`<clipPath id="b-shape"><path clip-rule="evenodd" d="${REALM_MARK_PATH}"/>`);
    expect(bootSvg).not.toMatch(/#9cc1ff|#4f8cf5|#2457c4/i);
  });

  it("draws the renderer's realm-mark.svg as the same flat mark, in its own blue", () => {
    const asset = readFileSync(join(here, "assets/realm-mark.svg"), "utf8");
    expect(asset).toContain(`<path fill="#4f8cf5" fill-rule="evenodd" d="${REALM_MARK_PATH}"/>`);
    expect(asset).not.toMatch(/<linearGradient|clip-path|#9cc1ff|#2457c4/);
  });
});

describe("the boot mark's colours", () => {
  /* The ground, the mark's tint and the shimmer are the theme's, handed in by the preload as custom
     properties before the first paint (main/boot-colors.ts). The names on both sides must agree, or
     every launch opens on the material with the mark in its fallback blue. */
  it("reads the ground, the mark and the shimmer from the properties the preload sets", () => {
    const css = bootColorsCss({ ground: "#101112", mark: "#2a2b2c", shine: "#606162" });
    const names = [...css.matchAll(/(--boot-[a-z]+):/g)].map((m) => m[1]);
    expect(names).toEqual(["--boot-ground", "--boot-mark", "--boot-shine"]);
    // THE MUTANTS: #boot painting a fixed ground, or the mark keeping a fixed colour.
    expect(rule("#boot")).toMatch(/background:\s*var\(--boot-ground,\s*transparent\)/);
    expect(rule(".boot-mark")).toMatch(/color:\s*var\(--boot-mark,/);
    expect(rule(".boot-shine-stop")).toMatch(/stop-color:\s*var\(--boot-shine,/);
    expect(bootSvg.match(/<stop class="boot-shine-stop"/g)).toHaveLength(5);
  });

  it("lays the ground from the first frame and holds back only the mark", () => {
    // THE MUTANT: the fade in on #boot itself, which leaves the window's material showing for the
    // first 200ms of every launch before the ground arrives.
    expect(rule("#boot")).not.toMatch(/animation/);
    expect(rule(".boot-mark")).toMatch(/animation: boot-in [\d.]+ms [^;]*\b\d+ms both/);
  });

  it("solves each colour on the theme's page: the ground, the pressed fill over it, the quiet ink over it", () => {
    const tokens: Record<string, string> = { "--page": " #1e1f22", "--fill-3": "rgb(242 243 244 / 0.12)", "--ink-3": "#6c6f75" };
    const painted: string[][] = [];
    const paint = (layers: string[]) => { painted.push(layers); return `#00000${painted.length}`; };
    const colors = bootColors({ getPropertyValue: (name: string) => tokens[name] ?? "" }, paint);
    expect(colors).toEqual({ ground: "#000001", mark: "#000002", shine: "#000003" });
    // THE MUTANT: the mark painted from the page alone, which draws it in the ground's own colour.
    expect(painted).toEqual([["#1e1f22"], ["#1e1f22", "rgb(242 243 244 / 0.12)"], ["#1e1f22", "#6c6f75"]]);
  });

  it("says nothing when the theme has not been applied or there is no canvas", () => {
    expect(bootColors({ getPropertyValue: () => "" }, () => "#000000")).toBeNull();
    expect(bootColors({ getPropertyValue: () => "#111111" }, () => null)).toBeNull();
  });
});

describe("dismissing it", () => {
  beforeEach(() => { resetBootSplashForTests(); vi.useFakeTimers(); document.body.innerHTML = '<div id="boot"></div>'; });
  afterEach(() => vi.useRealTimers());

  it("fades, then REMOVES — a fixed full-window layer left behind is a permanent sheet", () => {
    dismissBootSplash();
    expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(true);
    expect(document.getElementById("boot")).not.toBe(null); // still there, fading
    vi.advanceTimersByTime(400);
    expect(document.getElementById("boot")).toBe(null);
  });

  it("removes on a timer, not on animationend", () => {
    // A window that never composites — occluded, or with the animation cut to 1ms by reduced motion
    // — may not fire `animationend` at all, and the node would stay forever.
    dismissBootSplash();
    document.getElementById("boot")?.dispatchEvent(new Event("animationend"));
    expect(document.getElementById("boot")).not.toBe(null);
    vi.advanceTimersByTime(400);
    expect(document.getElementById("boot")).toBe(null);
  });

  it("is idempotent, and survives a document that never had one", () => {
    document.body.innerHTML = "";
    expect(() => { dismissBootSplash(); dismissBootSplash(); }).not.toThrow();
  });

  it("comes down only once the booted tree has been drawn: the fonts, then a frame, then the next", async () => {
    const frames: FrameRequestCallback[] = [];
    const win = { requestAnimationFrame: (fn: FrameRequestCallback) => { frames.push(fn); return frames.length; } };
    dismissBootSplashOncePainted(document, win);
    await Promise.resolve(); await Promise.resolve();
    const done = () => document.getElementById("boot")?.hasAttribute("data-done");
    // THE MUTANT: taking it down at `booted`, before React's commit has painted the sidebar and panes.
    expect(done()).toBe(false);
    frames.shift()!(0);
    expect(done()).toBe(false);
    frames.shift()!(0);
    expect(done()).toBe(true);
  });

  it("comes down by itself when boot never finishes, and not when the limit is cancelled", () => {
    // THE MUTANT: no limit, which leaves a hung boot behind the mark forever.
    const cancel = armBootSplashLimit();
    vi.advanceTimersByTime(BOOT_SPLASH_LIMIT_MS - 1);
    expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(false);
    vi.advanceTimersByTime(1);
    expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(true);
    cancel();

    resetBootSplashForTests();
    document.body.innerHTML = '<div id="boot"></div>';
    armBootSplashLimit()();
    vi.advanceTimersByTime(BOOT_SPLASH_LIMIT_MS);
    expect(document.getElementById("boot")?.hasAttribute("data-done")).toBe(false);
  });
});
