"""Run the documented bootstrap before a real linked clone has the new installer."""
import json
import subprocess

from test_upgrade import failed, helper, preparation, publish


BOOTSTRAP = "git fetch && python3 -I <(git show '@{u}:migration/guide.py')"


def run(lab, command=BOOTSTRAP, *, answer="y", success=True):
    proc = subprocess.run(["bash", "-c", command], input=answer + "\n", cwd=lab.source,
                          env=lab.env, text=True, capture_output=True, timeout=60)
    assert (proc.returncode == 0) == success, (proc.stdout, proc.stderr)
    assert "Traceback" not in proc.stderr, proc.stderr
    return proc.stdout + proc.stderr


def test_before_pull_busy_decline_confirm_and_rollback(lab):
    old = lab.install("link")
    target = publish(lab, rename=True)
    state = lab.app / "data/.director-migration"
    original = lab.inventory(lab.data)
    terminals = lab.core / "terminals.json"
    terminals.write_text(json.dumps([dict(address="t9", state="live", cwd=str(lab.work),
        labels={"claudex.project": str(lab.root), "claudex.role": "dev"}, status={"state": "working"})]))
    blocked = run(lab, success=False)
    assert "t9 (dev, working)" in blocked and "(y/N)" not in blocked and BOOTSTRAP in blocked
    terminals.write_text("[]")
    session = lab.env.pop("HC_SESSION")
    for choice in ("", "no"):
        out = run(lab, answer=session + "\n" + choice)
        assert target in out and '"mode": "link"' in out and "(y/N)" in out and "Cancelled" in out
        assert lab.git("rev-parse", "HEAD", cwd=lab.source).startswith(old["commit"])
        assert lab.inventory(lab.data) == original and not state.exists()
    lab.env["HC_SESSION"] = session
    assert "Director installed" in run(lab)
    assert lab.git("rev-parse", "HEAD", cwd=lab.source) == target
    assert (lab.tools / "director-ticket").is_symlink()
    assert not lab.data.exists()
    assert "already migrated" in run(lab, "./install.sh --upgrade")
    lab.run("./install.sh", "--rollback", cwd=lab.source)
    assert lab.data.exists() and (lab.tools / "claudex-ticket").is_file()


def test_after_pull_conflict_prints_working_recovery_commands(lab):
    lab.install("copy")
    publish(lab, rename=True)
    lab.git("pull", "--ff-only", cwd=lab.source)
    foreign = lab.app / "mods/director"
    foreign.mkdir()
    out = run(lab, "./install.sh --upgrade", success=False)
    assert "Occupied migration destination" in out
    resume = out.split("Resume with\n  ")[1].splitlines()[0]
    rollback = out.split("Or roll back with\n  ")[1].splitlines()[0]
    assert "--resume" in resume and "--migrate" in resume and "--rollback" in rollback
    assert lab.data.exists() and foreign.is_dir()
    assert "Preparation reversed" in run(lab, rollback)
    out = run(lab, "./install.sh --upgrade", success=False)
    resume = out.split("Resume with\n  ")[1].splitlines()[0]
    foreign.rmdir()
    assert "Director installed" in run(lab, resume)
    assert not lab.data.exists() and (lab.tools / "director-dev").is_file()


def test_guide_recovers_an_older_preparation_without_session_flag(lab):
    preparation(lab)
    publish(lab, rename=True)
    assert "Maintenance required" in failed(lab, lab.tools / "director-update", "apply")
    retry = helper(lab)
    assert not retry.with_name("switch.py").exists()
    lab.run("python3", "-B", retry, "--resume")
    out = run(lab, "./install.sh --upgrade", success=False)
    resume = out.split("Resume with\n  ")[1].splitlines()[0]
    del lab.env["HERDR_APP_HOME"]
    del lab.env["HC_SESSION"]
    assert "Director installed" in run(lab, resume)
    assert (lab.tools / "director-dev").is_file() and not lab.data.exists()
