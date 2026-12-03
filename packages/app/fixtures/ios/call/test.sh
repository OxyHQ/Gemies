#!/usr/bin/env bash
set -euo pipefail
fixture=$(cd "$(dirname "$0")" && pwd)
module=$(cd "$fixture/../../../modules/gemies-bloom-ios" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/gemies-call.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
node "$module/generate.mjs"
cp -R "$fixture/App" "$fixture/UITests" "$fixture/project.yml" "$work/"
ln -s "$module/build/$(cat "$module/build/artifact")" "$work/Generated"
cd "$work"
xcodegen generate --quiet
device=${1:-$(xcrun simctl list devices available -j | python3 -c '
import json, sys
for runtime, devices in reversed(list(json.load(sys.stdin)["devices"].items())):
    if ".iOS-" in runtime:
        for device in devices:
            if device["name"].startswith("iPhone"):
                print(device["udid"])
                sys.exit(0)
sys.exit("No available iPhone simulator")')}
xcrun simctl boot "$device" || xcrun simctl bootstatus "$device" -b
xcrun simctl bootstatus "$device" -b
result="${RUNNER_TEMP:-$work}/GemiesCall.xcresult"
if ! xcodebuild test -quiet -scheme CallCheck -project CallCheck.xcodeproj \
  -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO -resultBundlePath "$result"; then
  if [[ -d "$result" ]]; then xcrun xcresulttool get test-results tests --path "$result" --compact; fi
  exit 1
fi
