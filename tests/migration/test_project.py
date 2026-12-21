"""Integration with real Git in the isolated lab. The coordinator owns the live gate."""
import json
from pathlib import Path

import pytest

from migration import project


def plan(lab):
    return json.loads(json.dumps(project.plan(lab.root, stage=lab.root / ".director-stage-test")))


def run(lab, steps, *, reverse=False, check):
    adapter = project.Adapter(lab.root)
    for action in reversed(steps) if reverse else steps:
        check()
        assert adapter.inspect(action) == ("after" if reverse else "before"), action
        adapter.apply(action, reverse=reverse)
        assert adapter.inspect(action) == ("before" if reverse else "after"), action


def quiet():
    pass


def test_dirty_roundtrip(lab):
    exclude = lab.root / ".git/info/exclude"
    original = b"# keep\r\n/other/\r\n/.claudex/\r\n*.ignored"
    exclude.write_bytes(original)
    exclude.chmod(0o640)
    (lab.work / "symbolic").symlink_to("new")
    before = lab.git_inventory(lab.work)
    porcelain = lab.git("status", "--porcelain", "--ignored", cwd=lab.work)
    files = lab.inventory(lab.meta)
    identity = lab.meta.stat().st_ino
    ops = plan(lab)
    assert lab.inventory(lab.meta) == files
    assert len([a for a in ops if a["kind"] == "project.move"]) == 4
    run(lab, ops, check=quiet)
    meta = lab.root / ".director"
    work = meta / "worktrees/trace"
    assert meta.stat().st_ino == identity
    after = lab.git_inventory(work)
    assert lab.git("status", "--porcelain", "--ignored", cwd=work) == porcelain
    lab.git("check-ignore", "-q", "--", ".director/lead-state.md")
    for key in ("head", "index", "status"):
        assert after[key] == before[key]
    assert set(after["status"].split("\0")) == {"MM file", "?? new", "?? symbolic", "!! local.ignored", ""}
    assert after["branch"] == "director/trace"
    assert after["refs"] == before["refs"].replace("claudex/", "director/")
    assert after["worktrees"] == before["worktrees"].replace(".claudex/", ".director/").replace(
        "refs/heads/claudex/", "refs/heads/director/")
    migrated = lab.inventory(meta)
    for path, state in files.items():
        if path not in ("tickets.json", "runs/trace/report.json"):
            assert migrated[path] == state
    for slug in ("trace", "dr-beta"):
        path = meta / "worktrees" / slug
        admin = Path(lab.git("rev-parse", "--absolute-git-dir", cwd=path))
        assert (admin / "gitdir").read_text().strip() == str(path / ".git")
    assert exclude.read_bytes() == original + b"\r\n/.director/\r\n"
    assert exclude.stat().st_mode & 0o777 == 0o640
    assert not (lab.root / ".director-stage-test").exists()
    assert plan(lab) == []
    run(lab, ops, reverse=True, check=quiet)
    assert lab.git_inventory(lab.work) == before
    assert lab.git("status", "--porcelain", "--ignored", cwd=lab.work) == porcelain
    assert lab.inventory(lab.meta) == files
    assert exclude.read_bytes() == original
    assert plan(lab) == ops


def test_gate_and_resume_move_intent(lab):
    steps = plan(lab)
    adapter = project.Adapter(lab.root)
    index = next(i for i, a in enumerate(steps) if a["kind"] == "project.move")
    action = steps[index]
    source, dest = (Path(action["args"][k]) for k in ("src", "dst"))
    checks = []

    def live_dev():
        checks.append(True)
        if len(checks) > index:
            raise BlockingIOError("active turn")

    with pytest.raises(BlockingIOError):
        run(lab, steps, check=live_dev)
    assert source.is_dir() and not dest.exists()
    assert adapter.inspect(action) == "before"
    source.rename(dest)  # Git interrupted before updating the admin backlink.
    assert adapter.inspect(action) == "before"
    adapter.apply(action, reverse=False)
    assert adapter.inspect(action) == "after"  # applied, journal still intent
    with pytest.raises(ValueError):
        adapter.apply(action, reverse=False)
    run(lab, steps[index + 1:], check=quiet)
    assert plan(lab) == []
    run(lab, steps[index + 1:], reverse=True, check=quiet)
    dest.rename(source)
    adapter.apply(action, reverse=True)
    run(lab, steps[:index], reverse=True, check=quiet)
    assert plan(lab) == steps


@pytest.mark.parametrize("case", ["leaf", "parent", "case", "config", "directory", "stage", "tracked",
                                  "link", "locked", "backlink", "nested", "submodule", "unregistered", "missing"])
def test_preflight_refuses_collisions_without_mutation(lab, case):
    admin = Path(lab.git("rev-parse", "--absolute-git-dir", cwd=lab.work))
    if case in ("leaf", "parent", "case"):
        lab.git("branch", {"leaf": "director/trace", "parent": "director", "case": "Director/Trace"}[case])
    elif case == "config":
        lab.git("config", "branch.director/trace.description", "keep")
    elif case == "directory":
        (lab.root / ".director").mkdir()
    elif case == "stage":
        (lab.root / ".director-stage-test").mkdir()
    elif case == "tracked":
        lab.git("add", "-f", ".claudex/tickets.json")
    elif case == "link":
        (lab.root / ".director").symlink_to("missing")
    elif case == "locked":
        lab.git("worktree", "lock", lab.work)
    elif case == "backlink":
        (admin / "gitdir").write_text(str(lab.root / "other/.git"))
    elif case == "nested":
        lab.git("init", "-q", lab.work / "nested")
    elif case == "submodule":
        lab.git("update-index", "--add", "--cacheinfo", "160000", lab.git("rev-parse", "HEAD"),
                "module", cwd=lab.work)
    elif case == "unregistered":
        (lab.work.parent / "unknown").mkdir()
    elif case == "missing":
        lab.work.rename(lab.work.parent / "elsewhere")
    files = lab.inventory(lab.meta)
    exclude = (lab.root / ".git/info/exclude").read_bytes()
    with pytest.raises(ValueError):
        plan(lab)
    assert files == lab.inventory(lab.meta)
    assert exclude == (lab.root / ".git/info/exclude").read_bytes()


def test_detached_custom_and_unchecked_out(lab):
    lab.git("switch", "--detach", cwd=lab.work)
    custom = lab.root / "someone's checkout"
    lab.git("worktree", "move", lab.work.parent / "dr-beta", custom)
    lab.git("branch", "keep")
    original = lab.git_inventory(lab.work)
    ops = plan(lab)
    run(lab, ops, check=quiet)
    moved = lab.root / ".director/worktrees/trace"
    assert lab.git("branch", "--show-current", cwd=moved) == ""
    assert lab.git("rev-parse", "HEAD", cwd=moved) == original["head"]
    assert lab.git("branch", "--show-current", cwd=custom) == "director/dr-beta"
    assert lab.git_inventory(moved)["refs"] == original["refs"].replace("claudex/", "director/")
    run(lab, ops, reverse=True, check=quiet)
    assert lab.git_inventory(lab.work) == original


def test_separate_gitdir_missing_excludes(lab):
    root, common = lab.base / "new repo", lab.base / "separate admin"
    lab.git("init", "-q", "-b", "main", "--separate-git-dir", common, root)
    lab.git("commit", "--allow-empty", "-qm", "base", cwd=root)
    path = root / ".claudex/worktrees/abc"
    lab.git("worktree", "add", "-qb", "claudex/abc", path, cwd=root)
    (common / "info/exclude").unlink(missing_ok=True)
    original = lab.git_inventory(path)
    stage = root / ".director-stage-temp"
    adapter = project.Adapter(root)
    ops = project.plan(root, stage=stage)
    for action in ops:
        adapter.apply(action, reverse=False)
    assert (common / "info/exclude").read_bytes() == b"/.director/\n"
    assert project.plan(root, stage=stage) == []
    for action in reversed(ops):
        adapter.apply(action, reverse=True)
    assert not (common / "info/exclude").exists()
    assert lab.git_inventory(path) == original


def test_recheck_files_and_scope(lab):
    ops = plan(lab)
    i = next(i for i, a in enumerate(ops) if a["kind"] == "project.move")
    run(lab, ops[:i], check=quiet)
    adapter = project.Adapter(lab.root)
    action = ops[i]
    foreign = dict(action, args=dict(action["args"], dst=str(lab.base / "foreign")))
    assert adapter.inspect(foreign) == "conflict"
    with pytest.raises(ValueError):
        adapter.apply(foreign, reverse=False)
    path = Path(action["args"]["src"])
    (path / "late.ignored").write_text("new")
    assert adapter.inspect(action) == "conflict"
    with pytest.raises(ValueError):
        adapter.apply(action, reverse=False)
    assert (path / "late.ignored").read_text() == "new"


def test_no_git(lab):
    root = lab.base / "ordinary folder"
    old = root / ".claudex"
    old.mkdir(parents=True)
    (old / "memory.md").write_text("plain")
    stage = root / ".director-stage-test"
    ops = project.plan(root, stage=stage)
    assert len(ops) == 1
    adapter = project.Adapter(root)
    adapter.apply(ops[0], reverse=False)
    assert project.plan(root, stage=stage) == []
    adapter.apply(ops[0], reverse=True)
    assert (old / "memory.md").read_text() == "plain"
    (old / "worktrees/orphan").mkdir(parents=True)
    with pytest.raises(ValueError):
        project.plan(root, stage=stage)


def test_branch_lock_and_late_exclude_edit(lab):
    lock = lab.root / ".git/refs/heads/claudex/trace.lock"
    lock.touch()
    with pytest.raises(BlockingIOError):
        plan(lab)
    assert lock.is_file()
    lock.unlink()
    first = plan(lab)[0]
    assert first["kind"] == "project.exclude"
    exclude = lab.root / ".git/info/exclude"
    exclude.write_bytes(b"# keep this late edit\n")
    adapter = project.Adapter(lab.root)
    assert adapter.inspect(first) == "conflict"
    with pytest.raises(ValueError):
        adapter.apply(first, reverse=False)
    assert exclude.read_bytes() == b"# keep this late edit\n"


def test_exclusive_rename_race(lab, monkeypatch):
    folder = lab.base / "plain"
    old, new = folder / ".claudex", folder / ".director"
    old.mkdir(parents=True)
    action, = project.plan(folder, stage=folder / ".director-stage-test")
    rename = project._exclusive_rename

    def race(src, dst):
        new.mkdir()
        rename(src, dst)

    monkeypatch.setattr(project, "_exclusive_rename", race)
    with pytest.raises(ValueError):
        project.Adapter(folder).apply(action, reverse=False)
    assert old.is_dir() and new.is_dir()
