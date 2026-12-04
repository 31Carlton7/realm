/**
 * The iPhone Duo, as serve-sim 0.1.49 shows it.
 *
 * Realm draws nothing of the Duo itself. serve-sim renders Xcode's own model of it with RealityKit and
 * streams the result as PNG frames on `stream.3d.mjpeg`, with the live screen textured onto each bent
 * half, and it eases the hinge itself when a pose is asked for. What the pane needs from it is three
 * messages on the input socket, an opcode byte and JSON each:
 *
 *   - 0x82, the screen's config: the live panel's size, and `hingeDegrees` once serve-sim knows it.
 *   - 0x83, the projection: where each half of the screen landed in the rendered picture, so a press
 *     on a bent half can be turned back into a point on the framebuffer.
 *   - 0x0e, the answer to a pose: `{ ok }` once the guest has taken it.
 */

/** serve-sim's three named poses, in its toolbar's order, with the hinge angle each one sets. */
export const DUO_POSES = [
  { id: "closed", label: "Closed", degrees: 0 },
  { id: "book", label: "Book", degrees: 130 },
  { id: "open", label: "Open", degrees: 180 },
] as const;
export type DuoPose = (typeof DUO_POSES)[number]["id"];

/**
 * Which of the Duo's two screens a framebuffer is, by its size, or null for any other device.
 *
 * The size is how the pane knows a Duo at all, and it is serve-sim's own test (`device-pose.ts`): no
 * device type or name is read, so a renamed simulator is still a Duo. The hinge cannot be the test.
 * serve-sim reads it back through `devicectl device motion`, which Xcode 27.1 (27A9275) does not have,
 * so it knows the angle only once a pose has been set from here.
 */
export function duoPanelOf(screen: { width: number; height: number } | null): "cover" | "inner" | null {
  if (!screen) return null;
  const [short, long] = [Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
  if (short === 1398 && long === 2034) return "cover";
  if (short === 2007 && long === 2853) return "inner";
  return null;
}

/** The size serve-sim renders the Duo at once it settles. The picture keeps this shape before the
 *  first projection says otherwise; the faster 1000×900 it draws while moving is the same shape. */
export const DUO_RENDER = { width: 1500, height: 1350 } as const;

/** One half of the screen in the picture: four corners in 0..1 of the rendered image, clockwise from
 *  the top left, and the part of the framebuffer they show, as `[u, v, width, height]` in 0..1. */
export type DuoPiece = { corners: [number, number][]; region: [number, number, number, number] };
export type DuoProjection = { width: number; height: number; panel: "cover" | "inner"; hinge: number; pieces: DuoPiece[] };

export type DuoMessage =
  | { kind: "config"; hinge: number | null; screen: { width: number; height: number } | null }
  | { kind: "projection"; projection: DuoProjection }
  | { kind: "pose"; ok: boolean };

const OP_CONFIG = 0x82;
const OP_PROJECTION = 0x83;
const OP_POSE = 0x0e;

/** A message from serve-sim's socket, or null for one the pane has no use for. */
export function parseDuoMessage(data: ArrayBuffer | Uint8Array): DuoMessage | null {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length < 2 || ![OP_CONFIG, OP_PROJECTION, OP_POSE].includes(bytes[0]!)) return null;
  let body: Record<string, unknown>;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes.subarray(1))) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!body || typeof body !== "object") return null;
  if (bytes[0] === OP_CONFIG) {
    const width = finite(body.width), height = finite(body.height);
    return { kind: "config", hinge: finite(body.hingeDegrees), screen: width && height ? { width, height } : null };
  }
  if (bytes[0] === OP_POSE) return { kind: "pose", ok: body.ok === true };
  const projection = projectionOf(body);
  return projection ? { kind: "projection", projection } : null;
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

function projectionOf(body: Record<string, unknown>): DuoProjection | null {
  const width = finite(body.width), height = finite(body.height);
  if (!width || !height || !Array.isArray(body.pieces)) return null;
  const pieces: DuoPiece[] = [];
  for (const raw of body.pieces) {
    if (!Array.isArray(raw) || raw.length !== 5) return null;
    const points = raw.map((p) => (Array.isArray(p) ? p.map(finite) : []));
    if (points.slice(0, 4).some((p) => p.length !== 2 || p.includes(null)) || points[4]!.length !== 4 || points[4]!.includes(null)) return null;
    pieces.push({ corners: points.slice(0, 4) as [number, number][], region: points[4] as DuoPiece["region"] });
  }
  return { width, height, panel: body.panel === "inner" ? "inner" : "cover", hinge: finite(body.hingeDegrees) ?? 0, pieces };
}

/** The pose a hinge angle is, within a degree, or null between them. */
export function poseAt(hinge: number | null): DuoPose | null {
  if (hinge === null) return null;
  return DUO_POSES.find((p) => Math.abs(p.degrees - hinge) < 1)?.id ?? null;
}

/** The Duo's rendered stream: the flat stream's URL with serve-sim's 3D route in its place. */
export function duoStreamUrl(streamUrl: string): string {
  return streamUrl.replace(/\/stream\.mjpeg(?=$|\?)/, "/stream.3d.mjpeg");
}

/**
 * A point on the rendered picture (0..1 of it) → the point on the framebuffer it shows (0..1), or null
 * when it is off the screen — on the Duo's body, its hinge or the space round it.
 *
 * Each half of the screen is a flat rectangle seen in perspective, so the picture of it is a
 * projective map of the unit square, and the inverse of that map is the whole job. A point whose
 * inverse lands inside the square is on that half. `clamped` is for a drag that has slid off the
 * screen with a touch still down: it reports the nearest edge of the half it is nearest to, so the
 * touch keeps moving and can still be lifted.
 */
export function duoTouchPoint(projection: DuoProjection, p: { x: number; y: number }, clamped: boolean): { x: number; y: number } | null {
  let best: { u: number; v: number; piece: DuoPiece; off: number } | null = null;
  for (const piece of projection.pieces) {
    const uv = unproject(piece.corners, p.x, p.y);
    if (!uv) continue;
    const off = Math.max(0, -uv.u, uv.u - 1) + Math.max(0, -uv.v, uv.v - 1);
    if (!best || off < best.off) best = { ...uv, piece, off };
  }
  if (!best || (best.off > 0 && !clamped)) return null;
  const [rx, ry, rw, rh] = best.piece.region;
  return { x: rx + clamp01(best.u) * rw, y: ry + clamp01(best.v) * rh };
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/**
 * The unit square's point that `corners` (its images of (0,0), (1,0), (1,1), (0,1)) puts at (x, y).
 * Heckbert's square-to-quad map, inverted through its adjugate; null for a point the map cannot reach.
 */
export function unproject(corners: [number, number][], x: number, y: number): { u: number; v: number } | null {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = corners as [[number, number], [number, number], [number, number], [number, number]];
  const dx3 = x0 - x1 + x2 - x3, dy3 = y0 - y1 + y2 - y3;
  let g = 0, h = 0;
  if (Math.abs(dx3) > 1e-12 || Math.abs(dy3) > 1e-12) {
    const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
    const det = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(det) < 1e-12) return null;
    g = (dx3 * dy2 - dx2 * dy3) / det;
    h = (dx1 * dy3 - dx3 * dy1) / det;
  }
  const a = x1 - x0 + g * x1, b = x3 - x0 + h * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + h * y3, f = y0;
  // The adjugate of [[a b c] [d e f] [g h 1]], applied to (x, y, 1).
  const u = (e - f * h) * x + (c * h - b) * y + (b * f - c * e);
  const v = (f * g - d) * x + (a - c * g) * y + (c * d - a * f);
  const w = (d * h - e * g) * x + (b * g - a * h) * y + (a * e - b * d);
  if (Math.abs(w) < 1e-12) return null;
  return { u: u / w, v: v / w };
}
