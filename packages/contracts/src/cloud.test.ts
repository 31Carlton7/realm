import { describe, expect, it } from "vitest";
import { CloudHostEndpointSchema, CloudHostSpecSchema, DEFAULT_CLOUD_HOST_SPECS } from "./cloud";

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
});
