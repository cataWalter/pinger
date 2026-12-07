#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/../.." && pwd)"
BIN_DIR="$REPO_ROOT/bin"
BIN_PATH="$BIN_DIR/pinger-dev"
PID_FILE="$BIN_DIR/pinger-dev.pid"
POLL_INTERVAL="${POLL_INTERVAL:-1}"
PLATFORM="$(uname -s)"

BUILD_TAGS="sqlite_fts5,goolm"
if [[ "$PLATFORM" == "Darwin" ]]; then
  BUILD_TAGS="sqlite_fts5,goolm,private_mac_apis"
  export GOTOOLCHAIN="${GOTOOLCHAIN:-go1.26.11}"
  export MACOSX_DEPLOYMENT_TARGET="${MACOSX_DEPLOYMENT_TARGET:-13.0}"
  export CGO_CFLAGS="${CGO_CFLAGS:--mmacosx-version-min=13.0}"
  export CGO_LDFLAGS="${CGO_LDFLAGS:--mmacosx-version-min=13.0 -Wl,-no_warn_duplicate_libraries}"
fi

ONCE=0
GO_ONLY=0
APP_ARGS=()

usage() {
  cat <<'EOF'
Usage: scripts/dev/hot-reload.sh [options] [-- app-args...]

Compiles Pinger directly with `go build` into bin/pinger-dev (without packaging
or installing the app), stops any previously running instance, launches it, and
recompiles + restarts automatically whenever source files change.

Options:
  --once       Build once, kill any running instance, and launch without watching
  --go-only    Skip frontend rebuilds (reuses existing frontend/dist)
  -h, --help   Show this help message

Environment:
  POLL_INTERVAL  Watch poll interval in seconds (default: 1)
  BUILD_TAGS     Override Go build tags (default: sqlite_fts5,goolm[,private_mac_apis])
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --once)
      ONCE=1
      shift
      ;;
    --go-only)
      GO_ONLY=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      APP_ARGS+=("$@")
      break
      ;;
    *)
      APP_ARGS+=("$1")
      shift
      ;;
  esac
done

ensure_node_in_path() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    return 0
  fi
  for candidate in /opt/homebrew/opt/node/bin /opt/homebrew/bin /usr/local/bin; do
    if [[ -x "$candidate/node" && -x "$candidate/npm" ]]; then
      export PATH="$candidate:$PATH"
      return 0
    fi
  done
  if command -v brew >/dev/null 2>&1; then
    local node_prefix
    node_prefix="$(brew --prefix node 2>/dev/null || true)"
    if [[ -n "$node_prefix" && -x "$node_prefix/bin/node" ]]; then
      export PATH="$node_prefix/bin:$PATH"
      return 0
    fi
  fi
  printf '[hot-reload] Node.js/npm not found. Install Node.js or pass --go-only when frontend/dist already exists.\n' >&2
  return 1
}

stat_files() {
  if [[ "$PLATFORM" == "Darwin" ]]; then
    tr '\n' '\0' | xargs -0 stat -f '%m %N' 2>/dev/null || true
  else
    tr '\n' '\0' | xargs -0 stat -c '%Y %n' 2>/dev/null || true
  fi
}

hash_stdin() {
  if command -v shasum >/dev/null 2>&1; then
    shasum | awk '{print $1}'
  elif command -v sha1sum >/dev/null 2>&1; then
    sha1sum | awk '{print $1}'
  else
    cksum | awk '{print $1}'
  fi
}

fingerprint_go() {
  (
    cd "$REPO_ROOT"
    find . \
      \( -path './.git' -o -path './bin' -o -path './frontend' -o -path './dist' -o -path './build' -o -path './scripts' -o -path './tools' \) -prune \
      -o -type f \( -name '*.go' -o -name 'go.mod' -o -name 'go.sum' \) ! -name '*_test.go' -print
  ) | LC_ALL=C sort | (cd "$REPO_ROOT" && stat_files) | hash_stdin
}

fingerprint_frontend() {
  (
    cd "$REPO_ROOT"
    find frontend/src frontend/index.html frontend/package.json frontend/vite.config.ts \
      -type f ! -name '*.test.*' ! -name '*.bench.*' 2>/dev/null || true
  ) | LC_ALL=C sort | (cd "$REPO_ROOT" && stat_files) | hash_stdin
}

APP_PID=""

stop_pid() {
  local pid="$1"
  [[ -n "$pid" && "$pid" =~ ^[0-9]+$ ]] || return 0
  [[ "$pid" -eq "$$" ]] && return 0
  if ! kill -0 "$pid" 2>/dev/null; then
    return 0
  fi
  printf '[hot-reload] Stopping old Pinger (PID %s)...\n' "$pid"
  kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 50); do
    if ! kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
    sleep 0.1
  done
  printf '[hot-reload] Force killing unresponsive Pinger (PID %s)...\n' "$pid"
  kill -KILL "$pid" 2>/dev/null || true
  for _ in $(seq 1 10); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
}

stop_old_instances() {
  if [[ -n "$APP_PID" ]]; then
    stop_pid "$APP_PID"
    wait "$APP_PID" 2>/dev/null || true
    APP_PID=""
  fi
  if [[ -f "$PID_FILE" ]]; then
    local saved_pid
    saved_pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    stop_pid "$saved_pid"
    rm -f "$PID_FILE"
  fi
  if command -v pgrep >/dev/null 2>&1; then
    local pid
    for pid in $(pgrep -f "$BIN_DIR/pinger" 2>/dev/null || true); do
      stop_pid "$pid"
    done
  fi
}

cleanup() {
  trap - EXIT INT TERM
  stop_old_instances
  rm -f "$BIN_PATH.next" "$PID_FILE"
}

build_frontend() {
  ensure_node_in_path
  printf '[hot-reload] Building frontend...\n'
  npm --prefix "$REPO_ROOT/frontend" run build:dev
}

build_go() {
  mkdir -p "$BIN_DIR"
  printf '[hot-reload] Compiling Go binary (%s)...\n' "$BUILD_TAGS"
  (
    cd "$REPO_ROOT"
    go build -tags "$BUILD_TAGS" -o "$BIN_PATH.next" .
  )
}

launch_app() {
  stop_old_instances
  mv -f "$BIN_PATH.next" "$BIN_PATH"
  printf '[hot-reload] Launching %s\n' "$BIN_PATH"
  if [[ "$ONCE" -eq 1 ]]; then
    trap - EXIT INT TERM
    exec "$BIN_PATH" ${APP_ARGS[@]+"${APP_ARGS[@]}"}
  fi
  "$BIN_PATH" ${APP_ARGS[@]+"${APP_ARGS[@]}"} &
  APP_PID="$!"
  printf '%s\n' "$APP_PID" > "$PID_FILE"
}

cd "$REPO_ROOT"
trap cleanup EXIT INT TERM

if [[ ! -d "$REPO_ROOT/frontend/dist" ]] || [[ -z "$(ls -A "$REPO_ROOT/frontend/dist" 2>/dev/null || true)" ]]; then
  build_frontend
elif [[ "$GO_ONLY" -eq 0 ]]; then
  build_frontend
fi

if ! build_go; then
  printf '[hot-reload] Initial Go build failed.\n' >&2
  exit 1
fi

launch_app

LAST_GO_HASH="$(fingerprint_go)"
LAST_FE_HASH="$(fingerprint_frontend)"
printf '[hot-reload] Watching for changes (Ctrl+C to stop)...\n'

while true; do
  sleep "$POLL_INTERVAL"

  NEW_GO_HASH="$(fingerprint_go)"
  NEW_FE_HASH="$LAST_FE_HASH"
  if [[ "$GO_ONLY" -eq 0 ]]; then
    NEW_FE_HASH="$(fingerprint_frontend)"
  fi

  if [[ "$NEW_FE_HASH" != "$LAST_FE_HASH" ]]; then
    LAST_FE_HASH="$NEW_FE_HASH"
    LAST_GO_HASH="$NEW_GO_HASH"
    printf '[hot-reload] Frontend change detected.\n'
    if build_frontend && build_go; then
      launch_app
    else
      printf '[hot-reload] Build failed; keeping previous instance running and continuing to watch.\n' >&2
      rm -f "$BIN_PATH.next"
    fi
  elif [[ "$NEW_GO_HASH" != "$LAST_GO_HASH" ]]; then
    LAST_GO_HASH="$NEW_GO_HASH"
    printf '[hot-reload] Go change detected.\n'
    if build_go; then
      launch_app
    else
      printf '[hot-reload] Go build failed; keeping previous instance running and continuing to watch.\n' >&2
      rm -f "$BIN_PATH.next"
    fi
  fi
done
