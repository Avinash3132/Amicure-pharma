#!/usr/bin/env bash
#
# Brand & secret guard (V1-000 / DECISIONS D8, D10; ASVS 10.2.1).
#
# The check itself lives in `check-brand.mjs` so it runs on any platform (no bash/grep needed).
# This POSIX entry point is kept because DECISIONS D8/D10 and the Phase 1 validation record
# reference `scripts/check-brand.sh`.

set -eu
exec node "$(dirname "$0")/check-brand.mjs" "$@"
