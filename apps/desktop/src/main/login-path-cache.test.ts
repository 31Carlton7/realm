// @vitest-environment node
import { describe, expect, it } from "vitest";
import { refreshedPath } from "./login-path-cache";

describe("refreshedPath", () => {
  const launch = "/usr/bin:/bin";
  const saved = "/opt/homebrew/bin:/old/tool/bin:/usr/bin";

  it("keeps a dir added to PATH after launch", () => {
    const current = "/app/bundled/bin:/opt/homebrew/bin:/old/tool/bin:/usr/bin:/bin";
    const out = refreshedPath({ current, launch, saved, fresh: "/opt/homebrew/bin:/usr/bin", platform: "darwin" });
    expect(out.split(":")).toContain("/app/bundled/bin");
  });

  it("drops a saved dir the fresh answer no longer has, and leads with the fresh answer", () => {
    const current = "/opt/homebrew/bin:/old/tool/bin:/usr/bin:/bin";
    const out = refreshedPath({ current, launch, saved, fresh: "/new/bin:/opt/homebrew/bin:/usr/bin", platform: "darwin" });
    expect(out).toBe("/new/bin:/opt/homebrew/bin:/usr/bin:/bin");
  });

  it("keeps a dropped saved dir that the launch PATH had too", () => {
    const out = refreshedPath({ current: "/opt/homebrew/bin:/usr/bin:/bin", launch: "/usr/bin:/bin:/opt/homebrew/bin", saved, fresh: "/usr/bin", platform: "darwin" });
    expect(out).toBe("/usr/bin:/opt/homebrew/bin:/bin");
  });
});
