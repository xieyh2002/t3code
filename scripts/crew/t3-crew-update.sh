#!/usr/bin/env bash
# Offline/online installer for the fork's Linux tarball builds.
#
#   t3-crew-update.sh install  <archive.tar.gz | version> [--force]
#   t3-crew-update.sh update   [--mock-url <url>]
#   t3-crew-update.sh list
#   t3-crew-update.sh rollback [version]
#   t3-crew-update.sh setup-desktop [--proxy-script <path>]
#
# Layout: <root>/<version>/t3code (or the official 0.1.16 nested
# <root>/0.1.16/opt/T3 Code (Beta)/t3code) with <root>/current pointing at the
# directory that holds t3code.
set -euo pipefail

ROOT="${T3CODE_CREW_ROOT:-$HOME/.local/opt/t3-code}"
ROOT="${ROOT%/}"
REPO="${T3CODE_CREW_REPO:-xieyh2002/t3code}"
case "$(uname -m)" in
  x86_64) ARCH=x64 ;;
  aarch64) ARCH=arm64 ;;
  *) ARCH="$(uname -m)" ;;
esac
ARCH="${T3CODE_CREW_ARCH:-$ARCH}"
RELEASE_BASE="${T3CODE_CREW_RELEASE_BASE:-https://github.com/$REPO/releases}"
APPLICATIONS_DIR="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
DESKTOP_FILE="$APPLICATIONS_DIR/com.t3tools.T3Code.desktop"
PROXY_SCRIPT="${XDG_BIN_HOME:-$HOME/.local/bin}/t3-code-proxy"
MANIFEST_NAME="latest-linux-tarball.json"
LOCK_FILE="$ROOT/.install.lock"
MOCK_URL=""
FORCE="false"
CLEANUP_PATHS=()

log() { printf '%s\n' "$*" >&2; }
die() { log "error: $*"; exit 1; }

cleanup() {
  local path
  for path in "${CLEANUP_PATHS[@]:-}"; do
    [ -z "$path" ] || rm -rf "$path"
  done
}
trap cleanup EXIT

add_cleanup() {
  CLEANUP_PATHS+=("$1")
}

usage() {
  sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'
}

require_tools() {
  local tool
  for tool in curl tar sha256sum realpath flock timeout; do
    command -v "$tool" >/dev/null 2>&1 || die "$tool is required"
  done
}

# ---------------------------------------------------------------- install lock

acquire_lock() {
  mkdir -p "$ROOT"
  exec 9>>"$LOCK_FILE"
  flock -w 120 9 || die "another install is in progress ($LOCK_FILE)"
}

version_number='(0|[1-9][0-9]*)'
version_core="$version_number\.$version_number\.$version_number"
install_pattern="^$version_core(-crew\.$version_number)?$"
installed_pattern="^$version_core(-(crew|swarm)\.$version_number)?$"

validate_version() {
  [[ "$1" =~ $install_pattern ]] || die "invalid version: $1"
}

version_is_newer() {
  local candidate="$1" current="$2"
  [ -n "$current" ] || return 0
  if [[ "$candidate" == *-crew.* && "$current" =~ $installed_pattern &&
        "$current" == "${candidate%-crew.*}"-swarm.* ]]; then
    return 0
  fi
  if command -v node >/dev/null 2>&1; then
    node -e '
      const parse = (value) => {
        const [main, ...pre] = value.trim().replace(/^v/, "").split("-");
        const [major, minor, patch] = main.split(".").map((part) => Number.parseInt(part, 10));
        return { major, minor, patch, pre: pre.join("-").split(".").filter(Boolean) };
      };
      const compare = (left, right) => {
        for (const key of ["major", "minor", "patch"]) {
          if ((left[key] || 0) !== (right[key] || 0)) return (left[key] || 0) > (right[key] || 0) ? 1 : -1;
        }
        if (left.pre.length === 0 && right.pre.length === 0) return 0;
        if (left.pre.length === 0) return 1;
        if (right.pre.length === 0) return -1;
        for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
          const a = left.pre[index];
          const b = right.pre[index];
          if (a === undefined) return -1;
          if (b === undefined) return 1;
          const numeric = /^[0-9]+$/;
          if (numeric.test(a) && numeric.test(b)) {
            if (Number(a) !== Number(b)) return Number(a) > Number(b) ? 1 : -1;
          } else if (numeric.test(a)) {
            return -1;
          } else if (numeric.test(b)) {
            return 1;
          } else if (a !== b) {
            return a > b ? 1 : -1;
          }
        }
        return 0;
      };
      process.exit(compare(parse(process.argv[1]), parse(process.argv[2])) > 0 ? 0 : 1);
    ' "$candidate" "$current"
    return
  fi
  [ "$candidate" != "$current" ] &&
    [ "$(printf '%s\n%s\n' "$candidate" "$current" | sort -V | tail -n 1)" = "$candidate" ]
}

# -------------------------------------------------------------- install layout

# The directory that holds the t3code executable, official nested layout included.
find_app_dir() {
  local base="$1" found
  [ -d "$base" ] || return 1
  found="$(find "$base" -maxdepth 3 -type f -name t3code -perm -u+x 2>/dev/null |
    awk '{ print length($0) "\t" $0 }' | sort -n | head -n 1 | cut -f2-)"
  if [ -z "$found" ]; then
    found="$(find "$base" -maxdepth 3 -type f -name t3code 2>/dev/null |
      awk '{ print length($0) "\t" $0 }' | sort -n | head -n 1 | cut -f2-)"
  fi
  [ -n "$found" ] || return 1
  dirname "$found"
}

# Path relative to the version directory, e.g. "opt/T3 Code (Beta)" or "".
relative_subpath() {
  local base="$1" target="$2" relative
  relative="${target#"$base"/}"
  if [ "$relative" = "$target" ]; then
    printf ''
  else
    printf '%s' "$relative"
  fi
}

target_subpath_for_version() {
  local version="$1" app_dir relative
  app_dir="$(find_app_dir "$ROOT/$version")" || return 1
  relative="$(relative_subpath "$ROOT/$version" "$app_dir")"
  if [ -z "$relative" ]; then
    printf '%s' "$version"
  else
    printf '%s/%s' "$version" "$relative"
  fi
}

current_target() {
  [ -L "$ROOT/current" ] || return 1
  local target
  target="$(readlink "$ROOT/current")"
  case "$target" in
    "$ROOT"/*) target="${target#"$ROOT"/}" ;;
  esac
  printf '%s' "${target%/}"
}

# Only the first segment is the version; an official install continues with opt/...
current_version() {
  local target
  target="$(current_target)" || return 1
  printf '%s' "${target%%/*}"
}

current_executable() {
  local target
  target="$(current_target)" || return 1
  printf '%s/%s/t3code' "$ROOT" "$target"
}

installed_versions() {
  [ -d "$ROOT" ] || return 0
  local version
  while IFS= read -r -d '' version; do
    if [[ "$version" =~ $installed_pattern ]]; then
      printf '%s\n' "$version"
    fi
  done < <(find "$ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%f\0') | sort
}

replace_link() {
  local staged="$ROOT/.current.tmp.$$"
  [[ ! -e "$ROOT/current" || -L "$ROOT/current" ]] || return 1
  ln -s -- "$1" "$staged" || return 1
  add_cleanup "$staged"
  mv -Tf -- "$staged" "$ROOT/current" || return 1
}

switch_current() {
  [ -x "$ROOT/$1/t3code" ] || { log "missing executable: $ROOT/$1/t3code"; return 1; }
  replace_link "$1"
}

# ------------------------------------------------------------- archive safety

assert_safe_archive() {
  local archive="$1" entry
  while IFS= read -r entry; do
    entry="${entry%$'\r'}"
    [ -z "$entry" ] && continue
    case "$entry" in
      /*) die "archive contains an absolute path: $entry" ;;
    esac
    case "/$entry/" in
      *"/../"*) die "archive escapes its root through: $entry" ;;
    esac
  done < <(tar -tzf "$archive")
}

assert_no_escaping_symlinks() {
  local directory="$1" link target resolved root_real
  root_real="$(realpath -m -- "$directory")"
  while IFS= read -r -d '' link; do
    target="$(readlink "$link")" || continue
    case "$target" in
      /*) resolved="$target" ;;
      *) resolved="$(dirname "$link")/$target" ;;
    esac
    resolved="$(realpath -m -- "$resolved")"
    case "$resolved" in
      "$root_real" | "$root_real"/*) ;;
      *) die "archive symlink escapes the install: $link -> $target" ;;
    esac
  done < <(find "$directory" -type l -print0)
}

# ---------------------------------------------------------------- checksums

verify_sha256() {
  local archive="$1" expected="$2" actual
  [ -n "$expected" ] || die "missing SHA-256 for $archive"
  actual="$(sha256sum "$archive" | awk '{print $1}')"
  [ "$actual" = "$expected" ] || die "SHA-256 mismatch for $archive (expected $expected, got $actual)"
}

# The directory inside the staging tree that becomes <root>/<version>.
archive_install_tree() {
  local staging="$1" dir
  if [ -x "$staging/t3code" ]; then
    printf '%s' "$staging"
    return
  fi
  local directories=()
  while IFS= read -r -d '' dir; do
    directories+=("$dir")
  done < <(find "$staging" -mindepth 1 -maxdepth 1 -type d -print0)
  if [ "${#directories[@]}" -eq 1 ]; then
    printf '%s' "${directories[0]}"
    return
  fi
  printf '%s' "$staging"
}

rollback_install() {
  local target="$1" backup="$2" previous_target="$3"
  local failed=0
  if [[ -L "$ROOT/current" ]]; then
    if [[ -z "$previous_target" ]]; then
      unlink "$ROOT/current" || failed=1
    elif [[ "$(readlink "$ROOT/current")" != "$previous_target" ]]; then
      replace_link "$previous_target" || failed=1
    fi
  elif [[ -n "$previous_target" ]]; then
    replace_link "$previous_target" || failed=1
  fi
  if [[ "$4" == moved ]]; then
    rm -rf -- "$target" || failed=1
  fi
  if [[ -n "$backup" ]]; then
    mv -T -- "$backup" "$target" || failed=1
  fi
  (( failed == 0 )) || die "rollback failed: inspect $target, backup $backup and current (previous: $previous_target)"
}

install_archive() {
  local archive="$1" version="$2"
  [ -f "$archive" ] || die "$archive does not exist"
  validate_version "$version"

  acquire_lock
  local staging="$ROOT/.staging-$version-$$"
  add_cleanup "$staging"
  rm -rf "$staging"
  mkdir -p "$staging"

  assert_safe_archive "$archive"
  tar -xzf "$archive" -C "$staging"
  assert_no_escaping_symlinks "$staging"

  local app_dir install_tree subpath_rel target previous_target backup=""
  app_dir="$(find_app_dir "$staging")" || die "archive does not contain a t3code executable"
  install_tree="$(archive_install_tree "$staging")"
  subpath_rel="$(relative_subpath "$install_tree" "$app_dir")"
  chmod 755 "$app_dir/t3code"

  target="$ROOT/$version"
  previous_target=""
  if [[ -L "$ROOT/current" ]]; then
    previous_target="$(readlink "$ROOT/current")" || die "cannot read current"
  elif [[ -e "$ROOT/current" ]]; then
    die "current is not a symlink"
  fi
  [[ ! -e "$target/.pending-install" ]] || die "unconfirmed install at $target"
  if [ -e "$target" ]; then
    if [ "$version" = "$(current_version || true)" ] && [ "$FORCE" != "true" ]; then
      die "version $version is currently running; rerun with --force to repair it"
    fi
    backup="$ROOT/.backup-$version-$$"
    [[ ! -e "$backup" && ! -L "$backup" ]] || die "backup already exists: $backup"
    if ! mv -T "$target" "$backup"; then
      if [[ ! -e "$target" && -d "$backup" ]]; then
        rollback_install "$target" "$backup" "$previous_target" unmoved
      fi
      die "could not move $target aside"
    fi
  fi

  if ! mv -T "$install_tree" "$target"; then
    local state=unmoved
    [[ -e "$install_tree" || ! -d "$target" ]] || state=moved
    rollback_install "$target" "$backup" "$previous_target" "$state"
    die "could not move the new install into place"
  fi

  local new_subpath="$version"
  [ -z "$subpath_rel" ] || new_subpath="$version/$subpath_rel"
  if ! switch_current "$new_subpath"; then
    rollback_install "$target" "$backup" "$previous_target" moved
    die "could not switch current to $new_subpath"
  fi

  [ -z "$backup" ] || rm -rf "$backup"
  rm -rf "$staging"
  log "installed $version into $ROOT/$version (current -> $new_subpath)"
}

# ------------------------------------------------------------------ commands

download_dir() {
  mktemp -d "${TMPDIR:-/tmp}/t3code-crew-update.XXXXXX"
}

download() {
  local remaining=$((DEADLINE_EPOCH - $(date +%s)))
  (( remaining > 0 )) || die "download deadline exceeded"
  # curl can finish a retry after --retry-max-time, so also bound the whole process.
  timeout "$remaining" curl -fsSL --retry 3 --connect-timeout 30 \
    --max-time "$remaining" --retry-max-time "$remaining" "$@"
}

cmd_install() {
  local source="${1:-}"
  [ -n "$source" ] || die "install needs an archive path or a version"
  require_tools
  local DEADLINE_EPOCH=$(($(date +%s) + 600))
  local work
  work="$(download_dir)"
  add_cleanup "$work"

  if [ -f "$source" ]; then
    local archive="$source" version expected
    version="$(basename "$archive" | sed -n 's/^T3-Code-\(.*\)-[a-zA-Z0-9_]*\.tar\.gz$/\1/p')"
    if [ -f "$archive.sha256" ]; then
      expected="$(awk '{print $1}' "$archive.sha256" | head -n 1)"
      verify_sha256 "$archive" "$expected"
    else
      die "missing $archive.sha256; refusing to install an unverified archive"
    fi
    install_archive "$archive" "$version"
    return
  fi

  local version="$source"
  validate_version "$version"
  local base="$RELEASE_BASE/download/v$version"
  local file_name="T3-Code-$version-$ARCH.tar.gz"
  local archive="$work/$file_name"
  download "$base/$file_name" -o "$archive"
  download "$base/$file_name.sha256" -o "$work/checksum.sha256" ||
    die "no $file_name.sha256 asset for $version; refusing to install an unverified archive"
  verify_sha256 "$archive" "$(awk '{print $1}' "$work/checksum.sha256" | head -n 1)"
  install_archive "$archive" "$version"
}

cmd_update() {
  require_tools
  local DEADLINE_EPOCH=$(($(date +%s) + 600))
  mkdir -p "$ROOT"
  local work
  work="$(download_dir)"
  add_cleanup "$work"
  local base="${MOCK_URL:-$RELEASE_BASE/latest/download}"
  local manifest="$work/$MANIFEST_NAME"
  download "$base/$MANIFEST_NAME" -o "$manifest" ||
    die "could not read $base/$MANIFEST_NAME"

  command -v python3 >/dev/null || die "python3 is required to validate the manifest"
  local latest file_name sha256 current size fields
  fields="$(python3 - "$manifest" "$ARCH" <<'PY'
import json, re, sys
with open(sys.argv[1]) as source:
    data = json.load(source)
version, arch, size = data["version"], data["arch"], data["size"]
if (data["channel"] != "latest" or arch != sys.argv[2] or arch not in ("x64", "arm64")
    or not isinstance(version, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+-crew\.[0-9]+", version)
    or data["fileName"] != f"T3-Code-{version}-{arch}.tar.gz"
    or type(size) is not int or size <= 0 or not re.fullmatch("[a-f0-9]{64}", data["sha256"])):
    sys.exit("invalid manifest fields")
print(version, data["fileName"], data["sha256"], size)
PY
)" || die "invalid manifest for latest/$ARCH"
  read -r latest file_name sha256 size <<< "$fields"
  validate_version "$latest"

  current="$(current_version || true)"
  if [ -n "$current" ] && ! version_is_newer "$latest" "$current"; then
    log "already up to date ($current)"
    return
  fi

  log "downloading $latest from $base/$file_name"
  local archive="$work/$file_name"
  download "$base/$file_name" -o "$archive"
  [[ "$(stat -c %s "$archive")" == "$size" ]] || die "archive size mismatch"
  verify_sha256 "$archive" "$sha256"
  install_archive "$archive" "$latest"
}

cmd_list() {
  local current target executable
  current="$(current_version || true)"
  target="$(current_target || true)"
  executable="$(current_executable || true)"
  local versions
  versions="$(installed_versions)"
  if [ -z "$versions" ]; then
    log "no installs under $ROOT"
    return
  fi
  local version
  while IFS= read -r version; do
    if [ "$version" = "$current" ]; then
      printf '* %s (current -> %s, %s)\n' "$version" "$target" "$executable"
    else
      printf '  %s\n' "$version"
    fi
  done <<< "$versions"
}

cmd_rollback() {
  acquire_lock
  local requested="${1:-}" current target
  current="$(current_version || true)"
  target="$requested"

  if [ -z "$target" ]; then
    target="$(
      local version
      while IFS= read -r version; do
        [ "$version" = "$current" ] && continue
        printf '%s\n' "$version"
      done < <(installed_versions)
    )"
    target="$(printf '%s\n' "$target" | while IFS= read -r version; do
      [ -z "$version" ] && continue
      printf '%s %s\n' "$(stat -c '%Y' "$ROOT/$version")" "$version"
    done | sort -rn | head -n 1 | awk '{print $2}')"
  fi

  [ -n "$target" ] || die "no other installed version to roll back to"
  [[ "$target" =~ $installed_pattern ]] || die "invalid version: $target"
  [ -d "$ROOT/$target" ] && [ ! -L "$ROOT/$target" ] || die "$ROOT/$target is not installed"
  local subpath
  subpath="$(target_subpath_for_version "$target")" ||
    die "$ROOT/$target does not contain a t3code executable"
  switch_current "$subpath" || die "cannot switch current"
  log "switched current -> $subpath (was ${current:-none})"
}

desktop_exec_word() {
  local value="$1" escaped
  case "$value" in
    *[[:space:]\`\$\"\'\\\;\&\|\<\>\*\?\#]*)
      escaped="$value"
      escaped="${escaped//\\/\\\\}"
      escaped="${escaped//\`/\\\`}"
      escaped="${escaped//\$/\\\$}"
      escaped="${escaped//\"/\\\"}"
      escaped="${escaped//%/%%}"
      printf '"%s"' "$escaped"
      ;;
    *) printf '%s' "${value//%/%%}" ;;
  esac
}

migrate_proxy_script() {
  local script="$1" replaced
  [[ -f "$script" && ! -L "$script" ]] || return 0
  replaced="$(mktemp "$script.tmp.XXXXXX")"
  add_cleanup "$replaced"
  if ! python3 - "$script" "$ROOT/current/t3code" > "$replaced" <<'PY'
import re, sys
with open(sys.argv[1], newline="") as source:
    lines = source.readlines()
word = r"""(?:[a-zA-Z0-9_./$%+:=@,-]|"[^"\\`\r\n()]*"|'[^'\r\n]*')+"""
assignment = re.compile(r"export[ \t]+[A-Za-z_][A-Za-z0-9_]*=(?:" + word + r")?[ \t]*")
launch = re.compile(r"""^([ \t]*exec[ \t]+)("[^"\\`\r\n]*?/t3code"|'[^'\r\n]*/t3code'|[a-zA-Z0-9_./$-]*/t3code)(?=[ \t])""")
args = re.compile(r'(?:[ \t]+' + word + r')*[ \t]+"\$@"[ \t]*')
match = None
for index, raw in enumerate(lines):
    line = raw.rstrip("\r\n")
    stripped = line.lstrip(" \t")
    if not stripped or stripped.startswith("#"):
        continue
    if match is not None:
        sys.exit("unexpected command after exec")
    if assignment.fullmatch(stripped):
        continue
    match = launch.match(line)
    if not match or "$(" in line or not args.fullmatch(line[match.end():]):
        sys.exit("unsupported wrapper syntax")
    i = index
if match is None:
    sys.exit("missing exec command")
path = re.sub(r'([\\`$"])', r'\\\1', sys.argv[2])
lines[i] = match[1] + '"' + path + '"' + lines[i][match.end():]
sys.stdout.writelines(lines)
PY
  then
    log "unrecognized or ambiguous proxy $script; leaving it unchanged"
    return 0
  fi
  if cmp -s "$script" "$replaced"; then
    log "proxy script $script already points at $ROOT/current/t3code"
    return 0
  fi
  chmod 0755 "$replaced"
  if [[ ! -e "$script.bak" && ! -L "$script.bak" ]]; then
    cp -p -nT -- "$script" "$script.bak"
  fi
  mv -Tf -- "$replaced" "$script"
  log "migrated $script -> $ROOT/current/t3code (backup $script.bak)"
}

cmd_setup_desktop() {
  [ -x "$ROOT/current/t3code" ] || die "$ROOT/current/t3code is missing; install a version first"
  mkdir -p "$APPLICATIONS_DIR"

  local no_display="false" args=" --ozone-platform=x11 %U" line
  local exec_pattern='^Exec=[[:blank:]]*("([^"\\]|\\.)*"|[^"[:space:]]+)([[:blank:]].*)?$'
  if [ -f "$DESKTOP_FILE" ]; then
    cp -pnT "$DESKTOP_FILE" "$DESKTOP_FILE.bak"
    grep -qx 'NoDisplay=true' "$DESKTOP_FILE" && no_display="true"
    line="$(grep -m1 '^Exec=' "$DESKTOP_FILE" || true)"
    if [[ -n "$line" ]]; then
      [[ "$line" =~ $exec_pattern ]] || die "ambiguous desktop Exec line"
      args="${BASH_REMATCH[3]}"
    fi
  fi

  local icon="$ROOT/current/resources/app.asar.unpacked/apps/desktop/prod-resources/icon.png"
  {
    printf '[Desktop Entry]\n'
    printf 'Type=Application\n'
    printf 'Name=T3 Code\n'
    printf 'Comment=Desktop GUI for coding agents\n'
    printf 'Exec=%s' "$(desktop_exec_word "$ROOT/current/t3code")"
    printf '%s\n' "$args"
    printf 'Terminal=false\n'
    printf 'StartupWMClass=com.t3tools.T3Code\n'
    printf 'StartupNotify=true\n'
    printf 'Categories=Development;Utility;\n'
    printf 'MimeType=x-scheme-handler/t3code;x-scheme-handler/t3code-dev;\n'
    if [ "$no_display" = "true" ]; then
      printf 'NoDisplay=true\n'
    fi
    if [ -f "$icon" ]; then
      printf 'Icon=%s\n' "$(desktop_exec_word "$icon")"
    fi
  } > "$DESKTOP_FILE"

  migrate_proxy_script "$PROXY_SCRIPT"

  command -v update-desktop-database >/dev/null 2>&1 &&
    update-desktop-database "$APPLICATIONS_DIR" >/dev/null 2>&1 || true
  log "wrote $DESKTOP_FILE"
}

main() {
  local command_name=""
  local args=()
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --mock-url)
        [ "$#" -ge 2 ] || die "--mock-url needs a URL"
        MOCK_URL="${2%/}"
        shift 2
        ;;
      --mock-url=*)
        MOCK_URL="${1#--mock-url=}"
        MOCK_URL="${MOCK_URL%/}"
        shift
        ;;
      --root)
        [ "$#" -ge 2 ] || die "--root needs a path"
        ROOT="${2%/}"
        LOCK_FILE="$ROOT/.install.lock"
        shift 2
        ;;
      --release-base)
        [ "$#" -ge 2 ] || die "--release-base needs a URL"
        RELEASE_BASE="${2%/}"
        shift 2
        ;;
      --proxy-script)
        [ "$#" -ge 2 ] || die "--proxy-script needs a path"
        PROXY_SCRIPT="$2"
        shift 2
        ;;
      --force)
        FORCE="true"
        shift
        ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        if [ -z "$command_name" ]; then
          command_name="$1"
        else
          args+=("$1")
        fi
        shift
        ;;
    esac
  done

  case "$command_name" in
    install)
      [ "${#args[@]}" -gt 0 ] || die "install needs an archive path or a version"
      cmd_install "${args[0]}"
      ;;
    update) cmd_update ;;
    list) cmd_list ;;
    rollback)
      if [ "${#args[@]}" -gt 0 ]; then cmd_rollback "${args[0]}"; else cmd_rollback; fi
      ;;
    setup-desktop) cmd_setup_desktop ;;
    "") usage; exit 1 ;;
    *) die "unknown command: $command_name" ;;
  esac
}

main "$@"
