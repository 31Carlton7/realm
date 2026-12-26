import { describe, expect, it } from "vitest";
import { autoInstallUpdates, UPDATES_AUTO_INSTALL_DEFAULT } from "./updates";

describe("Install updates automatically", () => {
  it("is on for a fresh home", () => {
    expect(UPDATES_AUTO_INSTALL_DEFAULT).toBe(true);
    expect(autoInstallUpdates(null)).toBe(true);
  });

  it("is on for a home from before the setting, which has no row for it", () => {
    expect(autoInstallUpdates(undefined)).toBe(true);
  });

  it("stays off once turned off, and on once turned on", () => {
    expect(autoInstallUpdates(false)).toBe(false);
    expect(autoInstallUpdates(true)).toBe(true);
  });
});
