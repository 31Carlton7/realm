import { describe, expect, it } from "vitest";
import { blinkSettingsWithoutDnsPrefetch } from "./dns-prefetch";

describe("Blink's DNS prefetch is off", () => {
  it("is turned off when nothing else is asked", () => {
    expect(blinkSettingsWithoutDnsPrefetch("")).toBe("dnsPrefetchingEnabled=false");
  });

  it("comes after settings already on the command line, so it wins over one that turns it on", () => {
    expect(blinkSettingsWithoutDnsPrefetch("dnsPrefetchingEnabled=true,hideScrollbars=true"))
      .toBe("dnsPrefetchingEnabled=true,hideScrollbars=true,dnsPrefetchingEnabled=false");
  });
});
