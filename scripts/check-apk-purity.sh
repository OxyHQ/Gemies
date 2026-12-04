#!/usr/bin/env bash
# The native-host gate: an Android app built from `.bloom` must carry no JavaScript runtime.
#
#   scripts/check-apk-purity.sh [--max-mb N] [--allowed-libs FILE] [--aapt2 PATH] <app.apk|app.aab>
#
# The owner's definition of done for the native Gemies is measured on the artifact, not on the
# source: "the compiled app has 0 tsx, js or react; it is 100% native". So this reads the APK (or
# AAB) and fails, listing every offender, when it holds any of:
#   - a JavaScript payload: index.android.bundle, *.bundle, *.jsbundle, *.hbc, *.js, *.mjs, *.cjs;
#   - an engine or React Native / Expo native library (Hermes, JSC, jsi, fbjni, libreact*,
#     libappmodules, libexpo*, reanimated, worklets, screens, svg, gesture handler, safe area,
#     RNKC), or any lib/*/*.so that is not on the registered allow-list;
#   - Expo's update manifest (assets/app.manifest, assets/app.config, assets/expo-root.pem);
#   - dex classes of React Native, Hermes, fbjni, SoLoader, Expo modules or Software Mansion;
#   - an AndroidManifest that names ReactActivity, com.facebook.react, SoLoader or Expo;
#   - a size above the limit (15 MiB by default: Bloom ADR 0004's N-P3 gate for the arm64 APK).
#
# The allow-list is scripts/apk-purity-allowed-libs.txt: one native library file name per line,
# each with the reason it is there. A new .so in a native build is a decision, so it is a diff.
#
# Exit status: 0 clean, 1 violations, 2 usage or tooling error.
set -uo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
max_mb="${APK_PURITY_MAX_MB:-15}"
allowed_libs="${APK_PURITY_ALLOWED_LIBS:-$here/apk-purity-allowed-libs.txt}"
aapt2="${AAPT2:-}"
artifact=""

usage() {
  sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit 2
}

while [ $# -gt 0 ]; do
  case "$1" in
    --max-mb) max_mb="${2:?--max-mb needs a number}"; shift 2 ;;
    --allowed-libs) allowed_libs="${2:?--allowed-libs needs a file}"; shift 2 ;;
    --aapt2) aapt2="${2:?--aapt2 needs a path}"; shift 2 ;;
    -h | --help) usage ;;
    -*) echo "check-apk-purity: unknown option $1" >&2; usage ;;
    *) [ -z "$artifact" ] || { echo "check-apk-purity: one artifact at a time" >&2; exit 2; }; artifact="$1"; shift ;;
  esac
done

[ -n "$artifact" ] || usage
[ -f "$artifact" ] || { echo "check-apk-purity: $artifact is not a file" >&2; exit 2; }
[ -f "$allowed_libs" ] || { echo "check-apk-purity: the allow-list $allowed_libs does not exist" >&2; exit 2; }
command -v unzip >/dev/null || { echo "check-apk-purity: unzip is required" >&2; exit 2; }
case "$max_mb" in '' | *[!0-9]*) echo "check-apk-purity: --max-mb is a whole number" >&2; exit 2 ;; esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
violations="$tmp/violations"
: >"$violations"

fail() { # fail <rule> <what>
  printf '  FAIL %-22s %s\n' "$1" "$2" >>"$violations"
}

# The entries, as the archive names them. An app bundle keeps each module's files under its
# own directory (base/lib/…, base/dex/…); the rules read one layout, so the module is dropped.
unzip -Z1 "$artifact" >"$tmp/raw" 2>"$tmp/unzip.err" || {
  echo "check-apk-purity: $artifact is not a readable zip: $(cat "$tmp/unzip.err")" >&2
  exit 2
}
bundle=0
if grep -qx 'BundleConfig.pb' "$tmp/raw"; then bundle=1; fi
: >"$tmp/entries" # normalised<TAB>raw
while IFS= read -r raw; do
  case "$raw" in */) continue ;; esac
  name="$raw"
  if [ "$bundle" = 1 ]; then
    case "$raw" in
      BundleConfig.pb | META-INF/* | BUNDLE-METADATA/*) ;;
      */*) name="${raw#*/}" ;;
    esac
  fi
  printf '%s\t%s\n' "$name" "$raw" >>"$tmp/entries"
done <"$tmp/raw"

# --- Files -------------------------------------------------------------------------------------
while IFS="$(printf '\t')" read -r name raw; do
  base="${name##*/}"
  case "$name" in
    META-INF/*) continue ;;
  esac
  case "$base" in
    index.android.bundle | *.jsbundle | *.hbc | *.bundle)
      fail "javascript-bundle" "$name" ;;
    *.js | *.mjs | *.cjs)
      fail "javascript-file" "$name" ;;
  esac
  case "$name" in
    assets/app.manifest | assets/app.config | assets/expo-root.pem)
      fail "expo-updates-asset" "$name" ;;
  esac
  case "$name" in
    lib/*/*.so | */lib/*/*.so)
      named=1
      case "$base" in
        libhermes* | libjsi.so | libfbjni.so | libjsc* | libv8* | libquickjs*)
          fail "javascript-engine" "$name" ;;
        libreactnative* | libreact_codegen_* | libreact-native* | libreact_* | libappmodules.so)
          fail "react-native-library" "$name" ;;
        libexpo*)
          fail "expo-library" "$name" ;;
        libreanimated* | libworklets* | librnscreens* | librnsvg* | libgesturehandler* | libsafeareacontext* | libRNKC* | librnskia*)
          fail "react-native-library" "$name" ;;
        *) named=0 ;;
      esac
      # A library the rules above name is already an offender; the rest must be on the list.
      [ "$named" = 0 ] || continue
      listed=0
      while IFS= read -r line; do
        line="${line%%#*}"
        set -- $line
        [ "${1:-}" = "$base" ] && { listed=1; break; }
      done <"$allowed_libs"
      [ "$listed" = 1 ] || fail "unlisted-native-lib" "$name (not in $(basename "$allowed_libs"))"
      ;;
  esac
done <"$tmp/entries"

# --- Dex ---------------------------------------------------------------------------------------
# A dex keeps every class descriptor as a plain string ("Lcom/facebook/react/ReactActivity;"), so
# a scan of its bytes finds them with no dex tool. A minified build that renames a library's
# classes hides them here; the native libraries, the bundle and the manifest are the checks that
# do not depend on names.
dex_pattern='L(com/facebook/(react|hermes|jni|soloader|yoga)|expo/modules|com/swmansion)/[A-Za-z0-9_/$]*'
while IFS="$(printf '\t')" read -r name raw; do
  case "$name" in
    classes*.dex | dex/*.dex | */dex/*.dex) ;;
    *) continue ;;
  esac
  found="$(unzip -p "$artifact" "$raw" | LC_ALL=C grep -a -o -E "$dex_pattern" | LC_ALL=C sort -u)"
  if [ -n "$found" ]; then
    count="$(printf '%s\n' "$found" | wc -l | tr -d ' ')"
    sample="$(printf '%s\n' "$found" | sed -n '1,3p' | tr '\n' ' ')"
    fail "javascript-runtime-class" "$name: $count classes, e.g. $sample"
  fi
done <"$tmp/entries"

# --- Manifest ----------------------------------------------------------------------------------
manifest_raw="$(awk -F'\t' '$1 == "AndroidManifest.xml" || $1 == "manifest/AndroidManifest.xml" { print $2; exit }' "$tmp/entries")"
if [ -z "$manifest_raw" ]; then
  fail "manifest" "no AndroidManifest.xml in the archive"
else
  if [ -z "$aapt2" ]; then
    if command -v aapt2 >/dev/null 2>&1; then
      aapt2="$(command -v aapt2)"
    elif [ -n "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}" ]; then
      aapt2="$(ls -d "${ANDROID_HOME:-$ANDROID_SDK_ROOT}"/build-tools/*/aapt2 2>/dev/null | sort -V | tail -1)"
    fi
  fi
  : >"$tmp/manifest.txt"
  decoded=0
  if [ "$bundle" = 0 ] && [ -n "$aapt2" ] && [ -x "$aapt2" ]; then
    if "$aapt2" dump xmltree --file AndroidManifest.xml "$artifact" >"$tmp/manifest.txt" 2>/dev/null && [ -s "$tmp/manifest.txt" ]; then
      decoded=1
    fi
  fi
  if [ "$decoded" = 0 ]; then
    # No aapt2 (or an app bundle, whose manifest is protobuf): the manifest's strings sit in the
    # file as UTF-8 or UTF-16, so drop the NULs and read them.
    unzip -p "$artifact" "$manifest_raw" | LC_ALL=C tr -d '\000' >"$tmp/manifest.txt"
  fi
  manifest_pattern='ReactActivity|ReactApplication|com\.facebook\.react|com\.facebook\.soloader|expo\.modules|expo\.updates|EXPO_|host\.exp\.exponent|expo-updates'
  hits="$(LC_ALL=C grep -a -o -E "$manifest_pattern" "$tmp/manifest.txt" | LC_ALL=C sort -u | tr '\n' ' ')"
  [ -z "$hits" ] || fail "manifest" "AndroidManifest.xml names: $hits"
fi

# --- Size --------------------------------------------------------------------------------------
bytes="$(wc -c <"$artifact" | tr -d ' ')"
limit=$((max_mb * 1048576))
mib="$(awk -v b="$bytes" 'BEGIN { printf "%.2f", b / 1048576 }')"
if [ "$bytes" -gt "$limit" ]; then
  fail "size" "$bytes bytes ($mib MiB) is over the $max_mb MiB limit"
fi

# --- Report ------------------------------------------------------------------------------------
kind="APK"
[ "$bundle" = 1 ] && kind="AAB"
echo "check-apk-purity: $artifact ($kind)"
echo "  size: $bytes bytes ($mib MiB), limit $max_mb MiB"
libs="$(cut -f1 "$tmp/entries" | grep -E '(^|/)lib/[^/]+/[^/]+\.so$' | sed 's#.*/##' | sort | uniq -c | awk '{ printf "%s(x%s) ", $2, $1 }')"
echo "  native libraries: ${libs:-none}"
dexes="$(awk -F'\t' '$1 ~ /\.dex$/ { n++ } END { print n + 0 }' "$tmp/entries")"
echo "  dex files: $dexes; entries: $(wc -l <"$tmp/entries" | tr -d ' ')"

if [ -s "$violations" ]; then
  echo "FAILED: this is not a 100% native app. Offenders:"
  sort "$violations"
  echo "$(wc -l <"$violations" | tr -d ' ') violation(s)."
  exit 1
fi
echo "PASSED: no JavaScript runtime, React Native or Expo in the artifact."
