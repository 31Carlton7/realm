import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "@realm/test-utils";
import { cloneFolder, cloneRepo, cloneSource, httpsUrl, repoPath, signInCommand } from "./clone";

const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=Stub", "-c", "user.email=stub@example.com", ...args], { cwd, encoding: "utf8" }).trim();

describe("httpsUrl", () => {
  it("turns SSH addresses into HTTPS ones and leaves the rest", () => {
    expect(httpsUrl("git@github.com:acme/web-app.git")).toBe("https://github.com/acme/web-app.git");
    expect(httpsUrl("ssh://git@github.com/acme/web-app.git")).toBe("https://github.com/acme/web-app.git");
    expect(httpsUrl("ssh://git@git.example.com:2222/acme/web-app")).toBe("https://git.example.com/acme/web-app");
    expect(httpsUrl("https://github.com/acme/web-app")).toBe("https://github.com/acme/web-app");
    expect(httpsUrl("/srv/git/web-app.git")).toBe("/srv/git/web-app.git");
  });

  it("leaves the user and token out of an https address", () => {
    expect(httpsUrl("https://me:ghp_secret@github.com/acme/web-app.git")).toBe("https://github.com/acme/web-app.git");
    expect(httpsUrl("https://me@github.com/acme/web-app")).toBe("https://github.com/acme/web-app");
    expect(httpsUrl("http://me:pw@127.0.0.1:8080/acme/web-app.git")).toBe("http://127.0.0.1:8080/acme/web-app.git");
    expect(repoPath("https://me:ghp_secret@github.com/acme/web-app.git")).toBe("acme/web-app");
  });

  it("names the repo and its folder", () => {
    expect(repoPath("git@github.com:acme/web-app.git")).toBe("acme/web-app");
    expect(repoPath("https://github.com/acme/web-app/")).toBe("acme/web-app");
    expect(cloneFolder("https://github.com/acme/web-app.git", "/home/dev")).toBe("/home/dev/realm/web-app");
  });
});

describe("cloneRepo", () => {
  let dir: string;
  let origin: string;
  let server: Server | null = null;

  beforeEach(() => {
    dir = tempDir("realm-clone-");
    origin = join(dir, "origin");
    mkdirSync(origin);
    git(origin, "init", "-q", "-b", "trunk");
    writeFileSync(join(origin, "README.md"), "hi\n");
    git(origin, "add", "README.md");
    git(origin, "commit", "-q", "-m", "first");
  });
  afterEach(async () => {
    await new Promise((r) => (server ? server.close(r) : r(undefined)));
    server = null;
  });

  it("clones into the folder and answers the remote's default branch", async () => {
    const into = join(dir, "realm", "web-app");
    await expect(cloneRepo({ url: origin, into })).resolves.toEqual({ defaultBranch: "trunk" });
    expect(git(into, "log", "--format=%s")).toBe("first");
  });

  it("keeps a folder already cloned from the same address", async () => {
    const into = join(dir, "web-app");
    await cloneRepo({ url: origin, into });
    writeFileSync(join(into, "local.txt"), "mine\n");
    await cloneRepo({ url: origin, into });
    expect(git(into, "status", "--porcelain")).toBe("?? local.txt");
  });

  it("refuses a folder that holds something else", async () => {
    const into = join(dir, "taken");
    mkdirSync(into);
    writeFileSync(join(into, "notes.txt"), "x\n");
    await expect(cloneRepo({ url: origin, into })).rejects.toMatchObject({ code: "PATH_TAKEN" });
  });

  it("refuses a folder cloned from another address", async () => {
    const into = join(dir, "other");
    git(dir, "clone", "-q", origin, into);
    git(into, "remote", "set-url", "origin", "https://github.com/acme/other.git");
    await expect(cloneRepo({ url: origin, into })).rejects.toMatchObject({ code: "PATH_TAKEN", message: expect.stringContaining("is not a clone of") });
  });

  it("says to push a branch the remote does not have", async () => {
    await expect(cloneRepo({ url: origin, into: join(dir, "b"), branch: "feature" })).rejects.toMatchObject({ code: "BRANCH_NOT_PUSHED", message: expect.stringContaining("Push your branch first") });
  });

  it("refuses with GIT_AUTH when the remote asks for a sign-in, without prompting", async () => {
    server = createServer((_req, res) => { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="stub"' }); res.end(); });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/acme/private-app.git`;
    await expect(cloneRepo({ url, into: join(dir, "private-app") })).rejects.toMatchObject({ code: "GIT_AUTH", message: expect.stringContaining("acme/private-app") });
  });

  it("keeps the address, and the login in it, out of a failed clone's message", async () => {
    server = createServer((_req, res) => { res.writeHead(404); res.end(); });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://me:ghp_secret@127.0.0.1:${(server.address() as AddressInfo).port}/acme/web-app.git`;
    const failed = await cloneRepo({ url, into: join(dir, "missing") }).catch((e: Error & { code: string }) => e);
    expect(failed).toMatchObject({ code: "CLONE_FAILED", message: expect.stringContaining("git could not clone acme/web-app: ") });
    expect((failed as Error).message).not.toContain("ghp_secret");
  });

  it("refuses a folder cloned from another address without naming the login in either", async () => {
    const into = join(dir, "other-login");
    git(dir, "clone", "-q", origin, into);
    git(into, "remote", "set-url", "origin", "https://github.com/acme/other.git");
    const taken = await cloneRepo({ url: "https://me:ghp_secret@github.com/acme/web-app.git", into }).catch((e: Error) => e);
    expect(taken).toMatchObject({ code: "PATH_TAKEN", message: expect.stringContaining("is not a clone of acme/web-app") });
    expect((taken as Error).message).not.toContain("ghp_secret");
  });

  it("reads what Clone this space's repo would clone, and what the clone would miss", async () => {
    const here = join(dir, "here");
    git(dir, "clone", "-q", origin, here);
    git(here, "remote", "set-url", "origin", "git@github.com:acme/web-app.git");
    git(here, "checkout", "-q", "-b", "feature");
    writeFileSync(join(here, "new.txt"), "new\n");
    git(here, "add", "new.txt");
    git(here, "commit", "-q", "-m", "second");
    await expect(cloneSource(here)).resolves.toEqual({ url: "https://github.com/acme/web-app.git", repo: "acme/web-app", branch: "feature", ahead: 1 });
    git(here, "remote", "set-url", "origin", "https://me:ghp_secret@github.com/acme/web-app.git");
    await expect(cloneSource(here)).resolves.toMatchObject({ url: "https://github.com/acme/web-app.git", repo: "acme/web-app" });
    await expect(cloneSource(origin)).resolves.toBeNull();
  });
});

describe("signInCommand", () => {
  it("runs each sign-in there, and makes GitHub's git's credential helper", () => {
    expect(signInCommand("claude")).toBe(`PATH="$HOME/.realm/bin:$PATH" claude auth login`);
    expect(signInCommand("codex")).toBe("codex login --device-auth");
    expect(signInCommand("github")).toMatch(/gh auth login --web .*&& gh auth setup-git/);
  });

  it("installs gh only where there is none, in a script sh can read", () => {
    const script = signInCommand("github");
    expect(script).toContain("if ! command -v gh >/dev/null; then");
    expect(() => execFileSync("sh", ["-n", "-c", script])).not.toThrow();
  });
});
