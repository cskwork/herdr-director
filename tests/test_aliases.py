"""Both public names run the same code, with isolated settings and no Herdr connection."""
import os
from pathlib import Path
import subprocess

import pytest

BIN = Path(__file__).parents[1] / "mods/claudex/bin"


def run(home, name, *args, **overrides):
    env = dict(HOME=str(home), HERDR_APP_HOME=str(home / "app"), PATH=os.environ["PATH"], **overrides)
    return subprocess.run([BIN / name, *args], env=env, cwd=home, input="{}", text=True,
                          capture_output=True, timeout=10)


@pytest.mark.parametrize("tool", ["accounts", "dev", "open", "restart-lead", "status", "statusline", "ticket",
                                  "update", "watch"])
def test_help_and_exit_codes(tmp_path, tool):
    for flag, code in [("--help", 0), ("--invalid", 2)]:
        results = [run(tmp_path, prefix + tool, flag) for prefix in ("director-", "claudex-")]
        assert [r.returncode for r in results] == [code, code]
        for field in ("stdout", "stderr"):
            a, b = [getattr(r, field).replace("director-" + tool, "claudex-" + tool) for r in results]
            assert a.split() == b.split()


@pytest.mark.parametrize("args", [("ticket", "list", "--json"), ("dev", "decisions", "--json"),
                                  ("dev", "name", "t-100"), ("accounts",), ("update", "changelog")])
def test_same_data_and_output(tmp_path, args):
    results = [run(tmp_path, prefix + args[0], *args[1:]) for prefix in ("director-", "claudex-")]
    assert all(r.returncode == 0 for r in results)
    assert results[0].stdout == results[1].stdout and results[0].stderr == results[1].stderr


def test_statusline_alias_empty_conflict_and_self_reference(tmp_path):
    def line(**env):
        return run(tmp_path, "director-statusline", **env)
    assert line(DIRECTOR_USER_STATUSLINE="echo new").stdout.strip() == "new"
    assert line(DIRECTOR_USER_STATUSLINE="", CLAUDEX_USER_STATUSLINE="").stderr == ""
    r = line(DIRECTOR_USER_STATUSLINE="echo secret", CLAUDEX_USER_STATUSLINE="")
    assert r.stdout.strip() == "Claude" and r.stderr.count("Warning:") == 1 and "secret" not in r.stderr
    for cmd in ("director-statusline", "claudex-statusline"):
        assert line(DIRECTOR_USER_STATUSLINE=f"echo {cmd}").stdout.strip() == "Claude"


def test_debug_conflict_preserves_stdout(tmp_path):
    r = run(tmp_path, "director-ticket", "list", "--json", DIRECTOR_DEBUG="1", CLAUDEX_DEBUG="")
    assert r.returncode == 0 and r.stderr.count("Warning:") == 1 and r.stdout.strip() == "[]"
