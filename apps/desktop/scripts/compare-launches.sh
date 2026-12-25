#!/bin/bash
# Temporary: runs $SCRIPT once per launch, each launch on the build its name picks, in $ORDER.
# BUILDS="name=sha ..." (set by live-check.yml), each built in $RUNNER_TEMP/builds/<name> with this
# branch's harness copied in. typing-rest-live.mjs first seeds one home with the first build in BUILDS
# (the oldest), and every launch runs on a copy of it. Rows go to $OUT/<n>-<name>/; the table to $OUT/table.md.
set -u
ROOT=$(pwd)
DIRS="$RUNNER_TEMP/builds"
case "$SCRIPT" in
  reader-place-live.mjs) ORDER=${ORDER:-pre,main,main,pre,pre,main} ;;
  typing-rest-live.mjs) ORDER=${ORDER:-v309,r31,r31,v309,v309,r31,r31,v309} ;;
esac
sha_of() { for b in $BUILDS; do [ "${b%%=*}" = "$1" ] && echo "${b#*=}"; done; }
wrap() { if [ "$RUNNER_OS" = Linux ]; then xvfb-run -a -s "-screen 0 1920x1080x24" "$@"; else "$@"; fi; }
echo "order $ORDER; builds $BUILDS; config ${LIVE_CONFIG:-default}; sizes ${LIVE_SIZES:-default}"
failed=0
SEED=""
if [ "$SCRIPT" = typing-rest-live.mjs ]; then
  first=${BUILDS%% *}; name=${first%%=*}
  SEED="$RUNNER_TEMP/typing-seed"
  echo "::group::seed with $name"
  LIVE_BUILD=$name wrap node "$DIRS/$name/apps/desktop/scripts/$SCRIPT" seed "$SEED" 2>&1 | tee "$OUT/seed-console.txt"
  [ "${PIPESTATUS[0]}" = 0 ] || { echo "::error::seed failed"; exit 1; }
  cp "$SEED/seed.json" "$OUT/seed.json"
  echo "::endgroup::"
fi
i=0
for name in ${ORDER//,/ }; do
  i=$((i + 1))
  sha=$(sha_of "$name")
  [ -n "$sha" ] || { echo "::error::no build named $name"; exit 1; }
  dir="$OUT/$i-$name"; mkdir -p "$dir"
  echo "::group::launch $i: $name $sha ($(date -u +%T), load $(uptime | sed 's/.*load averages*: //'))"
  args=(); [ -n "$SEED" ] && args=(run "$SEED")
  LIVE_BUILD=$name LIVE_SHA=$sha LIVE_LAUNCH=$i LIVE_OUT_DIR="$dir" LIVE_OUT="$dir" \
    wrap node "$DIRS/$name/apps/desktop/scripts/$SCRIPT" ${args[@]+"${args[@]}"} 2>&1 | tee "$dir/console.txt"
  [ "${PIPESTATUS[0]}" = 0 ] || { failed=$((failed + 1)); echo "::warning::launch $i ($name) failed"; }
  echo "::endgroup::"
done
node "$ROOT/apps/desktop/scripts/$SCRIPT" --table "$OUT" | tee "$OUT/table.md"
[ "$failed" = 0 ] || { echo "::error::$failed launches failed"; exit 1; }
