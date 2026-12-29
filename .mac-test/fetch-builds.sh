#!/bin/bash
# Puts the two GitHub builds and Electron in builds/, checked against SHAS.json.
#   fetch-builds.sh <run-id>        from the workflow run's mac-test-builds artifact
#   fetch-builds.sh --tar <file>    from a tarball already here (the rehearsal on a runner)
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
builds="$here/builds"
[ -e "$builds" ] && { echo "$builds is already there"; exit 1; }
dl="$(mktemp -d "$here/.download.XXXXXX")"
trap 'rm -rf "$dl"' EXIT
free_gb() { df -k "$here" | awk 'NR==2 { printf "%.1f", $4 / 1048576 }'; }
echo "free before: $(free_gb) GB"
if [ "${1:-}" = --tar ]; then tarball="$2"
else
  gh run download "$1" -R 31Carlton7/realm -n mac-test-builds -D "$dl"
  tarball="$dl/mac-test-builds.tar.gz"
fi
mkdir "$builds"
tar -xzf "$tarball" -C "$builds"
[ "${1:-}" = --tar ] || rm -f "$tarball"
version="$(plutil -extract electron raw "$builds/SHAS.json")"
want="$(plutil -extract electronZipSha256 raw "$builds/SHAS.json")"
zip=""
for z in "${ELECTRON_ZIP:-}" "$HOME"/Library/Caches/electron/*/"electron-v$version-darwin-arm64.zip"; do
  [ -f "$z" ] && [ "$(shasum -a 256 "$z" | cut -d' ' -f1)" = "$want" ] && { zip="$z"; break; }
done
if [ -z "$zip" ]; then
  curl -fsSL -o "$dl/electron.zip" "https://github.com/electron/electron/releases/download/v$version/electron-v$version-darwin-arm64.zip"
  [ "$(shasum -a 256 "$dl/electron.zip" | cut -d' ' -f1)" = "$want" ] || { echo "the downloaded Electron does not match SHAS.json"; exit 1; }
  zip="$dl/electron.zip"
fi
echo "Electron $version from $zip"
mkdir "$builds/electron"
ditto -x -k "$zip" "$builds/electron"
# Never a Dock app: an agent app, re-signed ad hoc as the stock one is.
plutil -replace LSUIElement -bool true "$builds/electron/Electron.app/Contents/Info.plist"
codesign --force --deep --sign - "$builds/electron/Electron.app" 2>/dev/null
echo "arch: $(lipo -archs "$builds/electron/Electron.app/Contents/MacOS/Electron")"
echo "builds: $(du -sh "$builds" | cut -f1); free after: $(free_gb) GB"
