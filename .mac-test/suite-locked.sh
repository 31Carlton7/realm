#!/bin/bash
# Run one heavy step (install, build, test run, live capture) under the shared suite lock.
# Usage: suite-locked.sh "<who>: <what>" <command> [args...]
# Waits for ~/realm-scratch/.suite-lock, writes the owner note, runs the command and releases the lock
# only if it is still this run's. Exits with the command's status.
# A task session runs this file rather than an inline mkdir/trap/rm: an inline command that names rm with a
# variable or a substitution raises an Allow card that nobody can answer.
L="$HOME/realm-scratch/.suite-lock"
note="$1"
shift
[ $# -gt 0 ] || { echo "usage: suite-locked.sh \"<who>: <what>\" <command> [args...]" >&2; exit 64; }
# The same line `pnpm live` waits in (scripts/live-local.mjs), so whoever came first goes first. A ticket is
# <ms>-<pid>, touched every second; one left alone for a minute belongs to a run that is gone.
Q="${REALM_LIVE_QUEUE:-$HOME/Desktop/Home/Work/Projects/realm/.git/realm-live-queue}"
mkdir -p "$Q"
ticket="$(date +%s)000-$$"
trap 'rm -f "$Q/$ticket"' EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
while :; do
  printf '%s' "$note" > "$Q/$ticket"
  find "$Q" -type f -mmin +1 -delete 2>/dev/null
  if [ "$(ls "$Q" | sort | head -1)" = "$ticket" ]; then
    mkdir "$L" 2>/dev/null && break
    # Killed before it could release. Only the first in line gets here, so no two runs clear it.
    held="$(sed -n 's/^pid: //p' "$L/owner" 2>/dev/null)"
    [ -n "$held" ] && ! kill -0 "$held" 2>/dev/null && { echo "$(head -1 "$L/owner") is gone; taking over" >&2; rm -rf "$L"; continue; }
  fi
  sleep 1
done
rm -f "$Q/$ticket"
release() {
  [ "$(sed -n 's/^pid: //p' "$L/owner" 2>/dev/null)" = "$$" ] && rm -rf "$L"
}
trap release EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
printf 'owner: %s\npid: %s\nwhen: %s\n' "$note" "$$" "$(date)" > "$L/owner"
"$@"
