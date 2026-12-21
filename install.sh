#!/usr/bin/env bash
# Install Director: the Herdr mod (with its tools and the lead playbook), the Claude Code skill, a New tab entry
# (programs.json) and the editor keys (keys.json). What it installs is listed in data/claudex/install.json (the
# manifest): a reinstall replaces only what it installed, refuses paths it does not own, and backs up local changes.
usage() {
  cat <<'EOF'
Usage: ./install.sh [--link] [--no-bin] [--hooks | --no-hooks] [--backup]
       ./install.sh --check | --uninstall | --help

  (no option)   copy the mod, director-* and claudex-* tools, both Claude skills and the playbook
  --link        symlink for development and install the clone's README commit-msg hook
  --no-bin      skip the copies of the tools in ~/.local/bin (Director calls them from the mod folder;
                they are only a convenience for your own shell)
  --hooks       opt in to auto-update: Git pull/merge/checkout/rebase in this checkout reinstall Director
  --no-hooks    turn auto-update off for this checkout (and restore the Git hooks it wrapped)
  --backup      move existing paths Director did not install to data/claudex/backup/ instead of refusing
  --check       check the mod with herdr-app and verify both command families
  --uninstall   remove what the manifest lists (settings and your changes are kept) and the hooks

DIRECTOR_BIN (or CLAUDEX_BIN) selects the shell bin directory. Foreign director-* commands and
skills are skipped even with --backup. The claudex and director skills share one playbook.
EOF
}
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
herdr="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
if [[ ${DIRECTOR_BIN+x} && ${CLAUDEX_BIN+x} && $DIRECTOR_BIN != "$CLAUDEX_BIN" ]]; then
  echo "Warning: DIRECTOR_BIN and CLAUDEX_BIN differ. Using CLAUDEX_BIN." >&2
fi
bin="${CLAUDEX_BIN-${DIRECTOR_BIN-}}"
bin="${bin:-$HOME/.local/bin}"
skills="${CLAUDE_SKILLS:-$HOME/.claude/skills}"
action=install mode=copy hooks=keep tools=yes backup=no
for arg in "$@"; do
  case "$arg" in
    --link|copy) mode="$arg" ;;
    --check) action=check ;;
    --uninstall) action=uninstall ;;
    --hooks) hooks=yes ;;
    --no-hooks) hooks=no ;;
    --no-bin) tools=no ;;
    --backup) backup=yes ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; exit 1 ;;
  esac
done
# Absolute destinations: they are recorded in the manifest and the hook state.
for var in herdr bin skills; do [[ ${!var} = /* ]] || printf -v "$var" '%s/%s' "$PWD" "${!var}"; done

# Everything needed is checked before anything is changed.
missing=()
need() { command -v "$1" >/dev/null 2>&1 || missing+=("$1: $2"); }
if [ "$action" != uninstall ]; then need herdr-app "install Herdr first"; fi
if [ "$action" != check ]; then
  need python3 "Python 3.9 or newer"
  if command -v python3 >/dev/null 2>&1 && ! python3 -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then
    missing+=("python3: $(python3 -V 2>&1 || true) is too old, Director needs Python 3.9 or newer")
  fi
fi
if [ "$action" = install ]; then
  need git "Director runs devs in Git worktrees"
  need hc "Herdr's terminal CLI, installed with Herdr"
fi
if [ "${#missing[@]}" -gt 0 ]; then
  echo "Nothing was changed. Missing:" >&2
  printf '  %s\n' "${missing[@]}" >&2
  exit 1
fi

if [ "$action" != uninstall ]; then
  herdr-app check "$here/mods/claudex"
  for family in claudex director; do
    for cmd in accounts dev open restart-lead status statusline ticket update watch; do
      tool="$here/mods/claudex/bin/$family-$cmd"
      [[ -f $tool && -r $tool ]] || { echo "Missing or unreadable tool: $tool" >&2; exit 1; }
      if [[ $family = director && -L $tool && ! $tool -ef "$here/mods/claudex/bin/claudex-$cmd" ]]; then
        echo "Unexpected alias target: $tool" >&2
        exit 1
      fi
    done
  done
  [ "$action" = check ] && exit 0
  chmod +x "$here"/mods/claudex/bin/{claudex,director}-*
fi

# Files and JSON entries, planned in full (ownership, collisions, JSON validity) before the first change.
python3 - "$action" "$here" "$herdr" "$bin" "$skills" "$mode" "$tools" "$backup" <<'PY'
import fcntl, hashlib, json, os, runpy, shutil, subprocess, sys, tempfile, time
from pathlib import Path

action, here, herdr, bindir, skills, mode, tools, backup = sys.argv[1:9]
here, herdr, bindir, skills = Path(here), Path(herdr), Path(bindir), Path(skills)
data = herdr / "data/claudex"
manifest = data / "install.json"
link = mode == "--link"
MENU_RUN = [str(herdr / "mods/claudex/bin/claudex-open"), "--menu"]
# Herdr terminals do not inherit the window's HERDR_APP_HOME.
home_args = [] if herdr == Path.home() / ".config/herdr-app" else ["--home", str(herdr)]
PROGRAM = {"name": "Director", "icon": "mods/claudex/brand/Director-icon.svg", "tint": False,
           "run": MENU_RUN + home_args}
# Historical strings only, to recognize launcher entries written before the manifest.
OLD_PROGRAM = {**PROGRAM, "name": "Claudex", "icon": "mods/claudex/claudex.svg", "run": ["claudex-open"]}
KEYS = {"ctrl-s": "claudex.save", "ctrl-f": "claudex.find", "ctrl-g": "claudex.goto",
        "f3": "claudex.find-next", "shift-f3": "claudex.find-prev"}


def fail(msg):
    sys.exit(msg)


def ignored(name):  # generated files that never decide ownership and are not copied
    return name == "__pycache__" or name.endswith((".pyc", ".d.ts"))


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest() + ("+x" if p.stat().st_mode & 0o111 else "")


def fingerprint(p):
    """What is at p, enough to tell whether it changed since Director put it there."""
    if p.is_symlink():
        return {"kind": "link", "target": os.readlink(p)}
    if p.is_dir():
        files = {}
        for root, dirs, names in os.walk(p):
            r = Path(root)
            for name in sorted(dirs + names):
                f = r / name
                if ignored(name) or (name in dirs and not f.is_symlink()):
                    continue
                files[str(f.relative_to(p))] = "link:" + os.readlink(f) if f.is_symlink() else digest(f)
            dirs[:] = [d for d in dirs if not ignored(d) and not (r / d).is_symlink()]
        return {"kind": "dir", "files": files}
    if p.is_file():
        return {"kind": "file", "digest": digest(p)}
    return {"kind": "other"} if os.path.lexists(p) else None


def remove(p):
    if p.is_symlink() or not p.is_dir():
        p.unlink()
    else:
        shutil.rmtree(p)


def check_unchanged(path, expected):
    try:
        now = path.read_bytes()
    except FileNotFoundError:
        now = b""
    if now != expected:
        raise RuntimeError(f"{path} changed while installing; rerun ./install.sh")


def write_atomic(path, text, expected=None):
    """Replace a file through a private temp file + rename, keeping its mode and a symlink pointing at it."""
    real = Path(os.path.realpath(path))
    if expected is not None:
        check_unchanged(real, expected)
    try:
        perm = real.stat().st_mode & 0o7777
    except FileNotFoundError:
        umask = os.umask(0)
        os.umask(umask)
        perm = 0o666 & ~umask
    real.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=real.parent, prefix=f".{real.name}.")
    try:
        with os.fdopen(fd, "w") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp, perm)
        os.replace(tmp, real)
    except BaseException:
        if os.path.lexists(tmp):
            os.unlink(tmp)
        raise


def load_json(p):
    """(raw bytes or None, object). Invalid JSON or a non-object stops the install before any change."""
    if p.is_symlink() and not p.exists():
        fail(f"{p} is a broken symlink: fix it, then rerun (nothing was changed).")
    try:
        raw = p.read_bytes()
    except FileNotFoundError:
        return None, {}
    except OSError as e:
        fail(f"{p}: {e.strerror} (nothing was changed).")
    try:
        doc = json.loads(raw)
    except ValueError:
        fail(f"{p} is not valid JSON: fix it, then rerun (nothing was changed).")
    if not isinstance(doc, dict):
        fail(f"{p}: expected a JSON object (nothing was changed).")
    return raw, doc


# Serialize manifest edits with account links added by a running lead or dev.
if data.is_dir():
    data_fd = os.open(data, os.O_RDONLY | os.O_DIRECTORY)
    fcntl.flock(data_fd, fcntl.LOCK_EX)

# The previous install: its manifest says which paths and JSON entries are Claudex's.
try:
    old = json.loads(manifest.read_text())
except FileNotFoundError:
    old = None
except (OSError, ValueError):
    fail(f"{manifest} is not readable JSON: fix or remove it, then rerun (nothing was changed).")
if old is not None and not isinstance(old, dict):
    fail(f"{manifest}: expected a JSON object (nothing was changed).")
legacy = old is not None and "files" not in old  # installed before the manifest: its paths are Director's
owned = {}
for e in (old or {}).get("files", []):
    if not (isinstance(e, dict) and isinstance(e.get("path"), str) and os.path.isabs(e["path"])):
        fail(f"{manifest}: unexpected entry {e!r} (nothing was changed).")
    owned[e["path"]] = e
recorded = (old or {}).get("json", {}) if not legacy else {}
if not isinstance(recorded, dict):
    recorded = {}
created = (old or {}).get("created", {}) if not legacy else {}
if not isinstance(created, dict):
    created = {}

if action == "uninstall" and old is None:
    print(f"  Nothing to uninstall: no {manifest}.")
    sys.exit(0)
if action == "uninstall" and legacy:
    fail(f"This install predates the install manifest: run ./install.sh once (it records what it installs), "
         f"then ./install.sh --uninstall.")

targets = []  # (label, destination, source)
account_links = set()
skipped_skills = set()
# A user may have replaced the entire skill directory with a link. Never prune through it.
for path, entry in list(owned.items()):
    if entry.get("label", "").startswith("skills/") and Path(path).parent.is_symlink():
        del owned[path]
if action == "install":
    mod = here / "mods/claudex"
    targets.append(("mods/claudex", herdr / "mods/claudex", mod))
    if tools == "yes":
        for family in ("claudex", "director"):
            for tool in sorted((mod / "bin").glob(family + "-*")):
                targets.append((f"bin/{tool.name}", bindir / tool.name, tool))
    targets.append(("data/claudex/lead", data / "lead", mod / "lead"))
    skill_names = []
    for name, source in (("claudex", here / "skill"), ("director", here / "skill/director")):
        dest = skills / name
        # A skill is one unit. Never add a playbook to a stranger's directory or follow its link.
        if dest.is_symlink() or (os.path.lexists(dest) and not dest.is_dir()):
            skipped_skills.add(name)
            print(f"  {dest} already exists: skill skipped", file=sys.stderr)
            continue
        if name == "director" and dest.exists():
            paths = [dest / "SKILL.md", dest / "LEAD.md"]
            if not any(str(path) in owned for path in paths) or any(
                    os.path.lexists(path) and owned.get(str(path), {}).get("fp") != fingerprint(path)
                    for path in paths):
                skipped_skills.add(name)
                print(f"  {dest} already exists or was edited: skill skipped", file=sys.stderr)
                continue
        skill_names.append(name)
        targets += [(f"skills/{name}/SKILL.md", dest / "SKILL.md", source / "SKILL.md"),
                    (f"skills/{name}/LEAD.md", dest / "LEAD.md", mod / "lead/LEAD.md")]

    # Reuse account discovery without reading credentials or account labels.
    catalog = runpy.run_path(str(mod / "bin/claudex-accounts"))
    link_skill = runpy.run_path(str(mod / "bin/claudex-dev"))["link_claude_skill"]
    cfg = catalog["_read_json"](data / "config.json")
    accounts = catalog["account_dirs"]("claude", str(Path.home()), cfg, absolute_only=True)
    # Keep launch-time links for accounts outside the catalog on subsequent installs.
    for entry in owned.values():
        if entry.get("label") in ("account/claudex", "account/director"):
            accounts.add(str(Path(entry["path"]).parent.parent))
    for folder in accounts:
        try:
            account = Path(folder)
            if not account.is_absolute() or not account.is_dir():
                continue
            parent = (account / "skills").resolve()
            if parent != skills.resolve():
                account_links.update(parent / name for name in skill_names)
        except (OSError, ValueError, RuntimeError):
            continue

# Never write into the checkout itself, nor replace a folder that contains it.
root = Path(os.path.realpath(here))
for path in [d for _, d, _ in targets] + list(account_links) + [Path(p) for p in owned]:
    real = Path(os.path.realpath(path.parent)) / path.name
    if real == root or root in real.parents or real in root.parents:
        fail(f"{path} overlaps this checkout ({here}): point HERDR_APP_HOME, CLAUDEX_BIN and CLAUDE_SKILLS "
             f"elsewhere (nothing was changed).")


def wanted(src):
    if link:
        return {"kind": "link", "target": str(src)}
    return fingerprint(src)


plan, conflicts = [], []
for label, dest, src in targets:
    rec = owned.get(str(dest))
    if label.startswith("bin/director-") and os.path.lexists(dest) and (
            not rec or rec.get("label") != label or rec.get("fp") != fingerprint(dest)):
        print(f"  {dest} already exists or was edited: alias skipped", file=sys.stderr)
        owned.pop(str(dest), None)
        continue
    cur, want = fingerprint(dest), wanted(src)
    if label == "mods/claudex" and cur and cur["kind"] == "dir":
        # The mod is installed as one directory. A foreign command here would shadow the lead's PATH.
        previous = (rec or {}).get("fp", {}).get("files", {})
        for name, value in cur["files"].items():
            if name.startswith("bin/director-") and previous.get(name) != value:
                if (src / name).is_symlink() and value == "link:" + os.readlink(src / name):
                    continue  # The same bundled relative alias in a gallery copy.
                fail(f"{dest / name} is unmanaged. Skipping this install to keep the mod intact.")
    if cur is None:
        step = "install"
    elif cur == want:
        step = "keep"
    elif rec is not None and rec.get("fp") == cur:
        step = "replace"
    elif legacy and cur["kind"] == "link":
        step = "replace"
    elif rec is not None or legacy or backup == "yes":
        step = "backup"  # changed since installed, or not Director's and --backup: moved aside, not deleted
    else:
        conflicts.append(dest)
        continue
    plan.append((label, dest, src, want, step))
if conflicts:
    fail("Nothing was changed: these paths exist and were not installed by Director:\n"
         + "".join(f"  {p}\n" for p in conflicts)
         + "Move them away, or rerun with --backup to move them to " + str(data / "backup") + " first.")

keep_paths = {str(d) for _, d, _ in targets} | {str(d) for d in account_links}
# Skipped skills are outside this update, including their other file and any account links.
for path, entry in owned.items():
    label = entry.get("label", "")
    if any(label.startswith(f"skills/{name}/") or label == f"account/{name}" for name in skipped_skills):
        keep_paths.add(path)
prune = []  # (path, still unchanged?)
for path, e in owned.items():
    if path not in keep_paths:
        cur = fingerprint(Path(path))
        if cur is not None:
            prune.append((Path(path), cur == e.get("fp")))

# programs.json (New tab entry) and keys.json (editor keys): only Claudex's own keys, unchanged ones only.
json_plan = []  # (path, raw, new document or None to remove the file)
json_rec = {}
notes = []
for name, section, mine, before in (("programs.json", "programs", PROGRAM, OLD_PROGRAM),
                                    ("keys.json", None, KEYS, KEYS)):
    p = herdr / name
    raw, doc = load_json(p)
    new = json.loads(json.dumps(doc))
    holder, key = new, "mod:claudex"
    if section:
        holder, key = new.setdefault(section, {}), "claudex"
        if not isinstance(holder, dict):
            fail(f'{p}: "{section}" is not an object (nothing was changed).')
    entry = holder.get(key)
    if section and isinstance(entry, dict) and entry.get("run") in (MENU_RUN, PROGRAM["run"]):
        before = {**OLD_PROGRAM, "run": entry["run"]}  # also recognise --menu entries from before --home
    prev = recorded.get(name, before)
    prev = prev if isinstance(prev, dict) else {}
    if action == "install":
        # Older uninstallers left an empty object. Check the original document before merging.
        adopt = raw is not None and not doc and p.is_file()
        created[name] = not p.is_symlink() and (created.get(name) is True or adopt)
        if entry is not None and not isinstance(entry, dict):
            notes.append(f"  {p}: {key} is not an object; left as it is")
            json_rec[name] = {}
            continue
        entry = dict(entry or {})
        if section:  # one entry, merged key by key: your own changes and extra fields stay
            written = {}
            for k, v in mine.items():
                if k not in entry or entry[k] == prev.get(k):
                    entry[k] = written[k] = v
            if written != mine:
                notes.append(f"  {p}: kept your changes to {key}")
        else:  # the keys section as a whole, replaced only while it is the one Director wrote
            written = mine if not entry or entry == prev else {}
            if written:
                entry = dict(mine)
            else:
                notes.append(f"  {p}: {key} keys kept as they are")
        holder[key] = entry
        json_rec[name] = written
    else:
        if entry == prev and set(prev) == set(mine):
            del holder[key]
        elif entry is not None:
            notes.append(f"  {p}: {key} has your changes; left in place")
        if section and not holder and (section not in doc or key in doc[section]):
            del new[section]  # empty once Director's entry is gone (or only just added by setdefault)
        if not new and raw is not None and created.get(name) is True and not p.is_symlink():
            new = None
    if new != doc:
        json_plan.append((p, raw, new))

# Apply. Every replacement is staged beside its destination first, so a failed copy changes nothing.
stamp = time.strftime("%Y%m%d-%H%M%S")
backups = data / "backup" / stamp
state = dict(owned)
json_state = dict(recorded)  # what the manifest says about the JSON entries, updated once they are written
staged = []


def git(*args):
    try:
        r = subprocess.run(["git", "-C", str(here), *args], capture_output=True, text=True, timeout=5)
        return r.stdout.strip() if r.returncode == 0 else ""
    except OSError:
        return ""


def save():
    if action == "uninstall":
        if state:
            write_atomic(manifest, json.dumps({**old, "files": list(state.values())}, indent=2) + "\n")
        elif manifest.exists():
            manifest.unlink()
        return
    try:
        version = (here / "VERSION").read_text().strip()
    except OSError:
        version = ""
    info = {"version": version, "commit": git("rev-parse", "--short", "HEAD"),
            "commit_date": git("log", "-1", "--format=%cI"), "source": str(here),
            "dirty": bool(git("status", "--porcelain", "--untracked-files=no")),
            "mode": "link" if link else "copy", "installed_at": int(time.time()),
            "options": {"bin": tools == "yes"}, "files": list(state.values()), "json": json_state,
            "created": created}
    write_atomic(manifest, json.dumps(info, indent=2) + "\n")
    print(f"  {manifest} (v{version or '?'} {info['commit']})")


def move_to_backup(label, dest):
    target = backups / label
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(dest), str(target))
    return target


try:
    for label, dest, src, want, step in plan:
        if step == "keep":
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        box = Path(tempfile.mkdtemp(dir=dest.parent, prefix=f".{dest.name}.claudex-"))
        staged.append(box)
        new = box / dest.name
        if link:
            os.symlink(src, new)
        elif src.is_dir():
            shutil.copytree(src, new, symlinks=True, ignore=lambda d, names: [n for n in names if ignored(n)])
        else:
            shutil.copy2(src, new, follow_symlinks=False)
    for (label, dest, src, want, step), box in zip([s for s in plan if s[4] != "keep"], staged):
        note = ""
        if step == "backup":
            note = f" (previous one moved to {move_to_backup(label, dest)})"
        new = box / dest.name
        if step == "install" and label.startswith(("bin/director-", "skills/director/")):
            # Do not replace a foreign alias that appeared since preflight.
            if new.is_symlink():
                dest.symlink_to(os.readlink(new))
            else:
                os.link(new, dest)
        elif os.path.lexists(dest) and (new.is_dir() and not new.is_symlink() or dest.is_dir() and not dest.is_symlink()):
            os.rename(dest, box / "old")  # a folder cannot be renamed over: swap it out, then drop it
            os.rename(new, dest)
            remove(box / "old")
        else:
            os.replace(new, dest)
        state[str(dest)] = {"path": str(dest), "label": label, "fp": want}
        print(f"  {dest}{note}")
    for label, dest, src, want, step in plan:
        if step == "keep":
            state[str(dest)] = {"path": str(dest), "label": label, "fp": want}
            print(f"  {dest} (up to date)")
    for dest in sorted(account_links):
        target = skills / dest.name
        try:
            entry = link_skill(dest, target, owned)
        except OSError as exc:
            print(f"  Could not link {dest}: {exc}", file=sys.stderr)
            continue
        if entry is None:
            state.pop(str(dest), None)
            print(f"  {dest} already exists: left in place")
        else:
            state[str(dest)] = entry
            print(f"  {dest} -> {target}")
    for path, unchanged in prune:
        if unchanged:
            remove(path)
            print(f"  removed {path}")
        else:
            print(f"  {path} has your changes: left in place (no longer managed by Director)")
        state.pop(str(path), None)
    for path in [Path(p) for p in list(state) if p not in keep_paths and fingerprint(Path(p)) is None]:
        state.pop(str(path), None)
    if action == "uninstall":
        for d in {Path(e["path"]).parent for e in owned.values() if e.get("label", "").startswith("skills/")}:
            try:
                d.rmdir()
            except OSError:
                pass
    for p, raw, new in json_plan:
        if new is None:
            check_unchanged(p, raw)
            p.unlink()
            print(f"  removed {p}")
            continue
        write_atomic(p, json.dumps(new, indent=2) + "\n", raw or b"")
        if raw is None:
            created[p.name] = True
        print(f"  {p} ({'Director entry' if action == 'install' else 'Director entry removed'})")
    json_state.update(json_rec)
    for line in notes:
        print(line)
except (OSError, RuntimeError, shutil.Error) as e:
    print(f"Install stopped: {e}", file=sys.stderr)
    save()
    sys.exit(1)
finally:
    for box in staged:
        shutil.rmtree(box, ignore_errors=True)
save()
PY

# Git shares hooks across worktrees. The README check applies to the whole clone, auto-update per checkout.
update_hooks=(hooks/auto-update '# Claudex auto-update hook' post-merge post-checkout post-rewrite)
docs_hook=(hooks/commit-msg-docs '# Claudex README hook' commit-msg)
hooks_ctx() { # sets gitdir, common, dir, state; fails outside a Git checkout
  [ -e "$here/.git" ] && command -v git >/dev/null 2>&1 || return 1
  gitdir="$(git -C "$here" rev-parse --absolute-git-dir 2>/dev/null)" || return 1
  common="$(cd "$here" && cd "$(git rev-parse --git-common-dir)" && pwd -P)" || return 1
  dir="$(cd "$here" && git rev-parse --git-path hooks)"
  [[ $dir = /* ]] || dir="$here/$dir"
  state="$gitdir/claudex-install"
}
ours() { [ -f "$1" ] && [ ! -L "$1" ] && [ "$(sed -n '2p;2q' "$1")" = "$2" ]; }
known_wrapper() { # any version of the wrapper this repository ever had, unchanged
  local blob; blob="$(git -C "$here" hash-object "$1")"
  [ "$blob" = "$(git -C "$here" hash-object "$here/$2")" ] && return 0
  git -C "$here" log --all --format= --raw --no-abbrev -- "$2" 2>/dev/null | grep " $blob " >/dev/null
}
disable_hooks() (
  hooks_ctx || exit 0
  had=no
  if [ -e "$state" ]; then had=yes; elif [ "${1:-}" != force ]; then exit 0; fi
  rm -f "$state"
  for other in "$common/claudex-install" "$common"/worktrees/*/claudex-install; do
    if [ -f "$other" ]; then
      [ "$had" = no ] || echo "  Auto-update off here; the Git hooks stay for another checkout that uses them."
      exit 0
    fi
  done
  restore_wrappers "${update_hooks[@]}"
)
restore_wrappers() (
  source_path="$1" marker="$2"
  shift 2
  for name in "$@"; do
    hook="$dir/$name"
    ours "$hook" "$marker" || continue
    if ! known_wrapper "$hook" "$source_path"; then echo "  $hook was edited: left in place." >&2; continue; fi
    if [ -e "$hook.pre-claudex" ] || [ -L "$hook.pre-claudex" ]; then mv "$hook.pre-claudex" "$hook"; else rm -f "$hook"; fi
    echo "  $hook restored"
  done
)
install_wrappers() (
  source_path="$1" marker="$2"
  shift 2
  mkdir -p "$dir"
  for name in "$@"; do
    hook="$dir/$name"
    chain=no
    if ours "$hook" "$marker"; then
      if [ -x "$hook" ] && cmp -s "$here/$source_path" "$hook"; then continue; fi
      if ! known_wrapper "$hook" "$source_path"; then echo "  $hook was edited: left in place." >&2; continue; fi
    elif [ -e "$hook.pre-claudex" ] || [ -L "$hook.pre-claudex" ] || [ -d "$hook" ]; then
      echo "  Cannot safely chain $hook; skipping it." >&2
      continue
    elif [ -e "$hook" ] || [ -L "$hook" ]; then
      chain=yes
    fi
    tmp="$(mktemp "$hook.XXXXXX")"
    cp "$here/$source_path" "$tmp"
    chmod +x "$tmp"
    if [ "$chain" = yes ]; then mv "$hook" "$hook.pre-claudex"; fi
    mv "$tmp" "$hook"
  done
)
enable_hooks() (
  hooks_ctx || { echo "  Not a Git checkout: auto-update needs one." >&2; exit 0; }
  if git -C "$here" config --get core.hooksPath >/dev/null; then
    echo "  core.hooksPath is set; skipping Director auto-update hooks." >&2
    exit 0
  fi
  install_wrappers "${update_hooks[@]}"
  # The state is data, never shell code: format, last installed commit, options, destinations.
  tmp="$(mktemp "$state.XXXXXX")"
  printf '%s\0' claudex-hooks-2 "$(git -C "$here" rev-parse HEAD)" "$mode" "$tools" "$herdr" "$bin" "$skills" > "$tmp"
  mv "$tmp" "$state"
  echo "  Auto-update on: Git updates of this checkout reinstall Director (./install.sh --no-hooks to stop)."
)

if [[ $action = uninstall || $mode = --link ]] && hooks_ctx; then
  if git -C "$here" config --get core.hooksPath >/dev/null; then
    echo "  core.hooksPath is set; skipping Director README hook." >&2
  elif [ "$action" = uninstall ]; then
    restore_wrappers "${docs_hook[@]}"
  else
    install_wrappers "${docs_hook[@]}"
  fi
fi

if [ "$action" = uninstall ]; then
  disable_hooks force
  echo "Director uninstalled. Settings in $herdr/data/claudex are kept."
  exit 0
fi

case "$hooks" in
  yes) enable_hooks ;;
  no) disable_hooks force ;;
  keep)
    if hooks_ctx && [ -f "$state" ]; then
      IFS= read -r -d '' format < "$state" || format=
      if [ "$format" = claudex-hooks-2 ]; then
        enable_hooks
      else # turned on by default by older installers, without asking
        disable_hooks
        echo "  Auto-update is now opt-in and was turned off here: ./install.sh --hooks turns it back on."
      fi
    else
      echo "  Auto-update is off (./install.sh --hooks to reinstall on git pull)."
    fi ;;
esac
if [ "$tools" = yes ]; then
  case ":$PATH:" in *":$bin:"*) ;; *) echo "Optional: add $bin to your PATH to run director-dev, claudex-dev and the other tools from your shell." ;; esac
fi
if ! command -v codex >/dev/null && ! command -v claude >/dev/null; then
  echo "Warning: neither Claude Code nor the Codex CLI was found. Install and sign in to one, then choose it for both roles in Settings." >&2
elif ! command -v codex >/dev/null; then
  echo "Codex CLI not found. Claude Code is enough. In Settings, choose Claude for both roles and click Save."
elif ! command -v claude >/dev/null; then
  echo "Claude Code not found. Codex is enough. In Settings, choose Codex for both roles and click Save."
fi
echo "Open it in Herdr: New tab -> Director (or search Director in the palette)."
if [ "$mode" = --link ]; then touch -h "$herdr/mods/claudex"; fi
