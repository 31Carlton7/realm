#!/bin/sh
# Builds InjectionLite and the events shim into one simulator dylib, once per version of either, and prints its
# path: the value for DYLD_INSERT_LIBRARIES. Kept under ~/Library/Caches, never in an app's repo.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
cache="$HOME/Library/Caches/realm-hot-reload"
# Keyed by the package and the shim, so a new pin or a changed shim builds afresh.
key=$(cat "$here/dylib/Package.swift" "$here/dylib/Sources/RealmHotReload/shim.m" | shasum | cut -c1-12)
out="$cache/$key/RealmHotReload"

if [ ! -f "$out" ]; then
  work="$cache/build"
  rm -rf "$work"
  mkdir -p "$work"
  cp -R "$here/dylib/" "$work/package"
  (cd "$work/package" && xcodebuild -quiet -scheme RealmHotReload -configuration Debug \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/dd" \
    -skipPackagePluginValidation build >&2) || exit 1
  built=$(find "$work/dd/Build/Products/Debug-iphonesimulator" -path '*RealmHotReload.framework/RealmHotReload' | head -1)
  [ -n "$built" ] || { echo "build-dylib: xcodebuild finished but left no RealmHotReload.framework" >&2; exit 1; }
  mkdir -p "$(dirname "$out")"
  cp "$built" "$out"
  rm -rf "$work"
fi
echo "$out"
