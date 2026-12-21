"""Opt-in Herdr chrome. Only operate on the window selected by the calling mod."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time

VERSION = "0.1.21"
MAIN = "08cdd5c44005cc9ab5c12ced4b085ecd10c9e3bf55b3db2873c03cd3c8e25036"
CLONE = "318a937fd383ac7c3d425743b3db1d7ddfbe3c4b071a01178910c761cd5f4fd0"
MODS = {
    "tabs": "210e70ff63570c2ca0ec9c1064b02534533c5af8d2c6bfd88e0fc58a37b51bff",
    "pane": "48d90956538fdb799ec7c5cc3e895219f512c4a535211619e52fa6df60dc49a3",
}
UNSUPPORTED = "Unrecognized Herdr version or files. Director layout requires Herdr 0.1.21."
PERSONAL = "Your current layout is personal or unsupported. Select Herdr (main) first."
EDITED = "The Director copy has changes. It was kept. Switch layouts in Herdr and review your copy."
PICTURE = 'globalThis[Symbol.for("director.picture")]?.'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read(path):
    if not os.path.lexists(path):
        return None
    require(not path.is_symlink() and path.is_file(), f"Unexpected link or file at {path.name}.")
    return path.read_bytes()


def replace(path, before, after):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as out:
        out.write(after)
    try:
        require(read(path) == before, f"{path.name} changed. Please retry.")
        os.replace(out.name, path)
    finally:
        Path(out.name).unlink(missing_ok=True)


def files(folder):
    require(not folder.is_symlink() and folder.is_dir(), EDITED)
    return {p.name: read(p) for p in sorted(folder.iterdir())}


def fingerprint(folder):
    return {name: digest(raw) for name, raw in files(folder).items()}


def once(raw, old, new):
    require(raw.count(old.encode()) == 1, UNSUPPORTED)
    return raw.replace(old.encode(), new.encode())


def patch(kind, raw):
    if kind == "pane":
        return once(raw, "const pic = icon(p.program, 14,",
                    f"const pic = icon({PICTURE}(all, p.tab, p) ?? p.program, 14,")
    raw = b'import { syncTabs } from "./layout.js";\n' + raw
    raw = once(raw, "const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();",
               "if (!checking()) syncTabs(cx, allPanes);\n    const root = layout(), sidebar = findNode(root, SIDEBAR.id), w = window();")
    for var, pad in [("tab", "\n        "), ("c", "\n      ")]:
        anchor = 'const program = lead?.program;'
        # Use the distinct finder at each site. label(), sheet colors and status still see the real lead.
        finder = f'?? allPanes.find(p => p.tab === {var}.id);'
        raw = once(raw, finder + pad + anchor,
                   finder + pad + f'const program = {PICTURE}(allPanes, {var}.id) ?? lead?.program;')
    return raw


def owners():
    # PaneInfo omits mod props. Read them on pane changes from the window's local core.
    env = {k: v for k, v in os.environ.items() if not k.startswith("HC_") or k == "HC_SESSION"}
    request = {"jsonrpc": "2.0", "id": 1, "method": "doc.get", "params": {"name": "herdr-app"}}
    reply = subprocess.run(["hc", "connect"], input=json.dumps(request) + "\n", text=True, env=env,
                           capture_output=True, check=True, timeout=4)
    result = []
    for space in json.loads(reply.stdout)["result"]["value"]["spaces"]:
        if space.get("machine"):
            continue
        for tab in space["tabs"]:
            stack = [tab["root"]]
            while stack:
                node = stack.pop()
                stack.extend(node.get("children", []))
                content = node.get("content", {})
                props = content.get("props") or {}
                if content.get("mod") == "director" and isinstance(props, dict) and props.get("space") == space["id"]:
                    part = props.get("part", "main")
                    if part in ("main", "board"):
                        result.append(dict(space=space["id"], tab=tab["id"], pane=node["id"], part=part))
    return result


class Layout:
    def __init__(self, home):
        self.home = home
        self.manifest = home / "data/director/layout.json"
        self.settings = home / "settings.json"
        self.main = home / "layouts/main.json"
        self.endpoint = home / "herdr-app.sock"

    def app(self, *args):
        env = dict(os.environ, HERDR_APP_HOME=str(self.home))
        result = subprocess.run(["herdr-app", *args], env=env, capture_output=True, text=True, timeout=10)
        require(result.returncode == 0, result.stderr.strip() or "Herdr did not confirm the layout change.")
        return result.stdout.strip()

    def status(self, clean=False):
        status = json.loads(self.app("status"))
        if clean:
            require(not status.get("errors"), "Herdr reported errors. Check Herdr status before retrying.")
        return status["layout"]

    def command(self, active, command, **args):
        require(self.status() == active, "Layout changed. Please retry.")
        require(json.loads(self.app("do", command, json.dumps(args))).get("ok") is True,
                f"Herdr refused {command}.")

    def sources(self):
        require(self.app("--version") == "herdr-app " + VERSION and digest(read(self.main) or b"") == MAIN, UNSUPPORTED)
        sources = {}
        for kind, expected in MODS.items():
            src = files(self.home / "mods" / ("sheet-" + kind))
            content = b"".join(k.encode() + b"\0" + v for k, v in src.items()
                               if k not in ("gpui-kit.d.ts", "jsconfig.json"))
            require(digest(content) == expected, UNSUPPORTED)
            sources[kind] = src
        return sources

    def paths(self, record):
        name = record["name"]
        require(re.fullmatch(r"director-[0-9a-f]{12}", name) and record["previous"] == "main",
                "Invalid Director layout record.")
        return {"layout": self.main.with_name(name + ".json"),
                **{k: self.home / "mods" / (name + "-" + k) for k in MODS}}

    def unchanged(self, path, kind, expected):
        if kind == "layout":
            return digest(read(path) or b"") == expected
        actual = fingerprint(path)
        # Herdr regenerates its types in personal mods on updates. Accept only the
        # exact replacement shipped by the current host, never arbitrary edits.
        types = "gpui-kit.d.ts"
        if types in actual and actual[types] != expected.get(types):
            if actual[types] == digest(read(self.home / types) or b""):
                expected = {**expected, types: actual[types]}
        return actual == expected

    def check(self, record):
        for kind, path in self.paths(record).items():
            require(self.unchanged(path, kind, record["files"][kind]), EDITED)
        settings = json.loads(read(self.settings) or b"{}")
        require(settings.get("layouts", {}).get(record["name"]) == record["options"], EDITED)

    def restore(self, record, target, offline=False):
        name = record["name"]
        if offline:
            path = self.home / "shared.json"
            raw = read(path)
            shared = json.loads(raw or b"{}")
            if shared.get("layout") == name:
                shared["layout"] = target
                replace(path, raw, json.dumps(shared).encode())
        elif self.status() == name:
            self.command(name, "layout.switch", name=target)
            require(self.status() == target, "Could not restore the previous layout.")
        raw = read(self.settings)
        settings = json.loads(raw or b"{}")
        options = settings.get("layouts", {})
        if name in options and options[name] == record["options"]:
            del options[name]
            original = record["settings"].encode()
            replace(self.settings, raw, original if settings == json.loads(original)
                    else (json.dumps(settings, indent=2, ensure_ascii=False) + "\n").encode())
        for kind, path in self.paths(record).items():
            if kind not in record["files"] or not os.path.lexists(path):
                continue
            if not self.unchanged(path, kind, record["files"][kind]):
                continue
            if kind == "layout":
                path.unlink()
            else:
                for child in path.iterdir():
                    if child.name in record["files"][kind] or child.name == "gpui-kit.d.ts":
                        child.unlink()
                path.rmdir()

    def enable(self, old, raw, active):
        sources = self.sources()
        self.status(clean=True)
        name = "director-" + secrets.token_hex(6)
        settings = (read(self.settings) or b"{}").decode()
        options = json.loads(settings).get("layouts", {})
        record = dict(name=name, previous="main", version=VERSION, files={}, options=options.get("main"),
                      settings=old["settings"] if old else settings)
        paths = self.paths(record)
        require(name not in options and not any(os.path.lexists(p) for p in paths.values()), EDITED)
        pending = None
        try:
            for kind, src in sources.items():
                dest = paths[kind]
                source = "sheet-" + kind
                meta = dict(json.loads(src["mod.json"]), cloned_from=dict(name=source, version=VERSION))
                src["mod.json"] = json.dumps(meta, indent=2).encode()
                if kind == "tabs":
                    js = src["main.js"].replace(b"mods/sheet-tabs/", f"mods/{dest.name}/".encode())
                    src["main.js"] = js.replace(b'mod: "sheet-tabs"', f'mod: "{dest.name}"'.encode())
                record["files"][kind] = {k: digest(v) for k, v in src.items()}
                self.command(active, "mod.clone", name=source, **{"as": dest.name})
                require(files(dest) == src, EDITED)
                patched = patch(kind, src["main.js"])
                if kind == "tabs":
                    helper = read(Path(__file__).with_name("layout.js"))
                    with (dest / "layout.js").open("xb") as out:
                        out.write(helper)
                    record["files"][kind]["layout.js"] = digest(helper)
                replace(dest / "main.js", src["main.js"], patched)
                record["files"][kind]["main.js"] = digest(patched)
                require(fingerprint(dest) == record["files"][kind], EDITED)
            # Save the previous choice and options before the first command which can switch windows.
            record["files"]["layout"] = CLONE
            pending = json.dumps(dict(pending=record, previous=old)).encode()
            replace(self.manifest, raw, pending)
            self.command(active, "layout.clone", name="main", **{"as": name})
            before = layout = read(paths["layout"])
            require(digest(layout or b"") == CLONE, UNSUPPORTED)
            self.check(record)
            for k in MODS:
                layout = once(layout, f'"mod": "sheet-{k}"', f'"mod": "{paths[k].name}"')
            replace(paths["layout"], before, layout)
            record["files"]["layout"] = digest(layout)
            # Herdr records the last successfully parsed tree beside its private clicks.
            # Read only. A window with no clicks may have no state file yet.
            state = paths["layout"].parent / ".state" / paths["layout"].name
            for attempt in range(10):
                time.sleep(0.5)
                saved = read(state)
                if (saved is None and attempt >= 1) or (saved and json.loads(saved).get("file") == json.loads(layout)):
                    break
            else:
                raise ValueError("Herdr did not load the Director renderers.")
            require(self.status(clean=True) == name, "Herdr did not activate the copy.")
            self.check(record)
            replace(self.manifest, pending, json.dumps(record).encode())
        except Exception:
            self.restore(record, active)
            if pending and read(self.manifest) == pending:
                self.finish_pending(pending, old)
            raise
        if old:
            self.restore(old, "main")
        return {"enabled": True}

    def window_closed(self):
        if not os.path.lexists(self.endpoint):
            return True
        require(self.endpoint.is_socket() and not self.endpoint.is_symlink(), "Cannot verify the Herdr window.")
        with socket.socket(socket.AF_UNIX) as probe:
            probe.settimeout(1)
            try:
                probe.connect(str(self.endpoint))
            except (FileNotFoundError, ConnectionRefusedError):
                return True
        return False

    def finish_pending(self, pending, previous):
        if previous:
            replace(self.manifest, pending, json.dumps(previous).encode())
        else:
            self.manifest.unlink()

    def run(self, action):
        raw = read(self.manifest)
        old = json.loads(raw) if raw else None
        offline = action == "uninstall" and self.window_closed()
        if old and "pending" in old:
            # A quit interrupted cloning. Accept only the exact original or patched copy.
            record, previous = old["pending"], old["previous"]
            paths = self.paths(record)
            if previous:
                self.paths(previous)
            target = previous["name"] if previous else record["previous"]
            tree = read(paths["layout"])
            if tree and digest(tree) != CLONE:
                original = tree
                for k in MODS:
                    original = once(original, f'"mod": "{paths[k].name}"', f'"mod": "sheet-{k}"')
                require(digest(original) == CLONE, EDITED)
                record["files"]["layout"] = digest(tree)
            self.restore(record, target, offline)
            self.finish_pending(raw, previous)
            old, raw = previous, read(self.manifest)
        if old:
            self.paths(old)
        if action in ("disable", "uninstall"):
            if not old:
                return {"enabled": False}
            try:
                self.check(old)
            except (ValueError, OSError):
                if action != "uninstall":
                    raise
                return {"message": EDITED}
            self.restore(old, old["previous"], offline)
            self.manifest.unlink()
            return {"enabled": False}
        active = self.status()
        if old:
            self.check(old)
        if action == "status":
            if old:
                try:
                    self.sources()
                    stale = (old["version"] != VERSION or old["files"]["tabs"].get("layout.js") !=
                             digest(read(Path(__file__).with_name("layout.js"))))
                except (ValueError, OSError):
                    stale = True
                return dict(enabled=True, stale=stale, selected=active == old["name"])
            if active != "main":
                return dict(enabled=False, message=PERSONAL)
            self.sources()
            return dict(enabled=False)
        require((action == "enable" and not old and active == "main")
                or (action == "refresh" and old and active == old["name"]), PERSONAL)
        return self.enable(old, raw, active)


def main(home, action):
    if action == "owners":
        return owners()
    layout = Layout(home)
    if action == "uninstall" and not layout.manifest.exists():
        return {}
    with layout.manifest.with_suffix(".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return layout.run(action)


if __name__ == "__main__":
    try:
        print(json.dumps(main(Path(sys.argv[1]), sys.argv[2])))
    except Exception as error:
        sys.exit(str(error))
