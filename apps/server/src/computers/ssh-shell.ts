import { spawn, type ChildProcess } from "node:child_process";
import { createReadStream, statSync } from "node:fs";
import { posix } from "node:path";
import { pipeline } from "node:stream/promises";
import { CtlError } from "../ctl/errors";
import { shellQuote } from "../ctl/commands";
import type { Shell, ShellResult } from "./driver";
import { SSH, sshArgv, type SshLink } from "./ssh";
import { sshFailure } from "./tunnels";

type Spawn = (args: string[]) => ChildProcess;

const stopped = () => new CtlError("STEP_STOPPED", "stopped before it finished");

/**
 * A Shell over Realm's own SSH link (`sshArgv`): each command is one `ssh` that ends with it, so nothing
 * is left open between steps. A command ssh itself could not run (exit 255: a refused login, a changed
 * host key) throws, said as the tunnel says it; any other exit is the command's own and is returned.
 */
export function sshShell(link: SshLink, spawnSsh: Spawn = (args) => spawn(SSH, args, { stdio: "pipe" })): Shell {
  const exec = (command: string, o: { signal?: AbortSignal }, feed: (child: ChildProcess) => Promise<void>) => new Promise<ShellResult>((resolve, reject) => {
    if (o.signal?.aborted) return reject(stopped());
    const child = spawnSsh(sshArgv(link, [], command));
    let stdout = "";
    let stderr = "";
    child.stdout?.setEncoding("utf8").on("data", (d: string) => { stdout += d; });
    child.stderr?.setEncoding("utf8").on("data", (d: string) => { stderr += d; });
    // An ssh that exits before reading its stdin (a refused login) breaks the pipe; its exit says why.
    child.stdin?.on("error", () => {});
    const abort = () => child.kill("SIGTERM");
    o.signal?.addEventListener("abort", abort, { once: true });
    feed(child).catch(() => child.kill("SIGTERM"));
    child.once("error", (e) => { o.signal?.removeEventListener("abort", abort); reject(e); });
    child.once("close", (code) => {
      o.signal?.removeEventListener("abort", abort);
      if (o.signal?.aborted) return reject(stopped());
      if (code === 255) return reject(sshFailure(stderr, code));
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });

  return {
    run: (cmd, o = {}) => exec(cmd, o, async (child) => { child.stdin?.end(o.stdin ?? ""); }),

    async put(localPath, remotePath, o = {}) {
      const total = statSync(localPath).size;
      const [dest, part] = [shellQuote(remotePath), shellQuote(`${remotePath}.part`)];
      // A cut-off copy still ends cat cleanly (ssh closes its stdin), so only a .part of every byte is moved.
      const command = `umask 077 && mkdir -p ${shellQuote(posix.dirname(remotePath))} && cat > ${part} && [ $(wc -c < ${part}) -eq ${shellQuote(String(total))} ] && mv ${part} ${dest} || { rm -f ${part}; exit 1; }`;
      let done = 0;
      const r = await exec(command, o, (child) => {
        const file = createReadStream(localPath);
        file.on("data", (chunk) => { done += chunk.length; o.onProgress?.(done, total); });
        return pipeline(file, child.stdin!);
      });
      if (r.code !== 0) throw new CtlError("COPY_FAILED", `Could not copy ${posix.basename(remotePath)} to the computer: ${r.stderr.trim() || `exit ${r.code}`}`);
    },

    async close() {},
  };
}
