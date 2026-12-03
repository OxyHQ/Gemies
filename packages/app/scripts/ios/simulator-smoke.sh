#!/usr/bin/env bash
# Start the installed release as a normal user and retain simulator diagnostics on failure.
set -euo pipefail
project=$(cd "$(dirname "$0")/../../fixtures/ios/startup" && pwd)
device=$1
product=$2
evidence=$3
mkdir -p "$evidence"
evidence=$(cd "$evidence" && pwd)
work=
bundle=$(/usr/libexec/PlistBuddy -c 'Print:CFBundleIdentifier' "$product/Info.plist")
diagnose() {
  result=$?
  if [[ "$result" != 0 ]]; then
    xcrun simctl spawn "$device" log show --last 3m --style compact --predicate \
      'process == "Gemies" OR process == "ReportCrash" OR (process == "SpringBoard" AND eventMessage CONTAINS[c] "ai.gemies.app")' \
      >"$evidence/system.log" 2>&1 || true
    # CrashReporter may publish its incident asynchronously after the launch service reports exit.
    for candidate in "$HOME/Library/Logs/DiagnosticReports" "$HOME/Library/Developer/CoreSimulator/Devices/$device/data/Library/Logs/CrashReporter"; do
      if [[ -d "$candidate" ]]; then
        find "$candidate" -type f \( -name 'Gemies*.ips' -o -name 'Gemies*.crash' \) -mmin -10 -exec cp {} "$evidence/" \; || true
      fi
    done
    tail -40 "$evidence/stderr.log" 2>/dev/null || true
    rg --max-count 8 --max-columns 650 -i 'fatal|abort|uncaught|library not loaded|javascript exception' "$evidence/system.log" || true
  fi
  if [[ -n "$work" ]]; then rm -rf "$work"; fi
  return "$result"
}
trap diagnose EXIT
xcrun simctl install "$device" "$product"
launch=$(xcrun simctl launch --stdout="$evidence/stdout.log" --stderr="$evidence/stderr.log" "$device" "$bundle" -AppleLanguages '(en)' -AppleLocale en_US)
pid=${launch##*: }
for observation in 1 2 3 4 5; do
  sleep 2
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "::error::$bundle (PID $pid) exited during startup"
    exit 1
  fi
done
xcrun simctl io "$device" screenshot "$evidence/iphone.png"
# The native process can survive a JS render failure. Inspect the original
# Release bundle's visible welcome action on this fresh, signed-out simulator.
work=$(mktemp -d "${TMPDIR:-/tmp}/gemies-home.XXXXXXXX")
cp -R "$project/App" "$project/UITests" "$project/project.yml" "$work/"
cd "$work"
xcodegen generate --quiet
if ! xcodebuild test -quiet -scheme StartupProbe -project StartupProbe.xcodeproj \
    -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
    -resultBundlePath "$evidence/Startup.xcresult"; then
  if [[ -d "$evidence/Startup.xcresult" ]]; then
    xcrun xcresulttool get test-results tests --path "$evidence/Startup.xcresult" --compact
  fi
  exit 1
fi
