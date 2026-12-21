"""Evaluate a fresh coordinator observation without asking any terminal to do work."""
from pathlib import Path
from typing import Optional

from .journal import owned


def _require(condition, reason):
    if not condition:
        raise BlockingIOError(f"Migration deferred: {reason}")


def _path(value):
    _require(isinstance(value, str) and value.startswith("/") and "\0" not in value, "invalid project path")
    path = Path(value)
    _require(str(path) == value and path.resolve() == path, "ambiguous project path")
    return path


def _shell(argv):
    return (len(argv) in (1, 2) and Path(argv[0]).name.lstrip("-") in ("sh", "bash", "zsh", "fish", "dash", "ksh")
            and (len(argv) == 1 or argv[1] in ("-i", "-l", "-il", "-li")))


def gate(home: Path, *, project: Optional[Path], probe) -> None:
    owned(home, directory=True)
    if project is not None:
        owned(project, directory=True)
    evidence = probe()
    _require(isinstance(evidence, dict) and evidence.get("complete") is True
             and not evidence.get("stale"), "incomplete observation")
    _require(type(evidence.get("window_closed")) is bool and (project is not None or evidence["window_closed"]),
             "window still open or unknown. Quit Herdr and leave its local core running.")
    terms, leads, blockers = (evidence.get(key) for key in ("terminals", "leads", "blockers"))
    _require(isinstance(terms, list) and isinstance(leads, dict) and isinstance(blockers, list),
             "missing session or writer evidence")

    for item in blockers:
        _require(isinstance(item, dict) and "project" in item and isinstance(item.get("reason"), str)
                 and item["reason"].strip(), "invalid writer evidence")
        owner = None if item["project"] is None else _path(item["project"])
        _require(project is not None and owner is not None and owner != project,
                 "outstanding writer or send. Wait for the active claim to finish.")

    active = {}
    for address, entry in leads.items():
        _require(isinstance(address, str) and address and isinstance(entry, dict), "invalid lead registry")
        ended = entry.get("ended_at")
        if ended is not None:
            _require(type(ended) is int and ended > 0, "invalid lead end stamp")
            continue
        active[address] = _path(entry.get("project"))

    seen = set()
    for term in terms:
        _require(isinstance(term, dict), "invalid terminal record")
        address = term.get("address")
        _require(isinstance(address, str) and address and address not in seen, "missing or duplicate terminal")
        seen.add(address)
        reason = f"unverified or active terminal {address}"
        _require(not term.get("stale"), reason)
        if term.get("state") in ("exited", "dead"):
            _require(address not in active, reason)
            continue
        _require(term.get("state") == "live", reason)
        labels, argv, status = term.get("labels", {}), term.get("argv", []), term.get("status")
        _require(isinstance(labels, dict) and all(isinstance(k, str) and isinstance(v, str) for k, v in labels.items())
                 and isinstance(argv, list) and all(isinstance(v, str) for v in argv)
                 and (status is None or (isinstance(status, dict) and isinstance(status.get("state"), str))), reason)
        cwd = _path(term["cwd"]) if term.get("cwd") is not None else None
        owners = {active[address]} if address in active else set()
        marked = False
        for ns in ("claudex", "director"):
            if ns + ".project" in labels:
                owners.add(_path(labels[ns + ".project"]))
            if ns + ".role" in labels:
                _require(labels[ns + ".role"] in ("lead", "feed", "dev"), reason)
                role = labels[ns + ".role"]
                state = (status or {}).get("state")
                if state not in ("working", "idle", "blocked", "starting"):
                    state = "live"
                reason = f"{reason} ({role}, {state}). Finish the session and exit the agent first."
                marked = True
            if ns + ".marker" in labels:
                _require(labels[ns + ".marker"].startswith((ns + "-lead-", ns + "-feed-")), reason)
                marked = True
            if any(arg.startswith((ns + "-lead-", ns + "-feed-")) for arg in argv):
                marked = True
        worktree = False
        if cwd:
            for parent in (cwd, *cwd.parents):
                if parent.name in (".claudex", ".director"):
                    owners.add(parent.parent)
                    worktree = True
            moving = (home / section / name for section in ("mods", "data") for name in ("claudex", "director"))
            _require(not any(path == cwd or path in cwd.parents for path in moving), reason)
        _require(len(owners) <= 1, reason)
        owner = next(iter(owners), None)
        in_scope = project is not None and cwd is not None and (cwd == project or project in cwd.parents)
        if project is not None and owner is not None and owner != project:
            _require(not in_scope, reason)
            continue
        if not (marked or owners or in_scope):
            _require(cwd is not None and (argv or status), reason)
            continue
        # Even an idle agent holds callbacks. Only an identifiable interactive shell outside
        # the moving tree can remain, and never while the registry still lists a live lead.
        _require(cwd is not None and not worktree and address not in active
                 and not status and not term.get("pending_send") and not term.get("pending_input")
                 and _shell(argv) and not term.get("foreground"), reason)

    for address, owner in active.items():
        _require(address in seen or (project is not None and owner != project), f"missing lead {address}")
