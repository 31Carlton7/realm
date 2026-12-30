import { describe, expect, it } from "vitest";
import type { Rgba } from "./png";
import { scorePictures, textBoxesOf, type TextBox } from "./score";
import type { FigmaNode } from "./types";

/*
 * Pictures drawn here at scale 2, 200 × 100 CSS px: a grey card with a red icon at its top left and a
 * line of "text" (dark bars, as glyph stems are) in a text box. Each test changes one thing.
 */

const SCALE = 2;
const W = 200 * SCALE, H = 100 * SCALE;
type Paint = (x: number, y: number) => [number, number, number] | null;
type Look = { cardAt?: number; card?: [number, number, number]; cardShade?: number; icon?: boolean; textAt?: [number, number]; textColor?: [number, number, number]; stem?: number; blockAt?: number };

/** The text box, in CSS px: 20, 60 to 140, 76. */
const TEXT: TextBox = { node: "t", text: "Save changes", x: 20, y: 60, width: 120, height: 16 };

function picture(o: Look = {}): Rgba {
  const card = o.card ?? [200, 200, 210];
  const shade = o.cardShade ?? 0;
  const textColor = o.textColor ?? [30, 30, 30];
  const at = o.cardAt ?? 10 * SCALE;
  const [tx, ty] = o.textAt ?? [0, 0];
  const stem = o.stem ?? 2;
  const layers: Paint[] = [
    (x, y) => {
      if (x < at || x >= at + 180 * SCALE || y < 10 * SCALE || y >= 90 * SCALE) return null;
      if (!shade) return card;
      const drop = Math.round(((x - at) / (180 * SCALE)) * shade);
      return [Math.max(0, card[0] - drop), Math.max(0, card[1] - drop), Math.max(0, card[2] - drop)];
    },
    (x, y) => (o.icon !== false && x >= 30 && x < 42 && y >= 30 && y < 42 ? [220, 30, 30] : null),
    // Stems 12 device px tall, one every 6 px.
    (x, y) => {
      const lx = x - 44 - tx, ly = y - 124 - ty;
      if (ly < 0 || ly >= 12 || lx < 0 || lx >= 180) return null;
      // A second word that is one wide glyph, where `blockAt` says.
      if (o.blockAt !== undefined && lx >= 100) return lx >= o.blockAt && lx < o.blockAt + 20 ? textColor : null;
      // A gap every 30 px, as between words, so the stems line up only where they belong.
      return lx % 6 < stem && lx % 30 < 24 ? textColor : null;
    },
  ];
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let c: [number, number, number] = [255, 255, 255];
      for (const l of layers) c = l(x, y) ?? c;
      data.set([...c, 255], (y * W + x) * 4);
    }
  }
  return { width: W, height: H, data };
}

const score = (ours: Rgba, figma = picture()) => scorePictures(ours, figma, { scale: SCALE, texts: [TEXT] });

describe("scorePictures", () => {
  it("calls the same picture Editable, with nothing differing", () => {
    expect(score(picture())).toEqual({ kind: "editable", other: 0, text: 0, ink: 0, offset: 0, why: "It looks like Figma's." });
  });

  it("forgives an edge half a CSS px off, as anti-aliasing is", () => {
    expect(score(picture({ cardAt: 10 * SCALE + 1 })).kind).toBe("editable");
  });

  it("catches a shape moved by 1 px", () => {
    const s = score(picture({ cardAt: 11 * SCALE }));
    expect(s.kind).toBe("picture");
    // Each moved edge is a column unmatched in each picture, side by side.
    expect(s.other).toBe(79.5);
    expect(s.why).toBe("It does not look like Figma's: a shape differs over 79.5 px² (5 allowed).");
  });

  it("catches a missing icon", () => {
    const s = score(picture({ icon: false }));
    expect(s).toMatchObject({ kind: "picture", other: 36, text: 0, ink: 0, offset: 0 });
  });

  it("catches a wrong colour, and lets one within a shade through", () => {
    const s = score(picture({ card: [200, 200, 160] }));
    expect(s.kind).toBe("picture");
    expect(s.other).toBeGreaterThan(1000);
    expect(score(picture({ card: [200, 200, 175] })).kind).toBe("editable");
  });

  it("catches text a little heavier, though every stem still lines up", () => {
    const s = score(picture({ stem: 3 }));
    expect(s).toMatchObject({ kind: "picture", other: 0, text: 0, ink: 50, offset: 0 });
    expect(s.why).toBe("It does not look like Figma's: “Save changes” is 50% heavier (12% allowed).");
  });

  it("weighs light text on a dark ground on the bright side, and ignores a gentle gradient shift below it", () => {
    const base: Look = { card: [120, 140, 210], textColor: [255, 255, 255] };
    const heavier = score(picture({ ...base, stem: 3 }), picture(base));
    expect(heavier).toMatchObject({ kind: "picture", other: 0, text: 0, ink: 50, offset: 0 });
    // A slightly steeper gradient changes the darker half by 25%, not the bright text itself.
    const shaded = score(picture({ ...base, cardShade: 25 }), picture({ ...base, cardShade: 20 }));
    expect(shaded.kind).toBe("editable");
    expect(shaded.ink).toBeLessThanOrEqual(5);
  });

  it("catches text that reads differently, at the same weight and in the same place", () => {
    const s = score(picture({ blockAt: 150 }), picture({ blockAt: 100 }));
    expect(s.kind).toBe("picture");
    expect(s.text).toBeGreaterThan(20);
    expect(s.other).toBe(0);
    expect(s.offset).toBe(0);
    expect(s.ink).toBeLessThanOrEqual(8);
  });

  it("catches text that sits 1.5 px off, though no patch is big", () => {
    const s = score(picture({ textAt: [3, 0] }));
    expect(s).toMatchObject({ kind: "picture", other: 0, ink: 0, offset: 1.5 });
    expect(s.text).toBeLessThanOrEqual(20);
    expect(s.why).toBe("It does not look like Figma's: “Save changes” sits 1.5 px off (1 px allowed).");
  });

  it("calls a picture of another size a Picture, with both sizes, and does not throw", () => {
    const small = { width: W - 2, height: H, data: new Uint8Array((W - 2) * H * 4) };
    expect(score(small)).toEqual({
      kind: "picture", other: null, text: null, ink: null, offset: null,
      why: `Our picture is ${W - 2} × ${H} and Figma's is ${W} × ${H}.`,
    });
  });

  it("lays a see-through picture on white, as Figma's PNG is seen", () => {
    const clear = picture();
    for (let i = 3; i < clear.data.length; i += 4) if (clear.data[i - 3] === 255 && clear.data[i - 1] === 255) clear.data.set([0, 0, 0, 0], i - 3);
    expect(score(clear).kind).toBe("editable");
  });
});

describe("textBoxesOf", () => {
  const b = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
  const text = (id: string, x: number, extra: Partial<FigmaNode> = {}): FigmaNode =>
    ({ id, type: "TEXT", characters: `text ${id}`, absoluteBoundingBox: b(x, 20, 40, 16), ...extra });

  it("boxes live text from the render bounds, and skips hidden text, islands and vectors", () => {
    const root: FigmaNode = {
      id: "root", type: "COMPONENT", absoluteBoundingBox: b(100, 100, 200, 60), absoluteRenderBounds: b(97, 98, 206, 66),
      children: [
        text("a", 110, { absoluteBoundingBox: b(110, 120, 40, 16) }),
        text("hidden", 150, { visible: false }),
        text("icon", 160),
        { id: "v", type: "VECTOR", absoluteBoundingBox: b(0, 0, 1, 1), children: [text("in-vector", 0)] },
        { id: "g", type: "FRAME", absoluteBoundingBox: b(0, 0, 1, 1), visible: false, children: [text("in-hidden", 0)] },
      ],
    };
    expect(textBoxesOf(root, new Set(["icon"]))).toEqual([{ node: "a", text: "text a", x: 13, y: 22, width: 40, height: 16 }]);
  });
});
