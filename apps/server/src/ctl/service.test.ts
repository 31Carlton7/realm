import { describe, expect, it } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import { userInfo } from "node:os";
import { tempDir } from "@realm/test-utils";
import { join } from "node:path";
import { SANDBOX_GRANT_FILE } from "../access/listen";
import { PROCESS_LOGGING_OFF } from "../cloud/blaxel";
import { encode } from "uqr";
import { connect } from "./client";
import { runCtl, type CtlIo } from "./commands";
import { terminalQr } from "./qr";
import { installService, launchdLabel, launchdPlist, LAUNCHD_LABEL, systemdUnit, type ServiceSpec } from "./service";
import { tailnetName, tailscaleServe, type Exec } from "./tailscale";

/** An exec that records what it was asked to run and answers from a script of replies. */
function fakeExec(reply: (cmd: string, args: string[]) => { code?: number; stdout?: string; stderr?: string } | Error = () => ({})) {
  const ran: string[][] = [];
  const exec: Exec = async (cmd, args) => {
    ran.push([cmd, ...args]);
    const r = reply(cmd, args);
    if (r instanceof Error) throw r;
    return { code: r.code ?? 0, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
  };
  return { exec, ran };
}

const spec: ServiceSpec = {
  argv: ["/opt/node/bin/node", "/srv/realm app/dist/realm.js", "serve", "--home", "/home/ada/Realm", "--listen", "127.0.0.1:7420", "--tailscale"],
  path: "/opt/node/bin:/usr/bin:/bin", runAsNode: false, home: "/home/ada/Realm",
};

describe("the service files", () => {
  it("a systemd unit runs exactly that realm serve, restarts it on failure, and holds no secret", () => {
    const unit = systemdUnit({ ...spec, argv: [...spec.argv, "--tls-cert", "/etc/100%/$HOME.pem"] });
    expect(unit).toContain('ExecStart="/opt/node/bin/node" "/srv/realm app/dist/realm.js" "serve" "--home" "/home/ada/Realm" "--listen" "127.0.0.1:7420" "--tailscale"');
    // systemd expands % and $ in ExecStart; a path that has them is passed through as written.
    expect(unit).toContain('"/etc/100%%/$$HOME.pem"');
    expect(unit).toContain('Environment="REALM_SERVICE=1"');
    expect(unit).toContain('Environment="PATH=/opt/node/bin:/usr/bin:/bin"');
    expect(unit).toContain("Restart=on-failure");
    expect(unit).toContain("WantedBy=default.target");
    expect(unit).not.toMatch(/rlm_|token/i);
  });

  it("a launchd agent is well-formed XML with every argument escaped", () => {
    const plist = launchdPlist({ ...spec, argv: [...spec.argv, "--tls-cert", "/Users/a&b/<cert>.pem"], runAsNode: true });
    expect(plist).toContain(`<key>Label</key><string>${LAUNCHD_LABEL}</string>`);
    expect(plist).toContain("<string>/Users/a&amp;b/&lt;cert&gt;.pem</string>");
    expect(plist).toContain("<key>ELECTRON_RUN_AS_NODE</key><string>1</string>");
    expect(plist).toContain("<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>");
    expect(plist).toContain(`<string>${join("/home/ada/Realm", "logs", "service.log")}</string>`);
    expect(plist).not.toContain("&b/<");
  });
});

/** `realm service …` with every outside effect faked, on the platform asked for. */
async function service(platform: string, argv: string[], reply?: Parameters<typeof fakeExec>[0], realmHome = "/home/ada/Realm", files = new Map<string, string>()) {
  const { exec, ran } = fakeExec(reply);
  const out: string[] = [];
  const io: CtlIo = {
    out: (s) => out.push(s), err: () => {}, env: { PATH: "/opt/node/bin:/usr/bin", USER: "ada", REALM_HOME: realmHome }, cwd: "/home/ada", connect, serve: async () => {},
    exec, self: { execPath: "/opt/node/bin/node", script: "/srv/realm/dist/realm.js", runAsNode: false },
    service: { platform, userHome: "/home/ada", uid: 501, writeFile: (p, t) => files.set(p, t), readFile: (p) => files.get(p) ?? null, removeFile: (p) => files.delete(p), mkdir: () => {} },
  };
  const code = await runCtl(["--json", "service", ...argv], io);
  return { code, json: out.length ? JSON.parse(out.join("\n")) : null, ran, files };
}

describe("realm service", () => {
  it("installs a systemd user unit and starts it, with linger already on", async () => {
    const r = await service("linux", ["install", "--listen", "127.0.0.1:7420"], (cmd) => (cmd === "loginctl" ? { stdout: "yes\n" } : {}));
    expect(r.code).toBe(0);
    const file = "/home/ada/.config/systemd/user/realm.service";
    expect(r.json.argv).toEqual(["/opt/node/bin/node", "/srv/realm/dist/realm.js", "serve", "--home", "/home/ada/Realm", "--listen", "127.0.0.1:7420"]);
    expect(r.files.get(file)).toContain('ExecStart="/opt/node/bin/node" "/srv/realm/dist/realm.js" "serve" "--home" "/home/ada/Realm" "--listen" "127.0.0.1:7420"');
    expect(r.ran).toEqual([
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "enable", "realm.service"],
      ["systemctl", "--user", "restart", "realm.service"],
      ["loginctl", "show-user", "ada", "--property=Linger", "--value"],
    ]);
    expect(r.json.linger).toBe("on");
  });

  it("turns linger on when it is off, and says so", async () => {
    const r = await service("linux", ["install"], (cmd, args) => (args[0] === "show-user" ? { stdout: "no\n" } : {}));
    expect(r.code).toBe(0);
    expect(r.ran.slice(-2)).toEqual([["loginctl", "show-user", "ada", "--property=Linger", "--value"], ["loginctl", "enable-linger", "ada"]]);
    expect(r.json.linger).toBe("on");
  });

  it("falls back to passwordless sudo for linger", async () => {
    const r = await service("linux", ["install"], (cmd, args) => (args[0] === "show-user" ? { stdout: "no\n" } : cmd === "loginctl" ? { code: 1, stderr: "Interactive authentication required." } : {}));
    expect(r.ran.slice(-1)).toEqual([["sudo", "-n", "loginctl", "enable-linger", "ada"]]);
    expect(r.json.linger).toBe("on");
  });

  it("reports linger off, with the reason and the command to run, when nothing turns it on", async () => {
    const r = await service("linux", ["install"], (cmd, args) => (args[0] === "show-user" ? { stdout: "no\n" } : cmd === "loginctl" || cmd === "sudo" ? { code: 1, stderr: "Interactive authentication required." } : {}));
    expect(r.code).toBe(0);
    expect(r.json.linger).toBe("off");
  });

  it("names the failure and the command to run in the advice", async () => {
    const { exec } = fakeExec((cmd, args) => (args[0] === "show-user" ? { stdout: "no\n" } : cmd === "loginctl" || cmd === "sudo" ? { code: 1, stderr: "Interactive authentication required." } : {}));
    const r = await installService({ platform: "linux", userHome: "/home/ada", env: { USER: "ada" }, uid: 1000, exec, writeFile: () => {}, removeFile: () => true, mkdir: () => {} }, spec);
    expect(r.linger).toBe("off");
    expect(r.advice).toContain("Interactive authentication required.");
    expect(r.advice).toContain("sudo loginctl enable-linger ada");
  });

  it("names the account's own user in the advice when USER and LOGNAME are empty", async () => {
    const { exec } = fakeExec((cmd, args) => (args[0] === "show-user" ? { stdout: "no\n" } : cmd === "loginctl" || cmd === "sudo" ? { code: 1 } : {}));
    const r = await installService({ platform: "linux", userHome: "/home/ada", env: {}, uid: 1000, exec, writeFile: () => {}, removeFile: () => true, mkdir: () => {} }, spec);
    expect(r.advice).toContain(`sudo loginctl enable-linger ${userInfo().username}`);
  });

  it("refuses to install a listener the rules refuse, before writing anything", async () => {
    const r = await service("linux", ["install", "--listen", "0.0.0.0:7420"]);
    expect(r.json.error.code).toBe("LISTEN_REFUSED");
    expect(r.files.size).toBe(0);
    expect(r.ran).toEqual([]);
  });

  it("installs a launchd agent on a Mac, replacing one already loaded", async () => {
    const r = await service("darwin", ["install", "--tailscale"]);
    expect(r.code).toBe(0);
    const file = `/home/ada/Library/LaunchAgents/${LAUNCHD_LABEL}.plist`;
    expect(r.files.get(file)).toContain("<string>--tailscale</string>");
    expect(r.ran).toEqual([
      ["launchctl", "print", "gui/501"],
      ["launchctl", "bootout", `gui/501/${LAUNCHD_LABEL}`],
      ["launchctl", "bootstrap", "gui/501", file],
    ]);
  });

  it("says to log in at the Mac's screen once when there is no gui domain to start in, and writes nothing", async () => {
    const r = await service("darwin", ["install"], (_cmd, args) => (args[0] === "print" ? { code: 113, stderr: "Could not find domain for user gui: 501" } : {}));
    expect(r.code).not.toBe(0);
    expect(r.json.error).toMatchObject({ code: "SERVICE", message: "Nobody is logged in at this Mac's screen, so its launchd agent cannot start. Log in at ada's screen once, then try again." });
    expect(r.files.size).toBe(0);
    expect(r.ran).toEqual([["launchctl", "print", "gui/501"]]);
  });

  it("gives a server on a home other than ~/Realm a launchd agent of its own, naming that home", async () => {
    const r = await service("darwin", ["install"], undefined, "/home/ada/.realm/home");
    const label = launchdLabel("/home/ada/.realm/home", "/home/ada");
    expect(label).toMatch(new RegExp(`^${LAUNCHD_LABEL.replace(/\./g, "\\.")}\\.[0-9a-f]{8}$`));
    const file = `/home/ada/Library/LaunchAgents/${label}.plist`;
    expect([...r.files.keys()]).toEqual([file]);
    expect(r.files.get(file)).toContain(`<key>Label</key><string>${label}</string>`);
    expect(r.files.get(file)).toContain("<string>--home</string>\n    <string>/home/ada/.realm/home</string>");
    expect(r.files.get(file)).not.toContain("/home/ada/Realm");
    expect(r.ran.slice(1)).toEqual([["launchctl", "bootout", `gui/501/${label}`], ["launchctl", "bootstrap", "gui/501", file]]);
    expect(launchdLabel("/home/ada/Realm", "/home/ada")).toBe(LAUNCHD_LABEL);
  });

  it("keeps the plain label for a home whose agent was installed under it before", async () => {
    const plain = `/home/ada/Library/LaunchAgents/${LAUNCHD_LABEL}.plist`;
    const old = launchdPlist({ ...spec, argv: ["/opt/node/bin/node", "/srv/realm/dist/realm.js", "serve", "--home", "/srv/realm-data"], home: "/srv/realm-data" });
    const again = await service("darwin", ["install"], undefined, "/srv/realm-data", new Map([[plain, old]]));
    expect([...again.files.keys()]).toEqual([plain]);
    expect(again.ran.slice(1)).toEqual([["launchctl", "bootout", `gui/501/${LAUNCHD_LABEL}`], ["launchctl", "bootstrap", "gui/501", plain]]);
    const gone = await service("darwin", ["uninstall"], undefined, "/srv/realm-data", new Map([[plain, old]]));
    expect(gone.files.size).toBe(0);
    // Another home beside it, even one whose path starts the same, gets its own and leaves that one alone.
    const other = await service("darwin", ["install"], undefined, "/srv/realm", new Map([[plain, old]]));
    expect(other.files.get(plain)).toBe(old);
    expect(other.files.size).toBe(2);
  });

  it("uninstalls, and reports status from the service manager", async () => {
    const off = await service("linux", ["uninstall"]);
    expect(off.ran[0]).toEqual(["systemctl", "--user", "disable", "--now", "realm.service"]);
    const up = await service("linux", ["status"], () => ({ stdout: "active\n" }));
    expect(up.json.running).toBe(true);
    const down = await service("darwin", ["status"], () => ({ code: 113, stdout: "" }));
    expect(down.code).toBe(1);
  });

  it("refuses a platform it has no service manager for, and a service for a server elsewhere", async () => {
    expect((await service("win32", ["install"])).json.error.code).toBe("UNSUPPORTED");
    expect((await service("linux", ["install", "--server", "wss://example.com"])).json.error.code).toBe("USAGE");
  });
});

describe("realm serve --tailscale", () => {
  const status = (over: object = {}) => JSON.stringify({ BackendState: "Running", Self: { DNSName: "vps.tail1234.ts.net." }, ...over });

  it("puts Tailscale Serve in front of a loopback listener, and takes it down again on exit", async () => {
    const { exec, ran } = fakeExec((_c, args) => (args[0] === "status" ? { stdout: status() } : {}));
    const served: unknown[] = []; const exits: string[][] = []; const err: string[] = [];
    const code = await runCtl(["serve", "--tailscale"], {
      out: () => {}, err: (s) => err.push(s), env: { REALM_HOME: "/tmp/h" }, cwd: "/", connect,
      serve: async (_h, o) => { served.push(o.listen); }, exec, atExit: (c, a) => exits.push([c, ...a]),
    });
    expect(code).toBeNull();
    expect(served).toEqual([{ host: "127.0.0.1", port: 7420, tls: null, allowPlaintext: false }]);
    expect(ran).toEqual([["tailscale", "status", "--json"], ["tailscale", "serve", "--bg", "--https=443", "http://127.0.0.1:7420"]]);
    expect(exits).toEqual([["tailscale", "serve", "--https=443", "off"]]);
    expect(err.join("\n")).toContain("wss://vps.tail1234.ts.net");
  });

  it("says so before booting anything on a machine that is not on a tailnet", async () => {
    for (const reply of [() => new Error("spawn tailscale ENOENT"), () => ({ stdout: status({ BackendState: "NeedsLogin" }) })]) {
      const { exec } = fakeExec(reply);
      const served: unknown[] = []; const out: string[] = [];
      const code = await runCtl(["serve", "--tailscale", "--json"], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => { served.push(1); }, exec });
      expect(code).toBe(1);
      expect(JSON.parse(out[0]!).error.code).toBe("TAILSCALE");
      expect(served).toEqual([]);
    }
  });

  it("only fronts a loopback listener", async () => {
    const out: string[] = [];
    const code = await runCtl(["serve", "--tailscale", "--listen", "100.64.0.9:7420", "--json"], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {}, exec: fakeExec().exec });
    expect(code).toBe(2);
    expect(JSON.parse(out[0]!).error.message).toMatch(/loopback/);
  });

  it("names the URL with a port other than 443", async () => {
    const { exec } = fakeExec((_c, args) => (args[0] === "status" ? { stdout: status() } : {}));
    expect(await tailnetName(exec)).toBe("vps.tail1234.ts.net");
    expect(await tailscaleServe(exec, { name: "vps.tail1234.ts.net", port: 7420, httpsPort: 8443 })).toEqual({ url: "wss://vps.tail1234.ts.net:8443", off: ["serve", "--https=8443", "off"] });
  });
});

describe("the pairing code in a terminal", () => {
  const link = `https://realm.computer/pair#1.${"x".repeat(340)}`;

  it("draws every module of the code: two to a cell, black on white", () => {
    const qr = encode(link, { ecc: "M", border: 2 });
    const lines = terminalQr(link, { columns: 100, color: false }).split("\n");
    expect(lines).toHaveLength(Math.ceil(qr.size / 2));
    lines.forEach((line, row) => {
      expect([...line]).toHaveLength(qr.size);
      [...line].forEach((ch, x) => {
        const top = qr.data[row * 2]![x]!; const bottom = qr.data[row * 2 + 1]?.[x] ?? false;
        expect(ch).toBe(top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ");
      });
    });
    expect(terminalQr(link, { columns: 100 }).split("\n")[0]).toMatch(/^\x1b\[38;5;16;48;5;231m.*\x1b\[0m$/);
  });

  it("steps down to correction level L to fit an 80-column terminal", () => {
    const wide = terminalQr(link, { columns: 100, color: false }).split("\n")[0]!;
    const narrow = terminalQr(link, { columns: 80, color: false }).split("\n")[0]!;
    expect([...wide].length).toBeGreaterThan(80);
    expect([...narrow].length).toBeLessThanOrEqual(80);
  });
});

describe("a plain listener on a Blaxel sandbox's own address, from the command line", () => {
  const listen = "[2001:db8:1::5]:8787";
  /** A sandbox home holding the grant setup writes, and `realm` run there with everything else faked. */
  async function there(argv: string[], grant: boolean) {
    const home = tempDir("realm-grant-");
    if (grant) writeFileSync(join(home, SANDBOX_GRANT_FILE), JSON.stringify({ host: "2001:db8:1::5", port: 8787 }), { mode: 0o600 });
    const out: string[] = [];
    const files = new Map<string, string>();
    const served: unknown[] = [];
    const { exec } = fakeExec((cmd) => (cmd === "loginctl" ? { stdout: "yes\n" } : {}));
    const code = await runCtl(["--json", ...argv], {
      out: (s) => out.push(s), err: (s) => out.push(s), cwd: home, connect,
      env: { REALM_HOME: home, PATH: "/usr/bin", [PROCESS_LOGGING_OFF.name]: PROCESS_LOGGING_OFF.value },
      serve: async (_home, o) => { served.push(o); },
      exec, self: { execPath: "/opt/node/bin/node", script: "/srv/realm/dist/realm.js", runAsNode: false },
      service: { platform: "linux", userHome: home, uid: 501, writeFile: (p, t) => files.set(p, t), removeFile: (p) => files.delete(p), mkdir: () => {} },
    });
    const left = existsSync(join(home, SANDBOX_GRANT_FILE));
    return { code, out: out.join("\n"), files, served, left };
  }

  it("is refused when typed by hand, with no grant from setup", async () => {
    const r = await there(["serve", "--listen", listen, "--allow-plaintext"], false);
    expect(r.out).toContain("LISTEN_REFUSED");
    expect(r.served).toEqual([]);
  });

  it("starts with setup's grant, which realm serve leaves for the server to take, and hands nothing more over", async () => {
    const r = await there(["serve", "--listen", listen, "--allow-plaintext"], true);
    expect(r.code).toBeNull();
    expect(r.served).toEqual([{ port: null, listen: { host: "2001:db8:1::5", port: 8787, tls: null, allowPlaintext: true } }]);
    expect(r.left).toBe(true);
  });

  it("is never installed as a service, grant or not, and nothing is written", async () => {
    const r = await there(["service", "install", "--listen", listen, "--allow-plaintext"], true);
    expect(r.out).toContain("LISTEN_REFUSED");
    expect(r.files.size).toBe(0);
  });
});
