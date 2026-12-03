#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DSH_HOME="$ROOT/.dsh"

exec "$ROOT/node_modules/.bin/dsh" "$@"
