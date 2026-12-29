#!/bin/bash
# The rehearsal on a GitHub Mac runner: the same run.sh, end to end, then proof of what it left.
#   rehearse.sh <mac-test dir> <scenario>
# scenarios: normal | deadline | input (a real-looking mouse move, then Esc) | kill (main killed mid-drag)
#            | frozen (main stopped mid-drag, so only the watchdog's deadline acts)
# Prints PASS/FAIL lines; exits 1 if any FAIL.
set -u
MT="$1"; scenario="$2"
pilot="$MT/state/bin/pilot"
fails=0
pass() { echo "PASS $*"; }
fail() { echo "FAIL $*"; fails=$((fails + 1)); }
stamp() { date +%s; }

# Decoys: an unrelated process, and a listener on the port the test wants first, so it takes the next.
sleep 7200 & decoy=$!
python3 -c 'import socket,time; s=socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("127.0.0.1", 47310)); s.listen(); time.sleep(7200)' & decoy_port=$!
sleep 1
echo "decoys: sleep $decoy, listener on 47310 $decoy_port"

latest_run() { ls -dt "$MT"/runs/*/ 2>/dev/null | head -1; }
wait_for() { # <file-glob-cmd> <pattern> <seconds>
  local i=0
  while [ $i -lt "$3" ]; do
    local d; d="$(latest_run)"
    [ -n "$d" ] && grep -q "$2" "$d/$1" 2>/dev/null && return 0
    sleep 1; i=$((i + 1))
  done
  return 1
}

if [ ! -d "$MT/state" ]; then
  t0=$(stamp); "$MT/run.sh" prepare; rc=$?; echo "TIME prepare $(( $(stamp) - t0 )) s (exit $rc)"
  [ $rc = 0 ] || { fail "prepare exited $rc"; exit 1; }
fi
before="$("$pilot" check)"; echo "before: $before"
home_xy="$(echo "$before" | python3 -c 'import json,sys; print(" ".join(str(round(v)) for v in json.load(sys.stdin)["pointer"]))')"

# run.sh refuses a busy Mac, and a fresh runner is busy for minutes.
wait_idle() {
  local i=0 quiet=0 idle
  while [ $i -lt 60 ] && [ $quiet -lt 4 ]; do
    idle="$(top -l 2 -n 0 -s 5 | awk '/CPU usage/ {v=$7} END {print int(v)}')"
    [ "${idle:-0}" -ge 65 ] && quiet=$((quiet + 1)) || quiet=0
    i=$((i + 1))
  done
  echo "idle ${idle}% after $i samples"
}

one_run() { # <label> <action> <expected stop reason, a pattern>
  local label="$1" action="$2" want="$3" t0 rc main prior
  wait_idle
  prior="$(latest_run)"
  t0=$(stamp)
  case "$action" in
    none) "$MT/run.sh" run; rc=$? ;;
    *)
      "$MT/run.sh" run & local runner=$!
      # Mid-drag: the corner probe's drag comes first, so wait for the next one, the measured drag.
      local i=0
      while [ $i -lt 600 ] && kill -0 $runner 2>/dev/null && { [ "$(latest_run)" = "$prior" ] || [ "$(cat "$(latest_run)/progress.jsonl" 2>/dev/null | grep -c '"line":"drag-start')" -lt 2 ]; }; do sleep 0.5; i=$((i + 1)); done
      [ $i -lt 600 ] && kill -0 $runner 2>/dev/null || { fail "$label: no measured drag started"; wait $runner; return; }
      sleep "${MID_DRAG_S:-1.5}"
      main="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["mainPid"])' "$(latest_run)/state.json")"
      echo "acting on main $main: $action"
      case "$action" in
        move) "$pilot" poke move ;;
        esc) "$pilot" poke esc ;;
        kill) kill -9 "$main" ;;
        freeze) kill -STOP "$main" ;;
      esac
      wait $runner; rc=$?
      if [ "$action" = kill ] || [ "$action" = freeze ]; then
        # The watchdog does the cleaning; wait for it to say so.
        local i=0; while [ $i -lt 120 ] && ! grep -q "done\|nothing to do" "$(latest_run)/watchdog.log" 2>/dev/null; do sleep 1; i=$((i + 1)); done
        [ "$action" = freeze ] && kill -CONT "$main" 2>/dev/null
      fi ;;
  esac
  echo "TIME $label $(( $(stamp) - t0 )) s (exit $rc)"
  local dir; dir="$(latest_run)"
  [ -n "$dir" ] && [ "$dir" != "$prior" ] || { fail "$label: the run never started"; return; }
  local reason; reason="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("stopReason"))' "$dir/state.json")"
  echo "$reason" | grep -qE "$want" && pass "$label: ended by: $reason" || fail "$label: ended by: $reason, expected $want"
  if [ "$action" = none ] && [ "$label" = normal ]; then
    [ $rc = 0 ] && pass "normal: exit 0" || fail "normal: exit $rc"
    # run trims whole pairs to stay near 5 minutes; the verdict needs 4.
    grep -qE "of [4-6] pairs" "$dir/summary.txt" && pass "normal: $(grep -oE '[0-9] pairs' "$dir/summary.txt" | head -1) measured" || fail "normal: fewer than 4 pairs"
  fi
  echo "--- $label: stop reason, watchdog"
  grep -h '"what":"log"' "$dir/progress.jsonl" | grep -o '"s":"[^"]*STOP[^"]*' | head -2
  cat "$dir/watchdog.log"
  case "$action" in kill|freeze) grep -q "ACTING" "$dir/watchdog.log" && grep -q " done$" "$dir/watchdog.log" && pass "$label: the watchdog cleaned up" || fail "$label: the watchdog did not clean up" ;; esac
  check_after "$label" "$dir"
}

check_after() { # <label> <run-dir>
  local label="$1" dir="$2" now
  now="$("$pilot" check)"
  echo "$now" | grep -q '"leftDown":false' && pass "$label: mouse is up" || fail "$label: mouse is DOWN: $now"
  local xy; xy="$(echo "$now" | python3 -c 'import json,sys; print(" ".join(str(round(v)) for v in json.load(sys.stdin)["pointer"]))')"
  [ "$xy" = "$home_xy" ] && pass "$label: pointer back at $xy" || fail "$label: pointer at $xy, started at $home_xy"
  kill -0 "$decoy" 2>/dev/null && pass "$label: decoy process alive" || fail "$label: decoy process gone"
  kill -0 "$decoy_port" 2>/dev/null && pass "$label: decoy listener on 47310 alive" || fail "$label: decoy listener gone"
  local out; out="$(python3 - "$dir/state.json" <<'PY'
import json, subprocess, sys, os
s = json.load(open(sys.argv[1]))
for p in s["processes"]:
    r = subprocess.run(["ps", "-o", "lstart=", "-p", str(p["pid"])], capture_output=True, text=True).stdout.strip()
    alive = r == p["started"]
    group = False
    if p["group"]:
        try: os.killpg(p["pid"], 0); group = True
        except ProcessLookupError: pass
        except PermissionError: group = True
    print(("FAIL" if alive or group else "PASS") + f" process {p['name']} {p['pid']}: " + ("still running" if alive else "group left" if group else "gone"))
for d in s["made"]:
    print(("FAIL" if os.path.exists(d) else "PASS") + f" folder {d}: " + ("still there" if os.path.exists(d) else "removed"))
wd = s.get("watchdogPid")
if wd:
    r = subprocess.run(["ps", "-o", "lstart=", "-p", str(wd)], capture_output=True, text=True).stdout.strip()
    print(("FAIL watchdog still running" if r else "PASS watchdog gone"))
PY
)"
  echo "$out"
  fails=$((fails + $(echo "$out" | grep -c '^FAIL')))
  [ -d "$HOME/realm-scratch/.suite-lock" ] && fail "$label: suite lock still held" || pass "$label: suite lock released"
  ls "$dir"
  [ -f "$dir/summary.txt" ] && cat "$dir/summary.txt"
}

case "$scenario" in
  normal) one_run normal none "^done$" ;;
  deadline) MT_DEADLINE_S="${DEADLINE_S:-75}" one_run deadline none "deadline" ;;
  input) one_run input-move move "real-input"; one_run input-esc esc "stopped esc" ;;
  kill) one_run kill kill "^None$" ;;
  frozen) MT_DEADLINE_S="${DEADLINE_S:-75}" MID_DRAG_S=0.5 one_run frozen freeze "^None$" ;;
  *) echo "unknown scenario $scenario"; exit 64 ;;
esac
kill "$decoy" "$decoy_port" 2>/dev/null
echo "fails: $fails"
[ $fails = 0 ]
