import type { SshTarget } from "@realm/contracts";
import { hostKeyAlias } from "./known-hosts";

export const SSH = "/usr/bin/ssh";

/** Everything ssh needs to log in to one computer as Realm. */
export interface SshLink {
  hostId: string;
  target: SshTarget;
  /** The computer's public key in Realm's agent (`SshAgent.add`). */
  identityFile: string;
  agentSocket: string;
  knownHosts: string;
  /** The person's `~/.ssh/config`, read only when the target is one of its aliases. */
  userConfig: string;
}

const quote = (path: string) => `"${path}"`;

/**
 * The arguments for `/usr/bin/ssh` to `link`, with `flags` before the destination and `command`
 * after it. Each `-o` here beats the same setting in a config file, so the person's config can choose
 * where an alias goes (ProxyJump, HostName, port) but cannot turn on agent forwarding, offer another
 * key, or loosen the host key check. A target that is not an alias reads no config at all.
 */
export function sshArgv(link: SshLink, flags: string[] = [], command?: string): string[] {
  const options = [
    "BatchMode=yes",
    "StrictHostKeyChecking=yes",
    `UserKnownHostsFile=${quote(link.knownHosts)}`,
    "GlobalKnownHostsFile=/dev/null",
    `HostKeyAlias=${hostKeyAlias(link.hostId)}`,
    `IdentityAgent=${quote(link.agentSocket)}`,
    `IdentityFile=${quote(link.identityFile)}`,
    "IdentitiesOnly=yes",
    "ForwardAgent=no",
    "ServerAliveInterval=15",
    "ServerAliveCountMax=3",
    "ExitOnForwardFailure=yes",
  ];
  const { target } = link;
  const destination = target.alias
    ? ["-F", link.userConfig, target.alias]
    : ["-F", "/dev/null", "-p", String(target.port), "-l", target.user, target.host];
  const args = [...options.flatMap((o) => ["-o", o]), ...flags, ...destination];
  return command === undefined ? args : [...args, command];
}
