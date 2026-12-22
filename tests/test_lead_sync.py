"""Private per-terminal playbook stamps, with no Herdr or agent process."""
import hashlib
import json
import os
import stat
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

BIN = Path(__file__).resolve().parents[1] / "mods/director/bin"


@pytest.fixture
def app(tmp_path):
    home = tmp_path / "app's home"
    data = home / "data/director"
    data.mkdir(parents=True)
    path = home / "mods/director/lead/LEAD.md"
    path.parent.mkdir(parents=True)
    path.write_bytes(b"first\r\n")
    (data / "install.json").write_text('{"version":"0.1.20"}')

    def invoke(*args, tool="dev", terminal="t1", code=0):
        result = subprocess.run([sys.executable, BIN / ("director-" + tool), *args],
                                env={**os.environ, "HERDR_APP_HOME": str(home), "HC_TERMINAL_ID": terminal},
                                cwd=tmp_path, capture_output=True, text=True, check=False)
        assert result.returncode == code, (result.stderr, result.stdout)
        return result

    def mod(action, *args, **kwargs):
        return invoke("_lead", action, data, tmp_path, "codex", *args, **kwargs)

    return invoke, mod, path, data


def test_wrapper_stamp_tracks_resume_fallback_and_replacement(app):
    _, mod, _, data = app

    def entry():
        return json.loads((data / "leads.json").read_text())["t1"]

    mod("resume", "--wrapper", "resume:mise run lead")
    assert entry()["wrapper"] == "resume:mise run lead" and entry()["launcher_pid"] == os.getpid()
    mod("start", "--wrapper", "playbook:mise run lead")
    mod("observe", "t1", "1")
    assert entry()["wrapper"] == "playbook:mise run lead"
    mod("end")
    mod("start")
    assert "wrapper" not in entry()


def test_registration_ack_and_installed_bytes(app):
    cli, mod, path, data = app
    registry = data / "leads.json"
    assert not mod("start").stdout
    entry = json.loads(registry.read_text())["t1"]
    assert entry["engine"] == "codex" and entry["project"] == str(path.parents[4])
    assert entry["playbook"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert entry["started_at"] > 10**12 and entry["acked_at"] is entry["notified"] is None
    assert json.loads(mod("observe", "t1", "1").stdout)["acked_at"] is None
    assert stat.S_IMODE(registry.stat().st_mode) == 0o600
    (data / "install.json").write_text('{"version":"0.1.26"}')
    before = cli("lead-sync")
    assert "current" in before.stdout and not before.stderr
    assert all(v in before.stdout for v in ("0.1.20", "0.1.26", str(path)))
    path.write_text("second")
    result = cli("lead-sync", "--json", code=1)
    assert json.loads(result.stdout)["current"] is False
    assert len(result.stderr.splitlines()) == 1
    with registry.open() as old:
        ack = json.loads(cli("lead-sync", "--ack", "--json").stdout)
        assert json.load(old)["t1"] == entry  # replacement, not truncation
    assert ack["current"] and ack["version"] == "0.1.26"
    saved = json.loads(registry.read_text())["t1"]
    assert saved["playbook"] == hashlib.sha256(b"second").hexdigest()
    assert saved["acked_at"] >= saved["started_at"] == entry["started_at"]
    assert not cli("lead-sync").stderr
    path.write_text("same version, new playbook")
    assert "outdated" in cli("lead-sync", code=1).stdout


@pytest.mark.parametrize("tool,args,code", [
    ("dev", ("integration", "--json"), 0), ("ticket", ("list", "--json"), 0),
    ("dev", ("--help",), 0), ("ticket", ("--bad-option",), 2),
])
def test_one_warning_without_changing_normal_output(app, tool, args, code):
    cli, mod, path, data = app
    mod("start")
    path.write_text("updated")
    (data / "install.json").write_text('{"version":"0.1.26"}')
    expected = (f"Director: this lead read an older playbook (v0.1.20 → v0.1.26). Re-read {path} "
                "in full now, then run `director-dev lead-sync --ack` and `director-dev context`.\n")

    def run(terminal):
        return cli(*args, terminal=terminal, tool=tool, code=code)

    shell, dev, lead = run(""), run("t8"), run("t1")
    assert lead.stdout == dev.stdout == shell.stdout
    assert dev.stderr == shell.stderr
    assert lead.stderr == expected + shell.stderr
    mod("observe", "t1", "1")
    assert run("t1").stderr == lead.stderr  # cached
    cli("lead-sync", "--ack")
    assert run("t1").stderr == shell.stderr
    (data / "leads.json").write_text("{")
    assert run("t1").stderr == shell.stderr


def test_link_version_changes_even_with_cached_warning(app, tmp_path):
    cli, mod, path, data = app
    (data / "install.json").write_text(json.dumps({"mode": "link", "source": str(tmp_path), "version": "0.1.20"}))
    version = tmp_path / "VERSION"
    version.write_text("0.1.28\n")
    mod("start")
    path.write_text("new playbook")
    mod("observe", "t1", "1")
    assert "v0.1.28, changed since" in cli("integration").stderr
    version.write_text("0.1.35\n")
    assert "v0.1.28 → v0.1.35" in cli("integration").stderr
    assert "v0.1.28 → v0.1.35" in cli("list", tool="ticket").stderr
    version.write_bytes(b"\xff")
    assert "v0.1.28 → v0.1.20" in cli("integration").stderr


def test_same_version_warning_identifies_a_changed_copy(app):
    cli, mod, path, data = app
    (data / "install.json").write_text('{"version":"0.1.28"}')
    mod("start")
    cli("lead-sync", "--ack")
    path.write_text("changed without a release")
    expected = ("Director: this lead read an older copy of the playbook (v0.1.28, changed since). "
                f"Re-read {path} in full now, then run `director-dev lead-sync --ack` and `director-dev context`.\n")
    assert cli("integration").stderr == expected
    assert cli("list", tool="ticket").stderr == expected
    cli("lead-sync", "--ack")
    assert not cli("integration").stderr


def test_unknown_legacy_leads_and_missing_files(app):
    cli, mod, path, data = app
    for terminal in ("", "t9"):
        unknown = cli("lead-sync", "--ack", "--json", terminal=terminal, code=2)
        assert not unknown.stderr and not json.loads(unknown.stdout)["known"]
    assert not (data / "leads.json").exists()
    legacy = data / "lead/LEAD.md"
    legacy.parent.mkdir()
    path.rename(legacy)
    (data / "install.json").unlink()
    state = json.loads(mod("observe", "t1", "123").stdout)
    assert state["known"] and not state["current"] and state["playbook"] is state["version"] is None
    assert state["path"] == str(legacy)
    assert str(legacy) in cli("name", "a").stderr
    cli("lead-sync", "--ack")
    assert json.loads(mod("observe", "t1", "123").stdout)["current"]
    assert not json.loads(mod("observe", "t1", "124").stdout)["current"]  # address reused
    legacy.unlink()
    assert not json.loads(cli("lead-sync", "--ack", "--json", code=1).stdout)["current"]
    assert json.loads((data / "leads.json").read_text())["t1"]["acked_at"] is None


def test_resume_does_not_acknowledge_a_new_playbook(app):
    cli, mod, path, data = app
    mod("resume")
    assert not json.loads(cli("lead-sync", "--json", code=1).stdout)["current"]
    mod("start")
    ack = json.loads(cli("lead-sync", "--ack", "--json").stdout)
    mod("resume")
    assert "current" in cli("lead-sync").stdout
    assert json.loads(mod("observe", "t1", "1").stdout)["acked_at"] == ack["acked_at"] > 0
    path.write_text("new")
    for _ in range(2):
        mod("end")
        assert not cli("lead-sync", code=2).stderr
        assert not cli("list", "--json", tool="ticket").stderr
        mod("resume")
        result = json.loads(cli("lead-sync", "--json", code=1).stdout)
        assert result["playbook"] == hashlib.sha256(b"first\r\n").hexdigest()
        assert result["current_playbook"] == hashlib.sha256(b"new").hexdigest()
    mod("start")  # fallback when the engine refuses to resume
    assert not cli("lead-sync").stderr
    assert "resumed_from" not in json.loads((data / "leads.json").read_text())["t1"]


@pytest.mark.parametrize("changed", ["engine", "project"])
def test_resume_cannot_inherit_another_leads_read_stamp(app, changed, monkeypatch):
    monkeypatch.delenv("CLAUDE_CONFIG_DIR", raising=False)
    cli, mod, _, data = app
    mod("start")
    cli("lead-sync", "--ack")
    project = data.parents[2]
    cli("_lead", "resume", data, project / "other" if changed == "project" else project,
        "claude" if changed == "engine" else "codex")
    state = json.loads(cli("lead-sync", "--json", code=1).stdout)
    assert state["known"] and not state["current"]
    assert state["acked_at"] is state["playbook"] is state["version"] is None


def test_concurrent_leads_and_late_delivery(app):
    cli, mod, path, data = app
    terminals = [f"t{i}" for i in range(1, 7)]
    with ThreadPoolExecutor(6) as workers:
        list(workers.map(lambda t: mod("start", terminal=t), terminals))
    path.write_text("new")
    prior = json.loads(mod("observe", "t1", "1").stdout)
    delivered = ("notified", "t1", "1", prior["current_playbook"], str(prior["started_at"]))
    with ThreadPoolExecutor(2) as workers:
        ack = workers.submit(cli, "lead-sync", "--ack")
        mod(*delivered)
        ack.result()
    records = json.loads((data / "leads.json").read_text())
    assert sorted(records) == terminals
    assert records["t1"]["notified_at"] and records["t1"]["acked_at"]
    assert records["t1"]["notified"] == records["t1"]["playbook"] == prior["current_playbook"]
    assert not records["t2"]["notified"] and not records["t2"]["acked_at"]
    mod("start")
    assert not json.loads(mod(*delivered).stdout)["notified"]
