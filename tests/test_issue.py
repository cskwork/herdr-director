"""Public issue reporting. A private PATH contains only fixture executables."""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time

import pytest

BIN = Path(__file__).parents[1] / "mods/director/bin"
FAKE = '''#!/usr/bin/env python3
import json, os, sys, time
from pathlib import Path
root = Path(os.environ["HOME"])
mode = (root / "mode").read_text()
assert os.environ["GH_PROMPT_DISABLED"] == "1"
assert sys.argv[1:4] == ["api", "--hostname", "github.com"]
endpoint = sys.argv[4]
with (root / "calls").open("a") as out:
    print(json.dumps(sys.argv[1:]), file=out)
if mode == "slow" and endpoint.startswith("search/"):
    (root / "search").touch()
    while (root / "mode").read_text() == "slow":
        time.sleep(.02)
if mode in ("HTTP 401", "gh auth login", "offline"):
    sys.exit(mode + " private-error")
if endpoint == "user":
    if mode != "unknown":
        print("X-OAuth-Scopes:", "read:user" if mode == "scope" else "public_repo, read:user")
    print("42")
elif endpoint == "repos/leo-kling/herdr-director":
    print(json.dumps(dict(full_name=endpoint[6:], has_issues=mode != "disabled")))
elif endpoint.startswith("search/issues?"):
    assert "is%3Aissue" in endpoint and "is%3Aopen" not in endpoint
    print(json.dumps(dict(total_count=int(mode == "duplicate"), incomplete_results=mode == "incomplete")))
elif endpoint == "repos/leo-kling/herdr-director/issues":
    assert sys.argv[5:] == ["--method", "POST", "--input", "-"]
    if mode == "forbidden":
        sys.exit("HTTP 403")
    with (root / "posts").open("a") as out:
        print(json.dumps(json.load(sys.stdin)), file=out)
    if mode == "lost":
        sys.exit("connection reset")
    print("{}")
else:
    sys.exit(4)
'''


def wait_for(predicate):
    for _ in range(450):
        if predicate():
            return
        time.sleep(.04)
    assert predicate()


class Install:
    def __init__(self, path):
        self.home = path
        self.project = path / "sample-project"
        self.data = path / "data/director"
        self.bin = path / "mods/director/bin"
        self.gh = path / "gh"
        self.queue = self.data / "issue-queue.json"
        self.config = self.data / "auto-issue.json"
        self.manifest = self.data / "install.json"
        self.calls = path / "calls"
        self.posts = path / "posts"
        self.mode = path / "mode"
        self.env = dict(PATH=str(path), HOME=str(path), HERDR_APP_HOME=str(path))
        (path / "python3").symlink_to(sys.executable)
        (path / "git").symlink_to(shutil.which("git"))
        self.gh.write_text(FAKE)
        self.gh.chmod(0o700)
        self.mode.write_text("ok")
        self.data.mkdir(parents=True)
        self.manifest.write_text('{"version":"1.2.3","mode":"copy"}')
        (path / "update-notes.json").write_text('{"last_run":"2.3.4"}')
        shutil.copytree(BIN, self.bin)
        subprocess.run(["git", "init", "-q", "-b", "hidden-branch", self.project], env=self.env, check=True)
        meta = self.project / ".director"
        (meta / "runs/sample-slug").mkdir(parents=True)
        project = hashlib.sha256(str(self.project.resolve()).encode()).hexdigest()
        (self.data / "events").mkdir()
        (self.data / "events" / (project + ".json")).write_text(
            '{"watch":{"devs":{"instance":{"slug":"watched-dev"}}}}')
        (meta / "tickets.json").write_text('{"tickets":[{"title":"Hidden feature","dev":"fake-dev"}]}')

    def run(self, *args, tool="issue", code=0, **env):
        result = subprocess.run([self.bin / ("director-" + tool), *args], env={**self.env, **env},
                                cwd=self.project, capture_output=True, text=True, timeout=8)
        assert result.returncode == code, result
        return result

    def report(self, text="Board **stops** updating", **opts):
        return self.run("report", "--component", "board", "--summary", text, "--expected",
                        "Refresh the view", "--actual", "Cards disappear", **opts)

    def enable(self, mode="ok", status="Active"):
        self.mode.write_text(mode)
        self.run("_set", "on")
        self.status(status)

    def status(self, text):
        wait_for(lambda: text in json.loads(self.config.read_text())["status"])
        assert json.loads(self.config.read_text())["enabled"] is True

    def state(self):
        return json.loads(self.queue.read_text())

    def posted(self, count):
        wait_for(lambda: self.posts.exists() and len(self.posts.read_text().splitlines()) >= count)
        return [json.loads(line) for line in self.posts.read_text().splitlines()]


@pytest.fixture
def app(tmp_path):
    return Install(tmp_path)


def test_off_and_sandbox_skip_even_with_valid_login(app):
    app.report("private/path")
    assert not app.config.exists() and not app.calls.exists()
    app.config.write_text('{"enabled":true,"generation":"fixture"}')
    for key in ("DIRECTOR_UI_SANDBOX", "PYTEST_CURRENT_TEST", "NODE_TEST_CONTEXT", "HC_SESSION"):
        app.report(**{key: "drui-sandbox"})
    app.manifest.write_text('{"version":"1.2.3","mode":"copy","dirty":true}')
    app.report()
    assert not app.queue.exists() and not app.calls.exists()


@pytest.mark.parametrize("text", [
    "File /tmp/example", "~/example", "C:\\private", "demo@example.invalid", "@someone", "https://example.invalid",
    "https://github.com/leo-kling/herdr-director.evil", "github_pat_fixture", "ghp_fixture", "sk-fakevalue",
    "Bearer abcdef", "a" * 241, "SAMPLE project", "Hidden-Branch", "hidden **feature**", "fake-dev",
    "sample-slug", "watched-dev", "Body\n# heading", "／tmp／example", "＠someone",
])
def test_refuse_before_queue_or_gh(app, text):
    app.config.write_text('{"enabled":true,"generation":"fixture"}')
    result = app.report(text, code=2)
    assert text not in result.stderr
    assert not app.calls.exists() and not app.queue.exists()


@pytest.mark.parametrize(("project", "branch", "summary"), [
    ("Director", "main", "The remaining devs never start"),
    ("Director", "main", "Opening the main view fails"),
    ("Director", "master", "Director fails to load the master view"),
    ("herdr-director", "trunk", "Herdr Director fails on trunk"),
    ("start", "develop", "Develop mode stalls while starting"),
    ("ui", "dev", "The dev fails to build"),
    ("start", "end", "Restarting leaves updates pending"),
])
def test_generic_report_on_default_branches_and_word_boundaries(app, project, branch, summary):
    app.project = app.project.rename(app.home / project)
    subprocess.run(["git", "symbolic-ref", "HEAD", "refs/heads/" + branch], cwd=app.project, env=app.env, check=True)
    app.enable()
    app.report(summary)
    assert summary in app.posted(1)[0]["body"]


@pytest.mark.parametrize(("text", "reason"), [
    ("acme-shop crashes", "project name"), ("Acme Shop crashes", "project name"),
    ("AcmeShop crashes", "project name"), ("On ACME_shop", "project name"),
    ("HiddenBranch fails", "branch"), ("The hidden **feature** fails", "ticket title"),
    ("Sample Slug stops", "dev name"), ("FakeDev stops", "dev name"),
    ("File /tmp/example.txt", "path"), ("Mail demo@example.invalid", "email"),
    ("Key ghp_fixture", "secret-like"), ("See example.invalid", "link"),
    ("See https://example.invalid", "link"),
])
def test_refusal_explains_only_the_rule(app, text, reason):
    app.project = app.project.rename(app.home / "acme-shop")
    app.config.write_text('{"enabled":true,"generation":"fixture"}')
    result = app.report(text, code=2)
    assert reason in result.stderr.lower() and text not in result.stderr
    assert not app.calls.exists() and not app.queue.exists()


@pytest.mark.parametrize(("mode", "status"), [
    ("HTTP 401", "expired"), ("gh auth login", "Sign in"), ("scope", "Grant"), ("disabled", "unavailable"),
    ("unknown", "unverified"), ("offline", "Temporary"),
])
def test_access_and_recovery(app, mode, status):
    app.enable(mode, status)
    assert "private-error" not in app.config.read_text()
    app.mode.write_text("ok")
    app.run("_check", "--wait")
    app.status("Active")


def test_off_at_search_time_cancels_the_pending_post_without_waiting(app):
    app.enable("slow")
    app.report()
    wait_for((app.home / "search").exists)
    app.run("_set", "off")
    app.mode.write_text("ok")
    assert not app.state()["pending"]
    app.enable()
    assert not app.posts.exists()


def test_unconfirmed_post_is_not_replayed_even_with_stale_search(app):
    app.enable("lost")
    app.report()
    app.status("did not confirm")
    app.run("_check", "--wait")
    app.report()
    assert len(app.posted(1)) == len(app.state()["seen"]) == 1
    assert not app.state()["pending"]


def test_mod_fault_fingerprint_changes_with_director_version(app):
    app.enable("unknown", "unverified")
    app.run("_mod", "board", "TypeError", "codex")
    first = app.posted(1)[0]
    assert "Engine: codex" in first["body"] and "TypeError" in first["title"]
    app.run("_mod", "board", "TypeError", "codex")
    app.run("_mod", "board", "private-error", code=2)
    app.manifest.write_text('{"version":"1.2.4","mode":"copy"}')
    app.run("_mod", "board", "TypeError", "codex")
    posts = app.posted(2)
    assert posts[0]["body"].split()[-1] != posts[1]["body"].split()[-1]


def test_non_git_project_keeps_its_name_private_and_accepts_the_public_repo(app):
    app.project = app.home / "standalone"
    app.project.mkdir()
    app.enable()
    app.report("Broken in standalone", code=2)
    app.report("See https://github.com/leo-kling/herdr-director")
    post, = app.posted(1)
    assert "    See https://github.com/leo-kling/herdr-director" in post["body"]


def test_missing_cli_offline_queued_then_public_post_and_no_duplicates(app):
    app.gh.rename(app.home / "missing")
    app.enable("ok", "Install GitHub CLI")
    app.report()
    assert app.queue.stat().st_mode & 0o777 == 0o600
    assert len(app.state()["pending"]) == 1
    (app.home / "missing").rename(app.gh)
    app.run("_check", "--wait")
    post, = app.posted(1)
    assert "    Board **stops** updating" in post["body"] and "Herdr 2.3.4" in post["body"]
    key = post["body"].split("fingerprint: ")[1]
    assert key in app.calls.read_text() and "Cards disappear" not in app.calls.read_text()
    assert app.state()["seen"] == [key] and not app.state()["pending"]
    app.report()
    app.mode.write_text("duplicate")
    app.report("Another symptom")
    wait_for(lambda: len(app.state()["seen"]) == 2)
    assert app.posted(1) == [post]


def test_pause_after_refused_post_or_incomplete_search_and_clear_on_opt_out(app):
    app.enable("forbidden")
    app.report()
    app.status("Grant")
    assert len(app.state()["pending"]) == 1
    app.mode.write_text("incomplete")
    app.run("_check", "--wait")
    app.status("Temporary")
    assert not app.posts.exists() and len(app.state()["pending"]) == 1
    app.run("_set", "off")
    assert not app.state()["pending"] and "Cards" not in app.queue.read_text()
    app.run("_check", "--wait")
    assert not app.posts.exists()


def test_concurrent_queue_is_bounded_and_cap_survives_reenable(app):
    app.enable("offline", "Temporary")
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        list(pool.map(lambda n: app.report(f"Symptom {n % 22}"), range(26)))
    assert len(app.state()["pending"]) == 20
    app.mode.write_text("ok")
    app.run("_check", "--wait")
    posts = app.posted(3)
    app.run("_set", "off")
    app.enable()
    app.report("A new symptom")
    app.run("_check", "--wait")
    assert len(app.state()["posts"]) == len(posts) == len(app.posted(3)) == 3
    assert len({p["body"] for p in posts}) == 3


def test_crash_allowlist_and_original_exit_survive_reporting_failure(app):
    app.enable()
    command = app.bin / "director-ticket"
    source = command.read_text()

    def inject(error):
        command.write_text(source.replace("sys.exit(main(sys.argv[1:]))", f'raise {error}("private-error")'))
        result = app.run("list", "secret-argument", tool="ticket", code=1)
        assert error + ": private-error" in result.stderr

    app.run("--invalid", tool="ticket", code=2)
    inject("TimeoutError")
    assert not app.queue.exists()
    inject("AssertionError")
    post, = app.posted(1)
    assert "director-ticket list" in post["title"] and "AssertionError" in post["title"]
    assert "bin/director-ticket:" in post["body"]
    for value in ("private-error", "secret-argument", str(app.home), "sample-project", "hidden-branch"):
        assert value not in str(post) + app.queue.read_text() + app.calls.read_text()
    (app.bin / "director-issue").write_text("raise SystemExit(75)")
    inject("RuntimeError")
    assert app.posted(1) == [post]
