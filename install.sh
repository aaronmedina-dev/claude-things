#!/usr/bin/env bash
# claude-things installer: installs Claude Code mods from this repository.
#
#   ./install.sh                          install every mod (plugin method)
#   ./install.sh clawd-wave idea-jar      install only the mods named
#   ./install.sh --method dirs            copy mods into ~/.claude/mods and list them in settings.json
#   ./install.sh --uninstall idea-jar     remove mods installed by the same method
#   ./install.sh --list                   list the mods
#   ./install.sh --dry-run ...            print what would happen, change nothing
#
# Or without cloning:
#   curl -fsSL https://raw.githubusercontent.com/aaronmedina-dev/claude-things/main/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/aaronmedina-dev/claude-things/main/install.sh | bash -s -- clawd-wave
#
# Methods
#   plugin (default)  Runs `claude plugin install <mod> --marketplace <source>` for each mod. Claude Code
#                     keeps its own copy, and `claude plugin update` brings in new versions.
#   dirs              Copies each mod to <config dir>/mods/<mod> and adds it to CLAUDE_CODE_PLUGIN_DIRS in
#                     <config dir>/settings.json. The mod runs straight from that folder, so you can edit it.
#
# The config dir is $CLAUDE_CONFIG_DIR when set, otherwise ~/.claude.

set -eu

REPO_SLUG="aaronmedina-dev/claude-things"
REPO_URL="https://github.com/${REPO_SLUG}.git"
MARKETPLACE="claude-things"
# Install order is load order: system-monitor goes before clawd-wave so its panel sits beside Clawd.
ALL_MODS="session-monitor history assumption-review commit-guard idea-jar approval-stats system-monitor clawd-wave runbook-progress rizz-progress junior-mode"

METHOD="plugin"
ACTION="install"
DRY_RUN=0
WITH_SKILL=1
SOURCE=""
SELECTED=""
CONFIG_DIR="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
TMP_CLONE=""

say() { printf '%s\n' "$*"; }
fail() { printf 'install.sh: %s\n' "$*" >&2; exit 1; }
run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '  would run:'; printf ' %s' "$@"; printf '\n'
  else
    "$@"
  fi
}
cleanup() { if [ -n "$TMP_CLONE" ]; then rm -rf "$TMP_CLONE"; fi; }
trap cleanup EXIT

usage() {
  sed -n '2,21p' "$0" 2>/dev/null | sed 's/^# \{0,1\}//' || true
  say ""
  say "Options: --method plugin|dirs, --source <owner/repo|git url|folder>, --uninstall, --list,"
  say "         --no-skill (skip the runbook skill that runbook-progress pairs with), --dry-run, --help"
}

is_mod() {
  for known in $ALL_MODS; do
    if [ "$known" = "$1" ]; then return 0; fi
  done
  return 1
}

while [ $# -gt 0 ]; do
  case "$1" in
    --method) [ $# -ge 2 ] || fail "--method needs a value: plugin or dirs"; METHOD="$2"; shift 2 ;;
    --method=*) METHOD="${1#--method=}"; shift ;;
    --source) [ $# -ge 2 ] || fail "--source needs a value"; SOURCE="$2"; shift 2 ;;
    --source=*) SOURCE="${1#--source=}"; shift ;;
    --uninstall) ACTION="uninstall"; shift ;;
    --list) ACTION="list"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-skill) WITH_SKILL=0; shift ;;
    -h|--help) usage; exit 0 ;;
    -*) fail "unknown option: $1 (try --help)" ;;
    *) is_mod "$1" || fail "unknown mod: $1 (try --list)"; SELECTED="$SELECTED $1"; shift ;;
  esac
done

case "$METHOD" in plugin|dirs) ;; *) fail "--method must be plugin or dirs, not: $METHOD" ;; esac

if [ "$ACTION" = "list" ]; then
  for mod in $ALL_MODS; do say "$mod"; done
  exit 0
fi

if [ -z "$SELECTED" ]; then
  if [ "$ACTION" = "uninstall" ]; then
    fail "name the mods to uninstall, for example: ./install.sh --uninstall idea-jar"
  fi
  SELECTED="$ALL_MODS"
fi

# Put the chosen mods in load order, whatever order they were named in.
ORDERED=""
for mod in $ALL_MODS; do
  for chosen in $SELECTED; do
    if [ "$chosen" = "$mod" ]; then ORDERED="$ORDERED $mod"; break; fi
  done
done
SELECTED="$ORDERED"

# The folder this script sits in, when it was run from a clone (empty when piped from curl).
script_dir() {
  case "${BASH_SOURCE[0]:-}" in
    ""|bash|-bash|/dev/*|/proc/*) return 0 ;;
  esac
  dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd) || return 0
  if [ -f "$dir/.claude-plugin/marketplace.json" ] && [ -d "$dir/mods" ]; then printf '%s' "$dir"; fi
}

# A local copy of the repository: the clone the script was run from, or a temporary shallow clone.
LOCAL_REPO=""
local_repo() {
  if [ -n "$LOCAL_REPO" ]; then return 0; fi
  LOCAL_REPO=$(script_dir)
  if [ -n "$LOCAL_REPO" ]; then return 0; fi
  if [ -n "$SOURCE" ] && [ -d "$SOURCE/mods" ]; then LOCAL_REPO=$(cd "$SOURCE" && pwd); return 0; fi
  command -v git >/dev/null 2>&1 || fail "git is needed to download the mods; install git or clone the repository first"
  TMP_CLONE=$(mktemp -d)
  say "Downloading ${REPO_SLUG}..."
  git clone --quiet --depth 1 "$REPO_URL" "$TMP_CLONE" || fail "could not clone $REPO_URL"
  LOCAL_REPO="$TMP_CLONE"
}

# Rewrites CLAUDE_CODE_PLUGIN_DIRS in settings.json. $1 is add or remove, the rest are mod names.
# Keeps a dated backup beside the file and leaves the file alone when it is not valid JSON.
edit_plugin_dirs() {
  mode="$1"; shift
  settings="$CONFIG_DIR/settings.json"
  if command -v python3 >/dev/null 2>&1; then
    python3 - "$settings" "$mode" "$DRY_RUN" "$@" <<'PY'
import json, os, shutil, sys, time

path, mode, dry_run, mods = sys.argv[1], sys.argv[2], sys.argv[3] == "1", sys.argv[4:]
config_dir = os.path.dirname(path)
home = os.path.expanduser("~")

def entry(mod):
    full = os.path.join(config_dir, "mods", mod)
    return "~" + full[len(home):] if full.startswith(home + os.sep) else full

settings = {}
if os.path.exists(path):
    try:
        with open(path) as handle:
            settings = json.load(handle)
    except ValueError as error:
        sys.exit(f"install.sh: {path} is not valid JSON ({error}); nothing was changed")
    if not isinstance(settings, dict):
        sys.exit(f"install.sh: {path} does not hold a JSON object; nothing was changed")

env = settings.get("env")
if not isinstance(env, dict):
    env = {}
current = [part for part in str(env.get("CLAUDE_CODE_PLUGIN_DIRS", "")).split(os.pathsep) if part]
wanted = [entry(mod) for mod in mods]
same = lambda a, b: os.path.expanduser(a).rstrip("/") == os.path.expanduser(b).rstrip("/")

if mode == "add":
    updated = current + [w for w in wanted if not any(same(w, c) for c in current)]
else:
    updated = [c for c in current if not any(same(w, c) for w in wanted)]

if updated == current:
    print("  settings.json already matches; not changed")
    sys.exit(0)
if dry_run:
    print(f"  would set CLAUDE_CODE_PLUGIN_DIRS in {path} to:")
    for part in updated:
        print(f"    {part}")
    sys.exit(0)

if updated:
    env["CLAUDE_CODE_PLUGIN_DIRS"] = os.pathsep.join(updated)
else:
    env.pop("CLAUDE_CODE_PLUGIN_DIRS", None)
if env:
    settings["env"] = env
else:
    settings.pop("env", None)

os.makedirs(config_dir, exist_ok=True)
if os.path.exists(path):
    backup = f"{path}.bak-{time.strftime('%Y%m%d-%H%M%S')}"
    shutil.copy2(path, backup)
    print(f"  backup: {backup}")
temporary = path + ".tmp"
with open(temporary, "w") as handle:
    json.dump(settings, handle, indent=2)
    handle.write("\n")
os.replace(temporary, path)
print(f"  updated CLAUDE_CODE_PLUGIN_DIRS in {path}")
PY
  else
    say "  python3 was not found, so settings.json was not changed."
    say "  Edit $settings by hand: in \"env\", set CLAUDE_CODE_PLUGIN_DIRS to the mod folders,"
    say "  separated by ':', for example: ~/.claude/mods/clawd-wave:~/.claude/mods/idea-jar"
    return 1
  fi
}

# Stops before anything is copied when settings.json could not be rewritten afterwards.
check_settings() {
  settings="$CONFIG_DIR/settings.json"
  [ -f "$settings" ] || return 0
  command -v python3 >/dev/null 2>&1 || return 0
  python3 -c 'import json, sys; json.load(open(sys.argv[1]))' "$settings" 2>/dev/null \
    || fail "$settings is not valid JSON; fix it first. Nothing was changed."
}

copy_mod() {
  src="$LOCAL_REPO/mods/$1"; dest="$CONFIG_DIR/mods/$1"
  [ -d "$src" ] || fail "mod folder not found: $src"
  if [ "$DRY_RUN" -eq 1 ]; then say "  would copy $src to $dest"; return 0; fi
  mkdir -p "$dest"
  if command -v rsync >/dev/null 2>&1; then
    rsync -a --delete --exclude '.claude-plugin/types' --exclude '.DS_Store' "$src/" "$dest/"
  else
    rm -rf "$dest"; mkdir -p "$dest"
    cp -R "$src/." "$dest/"
    rm -rf "$dest/.claude-plugin/types"
  fi
  say "  copied $1 to $dest"
}

install_runbook_skill() {
  dest="$CONFIG_DIR/skills/runbook"
  if [ -e "$dest" ]; then
    say "  runbook skill already at $dest; left as it is"
    return 0
  fi
  local_repo
  if [ "$DRY_RUN" -eq 1 ]; then say "  would copy the runbook skill to $dest"; return 0; fi
  mkdir -p "$CONFIG_DIR/skills"
  cp -R "$LOCAL_REPO/skills/runbook" "$dest"
  say "  copied the runbook skill to $dest (runbook-progress follows the runbooks /runbook works through)"
}

wants() {
  for mod in $SELECTED; do
    if [ "$mod" = "$1" ]; then return 0; fi
  done
  return 1
}

say "claude-things: $ACTION ($METHOD method) into $CONFIG_DIR"
[ "$DRY_RUN" -eq 1 ] && say "Dry run: nothing will be changed."

if [ "$METHOD" = "plugin" ]; then
  command -v claude >/dev/null 2>&1 || fail "the claude command was not found; install Claude Code first, or use --method dirs"
  if [ -z "$SOURCE" ]; then
    SOURCE=$(script_dir)
    [ -n "$SOURCE" ] || SOURCE="$REPO_SLUG"
  fi
  failed=""
  for mod in $SELECTED; do
    if [ "$ACTION" = "install" ]; then
      say "Installing $mod from $SOURCE"
      run claude plugin install "$mod" --marketplace "$SOURCE" || failed="$failed $mod"
    else
      say "Uninstalling $mod"
      run claude plugin uninstall "$mod@$MARKETPLACE" || failed="$failed $mod"
    fi
  done
  [ -z "$failed" ] || fail "these mods did not $ACTION:$failed"
else
  if [ "$ACTION" = "install" ]; then
    check_settings
    local_repo
    for mod in $SELECTED; do copy_mod "$mod"; done
    # shellcheck disable=SC2086
    edit_plugin_dirs add $SELECTED
  else
    # shellcheck disable=SC2086
    edit_plugin_dirs remove $SELECTED
    for mod in $SELECTED; do
      dest="$CONFIG_DIR/mods/$mod"
      if [ -d "$dest" ]; then run rm -rf "$dest"; say "  removed $dest"; fi
    done
  fi
fi

if [ "$ACTION" = "install" ] && [ "$WITH_SKILL" -eq 1 ] && wants runbook-progress; then
  install_runbook_skill
fi

say ""
if [ "$ACTION" = "install" ]; then
  say "Done. Start a new Claude Code session to load the mods."
  say "Panes dock beside the chat in the fullscreen layout: set CLAUDE_CODE_NO_FLICKER=1 in the env block of settings.json if they do not."
  say "Settings for each mod are in /config, in rows named <mod>.<setting>."
else
  say "Done. Start a new Claude Code session. Data the mods saved under $CONFIG_DIR was kept."
fi
