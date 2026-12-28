#!/usr/bin/env bash
# Builds what the release page carries: the Android library, the Unity package with that same library
# inside and the text of the page, taken from CHANGELOG.md. The publish workflow, the release gates and
# a run by hand all go through this script, so they produce the same files.
#
#   scripts/pack-release.sh X.Y.Z <new directory>
set -euo pipefail

die() {
  echo "pack-release: $*" >&2
  exit 1
}

[[ $# -eq 2 ]] || die 'usage: pack-release.sh X.Y.Z <new directory>'
version=$1
[[ ! -e $2 ]] || die "the directory already exists: $2"
out=$(realpath -m -- "$2")
cd "$(dirname "$0")/.."

for manifest in package.json unity/package.json; do
  found=$(node -p 'require(process.argv[1]).version' "./$manifest")
  [[ $found == "$version" ]] || die "$manifest has version $found, not $version"
done
notes=$(awk -v heading="## [$version]" '/^## \[/ { keep = index($0, heading) == 1 } keep' CHANGELOG.md)
[[ -n $notes ]] || die "no section ## [$version] in CHANGELOG.md"

(cd android && ./gradlew --no-daemon :xhub-sdk:testDebugUnitTest :xhub-sdk:assembleRelease)

plugins=unity/Runtime/Plugins/Android
aar=$out/xhub-sdk-$version.aar
mkdir -p "$out"
cp android/xhub-sdk/build/outputs/aar/xhub-sdk-release.aar "$aar"
# The package must carry this build only: a leftover AAR of an earlier one would be packed next to it.
rm -f "$plugins"/*.aar
cp "$aar" "$plugins/xhub-sdk.aar"
npm pack ./unity --pack-destination "$out"
tar -xzOf "$out/online.xhub.sdk-$version.tgz" package/Runtime/Plugins/Android/xhub-sdk.aar | cmp - "$aar" ||
  die 'the library inside the Unity package is not the one just built'
printf '%s\n' "$notes" >"$out/notes.md"
