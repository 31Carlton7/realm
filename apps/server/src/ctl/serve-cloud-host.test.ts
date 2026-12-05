import { describe, expect, it } from "vitest";
import { connect } from "./client";
import { runCtl, type CtlIo, type ServeOptions } from "./commands";

/** `realm serve` with the boot faked: what it would hand the server, or the refusal. */
async function serve(...argv: string[]) {
  const served: ServeOptions[] = []; const out: string[] = [];
  const code = await runCtl(["--json", "serve", ...argv], {
    out: (s) => out.push(s), err: () => {}, env: { REALM_HOME: "/home/realm/Realm" }, cwd: "/", connect,
    serve: async (_home, o) => { served.push(o); },
  });
  return { code, served, error: out.length ? (JSON.parse(out.join("\n")) as { error: { code: string; message: string } }).error : null };
}

describe("realm serve --behind-proxy", () => {
  it("listens in plain text on every address, where TLS would otherwise be required", async () => {
    expect((await serve("--listen", "0.0.0.0:7420")).error?.code).toBe("LISTEN_REFUSED");
    const r = await serve("--behind-proxy", "--listen", "0.0.0.0:7420");
    expect(r.code).toBeNull();
    expect(r.served[0]!.listen).toEqual({ host: "0.0.0.0", port: 7420, tls: null, allowPlaintext: false, behindProxy: true });
  });

  it("needs the address the proxy forwards to, and refuses a second way in or TLS of its own", async () => {
    expect((await serve("--behind-proxy")).error?.message).toMatch(/needs --listen/);
    expect((await serve("--behind-proxy", "--tailscale", "--listen", "127.0.0.1:7420")).error?.message).toMatch(/pick one/);
    expect((await serve("--behind-proxy", "--listen", "0.0.0.0:7420", "--tls-cert", "c.pem", "--tls-key", "k.pem")).error?.message).toMatch(/terminates TLS/);
  });
});

describe("realm serve --idle-stop and --standby", () => {
  it("hands the server how this host pauses", async () => {
    expect((await serve("--idle-stop", "30")).served[0]!.idle).toEqual({ kind: "stop", minutes: 30 });
    expect((await serve("--standby")).served[0]!.idle).toEqual({ kind: "standby" });
    expect((await serve()).served[0]!.idle).toBeNull();
  });

  it("refuses a duration that is not whole minutes, and both at once", async () => {
    for (const bad of ["0", "1.5", "soon"]) expect((await serve("--idle-stop", bad)).error?.message).toMatch(/number of minutes/);
    expect((await serve("--idle-stop", "30", "--standby")).error?.message).toMatch(/pick one/);
  });

  it("carries both into the service file realm service install writes", async () => {
    const out: string[] = [];
    const io: CtlIo = {
      out: (s) => out.push(s), err: () => {}, env: { PATH: "/usr/bin", USER: "realm", REALM_HOME: "/home/realm/Realm" }, cwd: "/", connect, serve: async () => {},
      exec: async () => ({ code: 0, stdout: "yes\n", stderr: "" }), self: { execPath: "/usr/bin/node", script: "/opt/realm.js", runAsNode: false },
      service: { platform: "linux", userHome: "/home/realm", uid: 1000, writeFile: () => {}, removeFile: () => false, mkdir: () => {} },
    };
    expect(await runCtl(["--json", "service", "install", "--behind-proxy", "--listen", "0.0.0.0:7420", "--idle-stop", "45"], io)).toBe(0);
    expect(JSON.parse(out[0]!).argv.slice(2)).toEqual(["serve", "--home", "/home/realm/Realm", "--listen", "0.0.0.0:7420", "--behind-proxy", "--idle-stop", "45"]);
  });
});
