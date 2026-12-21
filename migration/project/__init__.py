"""Plan and apply one project under the coordinator's lock and fresh drain gate."""
import base64
import ctypes
import errno
import os
import re
import stat
import sys
import time
from pathlib import Path

from . import git, records
from .records import digest, exists, identity, owned, sync


def _stage(root, stage):
    if stage.parent != root or not re.fullmatch(r"\.director-stage-[A-Za-z0-9_-]+", stage.name):
        raise ValueError(f"invalid project stage: {stage}")
    return stage


def _metadata(root):
    if not root.is_absolute() or root.resolve() != root:
        raise ValueError(f"noncanonical project root: {root}")
    device = identity(root)["dev"]
    old, new = root / ".claudex", root / ".director"
    for path in root.iterdir():
        if path.name.casefold() in (".claudex", ".director") and path not in (old, new):
            raise ValueError(f"metadata case collision: {path}")
    if exists(old) and exists(new):
        raise ValueError(f"both metadata paths exist: {old}, {new}")
    meta = old if exists(old) else new
    if exists(meta):
        if identity(meta)["dev"] != device:
            raise ValueError(f"cross-device metadata: {meta}")
        if exists(meta / "worktrees"):
            owned(meta / "worktrees", directory=True)
    return meta


def _directory(kind, path, create):
    mode = {"mode": stat.S_IFDIR | 0o700}
    return {"kind": "project." + kind, "args": {"path": str(path)},
            "before": {} if create else mode, "after": mode if create else {}}


def _directory_step(action, path):
    state = {}
    if exists(path):
        state = {"mode": owned(path, directory=True).st_mode}
        if any(path.iterdir()):
            raise ValueError(f"refusing nonempty directory: {path}")
    kind = action["kind"].removeprefix("project.")
    if action != _directory(kind, path, not action["before"]):
        raise ValueError(f"invalid directory action: {path}")

    def execute():
        if state:
            path.rmdir()
        else:
            path.mkdir(mode=0o700)
        sync(path.parent)

    return _match(action, state, path), execute


def _match(action, state, path):
    for side in ("before", "after"):
        if action[side] == state:
            return side
    raise ValueError(f"migration conflict: {path}")


def _exclude_actions(stage, original, state, staging, created, downgrade=False):
    """Append anchored lines only. The inverse retains the user's entire prefix."""
    data = original or b""
    newline = b"\r\n" if b"\r\n" in data else b"\n"
    lines = data.splitlines()

    def suffix(names):
        extra = [b"/" + name.encode() + b"/" for name in names]
        addition = b"".join(line + newline for line in extra if line not in lines)
        if addition and data and not data.endswith(b"\n"):
            addition = newline + addition
        return addition

    def fingerprint(extra):
        if not extra:
            return state
        return dict(state or {"mode": stat.S_IFREG | 0o600, "mtime": created},
                    sha256=digest(data + extra))

    def action(first, second):
        if first == second:
            return []
        return [{"kind": "project.exclude",
                 "args": {"stage": str(stage), "staging": staging, "base": state,
                          "old": base64.b64encode(first).decode(), "new": base64.b64encode(second).decode()},
                 "before": fingerprint(first), "after": fingerprint(second)}]

    permanent = suffix([".claudex" if downgrade else ".director"])
    temporary = suffix([".director", ".claudex"] + ([stage.name] if staging else []))
    return action(b"", temporary), action(temporary, permanent)


def _exclude_step(repo, action, stage, downgrade=False):
    args = action["args"]
    path = repo.exclude
    data, state = records.read(path)
    current = _match(action, state or {}, path)
    old = base64.b64decode(args["old" if current == "before" else "new"], validate=True)
    new = base64.b64decode(args["new" if current == "before" else "old"], validate=True)
    prefix = (data or b"").removesuffix(old)
    base = args["base"]
    if (prefix + old != (data or b"") or (base and digest(prefix) != base["sha256"])
            or not base and prefix or type(args["staging"]) is not bool):
        raise ValueError(f"changed exclude prefix: {path}")
    first, last = _exclude_actions(stage, prefix, base, args["staging"], action["after"]["mtime"], downgrade)
    if action not in first + last:
        raise ValueError(f"invalid exclude edit: {path}")
    target = action["after" if current == "before" else "before"]
    return current, lambda: records.replace(path, prefix + new if target else None, state, target)


def _exclusive_rename(source, target):
    # Plain rename(2) can silently replace a newly created empty directory.
    libc = ctypes.CDLL(None, use_errno=True)
    src, dst = os.fsencode(source), os.fsencode(target)
    if sys.platform == "darwin":
        result = libc.renamex_np(src, dst, 4)  # RENAME_EXCL
    elif sys.platform.startswith("linux") and hasattr(libc, "renameat2"):
        result = libc.renameat2(-100, src, -100, dst, 1)  # AT_FDCWD, RENAME_NOREPLACE
    else:
        raise BlockingIOError(f"exclusive rename unavailable: {source}")
    if result:
        error = ctypes.get_errno()
        if error in (errno.EEXIST, errno.ENOTEMPTY):
            raise ValueError(f"rename collision: {target}")
        raise OSError(error, os.strerror(error), str(source))
    sync(source.parent)


def _rename(old, new, fingerprint):
    return {"kind": "project.rename", "args": {"src": str(old), "dst": str(new)},
            "before": {str(old): fingerprint, str(new): None},
            "after": {str(old): None, str(new): fingerprint}}


def _fingerprint(meta, paths=()):
    return dict(identity(meta), contents=git.tree_hash(meta, paths))


def plan(root: Path, *, stage: Path, downgrade=False, preserve_branches=()) -> list:
    """Read-only discovery. Resume a saved journal before attempting new discovery."""
    meta = _metadata(root)
    _stage(root, stage)
    if any(p.name.casefold() == stage.name.casefold() for p in root.iterdir()):
        raise ValueError(f"stage already exists: {stage}")
    old, new = root / ".claudex", root / ".director"
    if downgrade:
        old, new = new, old
    repo = git.discover(root)
    paths, moves, returns, branches = set(), [], [], []
    if repo:
        paths, moves, returns, branches = repo.plan(meta, stage, downgrade=downgrade,
                                                   preserve_branches=preserve_branches)
    if not exists(meta):
        return []
    work = meta / "worktrees"
    if exists(work) and set(work.iterdir()) != paths:
        raise ValueError(f"unregistered worktree under {work}")
    edits = records.plan(meta, target=new.name)
    rename = _rename(old, new, _fingerprint(meta, paths))
    if meta == new:
        if repo:
            repo.ignored([new.name])
        return []
    begin, end = [], []
    if repo:
        data, state = records.read(repo.exclude)
        if not exists(repo.exclude.parent):
            begin.append(_directory("info", repo.exclude.parent, True))
        first, last = _exclude_actions(stage, data, state or {}, bool(moves), time.time_ns(), downgrade)
        begin.extend(first)
        end.extend(last)
        if moves:
            begin.append(_directory("stage", stage, True))
            end.insert(0, _directory("stage", stage, False))
    actions = begin + moves + [rename] + returns + branches + edits + end
    for action in actions:
        action["args"]["git"] = repo.identity if repo else None
    return actions


class Adapter:
    """The journal runner supplies check() before each forward or inverse mutation."""

    def __init__(self, root: Path, *, downgrade=False):
        self.root = root
        self.downgrade = downgrade

    def _step(self, action):
        root = self.root
        if (not isinstance(action, dict) or set(action) != {"kind", "args", "before", "after"}
                or not all(isinstance(action[k], dict) for k in ("args", "before", "after"))):
            raise ValueError(f"invalid project action under {root}")
        meta = _metadata(root)
        repo = git.discover(root)
        args = dict(action["args"])
        if args.pop("git") != (repo.identity if repo else None):
            raise ValueError(f"Git directory changed: {root}")
        action = dict(action, args=args)
        kind = action["kind"]
        old, new = root / ".claudex", root / ".director"
        if self.downgrade:
            old, new = new, old
        if kind == "project.rename":
            if repo:
                repo.inventory()
                repo.untracked()
                repo.ignored([old.name, new.name])
                if any(path.is_relative_to(meta) for path in repo.trees):
                    raise ValueError(f"worktree still registered under {meta}")
            if exists(meta / "worktrees") and any((meta / "worktrees").iterdir()):
                raise ValueError(f"unstaged worktrees under {meta}")
            if action != _rename(old, new, _fingerprint(meta)):
                raise ValueError(f"changed metadata: {meta}")
            target = new if meta == old else old

            return ("before" if meta == old else "after"), lambda: _exclusive_rename(meta, target)
        if kind == "project.record":
            return records.inspect(root, action, source=old.name, target=new.name)
        if repo:
            if kind == "project.info":
                return _directory_step(action, repo.exclude.parent)
            if kind == "project.stage":
                return _directory_step(action, _stage(root, Path(args["path"])))
            if kind == "project.exclude":
                return _exclude_step(repo, action, _stage(root, Path(args["stage"])), self.downgrade)
            if kind == "project.branch" and set(args) == {"slug"}:
                return repo.branch(action, self.downgrade)
            if kind == "project.move" and set(args) == {"src", "dst", "slug"}:
                parent = Path(args["src"]).parent
                stage = Path(args["dst"]).parent if parent == old / "worktrees" else parent
                return repo.move(action, _stage(root, stage), self.downgrade)
        raise ValueError(f"unsupported migration operation under {root}")

    def inspect(self, action: dict) -> str:
        try:
            return self._step(action)[0]
        except (ValueError, KeyError, TypeError, FileNotFoundError, NotADirectoryError):
            return "conflict"

    def apply(self, action: dict, *, reverse: bool) -> None:
        try:
            state, execute = self._step(action)
        except (KeyError, TypeError, FileNotFoundError, NotADirectoryError) as exc:
            raise ValueError(f"invalid project action under {self.root}") from exc
        expected, target = ("after", "before") if reverse else ("before", "after")
        if type(reverse) is not bool or state != expected:
            raise ValueError(f"unexpected migration state under {self.root}")
        execute()
        if self.inspect(action) != target:
            raise ValueError(f"could not verify {action['kind']} under {self.root}")
