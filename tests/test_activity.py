"""Feed activity uses hc events and only reports on its own terminal."""
import json
from pathlib import Path
import runpy

monitor = runpy.run_path(str(Path(__file__).resolve().parents[1] / "mods/director/activity.py"))["monitor"]


def terminal(address, state="idle", **labels):
    return {"address": address, "state": "live", "labels": labels,
            "reported": bool(state), "status": {"state": state} if state else None}


def dev(address, state="working", project="/repo"):
    return terminal(address, state, **{"director.role": "dev", "director.project": project})


def lead(tab="tab", state="idle"):
    return terminal("t1", state, **{"director.marker": "director-lead-1", "herdr.tab": tab})


def event(address, kind, /, **data):
    return {"method": "event", "params": {"terminal": address, "type": kind, "data": data}}


def reports(capsys, messages, states):
    monitor(map(json.dumps, messages), "tab", "/repo")
    assert capsys.readouterr().out == "".join(
        f"\033]7501;state={state}:app=director\007" for state in states.split())


def test_overlapping_devs_only_clear_after_last_worker(capsys):
    reports(capsys, [
        {"terminals": [lead(), dev("t2"), dev("t3", "idle"), dev("t4", "blocked")]},
        event("t3", "status", status={"state": "working"}),
        event("t2", "status", status={"state": "done"}),
        event("t3", "finished"),
        event("t3", "removed"),
        event("t5", "created", **dev("t5")),
        event("t5", "status", status={"state": "blocked"}),
    ], "working idle working idle")


def test_only_live_local_project_work_and_follow_the_lead(capsys):
    other = dev("t3", project="/repo/other")
    reports(capsys, [
        {"terminals": [lead(), dev("remote/t2"), other, dict(dev("t4"), state="finished"),
                       terminal("t5", "working"), dev("t6", "done"), dev("t7", "error")]},
        event("t1", "labels", labels={**lead()["labels"], "director.project": "/repo/other"}),
        event("t3", "labels", labels={"director.role": "dev", "director.project": "/outside"}),
        event("t3", "status", status={"state": "working"}),
        {"terminals": [lead(), dev("t8")]},
        {"terminals": []},
    ], "idle working idle working idle")


def test_background_work_can_outlast_the_lead_turn(capsys):
    reports(capsys, [
        {"terminals": [lead("another-tab", "working"), dict(terminal("t2", None), parent="t1")]},
        {"terminals": [lead(state="working")]},
        event("t1", "status", status={"state": "idle"}, records={"shell": {"state": "working"}}),
        event("t1", "status", status={"state": "idle"}, records={}),
        event("t2", "created", **dict(terminal("t2", None), parent="t1")),
        event("t3", "created", **dict(terminal("t3", "idle"), parent="t1")),
        event("t2", "finished"),
        event("t3", "status", status={"state": "working"}),
        event("t3", "removed"),
        event("t4", "created", **dict(dev("t4", project="/elsewhere"), parent="t1")),
    ], "idle working idle working idle working idle")


def test_split_marker_before_labels_and_anonymous_commands(capsys):
    split = dict(terminal("t1", **{"herdr.tab": "tab"}), argv=["bash", "-c", "run", "director-lead-1"])
    reports(capsys, [
        {"terminals": [split, dict(terminal("t2", None), parent="t1")]},
        event("t2", "status", reported=True, status=None),
        event("t1", "status", status={"state": "working"}),
        event("t1", "labels", labels={"herdr.tab": "elsewhere"}),
        event("t1", "labels", labels={"herdr.tab": "tab", "director.role": "dev"}),
    ], "working idle working idle")
