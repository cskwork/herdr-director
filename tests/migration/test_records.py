"""Path-bearing project records and review identity, independent of home migration."""
import hashlib
import json
import shutil

import pytest

from migration import project


@pytest.fixture
def folder(lab):
    root = lab.base / "plain project"
    meta = root / ".claudex"
    shutil.copytree(lab.meta, meta, ignore=shutil.ignore_patterns("worktrees"))
    for path in (meta / "tickets.json", meta / "runs/trace/report.json"):
        path.write_text(path.read_text().replace(str(lab.root), str(root)))
    return root


def plan(root):
    return project.plan(root, stage=root / ".director-stage-test")


def token(meta):
    ticket = json.loads((meta / "tickets.json").read_bytes())["tickets"][0]
    run = meta / "runs/trace"
    report = json.loads((run / "report.json").read_bytes())
    return hashlib.sha256(json.dumps([ticket, report, (run / "audit notes.md").read_text()],
                                     sort_keys=True).encode()).hexdigest()


def test_review_and_exact_undo(lab, folder):
    old, new = folder / ".claudex", folder / ".director"
    run = old / "runs/trace"
    report = run / "report.json"
    manifest = json.loads(report.read_bytes())
    manifest.update(plan=manifest["report"], log=str(run / "log.txt"), summary=manifest["report"],
                    checks=[{"output": manifest["report"]}])
    report.write_text(json.dumps(manifest, indent=4).replace("/", "\\/") + "\r\n")
    original = lab.inventory(old)
    times = {p: (old / p).stat().st_mtime_ns for p in original if (old / p).is_file()}
    tickets = json.loads((old / "tickets.json").read_bytes())
    before = token(old)
    ops = plan(folder)
    assert "Export format" not in json.dumps(ops)
    adapter = project.Adapter(folder)
    for action in ops:
        adapter.apply(action, reverse=False)
    result = json.loads((new / "runs/trace/report.json").read_bytes())
    for key in ("plan", "report", "log"):
        manifest[key] = manifest[key].replace(str(old), str(new))
    assert result == manifest
    tickets["tickets"][0]["investigation_report"] = result["report"]
    assert json.loads((new / "tickets.json").read_bytes()) == tickets
    assert token(new) != before
    assert all((new / p).stat().st_mtime_ns == t for p, t in times.items())
    assert plan(folder) == []
    for action in reversed(ops):
        adapter.apply(action, reverse=True)
    assert token(old) == before
    assert lab.inventory(old) == original


@pytest.mark.parametrize("case", ["escape", "wrong", "missing", "symlink", "runlink", "manifestlink",
                                  "empty", "wrongtype", "mismatch", "log", "duplicate"])
def test_reject_unsafe_record(folder, case):
    meta = folder / ".claudex"
    run = meta / "runs/trace"
    evidence = run / "audit notes.md"
    path = run / "report.json"
    manifest = json.loads(path.read_bytes())
    if case == "escape":
        manifest["report"] = str(run / "../trace/audit notes.md")
    if case == "wrong":
        manifest["report"] = str(meta / "memory.md")
    if case == "missing":
        evidence.unlink()
    if case == "symlink":
        evidence.unlink()
        evidence.symlink_to(meta / "memory.md")
    if case == "runlink":
        run.rename(folder / "external")
        run.symlink_to(folder / "external")
    if case == "manifestlink":
        path.rename(folder / "untrusted")
        path.symlink_to(folder / "untrusted")
    if case == "empty":
        evidence.write_bytes(b"")
    if case == "wrongtype":
        manifest["report"] = 42
    if case == "mismatch":
        manifest["report"] = str(run / "brief.md")
    if case == "log":
        manifest["log"] = str(folder / "foreign")
    if case == "duplicate":
        path.write_text('{"report":"x","report":"y"}')
    elif case not in ("runlink", "manifestlink"):
        path.write_text(json.dumps(manifest))
    with pytest.raises(ValueError):
        plan(folder)


def test_late_changes_and_tampered_action(folder):
    rename, report, tickets = plan(folder)
    adapter = project.Adapter(folder)
    adapter.apply(rename, reverse=False)
    adapter.apply(report, reverse=False)
    invalid = dict(tickets, args=dict(tickets["args"], file="../other"))
    assert adapter.inspect(invalid) == "conflict"
    evidence = folder / ".director/runs/trace/audit notes.md"
    evidence.write_text("changed after plan")
    for step, reverse in ((tickets, False), (report, True)):
        assert adapter.inspect(step) == "conflict"
        with pytest.raises(ValueError):
            adapter.apply(step, reverse=reverse)
    assert evidence.read_text() == "changed after plan"


def test_converted_ticket_keeps_original_evidence(folder):
    meta = folder / ".claudex"
    tickets = meta / "tickets.json"
    data = json.loads(tickets.read_bytes())
    data["tickets"][0].update(kind="change", status="doing", dev="other")
    tickets.write_text(json.dumps(data))
    (meta / "runs/trace/report.json").write_text('{"status":"done"}')
    adapter = project.Adapter(folder)
    for step in plan(folder):
        adapter.apply(step, reverse=False)
    assert plan(folder) == []


def test_bad_counter_and_linked_handoff(folder):
    meta = folder / ".claudex"
    tickets = meta / "tickets.json"
    original = tickets.read_bytes()
    tickets.write_text(json.dumps(dict(json.loads(original), next=2)))
    with pytest.raises(ValueError):
        plan(folder)
    tickets.write_bytes(original)
    (meta / "memory.md").unlink()
    (meta / "memory.md").symlink_to("lead-state.md")
    with pytest.raises(ValueError):
        plan(folder)
