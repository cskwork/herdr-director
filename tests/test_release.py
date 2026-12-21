"""Exercise scripts/release in temporary repositories without a remote."""
import os
import subprocess
from datetime import date
from pathlib import Path

import pytest

RELEASE = Path(__file__).resolve().parents[1] / "scripts/release"
HEADER = "# Changelog\n\nRelease notes.\n\n"
INITIAL = "## [0.1.0] - 2026-12-19\n\n- Initial commit\n"


def run(cwd, *args, exit_code=0):
    result = subprocess.run(args, cwd=cwd, text=True, capture_output=True)
    assert result.returncode == exit_code, (args, result.stdout, result.stderr)
    return result.stderr if exit_code else result.stdout


def git(cwd, *args):
    return run(cwd, "git", *args).strip()


def release(cwd, exit_code=0):
    return run(cwd, RELEASE, exit_code=exit_code)


def commit(cwd, subject):
    git(cwd, "commit", "-qam", subject, "--allow-empty")
    return git(cwd, "rev-parse", "--short", "HEAD")


@pytest.fixture
def repo(tmp_path, monkeypatch):
    for name in list(os.environ):
        if name.startswith("GIT_") or name == "GITHUB_OUTPUT":
            monkeypatch.delenv(name)
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", os.devnull)
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("GIT_ALLOW_PROTOCOL", "file")
    work = tmp_path / "work"
    git(tmp_path, "init", "-q", "-b", "main", work)
    git(work, "config", "user.name", "Test")
    git(work, "config", "user.email", "test@example.org")
    (work / "VERSION").write_text("0.1.0\n")
    (work / "CHANGELOG.md").write_text(HEADER + INITIAL)
    git(work, "add", "VERSION", "CHANGELOG.md")
    commit(work, "Initial commit")
    git(work, "tag", "-a", "v0.1.0", "-m", "release: v0.1.0")
    return work


def test_patch_release(repo, monkeypatch):
    old = commit(repo, "fix: something")
    new = commit(repo, "docs: explain café")
    output = repo.parent / "step output"
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    for role in ("AUTHOR", "COMMITTER"):
        monkeypatch.setenv(f"GIT_{role}_NAME", "Release Bot")
        monkeypatch.setenv(f"GIT_{role}_EMAIL", "bot@example.org")

    assert release(repo).splitlines()[-1] == "0.1.1"
    assert output.read_text() == "version=0.1.1\n"
    assert git(repo, "show", "HEAD:VERSION") == "0.1.1"
    assert git(repo, "cat-file", "-t", "refs/tags/v0.1.1") == "tag"
    assert git(repo, "rev-parse", "v0.1.1^{}") == git(repo, "rev-parse", "HEAD")
    assert git(repo, "log", "-1", "--format=%B") == "release: v0.1.1"
    assert git(repo, "log", "-1", "--format=%an %ae %cn %ce") == (
        "Release Bot bot@example.org Release Bot bot@example.org")
    section = (f"## [0.1.1] - {date.today()}\n\n"
               f"- docs: explain café ({new})\n- fix: something ({old})\n\n")
    assert git(repo, "show", "v0.1.1:CHANGELOG.md") == (HEADER + section + INITIAL).strip()
    assert git(repo, "status", "--porcelain") == ""


def test_reachable_version_tag_and_no_merge_or_release_subjects(repo):
    git(repo, "checkout", "-qb", "unmerged")
    commit(repo, "unrelated work")
    git(repo, "tag", "v9.0.0")
    git(repo, "checkout", "-q", "main")
    commit(repo, "first pending change")
    commit(repo, "release: v0.0.9")
    git(repo, "tag", "unrelated")
    git(repo, "checkout", "-qb", "topic")
    commit(repo, "work on topic")
    git(repo, "checkout", "-q", "main")
    git(repo, "merge", "--no-ff", "-m", "merge topic", "topic")
    release(repo)
    section = (repo / "CHANGELOG.md").read_text().removeprefix(HEADER).removesuffix(INITIAL)
    assert "- first pending change (" in section and "- work on topic (" in section
    assert "merge topic" not in section and "release: v" not in section
    assert "Initial commit" not in section and "unrelated work" not in section


@pytest.mark.parametrize("version", ["0.2.0", "1.0.0", "0.1.10"])
def test_manual_version_kept(repo, version):
    (repo / "VERSION").write_text(version + "\n")
    commit(repo, "manual bump")
    release(repo)
    assert git(repo, "show", "HEAD:VERSION") == version
    assert f"## [{version}]" in git(repo, "show", f"v{version}:CHANGELOG.md")
    assert git(repo, "log", "-1", "--format=%s") == f"release: v{version}"


def test_prepared_release_then_next_patch(repo):
    (repo / "VERSION").write_text("1.0.9\n")
    prepared = "## [1.0.9] - 2026-12-19\n\n- Prepared by hand\n\n" + INITIAL
    (repo / "CHANGELOG.md").write_text(HEADER + prepared)
    commit(repo, "prepare release")
    release(repo)
    assert git(repo, "log", "-1", "--format=%s") == "release: v1.0.9"
    assert (repo / "CHANGELOG.md").read_text() == HEADER + prepared
    assert git(repo, "rev-parse", "v1.0.9^{}") == git(repo, "rev-parse", "HEAD")
    assert release(repo).strip() == "nothing to release"
    sha = commit(repo, "next fix")
    release(repo)
    assert git(repo, "show", "HEAD:VERSION") == "1.0.10"
    section = f"## [1.0.10] - {date.today()}\n\n- next fix ({sha})\n\n"
    assert (repo / "CHANGELOG.md").read_text() == HEADER + section + prepared


@pytest.mark.parametrize("release_only", [False, True])
def test_nothing_to_release(repo, monkeypatch, release_only):
    if release_only:
        commit(repo, "release: v0.1.1")
        commit(repo, "release: v0.1.2")
    head = git(repo, "rev-parse", "HEAD")
    output = repo.parent / "output"
    output.touch()
    monkeypatch.setenv("GITHUB_OUTPUT", str(output))
    assert release(repo).strip() == "nothing to release"
    assert not output.read_text()
    assert git(repo, "rev-parse", "HEAD") == head
    assert git(repo, "tag") == "v0.1.0"
    assert git(repo, "status", "--porcelain") == ""


@pytest.mark.parametrize("version", ["0.2.0-rc", "0.2", "0x2x0", "0.02.0", "0.2.0\n1.0.0", ""])
def test_invalid_version_refused(repo, version):
    (repo / "VERSION").write_text(version + "\n")
    commit(repo, "invalid version")
    assert "X.Y.Z" in release(repo, exit_code=1)
    assert git(repo, "status", "--porcelain") == ""
    assert git(repo, "tag") == "v0.1.0"


@pytest.mark.parametrize("version", ["0.99.99", "1.9.99", "1.10.9"])
def test_lower_version_refused(repo, version):
    (repo / "VERSION").write_text("1.10.10\n")
    commit(repo, "new base")
    git(repo, "tag", "v1.10.10")
    (repo / "VERSION").write_text(version + "\n")
    head = commit(repo, "accidental downgrade")
    assert "lower than v1.10.10" in release(repo, exit_code=1)
    assert git(repo, "rev-parse", "--short", "HEAD") == head
    assert git(repo, "status", "--porcelain") == ""


@pytest.mark.parametrize("staged", [False, True])
def test_dirty_tree_refused(repo, staged):
    commit(repo, "fix")
    (repo / "VERSION").write_text("0.2.0\n")
    if staged:
        git(repo, "add", "VERSION")
    assert "uncommitted" in release(repo, exit_code=1)
    assert (repo / "VERSION").read_text() == "0.2.0\n"


def test_director_distribution_and_residue(repo):
    import json
    root = RELEASE.parents[1]
    # Exercise the exact tracked snapshot, including executable bits and PNGs.
    git(root, "checkout-index", "-a", "-f", "--prefix=" + str(repo) + "/")
    git(repo, "add", ".")
    assert "Director release tree verified" in run(repo, "scripts/check-release")
    baseline = json.loads((repo / "tests/migration/baseline/install.json").read_bytes())
    previous = baseline["labels"][0].split("/")[1]
    with (repo / "README.md").open("a") as out:
        out.write("\n" + previous.upper() + "\n")
    assert "README.md" in run(repo, "scripts/check-release", exit_code=1)
    git(repo, "restore", "README.md")
    git(repo, "update-index", "--chmod=-x", "mods/director/bin/director-ticket")
    assert "director-ticket" in run(repo, "scripts/check-release", exit_code=1)
