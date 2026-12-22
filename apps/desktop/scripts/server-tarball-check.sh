#!/bin/sh
# Run inside a bare Linux container (server-tarball.yml) with a server tarball mounted: unpacks it, starts
# `realm serve` with a listener on loopback, and calls system.info twice, as `realm status` does: over the
# home's own socket, and over the listener with an access token, the way a Mac reaches it through an SSH
# tunnel. Nothing else is installed first, so the tarball has to bring all it needs.
set -eu
tarball=$1
app=$HOME/app
mkdir -p "$app"
tar -xzf "$tarball" -C "$app"
top=$(echo "$app"/realm-server-*)
realm=$top/bin/realm
export REALM_HOME="$HOME/realm-home"

echo "== $(. /etc/os-release && echo "$PRETTY_NAME"), $(uname -m), $(ldd --version 2>&1 | head -1)"
"$top/node/bin/node" --version
# The Agent SDK's own `claude`, the Linux build the server starts for a turn. --version needs no sign-in.
"$(find "$top/server/node_modules/.pnpm" -path '*claude-agent-sdk-linux-*/claude' -type f)" --version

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
echo "== ok"
