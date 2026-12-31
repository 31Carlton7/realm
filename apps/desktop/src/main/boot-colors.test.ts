// @vitest-environment node
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_BOOT_COLORS, bootColorsArgument, bootColorsCss, parseBootColors, type BootColors } from "./boot-colors";
import { bootColorsFor, registerBootColors, savedBootColors } from "./boot-color-store";

const WINDOW = { id: "window" }, PANEL = { id: "panel" };
const ATOMIZE: BootColors = { ground: "#14161a", mark: "#2f3135", shine: "#686b71" };
const ONE_LIGHT: BootColors = { ground: "#fafafa", mark: "#e2e2e3", shine: "#9a9b9d" };

function wired(saved: string | null = null) {
  const files = new Map<string, string>();
  if (saved !== null) files.set("/ud/boot-colors.json", saved);
  let handler: ((e: { sender: unknown }, ...a: unknown[]) => void) | undefined;
  const writes: string[] = [];
  registerBootColors({
    on: (c, fn) => { if (c === "boot-colors:set") handler = fn; }, fromWindow: (sender) => sender === WINDOW, dir: "/ud",
    read: (p) => { const f = files.get(p); if (f === undefined) throw new Error("ENOENT"); return f; },
    write: (p, d) => { files.set(p, d); writes.push(d); },
  });
  return {
    writes,
    saved: () => savedBootColors("/ud", (p) => { const f = files.get(p); if (f === undefined) throw new Error("ENOENT"); return f; }),
    set: (v: unknown, sender: unknown = WINDOW) => handler!({ sender }, v),
  };
}

describe("the boot mark's kept colours", () => {
  /* The next launch's first frame is drawn from what is kept here: THE MUTANT is a handler that never
     writes, which opens every launch on Realm's own theme instead of the person's. */
  it("keeps what a window's theme resolved to, for the next window", () => {
    const { set, saved } = wired();
    set(ATOMIZE);
    expect(saved()).toEqual(ATOMIZE);
    set(ONE_LIGHT);
    expect(saved()).toEqual(ONE_LIGHT);
  });

  it("writes only when the colours change, since every theme input sends them again", () => {
    const { set, writes } = wired(JSON.stringify(ATOMIZE));
    set(ATOMIZE);
    expect(writes).toHaveLength(0);
    set(ONE_LIGHT);
    set(ONE_LIGHT);
    expect(writes).toHaveLength(1);
  });

  it("takes them only from a window with panes, and only as three opaque hex colours", () => {
    const { set, writes } = wired();
    // The quick chat panel stands on the desktop; its colours would lay a ground under the next window.
    set(ATOMIZE, PANEL);
    set({ ground: "oklch(.2 0 0)", mark: "#2f3135", shine: "#686b71" });
    set({ ...ATOMIZE, ground: "#14161a80" });
    set({ ground: "#14161a", mark: "#2f3135" });
    set("#14161a");
    expect(writes).toEqual([]);
  });

  it("reads nothing from a record that is missing, unreadable or wrong", () => {
    expect(savedBootColors("/ud", () => { throw new Error("ENOENT"); })).toBeNull();
    expect(savedBootColors("/ud", () => "{not json")).toBeNull();
    expect(savedBootColors("/ud", () => JSON.stringify({ ground: "red", mark: "#000000", shine: "#000000" }))).toBeNull();
  });
});

describe("handing them to a window", () => {
  it("goes over the command line and back unchanged", () => {
    const arg = bootColorsArgument(ATOMIZE);
    expect(arg).toBe("--realm-boot=#14161a,#2f3135,#686b71");
    expect(parseBootColors(arg.slice("--realm-boot=".length))).toEqual(ATOMIZE);
  });

  it("refuses an argument that is not exactly three colours, so nothing else reaches the page's CSS", () => {
    expect(parseBootColors(undefined)).toBeNull();
    expect(parseBootColors("#14161a,#2f3135")).toBeNull();
    expect(parseBootColors("#14161a,#2f3135,#686b71,#000000")).toBeNull();
    expect(parseBootColors("#14161a,#2f3135,red;} body{display:none")).toBeNull();
  });

  it("sets the three properties index.html's boot mark reads", () => {
    expect(bootColorsCss(ATOMIZE)).toBe(":root { --boot-ground: #14161a; --boot-mark: #2f3135; --boot-shine: #686b71; }");
  });
});

describe("a window opened before any has painted", () => {
  /* THE MUTANT: no colours when none are kept, which opens a first launch on the bare window with the
     sidebar and panes arriving one at a time on it. */
  it("stands on Realm's own theme in the appearance it opens in", () => {
    const none = () => { throw new Error("ENOENT"); };
    expect(bootColorsFor("/ud", true, none)).toEqual(DEFAULT_BOOT_COLORS.dark);
    expect(bootColorsFor("/ud", false, none)).toEqual(DEFAULT_BOOT_COLORS.light);
    expect(bootColorsFor("/ud", false, () => JSON.stringify(ATOMIZE))).toEqual(ATOMIZE);
  });

  it("takes its ground and shimmer from Realm's own page and quiet ink", () => {
    const css = readFileSync(join(__dirname, "../renderer/src/theme/tokens/colour.css"), "utf8");
    const light = css.indexOf(':root[data-mode="light"]');
    const token = (from: number, name: string) => css.slice(from).match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`))?.[1];
    expect(DEFAULT_BOOT_COLORS.dark).toMatchObject({ ground: token(0, "--page"), shine: token(0, "--ink-3") });
    expect(DEFAULT_BOOT_COLORS.light).toMatchObject({ ground: token(light, "--page"), shine: token(light, "--ink-3") });
  });
});
