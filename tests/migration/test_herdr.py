"""Herdr transport, pane binding and document recovery with a disposable core."""
import copy
import json

import pytest

from migration import home


def transport(lab):
    def rpc(method, params):
        request = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        response = json.loads(lab.run("hc", "connect", input=json.dumps(request) + "\n"))
        if "error" in response:
            raise ValueError(response["error"]["data"]["kind"])
        return response["result"]

    return rpc


def test_rebind_only_approved_blocks(lab):
    doc = lab.fixture("core")
    expected = copy.deepcopy(doc)
    root = expected["value"]["spaces"][0]["tabs"][0]["root"]
    root["children"][0]["children"][0]["content"]["mod"] = "director"
    result = home.rebind(doc, pane_ids={"bar"})
    assert json.dumps(result) == json.dumps(expected)
    assert home.rebind(result, pane_ids={"bar"}) == result
    result["value"]["spaces"].clear()
    assert doc == lab.fixture("core")


@pytest.mark.parametrize("pane", ["missing", "lead", "other", "left"])
def test_rebind_refuses_foreign_and_missing(lab, pane):
    with pytest.raises(ValueError):
        home.rebind(lab.fixture("core"), pane_ids={"bar", pane})


def test_rebind_refuses_ambiguous_and_unknown_trees(lab):
    doc = lab.fixture("core")
    tab = doc["value"]["spaces"][0]["tabs"][0]
    tab["root"]["children"][1]["id"] = "bar"
    with pytest.raises(ValueError):
        home.rebind(doc, pane_ids={"bar"})
    for root in (None, {}, {"id": "x", "type": "future", "children": []}):
        tab["root"] = root
        with pytest.raises(ValueError):
            home.rebind(doc, pane_ids=set())


def test_read_write_conflict_and_readback(lab):
    rpc = transport(lab)
    doc = home.read_document(rpc)
    assert doc == lab.fixture("core")
    new = home.rebind(doc, pane_ids={"bar", "side"})
    assert home.write_document(rpc, **new) == 18
    with pytest.raises(ValueError, match="conflict"):
        home.write_document(rpc, **doc)
    assert home.read_document(rpc) == {**new, "version": 18}

    def changed(method, params):
        return {"version": 19} if method == "doc.set" else {**doc, "version": 19}

    with pytest.raises(ValueError, match="readback"):
        home.write_document(changed, version=18, value=new["value"])


def test_invalid_document_never_sent():
    def unexpected(*args):
        pytest.fail("unsafe write")

    for value in (None, {}, {"spaces": {}}, {"spaces": [], "extra": "é" * 524288}):
        with pytest.raises(ValueError):
            home.write_document(unexpected, version=2, value=value)
    for version in (-1, 2**64, True, 1.5):
        with pytest.raises(ValueError):
            home.write_document(unexpected, version=version, value={"spaces": []})


def action_for(doc):
    return {"kind": "home.document", "args": {"core_id": "test", "version": doc["version"], "pane_ids": ["bar"]},
            "before": {"value": doc["value"]}, "after": {"value": home.rebind(doc, pane_ids={"bar"})["value"]}}


def test_interrupted_document_write_is_adopted_once_and_undone(lab):
    adapter = home.Adapter(lab.app, rpc=transport(lab))
    doc = lab.fixture("core")
    directory = lab.data.parent / ".director-migration"

    def run(actions, **options):
        return home.run(directory, scope="home", root=lab.app, actions=actions, check=lambda: None,
                        inspect=adapter.inspect, apply=adapter.apply, **options)

    def crash(i, point):
        if point == "applied":
            raise RuntimeError

    with pytest.raises(RuntimeError):
        run([action_for(doc)], checkpoint=crash)
    assert run([])["phase"] == "committed"
    assert home.read_document(adapter.rpc)["version"] == 18
    assert run([], reverse=True)["phase"] == "rolled_back"
    assert home.read_document(adapter.rpc) == {**doc, "version": 19}


def test_adapter_rejects_stale_version_and_unapproved_changes(lab):
    rpc = transport(lab)
    doc = home.read_document(rpc)
    action = action_for(doc)
    with pytest.raises(ValueError):
        home.Adapter(lab.app).inspect(action)
    adapter = home.Adapter(lab.app, rpc=rpc)
    assert adapter.inspect(action) == "before"
    altered = copy.deepcopy(action)
    altered["after"]["value"]["spaces"][0]["name"] = "other"
    with pytest.raises(ValueError):
        adapter.apply(altered, reverse=False)
    home.write_document(rpc, **doc)
    assert adapter.inspect(action) == "conflict"
    with pytest.raises(ValueError):
        adapter.apply(action, reverse=False)
    assert home.read_document(rpc)["version"] == 18
