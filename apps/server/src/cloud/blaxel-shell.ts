import { randomUUID } from "node:crypto";
import { open, stat } from "node:fs/promises";
import { posix } from "node:path";
import { shellQuote } from "../ctl/commands";
import { CtlError } from "../ctl/errors";
import type { Shell, ShellResult } from "../computers/driver";

/** How long each wait for a command holds the request. Blaxel's own wait allows 119 s, and a call held
 *  past 60 s can be cut by the gateway in front of the sandbox, so a long command is asked about again. */
export const WAIT_SECONDS = 50;
/** A finished process inlines only the last 64 KB of each stream; output near that is read whole. */
const INLINE_BYTES = 60 * 1024;
/** Blaxel's proxy refuses a body over 8 MiB, so a file goes up in parts of the size its SDKs use. */
export const PART_BYTES = 5 * 1024 * 1024;
const STDIN_BYTES = 4 * 1024 * 1024;
/** How long cleaning up after a failure may take before the failure itself is reported. */
const CLEANUP_MS = 10_000;

type Process = { status: string; exitCode?: number; stdout?: string; stderr?: string };

const stopped = () => new CtlError("STEP_STOPPED", "stopped before it finished");

/**
 * A Shell over a Blaxel sandbox's own process and filesystem API, at `base` with the user's sign-in in
 * `headers`. It keeps the SSH Shell's contract: a command runs until it ends or its signal aborts, with
 * no time limit of its own, and its exit code and whole output come back. The command reaches the
 * sandbox in a variable of its process, so Blaxel's process list shows only `eval "$REALM_COMMAND"`
 * under a random name. No error carries Blaxel's reply, which may quote the command or a file. Each
 * process gets `home` as its HOME, where the sandbox's volume is.
 */
export function blaxelShell(base: string, headers: Record<string, string>, http: typeof fetch = fetch, home?: string): Shell {
  const env = (cmd: string) => ({ REALM_COMMAND: cmd, ...(home && { HOME: home }) });

  async function request(method: string, path: string, o: { json?: unknown; body?: BodyInit; signal?: AbortSignal; accept?: string } = {}): Promise<Response> {
    let res: Response;
    try {
      res = await http(`${base}${path}`, {
        method,
        headers: { ...headers, ...(o.json !== undefined && { "content-type": "application/json" }), ...(o.accept && { accept: o.accept }) },
        body: o.json === undefined ? o.body : JSON.stringify(o.json),
        signal: o.signal,
        // Followed, a 307 or 308 would send the command, its stdin or a file on to another host.
        redirect: "manual",
      });
    } catch {
      if (o.signal?.aborted) throw stopped();
      throw new CtlError("HOST_UNREACHABLE", `The sandbox did not answer ${method} ${route(path)}`);
    }
    if (!res.ok) {
      const code = await res.json().then((b: { code?: unknown }) => (typeof b.code === "string" ? ` ${b.code}` : ""), () => "");
      throw new CtlError(res.status === 404 && path.startsWith("/process/") ? "PROCESS_NOT_FOUND" : "CLOUD_PROVIDER_FAILED", `The sandbox refused ${method} ${route(path)}: ${res.status}${code}`);
    }
    return res;
  }

  async function output(name: string, stream: "stdout" | "stderr", inline: string, signal?: AbortSignal): Promise<string> {
    if (Buffer.byteLength(inline) < INLINE_BYTES) return inline;
    const res = await request("GET", `/process/${name}/logs/raw?stream=${stream}`, { signal });
    if (Number(res.headers.get("x-log-retained-offset") ?? 0) > 0) {
      throw new CtlError("OUTPUT_LOST", `The command printed more to ${stream} than the sandbox keeps (32 MB), so its start is gone`);
    }
    return res.text();
  }

  /** Stops a command that is still going. One already over, or never started, is fine. */
  async function kill(name: string): Promise<void> {
    await request("DELETE", `/process/${name}/kill`, { signal: AbortSignal.timeout(CLEANUP_MS) }).catch(() => {});
  }

  async function run(cmd: string, o: { stdin?: string; signal?: AbortSignal } = {}): Promise<ShellResult> {
    if (o.signal?.aborted) throw stopped();
    const { signal } = o;
    const stdin = o.stdin ?? "";
    const name = `realm-${randomUUID()}`;
    try {
      await request("POST", "/process", { json: { name, command: 'eval "$REALM_COMMAND"', env: env(cmd), ...(stdin !== "" && { stdin: true }) }, signal });
      if (stdin !== "") {
        const bytes = Buffer.from(stdin);
        for (let at = 0; at < bytes.length; at += STDIN_BYTES) {
          await request("POST", `/process/${name}/stdin`, { body: bytes.subarray(at, at + STDIN_BYTES), signal });
        }
        await request("DELETE", `/process/${name}/stdin`, { signal });
      }
      let p: Process;
      do {
        p = await (await request("GET", `/process/${name}/wait?timeout=${WAIT_SECONDS}`, { signal })).json() as Process;
      } while (p.status === "running");
      const code = Number.isInteger(p.exitCode) && p.exitCode! >= 0 ? p.exitCode! : 1;
      return { code, stdout: await output(name, "stdout", p.stdout ?? "", signal), stderr: await output(name, "stderr", p.stderr ?? "", signal) };
    } catch (e) {
      // A command whose stdin, wait or output failed would otherwise run on unwatched.
      await kill(name);
      throw signal?.aborted ? stopped() : e;
    }
  }

  return {
    run,

    async spawn(name, cmd, o = {}) {
      if (o.signal?.aborted) throw stopped();
      await kill(name);
      await request("POST", "/process", { json: { name, command: 'eval "$REALM_COMMAND"', env: env(cmd) }, signal: o.signal });
    },

    async running(name, o = {}) {
      try {
        return (await (await request("GET", `/process/${name}`, { signal: o.signal })).json() as Process).status === "running";
      } catch (e) {
        if (e instanceof CtlError && e.code === "PROCESS_NOT_FOUND") return false;
        throw e;
      }
    },

    async read(remotePath, o = {}) {
      if (!remotePath.startsWith("/")) throw new CtlError("USAGE", `Read a full path on the sandbox, not ${remotePath}`);
      return (await request("GET", `/filesystem/${fsPath(remotePath)}`, { signal: o.signal, accept: "application/octet-stream" })).text();
    },

    async put(localPath, remotePath, o = {}) {
      if (!remotePath.startsWith("/")) throw new CtlError("USAGE", `Copy to a full path on the sandbox, not ${remotePath}`);
      if (o.signal?.aborted) throw stopped();
      const total = (await stat(localPath)).size;
      const [dest, part] = [shellQuote(remotePath), shellQuote(`${remotePath}.part`)];
      const failed = (why: string) => new CtlError("COPY_FAILED", `Could not copy ${posix.basename(remotePath)} to the computer: ${why}`);
      const made = await run(`umask 077 && mkdir -p ${shellQuote(posix.dirname(remotePath))}`, { signal: o.signal });
      if (made.code !== 0) throw failed(made.stderr.trim() || `exit ${made.code}`);
      const { uploadId } = await (await request("POST", `/filesystem-multipart/initiate/${fsPath(`${remotePath}.part`)}`, { json: { permissions: "0600" }, signal: o.signal })).json() as { uploadId: string };
      const file = await open(localPath);
      try {
        const parts: { partNumber: number; etag: string }[] = [];
        let done = 0;
        do {
          const chunk = Buffer.alloc(Math.min(PART_BYTES, total - done));
          const { bytesRead } = await file.read(chunk, 0, chunk.length, done);
          const form = new FormData();
          form.append("file", new Blob([chunk.subarray(0, bytesRead)]), "part");
          const partNumber = parts.length + 1;
          const { etag } = await (await request("PUT", `/filesystem-multipart/${uploadId}/part?partNumber=${partNumber}`, { body: form, signal: o.signal })).json() as { etag: string };
          parts.push({ partNumber, etag });
          done += bytesRead;
          o.onProgress?.(done, total);
          if (bytesRead === 0) break;
        } while (done < total);
        await request("POST", `/filesystem-multipart/${uploadId}/complete`, { json: { parts }, signal: o.signal });
        // As over SSH, the file is moved into place only once every byte of it is there.
        const r = await run(`[ $(wc -c < ${part}) -eq ${shellQuote(String(total))} ] && mv ${part} ${dest} || { rm -f ${part}; exit 1; }`, { signal: o.signal });
        if (r.code !== 0) throw failed(r.stderr.trim() || `exit ${r.code}`);
      } catch (e) {
        await request("DELETE", `/filesystem-multipart/${uploadId}/abort`, { signal: AbortSignal.timeout(CLEANUP_MS) }).catch(() => {});
        await run(`rm -f ${part}`, { signal: AbortSignal.timeout(CLEANUP_MS) }).catch(() => {});
        throw e;
      } finally {
        await file.close();
      }
    },

    async close() {},
  };
}

/** An absolute path as Blaxel's filesystem routes take it: the leading slash as %2F, each name encoded. */
function fsPath(path: string): string {
  return `%2F${path.slice(1).split("/").map(encodeURIComponent).join("/")}`;
}

/** A request's route for an error, without its query. */
function route(path: string): string {
  return path.split("?")[0]!;
}
