import type { CtlClient } from "../ctl/client";
import type { TerminalProcess } from "../terminals/manager";

type Exit = { exitCode: number; signal?: number };
type TerminalEvent = { terminalId?: unknown; data?: unknown; exitCode?: unknown; signal?: unknown };

export const droppedLine = (name: string): string =>
  `\r\n\r\n${name} can no longer be reached, so this sign-in ended. Sign in again once it is running.\r\n`;

/**
 * A terminal Realm on the computer starts and runs `command` in, relayed over the link `c` as if it
 * were a pty here: what it prints comes from that server's `terminal.data`, and typing, resizing and
 * closing go back as calls. The link dropping ends it with `droppedLine`. `onEnd` runs once, however
 * it ends. Nothing it carries is written anywhere but to its listeners.
 */
export async function relayTerminal(c: CtlClient, o: {
  spaceId: string; command: string; cols: number; rows: number; name: string; onEnd: () => void;
}): Promise<TerminalProcess> {
  const dataListeners = new Set<(d: string) => void>();
  const exitListeners = new Set<(e: Exit) => void>();
  // Output that arrives before the pane listens, which the pane must still show.
  const unread: string[] = [];
  let exited: Exit | null = null;
  let terminalId: string | null = null;
  const early: [string, TerminalEvent][] = [];
  let ended = false;

  const print = (d: string) => {
    if (dataListeners.size === 0) unread.push(d);
    else for (const l of dataListeners) l(d);
  };
  const end = (e: Exit) => {
    if (ended) return;
    ended = true;
    stop();
    o.onEnd();
    exited = e;
    for (const l of exitListeners) l(e);
  };
  const onEvent = (event: string, p: TerminalEvent) => {
    if (terminalId === null) { early.push([event, p]); return; }
    if (p.terminalId !== terminalId || ended) return;
    if (event === "terminal.data" && typeof p.data === "string") print(p.data);
    else if (event === "terminal.exit") end({ exitCode: typeof p.exitCode === "number" ? p.exitCode : 0, ...(typeof p.signal === "number" ? { signal: p.signal } : {}) });
  };
  const stop = c.onEvent((event, payload) => onEvent(event, (payload ?? {}) as TerminalEvent));
  c.onClose(() => {
    if (ended) return;
    print(droppedLine(o.name));
    end({ exitCode: 1 });
  });

  try {
    terminalId = (await c.call<{ terminalId: string }>("terminals.create", { spaceId: o.spaceId, cols: o.cols, rows: o.rows, command: o.command })).terminalId;
  } catch (e) {
    ended = true;
    stop();
    o.onEnd();
    throw e;
  }
  for (const [event, p] of early.splice(0)) onEvent(event, p);

  const send = (method: string, params: Record<string, unknown>) => {
    if (!ended) void c.call(method, { terminalId, ...params }).catch(() => {});
  };
  return {
    onData: (l) => {
      dataListeners.add(l);
      // After the caller has finished registering, as a pty's first output would be.
      queueMicrotask(() => { for (const d of unread.splice(0)) l(d); });
      return { dispose: () => { dataListeners.delete(l); } };
    },
    onExit: (l) => {
      exitListeners.add(l);
      queueMicrotask(() => { if (exited && exitListeners.has(l)) l(exited); });
      return { dispose: () => { exitListeners.delete(l); } };
    },
    write: (data) => send("terminals.write", { data }),
    resize: (cols, rows) => send("terminals.resize", { cols, rows }),
    kill: () => {
      if (ended) return;
      send("terminals.close", {});
      ended = true;
      stop();
      o.onEnd();
    },
  };
}
