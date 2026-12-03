#!/usr/bin/env bash
set -euo pipefail
device=$1
evidence=$2
mkdir -p "$evidence"
reader="$evidence/read-link-geometry"
xcrun swiftc -swift-version 5 -O "$(dirname "$0")/read-geometry.swift" -o "$reader"
recorder=
stop() {
  if [[ -n "$recorder" ]]; then
    kill -INT "$recorder" 2>/dev/null || true
    wait "$recorder" || true
    recorder=
  fi
}
trap stop EXIT
check() {
  local renderer=$1 layout=$2 cover=$3 narrow=$4 mode=$5
  local video="$evidence/$renderer-$layout-$cover-$narrow-$mode.mov"
  xcrun simctl terminate "$device" ai.gemies.app 2>/dev/null || true
  xcrun simctl launch "$device" ai.gemies.app >/dev/null
  xcrun simctl io "$device" recordVideo --codec=h264 "$video" > "$video.log" 2>&1 &
  recorder=$!
  sleep 2
  xcrun simctl openurl "$device" "gemies://__fixtures/link?renderer=$renderer&layout=$layout&cover=$cover&narrow=$narrow&frames=$mode"
  sleep 10
  stop
  if [[ "$mode" == calibration ]]; then "$reader" "$video" --calibration; else "$reader" "$video"; fi
}
check fabric inline none 0 calibration
for renderer in fabric swift; do
  check "$renderer" large image 0 measure
  check "$renderer" inline image 1 measure
  check "$renderer" large none 1 measure
done
