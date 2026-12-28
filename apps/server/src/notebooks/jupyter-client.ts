import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type { KernelState, NotebookOutput } from "@realm/contracts";

/**
 * A client for one Jupyter Server, over its documented REST API and the kernel websocket
 * (jupyter-server's `/api/sessions`, `/api/kernels/{id}/interrupt|restart` and
 * `/api/kernels/{id}/channels`). Every request carries the token as `Authorization: token …`, which
 * jupyter-server also takes as exempting a request from its XSRF check.
 *
 * The websocket speaks the default JSON framing: each message is one text frame of the Jupyter
 * message with a `channel` field. No subprotocol is asked for, so any jupyter-server from 1.x on
 * answers in it.
 */
export type JupyterEndpoint = { baseUrl: string; token: string };

export class JupyterError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export class JupyterRest {
  constructor(private readonly at: JupyterEndpoint, private readonly fetchImpl: typeof fetch = fetch) {}

  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await this.fetchImpl(`${this.at.baseUrl}${path}`, {
      method,
      headers: { authorization: `token ${this.at.token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try { message = (JSON.parse(text) as { message?: string }).message || text; } catch { /* not JSON: keep the text */ }
      throw new JupyterError(res.status, message || `${method} ${path} answered ${res.status}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  /** Whether the server is up and takes the token. */
  async ready(): Promise<boolean> {
    try { await this.call("GET", "/api/status"); return true; } catch { return false; }
  }

  async displayName(kernelName: string): Promise<string | null> {
    const r = await this.call<{ kernelspecs?: Record<string, { spec?: { display_name?: string } }> }>("GET", "/api/kernelspecs");
    return r.kernelspecs?.[kernelName]?.spec?.display_name ?? null;
  }

  /** A session for the notebook at `path` (relative to the server's root), which starts its kernel. */
  async startSession(path: string, kernelName: string): Promise<{ sessionId: string; kernelId: string }> {
    const r = await this.call<{ id: string; kernel: { id: string } }>("POST", "/api/sessions", {
      path, name: path.split("/").pop() ?? path, type: "notebook", kernel: { name: kernelName },
    });
    return { sessionId: r.id, kernelId: r.kernel.id };
  }

  interrupt(kernelId: string): Promise<unknown> { return this.call("POST", `/api/kernels/${encodeURIComponent(kernelId)}/interrupt`); }
  restart(kernelId: string): Promise<unknown> { return this.call("POST", `/api/kernels/${encodeURIComponent(kernelId)}/restart`); }
  /** Ends the session, which shuts its kernel down. */
  deleteSession(sessionId: string): Promise<unknown> { return this.call("DELETE", `/api/sessions/${encodeURIComponent(sessionId)}`); }
}

type JupyterMessage = {
  header: { msg_id: string; msg_type: string; session?: string };
  parent_header: { msg_id?: string } | Record<string, never>;
  metadata: Record<string, unknown>;
  content: Record<string, unknown>;
  channel?: string;
};

/** What a kernel says, sorted by the request it answers (`parent`, the `msg_id` `execute` gave). */
export type KernelListener = {
  status(state: KernelState): void;
  input(parent: string, count: number | null): void;
  output(parent: string, output: NotebookOutput, displayId: string | null, replace: boolean): void;
  clear(parent: string, wait: boolean): void;
  reply(parent: string, status: "ok" | "error" | "aborted", count: number | null): void;
  /** The socket closed without `close()` being called: the kernel or its server is gone. */
  lost(): void;
};

const KERNEL_STATES = new Set<KernelState>(["starting", "idle", "busy", "restarting", "dead"]);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) ? v : null);

/** The kernel's websocket. `opened` settles once it is connected, or rejects when it cannot be. */
export class KernelChannel {
  private readonly ws: WebSocket;
  private readonly session = randomUUID();
  private closing = false;
  readonly opened: Promise<void>;

  constructor(at: JupyterEndpoint, kernelId: string, private readonly on: KernelListener) {
    const url = `${at.baseUrl.replace(/^http/, "ws")}/api/kernels/${encodeURIComponent(kernelId)}/channels?session_id=${this.session}`;
    this.ws = new WebSocket(url, { headers: { authorization: `token ${at.token}` } });
    this.opened = new Promise((resolve, reject) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", reject);
    });
    this.ws.on("message", (data) => {
      let msg: JupyterMessage;
      try { msg = JSON.parse(String(data)) as JupyterMessage; } catch { return; }
      this.receive(msg);
    });
    this.ws.on("error", () => { /* `close` follows, and is where a loss is reported */ });
    this.ws.on("close", () => { if (!this.closing) this.on.lost(); });
  }

  /** Sends `code` to run and answers the request's id, which every message about it names as parent. */
  execute(code: string): string {
    const msgId = randomUUID();
    this.ws.send(JSON.stringify({
      header: { msg_id: msgId, msg_type: "execute_request", session: this.session, username: "realm", date: new Date().toISOString(), version: "5.3" },
      parent_header: {}, metadata: {}, channel: "shell", buffers: [],
      content: { code, silent: false, store_history: true, user_expressions: {}, allow_stdin: false, stop_on_error: true },
    }));
    return msgId;
  }

  close(): void {
    this.closing = true;
    this.ws.close();
  }

  private receive(msg: JupyterMessage): void {
    const parent = (msg.parent_header as { msg_id?: string }).msg_id ?? "";
    const c = msg.content ?? {};
    switch (msg.header?.msg_type) {
      case "status": {
        const state = c.execution_state as KernelState;
        if (KERNEL_STATES.has(state)) this.on.status(state);
        return;
      }
      case "execute_input": return this.on.input(parent, count(c.execution_count));
      case "stream":
        return this.on.output(parent, { output_type: "stream", name: c.name === "stderr" ? "stderr" : "stdout", text: String(c.text ?? "") }, null, false);
      case "display_data":
      case "update_display_data": {
        const displayId = typeof (c.transient as { display_id?: unknown } | undefined)?.display_id === "string" ? (c.transient as { display_id: string }).display_id : null;
        return this.on.output(parent, { output_type: "display_data", data: c.data ?? {}, metadata: c.metadata ?? {} }, displayId, msg.header.msg_type === "update_display_data");
      }
      case "execute_result":
        return this.on.output(parent, { output_type: "execute_result", data: c.data ?? {}, metadata: c.metadata ?? {}, execution_count: count(c.execution_count) }, null, false);
      case "error":
        return this.on.output(parent, { output_type: "error", ename: String(c.ename ?? ""), evalue: String(c.evalue ?? ""), traceback: Array.isArray(c.traceback) ? c.traceback.map(String) : [] }, null, false);
      case "clear_output": return this.on.clear(parent, c.wait === true);
      case "execute_reply": {
        const status = c.status === "ok" ? "ok" : c.status === "aborted" ? "aborted" : "error";
        return this.on.reply(parent, status, count(c.execution_count));
      }
    }
  }
}
