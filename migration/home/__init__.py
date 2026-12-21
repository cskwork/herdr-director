"""Plan and apply the private app-home cutover. No live discovery or installation."""
import base64
import ctypes
import errno
import hashlib
import json
import os
import re
import stat
import sys
from pathlib import Path

from .drain import gate
from .herdr import document_state, read_document, rebind, write_document
from .journal import atomic_write, decode, encode, identity, owned, run, sync_directory

__all__ = ["Adapter", "gate", "plan", "read_document", "rebind", "run", "write_document"]

_STORE = re.compile(r"claudex\.(?:layout|panes|files|files\.view|(?:files\.tab|tickets\.view|brief)\..+)")
_SHARED = {"claudex.rev", "claudex.settings.rev", "claudex.editor.wrap"}


def _rename(src, dst):
    # Both platforms have an exclusive directory rename. Never replace an empty
    # directory that appeared between the last inspection and the syscall.
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform == "darwin":
        move, cwd, flag = getattr(libc, "renameatx_np", None), -2, 4
    elif sys.platform.startswith("linux"):
        move, cwd, flag = getattr(libc, "renameat2", None), -100, 1
    else:
        move = None
    if not move:
        raise BlockingIOError(f"Exclusive rename unavailable for {src}")
    if move(cwd, os.fsencode(src), cwd, os.fsencode(dst), flag):
        code = ctypes.get_errno()
        if code in (errno.EEXIST, errno.ENOTEMPTY):
            raise ValueError(f"Destination occupied: {dst}")
        raise OSError(code, os.strerror(code), str(src))
    sync_directory(src.parent)


def _file(path):
    info = owned(path)
    raw = path.read_bytes()
    return raw, {"type": "file", "mode": stat.S_IMODE(info.st_mode), "sha256": hashlib.sha256(raw).hexdigest()}


def _changes(path, raw):
    """Keep unknown values out of the journal, including other mods' shared settings.

    Record only the exact old and new JSON tokens (keys and the layout stamp).
    All offsets are in the original UTF-8 bytes. The entire document is validated first.
    """
    obj = decode(raw, path)
    decoder = json.JSONDecoder()
    text = raw.decode("utf-8")
    offset = text.index("{") + 1
    changes = []
    cursor = 0
    byte_pos = 0

    def change(start, end, value):
        nonlocal cursor, byte_pos
        byte_pos += len(text[cursor:start].encode())
        token = text[start:end].encode()
        changes.append([byte_pos, base64.b64encode(token).decode(), base64.b64encode(encode(value)).decode()])
        cursor, byte_pos = end, byte_pos + len(token)

    for name in obj:
        start = text.index('"', offset)
        _, end = decoder.raw_decode(text, start)
        value_start = text.index(":", end) + 1
        while text[value_start].isspace():
            value_start += 1
        value, offset = decoder.raw_decode(text, value_start)
        managed = name in _SHARED if path.name == "shared.json" else _STORE.fullmatch(name)
        if not managed:
            continue
        target = "director." + name[len("claudex."):]
        if target in obj:
            raise ValueError(f"Duplicate destination key in {path}")
        change(start, end, target)
        if name == "claudex.layout" and value == "claudex-8":
            change(value_start, offset, "director-8")
    return changes


def _patch(raw, changes, reverse):
    output = bytearray()
    cursor = 0
    for pos, old, new in changes:
        if type(pos) is not int:
            raise ValueError("Invalid token position")
        old, new = base64.b64decode(old, validate=True), base64.b64decode(new, validate=True)
        if reverse:
            pos += cursor - len(output)
            old, new = new, old
        if pos < cursor or not raw.startswith(old, pos):
            raise ValueError("Invalid token patch")
        output.extend(raw[cursor:pos])
        output.extend(new)
        cursor = pos + len(old)
    output.extend(raw[cursor:])
    return bytes(output)


def plan(home: Path) -> list:
    """Read only the data directory identity and recognized Herdr settings files."""
    owned(home, directory=True)
    data = home / "data"
    if not os.path.lexists(data):
        return []
    owned(data, directory=True)
    src, dst = data / "claudex", data / "director"
    if os.path.lexists(dst):
        owned(dst, directory=True)
        if os.path.lexists(src):
            raise ValueError(f"Both data directories exist in {data}")
        return []
    if not os.path.lexists(src):
        return []
    original = identity(src)
    steps = [{"kind": "home.rename", "args": {"src": str(src), "dst": str(dst)},
              "before": {str(src): original, str(dst): None}, "after": {str(src): None, str(dst): original}}]
    files = sorted(p for p in src.iterdir() if p.match("store-*.json"))
    if os.path.lexists(home / "shared.json"):
        files.append(home / "shared.json")
    for path in files:
        raw, before = _file(path)
        changes = _changes(path, raw)
        if changes:
            output = _patch(raw, changes, False)
            target = dst / path.name if path.parent == src else path
            steps.append({"kind": "home.settings", "args": {"path": str(target), "changes": changes},
                          "before": before, "after": {**before, "sha256": hashlib.sha256(output).hexdigest()}})
    return steps


class Adapter:
    def __init__(self, root: Path, *, rpc=None):
        self.root = root
        self.identity = identity(root)
        self.rpc = rpc

    def _inspect(self, action):
        if identity(self.root) != self.identity:
            raise ValueError(f"Changed app home: {self.root}")
        if (not isinstance(action, dict) or set(action) != {"kind", "args", "before", "after"}
                or not all(isinstance(action[k], dict) for k in ("args", "before", "after"))):
            raise ValueError("Invalid home action")
        args, before, after = action["args"], action["before"], action["after"]
        kind = action["kind"]
        if kind == "home.document":
            return document_state(action, self.rpc)
        data = self.root / "data"
        src, dst = data / "claudex", data / "director"
        if kind == "home.rename":
            original = before.get(str(src))
            if (args != {"src": str(src), "dst": str(dst)} or not isinstance(original, dict)
                    or set(original) != {"dev", "ino"} or any(type(n) is not int for n in original.values())
                    or before != {str(src): original, str(dst): None}
                    or after != {str(src): None, str(dst): original}):
                raise ValueError(f"Invalid rename in {data}")
            owned(data, directory=True)
            actual = {str(p): identity(p) if os.path.lexists(p) else None for p in (src, dst)}
            return ("before" if actual == before else "after" if actual == after else "conflict"), None
        if kind != "home.settings" or set(args) != {"path", "changes"} or not isinstance(args["path"], str):
            raise ValueError("Invalid home operation")
        path = Path(args["path"])
        if path != self.root / "shared.json" and not (path.parent == dst and path.match("store-*.json")):
            raise ValueError(f"Out-of-scope settings: {path}")
        if not os.path.lexists(path):
            return "conflict", None
        owned(path.parent, directory=True)
        raw, actual = _file(path)
        if actual not in (before, after):
            return "conflict", None
        reverse = actual == after
        try:
            output = _patch(raw, args["changes"], reverse)
        except (ValueError, TypeError, OverflowError):
            raise ValueError(f"Invalid settings patch: {path}") from None
        # Reject forged journals even when their claimed bytes and hashes agree.
        if (not args["changes"] or _changes(path, output if reverse else raw) != args["changes"]
                or {**actual, "sha256": hashlib.sha256(output).hexdigest()} != (before if reverse else after)):
            raise ValueError(f"Invalid settings conversion: {path}")
        return ("after" if reverse else "before"), output

    def inspect(self, action: dict) -> str:
        return self._inspect(action)[0]

    def apply(self, action: dict, *, reverse: bool) -> None:
        state, result = self._inspect(action)
        args = action["args"]
        if type(reverse) is not bool or state != ("after" if reverse else "before"):
            raise ValueError(f"Unexpected state for {action['kind']} in {self.root}")
        if action["kind"] == "home.rename":
            src, dst = Path(args["src"]), Path(args["dst"])
            if reverse:
                src, dst = dst, src
            _rename(src, dst)
        elif action["kind"] == "home.document":
            if not reverse and result != args["version"]:
                raise ValueError("Stale herdr-app document version")
            write_document(self.rpc, version=result, value=action["before" if reverse else "after"]["value"])
        else:
            path = Path(args["path"])

            def verify():
                if self.inspect(action) != state:
                    raise ValueError(f"Settings changed during write: {path}")

            atomic_write(path, result, action["before"]["mode"], verify)
