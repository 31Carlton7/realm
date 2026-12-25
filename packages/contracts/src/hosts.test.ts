import { describe, expect, it } from "vitest";
import { hostLine, type Host } from "./hosts";

const cloud = (over: Partial<Host>): Host =>
  ({ id: "h1", kind: "gcp", name: "acme-gpu-1", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: false, ...over });

describe("hostLine", () => {
  it("names the Mac by its own name and chip", () => {
    expect(hostLine({ id: "local", kind: "mac", name: "This Mac", machine: "Studio · M4 Max", region: null, state: null, pauseKind: null, available: true }))
      .toBe("Studio · M4 Max");
  });

  it("says where a cloud host is and what it is doing, in the words its pause kind calls for", () => {
    expect(hostLine(cloud({}), "Google Cloud")).toBe("Google Cloud · us-central1 · Running");
    expect(hostLine(cloud({ kind: "aws", region: "us-east-1", state: "paused" }), "AWS")).toBe("AWS · us-east-1 · Paused, starts on send");
    expect(hostLine(cloud({ kind: "blaxel", region: null, state: "paused", pauseKind: "standby" }), "Blaxel")).toBe("Blaxel · Asleep, wakes on send");
    expect(hostLine(cloud({ state: "unknown" }), "Google Cloud")).toBe("Google Cloud · us-central1");
  });

  it("leaves the provider out where the driver is not known", () => {
    expect(hostLine(cloud({ kind: "hetzner" }))).toBe("us-central1 · Running");
  });
});
