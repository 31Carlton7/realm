import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import tsup from "../tsup.config";
import { appVersion, serverInstall, serverInstallDir } from "../tsup.config";
import { SERVER_VERSION } from "./app";

describe("the version a server reports", () => {
  it("is baked into the bundle from the desktop app, which is the release", () => {
    const desktop = JSON.parse(readFileSync(new URL("../../desktop/package.json", import.meta.url), "utf8")) as { version: string };
    expect(appVersion).toBe(desktop.version);
    // The mutant: no define, and every packaged server says the source tree's fallback instead of its release.
    expect((tsup as { define?: Record<string, string> }).define).toEqual({
      __REALM_VERSION__: JSON.stringify(desktop.version),
      __REALM_SERVER_INSTALL__: JSON.stringify(serverInstall(serverInstallDir, desktop.version)),
    });
  });

  it("says it is a development tree when nothing baked a release in", () => {
    expect(SERVER_VERSION).toBe("0.0.0-dev");
  });
});

describe("the install file checksums baked into the bundle", () => {
  const claude = { "linux-x64": { package: "@anthropic-ai/claude-agent-sdk-linux-x64", version: "0.3.355", integrity: "sha512-abc" } };

  it("are this version's lines of SHA256SUMS, with claude.json beside them", () => {
    const dir = tempDir("realm-server-install-");
    writeFileSync(join(dir, "SHA256SUMS"), [
      `${"a".repeat(64)}  realm-server-3.2.0-linux-x64.tar.gz`,
      `${"b".repeat(64)}  realm-server-3.2.0-linux-arm64.tar.gz`,
      `${"c".repeat(64)}  realm-server-3.1.9-linux-x64.tar.gz`,
      "",
    ].join("\n"));
    writeFileSync(join(dir, "claude.json"), JSON.stringify(claude));
    // The mutant keeps every line: a build would then trust another release's tarball.
    expect(serverInstall(dir, "3.2.0")).toEqual({
      sha256: { "realm-server-3.2.0-linux-x64.tar.gz": "a".repeat(64), "realm-server-3.2.0-linux-arm64.tar.gz": "b".repeat(64) },
      claude,
    });
  });

  it("keep this version's Mac zip, which another Mac is checked against, and no other version's", () => {
    const dir = tempDir("realm-server-install-");
    writeFileSync(join(dir, "SHA256SUMS"), `${"d".repeat(64)}  Realm-3.2.0-arm64-mac.zip\n${"e".repeat(64)}  Realm-3.1.9-arm64-mac.zip\n`);
    expect(serverInstall(dir, "3.2.0").sha256).toEqual({ "Realm-3.2.0-arm64-mac.zip": "d".repeat(64) });
  });

  it("are empty when no artifact was put in place, or it is another version's", () => {
    expect(serverInstall(tempDir("realm-server-install-"), "3.2.0")).toEqual({ sha256: {}, claude: {} });
    const dir = tempDir("realm-server-install-");
    writeFileSync(join(dir, "SHA256SUMS"), `${"c".repeat(64)}  realm-server-3.1.9-linux-x64.tar.gz\n`);
    writeFileSync(join(dir, "claude.json"), JSON.stringify(claude));
    expect(serverInstall(dir, "3.2.0")).toEqual({ sha256: {}, claude: {} });
  });
});
