"""Exercise the UI sandbox paths without starting Herdr."""
import os
import subprocess
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/ui-sandbox"


def sandbox_env(folder):
    env = dict(os.environ, CLAUDEX_UI_SANDBOX=str(folder), HC_SESSION="inherited",
               HC_TERMINAL_SOCKET="/inherited/socket", XDG_RUNTIME_DIR="/inherited/run")
    exports = subprocess.check_output([SCRIPT, "env"], env=env, text=True)
    values = subprocess.check_output(["bash", "-c", exports + """
        test -z "${HC_TERMINAL_SOCKET:-}" || exit 1
        printf '%s\\n' "$HOME" "$HERDR_APP_HOME" "$XDG_RUNTIME_DIR" "$HC_SESSION"
    """], env=env, text=True)
    home, app, runtime, session = values.splitlines()
    return Path(home), Path(app), Path(runtime), session


def test_long_sandbox_socket_paths(tmp_path):
    folder = tmp_path / ("long sandbox " + "é" * 60)
    home, app, runtime, session = sandbox_env(folder)
    assert home == folder.resolve() / "userhome"
    assert session != "inherited"
    assert runtime != Path("/inherited/run")
    assert (home, app, runtime, session) == sandbox_env(folder)
    assert runtime != sandbox_env(tmp_path / "other")[2]
    for path in (app / "herdr-app.sock", runtime / "herdr-core" / f"{session}.sock",
                 runtime / "herdr-core" / f"{session}.holder.12345678.sock"):
        assert len(os.fsencode(path)) <= 103
    assert not folder.exists()
    assert not runtime.parent.is_symlink()


def test_stop_only_removes_matching_link(tmp_path):
    folder = tmp_path / "sandbox"
    link = sandbox_env(folder)[2].parent
    env = dict(os.environ, CLAUDEX_UI_SANDBOX=str(folder))
    folder.mkdir()
    link.symlink_to(tmp_path)
    try:
        result = subprocess.run([SCRIPT, "stop"], env=env, capture_output=True, text=True)
        assert result.returncode == 1 and "does not belong" in result.stderr
        assert link.is_symlink() and folder.exists()
        link.unlink()
        link.symlink_to(folder.resolve())
        subprocess.run([SCRIPT, "stop"], env=env, check=True)
        assert not link.is_symlink() and not folder.exists()
    finally:
        link.unlink(missing_ok=True)


def test_director_sandbox_env(tmp_path):
    new, old = tmp_path / "new", tmp_path / "old"
    env = dict(os.environ, DIRECTOR_UI_SANDBOX=str(new), DIRECTOR_CODEX="wrong", DIRECTOR_BIN="/wrong")
    out = subprocess.check_output([SCRIPT, "env"], env=env, text=True)
    assert f"export HOME={new.resolve()}/userhome" in out and "unset DIRECTOR_CODEX" in out
    assert f"export DIRECTOR_BIN={new.resolve()}/bin" in out
    result = subprocess.run([SCRIPT, "env"], capture_output=True, check=True, text=True,
                            env=dict(env, CLAUDEX_UI_SANDBOX=str(old)))
    assert result.stderr.count("Warning:") == 1 and f"export HOME={old.resolve()}/userhome" in result.stdout
