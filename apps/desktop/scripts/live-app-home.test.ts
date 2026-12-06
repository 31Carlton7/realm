import { userInfo } from "node:os";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchEnv, liveEnv } from "./lib/live-app.mjs";

/**
 * An agent's shell inherits REALM_HOME from the server that started it, which is the owner's home. A
 * live run must never hand that to the app: a build booted there restarts the owner's server. Every
 * run here has a scratch HOME, as the script that did it had. Only environments are built.
 */
const OWNERS = join(userInfo().homedir, "Realm");
const SCRATCH = "/tmp/realm-check-live/home";

describe("live runs never get the owner's REALM_HOME", () => {
  beforeEach(() => {
    vi.stubEnv("HOME", tempDir("realm-live-home-test-"));
    vi.stubEnv("REALM_HOME", OWNERS);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("a whole boot is on its scratch home, whatever this process inherited", () => {
    expect(launchEnv({ home: SCRATCH }).REALM_HOME).toBe(SCRATCH);
  });

  it("a whole boot takes a home the check seeded itself", () => {
    expect(launchEnv({ home: SCRATCH, env: { REALM_HOME: "/tmp/seeded/home" } }).REALM_HOME).toBe("/tmp/seeded/home");
  });

  it("a whole boot refuses the owner's home when a check forwards it", () => {
    expect(() => launchEnv({ home: SCRATCH, env: { REALM_HOME: process.env.REALM_HOME } })).toThrow(/owner's home/);
    expect(() => launchEnv({ home: SCRATCH, env: { REALM_HOME: `${OWNERS}/` } })).toThrow(/owner's home/);
  });

  it("a spawn that spreads this process's environment is moved to a scratch home, and says so", () => {
    const home = liveEnv({ ...process.env }, false).REALM_HOME;
    expect(home).not.toBe(OWNERS);
    expect(home).toBeTruthy();
    expect(process.stderr.write).toHaveBeenCalledWith(expect.stringContaining("REALM_HOME"));
  });

  it("a spawn never gets the owner's home, inherited or not, seen or quiet", () => {
    for (const seen of [false, true]) expect(liveEnv({ REALM_HOME: `${OWNERS}/` }, seen, {}).REALM_HOME).not.toContain(OWNERS);
  });

  it("a spawn does not forward an inherited home that is somewhere else either", () => {
    expect(liveEnv({ REALM_HOME: "/Volumes/other/Realm" }, false, { REALM_HOME: "/Volumes/other/Realm" }).REALM_HOME).not.toBe("/Volumes/other/Realm");
  });

  it("a spawn keeps the home a check gave it", () => {
    expect(liveEnv({ ...process.env, REALM_HOME: SCRATCH }, false).REALM_HOME).toBe(SCRATCH);
  });
});
