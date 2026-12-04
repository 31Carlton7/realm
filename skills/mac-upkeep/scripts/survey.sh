#!/bin/bash
# Read-only survey of where this Mac's disk and memory went. Deletes nothing.
# Usage: survey.sh [project-root ...]   (defaults to the folders below that exist)

IDLE_DAYS=${IDLE_DAYS:-14}
ROOTS=("$@")
if [ ${#ROOTS[@]} -eq 0 ]; then
  for dir in "$HOME/Developer" "$HOME/Projects" "$HOME/Code" "$HOME/Desktop" "$HOME/Documents" "${REALM_HOME:-$HOME/Realm}"; do
    [ -d "$dir" ] && ROOTS+=("$dir")
  done
fi

size_of() { du -xsk "$@" 2>/dev/null | awk '{s+=$1} END {printf "%.1f GB", s/1048576}'; }
row() { printf "  %-44s %10s\n" "$1" "$2"; }

echo "## Disk"
df -h /System/Volumes/Data | awk 'NR==2 {print "  free " $4 " of " $2 " (" $5 " used)"}'
tmutil listlocalsnapshots / 2>/dev/null | grep -c com.apple | awk '{print "  local snapshots: " $1}'

echo
echo "## Memory"
sysctl -n kern.memorystatus_vm_pressure_level | awk '{l=$1; print "  pressure level: " l " (" (l==1?"normal":l==2?"warn":"critical") ")"}'
sysctl -n vm.swapusage | sed 's/^/  swap: /'
memory_pressure -Q 2>/dev/null | tail -1 | sed 's/^/  /'
echo "  uptime:$(uptime | sed 's/.*up/ up/; s/, [0-9]* users.*//')"
echo "  heaviest processes (footprint):"
top -l 1 -o mem -n 12 -stats pid,mem,command 2>/dev/null | awk '/^PID/ {go=1; next} go' | sed 's/^/    /'

echo
echo "## Regenerable caches (safe to clear)"
row "Xcode DerivedData" "$(size_of ~/Library/Developer/Xcode/DerivedData)"
row "Simulator caches" "$(size_of ~/Library/Developer/CoreSimulator/Caches)"
row "npm cache" "$(size_of ~/.npm/_cacache)"
command -v pnpm >/dev/null && row "pnpm store" "$(size_of "$(pnpm store path 2>/dev/null)")"
row "SwiftPM cache" "$(size_of ~/Library/Caches/org.swift.swiftpm)"
command -v brew >/dev/null && row "Homebrew cache" "$(size_of "$(brew --cache)")"
row "Gradle caches" "$(size_of ~/.gradle/caches)"
row "pip cache" "$(size_of ~/Library/Caches/pip)"
row "App updater caches (*-updater, ShipIt)" "$(size_of ~/Library/Caches/*updater* ~/Library/Caches/*ShipIt*)"
row "Trash ($(ls -A ~/.Trash 2>/dev/null | wc -l | tr -d ' ') items)" "$(size_of ~/.Trash)"

echo
echo "## Simulators"
xcrun simctl list devices 2>/dev/null | grep -c unavailable | awk '{print "  unavailable devices: " $1}'
for dir in ~/Library/Developer/CoreSimulator/Devices/*/; do
  udid=$(basename "$dir")
  [ -f "$dir/device.plist" ] || continue
  name=$(/usr/libexec/PlistBuddy -c 'Print :name' "$dir/device.plist" 2>/dev/null)
  state=$(xcrun simctl list devices 2>/dev/null | grep "$udid" | grep -o '(Booted)\|(Shutdown)' | tr -d '()')
  used=$(plutil -extract lastUsedAt raw "$dir/device.plist" 2>/dev/null)
  used_epoch=$(date -j -u -f '%Y-%m-%dT%H:%M:%SZ' "$used" +%s 2>/dev/null || echo 0)
  age=$(( ( $(date +%s) - used_epoch ) / 86400 ))
  printf "  %-30s %-9s used %3sd ago  %8s  %s\n" "$name" "$state" "$age" "$(size_of "$dir")" "$udid"
done
echo "  device support (one per iOS version a phone was plugged in with):"
for d in ~/Library/Developer/Xcode/*DeviceSupport/*/; do
  [ -d "$d" ] && printf "    %-40s %s\n" "$(basename "$d")" "$(size_of "$d")"
done
xcrun simctl runtime list 2>/dev/null | grep -E '^iOS|^watchOS|^tvOS|^visionOS|^xrOS' | sed 's/^/  runtime: /'

echo
echo "## Idle dependency and build folders (not touched in ${IDLE_DAYS}+ days)"
total=0
while IFS= read -r -d '' dir; do
  kb=$(du -xsk "$dir" 2>/dev/null | cut -f1)
  [ "${kb:-0}" -lt 102400 ] && continue   # ignore under 100 MB
  total=$((total + kb))
  printf "  %6.1f GB  %s\n" "$(echo "$kb/1048576" | bc -l)" "${dir/#$HOME/~}"
done < <(find "${ROOTS[@]}" -maxdepth 7 -type d \
  \( -name node_modules -o -name .next -o -name DerivedData -o -name Pods -o -name .turbo -o -name .expo -o -name target -o -name .build \) \
  -mtime +"$IDLE_DAYS" -prune -print0 2>/dev/null)
printf "  total: %.1f GB\n" "$(echo "$total/1048576" | bc -l)"

echo
echo "## Git worktrees (main checkouts found under the roots)"
find "${ROOTS[@]}" -maxdepth 4 -type d -name .git -prune 2>/dev/null | while read -r gitdir; do
  repo=$(dirname "$gitdir")
  count=$(git -C "$repo" worktree list --porcelain 2>/dev/null | grep -c '^worktree ')
  [ "$count" -gt 1 ] || continue
  echo "  ${repo/#$HOME/~}: $((count - 1)) linked worktrees"
done

echo
echo "## Other big places (look, never auto-clear)"
row "Messages attachments" "$(size_of ~/Library/Messages)"
row "Mail" "$(size_of ~/Library/Mail)"
row "Claude desktop VM bundles" "$(size_of ~/Library/Application\ Support/Claude/vm_bundles)"
row "Downloads" "$(size_of ~/Downloads)"
row "Movies" "$(size_of ~/Movies)"
