import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanHostname, machineName } from "./machine-name";

describe("cleanHostname", () => {
  it("strips the mDNS .local suffix, case-insensitively, and only at the end", () => {
    expect(cleanHostname("Carltons-MacBook-Pro.local")).toBe("Carltons-MacBook-Pro");
    expect(cleanHostname("Carltons-MacBook-Pro.LOCAL")).toBe("Carltons-MacBook-Pro");
    // ".local" mid-name is part of the name, not the suffix.
    expect(cleanHostname("my.local.box")).toBe("my.local.box");
  });
  it("never returns an empty label", () => {
    expect(cleanHostname(".local")).toBe(".local"); // cleaning to nothing keeps the raw value
    expect(cleanHostname("box")).toBe("box");
  });
});


describe("machineName", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it("is REALM_MACHINE_NAME when that is set", async () => {
    vi.stubEnv("REALM_MACHINE_NAME", "  Studio Mac ");
    expect(await machineName()).toBe("Studio Mac");
  });

  it("reads the host's own name when it is blank", async () => {
    vi.stubEnv("REALM_MACHINE_NAME", " ");
    expect(await machineName()).toMatch(/\S/);
  });
});
