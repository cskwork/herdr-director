"""First use through the installed migration runtime, without a real Herdr session."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import time

import pytest

TICKET = Path(__file__).resolve().parents[2] / "mods/director/bin/director-ticket"


def refused(root, *args):
    result = subprocess.run([TICKET, *args], cwd=root, capture_output=True, text=True, timeout=8)
    assert result.returncode == 1 and not result.stdout
    assert "Traceback" not in result.stderr and "Errno" not in result.stderr
    return result.stderr


def test_gate_contention_and_maintenance(installed_runtime, tmp_path):
    data = installed_runtime / "data"
    with (data / ".director-install.lock").open() as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        assert "maintenance" in refused(tmp_path, "add", "Busy")
    marker = data / ".director-migration/active"
    marker.touch()
    assert "maintenance" in refused(tmp_path, "list")
    marker.unlink()

    fd = os.open(tmp_path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        start = time.monotonic()
        error = refused(tmp_path, "add", "Busy")
        assert "Timed out waiting for the project lock" in error and str(tmp_path.resolve()) in error
        assert time.monotonic() - start >= 1
        assert not (tmp_path / ".director").exists()
        assert not (tmp_path / ".director-migration").exists()
    finally:
        os.close(fd)
    assert subprocess.check_output([TICKET, "add", "Ready"], cwd=tmp_path, text=True) == "T-1\n"


@pytest.mark.parametrize("conflict", ["orphan", "foreign", "tracked"])
def test_new_project_refuses_conflicts(installed_runtime, tmp_path, conflict):
    def git(*args):
        subprocess.run(["git", "-c", "user.name=Test", "-c", "user.email=test@example.org", *args],
                       cwd=tmp_path, capture_output=True, check=True)

    git("init", "-q")
    git("commit", "-qm", "base", "--allow-empty")
    git("branch", "director/fix")
    if conflict == "orphan":
        git("branch", "claudex/other")
        message = "orphan branch claudex/other"
    elif conflict == "foreign":
        (tmp_path / ".git/.director-migration").mkdir()
        message = "Occupied project journal"
    else:
        path = tmp_path / ".director/tickets.json"
        path.parent.mkdir()
        path.write_text("{}")
        git("add", "-f", ".director")
        path.unlink()
        path.parent.rmdir()
        message = "tracked metadata"
    assert message in refused(tmp_path, "add", "Do not create")
    assert not (tmp_path / ".director").exists()


def test_committed_project_still_checks_binding(installed_runtime, tmp_path):
    subprocess.run([TICKET, "add", "Bound"], cwd=tmp_path, capture_output=True, check=True)
    state = installed_runtime / "data/.director-migration"
    entry, = state.glob("generation-*/projects/*")
    record = json.loads(entry.read_bytes())
    record["identity"]["ino"] += 1
    entry.write_text(json.dumps(record))
    assert "Project binding changed" in refused(tmp_path, "list")
