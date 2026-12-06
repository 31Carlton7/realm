import { describe, expect, it } from "vitest";
import { BlaxelSandboxOptionsSchema, CloudHostEndpointSchema, CloudHostSpecSchema, DEFAULT_CLOUD_HOST_SPECS, blaxelEstimate } from "./cloud";

describe("cloud contracts", () => {
  it("defaults a spec to on-demand capacity and refuses an endpoint shape no provider uses", () => {
    expect(CloudHostSpecSchema.parse({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30 }).spot).toBe(false);
    expect(CloudHostEndpointSchema.safeParse({ kind: "ssh", host: "x" }).success).toBe(false);
  });

  it("makes every default spec a valid one for its own provider", () => {
    for (const [id, spec] of Object.entries(DEFAULT_CLOUD_HOST_SPECS)) {
      expect(CloudHostSpecSchema.parse(spec)).toEqual(spec);
      expect(spec.provider).toBe(id);
    }
  });

  it("gives Blaxel options the sandbox Realm always made, and keeps a row written before them parsing", () => {
    expect(BlaxelSandboxOptionsSchema.parse({})).toEqual({
      image: "blaxel/base-image:latest", displayName: null, labels: {}, ports: [], envs: [],
      maxAge: null, idleDelete: null, deleteAt: null, standbyGraceSeconds: 0,
    });
    expect(CloudHostSpecSchema.parse(DEFAULT_CLOUD_HOST_SPECS.blaxel).blaxel).toBeUndefined();
  });

  it("refuses Blaxel's own ports, realm serve's, a port or variable listed twice, and a duration Blaxel can't read", () => {
    const problems = (o: object) => BlaxelSandboxOptionsSchema.safeParse(o).error?.issues.map((i) => i.message) ?? [];
    for (const port of [80, 443, 8080, 8787]) expect(problems({ ports: [{ target: port }] })).toEqual([`Port ${port} is taken by Blaxel or realm serve`]);
    expect(problems({ ports: [{ target: 3000 }, { target: 3000, protocol: "TCP" }] })).toEqual(["Port 3000 is listed twice"]);
    expect(problems({ envs: [{ name: "A" }, { name: "A" }] })).toEqual(["A is listed twice"]);
    expect(problems({ envs: [{ name: "1BAD" }] })).toHaveLength(1);
    expect(problems({ maxAge: "24 hours" })).toHaveLength(1);
    expect(problems({ maxAge: "0m" })).toHaveLength(1);
    expect(problems({ maxAge: "30m", idleDelete: "2w", ports: [{ target: 3000 }] })).toEqual([]);
  });

  it("prices a Blaxel sandbox from its memory and volume, and nothing for a size that is not MB", () => {
    expect(blaxelEstimate({ size: "8192", diskGb: 50 })).toMatchObject({ runningPerHour: 0.3312, pausedPerMonth: 7.6 });
    expect(blaxelEstimate({ size: "large", diskGb: 50 })).toBeNull();
  });
});
