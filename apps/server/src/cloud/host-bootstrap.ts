import { CtlError } from "../ctl/errors";
import type { HostIdle } from "./idle-keeper";

/**
 * How the Mac reaches a host's realm-server:
 * - `tailscale`: Tailscale Serve on the host's tailnet name (`realm serve --tailscale`), no inbound port;
 * - `proxy`: the provider's own HTTPS proxy forwards to `0.0.0.0:port` (`--behind-proxy`, a Blaxel preview);
 * - `ssh`: loopback only, for an SSH tunnel.
 */
export type HostReach = "tailscale" | "proxy" | "ssh";

export type HostBootstrap = {
  /** The Mac's own Realm version: the host runs the same release, from its Linux package. */
  realmVersion: string;
  reach: HostReach;
  /** The remote listener's port. Tailscale Serve and the SSH tunnel dial it on loopback. */
  port: number;
  idle: HostIdle | null;
};

const VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

/**
 * The one script that makes a fresh Debian or Ubuntu machine a Realm host, run as root: by a VM's
 * startup script on every boot, or once by hand. It installs Node 22 (for the agent CLIs), the pinned
 * Realm release's Linux package (Realm runs on the Electron inside it, as Node), `claude` and `codex`,
 * and Tailscale when that is the way in; then runs `realm serve` as a `realm` user under systemd, or
 * in the background where there is no systemd (a sandbox).
 *
 * Nothing in it carries a credential. Each CLI signs in on the host as its own device later, and the
 * host needs no cloud credentials at all: powering itself off is one sudoers rule for one command.
 *
 * Safe to run again: a package already at its version is left alone, and the server restarts on the
 * new release.
 */
export function hostBootstrapScript(b: HostBootstrap): string {
  if (!VERSION.test(b.realmVersion)) throw new CtlError("USAGE", `${b.realmVersion} is not a Realm release version`);
  if (!Number.isInteger(b.port) || b.port < 1 || b.port > 65535) throw new CtlError("USAGE", `${b.port} is not a port`);
  const idle = b.idle === null ? "off" : b.idle.kind === "standby" ? "standby" : `stop:${b.idle.minutes}`;
  if (b.idle?.kind === "stop" && (!Number.isInteger(b.idle.minutes) || b.idle.minutes < 1)) throw new CtlError("USAGE", "the idle stop is a whole number of minutes, 1 or more");
  return [
    "#!/bin/bash",
    "# Makes this machine a Realm cloud host. Written by Realm; safe to run again.",
    "set -euo pipefail",
    `realm_version=${b.realmVersion}`,
    `reach=${b.reach}`,
    `port=${b.port}`,
    `idle=${idle}`,
    BODY,
  ].join("\n");
}

// Bash, inside a JS template: every `${` that is bash's own is written `\${`.
const BODY = `
user=realm
export DEBIAN_FRONTEND=noninteractive
say() { echo "realm-bootstrap: $*" >&2; }

# Realm's Linux package is a glibc Electron in a deb: Alpine (Blaxel's base image) cannot run it.
if ! command -v apt-get >/dev/null; then say "Realm hosts need Debian or Ubuntu; this machine has no apt-get"; exit 1; fi
arch=$(dpkg --print-architecture)
if [ "$arch" != amd64 ]; then say "Realm has no Linux package for $arch yet"; exit 1; fi

apt-get update -qq
# Electron loads ALSA even as Node, and Realm's package does not depend on it. Ubuntu 24.04 renamed it.
alsa=libasound2
apt-cache show libasound2t64 >/dev/null 2>&1 && alsa=libasound2t64
apt-get install -y -qq --no-install-recommends ca-certificates curl git sudo xz-utils "$alsa" >/dev/null

# Node 22 runs the agent CLIs; Realm brings its own runtime.
if ! node --version 2>/dev/null | grep -q '^v22[.]'; then
  say "installing Node 22"
  dist=https://nodejs.org/dist/latest-v22.x
  tmp=$(mktemp -d)
  curl -fsSL "$dist/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  tarball=$(grep -o 'node-v22[.0-9]*-linux-x64[.]tar[.]xz' "$tmp/SHASUMS256.txt" | head -n1)
  curl -fsSL "$dist/$tarball" -o "$tmp/$tarball"
  (cd "$tmp" && grep " $tarball\\$" SHASUMS256.txt | sha256sum -c --quiet)
  tar -xJf "$tmp/$tarball" -C /usr/local --strip-components=1 --no-same-owner --exclude='*.md' --exclude=LICENSE
  rm -rf "$tmp"
fi

if [ "$(dpkg-query -W -f='\${Version}' realm 2>/dev/null || true)" != "$realm_version" ]; then
  say "installing Realm $realm_version"
  tmp=$(mktemp -d)
  chmod 755 "$tmp" # apt reads the package as its own sandbox user
  curl -fsSL "https://github.com/31Carlton7/realm/releases/download/v$realm_version/realm_\${realm_version}_amd64.deb" -o "$tmp/realm.deb"
  apt-get install -y -qq "$tmp/realm.deb" >/dev/null
  rm -rf "$tmp"
fi
ln -sf /opt/Realm/resources/bin/realm /usr/local/bin/realm

say "installing claude and codex"
npm install -g --silent --no-fund --no-audit @anthropic-ai/claude-code @openai/codex

id -u "$user" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$user"
home=$(getent passwd "$user" | cut -d: -f6)

if [ "$reach" = tailscale ]; then
  command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
  # Lets the server, which is not root, run tailscale serve. Joining the tailnet is a sign-in of its own.
  tailscale set --operator="$user" || say "tailscale is not up yet; realm serve waits for it to join"
fi

# The idle keeper powers the VM off itself: this one command, and nothing else, without a password.
rule=/etc/sudoers.d/realm-idle-stop
if [ "\${idle%%:*}" = stop ]; then
  echo "$user ALL=(root) NOPASSWD: /usr/bin/systemctl poweroff" > "$rule.new"
  chmod 0440 "$rule.new"
  visudo -cqf "$rule.new"
  mv "$rule.new" "$rule"
else
  rm -f "$rule"
fi

args=(serve --home "$home/Realm")
case $reach in
  tailscale) args+=(--tailscale --listen "127.0.0.1:$port") ;;
  proxy) args+=(--behind-proxy --listen "0.0.0.0:$port") ;;
  ssh) args+=(--listen "127.0.0.1:$port") ;;
esac
case $idle in
  stop:*) args+=(--idle-stop "\${idle#stop:}") ;;
  standby) args+=(--standby) ;;
esac

if [ -d /run/systemd/system ]; then
  cat > /etc/systemd/system/realm.service <<UNIT
[Unit]
Description=Realm server
Wants=network-online.target
After=network-online.target

[Service]
User=$user
WorkingDirectory=$home
Environment=HOME=$home
Environment=PATH=/usr/local/bin:/usr/bin:/bin
ExecStart=/usr/local/bin/realm \${args[*]}
Restart=on-failure
RestartSec=10

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --quiet realm.service
  systemctl restart realm.service
  say "realm serve is running under systemd (realm.service)"
else
  # A sandbox with no init to keep it: started once, in the background, as the realm user.
  runuser -u "$user" -- env HOME="$home" PATH=/usr/local/bin:/usr/bin:/bin setsid realm "\${args[@]}" >>"$home/realm-serve.log" 2>&1 < /dev/null &
  say "realm serve started in the background (log: $home/realm-serve.log)"
fi
`;
