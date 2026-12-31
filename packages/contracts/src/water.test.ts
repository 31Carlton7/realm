import { describe, expect, it } from "vitest";
import { WATER_ML_PER_OUTPUT_TOKEN, formatWater, waterEstimateMl } from "./water";

const tokens = (o: Partial<{ inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }>) =>
  ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...o });

describe("waterEstimateMl", () => {
  it("puts a 400-token answer at the two published figures", () => {
    const r = waterEstimateMl(tokens({ outputTokens: 400 }))!;
    expect(r.low).toBeCloseTo(0.26);
    expect(r.high).toBeCloseTo(45);
  });

  it("weighs uncached input at a quarter of output, and a cache read at a fortieth", () => {
    const out = waterEstimateMl(tokens({ outputTokens: 1000 }))!.high;
    expect(waterEstimateMl(tokens({ inputTokens: 4000 }))!.high).toBeCloseTo(out);
    expect(waterEstimateMl(tokens({ cacheWriteTokens: 4000 }))!.high).toBeCloseTo(out);
    expect(waterEstimateMl(tokens({ cacheReadTokens: 40_000 }))!.high).toBeCloseTo(out);
  });

  it("is a range, low below high", () => {
    expect(WATER_ML_PER_OUTPUT_TOKEN.low).toBeLessThan(WATER_ML_PER_OUTPUT_TOKEN.high);
  });

  it("answers nothing for no tokens, rather than 0 mL", () => {
    expect(waterEstimateMl(tokens({}))).toBeNull();
  });
});

describe("formatWater", () => {
  it("says mL below a litre and L from there, to two figures", () => {
    expect(formatWater(0.2634, "en-US")).toBe("0.26 mL");
    expect(formatWater(45, "en-US")).toBe("45 mL");
    expect(formatWater(1234, "en-US")).toBe("1.2 L");
  });

  it("follows the locale's decimal mark", () => {
    expect(formatWater(1234, "de-DE")).toBe("1,2 L");
  });
});
