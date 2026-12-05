import { describe, expect, it, afterEach } from "vitest";
import WebSocket from "ws";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import { screenText } from "./screen";
import { openDatabase, type Db } from "../db/database";
import { RpcServer } from "../rpc/server";
import { ExecutionSandboxService } from "../sandbox/service";
import { ItemsStore } from "../store/items";
import { ProfilesStore } from "../store/profiles";
import { EnvironmentsStore } from "../store/environments";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { RpcError } from "../store/rows";
import { TerminalHistoryStore, TerminalsStore } from "../store/terminals";
import { TERMINALS_HISTORY_KEY } from "@realm/contracts";
import { waitFor } from "../test-utils";
import { TerminalManager } from "./manager";
import { TerminalService, isSandboxRefusal } from "./service";

const apps: App[] = [];
const dbs: Db[] = [];
afterEach(async () => {
  for (const a of apps.splice(0)) await a.close().catch(() => {});
  for (const db of dbs.splice(0)) db.close();
});

async function client(port: number) {
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: any) => void>(); const events: any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<any>((res) => { const id = String(++n); pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  return { call, events, close: () => ws.close() };
}

describe("TerminalService.restoreAll", () => {
  it("respawns ptys for persisted terminal rows on boot; prunes rows whose cwd is gone", async () => {
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId, itemId } = (await c1.call("terminals.create", { spaceId: space.id })).result;
    // A row pointing at a directory that no longer exists (e.g. the user deleted the folder).
    new TerminalsStore(app1.db).insert({ id: "bogus-cwd", spaceId: space.id, cwd: join(home, "does-not-exist"), shell: process.env.SHELL ?? "/bin/zsh" });
    c1.close();
    await app1.close(); // shutdown keeps rows + items

    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    expect(app2.terminals.has(terminalId)).toBe(true);
    expect(app2.terminals.has("bogus-cwd")).toBe(false);
    expect(new TerminalsStore(app2.db).get("bogus-cwd")).toBeNull();
    expect(new TerminalsStore(app2.db).get(terminalId)).not.toBeNull();
    const c2 = await client(app2.port);
    expect((await c2.call("items.list", { spaceId: space.id })).result.map((i: any) => i.id)).toEqual([itemId]);
    const w = await c2.call("terminals.write", { terminalId, data: "echo REALM_RESTORED\n" });
    expect(w.ok).toBe(true);
    await waitFor(() => c2.events.some((e) => e.event === "terminal.data" && e.payload.terminalId === terminalId && String(e.payload.data).includes("REALM_RESTORED")));
    c2.close();
  });

  it("starts no shell at boot: a restored terminal's shell starts when it is first read, typed into or resized", async () => {
    // Every persisted terminal used to get a login shell at boot — 29 on the owner's Mac, five of them
    // for sessions archived weeks ago, each forking powerlevel10k's helpers onto its tty. THE MUTANT:
    // spawning in restoreAll, which brings all 116 processes back.
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await c1.call("terminals.create", { spaceId: space.id })).result.terminalId);
    c1.close();
    await app1.close();

    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    expect(app2.terminals.processes()).toEqual([]);
    expect(app2.terminals.dormantCount()).toBe(3);
    // It exists all the same: a session's own terminal is not torn down and made again for being asleep.
    for (const id of ids) expect(app2.terminals.has(id)).toBe(true);
    const c2 = await client(app2.port);
    // Listing is not looking.
    expect((await c2.call("terminals.list", { spaceId: space.id })).result.map((t: any) => t.running)).toEqual([true, true, true]);
    expect(app2.terminals.processes()).toEqual([]);
    // A pane reading it starts it; the others stay asleep.
    const read = (await c2.call("terminals.read", { terminalId: ids[0], cursor: null })).result;
    expect(read.running).toBe(true);
    expect(app2.terminals.processes().map((p) => p.terminalId)).toEqual([ids[0]]);
    await c2.call("terminals.resize", { terminalId: ids[1], cols: 100, rows: 30 });
    await c2.call("terminals.write", { terminalId: ids[2], data: "echo WOKE_BY_TYPING\n" });
    await waitFor(() => c2.events.some((e) => e.event === "terminal.data" && e.payload.terminalId === ids[2] && String(e.payload.data).includes("WOKE_BY_TYPING")));
    expect(app2.terminals.processes().map((p) => p.terminalId).sort()).toEqual([...ids].sort());
    expect(app2.terminals.dormantCount()).toBe(0);
    c2.close();
  });

  it("reads a woken terminal's screen once its new shell has drawn it, not the blank before", async () => {
    // THE MUTANT: reading the instant the shell is spawned — an agent's first terminal_read, or the
    // password check before terminal_write, then sees nothing at all on a terminal with a prompt.
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c1.call("terminals.create", { spaceId: space.id })).result;
    c1.close();
    await app1.close();
    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    expect(app2.terminals.dormantCount()).toBe(1);
    const screen = await app2.terminals.screen(terminalId);
    expect(screen).not.toBeNull();
    expect(screenText(screen!).trim()).not.toBe("");
  });

  it("waits for a slow shell's first output before reading a woken terminal's screen", async () => {
    // A login shell whose rc takes a second prints nothing for that second. THE MUTANT: counting the
    // silence since spawn as "quiet", which read this screen blank 300 ms in.
    const home = tempDir("realm-home-");
    const shell = join(home, "slow-sh");
    writeFileSync(shell, "#!/bin/sh\nsleep 1\nprintf 'SLOW_READY$ '\nexec cat\n");
    chmodSync(shell, 0o755);
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    new TerminalsStore(app1.db).insert({ id: "slow-shell", spaceId: space.id, cwd: home, shell });
    c1.close();
    await app1.close();
    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    const screen = await app2.terminals.screen("slow-shell");
    expect(screenText(screen!)).toContain("SLOW_READY$");
  });

  it("closes a restored terminal that never started without a shell to kill", async () => {
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c1.call("terminals.create", { spaceId: space.id })).result;
    c1.close();
    await app1.close();
    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    const c2 = await client(app2.port);
    expect((await c2.call("terminals.close", { terminalId })).ok).toBe(true);
    expect(app2.terminals.has(terminalId)).toBe(false);
    expect(new TerminalsStore(app2.db).get(terminalId)).toBeNull();
    // …and nothing reading it afterwards brings a shell back.
    await c2.call("terminals.read", { terminalId, cursor: null });
    expect(app2.terminals.processes()).toEqual([]);
    c2.close();
  });
});

/**
 * The port block (Plan 7 W2) has to reach a real shell, not merely a row — so these assert on what
 * `echo $REALM_PORT_BASE` prints inside the pty.
 */
describe("terminal port blocks", () => {
  const echoed = (c: { events: any[] }, terminalId: string) =>
    c.events.filter((e) => e.event === "terminal.data" && e.payload.terminalId === terminalId).map((e) => String(e.payload.data)).join("");

  it("exports the environment's port block into the shell, and keeps it across a restart", async () => {
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c1.call("terminals.create", { spaceId: space.id })).result;

    const block = (app1.db.prepare("SELECT port_block_start AS s FROM environments WHERE space_id = ?").get(space.id) as { s: number }).s;
    expect(block).toBeGreaterThan(0);
    await c1.call("terminals.write", { terminalId, data: "echo BASE=$REALM_PORT_BASE PORT=$PORT END=$REALM_PORT_END\n" });
    await waitFor(() => echoed(c1, terminalId).includes(`BASE=${block} PORT=${block} END=${block + 9}`));
    c1.close();
    await app1.close();

    // MUTANT: reallocate on restore, or drop the env off restoreAll, and the shell comes back bare.
    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    const c2 = await client(app2.port);
    await c2.call("terminals.write", { terminalId, data: "echo AGAIN=$REALM_PORT_BASE\n" });
    await waitFor(() => echoed(c2, terminalId).includes(`AGAIN=${block}`));
    c2.close();
  });

  /** Output from every `terminal.data` frame this client saw, and the cursor to resume from. */
  const streamed = (c: { events: any[] }, terminalId: string) => {
    const frames = c.events.filter((e) => e.event === "terminal.data" && e.payload.terminalId === terminalId);
    return { text: frames.map((e) => String(e.payload.data)).join(""), last: frames.at(-1)?.payload as { runId: string; seq: number } | undefined };
  };

  it("with history on, a terminal comes back with what it printed before the restart", async () => {
    const home = tempDir("realm-home-");
    const app1 = await createApp({ home, port: 0 }); apps.push(app1);
    const c1 = await client(app1.port);
    await c1.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: true });
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c1.call("terminals.create", { spaceId: space.id, cols: 132, rows: 44 })).result;
    await c1.call("terminals.write", { terminalId, data: "echo SCROLLBACK_MARKER_9F2\n" });
    await waitFor(() => streamed(c1, terminalId).text.includes("SCROLLBACK_MARKER_9F2"));
    c1.close();
    await app1.close(); // closeAll flushes synchronously, so a clean quit loses nothing

    const app2 = await createApp({ home, port: 0 }); apps.push(app2);
    const c2 = await client(app2.port);
    const read = (await c2.call("terminals.read", { terminalId, cursor: null })).result;
    // MUTANT: drop the synchronous flush in closeAll, or read `terminals` instead of
    // `terminal_history`, and the marker is nowhere.
    expect(read.history.data).toContain("SCROLLBACK_MARKER_9F2");
    // It is HISTORY, not live: the shell that printed it is gone, and the pane draws a seam there.
    expect(read.live).not.toContain("SCROLLBACK_MARKER_9F2");
    expect(read.running).toBe(true);
    // Respawned at the size the output was printed at, not the old hardcoded 80x24.
    expect(read.history.cols).toBe(132);
    c2.close();
  });

  it("with history off, nothing reaches the disk — and turning it off purges what was kept", async () => {
    const home = tempDir("realm-home-");
    const app = await createApp({ home, port: 0 }); apps.push(app);
    const c = await client(app.port);
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    await c.call("terminals.write", { terminalId, data: "echo OFF_MARKER\n" });
    await waitFor(() => streamed(c, terminalId).text.includes("OFF_MARKER"));

    const history = new TerminalHistoryStore(app.db);
    app.terminals.flushHistory();
    // Default is off, and off means nothing is written.
    expect(history.count()).toBe(0);
    // …but the in-memory buffer is always on, because it holds bytes already broadcast and is what
    // makes a reattach after a dropped socket show what arrived meanwhile.
    expect((await c.call("terminals.read", { terminalId, cursor: null })).result.live).toContain("OFF_MARKER");

    await c.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: true });
    app.terminals.flushHistory();
    expect(history.count()).toBe(1);
    // MUTANT: make settings.set a plain write and the purge never happens — a switch that leaves
    // yesterday's terminal output on disk is not an off switch.
    await c.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: false });
    expect(history.count()).toBe(0);
    c.close();
  });

  it("a flush writes only the terminals that printed since the last one — an idle Realm writes nothing", async () => {
    const home = tempDir("realm-home-");
    const app = await createApp({ home, port: 0 }); apps.push(app);
    const c = await client(app.port);
    await c.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: true });
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c.call("terminals.create", { spaceId: space.id })).result;
    await c.call("terminals.write", { terminalId, data: "printf 'DIRTY_%s\\n' ONE\n" });
    await waitFor(() => streamed(c, terminalId).text.includes("DIRTY_ONE"));
    const history = new TerminalHistoryStore(app.db);
    const changes = () => (app.db.prepare("SELECT total_changes() AS n").get() as { n: number }).n;

    app.terminals.flushHistory();
    expect(history.get(terminalId)?.data).toContain("DIRTY_ONE");
    // Nothing printed since (the two flushes share one tick, so no pty data can land between them).
    // MUTANT: drop the version check and every tick rewrites every buffer — ~92 KB/s at idle.
    const before = changes();
    app.terminals.flushHistory();
    expect(changes()).toBe(before);

    await c.call("terminals.write", { terminalId, data: "printf 'DIRTY_%s\\n' TWO\n" });
    await waitFor(() => streamed(c, terminalId).text.includes("DIRTY_TWO"));
    app.terminals.flushHistory();
    expect(history.get(terminalId)?.data).toContain("DIRTY_TWO");

    // Off purges; back on, the next flush writes the buffer again though it printed nothing new.
    await c.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: false });
    await c.call("settings.set", { key: TERMINALS_HISTORY_KEY, value: true });
    expect(history.count()).toBe(0);
    app.terminals.flushHistory();
    expect(history.get(terminalId)?.data).toContain("DIRTY_TWO");
    c.close();
  });

  it("a reattaching client gets exactly what it missed, with no gap in seq", async () => {
    const home = tempDir("realm-home-");
    const app = await createApp({ home, port: 0 }); apps.push(app);
    const c1 = await client(app.port);
    const prof = (await c1.call("profiles.create", { name: "Work" })).result;
    const space = (await c1.call("spaces.create", { profileId: prof.id, name: "Versed" })).result;
    const { terminalId } = (await c1.call("terminals.create", { spaceId: space.id })).result;
    /* The marker is assembled by the command, so it exists only in the OUTPUT. With `echo BEFORE_DROP`
       the wait was satisfied by the tty echoing the typed line, the cursor was taken before the
       command had printed, and its output — older than the drop — came back in the catch-up whenever
       the machine was loaded enough to separate the two. */
    await c1.call("terminals.write", { terminalId, data: "printf 'BEFORE_%s\\n' DROP\n" });
    await waitFor(() => streamed(c1, terminalId).text.includes("BEFORE_DROP"));
    const cursor = streamed(c1, terminalId).last!;
    c1.close();

    // Output arrives with nobody listening — the ordinary case once the server outlives the app.
    const c2 = await client(app.port);
    await c2.call("terminals.write", { terminalId, data: "printf 'WHILE_%s\\n' AWAY\n" });
    await waitFor(() => streamed(c2, terminalId).text.includes("WHILE_AWAY"));

    const caught = (await c2.call("terminals.read", { terminalId, cursor })).result;
    expect(caught.runId).toBe(cursor.runId);
    expect(caught.truncated).toBe(false);
    expect(caught.live).toContain("WHILE_AWAY");
    // MUTANT: ignore the cursor and return the whole ring, and the pane draws its own scrollback a
    // second time on every reconnect.
    expect(caught.live).not.toContain("BEFORE_DROP");
    // Nothing before the cursor comes back as history either — the client still has it on screen.
    expect(caught.history).toBeNull();
    c2.close();
  });
});
/**
 * A sandbox refusal must not delete a terminal.
 *
 * `restoreAll`'s catch prunes the row for a spawn it could not repeat — a cwd the user deleted, a
 * shell that is gone. A `SANDBOX_*` throw reaching that same catch would prune EVERY persisted
 * terminal in every space, on one boot, because `sandbox-exec` was missing or a posture was set.
 * That is the worst failure this change can produce and it looks like data loss rather than like a
 * refusal, so it is tested on its own, at the unit the decision lives in.
 */
describe("restoreAll and a refusing sandbox", () => {
  /** A real service whose probe says the mechanism is unavailable — so `wrap` throws
   *  SANDBOX_UNAVAILABLE for any posture but `off`, which is the live failure this guards. */
  const refusingSandbox = (db: Db, home: string) => {
    const s = new ExecutionSandboxService({
      settings: new SettingsStore(db), environments: new EnvironmentsStore(db),
      home, tmpDir: join(home, "tmp"), realmHome: home, platform: "darwin",
      probe: () => ({ available: false, error: "sandbox_unavailable", detail: "/usr/bin/sandbox-exec is missing or not executable." }),
    });
    s.setDefaults({ posture: "workspace-write", network: true });
    return s;
  };

  const harness = (makeSandbox?: (db: Db, home: string) => ExecutionSandboxService) => {
    const home = tempDir("realm-term-sandbox-");
    const db = openDatabase(join(home, "realm.db"));
    dbs.push(db);
    const profile = new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" });
    const spaces = new SpacesStore(db, home);
    const space = spaces.create({ profileId: profile.id, name: "Work", icon: "folder" });
    const terminals = new TerminalsStore(db);
    const svc = new TerminalService({
      db, rpc: new RpcServer(), spaces, items: new ItemsStore(db), terminals,
      environments: new EnvironmentsStore(db), settings: new SettingsStore(db),
      sandbox: makeSandbox?.(db, home),
      // The flush timer is noise here and would hold the process open; nothing in these tests flushes.
      setInterval: () => ({ unref() {} }) as unknown as ReturnType<typeof setInterval>,
    });
    // A row whose cwd exists, so the ONLY thing that can fail is the spawn itself.
    terminals.insert({ id: "t_keepme", spaceId: space.id, cwd: home, shell: "/bin/sh" });
    return { home, db, space, terminals, svc };
  };

  it("keeps the row and leaves it un-restored when the sandbox refuses the spawn", () => {
    const h = harness(refusingSandbox);
    // Restored at boot without a shell; the shell is started — and refused — when the pane reads it.
    expect(h.svc.restoreAll()).toEqual(["t_keepme"]);
    h.svc.read("t_keepme", null);
    // MUTANT: drop the `isSandboxRefusal` guard from the start's catch and this row — and every
    // other terminal the user had open — is gone after one boot with no sandbox on the machine.
    expect(h.terminals.get("t_keepme")).not.toBeNull();
    expect(h.svc.has("t_keepme")).toBe(false);
    h.svc.closeAll();
  });

  it("still prunes the row for every other kind of failure", () => {
    const h = harness();
    // A cwd the user deleted: a fact about THIS row that waiting will not change.
    h.terminals.insert({ id: "t_gone", spaceId: h.space.id, cwd: join(h.home, "not-here"), shell: "/bin/sh" });
    const restored = h.svc.restoreAll();
    expect(restored).toContain("t_keepme"); // the good row still comes back
    expect(h.terminals.get("t_gone")).toBeNull();
    h.svc.closeAll();
  });

  it("tells a sandbox refusal apart from an ordinary error carrying the word sandbox", () => {
    // The predicate itself, because the catch above cannot show the difference between a code match
    // and a message match. MUTANT: match on the message and a `git` failure mentioning a sandbox
    // keeps a row that should have been pruned.
    expect(isSandboxRefusal(new RpcError("SANDBOX_UNAVAILABLE", "no"))).toBe(true);
    expect(isSandboxRefusal(new RpcError("SANDBOX_POLICY_INVALID", "no"))).toBe(true);
    expect(isSandboxRefusal(new RpcError("NOT_FOUND", "SANDBOX_UNAVAILABLE"))).toBe(false);
    expect(isSandboxRefusal(new Error("SANDBOX_UNAVAILABLE"))).toBe(false);
  });
});

/**
 * What a terminal is actually spawned with — the promise this change makes to a user who has not
 * opted in, asserted on the argv rather than on a posture name.
 */
describe("the argv a terminal is spawned with", () => {
  it("hands the sandbox exactly the shell and arguments that were about to be spawned", async () => {
    const seen: { command: string; args: string[] }[] = [];
    const tm = new TerminalManager({ onData: () => {}, onExit: () => {} });
    const { id, shell } = tm.create({
      cwd: process.cwd(), cols: 80, rows: 24, shell: "/bin/sh",
      wrap: (command, args) => { seen.push({ command, args }); return { command, args }; },
    });
    // The unwrapped argv, byte for byte: this is what `pty.spawn` received before this feature and
    // what `sandboxCommand` returns unchanged for a posture of `off` (see spawn.test.ts).
    expect(seen).toEqual([{ command: "/bin/sh", args: ["-l"] }]);
    // …and the row still stores the SHELL, so restoreAll re-wraps rather than double-wrapping.
    expect(shell).toBe("/bin/sh");
    tm.close(id);
  });

  it("spawns what the wrap returned, not what it was handed", async () => {
    // The mutant this kills: accept `wrap` and ignore it. `env` execs the shell with an extra
    // variable set, so a pty that came from the ORIGINAL argv prints nothing for it.
    const chunks: string[] = [];
    const tm = new TerminalManager({ onData: (_id, d) => chunks.push(d), onExit: () => {} });
    const { id } = tm.create({
      cwd: process.cwd(), cols: 80, rows: 24, shell: "/bin/sh",
      wrap: (command, args) => ({ command: "/usr/bin/env", args: ["REALM_WRAPPED=yes", command, ...args] }),
    });
    tm.write(id, "echo WRAP=$REALM_WRAPPED\n");
    await waitFor(() => chunks.join("").includes("WRAP=yes"));
    tm.close(id);
  });

  it("lets a wrap's throw out instead of spawning the shell unconfined", () => {
    const tm = new TerminalManager({ onData: () => {}, onExit: () => {} });
    expect(() => tm.create({
      cwd: process.cwd(), cols: 80, rows: 24, shell: "/bin/sh",
      wrap: () => { throw new RpcError("SANDBOX_UNAVAILABLE", "no sandbox-exec on this machine"); },
    })).toThrow(/no sandbox-exec/);
  });
});

/** `terminals.create` with a `command` (what `realm run` drives), over the real socket. */
describe("command terminals", () => {
  async function setup() {
    const home = tempDir("realm-home-");
    const app = await createApp({ home, port: 0 }); apps.push(app);
    const c = await client(app.port);
    const prof = (await c.call("profiles.create", { name: "Work" })).result;
    const space = (await c.call("spaces.create", { profileId: prof.id, name: "Bench" })).result;
    return { app, c, space };
  }
  const statusOf = async (c: Awaited<ReturnType<typeof client>>, terminalId: string) =>
    ((await c.call("terminals.list", {})).result as any[]).find((t) => t.terminalId === terminalId);

  it("runs the command where it was asked to, and lists how it ended after its row is gone", async () => {
    const { app, c, space } = await setup();
    const cwd = tempDir("realm-cmd-cwd-");
    const r = await c.call("terminals.create", { spaceId: space.id, cwd, command: "pwd > where.txt; exit 3" });
    expect(r.ok).toBe(true);
    const { terminalId } = r.result;
    await waitFor(async () => (await statusOf(c, terminalId))?.running === false);
    const st = await statusOf(c, terminalId);
    expect(st).toMatchObject({ terminalId, spaceId: space.id, cwd, command: "pwd > where.txt; exit 3", running: false, exitCode: 3, signal: null });
    expect(st.exitedAt).toBeGreaterThanOrEqual(st.startedAt);
    expect(new TerminalsStore(app.db).get(terminalId)).toBeNull(); // the row went with the pty, the status did not
    expect(c.events.some((e) => e.event === "terminal.exit" && e.payload.terminalId === terminalId && e.payload.exitCode === 3)).toBe(true);
    c.close();
  });

  it("keeps the other commands running when one is SIGKILLed, and says which was killed", async () => {
    const { c, space } = await setup();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await c.call("terminals.create", { spaceId: space.id, cwd: tempDir("realm-cmd-"), command: i === 1 ? "exec sh -c 'kill -9 $$'" : "sleep 30" })).result.terminalId);
    await waitFor(async () => (await statusOf(c, ids[1]!))?.running === false);
    expect(await statusOf(c, ids[1]!)).toMatchObject({ running: false, signal: 9 });
    expect((await statusOf(c, ids[0]!)).running).toBe(true);
    expect((await statusOf(c, ids[2]!)).running).toBe(true);
    // Closing is the caller saying it has read the answer: the terminal leaves the list.
    await c.call("terminals.close", { terminalId: ids[0] });
    const left = ((await c.call("terminals.list", { spaceId: space.id })).result as any[]).map((t) => t.terminalId);
    expect(left).toEqual([ids[1], ids[2]]);
    c.close();
  });

  it("lists an interactive shell with no command, and filters by space", async () => {
    const { c, space } = await setup();
    const prof = (await c.call("profiles.list", {})).result[0];
    const other = (await c.call("spaces.create", { profileId: prof.id, name: "Other" })).result;
    const a = (await c.call("terminals.create", { spaceId: space.id })).result.terminalId;
    const b = (await c.call("terminals.create", { spaceId: other.id })).result.terminalId;
    const listed = (await c.call("terminals.list", { spaceId: space.id })).result as any[];
    expect(listed.map((t) => t.terminalId)).toEqual([a]);
    expect(listed[0]).toMatchObject({ command: null, running: true, exitCode: null });
    expect(((await c.call("terminals.list", {})).result as any[]).map((t) => t.terminalId).sort()).toEqual([a, b].sort());
    c.close();
  });
});
