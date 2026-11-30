import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { quietAppEnv } from "./quiet-app-env";

describe("quietAppEnv", () => {
  it("names the quiet-windows build beside main's bundle for the server, and nothing when there is none", () => {
    const dir = tempDir("quiet-app-env-");
    expect(quietAppEnv(dir)).toEqual({});
    writeFileSync(join(dir, "quiet-windows.js"), "");
    expect(quietAppEnv(dir)).toEqual({ REALM_QUIET_MAIN: join(dir, "quiet-windows.js") });
  });
});
