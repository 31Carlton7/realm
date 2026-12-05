// @vitest-environment node
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractPathFromEnvOutput, mergePath, loginShellPath } from "./login-shell-path";

const LOCAL_BIN = join(homedir(), ".local", "bin");

describe("extractPathFromEnvOutput", () => {
  const wrap = (body: string) => `__REALM_ENV_START__\n${body}\n__REALM_ENV_END__\n`;

  it("finds PATH between the sentinels", () => {
    expect(extractPathFromEnvOutput(wrap("HOME=/Users/x\nPATH=/opt/homebrew/bin:/usr/bin\nSHELL=/bin/zsh"))).toBe("/opt/homebrew/bin:/usr/bin");
  });
  it("ignores rc-file noise printed before the start marker, even a fake PATH line", () => {
    const out = "welcome banner\nPATH=/evil\n" + wrap("PATH=/real/bin");
    expect(extractPathFromEnvOutput(out)).toBe("/real/bin");
  });
  it("returns null when a marker is missing", () => {
    expect(extractPathFromEnvOutput("PATH=/usr/bin\n")).toBeNull();
    expect(extractPathFromEnvOutput("__REALM_ENV_START__\nPATH=/usr/bin\n")).toBeNull();
    expect(extractPathFromEnvOutput("PATH=/x\n__REALM_ENV_END__\n")).toBeNull();
  });
  it("returns null when markers are inverted or PATH absent or empty", () => {
    expect(extractPathFromEnvOutput("__REALM_ENV_END__\n__REALM_ENV_START__\n")).toBeNull();
    expect(extractPathFromEnvOutput("__REALM_ENV_START__\nHOME=/x\n__REALM_ENV_END__\n")).toBeNull();
    expect(extractPathFromEnvOutput("__REALM_ENV_START__\nPATH=\n__REALM_ENV_END__\n")).toBeNull();
  });
  it("does not match SOMEPATH= or mid-line PATH=", () => {
    expect(extractPathFromEnvOutput("__REALM_ENV_START__\nCDPATH=/nope\nMANPATH=/nope\n__REALM_ENV_END__\n")).toBeNull();
  });
});

describe("mergePath on macOS", () => {
  it("login PATH leads, current entries it lacks follow, duplicates collapse", () => {
    expect(mergePath("/usr/bin:/bin", "/opt/homebrew/bin:/usr/bin")).toBe("/opt/homebrew/bin:/usr/bin:/bin");
  });
  it("fallback dirs already present are not duplicated", () => {
    expect(mergePath("/opt/homebrew/bin:/usr/bin", null, "darwin")).toBe(`/opt/homebrew/bin:/usr/bin:/usr/local/bin:${LOCAL_BIN}`);
  });
  it("undefined current with a login answer is just the login PATH", () => {
    expect(mergePath(undefined, "/a:/b")).toBe("/a:/b");
  });
  it("empty segments are dropped", () => {
    expect(mergePath(":/usr/bin:", "/a::/b")).toBe("/a:/b:/usr/bin");
  });
  it("a login shell that could not be asked still yields the real ~/.local/bin, where uv and pipx install tools", () => {
    // Kills dropping ~/.local/bin from the fallback list, and resolving it against anything but os.homedir().
    expect(mergePath("/usr/bin:/bin", null, "darwin")).toBe(`/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:${LOCAL_BIN}`);
  });
});

describe("mergePath on Linux and Windows", () => {
  it("falls back to Linux's own dirs, never Homebrew's", () => {
    expect(mergePath("/usr/bin:/bin", null, "linux")).toBe(`/usr/bin:/bin:/usr/local/bin:/home/linuxbrew/.linuxbrew/bin:${LOCAL_BIN}`);
  });
  it("splits a Windows PATH on ; and keeps its drive letters whole", () => {
    // Kills splitting on ":", which cuts "C:\\Windows" into "C" and "\\Windows".
    expect(mergePath("C:\\Windows\\System32;C:\\Program Files\\nodejs;C:\\Windows\\System32", null, "win32"))
      .toBe("C:\\Windows\\System32;C:\\Program Files\\nodejs");
  });
});

describe("loginShellPath (live, /bin/sh)", () => {
  it("asks no shell on Windows", async () => {
    // /bin/sh exists here, so an answer would mean the platform was ignored.
    expect(await loginShellPath("/bin/sh", 5000, "win32")).toBeNull();
  });
  it("resolves a real PATH from a POSIX shell", async () => {
    const p = await loginShellPath("/bin/sh", 5000);
    expect(p).toBeTruthy();
    expect(p!).toContain("/usr/bin");
  });
  it("resolves null for a shell that does not exist", async () => {
    expect(await loginShellPath("/no/such/shell", 2000)).toBeNull();
  });
});
