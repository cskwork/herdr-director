#!/usr/bin/env bash
# Install Director on Windows from Git Bash. Takes the options of ./install.sh, which does the actual work.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
if [[ $(uname -s) != MINGW* && $(uname -s) != MSYS* ]]; then
  echo "Run ./install.sh here. win/install.sh is for Git Bash on Windows." >&2; exit 1
fi
check='import sys; sys.exit(not (sys.platform == "win32" and sys.version_info >= (3, 9)))'
if [[ -z ${DIRECTOR_WIN_PYTHON:-} ]]; then
  for candidate in python python3 py; do
    if command -v "$candidate" >/dev/null 2>&1 && "$candidate" -c "$check" >/dev/null 2>&1; then
      DIRECTOR_WIN_PYTHON="$("$candidate" -c 'import sys; print(sys.executable.replace("\\", "/"))' | tr -d '\r')"
      break
    fi
  done
fi
[[ -n ${DIRECTOR_WIN_PYTHON:-} ]] || { echo "Nothing was changed. Missing: Python 3.9 or newer for Windows (python.org)." >&2; exit 1; }
export DIRECTOR_WIN_PYTHON PATH="$here/win/bin:$PATH"
for name in HERDR_APP_HOME DIRECTOR_BIN CLAUDE_SKILLS; do  # ./install.sh knows only /c/... as absolute
  if [[ -n ${!name:-} ]]; then export "$name=$(cygpath -u "${!name}")"; fi
done

app="$(cygpath -m "${HERDR_APP_HOME:-$HOME/.config/herdr-app}")"
odd="[]['{}*?%\$\`]"
if [[ $app$DIRECTOR_WIN_PYTHON =~ $odd ]]; then
  echo "Nothing was changed. Director cannot run from a folder with one of [ ] ' { } * ? % \$ \` in its name: $app, $DIRECTOR_WIN_PYTHON" >&2; exit 1
fi

action=install
for arg in "$@"; do
  if [[ $arg = --link || $arg = --hooks || $arg = --upgrade || $arg = --migrate ]]; then
    echo "$arg is not supported on Windows." >&2; exit 1
  fi
  if [[ $arg = --check || $arg = --rollback || $arg = --uninstall || $arg = --help || $arg = -h ]]; then action="$arg"; fi
done
# The copies in ~/.local/bin are Python scripts that PowerShell cannot run. data/director/win/bin has the commands instead.
if [[ $action = install && " $* " != *" --no-bin "* ]]; then set -- "$@" --no-bin; fi
"$BASH" "$here/install.sh" "$@"
if [[ $action = install || $action = --rollback ]]; then
  "$DIRECTOR_WIN_PYTHON" -I -X utf8 "$(cygpath -m "$here/mods/director/win/setup.py")" "$app" "$(cygpath -m /)"
fi
