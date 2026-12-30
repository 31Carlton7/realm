import { describe, expect, it } from "vitest";
import { LIVE_SCREEN_SCALE, MAX_LIVE_SCREENS, licensedHereOnly, liveScreens, pictureName } from "./board-screens";

const box = { w: 1000, h: 800 };
const at1 = { left: 0, top: 0, scale: 1 };
/** Fourteen 100 × 100 screens in a row of seven, two rows, each a little wider than the one before. */
const row = Array.from({ length: 14 }, (_, i) => ({ id: `s${String(i).padStart(5, "0")}`, x: (i % 7) * 140, y: Math.floor(i / 7) * 140, w: 100 + i, h: 100 }));

describe("liveScreens", () => {
  it("runs fewer than twelve, the most shown first", () => {
    const live = liveScreens(row, at1, box, []);
    expect(MAX_LIVE_SCREENS).toBeLessThan(12);
    expect(live.size).toBe(MAX_LIVE_SCREENS);
    // The three narrowest sleep.
    expect([...row.map((c) => c.id)].filter((id) => !live.has(id))).toEqual(["s00000", "s00001", "s00002"]);
  });

  it("counts only what the ground shows: a screen off it sleeps, one half on it ranks by its half", () => {
    const cards = [{ id: "big000", x: -900, y: 0, w: 1000, h: 100 }, { id: "small0", x: 300, y: 0, w: 150, h: 100 }, { id: "gone00", x: 2000, y: 0, w: 500, h: 500 }];
    const live = liveScreens(cards, at1, box, []);
    expect([...live]).toEqual(["small0", "big000"]);
  });

  it("puts every screen to sleep under 40%, except the ones wanted", () => {
    const small = { left: 0, top: 0, scale: LIVE_SCREEN_SCALE - 0.01 };
    expect(liveScreens(row, small, box, []).size).toBe(0);
    expect([...liveScreens(row, small, box, ["s00003"])]).toEqual(["s00003"]);
    expect(liveScreens(row, { ...small, scale: LIVE_SCREEN_SCALE }, box, []).size).toBe(MAX_LIVE_SCREENS);
  });

  it("wakes a hovered or chosen screen first, and the least shown goes to sleep for it", () => {
    const live = liveScreens(row, at1, box, ["s00000"]);
    expect(live.size).toBe(MAX_LIVE_SCREENS);
    expect(live.has("s00000")).toBe(true);
    expect(live.has("s00003")).toBe(false);
  });
});

describe("a screen's picture", () => {
  const lib = (id: string, scope: string) => ({ id, name: id, source: { kind: "file" }, license: { id: "x", scope } });
  it("is licensed for this Mac only when the screen uses a component of a user-import library", () => {
    const libraries = [lib("ios27", "user-import"), lib("realm", "mit")];
    expect(licensedHereOnly({ uses: [{ component: "realm/Card", variant: {} }, { component: "ios27/Button", variant: {} }] }, libraries)).toBe(true);
    expect(licensedHereOnly({ uses: [{ component: "realm/Card", variant: {} }] }, libraries)).toBe(false);
    expect(licensedHereOnly({}, libraries)).toBe(false);
  });

  it("is named after the card, with nothing in the name that names a folder", () => {
    expect(pictureName("Settings: A")).toBe("Settings- A.png");
    expect(pictureName("../a/b")).toBe("..-a-b.png");
    expect(pictureName("  ")).toBe("Screen.png");
  });
});
