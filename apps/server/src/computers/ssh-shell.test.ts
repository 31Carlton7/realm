import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { sshArgv, type SshLink } from "./ssh";
import { sshShell } from "./ssh-shell";

const link: SshLink = { hostId: "h1", route: { host: "box.example", port: 22, user: "realm" }, identityFile: "/k.pub", agentSocket: "/a.sock", knownHosts: "/kh" };

/** An ssh that runs the remote command with sh here, and records the argv it was given. With `asSshd`, a
 *  kill only closes the command's stdin, as sshd does to a remote command when the local ssh dies. */
function localSsh(exit?: { code: number; stderr: string }, o: { asSshd?: boolean } = {}) {
  const argvs: string[][] = [];
  const spawnSsh = (args: string[]) => {
    argvs.push(args);
    const command = exit ? `echo ${JSON.stringify(exit.stderr)} >&2; exit ${exit.code}` : args.at(-1)!;
    const child = spawn("sh", ["-c", command], { stdio: "pipe" });
    if (o.asSshd) child.kill = () => { child.stdin.destroy(); return true; };
    return child;
  };
  return { argvs, shell: sshShell(link, spawnSsh) };
}

describe("sshShell", () => {
  it("runs each command through Realm's own ssh argv, with stdin, and returns its exit", async () => {
    const { argvs, shell } = localSsh();
    expect(await shell.run("cat; exit 3", { stdin: "hello" })).toEqual({ code: 3, stdout: "hello", stderr: "" });
    expect(argvs[0]).toEqual(sshArgv(link, [], "cat; exit 3"));
  });

  it("throws what ssh itself refused, as the tunnel says it", async () => {
    const { shell } = localSsh({ code: 255, stderr: "@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@" });
    await expect(shell.run("true")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  });

  it("streams a file to a .part beside the destination and moves it into place only when all of it is there", async () => {
    const dir = tempDir("realm-put-");
    const local = join(dir, "local.bin");
    const bytes = Buffer.alloc(300_000, 7);
    writeFileSync(local, bytes);
    const { argvs, shell } = localSsh();
    const seen: number[] = [];
    await shell.put(local, join(dir, "remote", "it.bin"), { onProgress: (done) => seen.push(done) });
    expect(readFileSync(join(dir, "remote", "it.bin"))).toEqual(bytes);
    expect(argvs[0]!.at(-1)).toMatch(/cat > .*it\.bin\.part.* && mv /);
    expect(seen.at(-1)).toBe(bytes.length);
  });

  it("leaves the destination as it was when a copy is cut off halfway, and no .part behind", async () => {
    const dir = tempDir("realm-put-");
    const local = join(dir, "local.bin");
    writeFileSync(local, Buffer.alloc(4_000_000, 7));
    const remote = join(dir, "remote", "it.bin");
    const { shell } = localSsh(undefined, { asSshd: true });
    await shell.put(local, remote, {});
    writeFileSync(remote, "the copy before");
    const ac = new AbortController();
    const copying = shell.put(local, remote, { signal: ac.signal, onProgress: (done, total) => { if (done >= total / 2) ac.abort(); } });
    await expect(copying).rejects.toMatchObject({ code: "STEP_STOPPED" });
    expect(readFileSync(remote, "utf8")).toBe("the copy before");
    expect(existsSync(`${remote}.part`)).toBe(false);
  });

  it("stops a command when its signal aborts", async () => {
    const { shell } = localSsh();
    const ac = new AbortController();
    const running = shell.run("exec sleep 30", { signal: ac.signal });
    setTimeout(() => ac.abort(), 50);
    await expect(running).rejects.toMatchObject({ code: "STEP_STOPPED" });
  });
});
