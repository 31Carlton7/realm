import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import type { ExistingCheck, RemoteSuggestion, SshConfigHost, SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { profilesFile, readProfiles } from "../ctl/profiles";
import { macHostsOn } from "./drivers";
import { hostKeyAlias } from "./known-hosts";
import { SSH, aliasRoute, ownIdentity, sshArgv, sshRoute, type SshRoute } from "./ssh";

/**
 * Computers the person already has (SPEC 1, Existing computer): the aliases in their `~/.ssh/config`,
 * as Synara's picker lists them, each resolved with `ssh -G`; the servers `realm remote add` saved; and
 * a first login with their own keys before Realm sets anything up there. Their ~/.ssh files are read,
 * never written.
 */

const run = promisify(execFile);
const SSH_KEYGEN = "/usr/bin/ssh-keygen";
const SSH_KEYSCAN = "/usr/bin/ssh-keyscan";

/** The aliases a config file names, its Includes followed, in the order ssh reads them. A pattern
 *  (`*`, `?`) or a negation names no one computer, so it is left out. */
export function configAliases(file: string, sshDir: string, seen = new Set<string>()): string[] {
  if (seen.has(file)) return [];
  seen.add(file);
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return []; }
  const aliases: string[] = [];
  for (const raw of text.split("\n")) {
    const [keyword, ...words] = raw.trim().split(/\s+/);
    const key = keyword?.toLowerCase();
    if (key === "include") {
      for (const pattern of words) for (const included of expand(pattern, sshDir)) aliases.push(...configAliases(included, sshDir, seen));
    } else if (key === "host") {
      aliases.push(...words.filter((w) => !/[*?!]/.test(w)));
    }
  }
  return [...new Set(aliases)];
}

/** An Include's files: relative to ~/.ssh, with a `*` or `?` in its last part matched as ssh would. */
function expand(pattern: string, sshDir: string): string[] {
  const home = dirname(sshDir);
  const path = pattern.startsWith("~/") ? join(home, pattern.slice(2)) : isAbsolute(pattern) ? pattern : join(sshDir, pattern);
  const name = basename(path);
  if (!/[*?]/.test(name)) return [path];
  const match = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`);
  try {
    return readdirSync(dirname(path)).filter((f) => match.test(f)).sort().map((f) => join(dirname(path), f));
  } catch {
    return [];
  }
}

/** Every alias in the person's config with where ssh says it goes, or why Realm will not dial it. */
export async function sshConfigHosts(userHome: string): Promise<SshConfigHost[]> {
  const sshDir = join(userHome, ".ssh");
  const config = join(sshDir, "config");
  return Promise.all(configAliases(config, sshDir).map(async (alias): Promise<SshConfigHost> => {
    try {
      const route = await aliasRoute(alias, config);
      return { alias, host: route.host, user: route.user, port: route.port, jump: route.jump ?? null, problem: null };
    } catch (e) {
      return { alias, host: "", user: "", port: 22, jump: null, problem: e instanceof Error ? e.message : String(e) };
    }
  }));
}

/** The servers `realm remote add` saved, by name and host; their tokens stay in the file. */
export function remoteSuggestions(env: NodeJS.ProcessEnv, userHome: string): RemoteSuggestion[] {
  let profiles;
  try { profiles = readProfiles(profilesFile(env, userHome)); } catch { return []; }
  return profiles.flatMap((p) => {
    try { return [{ name: p.name, host: new URL(p.url).hostname.replace(/^\[|\]$/g, "") }]; } catch { return []; }
  });
}

/** A host key line's SHA256 fingerprint, as `ssh-keygen -l` prints it. */
export function fingerprint(line: string): string {
  const key = line.trim().split(/\s+/)[1] ?? "";
  return `SHA256:${createHash("sha256").update(Buffer.from(key, "base64")).digest("base64").replace(/=+$/, "")}`;
}

/** `type key` from each host key line, dropping the host field, markers and comments. */
function keyLines(text: string, hostField: boolean): string[] {
  return text.split("\n").flatMap((raw) => {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("@")) return [];
    const [type, key] = line.split(/\s+/).slice(hostField ? 1 : 0);
    return type && key ? [`${type} ${key}`] : [];
  });
}

const knownName = (route: SshRoute) => (route.port === 22 ? route.host : `[${route.host}]:${route.port}`);

/** The keys the person's known_hosts already holds for where `route` lands. */
async function knownKeys(route: SshRoute, userHome: string): Promise<string[]> {
  try {
    const { stdout } = await run(SSH_KEYGEN, ["-F", knownName(route), "-f", join(userHome, ".ssh", "known_hosts")]);
    return [...new Set(keyLines(stdout, true))];
  } catch {
    return [];
  }
}

/** Its keys as it offers them now, unchecked. Only a computer ssh reaches directly can be asked. */
export async function scannedKeys(route: SshRoute): Promise<string[]> {
  if (route.jump) return [];
  try {
    const { stdout } = await run(SSH_KEYSCAN, ["-T", "8", "-p", String(route.port), "--", route.host], { timeout: 15_000 });
    return [...new Set(keyLines(stdout, true))];
  } catch {
    return [];
  }
}

/** What went wrong with a login, in a sentence, from ssh's stderr. */
function loginProblem(stderr: string, name: string): string {
  if (/Permission denied/.test(stderr)) return `None of your SSH keys worked on ${name}. Add your key to ssh-agent or to ~/.ssh/config, then check again.`;
  if (/Host key verification failed|IDENTIFICATION HAS CHANGED/.test(stderr)) return `${name} offered a different host key from the one Realm was given.`;
  const last = stderr.trim().split("\n").filter((l) => !l.startsWith("Warning:")).pop();
  return `Could not log in to ${name}${last ? `: ${last}` : ""}`;
}

export const MIN_MACOS = 14;

/** What another Mac called `name` lacks for Realm, or null: Apple silicon and macOS 14 or newer. A
 *  `version` that could not be read ("") is not known, so it refuses nothing here. */
export function macShortfall(name: string, machine: string, version: string): string | null {
  if (machine !== "arm64") return `Realm needs a Mac with Apple silicon, and ${name} has ${machine === "x86_64" ? "an Intel processor" : machine || "a processor Realm could not read"}`;
  const major = Number(version.split(".")[0]);
  if (version && Number.isInteger(major) && major < MIN_MACOS) return `Realm needs macOS ${MIN_MACOS} or newer, and ${name} runs macOS ${version}`;
  return null;
}

/** What a check runs there: `uname -sm`, and with another Mac switched on, the macOS version after it. */
const checkCommand = () => (macHostsOn() ? "uname -sm; sw_vers -productVersion 2>/dev/null || true" : "uname -sm");

/** Why Realm will not set up the computer `name` whose check printed `stdout`, or null. */
export function systemProblem(name: string, stdout: string): string | null {
  const [uname = "", version = ""] = stdout.trim().split("\n").map((l) => l.trim());
  const [kernel = "", machine = ""] = uname.split(/\s+/);
  if (kernel === "Darwin") {
    if (!macHostsOn()) return `${name} is a Mac. Setting up another Mac comes in a later Realm.`;
    const shortfall = macShortfall(name, machine, version);
    return shortfall && `${shortfall}.`;
  }
  return kernel !== "Linux" ? `${name} runs ${kernel || "a system Realm does not know"}, and Realm needs Linux.` : null;
}

/**
 * Logs in to `target` with the person's own keys and runs `uname -sm`, changing nothing there. Its host
 * key is checked against `hostKeys` when the person trusted those, else against their known_hosts; a
 * computer they have never connected to is not logged in to, and its keys come back to be trusted first.
 */
export async function checkExisting(target: SshTarget, userHome: string, hostKeys?: string[]): Promise<ExistingCheck> {
  const userConfig = join(userHome, ".ssh", "config");
  const name = target.alias ?? target.host;
  const none = { answered: false, hostKeys: [], fingerprints: [], keySource: null, system: null };
  let route: SshRoute;
  try {
    route = await sshRoute(target, userConfig);
  } catch (e) {
    return { ...none, problem: e instanceof CtlError ? e.message : String(e) };
  }
  const known = hostKeys ? [] : await knownKeys(route, userHome);
  const keys = hostKeys ?? (known.length > 0 ? known : await scannedKeys(route));
  const said = { hostKeys: keys, fingerprints: keys.map(fingerprint), keySource: hostKeys ? "trusted" as const : known.length > 0 ? "known_hosts" as const : "scanned" as const };
  if (keys.length === 0) {
    return { ...none, problem: route.jump
      ? `Connect to ${name} once with ssh, so its host key is in your known_hosts, then check again.`
      : `${route.host} did not answer on port ${route.port}.` };
  }
  if (said.keySource === "scanned") return { ...said, answered: false, system: null, problem: null };

  const dir = mkdtempSync(join(tmpdir(), "realm-check-"));
  try {
    const knownHosts = join(dir, "known_hosts");
    writeFileSync(knownHosts, keys.map((k) => `${hostKeyAlias("check")} ${k}\n`).join(""), { mode: 0o600 });
    const own = await ownIdentity(target, userConfig);
    const args = sshArgv({ hostId: "check", route, identityFile: "", agentSocket: "", knownHosts, own }, ["-o", "ConnectTimeout=10"], checkCommand());
    const r = await run(SSH, args, { timeout: 30_000 }).then(
      ({ stdout }) => ({ code: 0, stdout, stderr: "" }),
      (e: { code?: number; stdout?: string; stderr?: string }) => ({ code: typeof e.code === "number" ? e.code : 255, stdout: e.stdout ?? "", stderr: e.stderr ?? "" }),
    );
    if (r.code !== 0) return { ...said, answered: false, system: null, problem: loginProblem(r.stderr, name) };
    return { ...said, answered: true, system: r.stdout.trim().split("\n")[0]?.trim() ?? "", problem: systemProblem(name, r.stdout) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
