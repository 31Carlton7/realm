import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { hostBootstrapScript, type HostBootstrap } from "./host-bootstrap";

const vm: HostBootstrap = { realmVersion: "2.26.0", reach: "tailscale", port: 7420, idle: { kind: "stop", minutes: 30 } };

describe("hostBootstrapScript", () => {
  it("is a script bash can parse, whichever way in and pause it is given", () => {
    for (const b of [vm, { ...vm, reach: "proxy", idle: { kind: "standby" } }, { ...vm, reach: "ssh", idle: null }] satisfies HostBootstrap[]) {
      expect(() => execFileSync("bash", ["-n"], { input: hostBootstrapScript(b) })).not.toThrow();
    }
  });

  it("pins the release and says how the host is reached and paused", () => {
    const script = hostBootstrapScript(vm);
    expect(script).toMatch(/^#!\/bin\/bash\n/);
    expect(script).toContain("realm_version=2.26.0\nreach=tailscale\nport=7420\nidle=stop:30\n");
    expect(script).toContain("releases/download/v$realm_version/realm_${realm_version}_amd64.deb");
    expect(hostBootstrapScript({ ...vm, idle: null })).toContain("idle=off\n");
    expect(hostBootstrapScript({ ...vm, idle: { kind: "standby" } })).toContain("idle=standby\n");
  });

  it("puts no credential on the host", () => {
    expect(hostBootstrapScript(vm)).not.toMatch(/auth\.json|\.claude|\.codex|\.aws|\.config\/gcloud|\.blaxel|TOKEN|API_KEY|authkey/i);
  });

  it("refuses values that are not what they claim, before any of them reach the script", () => {
    expect(() => hostBootstrapScript({ ...vm, realmVersion: "2.26.0; rm -rf /" })).toThrow(/not a Realm release/);
    expect(() => hostBootstrapScript({ ...vm, port: 0 })).toThrow(/not a port/);
    expect(() => hostBootstrapScript({ ...vm, idle: { kind: "stop", minutes: 0 } })).toThrow(/whole number of minutes/);
  });
});
