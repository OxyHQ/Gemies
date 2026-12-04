#!/usr/bin/env bash
# Tests for scripts/check-apk-purity.sh on synthetic archives (small zips: no Android SDK, no
# build). Each case names what it holds and whether the gate must pass or fail, and for a failure
# which rule must be reported. Run: scripts/test-check-apk-purity.sh
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
gate="$here/check-apk-purity.sh"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
command -v zip >/dev/null || { echo "test-check-apk-purity: zip is required" >&2; exit 2; }

allowed="$work/allowed.txt"
printf '%s\n' 'libandroidx.graphics.path.so  # test' 'libnative-ok.so # test' >"$allowed"

passed=0
failed=0

# make <name> <entry>… : an archive with the entries (path[=content]); a native-clean base is
# always inside (a manifest, a dex and one listed library).
make() {
  local name="$1"; shift
  local dir="$work/$name.dir"
  mkdir -p "$dir"
  (
    cd "$dir" || exit 1
    printf 'package=so.test.app android:name=so.test.app.MainActivity' >AndroidManifest.xml
    printf 'dex\n035\0Lso/test/app/MainActivity;\0Landroidx/compose/ui/Modifier;' >classes.dex
    mkdir -p lib/arm64-v8a
    printf 'elf' >lib/arm64-v8a/libandroidx.graphics.path.so
    for spec in "$@"; do
      path="${spec%%=*}"
      content=""
      [ "$spec" = "$path" ] || content="${spec#*=}"
      mkdir -p "$(dirname "$path")"
      printf '%s' "$content" >"$path"
    done
    rm -f "../$name.apk"
    zip -qr "../$name.apk" . -x '.DS_Store'
  )
  echo "$work/$name.apk"
}

# expect <label> <exit status> <rule or ''> <apk> [gate args]
expect() {
  local label="$1" want="$2" rule="$3" apk="$4"; shift 4
  local out status
  out="$("$gate" --allowed-libs "$allowed" "$@" "$apk" 2>&1)"
  status=$?
  if [ "$status" != "$want" ]; then
    echo "not ok - $label: exit $status, wanted $want"; echo "$out" | sed 's/^/    /'; failed=$((failed + 1)); return
  fi
  if [ -n "$rule" ] && ! grep -q "FAIL $rule" <<<"$out"; then
    echo "not ok - $label: no '$rule' violation reported"; echo "$out" | sed 's/^/    /'; failed=$((failed + 1)); return
  fi
  echo "ok - $label"
  passed=$((passed + 1))
}

expect "a clean native app passes" 0 "" "$(make clean)"
expect "a listed native library in every ABI passes" 0 "" "$(make abis lib/x86_64/libandroidx.graphics.path.so=x lib/armeabi-v7a/libnative-ok.so=x)"

expect "index.android.bundle fails" 1 javascript-bundle "$(make bundle assets/index.android.bundle=js)"
expect "a Hermes bytecode file fails" 1 javascript-bundle "$(make hbc assets/app.hbc=x)"
expect "a loose .js file fails" 1 javascript-file "$(make js assets/web/app.js=x)"
expect "libhermes fails" 1 javascript-engine "$(make hermes lib/arm64-v8a/libhermesvm.so=x)"
expect "libjsi fails" 1 javascript-engine "$(make jsi lib/arm64-v8a/libjsi.so=x)"
expect "libfbjni fails" 1 javascript-engine "$(make fbjni lib/arm64-v8a/libfbjni.so=x)"
expect "libreactnative fails" 1 react-native-library "$(make rn lib/arm64-v8a/libreactnative.so=x)"
expect "libreact_codegen_* fails" 1 react-native-library "$(make codegen lib/arm64-v8a/libreact_codegen_rnscreens.so=x)"
expect "libappmodules fails" 1 react-native-library "$(make appmodules lib/arm64-v8a/libappmodules.so=x)"
expect "libreanimated fails" 1 react-native-library "$(make reanimated lib/arm64-v8a/libreanimated.so=x)"
expect "libworklets fails" 1 react-native-library "$(make worklets lib/arm64-v8a/libworklets.so=x)"
expect "librnscreens fails" 1 react-native-library "$(make screens lib/arm64-v8a/librnscreens.so=x)"
expect "librnsvg fails" 1 react-native-library "$(make svg lib/arm64-v8a/librnsvg.so=x)"
expect "libgesturehandler fails" 1 react-native-library "$(make gesture lib/arm64-v8a/libgesturehandler.so=x)"
expect "libsafeareacontext fails" 1 react-native-library "$(make safearea lib/arm64-v8a/libsafeareacontext.so=x)"
expect "libRNKC fails" 1 react-native-library "$(make rnkc lib/arm64-v8a/libRNKC.so=x)"
expect "libexpo-* fails" 1 expo-library "$(make expo lib/arm64-v8a/libexpo-modules-core.so=x)"
expect "Expo's update manifest fails" 1 expo-updates-asset "$(make manifest assets/app.manifest={})"
expect "a native library off the allow-list fails" 1 unlisted-native-lib "$(make unlisted lib/arm64-v8a/libsurprise.so=x)"
expect "a React Native class in a dex fails" 1 javascript-runtime-class "$(make dexreact classes2.dex='Lcom/facebook/react/ReactActivity;')"
expect "a Hermes class in a dex fails" 1 javascript-runtime-class "$(make dexhermes classes2.dex='Lcom/facebook/hermes/reactexecutor/HermesExecutor;')"
expect "an Expo module class in a dex fails" 1 javascript-runtime-class "$(make dexexpo classes2.dex='Lexpo/modules/core/ModuleRegistry;')"
expect "a manifest naming ReactActivity fails" 1 manifest "$(make mreact AndroidManifest.xml='<activity android:name=".MainActivity" ReactActivity>')"
expect "a manifest naming expo-updates fails" 1 manifest "$(make mexpo AndroidManifest.xml='<meta-data android:name="expo.modules.updates.ENABLED">')"
make nomanifest >/dev/null
(cd "$work/nomanifest.dir" && rm AndroidManifest.xml && rm -f ../nomanifest.apk && zip -qr ../nomanifest.apk .)
expect "an archive with no manifest fails" 1 manifest "$work/nomanifest.apk"

big="$(make big payload.bin="$(head -c 2097152 /dev/zero | tr '\0' 'x')")"
expect "an archive over the size limit fails" 1 size "$big" --max-mb 0
expect "the same archive under a generous limit passes" 0 "" "$big" --max-mb 15

# An app bundle keeps files under the module's directory; the same rules read through it.
mkdir -p "$work/aab.dir/base/lib/arm64-v8a" "$work/aab.dir/base/assets" "$work/aab.dir/base/dex" "$work/aab.dir/base/manifest"
(
  cd "$work/aab.dir" || exit 1
  : >BundleConfig.pb
  printf 'so.test.app' >base/manifest/AndroidManifest.xml
  printf 'Lso/test/app/MainActivity;' >base/dex/classes.dex
  printf 'elf' >base/lib/arm64-v8a/libandroidx.graphics.path.so
  zip -qr ../clean.aab .
  printf 'js' >base/assets/index.android.bundle
  zip -qr ../bundle.aab .
)
expect "a clean app bundle passes" 0 "" "$work/clean.aab"
expect "a bundle in an app bundle's base module fails" 1 javascript-bundle "$work/bundle.aab"

expect "a missing file is a usage error" 2 "" "$work/does-not-exist.apk"
echo "not a zip" >"$work/notzip.apk"
expect "a file that is not a zip is a tooling error" 2 "" "$work/notzip.apk"

echo
echo "$passed passed, $failed failed"
[ "$failed" = 0 ]
