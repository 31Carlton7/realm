import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { hostKeyAlias } from "./known-hosts";

export const SSH = "/usr/bin/ssh";

/** Where ssh dials, spelled out: no config file is read when Realm dials it. `jump` is a ProxyJump
 *  chain of `user@host:port` hops. */
export interface SshRoute {
  host: string;
  port: number;
  user: string;
  jump?: string;
}

/** Everything ssh needs to log in to one computer as Realm. */
export interface SshLink {
  hostId: string;
  route: SshRoute;
  /** The computer's public key in Realm's agent (`SshAgent.add`). */
  identityFile: string;
  agentSocket: string;
  knownHosts: string;
  /** The person's own keys, for a computer Realm's key is not on yet (`ownIdentity`). Set, ssh offers
   *  these instead of Realm's. */
  own?: OwnIdentity;
}

/** The keys the person's own ssh would offer a computer: the IdentityFiles their config names for it
 *  (or ssh's defaults), the agent it would ask, null being the one in SSH_AUTH_SOCK, and whether it
 *  offers only agent keys that match one of those files. Off (ssh's default), a key held only in the
 *  agent (1Password, Secretive, a hardware key) is offered too. */
export interface OwnIdentity {
  identityFiles: string[];
  agent: string | null;
  identitiesOnly: boolean;
}

const quote = (path: string) => `"${path}"`;

/** An alias Realm will not dial, said once rather than redialled. */
const aliasRefused = (message: string) => new CtlError("HOST_ALIAS_REFUSED", message);

/** A host or user that ssh could take for an option, or that would split a jump hop or a shell word. */
const HOP_HOST = /^[A-Za-z0-9._%:-]+$/;
const HOP_USER = /^[A-Za-z0-9._-]+$/;

/** Every line `ssh -G` resolves for `args` as a key and its value, in order, reading the person's
 *  config and connecting to nothing. A key ssh can take more than once (IdentityFile) comes once a line. */
async function resolveLines(userConfig: string, args: string[]): Promise<[string, string][]> {
  let stdout: string;
  try {
    ({ stdout } = await promisify(execFile)(SSH, ["-G", "-F", userConfig, ...args]));
  } catch (e) {
    throw new CtlError("HOST_UNREACHABLE", `ssh could not read ${userConfig}: ${(e as { stderr?: string }).stderr?.trim() || String(e)}`);
  }
  return stdout.split("\n").flatMap((line) => {
    const at = line.indexOf(" ");
    return at > 0 ? [[line.slice(0, at), line.slice(at + 1)] as [string, string]] : [];
  });
}

/** What `ssh -G` resolves for `args`, the first value of each key. */
async function resolve(userConfig: string, args: string[]): Promise<Map<string, string>> {
  const got = new Map<string, string>();
  for (const [key, value] of await resolveLines(userConfig, args)) if (!got.has(key)) got.set(key, value);
  return got;
}

/** ssh -G's arguments for `target`: its alias, or its address spelled out. */
const resolveArgs = (target: SshTarget) => (target.alias ? ["--", target.alias] : ["-l", target.user, "-p", String(target.port), "--", target.host]);

function spelledOut(got: Map<string, string>, name: string): { host: string; port: number; user: string } {
  const proxy = got.get("proxycommand");
  if (proxy && proxy !== "none") throw aliasRefused(`${name} reaches its computer through a ProxyCommand, which Realm does not run; use ProxyJump or the computer's address`);
  const host = got.get("hostname") ?? "";
  const user = got.get("user") ?? "";
  const port = Number(got.get("port"));
  if (!HOP_HOST.test(host) || host.startsWith("-") || !HOP_USER.test(user) || user.startsWith("-") || !Number.isInteger(port)) {
    throw aliasRefused(`${name} resolves to a host or user Realm will not pass to ssh`);
  }
  return { host, port, user };
}

/** One ProxyJump hop, `[ssh://][user@]host[:port]`, resolved through the person's config as ssh would. */
async function hop(userConfig: string, spec: string): Promise<string> {
  const m = /^(?:ssh:\/\/)?(?:([^@]+)@)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(spec);
  if (!m) throw aliasRefused(`Realm cannot read the ProxyJump hop "${spec}"`);
  const [, user, host, port] = m;
  const name = host!.replace(/^\[|\]$/g, "");
  if (name.startsWith("-") || user?.startsWith("-")) throw aliasRefused(`Realm will not pass the ProxyJump hop "${spec}" to ssh`);
  const at = spelledOut(await resolve(userConfig, [...(user ? ["-l", user] : []), ...(port ? ["-p", port] : []), "--", name]), `The ProxyJump hop ${spec}`);
  return `${at.user}@${at.host.includes(":") ? `[${at.host}]` : at.host}:${at.port}`;
}

/**
 * Where ssh goes for `target`. A typed address is used as it is. An alias is resolved once through the
 * person's `~/.ssh/config` with `ssh -G`, taking only its HostName, User, Port and ProxyJump (each hop
 * resolved the same way), so nothing else in that config (shared connections, forwards, other keys)
 * reaches the ssh Realm runs. An alias that needs a ProxyCommand is refused.
 */
export async function sshRoute(target: SshTarget, userConfig: string): Promise<SshRoute> {
  if (!target.alias) return { host: target.host, port: target.port, user: target.user };
  return aliasRoute(target.alias, userConfig);
}

/** Where `alias` in the person's config goes, as `sshRoute` resolves it. */
export async function aliasRoute(alias: string, userConfig: string): Promise<SshRoute> {
  const got = await resolve(userConfig, ["--", alias]);
  const route: SshRoute = spelledOut(got, alias);
  const jumps = got.get("proxyjump");
  if (jumps && jumps !== "none") route.jump = (await Promise.all(jumps.split(",").map((spec) => hop(userConfig, spec)))).join(",");
  return route;
}

/** The keys the person's own ssh would offer `target`, from their config as `ssh -G` reads it. */
export async function ownIdentity(target: SshTarget, userConfig: string): Promise<OwnIdentity> {
  const lines = await resolveLines(userConfig, resolveArgs(target));
  const agent = lines.find(([key]) => key === "identityagent")?.[1];
  return {
    identityFiles: lines.filter(([key]) => key === "identityfile").map(([, value]) => value),
    agent: agent && agent !== "SSH_AUTH_SOCK" ? agent : null,
    identitiesOnly: lines.find(([key]) => key === "identitiesonly")?.[1] === "yes",
  };
}

/**
 * The arguments for `/usr/bin/ssh` to `link`, with `flags` before the destination and `command`
 * after it. No config file is read (`-F /dev/null`), so the only keys offered are Realm's (or, with
 * `link.own`, the ones the person's ssh would offer), the only forwards are the ones in `flags`, the
 * host key check is Realm's pin, and no shared connection is joined or left running.
 */
export function sshArgv(link: SshLink, flags: string[] = [], command?: string): string[] {
  const identity = link.own
    ? [
        ...(link.own.agent ? [`IdentityAgent=${quote(link.own.agent)}`] : []),
        ...link.own.identityFiles.map((f) => `IdentityFile=${quote(f)}`),
        `IdentitiesOnly=${link.own.identitiesOnly ? "yes" : "no"}`,
      ]
    : [`IdentityAgent=${quote(link.agentSocket)}`, `IdentityFile=${quote(link.identityFile)}`, "IdentitiesOnly=yes"];
  const options = [
    "BatchMode=yes",
    "StrictHostKeyChecking=yes",
    `UserKnownHostsFile=${quote(link.knownHosts)}`,
    "GlobalKnownHostsFile=/dev/null",
    `HostKeyAlias=${hostKeyAlias(link.hostId)}`,
    ...identity,
    "ForwardAgent=no",
    "ControlMaster=no",
    "ControlPath=none",
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
    "ExitOnForwardFailure=yes",
  ];
  const { route } = link;
  const args = [
    "-F", "/dev/null",
    ...options.flatMap((o) => ["-o", o]),
    ...(route.jump ? ["-J", route.jump] : []),
    ...flags,
    "-p", String(route.port), "-l", route.user, "--", route.host,
  ];
  return command === undefined ? args : [...args, command];
}
