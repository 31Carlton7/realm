import { crc32, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { readPng } from "./png";

const chunk = (name: string, body: Buffer) => {
  const named = Buffer.concat([Buffer.from(name, "latin1"), body]);
  const length = Buffer.alloc(4), crc = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  crc.writeUInt32BE(crc32(named));
  return Buffer.concat([length, named, crc]);
};
/** An 8-bit grey PNG whose header says `w` × `h`, holding `pixels` whatever their length. */
const grey = (w: number, h: number, pixels: Buffer) => {
  const header = Buffer.from([0, 0, 0, w, 0, 0, 0, h, 8, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
};

describe("readPng", () => {
  it("reads the pixels its header asks for", () => {
    expect([...readPng(grey(2, 1, Buffer.from([0, 10, 200]))).data]).toEqual([10, 10, 10, 255, 200, 200, 200, 255]);
  });

  it("stops unpacking a small file that holds far more than its header says", () => {
    expect(() => readPng(grey(2, 1, Buffer.alloc(32 * 1024 * 1024)))).toThrow(/larger than/);
  });
});
