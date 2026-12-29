import { randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";

/**
 * A Jupyter Server in miniature, for tests: the REST routes and the kernel websocket Realm's client
 * uses, in this process, with no Python. Its "kernel" knows a handful of one-line statements:
 *
 *   print(x)    stdout "x\n"              warn(x)     stderr "x\n"
 *   raise x     an error named x          sleep       runs until interrupted
 *   display(x)  a display with id d1      update(x)   updates display d1 to x
 *   clear       clear_output              anything else: an execute_result of itself
 *
 * Like ipykernel with `stop_on_error`, requests already queued when one fails are answered aborted.
 */
export type FakeJupyter = {
  port: number;
  /** Every request's method and path, in order. */
  calls: string[];
  sessions: Map<string, { path: string; kernelName: string; kernelId: string }>;
  /** Closes every kernel socket, as a server that died would. */
  dropSockets(): void;
  close(): Promise<void>;
};

type Msg = { header: { msg_id: string; msg_type: string; session?: string }; content: Record<string, unknown>; channel?: string };

type FakeKernel = { id: string; count: number; sockets: Set<WebSocket>; queue: Msg[]; running: boolean; interrupt: (() => void) | null };

export async function startFakeJupyter(o: { token: string; port?: number }): Promise<FakeJupyter> {
  const kernels = new Map<string, FakeKernel>();
  const sessions: FakeJupyter["sessions"] = new Map();
  const calls: string[] = [];
  const authed = (req: IncomingMessage) => req.headers.authorization === `token ${o.token}`;

  const http: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    calls.push(`${req.method} ${url.pathname}`);
    const send = (status: number, body?: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(body === undefined ? "" : JSON.stringify(body));
    };
    if (!authed(req)) return send(403, { message: "Forbidden" });
    let raw = "";
    req.on("data", (b: Buffer) => { raw += b.toString(); });
    req.on("end", () => {
      const p = url.pathname;
      if (req.method === "GET" && p === "/api/status") return send(200, { started: new Date().toISOString() });
      if (req.method === "GET" && p === "/api/kernelspecs") {
        return send(200, { default: "python3", kernelspecs: { python3: { name: "python3", spec: { display_name: "Python 3 (ipykernel)" } } } });
      }
      if (req.method === "POST" && p === "/api/sessions") {
        const body = JSON.parse(raw) as { path: string; kernel: { name: string } };
        const kernel: FakeKernel = { id: randomUUID(), count: 0, sockets: new Set(), queue: [], running: false, interrupt: null };
        kernels.set(kernel.id, kernel);
        const id = randomUUID();
        sessions.set(id, { path: body.path, kernelName: body.kernel.name, kernelId: kernel.id });
        return send(201, { id, path: body.path, kernel: { id: kernel.id, name: body.kernel.name } });
      }
      const session = /^\/api\/sessions\/([^/]+)$/.exec(p);
      if (req.method === "DELETE" && session) {
        const s = sessions.get(session[1]!);
        if (!s) return send(404, { message: "No such session" });
        sessions.delete(session[1]!);
        for (const ws of kernels.get(s.kernelId)?.sockets ?? []) ws.close();
        kernels.delete(s.kernelId);
        return send(204);
      }
      const action = /^\/api\/kernels\/([^/]+)\/(interrupt|restart)$/.exec(p);
      const kernel = action ? kernels.get(action[1]!) : undefined;
      if (req.method === "POST" && action && kernel) {
        if (action[2] === "interrupt") kernel.interrupt?.();
        else {
          kernel.interrupt?.();
          kernel.queue = [];
          kernel.count = 0;
          broadcast(kernel, null, "status", { execution_state: "restarting" });
          broadcast(kernel, null, "status", { execution_state: "idle" });
        }
        return send(action[2] === "interrupt" ? 204 : 200, action[2] === "interrupt" ? undefined : { id: kernel.id });
      }
      send(404, { message: "Not found" });
    });
  });

  const wss = new WebSocketServer({ noServer: true });
  http.on("upgrade", (req, socket, head) => {
    const m = /^\/api\/kernels\/([^/?]+)\/channels/.exec(req.url ?? "");
    const kernel = m ? kernels.get(m[1]!) : undefined;
    if (!authed(req) || !kernel) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      kernel.sockets.add(ws);
      ws.on("close", () => kernel.sockets.delete(ws));
      ws.on("message", (data) => {
        const msg = JSON.parse(String(data)) as Msg;
        if (msg.header.msg_type !== "execute_request") return;
        kernel.queue.push(msg);
        void drain(kernel);
      });
    });
  });

  function broadcast(kernel: FakeKernel, parent: Msg | null, type: string, content: Record<string, unknown>, channel = "iopub") {
    const out = JSON.stringify({
      header: { msg_id: randomUUID(), msg_type: type, session: "fake", date: new Date().toISOString(), version: "5.3" },
      parent_header: parent ? parent.header : {}, metadata: {}, content, channel, buffers: [],
    });
    for (const ws of kernel.sockets) ws.send(out);
  }

  async function drain(kernel: FakeKernel) {
    if (kernel.running) return;
    kernel.running = true;
    while (kernel.queue.length > 0) {
      const msg = kernel.queue.shift()!;
      const ok = await execute(kernel, msg);
      if (!ok) {
        for (const queued of kernel.queue.splice(0)) broadcast(kernel, queued, "execute_reply", { status: "aborted", execution_count: null }, "shell");
      }
    }
    kernel.running = false;
  }

  async function execute(kernel: FakeKernel, msg: Msg): Promise<boolean> {
    const code = String(msg.content.code ?? "").trim();
    const count = ++kernel.count;
    broadcast(kernel, msg, "status", { execution_state: "busy" });
    broadcast(kernel, msg, "execute_input", { code, execution_count: count });
    const arg = (name: string) => new RegExp(`^${name}\\((.*)\\)$`).exec(code)?.[1];
    let error: { ename: string; evalue: string } | null = null;
    if (arg("print") !== undefined) broadcast(kernel, msg, "stream", { name: "stdout", text: `${arg("print")}\n` });
    else if (arg("warn") !== undefined) broadcast(kernel, msg, "stream", { name: "stderr", text: `${arg("warn")}\n` });
    else if (code.startsWith("raise ")) error = { ename: code.slice(6), evalue: "boom" };
    else if (code === "sleep") {
      await new Promise<void>((resolve) => { kernel.interrupt = resolve; });
      kernel.interrupt = null;
      error = { ename: "KeyboardInterrupt", evalue: "" };
    } else if (arg("display") !== undefined) broadcast(kernel, msg, "display_data", { data: { "text/plain": arg("display") }, metadata: {}, transient: { display_id: "d1" } });
    else if (arg("update") !== undefined) broadcast(kernel, msg, "update_display_data", { data: { "text/plain": arg("update") }, metadata: {}, transient: { display_id: "d1" } });
    else if (code === "clear") broadcast(kernel, msg, "clear_output", { wait: false });
    else broadcast(kernel, msg, "execute_result", { data: { "text/plain": code }, metadata: {}, execution_count: count });
    if (error) broadcast(kernel, msg, "error", { ...error, traceback: [`\u001b[31m${error.ename}\u001b[0m: ${error.evalue}`] });
    broadcast(kernel, msg, "execute_reply", error ? { status: "error", execution_count: count, ...error } : { status: "ok", execution_count: count }, "shell");
    broadcast(kernel, msg, "status", { execution_state: "idle" });
    return error === null;
  }

  await new Promise<void>((resolve) => http.listen(o.port ?? 0, "127.0.0.1", resolve));
  return {
    port: (http.address() as { port: number }).port,
    calls,
    sessions,
    dropSockets() { for (const k of kernels.values()) for (const ws of k.sockets) ws.terminate(); },
    close: () => new Promise((resolve) => {
      for (const k of kernels.values()) { k.interrupt?.(); for (const ws of k.sockets) ws.terminate(); }
      wss.close();
      http.close(() => resolve());
    }),
  };
}
