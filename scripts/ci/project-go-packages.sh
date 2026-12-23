#!/usr/bin/env sh
set -eu

if [ "$#" -eq 0 ]; then
  printf '%s\n' \
    . \
    ./datadir/... \
    ./desktop/... \
    ./logging/... \
    ./matrix/... \
    ./migration/... \
    ./notifications/... \
    ./preferences/... \
    ./scripts/dev/... \
    ./scripts/windows/... \
    ./sqliteutil/...
  exit 0
fi

exec "$@" \
  . \
  ./datadir/... \
  ./desktop/... \
  ./logging/... \
  ./matrix/... \
  ./migration/... \
  ./notifications/... \
  ./preferences/... \
  ./scripts/dev/... \
  ./scripts/windows/... \
  ./sqliteutil/...
