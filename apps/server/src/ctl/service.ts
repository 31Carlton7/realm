import { createHash } from "node:crypto";
import { userInfo } from "node:os";
import { join, resolve } from "node:path";
import { CtlError } from "./errors";
import type { Exec } from "./tailscale";

/**
 * `realm service install`: `realm serve` as a background service of this user's, so a server keeps
 * running with nobody logged in to a terminal — a systemd user unit on Linux, a launchd agent on a Mac.
 *
 * What runs is written out in full: this very Node (or Realm.app's binary, as Node) on this very
 * `realm.js`, with the home and the listener spelled out as flags. Nothing secret goes in the file —
 * tokens stay in the home — and a service file that says exactly what it starts is one a person can
 * read before trusting it. Moving Realm or Node means installing again.
 */
export const SYSTEMD_UNIT = "realm.service";
export const LAUNCHD_LABEL = "co.charmtechnologies.realm.server";

export type ServiceSpec = {
  /** The program, then its arguments: `[node, realm.js, "serve", "--home", home, …]`. */
  argv: string[];
  /** PATH as it is now, so the agent CLIs and git a terminal finds are the ones the server finds. */
  path: string;
  /** Realm.app's binary has to be told to run as Node. */
  runAsNode: boolean;
  home: string;
};

/** The launchd label for a server on `home`: the plain one for ~/Realm, and one of its own for any other
 *  home, so a second Realm on the same Mac (another Mac's setup) never replaces the person's agent.
 *  `plain` is the plain label's plist, when there is one: a home it already runs keeps it, since every
 *  home was installed under that label before 3.3. */
export function launchdLabel(home: string, userHome: string, plain: string | null = null): string {
  const runs = `<string>--home</string>\n    <string>${xml(resolve(home))}</string>`;
  return resolve(home) === join(userHome, "Realm") || plain?.includes(runs) ? LAUNCHD_LABEL : `${LAUNCHD_LABEL}.${createHash("sha256").update(resolve(home)).digest("hex").slice(0, 8)}`;
}

export type ServicePlatform = "linux" | "darwin";

export function servicePlatform(platform: string): ServicePlatform {
  if (platform === "linux" || platform === "darwin") return platform;
  throw new CtlError("UNSUPPORTED", `realm service knows systemd (Linux) and launchd (macOS), not ${platform}; run realm serve under your own supervisor`);
}

export function serviceFile(platform: ServicePlatform, userHome: string, env: NodeJS.ProcessEnv, label: string = LAUNCHD_LABEL): string {
  return platform === "linux"
    ? join(env.XDG_CONFIG_HOME || join(userHome, ".config"), "systemd", "user", SYSTEMD_UNIT)
    : join(userHome, "Library", "LaunchAgents", `${label}.plist`);
}

/** One systemd word: quoted, with the specifier (`%`) and variable (`$`) characters it would expand
 *  escaped, so a path is passed through exactly as written. */
const systemdWord = (w: string): string => `"${w.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%").replace(/\$/g, "$$$$")}"`;
const systemdEnv = (k: string, v: string): string => `Environment="${`${k}=${v}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/%/g, "%%")}"`;

export function systemdUnit(s: ServiceSpec): string {
  return [
    "[Unit]",
    "Description=Realm server (realm serve)",
    // No network-online.target: a user manager cannot see the system's targets. A listener whose
    // address is not up yet fails, and Restart= tries again until it is.
    "",
    "[Service]",
    "Type=simple",
    `ExecStart=${s.argv.map(systemdWord).join(" ")}`,
    systemdEnv("REALM_SERVICE", "1"),
    systemdEnv("PATH", s.path),
    ...(s.runAsNode ? [systemdEnv("ELECTRON_RUN_AS_NODE", "1")] : []),
    "WorkingDirectory=%h",
    "Restart=on-failure",
    "RestartSec=5",
    // A clean stop takes a moment: sessions are closed and terminals saved before the process exits.
    "TimeoutStopSec=30",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

const xml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

export function launchdPlist(s: ServiceSpec, label: string = LAUNCHD_LABEL): string {
  const log = join(s.home, "logs", "service.log");
  const env: [string, string][] = [["REALM_SERVICE", "1"], ["PATH", s.path], ...(s.runAsNode ? [["ELECTRON_RUN_AS_NODE", "1"] as [string, string]] : [])];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    `  <key>Label</key><string>${xml(label)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    ...s.argv.map((a) => `    <string>${xml(a)}</string>`),
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    ...env.map(([k, v]) => `    <key>${k}</key><string>${xml(v)}</string>`),
    "  </dict>",
    "  <key>RunAtLoad</key><true/>",
    // Restarted when it fails, not when it is stopped: a server that exits cleanly was asked to.
    "  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
    "  <key>ThrottleInterval</key><integer>10</integer>",
    `  <key>StandardOutPath</key><string>${xml(log)}</string>`,
    `  <key>StandardErrorPath</key><string>${xml(log)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

export type ServiceDeps = {
  platform: ServicePlatform;
  userHome: string;
  env: NodeJS.ProcessEnv;
  uid: number;
  exec: Exec;
  writeFile: (path: string, text: string) => void;
  removeFile: (path: string) => boolean;
  /** A file's text, or null when it is not there. */
  readFile?: (path: string) => string | null;
  mkdir: (path: string) => void;
  /** The launchd label, `launchdLabel` of the home; LAUNCHD_LABEL when absent. */
  label?: string;
};

async function must(exec: Exec, command: string, args: string[]): Promise<void> {
  const r = await exec(command, args);
  if (r.code !== 0) throw new CtlError("SERVICE", `${command} ${args.join(" ")} failed: ${(r.stderr || r.stdout).trim() || `exit ${r.code}`}`);
}

/** The login name from the account database, for when USER and LOGNAME are both unset (a bare cron or systemd environment). */
const osUsername = (): string => {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
};

const lingerOn = async (exec: Exec, user: string): Promise<boolean> => {
  const r = await exec("loginctl", ["show-user", user, "--property=Linger", "--value"]).catch(() => null);
  return r?.stdout.trim() === "yes";
};

/** Turns linger on for `user` if it is not already: as the user first (polkit allows it on most systemd
 *  setups), then through passwordless sudo. When neither works, says what to run and why it failed. */
async function enableLinger(exec: Exec, user: string): Promise<{ linger: "on" | "off"; advice: string | null }> {
  if (await lingerOn(exec, user)) return { linger: "on", advice: null };
  const direct = await exec("loginctl", ["enable-linger", user]).catch((e: unknown) => ({ code: 1, stdout: "", stderr: String(e) }));
  if (direct.code === 0) return { linger: "on", advice: null };
  const viaSudo = await exec("sudo", ["-n", "loginctl", "enable-linger", user]).catch(() => null);
  if (viaSudo?.code === 0) return { linger: "on", advice: null };
  const why = (direct.stderr || direct.stdout).trim();
  return { linger: "off", advice: `Linger is off, so it stops when you log out and does not start at boot${why ? ` (${why})` : ""}. Run: sudo loginctl enable-linger ${user}` };
}

/** Writes the service file and starts it. Returns what was written, whether linger is on (Linux only), and any advice worth printing. */
export async function installService(d: ServiceDeps, s: ServiceSpec): Promise<{ file: string; linger: "on" | "off" | null; advice: string | null }> {
  const label = d.label ?? LAUNCHD_LABEL;
  const file = serviceFile(d.platform, d.userHome, d.env, label);
  d.mkdir(join(file, ".."));
  if (d.platform === "linux") {
    d.writeFile(file, systemdUnit(s));
    await must(d.exec, "systemctl", ["--user", "daemon-reload"]);
    await must(d.exec, "systemctl", ["--user", "enable", SYSTEMD_UNIT]);
    // Restarted rather than started, so a server already running picks up the unit just written: an
    // update of Realm on a computer installs the service again from the new version.
    await must(d.exec, "systemctl", ["--user", "restart", SYSTEMD_UNIT]);
    // A user's units stop when their last session ends, unless the user lingers.
    const user = d.env.USER || d.env.LOGNAME || osUsername();
    const { linger, advice } = await enableLinger(d.exec, user);
    return { file, linger, advice };
  }
  // A login over SSH while nobody is logged in at the screen has no gui domain, and bootstrap into it
  // fails with a code that says nothing of why.
  const gui = await d.exec("launchctl", ["print", `gui/${d.uid}`]).catch(() => null);
  if (gui?.code !== 0) {
    const user = d.env.USER || d.env.LOGNAME || osUsername();
    throw new CtlError("SERVICE", `Nobody is logged in at this Mac's screen, so its launchd agent cannot start. Log in at ${user}'s screen once, then try again.`);
  }
  d.mkdir(join(s.home, "logs"));
  d.writeFile(file, launchdPlist(s, label));
  // Unloaded first, in case an older copy is running: bootstrap refuses a label that is loaded.
  await d.exec("launchctl", ["bootout", `gui/${d.uid}/${label}`]).catch(() => null);
  await must(d.exec, "launchctl", ["bootstrap", `gui/${d.uid}`, file]);
  return { file, linger: null, advice: `It starts when you log in. Its output goes to ${join(s.home, "logs", "service.log")}` };
}

export async function uninstallService(d: ServiceDeps): Promise<{ file: string; removed: boolean }> {
  const label = d.label ?? LAUNCHD_LABEL;
  const file = serviceFile(d.platform, d.userHome, d.env, label);
  if (d.platform === "linux") {
    await d.exec("systemctl", ["--user", "disable", "--now", SYSTEMD_UNIT]).catch(() => null);
    const removed = d.removeFile(file);
    await d.exec("systemctl", ["--user", "daemon-reload"]).catch(() => null);
    return { file, removed };
  }
  await d.exec("launchctl", ["bootout", `gui/${d.uid}/${label}`]).catch(() => null);
  return { file, removed: d.removeFile(file) };
}

export async function serviceStatus(d: ServiceDeps): Promise<{ file: string; running: boolean }> {
  const label = d.label ?? LAUNCHD_LABEL;
  const file = serviceFile(d.platform, d.userHome, d.env, label);
  if (d.platform === "linux") {
    const r = await d.exec("systemctl", ["--user", "is-active", SYSTEMD_UNIT]).catch(() => null);
    return { file, running: r?.stdout.trim() === "active" };
  }
  const r = await d.exec("launchctl", ["print", `gui/${d.uid}/${label}`]).catch(() => null);
  return { file, running: r !== null && r.code === 0 && /\bstate = running\b/.test(r.stdout) };
}
