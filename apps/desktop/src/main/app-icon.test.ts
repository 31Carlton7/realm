import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it, vi } from "vitest";
import { APP_ICON_IDS, AppIconStore, isIconPng, registerAppIcon, type IconFs } from "./app-icon";
import { decodeRgbaPng as rgbaPng, hex } from "./png.test-util";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

function memFs(): IconFs & { files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  return {
    files,
    read: (p) => { const f = files.get(p); if (!f) throw new Error("ENOENT"); return f; },
    write: (p, d) => { files.set(p, Buffer.from(d)); },
    remove: (p) => { files.delete(p); },
  };
}

function wired(dock = { setIcon: vi.fn() }) {
  const fs = memFs();
  const store = new AppIconStore("/ud", fs);
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  registerAppIcon({ handle: (c, fn) => handlers.set(c, fn), store, dock });
  return { fs, store, dock, get: () => handlers.get("app-icon:get")!(null), set: (...a: unknown[]) => handlers.get("app-icon:set")!(null, ...a) };
}

describe("app icon", () => {
  it("puts a chosen icon on the Dock and brings it back at the next launch", () => {
    const { fs, dock, get, set } = wired();
    expect(get()).toBe("default");
    expect(set("ocean", PNG)).toBe(true);
    expect(dock.setIcon).toHaveBeenCalledWith(PNG);
    // A fresh store over the same disk is the next launch.
    const next = new AppIconStore("/ud", fs);
    expect(next.current()).toBe("ocean");
    const current = Buffer.from([...PNG, 4]);
    expect(next.saved({ ocean: current.toString("base64") })).toEqual(current);
    expect(fs.read(join("/ud", "app-icon.png"))).toEqual(current);
    expect(next.current()).toBe("ocean");
  });

  it("remembers the default by forgetting, so the next launch leaves the bundle icon alone", () => {
    const { fs, store, dock, set } = wired();
    set("clay", PNG);
    expect(set("default", PNG)).toBe(true);
    // The running Dock tile still changes now — it only reverts to the bundle's on relaunch.
    expect(dock.setIcon).toHaveBeenLastCalledWith(PNG);
    expect(store.current()).toBe("default");
    expect(store.saved({})).toBeNull();
    expect(fs.files.size).toBe(0);
  });

  it("refuses what did not come from the picker: an unknown id, or bytes that are not a PNG", () => {
    const { dock, store, set } = wired();
    expect(set("../../evil", PNG)).toBe(false);
    expect(set("ocean", new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]))).toBe(false);
    expect(set("ocean", "not bytes")).toBe(false);
    expect(set("ocean", new Uint8Array(3 * 1024 * 1024).fill(0x89))).toBe(false);
    expect(dock.setIcon).not.toHaveBeenCalled();
    expect(store.current()).toBe("default");
  });

  it("reads a damaged record as the default rather than failing the launch", () => {
    const fs = memFs();
    fs.files.set("/ud/app-icon.json", Buffer.from("{not json"));
    expect(new AppIconStore("/ud", fs).current()).toBe("default");
    fs.files.set("/ud/app-icon.json", Buffer.from(JSON.stringify({ id: "neon" })));
    expect(new AppIconStore("/ud", fs).saved({})).toBeNull();
  });

  it("works with no Dock at all (not a Mac) — the choice is still kept", () => {
    const fs = memFs();
    const store = new AppIconStore("/ud", fs);
    let set: ((e: unknown, ...a: unknown[]) => unknown) | undefined;
    registerAppIcon({ handle: (c, fn) => { if (c === "app-icon:set") set = fn; }, store, dock: null });
    expect(set!(null, "mint", PNG)).toBe(true);
    expect(store.current()).toBe("mint");
  });

  it("isIconPng checks the signature, not just the type", () => {
    expect(isIconPng(PNG)).toBe(true);
    expect(isIconPng(PNG.slice(0, 8))).toBe(false);
  });

  /* The ids live in two places — main refuses anything outside APP_ICON_IDS, the picker offers
     APP_ICONS — and the pictures in a third. Read as files so this test does not import renderer code
     into the main project. */
  it("every id main accepts has a picture and a tile, and every tile is an id main accepts", () => {
    const assets = join(__dirname, "../renderer/src/assets/app-icons");
    const files = readdirSync(assets).filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, "")).sort();
    expect(files).toEqual([...APP_ICON_IDS].sort());
    const picker = readFileSync(join(__dirname, "../renderer/src/components/settings/AppIconPicker.tsx"), "utf8");
    const tiles = [...picker.matchAll(/\{ id: "([a-z]+)"/g)].map((m) => m[1]);
    expect(tiles).toEqual([...APP_ICON_IDS]);
  });

  /* The body is Apple's continuous corner at the radius macOS 27 draws every app icon with (measured by
     resources/icon-src/shape.swift, whose printout of SwiftUI's own path is stored beside it). A
     superellipse or a circular radius looks close on paper, and macOS answers an icon whose body is
     not its own shape by shrinking it onto a grey plate — which is what the previous one got. */
  it("draws the icon body as Apple's own continuous-corner path on the macOS grid", async () => {
    const src = join(__dirname, "../../../../resources/icon-src");
    const { bodyPath } = (await import(join(src, "icons.mjs"))) as { bodyPath: () => string };
    const apple = JSON.parse(readFileSync(join(src, "apple-icon-body.json"), "utf8")) as { radius: number; d: string };
    // Every point of both outlines — where each corner leaves its edge, and each cubic's controls and
    // end. SwiftUI's starts half way down the right edge, a point on a straight line that this one has
    // no need of, so that one is dropped.
    const points = (d: string) => {
      const n = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
      return Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i]!, n[2 * i + 1]!] as const);
    };
    const sorted = (ps: (readonly [number, number])[]) => [...ps].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const mine = sorted(points(bodyPath())), theirs = sorted(points(apple.d).slice(1));
    expect(mine).toHaveLength(40);
    expect(theirs).toHaveLength(40);
    mine.forEach((p, i) => expect(Math.hypot(p[0] - theirs[i]![0], p[1] - theirs[i]![1]), `point ${i}`).toBeLessThan(0.01));
  });

  const iconSource = join(__dirname, "../../../../resources/icon-src/icons.mjs");
  type Drawing = { id: string; major?: number; ink: string; ground: string };

  it("adds a distinct Dock icon for every desktop major starting at 4", async () => {
    const { ICONS } = await import(iconSource) as { ICONS: Drawing[] };
    const { version } = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf8")) as { version: string };
    const major = Number(version.split(".")[0]);
    for (let release = 4; release <= major; release++) {
      expect(ICONS.some((icon) => icon.major === release), `Add a Dock icon for Realm ${release}`).toBe(true);
    }
    const pictures = ICONS.map(({ id }) => readFileSync(join(__dirname, "../renderer/src/assets/app-icons", `${id}.png`), "base64"));
    expect(new Set(pictures).size).toBe(ICONS.length);
  });

  it("renders the same single-colour silhouette with an open doorway on every Dock tile", async () => {
    const { ICONS, iconSvg } = await import(iconSource) as { ICONS: Drawing[]; iconSvg: (tile: Drawing) => string };
    expect(ICONS.map(({ id }) => id)).toEqual([...APP_ICON_IDS]);
    for (const tile of ICONS) {
      const { id, ink, ground } = tile;
      const svg = iconSvg(tile);
      expect(svg, id).not.toMatch(/gradient|filter|stroke|shadow|opacity/i);
      expect(svg.match(/<path /g), id).toHaveLength(2);
      const icon = rgbaPng(readFileSync(join(__dirname, "../renderer/src/assets/app-icons", `${id}.png`)));
      expect([icon.width, icon.height], id).toEqual([256, 256]);
      for (const [x, y] of [[128, 96], [110, 156], [163, 81], [170, 149]] as const) {
        expect(hex(icon.pixel(x, y)), id).toBe(ink);
      }
      expect(hex(icon.pixel(161, 126)), id).toBe(ground);
      expect(hex(icon.pixel(26, 128)), id).toBe(ground);
      expect(icon.pixel(128, 234)[3], id).toBe(0);
    }
  });

  it("ships the flat blue mark on near-black with a small doorway", () => {
    const icon = rgbaPng(readFileSync(join(__dirname, "../../../../resources/icon.png")));
    expect([icon.width, icon.height]).toEqual([1024, 1024]);
    // The mark sits at (232, 176) on the 1024 grid, 14 px to a mark unit (icons.mjs).
    const at = (x: number, y: number) => hex(icon.pixel(232 + x * 14, 176 + y * 14));
    expect(at(20, 15)).toBe("#4f8cf5"); // the top
    expect(at(15, 32)).toBe("#4f8cf5"); // the left wall
    expect(at(30, 10.5)).toBe("#4f8cf5"); // the right wall, above the door
    expect(at(32, 30)).toBe("#4f8cf5"); // inside the obsolete larger cutout
    expect(at(29, 23)).toBe("#15161a"); // the doorway: the body, through the wall
    expect(hex(icon.pixel(140, 512))).toBe("#15161a"); // the body itself
  });

  it("draws Chalk and Ink in greys only", () => {
    for (const [id, top, body] of [["chalk", "#ffffff", "#0b0b0b"], ["ink", "#0b0b0b", "#fafafa"]] as const) {
      const icon = rgbaPng(readFileSync(join(__dirname, "../renderer/src/assets/app-icons", `${id}.png`)));
      for (let i = 0; i < icon.data.length; i += 4) {
        const [r, g, b] = [icon.data[i]!, icon.data[i + 1]!, icon.data[i + 2]!];
        if (r !== g || g !== b) throw new Error(`${id}: pixel ${i / 4} is ${hex([r, g, b])}, not a grey`);
      }
      // The 256 px picture is the 1024 grid at a quarter: the mark at (58, 44), 3.5 px to a mark unit.
      expect(hex(icon.pixel(58 + 20 * 3.5, 44 + 15 * 3.5)), id).toBe(top);
      expect(hex(icon.pixel(36, 128)), id).toBe(body);
    }
  });

  it("keeps the shipped logo SVGs and site tile in sync with the app", () => {
    const repo = join(__dirname, "../../../..");
    const logo = readFileSync(join(repo, "resources/icon-src/mark.svg"), "utf8");
    expect(logo).toBe(readFileSync(join(repo, "apps/desktop/src/renderer/src/assets/realm-mark.svg"), "utf8"));
    expect(logo).toBe(readFileSync(join(repo, "site/public/realm-mark.svg"), "utf8"));
    expect(readFileSync(join(repo, "site/public/app-icon.png")).equals(readFileSync(join(repo, "resources/icon.png")))).toBe(true);
    const composerLogo = readFileSync(join(repo, "resources/icon.icon/Assets/mark.svg"), "utf8");
    for (const svg of [logo, composerLogo]) {
      expect(svg.match(/<path /g)).toHaveLength(1);
      expect(svg).toContain('fill="#4f8cf5"');
      expect(svg).not.toMatch(/gradient|filter|stroke|shadow|opacity/i);
    }
  });

  /* A Mac asks the .icns for whichever size it is drawing — 16 in a list, 32 in Finder's sidebar, 512
     and 1024 in Get Info — and an icns missing one is scaled from another, blurred. iconutil reading
     it back is the check that it is a real icns and holds every size. */
  it.skipIf(process.platform !== "darwin")("resources/icon.icns holds every size, at 1x and 2x", () => {
    const out = join(tempDir("realm-icns-"), "icon.iconset");
    execFileSync("iconutil", ["-c", "iconset", join(__dirname, "../../../../resources/icon.icns"), "-o", out]);
    const want = [16, 32, 128, 256, 512].flatMap((n) => [`icon_${n}x${n}.png`, `icon_${n}x${n}@2x.png`]).sort();
    expect(readdirSync(out).sort()).toEqual(want);
    for (const n of [16, 32, 128, 256, 512]) {
      const png = readFileSync(join(out, `icon_${n}x${n}@2x.png`));
      expect(png.readUInt32BE(16), `${n}@2x`).toBe(n * 2);
    }
  });

  /* The bundle's icon is an Icon Composer document, which electron-builder compiles into Assets.car:
     macOS 26 and later draws an icns-only app shrunk onto a light plate at 32 pt and below, which is
     how Force Quit showed Realm. One flat layer on the default icon's near-black body. */
  const composer = join(__dirname, "../../../../resources/icon.icon");
  it("resources/icon.icon is the flat mark on near-black, every layer's image in Assets/", () => {
    const icon = JSON.parse(readFileSync(join(composer, "icon.json"), "utf8")) as {
      fill: { solid: string };
      groups: { layers: { "image-name": string; glass: boolean }[]; specular: boolean; translucency: { enabled: boolean } }[];
    };
    const rgb = icon.fill.solid.replace(/^srgb:/, "").split(",").slice(0, 3).map((c) => Math.round(Number(c) * 255));
    expect(hex(rgb)).toBe("#15161a");
    const layers = icon.groups.flatMap((g) => g.layers);
    expect(layers.length).toBeGreaterThan(0);
    for (const layer of layers) {
      expect(readdirSync(join(composer, "Assets")), layer["image-name"]).toContain(layer["image-name"]);
      expect(layer.glass).toBe(false);
    }
    for (const g of icon.groups) expect([g.specular, g.translucency.enabled]).toEqual([false, false]);
  });

  /* Icon Composer's renderer is not Chrome: it clips by the nonzero rule, which once filled the
     doorway in. Read the icon actool draws, on the same 1024 grid as icon.png, at a quarter. */
  it.skipIf(process.platform !== "darwin")("actool compiles resources/icon.icon into the bundle's icon, doorway cut", () => {
    const out = tempDir("realm-icon-");
    execFileSync("xcrun", [
      "actool", composer, "--compile", out, "--app-icon", "icon", "--platform", "macosx", "--target-device", "mac",
      "--minimum-deployment-target", "26.0", "--output-partial-info-plist", join(out, "p.plist"),
    ]);
    expect(readdirSync(out)).toContain("Assets.car");
    execFileSync("iconutil", ["-c", "iconset", join(out, "icon.icns"), "-o", join(out, "icon.iconset")]);
    const icon = rgbaPng(readFileSync(join(out, "icon.iconset", "icon_128x128@2x.png")));
    expect([icon.width, icon.height]).toEqual([256, 256]);
    const at = (x: number, y: number) => hex(icon.pixel(Math.floor((232 + x * 14) / 4), Math.floor((176 + y * 14) / 4)));
    // actool rounds #4f8cf5 to #4f8cf6 on some SDKs. The source PNG above is exact.
    const blue = at(20, 15);
    expect(["#4f8cf5", "#4f8cf6"]).toContain(blue);
    expect(at(30, 10.5)).toBe(blue);
    expect(at(32, 30)).toBe(blue); // inside the obsolete larger cutout
    expect(at(29, 23)).toBe("#15161a"); // the doorway
    expect(hex(icon.pixel(35, 128))).toBe("#15161a"); // the body, beside the mark
  }, 60_000); // actool took over 9 s on a cold CI Mac
});
