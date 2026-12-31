import { describe, expect, it, afterEach } from "vitest";
import WebSocket from "ws";
import { existsSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { NOTIFICATIONS_SLACK_WEBHOOK_KEY, sessionEvent } from "@realm/contracts";
import { createApp, type App } from "../app";
import { SessionEventsStore } from "../store/sessions";
import type { Simctl } from "../simulators/simctl";
import { waitFor } from "../test-utils";

let app: App;
afterEach(async () => { await app?.close(); });

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: any) => void>(); const events: any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<any>((res, rej) => {
    const id = String(++n);
    const timer = setTimeout(() => { pending.delete(id); rej(new Error(`rpc ${method} (#${id}) timed out`)); }, 5000);
    pending.set(id, (v) => { clearTimeout(timer); res(v); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { call, events, close: () => ws.close() };
}

async function boot() {
  const home = tempDir("realm-home-");
  app = await createApp({ home, port: 0 });
  const c = await client(app.port);
  return { home, c };
}

describe("rpc methods", () => {
  it("profiles.delete stops a profile's terminals and sessions the way deleting each space would, and refuses the last profile", async () => {
    const { c } = await boot();
    // createApp seeds "Personal" on a fresh home; Work is the one being deleted.
    const [personal] = (await c.call("profiles.list", {})).result;
    const work = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: work.id, name: "Versed" })).result;
    const keep = (await c.call("spaces.create", { profileId: personal.id, name: "Notes" })).result;
    const { terminalId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    const kept = (await c.call("terminals.create", { spaceId: keep.id })).result.terminalId as string;
    const { session } = (await c.call("sessions.create", { spaceId: space.id, agentKind: "claude" })).result;
    expect(app.terminals.has(terminalId)).toBe(true);
    expect((await c.call("profiles.usage", { id: work.id })).result).toEqual({ spaces: 1, sessions: 1 });

    expect((await c.call("profiles.delete", { id: work.id })).result).toEqual({ ok: true });
    // THE mutant: drop the row and let the cascade take the rest — the pty would outlive its row.
    expect(app.terminals.has(terminalId)).toBe(false);
    expect((await c.call("sessions.get", { id: session.id })).error.code).toBe("NOT_FOUND");
    expect((await c.call("spaces.list", {})).result.map((sp: { id: string }) => sp.id)).toEqual([keep.id]);
    await waitFor(() => ["profiles.changed", "spaces.changed"].every((e) => c.events.some((x) => x.event === e)));

    // The last profile is refused BEFORE anything of it is stopped — a refusal that had already closed
    // its terminals would have taken the work and kept the profile.
    const refused = await c.call("profiles.delete", { id: personal.id });
    expect(refused.error.code).toBe("LAST_PROFILE");
    expect((await c.call("spaces.list", {})).result).toHaveLength(1);
    expect(app.terminals.has(kept)).toBe(true);
    c.close();
  });

  it("spaces.setGroups round-trips the whole set; setLayout still writes just the active group", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    // A brand-new space already reports one derived "Main" group (no groups_json is written until now).
    expect(space.groups.groups).toHaveLength(1);
    expect(space.groups.groups[0].name).toBe("Main");
    const groups = {
      groups: [
        { id: "01ARZ3NDEKTSV4RRFFQ69G5F01", name: "Ship", layout: { type: "leaf", id: "L1", itemId: null }, zoomedLeafId: "L1" },
        { id: "01ARZ3NDEKTSV4RRFFQ69G5F02", name: "Read", layout: { type: "leaf", id: "L2", itemId: null }, zoomedLeafId: null },
      ],
      activeGroupId: "01ARZ3NDEKTSV4RRFFQ69G5F02",
    };
    const saved = (await c.call("spaces.setGroups", { id: space.id, groups })).result;
    expect(saved.groups).toEqual(groups);
    expect(saved.layout).toEqual({ type: "leaf", id: "L2", itemId: null }); // the ACTIVE group's tree
    expect((await c.call("spaces.list", {})).result[0].groups).toEqual(groups);
    // setLayout is now "replace the active group's tree" — the other group, and every name, survive.
    const after = (await c.call("spaces.setLayout", { id: space.id, layout: { type: "leaf", id: "L9", itemId: null } })).result;
    expect(after.groups.groups.map((g: { name: string }) => g.name)).toEqual(["Ship", "Read"]);
    expect(after.groups.groups[1].layout).toEqual({ type: "leaf", id: "L9", itemId: null });
    expect(after.groups.groups[0].zoomedLeafId).toBe("L1"); // the untouched group kept its focus
    await waitFor(() => c.events.some((x) => x.event === "spaces.changed"));
    c.close();
  });

  it("full flow: profile → space → item → layout, with change events", async () => {
    const { home, c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    expect(prof.icon).toBe("user");
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    expect(space.folderPath).toContain("versed");
    const item = (await c.call("items.create", { spaceId: space.id, kind: "terminal", title: "zsh", refId: space.id })).result;
    const layout = { type: "leaf", id: "L1", itemId: item.id };
    const updated = (await c.call("spaces.setLayout", { id: space.id, layout })).result;
    expect(updated.layout).toEqual(layout);
    const listed = (await c.call("spaces.list", {})).result;
    expect(listed).toHaveLength(1);
    expect(listed[0].layout).toEqual(layout); // survives the SQLite round-trip unchanged
    // Legacy pre-Plan-4 leaf shape migrates on parse: the server stores and returns the one-item form.
    const legacy = { type: "leaf", id: "L2", tabs: [item.id, "01ARZ3NDEKTSV4RRFFQ69G5FAV"], activeTab: item.id };
    const migrated = (await c.call("spaces.setLayout", { id: space.id, layout: legacy })).result;
    expect(migrated.layout).toEqual({ type: "leaf", id: "L2", itemId: item.id });
    expect((await c.call("spaces.list", {})).result[0].layout).toEqual({ type: "leaf", id: "L2", itemId: item.id });
    await waitFor(() => ["profiles.changed", "spaces.changed", "items.changed"].every((e) => c.events.some((x) => x.event === e)));
    const info = (await c.call("system.info", {})).result;
    expect(info.realmHome).toBe(home);
    // A Mac sends voice mode's mark to a computer only when it says it keeps it.
    expect(info.features).toContain("spoken");
    // The under-strip's machine label (Plan 12 W1): always a non-empty name, whatever the host calls itself.
    expect(typeof info.machineName).toBe("string");
    expect(info.machineName.length).toBeGreaterThan(0);
    // The greeting's name, on the other hand, is allowed to be unknown — a host with no real name on
    // the account answers "", and the hero greets the space instead.
    expect(typeof info.userName).toBe("string");
    c.close();
  });

  it("items.listAll spans spaces, newest-updated first", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const s1 = (await c.call("spaces.create", { profileId: prof.id, name: "One" })).result;
    const s2 = (await c.call("spaces.create", { profileId: prof.id, name: "Two" })).result;
    const a = (await c.call("items.create", { spaceId: s1.id, kind: "terminal", title: "a", refId: s1.id })).result;
    const b = (await c.call("items.create", { spaceId: s2.id, kind: "terminal", title: "b", refId: s2.id })).result;
    await new Promise((r) => setTimeout(r, 5)); // updated_at has ms resolution
    await c.call("items.update", { id: a.id, title: "a2" }); // touch a: it becomes the newest
    const all = (await c.call("items.listAll", {})).result;
    expect(all.map((i: { id: string }) => i.id)).toEqual([a.id, b.id]);
    expect(all.map((i: { spaceId: string }) => i.spaceId)).toEqual([s1.id, s2.id]);
    c.close();
  });

  it("terminals.create makes an item titled after its cwd basename and streams data events", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const { terminalId, itemId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    expect(itemId).toBeTruthy();
    const items = (await c.call("items.list", { spaceId: space.id })).result;
    expect(items.map((i: any) => i.id)).toEqual([itemId]);
    expect(items[0].refId).toBe(terminalId);
    // Auto-title (U-M1): the cwd basename, not a generic "Terminal".
    expect(items[0].title).toBe(space.folderPath.split("/").pop());
    expect(items[0].title).not.toBe("Terminal");
    await c.call("terminals.write", { terminalId, data: "echo REALM_RPC_OK\n" });
    const termData = () => c.events.filter((e) => e.event === "terminal.data").map((e) => e.payload.data).join("");
    await waitFor(() => termData().includes("REALM_RPC_OK"));
    await c.call("terminals.close", { terminalId });
    c.close();
  });

  it("closing a terminal removes its item and pty", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const { terminalId, itemId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    expect(app.terminals.has(terminalId)).toBe(true);
    const r = await c.call("terminals.close", { terminalId });
    expect(r.ok).toBe(true);
    expect(app.terminals.has(terminalId)).toBe(false);
    const items = (await c.call("items.list", { spaceId: space.id })).result;
    expect(items.map((i: any) => i.id)).not.toContain(itemId);
    // second close → NOT_FOUND
    expect((await c.call("terminals.close", { terminalId })).error.code).toBe("NOT_FOUND");
    c.close();
  });

  it("items.delete on a terminal item closes the pty", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const { terminalId, itemId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    expect((await c.call("items.delete", { id: itemId })).ok).toBe(true);
    expect(app.terminals.has(terminalId)).toBe(false);
    expect((await c.call("items.list", { spaceId: space.id })).result).toEqual([]);
    c.close();
  });

  it("deleting a space closes its terminals", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const a = (await c.call("terminals.create", { spaceId: space.id })).result;
    const b = (await c.call("terminals.create", { spaceId: space.id })).result;
    expect(app.terminals.has(a.terminalId)).toBe(true);
    expect((await c.call("spaces.delete", { id: space.id })).ok).toBe(true);
    expect(app.terminals.has(a.terminalId)).toBe(false);
    expect(app.terminals.has(b.terminalId)).toBe(false);
    expect((await c.call("spaces.list", {})).result).toEqual([]);
    c.close();
  });

  it("when the shell exits on its own the item survives (UI shows exited) and terminal.exit is broadcast", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "S" })).result;
    const { terminalId, itemId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    await c.call("terminals.write", { terminalId, data: "exit\n" });
    await waitFor(() => c.events.some((e) => e.event === "terminal.exit" && e.payload.terminalId === terminalId));
    expect(app.terminals.has(terminalId)).toBe(false);
    const items = (await c.call("items.list", { spaceId: space.id })).result;
    expect(items.map((i: any) => i.id)).toContain(itemId);
    // closing after exit still cleans up the item
    expect((await c.call("terminals.close", { terminalId })).ok).toBe(true);
    expect((await c.call("items.list", { spaceId: space.id })).result).toEqual([]);
    c.close();
  });
  it("spaces.list is global and spaces.reorder + settings work over rpc", async () => {
    const home = tempDir("realm-home-"); app = await createApp({ home, port: 0 });
    const c = await client(app.port);
    const p1 = (await c.call("profiles.create", { name: "Work" })).result;
    const p2 = (await c.call("profiles.create", { name: "School" })).result;
    const a = (await c.call("spaces.create", { profileId: p1.id, name: "A" })).result;
    const b = (await c.call("spaces.create", { profileId: p2.id, name: "B" })).result;
    expect((await c.call("spaces.list", {})).result.map((s: { id: string }) => s.id)).toEqual([a.id, b.id]);
    await c.call("spaces.reorder", { ids: [b.id, a.id] });
    expect((await c.call("spaces.list", {})).result.map((s: { id: string }) => s.id)).toEqual([b.id, a.id]);
    await c.call("settings.set", { key: "ui.activeSpaceId", value: b.id });
    expect((await c.call("settings.get", { key: "ui.activeSpaceId" })).result).toEqual({ value: b.id });
    await c.call("settings.set", { key: "ui.activeSpaceId" });
    expect((await c.call("settings.get", { key: "ui.activeSpaceId" })).result).toEqual({ value: null });
    expect((await c.call("spaces.update", { id: a.id, color: "red" })).ok).toBe(false);
    c.close();
  });
  it("settings.set tells every open window, so a theme set over rpc shows without a reload", async () => {
    const { c } = await boot();
    const window = await client(app.port);
    await c.call("settings.set", { key: "ui.themeName.dark", value: "github" });
    await c.call("settings.set", { key: "ui.theme", value: "dark" });
    await waitFor(() => window.events.filter((e) => e.event === "settings.changed").length === 2);
    expect(window.events.filter((e) => e.event === "settings.changed").map((e) => e.payload)).toEqual([
      { key: "ui.themeName.dark", value: "github" },
      { key: "ui.theme", value: "dark" },
    ]);
    window.close();
    c.close();
  });
  it("settings.set tells no socket of a setting no window applies live, so a webhook never goes out to the CLI's token", async () => {
    const { c } = await boot();
    const listener = await client(app.port);
    await c.call("settings.set", { key: NOTIFICATIONS_SLACK_WEBHOOK_KEY, value: "https://hooks.example/secret" });
    await c.call("settings.set", { key: "ui.themeName.dark", value: "github" });
    await waitFor(() => listener.events.some((e) => e.event === "settings.changed"));
    expect(listener.events.filter((e) => e.event === "settings.changed").map((e) => e.payload)).toEqual([{ key: "ui.themeName.dark", value: "github" }]);
    listener.close();
    c.close();
  });
  it("spaces.folderFor names the folder spaces.create then makes — the -2 included — and makes nothing itself", async () => {
    /* The New space sheet prints this as where a space without a folder will work. THE mutants: an
       answer that drifts from create's (a second slugify, a forgotten collision), or an ask that
       makes the folder it was only asked about. */
    const { home, c } = await boot();
    const work = (await c.call("profiles.create", { name: "My Work!" })).result;
    const first = (await c.call("spaces.folderFor", { profileId: work.id, name: "Cider App" })).result.path;
    expect(first).toBe(join(home, "my-work", "cider-app"));
    expect(existsSync(first)).toBe(false);
    expect((await c.call("spaces.create", { profileId: work.id, name: "Cider App" })).result.folderPath).toBe(first);
    const next = (await c.call("spaces.folderFor", { profileId: work.id, name: "Cider App" })).result.path;
    expect(next).toBe(`${first}-2`);
    expect((await c.call("spaces.create", { profileId: work.id, name: "Cider App" })).result.folderPath).toBe(next);
    expect((await c.call("spaces.folderFor", { profileId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", name: "X" })).error.code).toBe("NOT_FOUND");
    c.close();
  });
});

/** Plan 7 W2 over the wire: the contract shapes, the broadcast, and the sessions.create seam. */
describe("environments over rpc", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

  async function bootRepoSpace() {
    const { home, c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    git(space.folderPath, "init", "-b", "main");
    writeFileSync(join(space.folderPath, "a.txt"), "one\n");
    git(space.folderPath, "add", "."); git(space.folderPath, "commit", "-m", "init");
    return { home, c, space };
  }

  it("creates a worktree, lists it, and broadcasts environments.changed", async () => {
    const { c, space } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "Fix login" })).result;
    expect(env).toMatchObject({ kind: "worktree", branch: "realm/fix-login", spaceId: space.id });
    expect(env.portBlockStart).toBeGreaterThan(0);
    expect(existsSync(env.path)).toBe(true);
    await waitFor(() => c.events.some((e) => e.event === "environments.changed" && e.payload.spaceId === space.id));
    const listed = (await c.call("environments.list", { spaceId: space.id })).result;
    expect(listed.map((e: any) => e.kind).sort()).toEqual(["primary", "worktree"]);
    c.close();
  });

  it("projects.open broadcasts environments.changed, so the window lists the folder's checkout (realm repo add)", async () => {
    const { c } = await boot();
    await c.call("profiles.create", { name: "Work" });
    const folder = tempDir("realm-folder-");
    const opened = (await c.call("projects.open", { path: folder })).result;
    expect(opened.environment).toMatchObject({ spaceId: opened.space.id });
    await waitFor(() => c.events.some((e) => e.event === "environments.changed" && e.payload.spaceId === opened.space.id), { timeout: 2000 });
    c.close();
  });

  it("environments.forProject makes a project's checkout once, tells the window, and refuses a folder that is gone", async () => {
    const { c, space } = await bootRepoSpace();
    const folder = tempDir("realm-folder-");
    const project = (await c.call("projects.create", { spaceId: space.id, name: "Parser", rootPath: folder })).result;
    const made = (await c.call("environments.forProject", { projectId: project.id })).result;
    expect(made).toMatchObject({ spaceId: space.id, path: folder, kind: "checkout" });
    await waitFor(() => c.events.some((e) => e.event === "environments.changed" && e.payload.spaceId === space.id), { timeout: 2000 });
    expect((await c.call("environments.forProject", { projectId: project.id })).result.id).toBe(made.id);
    const gone = (await c.call("projects.create", { spaceId: space.id, name: "Gone", rootPath: join(folder, "gone") })).result;
    expect(await c.call("environments.forProject", { projectId: gone.id })).toMatchObject({ ok: false, error: { code: "PATH_NOT_DIRECTORY" } });
    c.close();
  });

  it("sessions.create records the user-dispatch origin ONLY when userDispatched is claimed (Plan 13 W2)", async () => {
    const { c, space } = await bootRepoSpace();
    const plain = (await c.call("sessions.create", { spaceId: space.id, agentKind: "claude" })).result.session;
    expect(plain.dispatchedBy).toBeNull(); // absence IS the ordinary case — nothing invented
    const dispatched = (await c.call("sessions.create", { spaceId: space.id, agentKind: "claude", userDispatched: true })).result.session;
    expect(dispatched.dispatchedBy).toEqual({ kind: "user-dispatch", sessionId: null });
    // The wire cannot claim an AGENT origin: userDispatched is a boolean, not a DispatchedBy.
    const forged = await c.call("sessions.create", { spaceId: space.id, agentKind: "claude", dispatchedBy: { kind: "agent_run", sessionId: plain.id } });
    if (forged.ok) expect(forged.result.session.dispatchedBy).toBeNull(); // unknown param ignored, never honored
    c.close();
  });

  it("lists the branches a worktree can start from, starts one from a base, and removes it keeping its branch", async () => {
    const { c, space } = await bootRepoSpace();
    const branches = (await c.call("environments.branches", { spaceId: space.id })).result;
    expect(branches.current).not.toBeNull();
    expect(branches.branches).toContain(branches.current);
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "kept", base: branches.current })).result;
    expect(env.branch).toBe("realm/kept");
    const bad = await c.call("environments.createWorktree", { spaceId: space.id, title: "nope", base: "no-such-branch" });
    expect(bad.error.code).toBe("WORKTREE_BAD_BASE");

    const ok = await c.call("environments.removeWorktree", { id: env.id, deleteBranch: false });
    expect(ok.ok).toBe(true);
    expect(existsSync(env.path)).toBe(false);
    // THE MUTANT: the flag dropped on the wire — the branch would be gone.
    expect((await c.call("environments.branches", { spaceId: space.id })).result.branches).toContain("realm/kept");
    c.close();
  });

  it("reports the hazard, refuses without a matching acknowledgement, then removes", async () => {
    const { c, space } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "risk" })).result;
    writeFileSync(join(env.path, "work.txt"), "hours\n");

    const st = (await c.call("environments.worktreeStatus", { id: env.id })).result;
    expect(st).toMatchObject({ environmentId: env.id, branch: "realm/risk", present: true, dirtyFiles: 1, unpushedCommits: 0, removable: true, blockedBy: null });

    const refused = await c.call("environments.removeWorktree", { id: env.id });
    expect(refused.ok).toBe(false);
    expect(refused.error.code).toBe("WORKTREE_UNSAFE");
    expect(existsSync(env.path)).toBe(true);

    const wrong = await c.call("environments.removeWorktree", { id: env.id, acknowledge: { dirtyFiles: 0, unpushedCommits: 0 } });
    expect(wrong.error.code).toBe("WORKTREE_UNSAFE");
    expect(existsSync(env.path)).toBe(true);

    const ok = await c.call("environments.removeWorktree", { id: env.id, acknowledge: { dirtyFiles: st.dirtyFiles, unpushedCommits: st.unpushedCommits } });
    expect(ok.ok).toBe(true);
    expect(existsSync(env.path)).toBe(false);
    expect((await c.call("environments.list", { spaceId: space.id })).result.map((e: any) => e.kind)).toEqual(["primary"]);
    c.close();
  });

  // MUTANT: removal reachable for `primary`, over the wire this time.
  it("refuses to remove a space's own checkout however it is asked", async () => {
    const { c, space } = await bootRepoSpace();
    // The primary environment is created lazily, on the first thing that needs a cwd.
    await c.call("sessions.create", { spaceId: space.id, agentKind: "claude" });
    const primary = (await c.call("environments.list", { spaceId: space.id })).result.find((e: any) => e.kind === "primary");
    expect(primary).toBeDefined();
    for (const acknowledge of [null, { dirtyFiles: 0, unpushedCommits: 0 }, { dirtyFiles: 99, unpushedCommits: 99 }]) {
      const r = await c.call("environments.removeWorktree", { id: primary.id, acknowledge });
      expect(r.ok).toBe(false);
      expect(r.error.code).toBe("ENVIRONMENT_PRIMARY");
    }
    expect(existsSync(join(space.folderPath, "a.txt"))).toBe(true);
    expect(git(space.folderPath, "branch", "--list", "main").trim()).not.toBe("");
    c.close();
  });

  it("environments.delete will not forget a worktree row and strand its directory", async () => {
    const { c, space } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "kept" })).result;
    const r = await c.call("environments.delete", { id: env.id });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("ENVIRONMENT_IS_WORKTREE");
    expect(existsSync(env.path)).toBe(true);
    // Still reachable through the operation that takes the directory with it.
    expect((await c.call("environments.removeWorktree", { id: env.id, acknowledge: { dirtyFiles: 0, unpushedCommits: 1 } })).ok).toBe(true);
    expect(existsSync(env.path)).toBe(false);
    c.close();
  });

});

/** Plan 7 W3 over the wire: the diff contract, the write verbs, and the cache invalidation that
 *  makes the composer's chips agree with the pane. */
describe("diff and the git write path over rpc", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

  async function bootRepoSpace() {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const cwd = space.folderPath;
    git(cwd, "init", "-b", "main");
    git(cwd, "config", "user.email", "t@example.com");
    git(cwd, "config", "user.name", "t");
    git(cwd, "config", "commit.gpgsign", "false");
    writeFileSync(join(cwd, "a.txt"), "one\n");
    writeFileSync(join(cwd, "b.txt"), "two\n");
    git(cwd, "add", "."); git(cwd, "commit", "-m", "init");
    return { c, space, cwd };
  }

  it("lists changed files and fetches one file's patch", async () => {
    const { c, cwd } = await bootRepoSpace();
    writeFileSync(join(cwd, "a.txt"), "one\ntwo\n");
    const summary = (await c.call("workspace.diff", { cwd })).result;
    expect(summary.branch).toBe("main");
    expect(summary.files).toEqual([expect.objectContaining({ path: "a.txt", staged: false, unstaged: true, additions: 1 })]);
    const patch = (await c.call("workspace.fileDiff", { cwd, path: "a.txt", staged: false })).result;
    expect(patch.hunks[0].lines.filter((l: any) => l.kind === "add").map((l: any) => l.text)).toEqual(["two"]);
    c.close();
  });

  it("stages and unstages one file, broadcasting workspace.changed both times", async () => {
    const { c, cwd } = await bootRepoSpace();
    writeFileSync(join(cwd, "a.txt"), "A\n");
    writeFileSync(join(cwd, "b.txt"), "B\n");
    expect((await c.call("workspace.stage", { cwd, paths: ["a.txt"] })).result).toEqual({ ok: true });
    await waitFor(() => c.events.some((e) => e.event === "workspace.changed" && e.payload.cwd === cwd));
    let summary = (await c.call("workspace.diff", { cwd })).result;
    expect(summary.files.find((f: any) => f.path === "a.txt")).toMatchObject({ staged: true, unstaged: false });
    expect(summary.files.find((f: any) => f.path === "b.txt")).toMatchObject({ staged: false, unstaged: true });

    expect((await c.call("workspace.unstage", { cwd, paths: ["a.txt"] })).result).toEqual({ ok: true });
    summary = (await c.call("workspace.diff", { cwd })).result;
    expect(summary.files.find((f: any) => f.path === "a.txt")).toMatchObject({ staged: false, unstaged: true });
    c.close();
  });

  it("refuses a path that leaves the checkout", async () => {
    const { c, cwd } = await bootRepoSpace();
    const r = await c.call("workspace.stage", { cwd, paths: ["../escape.txt"] });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("INVALID_PARAMS");
    c.close();
  });

  it("ships a commit and refreshes gitInfo inside its own TTL", async () => {
    const { c, cwd } = await bootRepoSpace();
    writeFileSync(join(cwd, "a.txt"), "A\n");
    await c.call("workspace.stage", { cwd, paths: ["a.txt"] });
    // Warm the gitInfo cache so the assertion below is about invalidation, not about a cold read.
    expect((await c.call("workspace.gitInfo", { cwd })).result.dirty).toBe(1);
    const ship = (await c.call("workspace.ship", { cwd, commit: true, message: "one change", push: false, openPr: false })).result;
    expect(ship.commit).toMatchObject({ state: "committed", subject: "one change" });
    expect(ship.push.state).toBe("skipped");
    expect(ship.pr.state).toBe("skipped");
    // The 3s TTL has not expired; only the explicit invalidation can make this 0.
    expect((await c.call("workspace.gitInfo", { cwd })).result.dirty).toBe(0);
    c.close();
  });

  it("refuses a blank commit message over the wire, leaving the index alone", async () => {
    const { c, cwd } = await bootRepoSpace();
    writeFileSync(join(cwd, "a.txt"), "A\n");
    await c.call("workspace.stage", { cwd, paths: ["a.txt"] });
    const r = await c.call("workspace.ship", { cwd, commit: true, message: "  ", push: false, openPr: false });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("COMMIT_EMPTY_MESSAGE");
    expect(git(cwd, "log", "--oneline").trim().split("\n")).toHaveLength(1);
    expect((await c.call("workspace.diff", { cwd })).result.files[0]).toMatchObject({ staged: true });
    c.close();
  });

});

/** The durable ship log over the wire (Plan 14 W1): attribution, listing, and the broadcast. The
 *  WHEN-a-row-logs rules live in git-write.test.ts; the cursor rules in store/ships.test.ts. */
describe("the ship log over rpc", () => {
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });

  async function bootRepoSpace() {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const cwd = space.folderPath;
    git(cwd, "init", "-b", "main");
    git(cwd, "config", "user.email", "t@example.com");
    git(cwd, "config", "user.name", "t");
    git(cwd, "config", "commit.gpgsign", "false");
    writeFileSync(join(cwd, "a.txt"), "one\n");
    git(cwd, "add", "."); git(cwd, "commit", "-m", "init");
    return { c, space, cwd };
  }

  it("a ship that names its environment writes a row, lists it, and broadcasts ships.changed", async () => {
    const { c, space } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "log me" })).result;
    writeFileSync(join(env.path, "a.txt"), "edited\n");
    await c.call("workspace.stage", { cwd: env.path, paths: ["a.txt"] });
    const ship = (await c.call("workspace.ship", { cwd: env.path, commit: true, message: "one change", push: false, openPr: false, environmentId: env.id })).result;
    expect(ship.commit.state).toBe("committed");
    await waitFor(() => c.events.some((e) => e.event === "ships.changed" && e.payload.spaceId === space.id));
    const { ships, nextCursor } = (await c.call("ships.list", { spaceId: space.id })).result;
    expect(nextCursor).toBeNull();
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ environmentId: env.id, spaceId: space.id, branch: "realm/log-me",
      subject: "one change", prUrl: null, pushState: "skipped" });
    expect(ships[0].sha).toBe(git(env.path, "rev-parse", "HEAD").trim());
    c.close();
  });

  it("refuses an environment whose path is not the shipped cwd — nothing mis-files silently", async () => {
    const { c, space, cwd } = await bootRepoSpace();
    const env = (await c.call("environments.createWorktree", { spaceId: space.id, title: "elsewhere" })).result;
    writeFileSync(join(cwd, "a.txt"), "edited\n");
    await c.call("workspace.stage", { cwd, paths: ["a.txt"] });
    // The space folder's cwd with the WORKTREE's environment id: refused, and no commit happened.
    const r = await c.call("workspace.ship", { cwd, commit: true, message: "m", push: false, openPr: false, environmentId: env.id });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("ENVIRONMENT_MISMATCH");
    expect(git(cwd, "log", "--oneline").trim().split("\n")).toHaveLength(1);
    expect((await c.call("ships.list", { spaceId: space.id })).result.ships).toEqual([]);
    c.close();
  });

  it("an environment-less ship still ships, and logs nothing", async () => {
    const { c, space, cwd } = await bootRepoSpace();
    writeFileSync(join(cwd, "a.txt"), "edited\n");
    await c.call("workspace.stage", { cwd, paths: ["a.txt"] });
    const ship = (await c.call("workspace.ship", { cwd, commit: true, message: "m", push: false, openPr: false })).result;
    expect(ship.commit.state).toBe("committed");
    expect((await c.call("ships.list", { spaceId: space.id })).result.ships).toEqual([]);
    c.close();
  });

  it("ships.list refuses an unknown space instead of answering an empty page", async () => {
    const { c } = await bootRepoSpace();
    const r = await c.call("ships.list", { spaceId: "01ARZ3NDEKTSV4RRFFQ69G5FA9" });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("NOT_FOUND");
    c.close();
  });
});

describe("graphify over rpc", () => {
  /** A path nothing can be installed at, so both tests answer the same on any machine — with or
   *  without graphify actually present. */
  const NO_BIN = "/nonexistent/graphify";

  it("graphify.probe is registered and reports a missing binary rather than failing the call", async () => {
    const { c } = await boot();
    const prev = process.env.REALM_GRAPHIFY_BIN;
    process.env.REALM_GRAPHIFY_BIN = NO_BIN;
    try {
      const r = await c.call("graphify.probe", { force: true });
      // The mutant this kills is dropping the `reg("graphify.probe", …)` line: the service tests keep
      // passing, and the method comes back as an unregistered-method error instead.
      expect(r.ok).toBe(true);
      expect(r.result).toEqual({ available: false, version: null, reason: expect.any(String) });
    } finally {
      if (prev === undefined) delete process.env.REALM_GRAPHIFY_BIN; else process.env.REALM_GRAPHIFY_BIN = prev;
      c.close();
    }
  });

  it("graphify.update is registered and surfaces an unrunnable CLI as GRAPHIFY_FAILED", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Graphed" })).result;
    const prev = process.env.REALM_GRAPHIFY_BIN;
    process.env.REALM_GRAPHIFY_BIN = NO_BIN;
    try {
      const r = await c.call("graphify.update", { spaceId: space.id });
      expect(r.ok).toBe(false);
      // A spawn failure must arrive with a code the client can branch on, not as a bare INTERNAL.
      expect(r.error.code).toBe("GRAPHIFY_FAILED");
    } finally {
      if (prev === undefined) delete process.env.REALM_GRAPHIFY_BIN; else process.env.REALM_GRAPHIFY_BIN = prev;
      c.close();
    }
  });
});

describe("the computer-use allowed-apps list over rpc", () => {
  it("round-trips a space's list through the settings row", async () => {
    const { c } = await boot();
    const prof = (await c.call("profiles.create", { name: "W" })).result;
    const s1 = (await c.call("spaces.create", { profileId: prof.id, name: "One" })).result;
    const s2 = (await c.call("spaces.create", { profileId: prof.id, name: "Two" })).result;

    expect((await c.call("computer.allowedApps.list", { spaceId: s1.id })).result.apps).toEqual([]);
    const set = await c.call("computer.allowedApps.set", { spaceId: s1.id, apps: ["com.apple.TextEdit", "com.apple.Mail"] });
    expect(set.result.apps).toEqual(["com.apple.Mail", "com.apple.TextEdit"]);
    expect((await c.call("computer.allowedApps.list", { spaceId: s1.id })).result.apps).toEqual(["com.apple.Mail", "com.apple.TextEdit"]);
    // The other space is untouched: this is the scope the whole design rests on.
    expect((await c.call("computer.allowedApps.list", { spaceId: s2.id })).result.apps).toEqual([]);
    c.close();
  });

  it("returns NOT_FOUND for a space that is not there, rather than reading a settings row for it", async () => {
    const { c } = await boot();
    for (const method of ["computer.allowedApps.list", "computer.allowedApps.set"]) {
      const r = await c.call(method, { spaceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", apps: [] });
      expect(r.ok, method).toBe(false);
      expect(r.error.code, method).toBe("NOT_FOUND");
    }
    c.close();
  });
});

describe("a simulator's screen over rpc", () => {
  /** A PNG's signature and header, which is all of one its size is read from. */
  const png = (width: number, height: number) => {
    const b = Buffer.alloc(33);
    b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write("IHDR", 12, "latin1");
    b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20);
    return b;
  };

  it("simulators.capture hands back the screen's PNG at the device's size, and keeps no file of it", async () => {
    const home = tempDir("realm-home-");
    const shot = png(1206, 2622);
    const written: string[] = [];
    // Only the capture is asked of simctl here.
    const simctl = { screenshot: async (_udid: string, path: string) => { written.push(path); writeFileSync(path, shot); return { ok: true, detail: "" }; } } as unknown as Simctl;
    app = await createApp({ home, port: 0, simulator: { simctl } });
    const c = await client(app.port);
    const [personal] = (await c.call("profiles.list", {})).result;
    const space = (await c.call("spaces.create", { profileId: personal.id, name: "Versed" })).result;
    const { simulatorId } = (await c.call("simulators.create", { spaceId: space.id, name: "iPhone 17 Pro", udid: "UDID-1" })).result;

    expect((await c.call("simulators.capture", { simulatorId })).result).toEqual({ data: shot.toString("base64"), mimeType: "image/png", width: 1206, height: 2622 });
    // THE MUTANT: capture through `simulators.screenshot`, the keeper — a phone watching would leave a
    // PNG in the space's folder every second or two.
    expect(written).toHaveLength(1);
    expect(existsSync(written[0]!)).toBe(false);
    expect(existsSync(join(space.folderPath, "simulator"))).toBe(false);
    expect((await c.call("simulators.capture", { simulatorId: "01ARZ3NDEKTSV4RRFFQ69G5FAV" })).error.code).toBe("NOT_FOUND");
    c.close();
  });
});

describe("the page about you over rpc", () => {
  it("usage.records is registered and answers a fresh home with its zeros, not an error", async () => {
    // The mutant this kills is dropping the `reg("usage.records", …)` line: the service tests keep
    // passing, and the page's one read comes back as an unregistered method.
    const { c } = await boot();
    const r = await c.call("usage.records", {});
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({
      tokens: { input: 0, output: 0 }, peakDay: null, longestTurn: null,
      streak: { current: { days: 0 }, longest: { days: 0 } },
    });
    c.close();
  });

  it("cloud.spend is registered and answers from the fixture without calling a provider", async () => {
    const fixture = join(tempDir("realm-cloud-fixture-"), "cloud.json");
    const snapshot = { providers: [], machines: [], machinesAsOf: 1 };
    writeFileSync(fixture, JSON.stringify(snapshot));
    process.env.REALM_CLOUD_SPEND_FIXTURE = fixture;
    try {
      const { c } = await boot();
      expect(await c.call("cloud.spend", {})).toMatchObject({ ok: true, result: snapshot });
      c.close();
    } finally {
      delete process.env.REALM_CLOUD_SPEND_FIXTURE;
    }
  });

  it("cloud.setCredit keeps the AWS credit in settings, and refuses a negative amount", async () => {
    const { c } = await boot();
    expect(await c.call("cloud.setCredit", { provider: "aws", amount: 500 })).toMatchObject({ ok: true });
    expect((await c.call("settings.get", { key: "cloud.aws.credit" })).result).toEqual({ value: 500 });
    expect(await c.call("cloud.setCredit", { provider: "aws", amount: -1 })).toMatchObject({ ok: false });
    c.close();
  });

  it("cloud.disconnect refuses AWS without REALM_AWS_HOSTS=1, before touching the Keychain", async () => {
    const { c } = await boot();
    expect(await c.call("cloud.disconnect", { provider: "aws" })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/cannot disconnect aws/) } });
    expect(await c.call("cloud.disconnect", { provider: "hetzner" })).toMatchObject({ ok: false });
    c.close();
  });

  it("avatar.set copies the picture into the home, tells every window, and avatar.clear takes it back", async () => {
    const { home, c } = await boot();
    const picked = join(tempDir("realm-avatar-pick-"), "me.png");
    writeFileSync(picked, "png");
    expect((await c.call("avatar.get", {})).result).toEqual({ path: null });
    const set = (await c.call("avatar.set", { path: picked })).result;
    expect(set.path.startsWith(join(home, "avatar"))).toBe(true);
    expect((await c.call("avatar.get", {})).result).toEqual({ path: set.path });
    await waitFor(() => c.events.some((x) => x.event === "avatar.changed" && x.payload?.path === set.path));
    expect((await c.call("avatar.clear", {})).result).toEqual({ path: null });
    expect(existsSync(set.path)).toBe(false);
    await waitFor(() => c.events.some((x) => x.event === "avatar.changed" && x.payload?.path === null));
    c.close();
  });
});

describe("a session's harness agents over rpc", () => {
  it("sessions.harnessAgents is registered, reads the session's launches before the seq, and refuses a session that is not there", async () => {
    // The mutant this kills is dropping the `reg(…)` line: the store's tests keep passing, and a long
    // lead's Agents tab comes back from its one read with an unregistered method.
    const { c } = await boot();
    const [personal] = (await c.call("profiles.list", {})).result;
    const space = (await c.call("spaces.create", { profileId: personal.id, name: "Versed" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: space.id, agentKind: "claude", title: "Lead" })).result;
    const log = new SessionEventsStore(app.db);
    const launched = log.append(session.id, sessionEvent("tool_call", { toolUseId: "a1", name: "Agent", input: { description: "Dig" }, parentToolUseId: null }, 10)).seq;
    const held = log.append(session.id, sessionEvent("user_message", { text: "Next", attachments: [] }, 11)).seq;
    const answered = log.append(session.id, sessionEvent("tool_result", { toolUseId: "a1", content: "Found it.", isError: false }, 12)).seq;
    expect((await c.call("sessions.harnessAgents", { id: session.id, beforeSeq: held })).result.map((e: { seq: number }) => e.seq)).toEqual([launched, answered]);
    expect((await c.call("sessions.harnessAgents", { id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", beforeSeq: held })).error.code).toBe("NOT_FOUND");
    c.close();
  });
});

describe("saved turns over rpc", () => {
  it("sessions.setSaved keeps a prompt by its event and tells every window; sessions.saved and library.saved read it back", async () => {
    // The mutants this kills are the three `reg(…)` lines and the broadcast: the store's own tests keep
    // passing without any of them, and a track in another window would go on showing the old set.
    const { c } = await boot();
    const [personal] = (await c.call("profiles.list", {})).result;
    const space = (await c.call("spaces.create", { profileId: personal.id, name: "Versed" })).result;
    const { session } = (await c.call("sessions.create", { spaceId: space.id, agentKind: "claude", title: "Org access" })).result;
    const log = new SessionEventsStore(app.db);
    const asked = log.append(session.id, sessionEvent("user_message", { text: "Fix the crash", attachments: [] }, 10)).seq;
    const answered = log.append(session.id, sessionEvent("assistant_text", { messageId: "m1", text: "Fixed." }, 11)).seq;

    expect((await c.call("sessions.setSaved", { id: session.id, seq: asked, saved: true })).result).toEqual({ seqs: [asked] });
    await waitFor(() => c.events.some((x) => x.event === "session.saved" && x.payload?.sessionId === session.id && x.payload.seqs.length === 1));
    expect((await c.call("sessions.saved", { id: session.id })).result).toEqual({ seqs: [asked] });
    const listed = (await c.call("library.saved", { profileId: personal.id })).result;
    expect(listed.total).toBe(1);
    expect(listed.entries[0]).toMatchObject({ sessionId: session.id, seq: asked, text: "Fix the crash", reply: "Fixed.", sessionTitle: "Org access", spaceId: space.id });
    // An answer is not a prompt, and the refusal saves nothing.
    expect((await c.call("sessions.setSaved", { id: session.id, seq: answered, saved: true })).error.code).toBe("INVALID_ARGUMENT");

    c.events.length = 0;
    expect((await c.call("sessions.setSaved", { id: session.id, seq: asked, saved: false })).result).toEqual({ seqs: [] });
    await waitFor(() => c.events.some((x) => x.event === "session.saved" && x.payload?.sessionId === session.id && x.payload.seqs.length === 0));
    expect((await c.call("library.saved", { profileId: personal.id })).result).toEqual({ entries: [], total: 0 });
    c.close();
  });
});
