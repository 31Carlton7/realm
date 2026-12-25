#!/bin/sh
# Run inside a bare Linux container (server-tarball.yml) with a server tarball mounted: unpacks it, starts
# `realm serve` with a listener on loopback, and calls system.info twice, as `realm status` does: over the
# home's own socket, and over the listener with an access token, the way a Mac reaches it through an SSH
# tunnel. Nothing else is installed first, so the tarball has to bring all it needs. Then it loads the
# server's PDF and graph libraries (server-tarball-libraries.mjs), and installs `claude` from npm as setup
# will: the package and version in claude-linux-<arch>.json, checked against its integrity, run with
# --version.
set -eu
tarball=$1
claude_manifest=$2
libraries=$3
app=$HOME/app
mkdir -p "$app"
tar -xzf "$tarball" -C "$app"
top=$(echo "$app"/realm-server-*)
realm=$top/bin/realm
export REALM_HOME="$HOME/realm-home"

echo "== $(. /etc/os-release && echo "$PRETTY_NAME"), $(uname -m), $(ldd --version 2>&1 | head -1)"
"$top/node/bin/node" --version
if find "$top/server/node_modules" -name claude -type f | grep -q .; then
  echo "the tarball still carries a claude binary"
  exit 1
fi

"$realm" serve --listen 127.0.0.1:8790 >"$HOME/serve.log" 2>&1 &
serve=$!
stop() { kill "$serve" 2>/dev/null || true; wait "$serve" 2>/dev/null || true; }
trap stop EXIT

up=no
for _ in $(seq 1 60); do
  if "$realm" status --json >"$HOME/status.json" 2>/dev/null; then up=yes; break; fi
  kill -0 "$serve" 2>/dev/null || break
  sleep 1
done
if [ "$up" != yes ]; then
  echo "realm serve did not answer system.info; its log:"
  cat "$HOME/serve.log"
  exit 1
fi
echo "system.info over the home socket:"
cat "$HOME/status.json"

token=$("$realm" token create ci --json | "$top/node/bin/node" -e 'let s = ""; process.stdin.on("data", (d) => s += d).on("end", () => process.stdout.write(JSON.parse(s).token))')
echo "system.info over the listener, with an access token:"
"$realm" status --server ws://127.0.0.1:8790 --token "$token" --json
echo

echo "== the server's PDF and graph libraries"
"$top/node/bin/node" "$libraries" "$top/server"

echo "== claude from npm"
"$top/node/bin/node" - "$claude_manifest" "$HOME/claude.tgz" <<'JS'
const { createHash } = require("node:crypto");
const { readFileSync, writeFileSync } = require("node:fs");
const [manifest, out] = process.argv.slice(2);
const [{ package: name, version, integrity }] = Object.values(JSON.parse(readFileSync(manifest, "utf8")));
const url = `https://registry.npmjs.org/${name}/-/${name.split("/")[1]}-${version}.tgz`;
(async () => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  const actual = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  if (actual !== integrity) throw new Error(`${url}: integrity ${actual}, expected ${integrity}`);
  writeFileSync(out, bytes);
  console.log(`${name}@${version}: ${(bytes.length / 1e6).toFixed(1)} MB, integrity matches`);
})().catch((err) => { console.error(err.message); process.exit(1); });
JS
mkdir -p "$HOME/.realm/claude"
tar -xzf "$HOME/claude.tgz" -C "$HOME/.realm/claude"
ls -l "$HOME/.realm/claude/package/claude"
"$HOME/.realm/claude/package/claude" --version
echo "== ok"
