"""Exercise the release scripts against a local bare origin."""
import os
import subprocess
from datetime import date
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
HEADER = "# Changelog\n\nRelease notes.\n\n"
INITIAL = "## [0.1.0] - 2026-12-19\n\n- Initial commit\n"


def run(cwd, *args, exit_code=0, stdin=None):
    result = subprocess.run(args, cwd=cwd, input=stdin, text=True, capture_output=True)
    assert result.returncode == exit_code, (args, result.stdout, result.stderr)
    return result.stderr if exit_code else result.stdout


def git(cwd, *args, **kwargs):
    return run(cwd, "git", *args, **kwargs).strip()


def push(cwd, *args, **kwargs):
    return run(cwd, SCRIPTS / "push", *args, **kwargs)


def commit(cwd, subject):
    git(cwd, "commit", "-qam", subject, "--allow-empty")
    return git(cwd, "rev-parse", "--short", "HEAD")


@pytest.fixture
def repo(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith("GIT_") or name == "CLAUDEX_RELEASE_PUSH":
            monkeypatch.delenv(name)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    origin = tmp_path / "origin.git"
    work = tmp_path / "work"
    git(tmp_path, "init", "-q", "--bare", "-b", "main", origin)
    git(tmp_path, "init", "-q", "-b", "main", work)
    git(work, "config", "user.name", "Test")
    git(work, "config", "user.email", "test@example.org")
    git(work, "remote", "add", "origin", origin)
    (work / "VERSION").write_text("0.1.0\n")
    (work / "CHANGELOG.md").write_text(HEADER + INITIAL)
    git(work, "add", "VERSION", "CHANGELOG.md")
    commit(work, "Initial commit")
    git(work, "push", "-u", "origin", "main")
    return work


def test_patch_release_with_trailers(repo):
    origin = repo.parent / "origin.git"
    old = commit(repo, "fix: something")
    new = commit(repo, "docs: explain café")
    (repo / "notes").write_text("untracked")
    out = push(repo, "--trailer", "Ticket: T-1", "--trailer", "Reviewed-by: A Person")
    assert "0.1.1" in out
    assert git(origin, "show", "main:VERSION") == "0.1.1"
    assert git(origin, "cat-file", "-t", "refs/tags/v0.1.1") == "tag"
    assert git(origin, "rev-parse", "v0.1.1^{}") == git(repo, "rev-parse", "HEAD")
    assert git(origin, "log", "-1", "--format=%B") == (
        "release: v0.1.1\n\nTicket: T-1\nReviewed-by: A Person")
    section = (f"## [0.1.1] - {date.today()}\n\n"
               f"- docs: explain café ({new})\n- fix: something ({old})\n\n")
    assert git(origin, "show", "main:CHANGELOG.md") == (HEADER + section + INITIAL).strip()
    assert git(repo, "status", "--porcelain") == "?? notes"


def test_reachable_version_tag_and_no_merge_or_release_subjects(repo):
    git(repo, "tag", "v0.1.0")
    commit(repo, "already on origin")
    git(repo, "push")
    commit(repo, "release: v0.0.9")
    git(repo, "tag", "unrelated")
    git(repo, "checkout", "-qb", "topic")
    commit(repo, "work on topic")
    git(repo, "checkout", "-q", "main")
    git(repo, "merge", "--no-ff", "-m", "merge topic", "topic")
    push(repo)
    section = (repo / "CHANGELOG.md").read_text().removeprefix(HEADER).removesuffix(INITIAL)
    assert "- already on origin (" in section and "- work on topic (" in section
    assert "merge topic" not in section and "release: v" not in section
    assert "Initial commit" not in section


def test_non_main_passes_through(repo):
    push(repo, "--install-hook")
    git(repo, "checkout", "-qb", "topic")
    git(repo, "push", "-u", "origin", "topic")
    commit(repo, "work")
    push(repo)
    assert git(repo, "rev-parse", "HEAD") == git(repo.parent / "origin.git", "rev-parse", "topic")
    assert git(repo, "show", "HEAD:VERSION") == "0.1.0"
    assert git(repo, "tag") == ""


def test_manual_minor_version(repo):
    (repo / "VERSION").write_text("0.2.0\n")
    commit(repo, "start 0.2")
    push(repo)
    assert git(repo, "show", "origin/main:VERSION") == "0.2.0"
    assert "## [0.2.0]" in git(repo, "show", "v0.2.0:CHANGELOG.md")
    assert git(repo, "log", "-1", "--format=%s") == "release: v0.2.0"


def test_prepared_release_then_next_patch(repo):
    (repo / "VERSION").write_text("1.0.9\n")
    prepared = "## [1.0.9] - 2026-12-19\n\n- Prepared by hand\n\n" + INITIAL
    (repo / "CHANGELOG.md").write_text(HEADER + prepared)
    commit(repo, "prepare release")
    head = git(repo, "rev-parse", "HEAD")
    push(repo)
    assert git(repo, "rev-parse", "v1.0.9^{}") == head
    sha = commit(repo, "next fix")
    push(repo)
    assert git(repo, "show", "origin/main:VERSION") == "1.0.10"
    section = f"## [1.0.10] - {date.today()}\n\n- next fix ({sha})\n\n"
    assert (repo / "CHANGELOG.md").read_text() == HEADER + section + prepared


def test_retry_after_rejected_push(repo):
    origin = repo.parent / "origin.git"
    reject = origin / "hooks/pre-receive"
    reject.write_text("#!/bin/sh\nexit 1\n")
    reject.chmod(0o755)
    commit(repo, "fix the bug")
    push(repo, exit_code=1)
    assert git(origin, "show", "main:VERSION") == "0.1.0"
    head = git(repo, "rev-parse", "HEAD")
    tag = git(repo, "rev-parse", "refs/tags/v0.1.1")
    reject.unlink()
    push(repo)
    assert git(origin, "rev-parse", "main") == head
    assert git(origin, "rev-parse", "refs/tags/v0.1.1") == tag
    assert git(origin, "show", "main:CHANGELOG.md").count("## [0.1.1]") == 1
    assert git(repo, "tag") == "v0.1.1"


@pytest.mark.parametrize("staged", [False, True])
def test_dirty_tree_refused(repo, staged):
    (repo / "VERSION").write_text("0.2.0\n")
    if staged:
        git(repo, "add", "VERSION")
    assert "uncommitted" in push(repo, exit_code=1)
    assert (repo / "VERSION").read_text() == "0.2.0\n"


def test_no_changes_and_detached_head(repo):
    assert "nothing to push" in push(repo)
    assert git(repo, "tag") == ""
    git(repo, "checkout", "--detach")
    assert "detached HEAD" in push(repo, exit_code=1)


def test_diverged_main_refused(repo):
    commit(repo, "remote work")
    git(repo, "push")
    git(repo, "reset", "--hard", "HEAD^")
    commit(repo, "local work")
    assert "rebase" in push(repo, exit_code=1)
    assert git(repo, "tag") == ""


def test_invalid_version_refused(repo):
    (repo / "VERSION").write_text("0.2.0-rc\n")
    commit(repo, "invalid version")
    assert "X.Y.Z" in push(repo, exit_code=1)
    assert (repo / "CHANGELOG.md").read_text() == HEADER + INITIAL


def test_install_from_linked_worktree_preserves_other_hooks(repo):
    linked = repo.parent / "linked"
    git(repo, "worktree", "add", "--detach", linked)
    hook = repo / ".git/hooks/pre-push"
    hook.write_text("custom hook\n")
    assert "refusing to overwrite" in push(linked, "--install-hook", exit_code=1)
    assert hook.read_text() == "custom hook\n"
    hook.unlink()
    push(linked, "--install-hook")
    push(repo, "--install-hook")
    assert os.access(hook, os.X_OK)
    assert hook.read_bytes() == (SCRIPTS / "pre-push").read_bytes()


def test_guard_rejects_plain_push_then_release_succeeds(repo):
    push(repo, "--install-hook")
    commit(repo, "no bump")
    error = git(repo, "push", exit_code=1)
    assert "scripts/push" in error and "git push --no-verify" in error
    push(repo)
    assert git(repo, "show", "origin/main:VERSION") == "0.1.1"
    git(repo, "push")


def test_guard_checks_commit_sent_to_main_and_allows_complete_release(repo):
    push(repo, "--install-hook")
    git(repo, "checkout", "-qb", "topic")
    (repo / "VERSION").write_text("0.2.0\n")
    commit(repo, "bump only")
    (repo / "CHANGELOG.md").write_text(HEADER + "## [0.2.0]\n\n" + INITIAL)
    assert "CHANGELOG.md" in git(repo, "push", "origin", "topic:main", exit_code=1)
    commit(repo, "document bump")
    git(repo, "push", "origin", "topic:main")


def test_guard_environment_bypass(repo, monkeypatch):
    push(repo, "--install-hook")
    commit(repo, "no bump")
    monkeypatch.setenv("CLAUDEX_RELEASE_PUSH", "1")
    git(repo, "push")
    assert git(repo, "rev-parse", "origin/main") == git(repo, "rev-parse", "HEAD")


def test_guard_deletion_unknown_remote_and_new_branch(repo):
    head = git(repo, "rev-parse", "HEAD")
    zeros = "0" * len(head)
    unknown = "a" * len(head)
    ref = "refs/heads/main"
    lines = (f"(delete) {zeros} {ref} {head}\n"
             f"{ref} {head} {ref} {unknown}\n"
             f"{ref} {head} {ref} {zeros}\n")
    result = subprocess.run([SCRIPTS / "pre-push"], cwd=repo, input=lines, text=True, capture_output=True)
    assert result.returncode == 0 and "warning" in result.stderr
    assert "VERSION" in run(repo, SCRIPTS / "pre-push", stdin=lines + f"{ref} {head} {ref} {head}\n", exit_code=1)
