import { inflateSync } from "node:zlib";

/** A picture as 8-bit RGBA, row by row from the top left. */
export type Rgba = { width: number; height: number; data: Uint8Array };

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** Channels per pixel by PNG colour type: grey, RGB, palette, grey and alpha, RGBA. */
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
/** The biggest picture read: Figma's PNGs and Realm's own are far below it, and a hostile one cannot ask for more memory. */
const MAX_PIXELS = 64 * 1024 * 1024;

/** Whether a picture of this size is more than Realm reads or draws. */
export const tooBig = (size: { width: number; height: number }) => size.width * size.height > MAX_PIXELS;

/** A PNG's size from its header, without reading its pixels. Null when it is not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || SIGNATURE.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") return null;
  const width = view.getUint32(16), height = view.getUint32(20);
  return width && height ? { width, height } : null;
}

/**
 * A PNG as RGBA: 8- or 16-bit, any colour type, not interlaced. Figma's exports and Chromium's captures
 * are all of these. Anything else throws with what it is, so the caller can say why it was not scored.
 */
export function readPng(bytes: Uint8Array): Rgba {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (buf.length < 8 || SIGNATURE.some((b, i) => buf[i] !== b)) throw new Error("not a PNG");
  let width = 0, height = 0, depth = 0, type = -1, interlace = 0;
  let palette: Buffer | null = null, alphas: Buffer | null = null;
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= buf.length;) {
    const length = buf.readUInt32BE(at);
    const name = buf.toString("latin1", at + 4, at + 8);
    const body = buf.subarray(at + 8, at + 8 + length);
    if (body.length !== length) throw new Error("the PNG is cut short");
    if (name === "IHDR") {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      depth = body[8]!; type = body[9]!; interlace = body[12]!;
    } else if (name === "PLTE") palette = body;
    else if (name === "tRNS") alphas = body;
    else if (name === "IDAT") idat.push(body);
    else if (name === "IEND") break;
    at += 12 + length;
  }
  const channels = CHANNELS[type];
  if (!width || !height || channels === undefined) throw new Error("the PNG has no header");
  if (tooBig({ width, height })) throw new Error(`the PNG is too big (${width} × ${height})`);
  if (interlace) throw new Error("the PNG is interlaced");
  if (depth !== 8 && depth !== 16) throw new Error(`the PNG has ${depth}-bit channels`);
  if (type === 3 && !palette) throw new Error("the PNG has no palette");

  const bpp = channels * (depth / 8);
  const stride = width * bpp;
  // No more than the header's size needs, so a small file cannot unpack into gigabytes.
  const raw = inflateSync(Buffer.concat(idat), { maxOutputLength: height * (stride + 1) });
  if (raw.length < height * (stride + 1)) throw new Error("the PNG's pixels are cut short");
  const rows = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    const src = y * (stride + 1) + 1;
    const out = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? rows[out + x - bpp]! : 0;
      const b = y ? rows[out - stride + x]! : 0;
      const c = x >= bpp && y ? rows[out - stride + x - bpp]! : 0;
      let v = raw[src + x]!;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`the PNG has an unknown row filter ${filter}`);
      rows[out + x] = v & 255;
    }
  }

  const data = new Uint8Array(width * height * 4);
  const step = depth / 8;
  const key = alphas && type !== 3 && alphas.length >= 2 * channels
    ? Array.from({ length: channels }, (_, i) => alphas!.readUInt16BE(i * 2)) : null;
  for (let i = 0, p = 0; i < width * height; i++, p += bpp) {
    // A 16-bit channel keeps its high byte; a colour key compares the full sample.
    const at = (k: number) => rows[p + k * step]!;
    const full = (k: number) => (step === 2 ? rows.readUInt16BE(p + k * 2) : rows[p + k]!);
    let r: number, g: number, b: number, a = 255;
    if (type === 3) {
      const ix = rows[p]!;
      r = palette![ix * 3] ?? 0; g = palette![ix * 3 + 1] ?? 0; b = palette![ix * 3 + 2] ?? 0;
      a = alphas?.[ix] ?? 255;
    } else if (channels <= 2) {
      r = g = b = at(0);
      if (channels === 2) a = at(1);
    } else {
      r = at(0); g = at(1); b = at(2);
      if (channels === 4) a = at(3);
    }
    if (key && key.every((v, k) => full(k) === v)) a = 0;
    data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = a;
  }
  return { width, height, data };
}
