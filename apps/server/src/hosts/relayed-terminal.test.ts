import { describe, expect, it, vi } from "vitest";
import type { CtlClient } from "../ctl/client";
import { droppedLine, relayTerminal } from "./relayed-terminal";

/** The far Realm as the relay sees it: its calls, and the broadcasts and drop a test sends. */
function farRealm() {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners = new Set<(e: string, p: unknown) => void>();
  const closers: (() => void)[] = [];
  let beforeCreate: (() => void) | null = null;
  const client: CtlClient = {
    call: async <T,>(method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params });
      if (method === "terminals.create") { beforeCreate?.(); return { terminalId: "far-1", itemId: "far-item" } as T; }
      return { ok: true } as T;
    },
    onEvent: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    onClose: (l) => { closers.push(l); },
    close: () => {},
  };
  return {
    client, calls, listeners,
    emit: (event: string, payload: unknown) => { for (const l of listeners) l(event, payload); },
    drop: () => { for (const l of closers) l(); },
    whileCreating: (f: () => void) => { beforeCreate = f; },
  };
}

const ticks = () => new Promise((r) => setTimeout(r, 0));

async function opened(far = farRealm()) {
  const onEnd = vi.fn();
  const p = await relayTerminal(far.client, { spaceId: "far-space", command: "claude auth login", cols: 100, rows: 30, name: "Sandbox", onEnd });
  const out: string[] = [];
  const exits: { exitCode: number; signal?: number }[] = [];
  p.onData((d) => out.push(d));
  p.onExit((e) => exits.push(e));
  return { far, p, onEnd, out, exits };
}

describe("relayTerminal", () => {
  it("starts the command in a terminal there, at the pane's size", async () => {
    const { far } = await opened();
    expect(far.calls).toEqual([{ method: "terminals.create", params: { spaceId: "far-space", cols: 100, rows: 30, command: "claude auth login" } }]);
  });

  it("shows what that terminal prints, including what it printed before the pane listened, and nothing from another", async () => {
    const far = farRealm();
    far.whileCreating(() => far.emit("terminal.data", { terminalId: "far-1", data: "Opening browser\r\n" }));
    const { out } = await opened(far);
    far.emit("terminal.data", { terminalId: "far-2", data: "someone else's shell" });
    far.emit("terminal.data", { terminalId: "far-1", data: "Paste code here: " });
    await ticks();
    expect(out.join("")).toBe("Opening browser\r\nPaste code here: ");
  });

  it("sends what the person types and each resize to that terminal", async () => {
    const { far, p } = await opened();
    p.write("ABC-123\r");
    p.resize(120, 40);
    await ticks();
    expect(far.calls.slice(1)).toEqual([
      { method: "terminals.write", params: { terminalId: "far-1", data: "ABC-123\r" } },
      { method: "terminals.resize", params: { terminalId: "far-1", cols: 120, rows: 40 } },
    ]);
  });

  it("ends the pane with the code the sign-in exited with", async () => {
    const { far, exits, onEnd } = await opened();
    far.emit("terminal.exit", { terminalId: "far-1", exitCode: 0, signal: null });
    await ticks();
    expect(exits).toEqual([{ exitCode: 0 }]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(far.listeners.size).toBe(0);
  });

  it("closing the pane closes the terminal there, once, and sends nothing after", async () => {
    const { far, p, onEnd, exits } = await opened();
    p.kill();
    p.kill();
    p.write("late");
    await ticks();
    expect(far.calls.slice(1)).toEqual([{ method: "terminals.close", params: { terminalId: "far-1" } }]);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(exits).toEqual([]);
  });

  it("says so in the pane and ends it when the link drops", async () => {
    const { far, out, exits, onEnd } = await opened();
    far.drop();
    await ticks();
    expect(out.join("")).toBe(droppedLine("Sandbox"));
    expect(exits).toEqual([{ exitCode: 1 }]);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it("a drop after the pane closed prints nothing", async () => {
    const { far, p, out } = await opened();
    p.kill();
    far.drop();
    await ticks();
    expect(out).toEqual([]);
  });

  it("lets go when the terminal cannot be started there", async () => {
    const far = farRealm();
    far.client.call = async () => { throw new Error("refused"); };
    const onEnd = vi.fn();
    await expect(relayTerminal(far.client, { spaceId: "s", command: "c", cols: 80, rows: 24, name: "Sandbox", onEnd })).rejects.toThrow("refused");
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(far.listeners.size).toBe(0);
  });
});
