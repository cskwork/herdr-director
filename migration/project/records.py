"""Lossless edits to project records. Only changed path tokens enter the journal."""
import base64
import hashlib
import json
import os
import re
import stat
import tempfile
from pathlib import Path


def exists(path):
    try:
        path.lstat()
        return True
    except FileNotFoundError:
        return False


def owned(path, *, directory=False):
    try:
        st = path.lstat()
    except (FileNotFoundError, NotADirectoryError) as exc:
        raise ValueError(f"missing migration path: {path}") from exc
    valid = stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode) and st.st_nlink == 1
    if not valid or st.st_uid != os.getuid():
        raise ValueError(f"unsafe migration path: {path}")
    return st


def identity(path):
    st = owned(path, directory=True)
    return {"dev": st.st_dev, "ino": st.st_ino}


def slug_ok(name):
    return (isinstance(name, str) and re.fullmatch(r"[a-z0-9_-]{1,29}", name)
            and not name.startswith(("-", "cx-")) and not name.endswith("-"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def file_hash(path):
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for part in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(part)
    return h.digest()


def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def read(path):
    if not exists(path):
        return None, None
    st = owned(path)
    data = path.read_bytes()
    return data, {"mode": st.st_mode, "mtime": st.st_mtime_ns, "sha256": digest(data)}


def replace(path, data, expected, target):
    """The coordinator holds the writer lock. Recheck just before publication."""
    if data is None:
        if read(path)[1] != expected:
            raise ValueError(f"changed before removal: {path}")
        path.unlink()
    else:
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".director-edit-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fchmod(fd, stat.S_IMODE(target["mode"]))
                os.utime(fd, ns=(target["mtime"], target["mtime"]))
                os.fsync(fd)
            if read(path)[1] != expected:
                raise ValueError(f"changed before replacement: {path}")
            if expected is None:
                os.link(tmp, path)
            else:
                os.replace(tmp, path)
        finally:
            Path(tmp).unlink(missing_ok=True)
    sync(path.parent)


def _unique(items):
    result = dict(items)
    if len(result) != len(items):
        raise ValueError("duplicate key")
    return result


def _load(data, path):
    try:
        value = json.loads(data.decode(), object_pairs_hook=_unique)
        if isinstance(value, dict):
            return value
    except (ValueError, RecursionError):
        pass
    raise ValueError(f"invalid migration record: {path}")


def _evidence(meta, value, slug, field):
    if not isinstance(value, str) or not slug_ok(slug):
        raise ValueError(f"invalid {field} in {meta}")
    run = meta / "runs" / slug
    path = Path(value)
    if str(path) != value or not path.is_relative_to(run) or ".." in path.parts or path == run:
        raise ValueError(f"{field} escapes run: {run}")
    if field in ("report", "investigation_report") and (path.parent != run or path.suffix.lower() != ".md"):
        raise ValueError(f"invalid Markdown path in {run}")
    for parent in reversed(path.relative_to(meta).parents):
        owned(meta / parent, directory=True)
    st = owned(path)
    if path == run / "report.json":
        raise ValueError(f"invalid {field} target in {run}")
    if field not in ("report", "investigation_report"):
        return {"mode": st.st_mode, "mtime": st.st_mtime_ns, "sha256": file_hash(path).hex()}
    if st.st_size <= 1_000_000:
        data, state = read(path)
        try:
            if data and b"\0" not in data and data.decode().strip():
                return state
        except UnicodeError:
            pass
    raise ValueError(f"invalid Markdown evidence in {run}")


def _references(meta, relative, obj):
    """Return JSON locations, avoiding identically named fields in prose or history."""
    if relative == Path("tickets.json"):
        tickets = obj.get("tickets")
        if (type(obj.get("version")) is not int or obj["version"] != 1
                or type(obj.get("next")) is not int or obj["next"] < 1
                or not isinstance(tickets, list)):
            raise ValueError(f"invalid ticket store: {meta / relative}")
        seen = set()
        for i, ticket in enumerate(tickets):
            if (not isinstance(ticket, dict) or not isinstance(ticket.get("id"), str)
                    or not re.fullmatch(r"T-[0-9]+", ticket["id"])
                    or ticket.get("kind", "change") not in ("change", "investigation")
                    or not isinstance(ticket.get("depends_on", []), list)
                    or not all(isinstance(item, str) for item in ticket.get("depends_on", []))
                    or not isinstance(ticket.get("decisions", []), list)):
                raise ValueError(f"invalid ticket {i} in {meta / relative}")
            number = int(ticket["id"][2:])
            if number in seen or number >= obj["next"]:
                raise ValueError(f"conflicting ticket number {number} in {meta / relative}")
            seen.add(number)
            key = "investigation_report"
            if key in ticket:
                path = ticket[key]
                if not isinstance(path, str):
                    raise ValueError(f"invalid report in {meta / relative}")
                # The dev may have changed since the investigation.
                yield ("tickets", i, key), path, Path(path).parent.name
    else:
        for key in ("report", "plan", "output", "log", "output_path", "log_path"):
            value = obj.get(key)
            if value is not None and (key == "report" or isinstance(value, str) and value.startswith("/")):
                yield (key,), value, relative.parent.name


def _strings(value, location=()):
    if isinstance(value, dict):
        for key, child in value.items():
            yield None  # object key
            yield from _strings(child, location + (key,))
    elif isinstance(value, list):
        for i, child in enumerate(value):
            yield from _strings(child, location + (i,))
    elif isinstance(value, str):
        yield location


def _encoded(data):
    return base64.b64encode(data).decode("ascii")


def _edit(meta, relative, data, state, obj, actual=None, *, target=".director"):
    changes, evidence = {}, {}
    for location, value, slug in _references(meta, relative, obj):
        if not isinstance(value, str) or not Path(value).is_relative_to(meta) or value != str(Path(value)):
            raise ValueError(f"invalid path in {meta / relative}")
        current = (actual or meta) / Path(value).relative_to(meta)
        fingerprint = _evidence(actual or meta, str(current), slug, location[-1])
        tail = Path(value).relative_to(meta)
        evidence[str(tail)] = fingerprint
        changes[location] = str(meta.parent / target / tail)
    if not changes or meta.name == target:
        return None

    # Pair string tokens with locations in document order. Preserve whitespace,
    # escaping, numeric literals and every other byte in both directions.
    pieces, patches, end, size = [], [], 0, 0
    tokens = re.finditer(rb'"(?:[^"\\]|\\.)*"', data)
    for location, token in zip(_strings(obj), tokens):
        if location not in changes:
            continue
        chunk = data[end:token.start()]
        new = json.dumps(changes[location], ensure_ascii=False).encode()
        pieces.extend((chunk, new))
        size += len(chunk)
        patches.append([token.start(), size, _encoded(token.group()), _encoded(new)])
        size += len(new)
        end = token.end()
    result = b"".join(pieces) + data[end:]
    if len(patches) != len(changes):
        raise ValueError(f"invalid path tokens in {meta / relative}")
    return {"kind": "project.record", "args": {"file": str(relative), "patches": patches, "evidence": evidence},
            "before": state, "after": dict(state, sha256=digest(result))}


def plan(meta, *, target=".director"):
    actions, reports = [], {}
    for name in ("lead-state.md", "learned.md", "memory.md", ".gitignore", "dev-number.lock"):
        if exists(meta / name):
            owned(meta / name)
    runs = meta / "runs"
    files = []
    if exists(runs):
        owned(runs, directory=True)
        for run in sorted(runs.iterdir()):
            if run.is_symlink():
                raise ValueError(f"linked run: {run}")
            if run.is_dir():
                owned(run, directory=True)
                files.append(run / "report.json")
    files.append(meta / "tickets.json")
    for path in files:
        data, state = read(path)
        if state is None:
            continue
        obj = _load(data, path)
        if path.name == "report.json":
            reports[path.parent.name] = obj.get("report")
        else:
            # Confirmation tokens bind the ticket, manifest and Markdown. Changing
            # the two paths expires outstanding confirmations without editing decisions.
            for location, value, slug in _references(meta, Path("tickets.json"), obj):
                ticket = obj["tickets"][location[1]]
                if ticket.get("kind") == "investigation" and reports.get(slug) != value:
                    raise ValueError(f"mismatched report in {runs / slug}")
        action = _edit(meta, path.relative_to(meta), data, state, obj, target=target)
        if action:
            actions.append(action)
    return actions


def _patched(data, patches, reverse):
    parts, end = [], 0
    for start, offset, old, new in patches:
        if reverse:
            start, old, new = offset, new, old
        old = base64.b64decode(old, validate=True)
        if start < end or data[start:start + len(old)] != old:
            raise ValueError("invalid record patch")
        parts.extend((data[end:start], base64.b64decode(new, validate=True)))
        end = start + len(old)
    return b"".join(parts) + data[end:]


def inspect(root, action, *, source=".claudex", target=".director"):
    meta = root / target
    args = action["args"]
    relative = Path(args["file"])
    if relative != Path("tickets.json") and not (
            len(relative.parts) == 3 and relative.parts[0] == "runs"
            and slug_ok(relative.parts[1]) and relative.name == "report.json"):
        raise ValueError(f"invalid record under {meta}")
    path = meta / relative
    for parent in reversed(relative.parents):
        owned(meta / parent, directory=True)
    data, state = read(path)
    reverse = state == action["after"]
    if state is None or not reverse and state != action["before"]:
        raise ValueError(f"record changed: {path}")
    result = _patched(data, args["patches"], reverse)
    original = result if reverse else data
    # Reconstruct the only permitted edit from the original JSON and current
    # evidence. Never trust a journal-supplied replacement or evidence path.
    expected = _edit(root / source, relative, original, dict(state, sha256=digest(original)),
                     _load(original, path), actual=meta, target=target)
    if expected != action:
        raise ValueError(f"record or evidence changed: {path}")
    return ("after" if reverse else "before"), lambda: replace(
        path, result, state, action["before" if reverse else "after"])
