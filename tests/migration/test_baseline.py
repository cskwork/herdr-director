"""Contract checks for the inputs to both halves of the cutover."""
import json
import os
from pathlib import Path

import pytest

BASE = Path(__file__).resolve().parent / "baseline"


def test_project_inputs(lab):
    assert Path.cwd() == lab.root
    state = lab.git_inventory(lab.work)
    assert state["branch"] == "claudex/trace"
    assert state["head"] == lab.git("rev-parse", "HEAD")
    assert str(lab.work) in state["worktrees"]
    assert "refs/heads/claudex/dr-beta" in state["refs"]
    assert lab.git("rev-parse", "--abbrev-ref", "@{u}", cwd=lab.work) == "main"
    assert lab.git("show", ":file", cwd=lab.work) == "staged"
    assert (lab.work / "file").read_text() == "unstaged\n"
    assert lab.git("status", "--porcelain", "--ignored", cwd=lab.work).splitlines() == [
        "MM file", "?? new", "!! local.ignored"]
    assert lab.git("status", "--porcelain") == ""
    tickets = json.loads((lab.meta / "tickets.json").read_text())["tickets"]
    assert tickets[1]["decisions"][0]["id"] == "D-1"
    report = Path(tickets[0]["investigation_report"])
    assert report == lab.meta / "runs/trace/audit notes.md"
    assert report.read_text() == "# Evidence\n"
    assert lab.fixture("report")["report"] == str(report)
    inventory = lab.inventory(lab.meta)
    assert "worktrees/trace/local.ignored" in inventory
    lab.git("add", "file", cwd=lab.work)
    assert state["index"] != lab.git_inventory(lab.work)["index"]
    assert inventory == lab.inventory(lab.meta)
    (lab.work / "new").write_text("different")
    assert inventory != lab.inventory(lab.meta)


def test_fake_core(lab):
    assert not any(key in os.environ for key in ("HC_TERMINAL_ID", "HC_SOCKET", "HC_TERMINAL_SOCKET"))
    assert json.loads(lab.run("hc", "ls", "--json"))["terminals"] == []
    terms = lab.fixture("terminals")
    (lab.core / "terminals.json").write_text(json.dumps(terms))
    assert json.loads(lab.run("hc", "get", "t9", "--json")) == terms[1]
    doc = lab.fixture("core")
    change = {"version": doc["version"], "value": {"spaces": []}}
    requests = [("doc.get", {}), ("doc.set", change), ("doc.set", change), ("doc.get", {})]
    lines = [json.dumps({"jsonrpc": "2.0", "id": i, "method": op, "params": {"name": "herdr-app", **params}})
             for i, (op, params) in enumerate(requests)]
    responses = [json.loads(line) for line in lab.run("hc", "connect", input="\n".join(lines) + "\n").splitlines()]
    assert responses[0]["result"] == doc
    assert responses[1]["result"] == {"version": 18}
    assert responses[2]["error"]["data"]["kind"] == "conflict"
    assert responses[3]["result"] == {"version": 18, "value": change["value"]}


@pytest.mark.parametrize("mode", ["copy", "link"])
def test_frozen_install(lab, mode):
    info = lab.install(mode)
    tree = lab.run("git", "ls-tree", "-r", "HEAD", "--", ".gitignore", ".github", "hooks", "mods",
                   "skill", "scripts", "install.sh", "VERSION", "README.md", "CONTRACT.md", "RECIPE.md",
                   "docs/BRAND.md", "tests", cwd=lab.source)
    assert tree == (BASE / "tree.txt").read_text()
    expected = lab.fixture("install")
    assert info["mode"] == mode and info["version"] == expected["version"]
    assert info["json"] == expected["json"]
    labels = set(expected["labels"])
    for family in ("claudex", "director"):
        labels.update("bin/" + family + "-" + name for name in expected["commands"])
    assert sorted(e["label"] for e in info["files"]) == sorted(labels)
    for hook in expected["hooks"]:
        assert (lab.source / ".git/hooks" / hook).read_bytes() == (lab.source / "hooks/auto-update").read_bytes()
    assert info["source"] == str(lab.source)
    assert info["destinations"] == {"skills": str(lab.skills), "bin": str(lab.tools)}
    assert (lab.app / "mods/claudex").is_symlink() == (mode == "link")
    assert (lab.source / ".git/claudex-install").read_bytes().startswith(b"claudex-hooks-2\0")
    assert (lab.account / "skills/director").readlink() == lab.skills / "director"
    assert (lab.account / "skills/claudex").readlink() == lab.skills / "claudex"
    for entry in info["files"]:
        assert lab.base in Path(entry["path"]).resolve().parents
    assert json.loads((lab.app / "programs.json").read_text())["programs"]["claudex"] == info["json"]["programs.json"]
    assert json.loads((lab.app / "keys.json").read_text())["mod:claudex"] == info["json"]["keys.json"]
    assert lab.run(lab.tools / "director-dev", "name", "dr-beta").strip() == "cx-dr-beta"
    assert json.loads(lab.run(lab.tools / "claudex-ticket", "report", "T-1"))["report"] == lab.fixture("report")["report"]
    assert json.loads(lab.run(lab.tools / "claudex-dev", "inbox", "trace", "--json")) == lab.fixture("inbox")["notes"]
    assert json.loads(lab.run(lab.tools / "claudex-ticket", "next", "--queue", lab.data / "ticket-queue.json"))["id"] == "T-2"
