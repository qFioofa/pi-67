#!/usr/bin/env bash
set -euo pipefail

# Deploy the pi-67 config into an agent directory.
#
# By default the target is ~/.pi/agent and files are symlinked from this
# repository (mirroring nix/hm-module.nix). Runtime state (sessions, auth,
# logs, installed packages) is never touched.
#
# For a safe test without touching the real ~/.pi/agent use `--test`: it copies
# the config into /tmp/pi-67/agent (or the given directory) and prints the
# `pi --agent-dir …` command that runs Pi against just this config.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd -- "$SCRIPT_DIR/.." && pwd)"
SRC="$REPO_ROOT/src/agent"

TARGET="${PI_CODING_AGENT_DIR:-${PI_AGENT_DIR:-$HOME/.pi/agent}}"
MODE="link"
DRY_RUN=false
FORCE=false
TEST=false
TEST_DIR="/tmp/pi-67/agent"

ITEMS=(
  AGENTS.md
  settings.json
  themes
  extensions/pi-67
)

usage() {
  cat <<'EOF'
Деплой чистого pi-67 конфига.

Использование:
  scripts/deploy.sh [опции]

Опции:
  -t, --target DIR   целевая директория (по умолчанию $PI_CODING_AGENT_DIR,
                     $PI_AGENT_DIR или ~/.pi/agent)
      --agent-dir DIR  алиас для --target
      --test [DIR]   тестовый прогон: копирует конфиг в DIR (по умолчанию
                     /tmp/pi-67/agent), реальный ~/.pi/agent не трогается
  -l, --link         символические ссылки (по умолчанию)
  -c, --copy         копировать файлы вместо ссылок
  -n, --dry-run      показать действия, ничего не менять
  -f, --force        заменить ссылки, которыми управляет Home Manager
  -h, --help         показать это сообщение

Примеры:
  scripts/deploy.sh --test
  scripts/deploy.sh --test /tmp/try-67
  scripts/deploy.sh --target /tmp/pi-agent --dry-run
  scripts/deploy.sh --copy --target ~/.pi/agent
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    -t|--target|--agent-dir)
      [[ $# -ge 2 ]] || { echo "error: $1 requires a directory" >&2; exit 1; }
      TARGET="$2"
      shift 2
      ;;
    --test)
      TEST=true
      MODE="copy"
      if [[ $# -ge 2 && "$2" != -* ]]; then
        TEST_DIR="$2"
        shift 2
      else
        shift
      fi
      ;;
    -l|--link) MODE="link"; shift ;;
    -c|--copy) MODE="copy"; shift ;;
    -n|--dry-run) DRY_RUN=true; shift ;;
    -f|--force) FORCE=true; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "error: unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
done

if [[ "$TEST" == true ]]; then
  TARGET="$TEST_DIR"
fi

TARGET="${TARGET/#\~/$HOME}"
TARGET="$(realpath -m -- "$TARGET")"
SRC="$(realpath -m -- "$SRC")"

if [[ ! -d "$SRC" ]]; then
  echo "error: source directory not found: $SRC" >&2
  exit 1
fi

if [[ "$TARGET" == "$SRC" || "$TARGET" == "$SRC/"* ]]; then
  echo "error: target must not be inside the source: $TARGET" >&2
  exit 1
fi

BACKUP_ROOT="$TARGET/.deploy-backup/$(date +%Y%m%d-%H%M%S)-$$"
installed=0
skipped=0
backups=0

say() {
  printf '%s\n' "$*"
}

is_hm_managed() {
  local path="$1"
  [[ -L "$path" ]] || return 1
  local resolved
  resolved="$(readlink -f -- "$path" 2>/dev/null || true)"
  [[ "$resolved" == /nix/store/* ]]
}

backup_item() {
  local dest="$1"
  local rel="${2:-${dest#"$TARGET"/}}"
  local backup="$BACKUP_ROOT/$rel"
  say "  backup: $dest"
  if [[ "$DRY_RUN" != true ]]; then
    mkdir -p -- "$(dirname -- "$backup")"
    mv -- "$dest" "$backup"
  fi
  backups=$((backups + 1))
}

same_link() {
  local dest="$1"
  local src="$2"
  [[ -L "$dest" ]] || return 1
  local dest_resolved src_resolved
  dest_resolved="$(readlink -f -- "$dest" 2>/dev/null || true)"
  src_resolved="$(readlink -f -- "$src" 2>/dev/null || true)"
  [[ -n "$dest_resolved" && "$dest_resolved" == "$src_resolved" ]]
}

install_item() {
  local rel="$1"
  local src="$SRC/$rel"
  local dest="$TARGET/$rel"

  if [[ ! -e "$src" ]]; then
    say "skip (missing source): $rel"
    skipped=$((skipped + 1))
    return
  fi

  if [[ "$MODE" == "link" ]] && [[ -L "$dest" ]] && same_link "$dest" "$src"; then
    say "ok (already linked): $rel"
    skipped=$((skipped + 1))
    return
  fi

  if is_hm_managed "$dest" && [[ "$FORCE" != true ]]; then
    say "warn: Home Manager manages $rel; skip (use --force to replace)"
    skipped=$((skipped + 1))
    return
  fi

  if [[ -e "$dest" || -L "$dest" ]]; then
    backup_item "$dest"
  fi

  if [[ "$DRY_RUN" == true ]]; then
    if [[ "$MODE" == "copy" ]]; then
      say "  would copy: $src -> $dest"
    else
      say "  would link: $dest -> $src"
    fi
  else
    mkdir -p -- "$(dirname -- "$dest")"
    if [[ "$MODE" == "copy" ]]; then
      rm -rf -- "$dest"
      cp -a -- "$src" "$dest"
    else
      ln -s -- "$src" "$dest"
    fi
  fi
  installed=$((installed + 1))
}

say "pi-67 config deploy"
say "  source: $SRC"
say "  target: $TARGET"
say "  mode:   $MODE"
if [[ "$TEST" == true ]]; then
  say "  test:   yes (real ~/.pi/agent is not touched)"
fi
if [[ "$DRY_RUN" == true ]]; then
  say "  dry-run: no changes"
fi
say ""

for rel in "${ITEMS[@]}"; do
  install_item "$rel"
done

say ""
say "installed: $installed, skipped: $skipped, backups: $backups"
if [[ "$backups" -gt 0 ]]; then
  if [[ "$DRY_RUN" == true ]]; then
    say "backups would be written to: $BACKUP_ROOT"
  else
    say "backups: $BACKUP_ROOT"
  fi
fi

if [[ "$TEST" == true ]]; then
  say ""
  say "test command (starts Pi against the deployed copy):"
  say "  pi --agent-dir $TARGET"
  say "the panels need fullscreen TUI and at least 100 cols x 26 rows"
  say "checks: node scripts/67-preview.mts && bash scripts/typecheck.sh"
fi

if ! command -v pi >/dev/null 2>&1; then
  say "warn: pi not found in PATH"
fi

say "runtime state (sessions, auth, logs) was not touched"
