import { describe, expect, it } from "vitest";
import { duoPanelOf, duoStreamUrl, duoTouchPoint, parseDuoMessage, poseAt, unproject, type DuoProjection } from "./sim-duo";

const message = (op: number, body: unknown) => {
  const json = new TextEncoder().encode(JSON.stringify(body));
  const out = new Uint8Array(json.length + 1);
  out[0] = op;
  out.set(json, 1);
  return out;
};

/** The projective map `unproject` inverts, written forwards so a test can place a point exactly. */
function project(corners: [number, number][], u: number, v: number): { x: number; y: number } {
  // Bilinear is NOT projective; build the real map from the corners by solving it the slow way.
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners as [[number, number], [number, number], [number, number], [number, number]];
  const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det, h = (dx1 * dy3 - dx3 * dy1) / det;
  const w = g * u + h * v + 1;
  return { x: ((x1 - x0 + g * x1) * u + (x3 - x0 + h * x3) * v + x0) / w, y: ((y1 - y0 + g * y1) * u + (y3 - y0 + h * y3) * v + y0) / w };
}

/** An open Duo seen a little from the side: two halves in perspective, the top one narrower. The
 *  inner panel's regions are serve-sim's own — the top half of the texture first, then the bottom. */
const top: [number, number][] = [[0.32, 0.1], [0.7, 0.12], [0.72, 0.5], [0.3, 0.5]];
const bottom: [number, number][] = [[0.3, 0.5], [0.72, 0.5], [0.76, 0.9], [0.26, 0.92]];
const OPEN: DuoProjection = {
  width: 1500, height: 1350, panel: "inner", hinge: 130,
  pieces: [{ corners: top, region: [0, 0, 1, 0.5] }, { corners: bottom, region: [0, 0.5, 1, 0.5] }],
};

describe("the Duo's socket messages", () => {
  it("reads the hinge off a foldable's config, and none off a phone's", () => {
    expect(parseDuoMessage(message(0x82, { width: 1398, height: 2034, orientation: "portrait", hingeDegrees: 130 })))
      .toEqual({ kind: "config", hinge: 130, screen: { width: 1398, height: 2034 } });
    expect(parseDuoMessage(message(0x82, { width: 1206, height: 2622, orientation: "portrait" })))
      .toEqual({ kind: "config", hinge: null, screen: { width: 1206, height: 2622 } });
    // serve-sim's size before its first frame is no size.
    expect(parseDuoMessage(message(0x82, { width: 0, height: 0, orientation: "portrait" }))).toEqual({ kind: "config", hinge: null, screen: null });
  });

  it("reads a projection in serve-sim's shape, corners then region", () => {
    const raw = { width: 1000, height: 900, panel: "inner", hingeDegrees: 180, pieces: [[[0.1, 0.1], [0.9, 0.1], [0.9, 0.5], [0.1, 0.5], [0, 0, 1, 0.5]]], hardware: [] };
    expect(parseDuoMessage(message(0x83, raw))).toEqual({ kind: "projection", projection: {
      width: 1000, height: 900, panel: "inner", hinge: 180,
      pieces: [{ corners: [[0.1, 0.1], [0.9, 0.1], [0.9, 0.5], [0.1, 0.5]], region: [0, 0, 1, 0.5] }],
    } });
  });

  it("drops a projection with a malformed piece rather than mapping touches through half of one", () => {
    expect(parseDuoMessage(message(0x83, { width: 1000, height: 900, pieces: [[[0.1, 0.1], [0.9, 0.1], [0.9, 0.5], [0, 0, 1, 0.5]]] }))).toBeNull();
  });

  it("reads a pose's answer, and ignores everything else on the socket", () => {
    expect(parseDuoMessage(message(0x0e, { ok: true }))).toEqual({ kind: "pose", ok: true });
    expect(parseDuoMessage(message(0x0e, { ok: false }))).toEqual({ kind: "pose", ok: false });
    expect(parseDuoMessage(message(0x03, { type: "begin", x: 0, y: 0 }))).toBeNull();
    expect(parseDuoMessage(new Uint8Array([0x82, 0x7b]))).toBeNull();
  });
});

describe("a press on the rendered Duo", () => {
  it("inverts a perspective quad exactly", () => {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1], [0.25, 0.8], [0.6, 0.3]] as const) {
      const at = project(top, u, v);
      const back = unproject(top, at.x, at.y)!;
      expect(back.u).toBeCloseTo(u, 9);
      expect(back.v).toBeCloseTo(v, 9);
    }
  });

  it("lands on the framebuffer row the half shows, not the picture's", () => {
    // Three quarters down the top half of the picture is three eighths down the framebuffer.
    const at = project(top, 0.5, 0.75);
    const p = duoTouchPoint(OPEN, at, false)!;
    expect(p.x).toBeCloseTo(0.5, 9);
    expect(p.y).toBeCloseTo(0.375, 9);
    const low = duoTouchPoint(OPEN, project(bottom, 0.2, 0.5), false)!;
    expect(low.x).toBeCloseTo(0.2, 9);
    expect(low.y).toBeCloseTo(0.75, 9);
  });

  it("is not a touch on the body or the space round it", () => {
    expect(duoTouchPoint(OPEN, { x: 0.05, y: 0.5 }, false)).toBeNull();
    expect(duoTouchPoint(OPEN, { x: 0.5, y: 0.97 }, false)).toBeNull();
  });

  it("keeps a drag that slid off the screen on the nearest edge, so it can still be lifted", () => {
    const p = duoTouchPoint(OPEN, { x: 0.5, y: 0.99 }, true)!;
    expect(p.y).toBe(1);
    expect(p.x).toBeGreaterThan(0);
    expect(p.x).toBeLessThan(1);
  });

  it("has nothing to map through before the first projection", () => {
    expect(duoTouchPoint({ ...OPEN, pieces: [] }, { x: 0.5, y: 0.5 }, true)).toBeNull();
  });
});

describe("poses and the stream", () => {
  it("knows a Duo by its two screens' sizes, either way up, and nothing else", () => {
    expect(duoPanelOf({ width: 1398, height: 2034 })).toBe("cover");
    expect(duoPanelOf({ width: 2853, height: 2007 })).toBe("inner");
    expect(duoPanelOf({ width: 1206, height: 2622 })).toBeNull();
    expect(duoPanelOf(null)).toBeNull();
  });

  it("names the pose a hinge is at, and none between them", () => {
    expect(poseAt(0)).toBe("closed");
    expect(poseAt(130.4)).toBe("book");
    expect(poseAt(180)).toBe("open");
    expect(poseAt(100)).toBeNull();
    expect(poseAt(null)).toBeNull();
  });

  it("asks serve-sim for its 3D route on the same helper", () => {
    expect(duoStreamUrl("http://127.0.0.1:3100/stream.mjpeg")).toBe("http://127.0.0.1:3100/stream.3d.mjpeg");
    expect(duoStreamUrl("http://localhost:3200/helper/ABC/stream.mjpeg?x=1")).toBe("http://localhost:3200/helper/ABC/stream.3d.mjpeg?x=1");
  });
});
