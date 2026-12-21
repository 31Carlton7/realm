import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import * as freePack from "./hugeicons";
import * as approvedPack from "#hugeicons-v4";
import * as solidFallback from "./hugeicons-solid";
import * as freeV4 from "@hugeicons/core-free-icons-v4";
import { SPACE_ICONS } from "@realm/contracts";
import { HUGEICONS_PRO, HUGEICONS_PRO_V4, HUGEICONS_PRO_SOLID, HUGEICONS_PRO_SOLID_V4, hasHugeiconsPro } from "./hugeicons-pack";
import { icons, solidIcons } from "./Icon";

const source = readFileSync(new URL("./Icon.tsx", import.meta.url), "utf8");
function importedNames(pack: string): string[] {
  return [...source.matchAll(/import \{([^}]*)\} from "([^"]+)";/g)]
    .filter(([, , specifier]) => specifier === pack)
    .flatMap(([, list]) => list!.replace(/\/\/.*$/gm, "").split(",").map((name) => name.trim()).filter(Boolean));
}

const isGlyph = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 0 && value.every((part) => Array.isArray(part) && typeof part[0] === "string");

/* `./hugeicons` is the free pack in either install: the config's alias swaps `#hugeicons`, not the file.
   The Pro pack is only here where the registry token installed it. */
const free: Record<string, unknown> = freePack;
const pro: Record<string, unknown> | null = hasHugeiconsPro() ? await import(HUGEICONS_PRO) : null;
const proV4: Record<string, unknown> | null = hasHugeiconsPro(HUGEICONS_PRO_V4) ? await import(HUGEICONS_PRO_V4) : null;
const solidPro: Record<string, unknown> | null = hasHugeiconsPro(HUGEICONS_PRO_SOLID) ? await import(HUGEICONS_PRO_SOLID) : null;
const solidProV4: Record<string, unknown> | null = hasHugeiconsPro(HUGEICONS_PRO_SOLID_V4) ? await import(HUGEICONS_PRO_SOLID_V4) : null;
/** The export names Icon.tsx reads off a solid namespace (`solidRounded.CubeIcon`). */
const solidNames = (namespace: string) => [...new Set([...source.matchAll(new RegExp(`\\b${namespace}\\.(\\w+Icon)\\b`, "g"))].map((m) => m[1]!))];

describe("the glyphs, with the Pro pack and without it", () => {
  const names = importedNames("#hugeicons");
  const approvedNames = importedNames("#hugeicons-v4");

  it("reads Icon.tsx's whole import", () => {
    expect(names.length + approvedNames.length).toBeGreaterThan(150);
    expect(approvedNames).toContain("Add01Icon");
    expect(names).toContain("DragDropVerticalIcon");
  });

  it("finds every name in the free pack, so a build without the Pro token draws them all", () => {
    expect(names.filter((name) => !isGlyph(free[name]))).toEqual([]);
  });

  it.skipIf(!pro)("finds every name in the Pro pack", () => {
    expect(names.filter((name) => !isGlyph(pro![name]))).toEqual([]);
  });

  it("resolves all approved imports from pinned Hugeicons 4.4.0", () => {
    const approved: Record<string, unknown> = approvedPack;
    expect(approvedNames.filter((name) => !isGlyph(approved[name]))).toEqual([]);
    expect(icons.add).toBe(approvedPack.Add01Icon);
    expect(icons.more).toBe(approvedPack.MoreHorizontalIcon);
    expect(icons.chat).toBe(approvedPack.BubbleChatIcon);
    expect(icons.splitRight).toBe(approvedPack.LayoutTwoColumnIcon);
    expect(icons.targetOutline).toBe(approvedPack.Target02Icon);
    expect(icons.delegationSecurity).toBe(approvedPack.ShieldCheckIcon);
  });

  /* The Pro build reads the 4.4.0 names through hugeicons-v4-pro.js, which names each one, so a name
     added to Icon.tsx without it would be undefined there. This runs without the Pro pack too. */
  it("names every 4.4.0 glyph Icon.tsx imports in hugeicons-v4-pro.js", () => {
    const shim = readFileSync(new URL("./hugeicons-v4-pro.js", import.meta.url), "utf8");
    const exported = [...shim.matchAll(/export \{ default as (\w+) \} from "([^"]+)\/\w+";/g)]
      .filter(([, , from]) => from === HUGEICONS_PRO_V4).map(([, name]) => name);
    expect(exported.sort()).toEqual([...approvedNames].sort());
  });

  it.skipIf(!proV4)("finds every 4.4.0 name in the Pro 4.4.0 pack, as the same glyph the build draws", () => {
    const approved: Record<string, unknown> = approvedPack;
    expect(approvedNames.filter((name) => !isGlyph(proV4![name]) || approved[name] !== proV4![name])).toEqual([]);
  });

  it(`draws the ${pro ? "Pro" : "free"} and approved packs' own glyphs`, () => {
    const pack = pro ?? free;
    const own = new Set([...Object.values(pack), ...Object.values(approvedPack)]);
    const { shieldQuestion, shieldAlert, ...rest } = icons;
    expect(Object.entries(rest).filter(([, glyph]) => !own.has(glyph)).map(([name]) => name)).toEqual([]);
    // The permission control's asking and warning shields are drawn on the pack's own Shield01 outline.
    const outline = (pack.Shield01Icon as readonly unknown[])[0];
    expect(shieldQuestion[0]).toBe(outline);
    expect(shieldAlert[0]).toBe(outline);
  });
});

describe("a space tile's solid glyphs", () => {
  it("has one for every space icon and every default a space or profile starts with", () => {
    const wanted = [...SPACE_ICONS, "cube", "package", "home-09", "folder", "user"];
    expect(wanted.filter((name) => !isGlyph(solidIcons[name as keyof typeof solidIcons]))).toEqual([]);
  });

  it("reads Icon.tsx's solid names", () => {
    expect(solidNames("solidRounded")).toContain("CubeIcon");
    expect(solidNames("solidRoundedV4")).toEqual(expect.arrayContaining(["Home09Icon", "Folder01Icon", "UserIcon"]));
  });

  /* The Pro build reads the solid glyphs through hugeicons-solid-pro.js, which names each one, so a name
     added to Icon.tsx without it would be undefined there. This runs without the Pro packs too. */
  it("names every solid glyph Icon.tsx reads in hugeicons-solid-pro.js, from its own pack", () => {
    const shim = readFileSync(new URL("./hugeicons-solid-pro.js", import.meta.url), "utf8");
    const exported = (pack: string) =>
      [...shim.matchAll(/export \{ default as (\w+) \} from "([^"]+)\/\w+";/g)].filter(([, , from]) => from === pack).map(([, name]) => name);
    expect(exported(HUGEICONS_PRO_SOLID).sort()).toEqual(solidNames("solidRounded").sort());
    expect(exported(HUGEICONS_PRO_SOLID_V4).sort()).toEqual(solidNames("solidRoundedV4").sort());
  });

  /* A namespace import does not fail the build on a name the pack lacks: rollup warns and the glyph is
     undefined until HugeiconsIcon throws on it at render. This is the check that it never ships one. */
  it.skipIf(!solidPro || !solidProV4)("finds every solid name in the Pro solid packs", () => {
    expect(solidNames("solidRounded").filter((name) => !isGlyph(solidPro![name]))).toEqual([]);
    expect(solidNames("solidRoundedV4").filter((name) => !isGlyph(solidProV4![name]))).toEqual([]);
  });

  it.skipIf(!solidPro || !solidProV4)("draws the Pro packs' filled glyphs, not the outline", () => {
    const own = new Set([...Object.values(solidPro!), ...Object.values(solidProV4!)]);
    expect(Object.entries(solidIcons).filter(([, glyph]) => !own.has(glyph)).map(([name]) => name)).toEqual([]);
    const same = (name: string, glyph: unknown) => JSON.stringify(glyph) === JSON.stringify(icons[name as keyof typeof icons]);
    expect(Object.entries(solidIcons).filter(([name, glyph]) => same(name, glyph)).map(([name]) => name)).toEqual([]);
  });

  /* `./hugeicons-solid` answers both solid imports in an install without the Pro token: each key's
     export there must be the free pack's outline of that name, the one a free build draws. */
  it("falls back to the free outline of each name where the Pro solid packs are not installed", () => {
    const fallback: Record<string, unknown> = solidFallback;
    const v4: Record<string, unknown> = freeV4;
    for (const name of Object.keys(solidIcons)) {
      const exported = solidExportName(name);
      const fromV4 = new RegExp(`[\\s,{]"?${name}"?: solidRoundedV4\\.`).test(source);
      expect(fallback[exported], name).toEqual((fromV4 ? v4 : free)[exported]);
    }
  });
});

/** The export name Icon.tsx's `solidIcons` entry for `key` reads (`rocket: solidRounded.Rocket01Icon`). */
function solidExportName(key: string): string {
  const entry = new RegExp(`[\\s,{]"?${key}"?: solidRounded(?:V4)?\\.(\\w+Icon)\\b`);
  const match = source.match(entry);
  if (!match) throw new Error(`Icon.tsx has no solid entry for ${key}`);
  return match[1]!;
}
