import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter, type McpServerConfig } from "@realm/adapters";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";
import { fakeGh, pr, type GhFixture } from "./fake-gh.test-fakes";

/**
 * The PR watcher wired into the real app: a ship that opens a request starts watching it, a restart
 * picks the last day's ships up again, and `codeReview.watch` answers over the wire. `gh` is the fake
 * one, which the ship leg now runs too.
 */

let app: App | null = null;
afterEach(async () => { await app?.close(); app = null; });

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

async function wsClient(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: any) => void>();
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<any>((res, rej) => {
    const id = String(++n);
    pending.set(id, (v) => (v.ok ? res(v.result) : rej(Object.assign(new Error(v.error.message), { code: v.error.code }))));
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, close: () => ws.close() };
}

const ref = { owner: "acme", repo: "widgets", number: 7 };
const URL = "https://github.com/acme/widgets/pull/7";

async function boot(home: string, command: string) {
  app = await createApp({ home, port: 0, codeReview: { gh: command } });
  return wsClient(app.port);
}

describe("the PR watcher in the app", () => {
  it("watches the request a ship opens, under the ship, and again after a restart", async () => {
    const fixture: GhFixture = { prs: { "acme/widgets#7": pr("acme", "widgets", 7) }, branches: { "realm/ship-it": URL } };
    const gh = fakeGh(fixture);
    const home = tempDir("realm-watch-home-");
    const rpc = await boot(home, gh.command);
    const profile = await rpc.call("profiles.create", { name: "Work" });
    const space = await rpc.call("spaces.create", { profileId: profile.id, name: "Widgets" });
    const origin = tempDir("realm-watch-origin-");
    git(origin, "init", "--bare", "-b", "main");
    git(space.folderPath, "init", "-b", "main");
    // The ship's own commit runs git with the repository's config alone, and a CI runner has no global identity.
    git(space.folderPath, "config", "user.email", "t@example.com");
    git(space.folderPath, "config", "user.name", "t");
    git(space.folderPath, "config", "commit.gpgsign", "false");
    writeFileSync(join(space.folderPath, "a.txt"), "one\n");
    git(space.folderPath, "add", ".");
    git(space.folderPath, "commit", "-m", "init");
    git(space.folderPath, "remote", "add", "origin", origin);
    git(space.folderPath, "push", "-u", "origin", "main");
    const env = await rpc.call("environments.createWorktree", { spaceId: space.id, title: "ship it" });
    writeFileSync(join(env.path, "a.txt"), "two\n");
    await rpc.call("workspace.stage", { cwd: env.path, paths: ["a.txt"] });

    const ship = await rpc.call("workspace.ship", { cwd: env.path, message: "Ship it", setUpstream: true, openPr: true, environmentId: env.id });
    expect(ship.pr).toMatchObject({ state: "existing", url: URL });
    const { ships } = await rpc.call("ships.list", { spaceId: space.id });
    expect(ships).toHaveLength(1);
    await waitFor(() => app!.prWatcher.holders(ref).includes(`ship:${ships[0].id}`));
    await waitFor(() => gh.calls().some((c) => c.args.slice(0, 5).join(" ") === "pr view 7 --repo acme/widgets"));

    rpc.close();
    await app!.close();
    app = null;
    await boot(home, gh.command);
    expect(app!.prWatcher.holders(ref)).toEqual([`ship:${ships[0].id}`]);
  });

  it("answers codeReview.watch with the request's reading, and lets go on unwatch", async () => {
    const gh = fakeGh({ prs: { "acme/widgets#7": pr("acme", "widgets", 7, { view: { statusCheckRollup: [
      { __typename: "CheckRun", name: "test", workflowName: "CI", status: "IN_PROGRESS", conclusion: "", startedAt: "2026-12-06T10:00:00Z" },
    ] } }) } });
    const rpc = await boot(tempDir("realm-watch-home-"), gh.command);
    const live = await rpc.call("codeReview.watch", { ref, holder: "tab:item1" });
    expect(live).toMatchObject({ ref, state: "open", error: null, checks: [{ name: "test", phase: "running", workflow: "CI" }] });
    // One connection's hold, named for it, so another window's unwatch never takes it.
    expect(app!.prWatcher.holders(ref)).toEqual([expect.stringMatching(/^tab:item1@c\d+$/)]);
    expect(await rpc.call("codeReview.unwatch", { ref, holder: "tab:item1" })).toEqual({ ok: true });
    expect(app!.prWatcher.holders(ref)).toEqual([]);
    rpc.close();
  });

  it("keeps a second window's hold when the first closes, and finds a mounted holder's space past its mark", async () => {
    // Two windows, two sockets, each showing the request in a Changes pane and a tab under the same names.
    const gh = fakeGh({ prs: { "acme/widgets#7": pr("acme", "widgets", 7) } });
    const one = await boot(tempDir("realm-watch-home-"), gh.command);
    const two = await wsClient(app!.port);
    const profile = await one.call("profiles.create", { name: "Work" });
    const space = await one.call("spaces.create", { profileId: profile.id, name: "Widgets" });
    git(space.folderPath, "init", "-b", "main");
    git(space.folderPath, "commit", "--allow-empty", "-m", "init");
    const env = await one.call("environments.createWorktree", { spaceId: space.id, title: "ship it" });
    const tabItem = await one.call("items.create", { spaceId: space.id, kind: "pull-request", title: "acme/widgets#7", refId: "01JPR0000000000000000000PR" });
    const changes = `changes:${env.id}~2`;
    const tab = `tab:${tabItem.id}~3`;
    expect(changes.length).toBeLessThanOrEqual(128);
    for (const rpc of [one, two]) {
      await rpc.call("codeReview.watch", { ref, holder: changes });
      await rpc.call("codeReview.watch", { ref, holder: tab });
    }
    expect(app!.prWatcher.holders(ref)).toHaveLength(4);
    // THE MUTANT: holds keyed by the holder alone, and the first window's going takes the second's.
    one.close();
    await waitFor(() => app!.prWatcher.holders(ref).length === 2);
    expect(app!.prWatcher.holders(ref).every((h) => h.startsWith(changes) || h.startsWith(tab))).toBe(true);
    // The second window's holds are still read: the merge is seen, and told in the space they belong to.
    gh.set({ prs: { "acme/widgets#7": pr("acme", "widgets", 7, { state: "MERGED", view: { mergedAt: "2026-12-06T10:00:00Z", mergedBy: { login: "octo" } } }) } });
    await two.call("codeReview.watch", { ref, holder: "tab:another~1" });
    const { notifications } = await two.call("notifications.list", {});
    expect(notifications.filter((n: any) => n.category === "pr_merged").map((n: any) => n.spaceId)).toEqual([space.id]);
    two.close();
  });

  it("answers an agent's pr_wait and pr_status over the gateway, and lets go when its turn is stopped", async () => {
    const run = (status: string, conclusion: string, completedAt: string) => ({ __typename: "CheckRun", name: "test", workflowName: "CI", status, conclusion, startedAt: "2026-12-06T10:00:00Z", completedAt });
    const at = (rollup: object) => pr("acme", "widgets", 7, { view: { statusCheckRollup: [rollup] } });
    const gh = fakeGh({ prs: { "acme/widgets#7": at(run("IN_PROGRESS", "", "0001-01-01T00:00:00Z")) } });
    app = await createApp({ home: tempDir("realm-watch-home-"), port: 0, codeReview: { gh: gh.command }, adapters: { fake: new FakeAdapter({ script: [] }) } });
    const rpc = await wsClient(app.port);
    const profile = await rpc.call("profiles.create", { name: "Work" });
    const space = await rpc.call("spaces.create", { profileId: profile.id, name: "Widgets" });
    git(space.folderPath, "init", "-b", "main");
    git(space.folderPath, "remote", "add", "origin", "https://github.com/acme/widgets.git");
    const make = (by?: string) => app!.sessions.create({ spaceId: space.id, agentKind: "fake", projectId: null, model: null, effort: null, permissionMode: "default",
      ...(by ? { dispatchedBy: { kind: "agent_run" as const, sessionId: by } } : {}) }).session;
    const lead = make();
    const child = make(lead.id);
    // What the sub-agent's log holds once it has opened its request.
    const event = app.db.prepare("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, 1, ?, ?)");
    event.run(child.id, "tool_call", JSON.stringify({ toolUseId: "t1", name: "Bash", input: { command: "gh pr create --fill" }, parentToolUseId: null }));
    event.run(child.id, "tool_result", JSON.stringify({ toolUseId: "t1", content: `${URL}\n`, isError: false }));

    const cfg = app.gateway.register(lead.id, space.id) as Extract<McpServerConfig, { url: string }>;
    const client = new Client({ name: "t", version: "1.0.0" }, { capabilities: {} });
    await client.connect(new StreamableHTTPClientTransport(new globalThis.URL(cfg.url), { requestInit: { headers: cfg.headers } }));
    const call = async (name: string, args: object) => {
      const r = await client.callTool({ name: `realm-workspace__${name}`, arguments: { ...args } });
      return (r.content as { text: string }[]).map((c) => c.text).join("\n");
    };
    expect(await call("pr_status", {})).toContain('acme/widgets#7 "Change 7", head abc1234: 1 check: 1 running');

    const stopped = call("pr_wait", { pr: "7" });
    await waitFor(() => app!.prWatcher.holders(ref).some((h) => h.startsWith(`agent:${lead.id}`)));
    await app.sessions.interrupt(lead.id);
    expect(await stopped).toContain("cancelled");
    expect(app.prWatcher.holders(ref)).toEqual([]);

    gh.set({ prs: { "acme/widgets#7": at({ ...run("COMPLETED", "FAILURE", "2026-12-06T10:05:00Z"), detailsUrl: "https://github.com/acme/widgets/actions/runs/1" }) } });
    const answered = call("pr_wait", { pr: "7" });
    // Somebody opens the request in a tab: the wait hears that read, and need not make its own.
    await rpc.call("codeReview.watch", { ref, holder: "tab:item1" });
    const answer = await answered;
    expect(answer).toContain("Every check is done, and not all passed.");
    expect(answer).toContain("- failed: test (CI) https://github.com/acme/widgets/actions/runs/1");
    await client.close();
    rpc.close();
  });

  it("refuses to watch without gh, and keeps no holder for it", async () => {
    app = await createApp({ home: tempDir("realm-watch-home-"), port: 0 });
    const rpc = await wsClient(app.port);
    await expect(rpc.call("codeReview.watch", { ref, holder: "tab:item1" })).rejects.toMatchObject({ code: "GH_MISSING" });
    expect(app.prWatcher.holders(ref)).toEqual([]);
    rpc.close();
  });
});
