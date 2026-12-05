#!/usr/bin/env bash
# Fails when an APK holds fixture data: the screenshot build's marker ("FIXTURE") is in its dex.
# A release (and any artifact that is not Gemies-fixtures.apk) must never carry it.
# Not covered, on purpose: WelcomeSuggestions, the mock cards of Alia's welcome (the React Native app's own sample feed, real
# strings and no marker), which the app ships until the backend exposes the feed (docs/native-migration.md).
set -uo pipefail
apk="${1:?usage: check-fixtures-absent.sh <apk>}"
[ -f "$apk" ] || { echo "check-fixtures-absent: $apk is not a file" >&2; exit 2; }
for dex in $(unzip -Z1 "$apk" | grep -E '^classes[0-9]*\.dex$'); do
  hits="$(unzip -p "$apk" "$dex" | LC_ALL=C grep -a -c 'FIXTURE' || true)"
  if [ "${hits:-0}" -gt 0 ]; then
    echo "check-fixtures-absent: $apk carries fixture data ($dex)" >&2
    exit 1
  fi
done
echo "check-fixtures-absent: $apk has no fixture data"
