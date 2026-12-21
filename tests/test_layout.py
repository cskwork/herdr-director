"""Small synthetic Herdr installation. Never call a real window."""
import importlib.util
import json
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("layout", Path(__file__).parents[1] / "mods/director/layout.py")
layout = importlib.util.module_from_spec(spec)
spec.loader.exec_module(layout)
TREE = b'{"a":{"mod": "sheet-tabs"},"b":{"mod": "sheet-pane"}}'
TABS = b"""const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();
?? allPanes.find(p => p.tab === tab.id);
        const program = lead?.program;
        label(tab, lead)
?? allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      label(c, lead)"""
PANE = b'const pic = icon(p.program, 14, color); const st = p.status;'


@pytest.fixture
def host(tmp_path, monkeypatch):
    h = layout.Layout(tmp_path)
    h.manifest.parent.mkdir(parents=True)
    h.main.parent.mkdir()
    h.main.write_bytes(TREE)
    h.settings.write_text('{"layouts":{"main":{"helpers":"show"}},"zoom":1}')
    monkeypatch.setattr(layout, "MAIN", layout.digest(TREE))
    monkeypatch.setattr(layout, "CLONE", layout.digest(TREE))
    monkeypatch.setattr(layout.time, "sleep", lambda _: None)
    for k, js in [("tabs", TABS), ("pane", PANE)]:
        path = tmp_path / "mods" / ("sheet-" + k)
        path.mkdir(parents=True)
        (path / "main.js").write_bytes(js)
        (path / "mod.json").write_bytes(b"{}")
        monkeypatch.setitem(layout.MODS, k, layout.digest(b"main.js\0" + js + b"mod.json\0{}"))
    h.active, h.version, h.commands = "main", layout.VERSION, []
    h.fail = None

    def app(*args):
        if args[0] == "--version":
            return "herdr-app " + h.version
        if args[0] == "status":
            return json.dumps(dict(layout=h.active, errors=["error"] if h.fail == "verify" and h.active != "main" else []))
        assert args[0] == "do"
        cmd, arg = args[1], json.loads(args[2])
        h.commands.append(cmd)
        if cmd == "mod.clone":
            if h.fail == "check" and arg["name"] == "sheet-pane":
                raise ValueError("second mod refused")
            dest = tmp_path / "mods" / arg["as"]
            dest.mkdir()
            (dest / "main.js").write_bytes((dest.parent / arg["name"] / "main.js").read_bytes())
            meta = dict(cloned_from=dict(name=arg["name"], version=h.version))
            (dest / "mod.json").write_text(json.dumps(meta, indent=2))
        elif cmd == "layout.clone":
            h.active = arg["as"]
            h.main.with_name(h.active + ".json").write_bytes(TREE)
            settings = json.loads(h.settings.read_text())
            if h.fail != "options":
                settings["layouts"][h.active] = settings["layouts"]["main"]
            h.settings.write_text(json.dumps(settings))
        else:
            assert cmd == "layout.switch"
            h.active = arg["name"]
        return '{"ok":true}'

    h.app = app
    return h


def test_round_trip_restart_and_uninstall(host):
    original = host.settings.read_bytes()
    assert not host.run("status")["enabled"] and not host.commands
    host.run("enable")
    record = json.loads(host.manifest.read_text())
    paths = host.paths(record)
    assert record["name"] == host.active
    assert paths["tabs"].joinpath("main.js").read_text().count("director.picture") == 2
    assert "label(tab, lead)" in paths["tabs"].joinpath("main.js").read_text()
    assert "const st = p.status;" in paths["pane"].joinpath("main.js").read_text()
    assert host.main.read_bytes() == TREE
    assert host.run("status") == dict(enabled=True, stale=False, selected=True)
    # A new process with no window may restore the saved choice on uninstall.
    shared = host.home / "shared.json"
    shared.write_text(json.dumps(dict(layout=host.active, other=True)))
    layout.main(host.home, "uninstall")
    assert json.loads(shared.read_text()) == dict(layout="main", other=True)
    assert not host.manifest.exists() and not any(p.exists() for p in paths.values())
    assert host.settings.read_bytes() == original


@pytest.mark.parametrize("fail", ["verify", "check", "options"])
def test_failed_clone_restores_main(host, fail):
    host.fail = fail
    before = json.loads(host.settings.read_text())
    with pytest.raises(ValueError):
        host.run("enable")
    assert host.active == "main" and not host.manifest.exists()
    assert json.loads(host.settings.read_text()) == before
    assert not list(host.home.glob("*/director-*"))


def test_personal_unknown_or_edited_layout_is_untouched(host):
    host.active = "mine"
    with pytest.raises(ValueError, match="personal"):
        host.run("enable")
    host.active = "main"
    host.version = "new"
    with pytest.raises(ValueError, match="Unrecognized"):
        host.run("enable")
    assert not host.commands
    host.version = layout.VERSION
    host.run("enable")
    paths = host.paths(json.loads(host.manifest.read_text()))
    custom = paths["tabs"] / "note"
    custom.write_text("keep")
    for action in ("refresh", "disable"):
        with pytest.raises(ValueError, match="changes"):
            host.run(action)
    assert "changes" in host.run("uninstall")["message"]
    assert custom.read_text() == "keep" and all(p.exists() for p in paths.values())


def test_stale_copy_refresh_fails_closed_and_can_turn_off(host):
    host.run("enable")
    saved = host.active
    host.version = "new"
    assert host.run("status")["stale"]
    with pytest.raises(ValueError, match="Unrecognized"):
        host.run("refresh")
    assert host.active == saved
    host.version = layout.VERSION
    host.fail = "options"
    with pytest.raises(ValueError):
        host.run("refresh")
    assert host.active == saved
    host.fail = None
    host.run("refresh")
    assert host.active != saved and not host.main.with_name(saved + ".json").exists()
    settings = json.loads(host.settings.read_text())
    settings["zoom"] = 2
    host.settings.write_text(json.dumps(settings))
    host.run("disable")
    assert host.active == "main"
    assert json.loads(host.settings.read_text()) == {"zoom": 2, "layouts": {"main": {"helpers": "show"}}}


def test_interrupted_switch_recovers_from_disk(host, monkeypatch):
    before = host.settings.read_bytes()
    def interrupt(_):
        raise KeyboardInterrupt

    with monkeypatch.context() as m:
        m.setattr(layout.time, "sleep", interrupt)
        with pytest.raises(KeyboardInterrupt):
            host.run("enable")
    assert host.active.startswith("director-")
    assert not host.run("status")["enabled"]
    assert host.active == "main" and host.settings.read_bytes() == before
    assert not host.manifest.exists() and not list(host.home.glob("*/director-*"))


def test_mod_props_only_in_the_correct_local_space(monkeypatch):
    def block(pane, mod="director", **props):
        return dict(id=pane, type="block", title="Director Board", content=dict(mod=mod, props=props))

    root = dict(children=[block("bar", space="s"), block("panel", space="s", part="files"),
                          block("other", mod="terminal", space="s"), block("launcher"),
                          block("wrong", space="x", part="board"), block("board", space="s", part="board")])
    space = dict(id="s", tabs=[dict(id="tab", root=root)])

    def rpc(args, **opts):
        assert args == ["hc", "connect"] and json.loads(opts["input"])["method"] == "doc.get"
        doc = dict(spaces=[space, dict(space, machine="remote")])
        return layout.subprocess.CompletedProcess(args, 0, stdout=json.dumps(dict(result=dict(value=doc))))

    monkeypatch.setattr(layout.subprocess, "run", rpc)
    assert layout.owners() == [dict(space="s", tab="tab", pane="board", part="board"),
                               dict(space="s", tab="tab", pane="bar", part="main")]
