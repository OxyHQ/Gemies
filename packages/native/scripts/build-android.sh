#!/usr/bin/env bash
# Builds the native Gemies for Android from the `.bloom` sources: no React Native, Hermes, Expo or
# JavaScript bundle. Writes .bloom/dist/android/Gemies.apk (a signed APK).
#
#   packages/native/scripts/build-android.sh [--release] [--abis arm64-v8a,x86_64] [--app-id <id>] [--generate]
#
# Needs `bloom` and `bloom-native` on PATH (or $BLOOM, $BLOOM_NATIVE), the Android SDK
# ($ANDROID_HOME), a JDK 17+ and Gradle 9.4.1 ($GRADLE_HOME or $BLOOM_GRADLE). It is `bloom build
# android` with two additions `bloom build android` of Bloom's main cannot make yet
# (docs/native-migration.md, "Huecos de Bloom", gaps 2 and 3): the Kotlin standard library's Storage
# module is linked (`--std JSON,Storage`: the app's settings persist in `KeyValueStore`), and the
# app's theme provider is the one in Native/android/GemiesAppearance.kt.
#
# A release build signs with $BLOOM_ANDROID_KEYSTORE (+ _PASSWORD, $BLOOM_ANDROID_KEY_ALIAS) as
# oxy's android-release.yml sets them; without one it signs with the machine's Android debug key, or a throwaway one.
# `--fixtures` builds Gemies-fixtures.apk, a debug build whose Activity and Gemies screens hold invented
# rows (Fixtures/*.fixture.bloom replace Sources/*/…Source.bloom in a copy of the package), to look at
# them; it is refused with --release, and scripts/check-fixtures-absent.sh checks any other APK.
# `--abis a,b` writes one APK per ABI (Gemies-<abi>.apk), as the store build does.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
release=0
generate_only=0
fixtures=0
abis=""
app_id=""
while [ $# -gt 0 ]; do
  case "$1" in
    --release) release=1; shift ;;
    --generate) generate_only=1; shift ;;
    --fixtures) fixtures=1; shift ;;
    --abis) abis="${2:?--abis needs a list}"; shift 2 ;;
    --app-id) app_id="${2:?--app-id needs an id}"; shift 2 ;;
    *) echo "build-android: unknown option $1" >&2; exit 2 ;;
  esac
done

native="${BLOOM_NATIVE:-$(command -v bloom-native || true)}"
[ -x "$native" ] || { echo "build-android: bloom-native is not on PATH (set BLOOM_NATIVE)" >&2; exit 2; }

# The id comes from Package.bloom's `app: App(id:)` unless one is given.
if [ -z "$app_id" ]; then
  app_id="$(sed -n 's/^ *id: "\([^"]*\)".*/\1/p' "$here/Package.bloom" | head -1)"
fi
[ -n "$app_id" ] || { echo "build-android: no app id in Package.bloom" >&2; exit 2; }

if [ "$fixtures" = 1 ] && [ "$release" = 1 ]; then
  echo "build-android: --fixtures is a screenshot build; it is never a release" >&2
  exit 2
fi
# What is built: this package, or (with --fixtures) a copy with the fixture sources swapped in.
root="$here"
if [ "$fixtures" = 1 ]; then
  root="$here/.bloom/fixtures-pkg"
  rm -rf "$root"
  mkdir -p "$root"
  (cd "$here" && tar --exclude=.bloom --exclude=node_modules -cf - .) | (cd "$root" && tar -xf -)
  ln -sfn "$here/node_modules" "$root/node_modules"
  cp "$here/Fixtures/ActivitySource.fixture.bloom" "$root/Sources/ActivityKit/ActivitySource.bloom"
  cp "$here/Fixtures/ActivityDebugBar.fixture.bloom" "$root/Sources/Activity/ActivityDebugBar.bloom"
  cp "$here/Fixtures/CatalogSource.fixture.bloom" "$root/Sources/CatalogKit/CatalogSource.bloom"
  cp "$here/Fixtures/CatalogDebugBar.fixture.bloom" "$root/Sources/Catalog/CatalogDebugBar.bloom"
fi
project="$root/.bloom/native/android"
dist="$here/.bloom/dist/android"
apk_name="Gemies"
[ "$fixtures" = 1 ] && apk_name="Gemies-fixtures"
rm -rf "$root/.bloom/native"
mkdir -p "$dist" "$root/.bloom/native"

# The Gradle project (build files, manifest, icons, signing, ABI splits) is `bloom build android`'s
# own. Its Kotlin is JSON-only in Bloom's main, so the sources come from `bloom-native emit` with
# the Storage module linked and replace the project's.
bloom_bin="${BLOOM:-$(command -v bloom || true)}"
[ -x "$bloom_bin" ] || { echo "build-android: bloom is not on PATH (set BLOOM)" >&2; exit 2; }
(cd "$root" && "$bloom_bin" build android --generate >/dev/null)
sources="$root/.bloom/native/sources"
"$native" emit --target kotlin-compose "$root" --module Gemies --std JSON,Storage \
  --android-project "$sources" --app-id "$app_id"
rm -rf "$project/app/src/main/kotlin"
cp -R "$sources/app/src/main/kotlin" "$project/app/src/main/kotlin"
if [ -d "$sources/app/src/main/assets" ]; then
  rm -rf "$project/app/src/main/assets"
  cp -R "$sources/app/src/main/assets" "$project/app/src/main/assets"
fi
rm -rf "$sources"

# The overlay: our theme provider, and the one call in the generated activity that names Bloom's.
src="$project/app/src/main/kotlin"
mkdir -p "$src/ai/gemies/nativehost"
cp "$here/Native/android/GemiesAppearance.kt" "$src/ai/gemies/nativehost/"
activity="$(find "$src" -name MainActivity.kt | head -1)"
[ -n "$activity" ] || { echo "build-android: the generated MainActivity.kt is missing" >&2; exit 1; }
count="$(grep -c 'setContent { BloomThemeProvider {' "$activity" || true)"
[ "$count" = 1 ] || { echo "build-android: expected one 'setContent { BloomThemeProvider {' in $activity, found $count (Bloom's activity changed: update this script)" >&2; exit 1; }
sed -i.bak 's/setContent { BloomThemeProvider {/setContent { ai.gemies.nativehost.GemiesAppearance {/' "$activity"
rm -f "$activity.bak"

if [ "$generate_only" = 1 ]; then
  echo "build-android: project in $project"
  exit 0
fi

gradle_bin="${BLOOM_GRADLE:-}"
if [ -z "$gradle_bin" ]; then
  if [ -n "${GRADLE_HOME:-}" ]; then gradle_bin="$GRADLE_HOME/bin/gradle"; else gradle_bin="$(command -v gradle || true)"; fi
fi
[ -x "$gradle_bin" ] || { echo "build-android: Gradle 9.4.1 not found (set GRADLE_HOME or BLOOM_GRADLE)" >&2; exit 2; }

args=()
# `--abis`: one APK per ABI (Gradle's ABI splits, as `bloom build android --store` writes them), each
# named Gemies-<abi>.apk; Gemies.apk is the first. Without it, one APK with every ABI.
[ -z "$abis" ] || args+=("-PbloomArchitectures=$abis" "-PbloomAbiSplits=true")
if [ "$release" = 1 ]; then
  if [ -z "${BLOOM_ANDROID_KEYSTORE:-}" ]; then
    # No release key: Android's own debug key when the machine has one (so a build installs over
    # the debug build of the same id), else a throwaway one. Never a key that ships.
    if [ -f "$HOME/.android/debug.keystore" ]; then
      export BLOOM_ANDROID_KEYSTORE="$HOME/.android/debug.keystore" BLOOM_ANDROID_KEYSTORE_PASSWORD=android BLOOM_ANDROID_KEY_ALIAS=androiddebugkey
    else
      keystore="$here/.bloom/throwaway.keystore"
      if [ ! -f "$keystore" ]; then
        keytool -genkeypair -keystore "$keystore" -storepass gemies-native -keypass gemies-native \
          -alias throwaway -keyalg RSA -keysize 2048 -validity 3650 -dname "CN=Gemies native, O=local build" >/dev/null 2>&1
      fi
      export BLOOM_ANDROID_KEYSTORE="$keystore" BLOOM_ANDROID_KEYSTORE_PASSWORD=gemies-native BLOOM_ANDROID_KEY_ALIAS=throwaway
    fi
  fi
  (cd "$project" && "$gradle_bin" :app:assembleRelease ${args[@]+"${args[@]}"} --console=plain)
  built="$project/app/build/outputs/apk/release/app-release.apk"
else
  (cd "$project" && "$gradle_bin" :app:assembleDebug ${args[@]+"${args[@]}"} --console=plain)
  built="$project/app/build/outputs/apk/debug/app-debug.apk"
fi
if [ -n "$abis" ]; then
  variant=debug
  [ "$release" = 1 ] && variant=release
  first=""
  for abi in ${abis//,/ }; do
    apk="$project/app/build/outputs/apk/$variant/app-$abi-$variant.apk"
    [ -f "$apk" ] || { echo "build-android: Gradle wrote no $apk" >&2; exit 1; }
    cp "$apk" "$dist/$apk_name-$abi.apk"
    echo "build-android: $dist/$apk_name-$abi.apk"
    [ -n "$first" ] || first="$dist/$apk_name-$abi.apk"
  done
  cp "$first" "$dist/$apk_name.apk"
else
  cp "$built" "$dist/$apk_name.apk"
  echo "build-android: $dist/$apk_name.apk"
fi
