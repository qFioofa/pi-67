#!/usr/bin/env bash
set -euo pipefail

# Typecheck the Pi extensions against the real @earendil-works/pi-* types.
#
# The extensions are loaded by Pi at runtime, which erases types without
# checking them; a typo in a render path or a renamed helper only shows up as a
# crash in the TUI. This script links the packages Pi itself ships (so the
# types match the running version exactly) and runs `tsc --noEmit`.
#
#   scripts/typecheck.sh              # typecheck everything in tsconfig.json
#   scripts/typecheck.sh --watch      # extra arguments go to tsc
#
# Needs `tsc` from TypeScript 5.4+ (module: preserve). Without it on PATH the
# script falls back to a Nix store copy or `nix build nixpkgs#typescript`.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"

PI_BIN="${PI_BIN:-$(command -v pi || true)}"
if [[ -z "$PI_BIN" ]]; then
  echo "error: pi not found in PATH (set PI_BIN=/path/to/pi)" >&2
  exit 1
fi

# /nix/store/<hash>-pi-x.y.z/bin/pi -> /nix/store/<hash>-pi-x.y.z/lib/pi/node_modules
PI_STORE="$(dirname -- "$(dirname -- "$(readlink -f -- "$PI_BIN")")")"
PI_MODULES="$PI_STORE/lib/pi/node_modules"
if [[ ! -d "$PI_MODULES/@earendil-works" ]]; then
  echo "error: cannot find @earendil-works packages under $PI_MODULES" >&2
  exit 1
fi

# Symlink only what the extensions import; the rest stays out of the way.
link() {
  local rel="$1"
  [[ -e "$PI_MODULES/$rel" ]] || { echo "warn: missing $rel in $PI_MODULES" >&2; return 0; }
  mkdir -p -- "$ROOT/node_modules/$(dirname -- "$rel")"
  ln -sfn -- "$PI_MODULES/$rel" "$ROOT/node_modules/$rel"
}

link typebox
link @types/node
link @earendil-works/pi-tui
link @earendil-works/pi-coding-agent

find_tsc() {
  if command -v tsc >/dev/null 2>&1; then
    command -v tsc
    return
  fi
  local cached
  cached="$(ls -1d /nix/store/*-typescript-5*/bin/tsc 2>/dev/null | sort -V | tail -1 || true)"
  if [[ -n "$cached" ]]; then
    printf '%s\n' "$cached"
    return
  fi
  if command -v nix >/dev/null 2>&1; then
    local store
    store="$(nix build --no-link --print-out-paths nixpkgs#typescript 2>/dev/null | tail -1 || true)"
    if [[ -n "$store" && -x "$store/bin/tsc" ]]; then
      printf '%s\n' "$store/bin/tsc"
      return
    fi
  fi
  return 1
}

TSC="$(find_tsc)" || {
  echo "error: tsc not found (install TypeScript 5.4+ or run via nix)" >&2
  exit 1
}

echo "tsc: $TSC"
echo "types: $PI_MODULES"
exec "$TSC" -p "$ROOT/tsconfig.json" --pretty false "$@"
