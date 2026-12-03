#!/usr/bin/env bash
set -euo pipefail
fixture=$(cd "$(dirname "$0")" && pwd)
exec "$fixture/../test-installed.sh" "$1" "$2" "$fixture" ShelfProbe metrics
