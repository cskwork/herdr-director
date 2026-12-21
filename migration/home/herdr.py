"""Version-checked updates of an explicitly selected local Herdr core document."""
import json

from .journal import encode


def _version(number):
    if type(number) is not int or not 0 <= number < 2**64:
        raise ValueError("Invalid herdr-app document version")
    return number


def _id(name):
    if not isinstance(name, str) or not name:
        raise ValueError("Invalid herdr-app identifier")
    return name


def _blocks(value):
    """Validate the known containment edges. Never walk arbitrary fields such as props."""
    if not isinstance(value, dict) or not isinstance(value.get("spaces"), list):
        raise ValueError("Invalid herdr-app spaces")
    blocks = {}
    seen = set()

    def register(obj):
        if not isinstance(obj, dict):
            raise ValueError("Invalid herdr-app node")
        name = _id(obj.get("id"))
        if name in seen:
            raise ValueError(f"Duplicate herdr-app identifier {name}")
        seen.add(name)
        return name

    for space in value["spaces"]:
        register(space)
        if not isinstance(space.get("tabs"), list):
            raise ValueError("Invalid herdr-app tabs")
        for tab in space["tabs"]:
            tab_id = register(tab)
            root = tab.get("root")
            stack = [root]
            while stack:
                node = stack.pop()
                # Herdr gives the root row the tab's own ID.
                if node is root and isinstance(node, dict) and node.get("id") == tab_id:
                    name = tab_id
                else:
                    name = register(node)
                kind = node.get("type")
                if kind in ("row", "column", "stack"):
                    if not isinstance(node.get("children"), list) or "content" in node:
                        raise ValueError(f"Invalid herdr-app container {name}")
                    stack.extend(node["children"])
                elif kind == "block":
                    content = node.get("content")
                    if (not isinstance(content, dict) or "children" in node
                            or ("terminal" in content) == ("mod" in content)):
                        raise ValueError(f"Invalid herdr-app block {name}")
                    _id(content.get("mod", content.get("terminal")))
                    blocks[name] = content
                else:
                    raise ValueError(f"Unknown herdr-app node type at {name}")
    return blocks


def _copy(document):
    if not isinstance(document, dict) or set(document) != {"version", "value"}:
        raise ValueError("Invalid herdr-app result")
    _version(document["version"])
    try:
        raw = encode(document["value"])
        if len(raw) > 1024 * 1024:
            raise ValueError
        value = json.loads(raw)
    except (TypeError, ValueError, RecursionError):
        raise ValueError("Invalid or oversized herdr-app value") from None
    _blocks(value)
    return {"version": document["version"], "value": value}


def rebind(document: dict, *, pane_ids: set) -> dict:
    result = _copy(document)
    if not isinstance(pane_ids, set):
        raise ValueError("Expected a set of approved pane IDs")
    blocks = _blocks(result["value"])
    for name in pane_ids:
        content = blocks.get(_id(name))
        if not content or content.get("mod") not in ("claudex", "director"):
            raise ValueError(f"Missing or foreign herdr-app pane {name}")
        content["mod"] = "director"
    if len(encode(result["value"])) > 1024 * 1024:
        raise ValueError("Oversized rebound herdr-app document")
    return result


def read_document(rpc) -> dict:
    return _copy(rpc("doc.get", {"name": "herdr-app"}))


def write_document(rpc, *, version: int, value: dict) -> int:
    doc = _copy({"version": version, "value": value})
    expected = encode(doc["value"])
    reply = rpc("doc.set", {"name": "herdr-app", **doc})
    if not isinstance(reply, dict) or _version(reply.get("version")) <= version:
        raise ValueError("Invalid doc.set response for herdr-app")
    current = read_document(rpc)
    if current["version"] != reply["version"] or encode(current["value"]) != expected:
        raise ValueError("Conflicting herdr-app document readback")
    return current["version"]


def document_state(action, rpc):
    if not callable(rpc):
        raise ValueError("Missing herdr-app transport")
    args = action["args"]
    if set(args) != {"core_id", "version", "pane_ids"}:
        raise ValueError("Invalid herdr-app document arguments")
    _id(args["core_id"])
    names = args["pane_ids"]
    if not isinstance(names, list) or not names or len({_id(n) for n in names}) != len(names):
        raise ValueError("Missing or duplicate herdr-app pane IDs")
    if any(set(action[k]) != {"value"} for k in ("before", "after")):
        raise ValueError("Invalid herdr-app document action")
    before, after = (action[k]["value"] for k in ("before", "after"))
    version = _version(args["version"])
    target = rebind({"version": version, "value": before}, pane_ids=set(names))
    if encode(target["value"]) != encode(after) or encode(before) == encode(after):
        raise ValueError("Unexpected change to herdr-app document")
    doc = read_document(rpc)
    # A forward write must still hold the planned version. Recovery after a write and
    # undo bind to the exact resulting content and a strictly newer version.
    if doc["version"] == version and encode(doc["value"]) == encode(before):
        return "before", version
    if doc["version"] > version and encode(doc["value"]) == encode(after):
        return "after", doc["version"]
    if doc["version"] >= version + 2 and encode(doc["value"]) == encode(before):
        return "before", doc["version"]
    return "conflict", doc["version"]
