import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { memorySecrets } from "./secrets";

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res, rej) => {
    const id = String(++n);
    pending.set(id, (v) => (v.error ? rej(Object.assign(new Error(`${method}: ${v.error.message}`), { code: v.error.code })) : res(v.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

async function boot(secrets: ReturnType<typeof memorySecrets> | undefined) {
  const home = tempDir("realm-clone-app-");
  const user = join(home, "user");
  mkdirSync(join(user, ".ssh"), { recursive: true });
  writeFileSync(join(user, ".ssh", "config"), "");
  mkdirSync(join(home, "realm"), { recursive: true });
  app = await createApp({ home: join(home, "realm"), port: 0, userHome: user, computerSecrets: secrets });
  const c = await client(app.port);
  const space = await c.call("spaces.create", { profileId: (await c.call("profiles.create", { name: "W" })).id, name: "S" });
  return { home, user, c, space };
}

describe("projects.clone, as another Mac asks it", () => {
  it("clones into the folder and makes it a project there once", async () => {
    const { home, c, space } = await boot(undefined);
    const origin = join(home, "origin");
    mkdirSync(origin);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Stub", "-c", "user.email=stub@example.com", ...args], { cwd: origin });
    git("init", "-q", "-b", "main");
    writeFileSync(join(origin, "README.md"), "hi\n");
    git("add", "README.md");
    git("commit", "-q", "-m", "first");
    const into = join(home, "code", "web-app");
    const project = await c.call("projects.clone", { spaceId: space.id, url: origin, path: into });
    expect(project).toMatchObject({ spaceId: space.id, name: "web-app", rootPath: into, defaultBranch: "main" });
    expect(readFileSync(join(into, "README.md"), "utf8")).toBe("hi\n");
    expect((await c.call("projects.clone", { spaceId: space.id, url: origin, path: into })).id).toBe(project.id);
    expect(await c.call("projects.list", { spaceId: space.id })).toHaveLength(1);
    c.close();
  });
});

describe("computers.signIn", () => {
  async function signIn(secrets: ReturnType<typeof memorySecrets> | undefined, what: string) {
    const { home, c, space } = await boot(secrets);
    execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(home, "hk")]);
    const hostKey = readFileSync(join(home, "hk.pub"), "utf8").trim();
    const added = await c.call("computers.add", { name: "lab", spaceId: space.id, ssh: { host: "127.0.0.1", port: 1, user: "dev" }, hostKeys: [hostKey] });
    const opened = await c.call("computers.signIn", { id: added.hostId, spaceId: space.id, what });
    const terminal = (await c.call("terminals.list", { spaceId: space.id })).find((t: Any) => t.terminalId === opened.terminalId);
    c.close();
    return { hostId: added.hostId as string, command: terminal.command as string };
  }

  it("opens a terminal in the space logged in to the computer with Realm's key, running GitHub's sign-in there", async () => {
    const { hostId, command } = await signIn(memorySecrets(), "github");
    expect(command).toMatch(/^\/usr\/bin\/ssh /);
    expect(command).toContain(" -t -p 1 -l dev -- 127.0.0.1 ");
    expect(command).toContain(`HostKeyAlias=realm-${hostId}`);
    expect(command).toMatch(/IdentityFile=.*run/);
    expect(command).toContain("gh auth login --web");
    expect(command).toContain("gh auth setup-git");
  });

  it("logs in with the person's own keys where there is no Keychain for Realm's", async () => {
    const { command } = await signIn(undefined, "codex");
    expect(command).toContain("codex login --device-auth");
    expect(command).toMatch(/IdentityFile=.*\.ssh\/id_/);
    expect(command).not.toMatch(/IdentityFile=.*\/run\//);
  });
});
