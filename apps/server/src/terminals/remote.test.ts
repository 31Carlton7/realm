import { afterEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { TERMINALS_HISTORY_KEY } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { RpcServer } from "../rpc/server";
import { EnvironmentsStore } from "../store/environments";
import { ItemsStore } from "../store/items";
import { ProfilesStore } from "../store/profiles";
import { SettingsStore } from "../store/settings";
import { SpacesStore } from "../store/spaces";
import { TerminalHistoryStore, TerminalsStore } from "../store/terminals";
import { waitFor } from "../test-utils";
import type { TerminalProcess } from "./manager";
import { TerminalService } from "./service";

/** A terminal on another computer, as the pane here sees it. */
function farTerminal() {
  const data = new Set<(d: string) => void>();
  const exits = new Set<(e: { exitCode: number }) => void>();
  const p = {
    written: [] as string[], sizes: [] as [number, number][], killed: 0,
    print: (d: string) => { for (const l of data) l(d); },
    exit: (exitCode: number) => { for (const l of exits) l({ exitCode }); },
  };
  const remote: TerminalProcess = {
    onData: (l) => { data.add(l); return { dispose: () => { data.delete(l); } }; },
    onExit: (l) => { exits.add(l); return { dispose: () => { exits.delete(l); } }; },
    write: (d) => { p.written.push(String(d)); },
    resize: (c, r) => { p.sizes.push([c, r]); },
    kill: () => { p.killed++; },
  };
  return { p, remote };
}

let db: Db | null = null;
afterEach(() => { db?.close(); db = null; });

function harness() {
  const home = tempDir("realm-term-remote-");
  db = openDatabase(join(home, "realm.db"));
  const space = new SpacesStore(db, home).create({ profileId: new ProfilesStore(db).create({ name: "P", icon: "x", color: "#000" }).id, name: "Work", icon: "folder" });
  const rpc = new RpcServer();
  const broadcast = vi.spyOn(rpc, "broadcast");
  const settings = new SettingsStore(db);
  settings.set(TERMINALS_HISTORY_KEY, true);
  const items = new ItemsStore(db);
  const terminals = new TerminalsStore(db);
  const history = new TerminalHistoryStore(db);
  const svc = new TerminalService({
    db, rpc, spaces: new SpacesStore(db, home), items, terminals, history, environments: new EnvironmentsStore(db), settings,
    setInterval: () => ({ unref() {} }) as unknown as ReturnType<typeof setInterval>,
  });
  return { space, svc, items, terminals, history, broadcast };
}

describe("TerminalService.openRemote", () => {
  it("gives the space a pane that shows the far terminal's output and sends it what is typed and the size", async () => {
    const h = harness();
    const far = farTerminal();
    const { terminalId, itemId } = h.svc.openRemote({ spaceId: h.space.id, title: "Sign in", cols: 100, rows: 30, command: "claude auth login", remote: far.remote });
    expect(h.items.findByRefId(terminalId)?.id).toBe(itemId);
    far.p.print("Visit https://example.invalid/device and enter ABCD-1234\r\n");
    expect(h.broadcast).toHaveBeenCalledWith("terminal.data", expect.objectContaining({ terminalId, data: "Visit https://example.invalid/device and enter ABCD-1234\r\n" }));
    expect(h.svc.read(terminalId, null, { peek: true }).live).toContain("ABCD-1234");
    h.svc.write(terminalId, "y\r");
    h.svc.resize(terminalId, 120, 40);
    expect(far.p.written).toEqual(["y\r"]);
    expect(far.p.sizes).toEqual([[120, 40]]);
  });

  it("keeps no row, so a restart brings back no shell and the sign-in never reaches the history on disk", () => {
    const h = harness();
    const far = farTerminal();
    const { terminalId } = h.svc.openRemote({ spaceId: h.space.id, title: "Sign in", cols: 100, rows: 30, command: "claude auth login", remote: far.remote });
    far.p.print("code ABCD-1234");
    h.svc.flushHistory();
    expect(h.terminals.get(terminalId)).toBeNull();
    expect(h.history.get(terminalId)).toBeNull();
    expect(h.svc.restoreAll()).toEqual([]);
  });

  it("shows the pane as ended when the far terminal ends", async () => {
    const h = harness();
    const far = farTerminal();
    const { terminalId } = h.svc.openRemote({ spaceId: h.space.id, title: "Sign in", cols: 100, rows: 30, command: "claude auth login", remote: far.remote });
    far.p.exit(1);
    await waitFor(() => h.svc.list().find((t) => t.terminalId === terminalId)?.running === false);
    expect(h.broadcast).toHaveBeenCalledWith("terminal.exit", { terminalId, exitCode: 1, signal: null });
    expect(h.items.findByRefId(terminalId)).not.toBeNull();
  });

  it("closing the pane closes the far terminal and removes the pane", () => {
    const h = harness();
    const far = farTerminal();
    const { terminalId } = h.svc.openRemote({ spaceId: h.space.id, title: "Sign in", cols: 100, rows: 30, command: "claude auth login", remote: far.remote });
    h.svc.close(terminalId);
    expect(far.p.killed).toBe(1);
    expect(h.items.findByRefId(terminalId)).toBeNull();
  });

  it("is not counted as a process on this Mac", () => {
    const h = harness();
    h.svc.openRemote({ spaceId: h.space.id, title: "Sign in", cols: 100, rows: 30, command: "claude auth login", remote: farTerminal().remote });
    expect(h.svc.processes()).toEqual([]);
  });
});
