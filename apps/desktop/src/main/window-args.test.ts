// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { windowArguments } from "./window-args";

describe("windowArguments", () => {
  const info = { port: 8788, home: "/Users/me/Realm", token: "tok-SECRET", profileId: "p1", spaceId: "s1", land: "s2" };

  it("never puts the RPC token on the renderer's command line, which `ps` shows to every process", () => {
    const args = windowArguments(info);
    expect(args.some((a) => a.startsWith("--realm-token"))).toBe(false);
    expect(args.join(" ")).not.toContain("tok-SECRET");
  });

  it("is what every window is started with: no main or preload source writes --realm-token itself", () => {
    const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
    });
    const writers = [...sources(__dirname), ...sources(join(__dirname, "../preload"))]
      .filter((path) => readFileSync(path, "utf8").includes("--realm-token"));
    expect(writers).toEqual([]);
  });

  it("hands the window the boot mark's kept colours, and nothing when none are kept", () => {
    const boot = { ground: "#14161a", mark: "#2f3135", shine: "#686b71" };
    expect(windowArguments({ ...info, boot })).toContain("--realm-boot=#14161a,#2f3135,#686b71");
    expect(windowArguments({ ...info, boot: null }).some((a) => a.startsWith("--realm-boot"))).toBe(false);
  });

  it("still tells the renderer where the server is and which window it is", () => {
    expect(windowArguments(info)).toEqual(expect.arrayContaining([
      "--realm-port=8788", "--realm-home=/Users/me/Realm", "--realm-profile=p1", "--realm-space=s1", "--realm-land=s2",
    ]));
  });

  it("names a session window's session and its space, and never a space or landing of its own", () => {
    const boot = { ground: "#14161a", mark: "#2f3135", shine: "#686b71" };
    const args = windowArguments({ ...info, session: "sess", boot });
    expect(args).toEqual(expect.arrayContaining([
      "--realm-profile=p1", "--realm-session=sess", "--realm-session-space=s1", "--realm-boot=#14161a,#2f3135,#686b71",
    ]));
    expect(args.some((a) => a.startsWith("--realm-space=") || a.startsWith("--realm-land="))).toBe(false);
  });
});
