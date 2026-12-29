#!/bin/bash
# The Mac resize test for #1504, one command per phase (see lib/mactest.mjs):
#   run.sh plan      what it will do and how long; starts nothing
#   run.sh prepare   checks and seeds, ahead of time; nothing on screen
#   run.sh run       takes the screen and the pointer for about 5 minutes; Esc stops it
#   run.sh clean     removes what prepare made
here="$(cd "$(dirname "$0")" && pwd)"
electron="$here/builds/electron/Electron.app/Contents/MacOS/Electron"
if [ -x "$electron" ]; then node=(env ELECTRON_RUN_AS_NODE=1 "$electron"); else node=(node); fi
# Nothing of the shell's Realm reaches the test: an agent's shell carries the owner's home.
for v in $(env | sed -n 's/^\(REALM_[A-Za-z0-9_]*\)=.*/\1/p'); do unset "$v"; done
case "${1:-}" in
  run)
    lock="${MT_SUITE_LOCK:-$HOME/realm-scratch/tools/suite-locked.sh}"
    [ -x "$lock" ] || { echo "no suite lock script at $lock"; exit 1; }
    export MT_LOCK_DIR="$HOME/realm-scratch/.suite-lock"
    [ -d "$MT_LOCK_DIR" ] && echo "waiting for the suite lock, held by: $(head -1 "$MT_LOCK_DIR/owner" 2>/dev/null)"
    exec "$lock" "speed: resize test on this Mac (takes the screen)" "${node[@]}" "$here/lib/mactest.mjs" run ;;
  plan|prepare|clean) exec "${node[@]}" "$here/lib/mactest.mjs" "$1" ;;
  *) echo "usage: run.sh plan | prepare | run | clean"; exit 64 ;;
esac
