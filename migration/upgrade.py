#!/usr/bin/env python3
"""Preparation release. Keep a runnable copy outside the checkout and either mod tree."""
import argparse
import fcntl
import os
from pathlib import Path
import runpy
import shlex
import stat
import subprocess
import sys
import tempfile

from home import _rename, journal
import recovery

HERE = Path(__file__).resolve().parent
SOURCE = HERE.parent
STAGED = HERE.name.startswith("retry-") and SOURCE.name == ".director-migration"
UPDATER = HERE / "updater" if STAGED else SOURCE / "mods/director/bin/director-update"
journal.owned(UPDATER)
api = runpy.run_path(str(UPDATER))


def private(path):
    if not os.path.lexists(path):
        path.mkdir(mode=0o700)
        journal.sync_directory(path.parent)
    if stat.S_IMODE(journal.owned(path, directory=True).st_mode) != 0o700:
        raise ValueError(f"Unsafe recovery directory: {path}")


def freeze_helper(home, source, target):
    """Can also run under *only* a legacy lock. No writes in either installation."""
    data = home / "data"
    root = data / ".director-migration"
    journal.owned(data, directory=True)
    private(root)
    request = dict(version=1, home=str(home), identity=journal.identity(home),
                   source=str(source), target=target)
    files = {name: HERE / name for name in (
        "upgrade.py", "recovery.py", "home/__init__.py", "home/journal.py", "home/drain.py", "home/herdr.py")}
    files["updater"] = UPDATER
    build = Path(tempfile.mkdtemp(dir=root, prefix=".stage-"))
    (build / "home").mkdir(mode=0o700)
    for name, path in files.items():
        journal.owned(path)
        journal.atomic_write(build / name, path.read_bytes(), 0o400, lambda: None)
    journal.atomic_write(build / "request.json", journal.encode(request), 0o600, lambda: None)
    retry = build.with_name("retry-" + build.name[7:])
    _rename(build, retry)
    return retry / "upgrade.py"


def stage(home, target):
    retry = freeze_helper(home, SOURCE, target)
    command = shlex.join(["python3", "-B", str(retry)])
    raise ValueError(f"Maintenance required. Let the updater exit and finish all sessions. "
                     f"Run {command} --plan then {command} --resume. "
                     "An older pull may already have disconnected linked tools.")


def installer(action, raw_home, flags, *, guard):
    home = Path(raw_home).absolute()
    data = home / "data/claudex"
    if SOURCE in data.resolve().parents:
        raise ValueError(f"{data} overlaps this checkout")
    if data.parent.is_symlink() or data.is_symlink() or (data / "install.json").is_symlink():
        raise ValueError(f"Unsafe installation path: {data}")
    if os.path.lexists(data.parent / "director"):
        raise ValueError(f"Director data already exists. Check both installations in {data.parent}")
    legacy = os.getenv("_DIRECTOR_LOCK_FD") and not os.getenv("_DIRECTOR_GATE_FD")
    if legacy:
        if not os.path.samestat(os.fstat(int(os.environ["_DIRECTOR_LOCK_FD"])), (data / "install.lock").lstat()):
            raise ValueError("Wrong installation lock")
        if (SOURCE / "mods/director/mod.json").is_file() or not (SOURCE / "mods/claudex/mod.json").is_file():
            stage(home, None)
        command = shlex.join([str(SOURCE / "install.sh"), *flags])
        raise ValueError(f"Older updater holds the installation lock. After it exits, run {command}")
    gate, lock = api["installation_locks"](data, inherit=True, maintenance=action == "rollback")
    manifest = data / "install.json"
    if action == "install" and manifest.exists():
        # Both generations still use this data directory during the source move.
        # A dangling link is also evidence of a skipped preparation release.
        files = api["read_json"](manifest).get("files") or []
        if os.path.lexists(home / "mods/claudex") or any(
                isinstance(entry, dict) and entry.get("label") == "mods/claudex" for entry in files):
            stage(home, None)
    if guard:
        return
    for fd, key in ((gate, "_DIRECTOR_GATE_FD"), (lock, "_DIRECTOR_LOCK_FD")):
        os.set_inheritable(fd, True)
        os.environ[key] = str(fd)
    os.execvp("bash", ["bash", str(SOURCE / "install.sh"), *flags])


def main():
    if sys.argv[1:2] in (["--installer"], ["--guard"]):
        installer(sys.argv[2], sys.argv[3], sys.argv[4:], guard=sys.argv[1] == "--guard")
        return
    parser = argparse.ArgumentParser(description=__doc__)
    modes = parser.add_mutually_exclusive_group(required=True)
    for mode in ("plan", "resume", "rollback"):
        modes.add_argument("--" + mode, action="store_true")
    modes.add_argument("--stage", help=argparse.SUPPRESS)
    parser.add_argument("--home", type=Path)
    args = parser.parse_args()
    request = {}
    if STAGED:
        request = recovery.read_record(HERE / "request.json")
    home = (args.home or Path(request.get("home") or os.getenv("HERDR_APP_HOME") or
                              Path.home() / ".config/herdr-app")).absolute()
    if request and (str(home) != request["home"] or journal.identity(home) != request["identity"]):
        raise ValueError("Recovery helper belongs to another home")
    os.environ["HERDR_APP_HOME"] = str(home)
    for key in list(os.environ):
        if key.startswith("GIT_") and key not in ("GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", "GIT_ALLOW_PROTOCOL"):
            os.environ.pop(key)
    data = home / "data/claudex"
    root = data.parent / ".director-migration"
    journal.owned(data, directory=True)
    if os.path.lexists(data.parent / "director"):
        raise ValueError("Both installation directories exist")
    if not args.plan:
        api["installation_locks"](data, inherit=True, maintenance=True)
        fd = os.open(data, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        fcntl.flock(fd, fcntl.LOCK_EX)
        if not os.path.samestat(os.fstat(fd), journal.owned(data, directory=True)):
            raise ValueError("Installation changed while waiting for locks")
        private(root)
    if args.stage:
        stage(home, args.stage)

    def retry(source, target):
        return HERE / "upgrade.py" if STAGED else freeze_helper(home, source, target)

    recovery.prepare(home, api, request, retry, plan=args.plan, rollback=args.rollback)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, RuntimeError, TypeError, KeyError, subprocess.TimeoutExpired) as error:
        sys.exit(f"Director: {error}")
