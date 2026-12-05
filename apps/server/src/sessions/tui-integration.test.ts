import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { FakeAdapter } from "@realm/adapters";
import { createApp, type App } from "../app";
import { waitFor } from "../test-utils";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

let app: App;
const saved = { bin: process.env.REALM_CLAUDE_BIN, config: process.env.CLAUDE_CONFIG_DIR };
let configDir: string;

/** A stand-in for `claude` that prints the argv it was started with and waits, as a TUI would. */
beforeEach(() => {
  const dir = tempDir("realm-tui-bin-");
  const bin = join(dir, "claude");
  writeFileSync(bin, "#!/bin/sh\n[ \"$1\" = --version ] && { echo 2.1.0; exit 0; }\necho \"TUI-ARGS $*\"\nexec sleep 30\n");
  chmodSync(bin, 0o755);
  process.env.REALM_CLAUDE_BIN = bin;
  configDir = tempDir("realm-tui-config-");
  process.env.CLAUDE_CONFIG_DIR = configDir;
});
afterEach(async () => {
  await app?.close();
  for (const [key, value] of [["REALM_CLAUDE_BIN", saved.bin], ["CLAUDE_CONFIG_DIR", saved.config]] as const) {
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
});

async function boot() {
  const claude = new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ok" }] }] });
  app = await createApp({ home: tempDir("realm-"), port: 0, adapters: { fake: new FakeAdapter({ script: [] }), claude } });
  const ws = await new Promise<WebSocket>((res, rej) => { const w = new WebSocket(`ws://127.0.0.1:${app.port}`); w.once("open", () => res(w)); w.once("error", rej); });
  const pending = new Map<string, (v: Any) => void>(); const events: Any[] = [];
  ws.on("message", (d) => { const m = JSON.parse(d.toString()); if ("id" in m) pending.get(m.id)?.(m); else events.push(m); });
  let n = 0;
  const call = (method: string, params: unknown) => new Promise<Any>((res) => { const id = String(++n); pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const p = (await call("profiles.create", { name: "W" })).result;
  const sp = (await call("spaces.create", { profileId: p.id, name: "S" })).result;
  const printed = (terminalId: string) => events.filter((e) => e.event === "terminal.data" && e.payload.terminalId === terminalId).map((e) => String(e.payload.data)).join("");
  return { call, sp, printed, close: () => ws.close() };
}

describe("Native terminal", () => {
  it("starts a fresh Claude session under an id it claims, refuses Realm's sends meanwhile, and gives the id back when no turn was written", async () => {
    const { call, sp, printed, close } = await boot();
    const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "claude" })).result;
    const { terminalId } = (await call("sessions.openTui", { id: session.id, cols: 100, rows: 30 })).result;

    await waitFor(() => printed(terminalId).includes("TUI-ARGS"));
    const claimed = (await call("sessions.get", { id: session.id })).result.providerSessionId;
    expect(claimed).toMatch(/^[0-9a-f-]{36}$/);
    expect(printed(terminalId)).toContain(`TUI-ARGS --session-id ${claimed}`);
    // Unlisted: no row to restore as a shell after a restart, no tab in the space.
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM terminals").get()).toEqual({ n: 0 });
    expect(app.db.prepare("SELECT COUNT(*) AS n FROM items WHERE kind = 'terminal'").get()).toEqual({ n: 0 });
    // Idempotent while it runs.
    expect((await call("sessions.openTui", { id: session.id })).result.terminalId).toBe(terminalId);

    const refused = await call("sessions.send", { id: session.id, text: "hi" });
    expect(refused.error.code).toBe("SESSION_IN_TERMINAL");

    await call("sessions.closeTui", { id: session.id });
    expect(app.terminals.has(terminalId)).toBe(false);
    expect((await call("sessions.get", { id: session.id })).result.providerSessionId).toBeNull();
    expect((await call("sessions.send", { id: session.id, text: "hi" })).error).toBeUndefined();
    close();
  });

  it("keeps the claimed id once the TUI has written a transcript under it", async () => {
    const { call, sp, printed, close } = await boot();
    const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "claude" })).result;
    const { terminalId } = (await call("sessions.openTui", { id: session.id })).result;
    await waitFor(() => printed(terminalId).includes("TUI-ARGS"));
    const claimed = (await call("sessions.get", { id: session.id })).result.providerSessionId;
    const project = join(configDir, "projects", realpathSync(session.cwd).replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(project, { recursive: true });
    writeFileSync(join(project, `${claimed}.jsonl`), "{}\n");

    await call("sessions.closeTui", { id: session.id });
    expect((await call("sessions.get", { id: session.id })).result.providerSessionId).toBe(claimed);

    // Opening it again resumes that conversation rather than starting another.
    const again = (await call("sessions.openTui", { id: session.id, face: "light" })).result.terminalId;
    await waitFor(() => printed(again).includes("TUI-ARGS"));
    // The window's face picks Claude's theme that draws in the terminal's own sixteen colours.
    expect(printed(again)).toContain(`TUI-ARGS --settings {"theme":"light-ansi"} --resume ${claimed}`);
    close();
  });

  it("stops Realm's engine for the session before the TUI takes it", async () => {
    const { call, sp, close } = await boot();
    const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "claude" })).result;
    await call("sessions.send", { id: session.id, text: "go" });
    await waitFor(() => app.sessions.engines().some((e) => e.sessionId === session.id && e.status === "idle"));
    await call("sessions.openTui", { id: session.id });
    expect(app.sessions.engines().map((e) => e.sessionId)).not.toContain(session.id);
    close();
  });

  it("lets the chat take the session back once the TUI has exited on its own", async () => {
    const { call, sp, close } = await boot();
    const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "claude" })).result;
    const { terminalId } = (await call("sessions.openTui", { id: session.id })).result;
    app.terminals.manager.close(terminalId);
    expect((await call("sessions.send", { id: session.id, text: "hi" })).error).toBeUndefined();
    close();
  });

  it("starts the TUI as a session of its own, not as the child of a Claude Code session Realm was started under", async () => {
    const marker = process.env.CLAUDE_CODE_CHILD_SESSION;
    process.env.CLAUDE_CODE_CHILD_SESSION = "1";
    try {
      const { call, sp, printed, close } = await boot();
      const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "claude" })).result;
      const bin = process.env.REALM_CLAUDE_BIN!;
      writeFileSync(bin, "#!/bin/sh\n[ \"$1\" = --version ] && { echo 2.1.0; exit 0; }\necho \"TUI-MARKER [${CLAUDE_CODE_CHILD_SESSION:-none}]\"\nexec sleep 30\n");
      const { terminalId } = (await call("sessions.openTui", { id: session.id })).result;
      await waitFor(() => printed(terminalId).includes("TUI-MARKER"));
      expect(printed(terminalId)).toContain("TUI-MARKER [none]");
      close();
    } finally {
      if (marker === undefined) delete process.env.CLAUDE_CODE_CHILD_SESSION; else process.env.CLAUDE_CODE_CHILD_SESSION = marker;
    }
  });

  it("refuses an engine with no TUI that can resume the session", async () => {
    const { call, sp, close } = await boot();
    const { session } = (await call("sessions.create", { spaceId: sp.id, agentKind: "fake" })).result;
    const r = await call("sessions.openTui", { id: session.id });
    expect(r.error.code).toBe("BAD_REQUEST");
    expect(r.error.message).toMatch(/Native terminal isn't available/);
    close();
  });
});
