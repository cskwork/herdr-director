"""Interactive entry point. Also runs from git show before the first pull."""
import argparse
import json
import os
from pathlib import Path
import shlex
import stat
import subprocess
import sys
import tempfile


def git(*args):
    return subprocess.check_output(["git", *args], text=True, stdin=subprocess.DEVNULL).strip()


def recovery_commands(home, source, session):
    """Report a pinned retry even if the checkout still contains the old installer."""
    state = home / "data/.director-migration"
    marker = state / "active"
    if not os.path.lexists(marker):
        return False
    info = marker.lstat()
    if (marker.resolve() != marker or not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
            or info.st_nlink != 1 or stat.S_IMODE(info.st_mode) != 0o600):
        raise ValueError(f"Unsafe recovery record at {marker}")
    record = json.loads(marker.read_bytes())
    retry = Path(record["retry"])
    if (retry.resolve() != retry or not retry.is_file() or retry.parent.parent != state
            or not retry.parent.name.startswith("retry-") or retry.name != "upgrade.py"
            or record["source"] != str(source)):
        raise ValueError(f"Check the original installation and private recovery record at {marker}")
    env = ["env", f"HERDR_APP_HOME={home}", f"HC_SESSION={session}"]
    cmd = [*env, "python3", "-B", str(retry)]
    flags = ["--session", session]
    start = "cd " + shlex.quote(str(source)) + " && "
    # The preparation release only understands HC_SESSION and cannot undo
    # activation. Once advanced, its checkout has the complete installer.
    full = retry.with_name("switch.py").is_file()
    install = [*env, "./install.sh"]
    resume = start
    if full or git("rev-parse", "HEAD") != record["target"]:
        resume += shlex.join(cmd + ["--resume"] + (flags if full else [])) + " && "
        rollback = start + shlex.join(cmd + ["--rollback"] + (flags if full else []))
    else:
        rollback = start + shlex.join(install + ["--rollback"])
    resume += shlex.join(install + ["--migrate"] + flags)
    print(f"Resume with\n  {resume}\nOr roll back with\n  {rollback}", file=sys.stderr)
    return True


def guide(home, source, session, fetch):
    if recovery_commands(home, source, session):
        return 1
    if (home / "data/.director-migration/current").exists():
        print("Director is already migrated. Reopen Herdr.")
        return
    if fetch:
        subprocess.run(["git", "fetch"], check=True)
    target = git("rev-parse", "--verify", "@{upstream}^{commit}")
    print(f"Director target {target}\nInstallation {source}\nHerdr home {home}\nLocal session {session}", flush=True)
    with tempfile.TemporaryDirectory(prefix="director-upgrade-") as tmp:
        # Keep the running helper outside the linked checkout until the switch finishes.
        tree = subprocess.check_output(["git", "archive", target, "migration", "mods/director/bin/director-update"])
        subprocess.run(["tar", "-xf", "-", "-C", tmp], input=tree, check=True)
        helper = [sys.executable, "-B", str(Path(tmp).resolve() / "migration/upgrade.py")]
        flags = ["--target", target, "--source", str(source), "--session", session]
        subprocess.run(helper + ["--plan", *flags], check=True)
        print("Save drafts and handoff, finish agents and stop all other writers using this home or cache.")
        if input("Advance this clone and migrate the installation? (y/N) ").strip().lower() not in ("y", "yes"):
            print("Cancelled. The checkout and installation are unchanged.")
            return
        subprocess.run(helper + ["--resume", *flags], check=True)
        if git("rev-parse", "HEAD") != target or git("status", "--porcelain", "--untracked-files=no"):
            raise ValueError("The reviewed checkout changed before activation.")
        subprocess.run(["./install.sh", "--migrate", "--session", session], check=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", default=os.environ.get("HC_SESSION"))
    parser.add_argument("--fetch", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if os.getenv("HC_TERMINAL_ID") or os.getenv("HC_TERMINAL_SOCKET"):
        sys.exit("Use an external shell after closing Herdr. Keep its local core running.")
    source = Path.cwd()
    home = Path(os.environ.get("HERDR_APP_HOME") or Path.home() / ".config/herdr-app").absolute()
    session = args.session
    try:
        if not session:
            session = input("Local HC_SESSION of the closed Herdr window: ").strip()
        if not session:
            raise ValueError("An explicit local session is required.")
        if Path(git("rev-parse", "--show-toplevel")) != source:
            raise ValueError("Run from the root of the installation clone.")
        return guide(home, source, session, args.fetch)
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, KeyboardInterrupt, EOFError) as error:
        if not isinstance(error, subprocess.CalledProcessError):
            print(f"Director upgrade stopped. {error}", file=sys.stderr)
        try:
            if session and recovery_commands(home, source, session):
                return 1
        except (OSError, ValueError, KeyError, TypeError) as problem:
            print(f"Cannot verify the recovery record. {problem}", file=sys.stderr)
            return 1
        print("No active transaction. Retry from the installation clone with", file=sys.stderr)
        print("  git fetch && python3 -I <(git show '@{u}:migration/guide.py')"
              + (" --session " + shlex.quote(session) if session else ""), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
