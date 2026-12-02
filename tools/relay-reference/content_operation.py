"""Content reader adapter: legacy mc_resources or slim profile direct read."""
import json
import os
from pathlib import Path
import sys

PROFILE_CONTENT_ERROR_CODES = [
    "CONTENT_KEY_NOT_FOUND",
    "CONTENT_PATH_INVALID",
    "CONTENT_TOPIC_NOT_FOUND",
    "QUERY_ARGUMENTS_INVALID",
]

OPERATIONS = {
    "content.read": {
        "inputSchema": {
            "type": "object",
            "required": ["topic"],
            "additionalProperties": False,
            "properties": {
                "topic": {"type": "string"},
                "key": {"type": "string"},
                "options": {"type": "object"},
            },
        },
        "outputSchema": {"type": "object"},
        "errorCodes": [],  # Exported from the actual reader or profile error set.
        "sideEffects": "none",
    }
}
SELF_TESTS = [
    {"operation": "content.read", "input": {"topic": "index", "key": "knowledge"}, "expectedStatus": "ok"}
]


def _error(code, path, message, **extra):
    return {"status": "error", "data": {}, "diagnostics": [{"code": code, "path": path, "message": message, **extra}]}


def _read_profile_content(root, topic, key):
    index = json.loads((root / "index.json").read_text(encoding="utf-8"))
    if topic == "index":
        topics = {key: index[key]} if key and key in index else index
        return {"status": "ok", "data": {"topic": "index", "key": key, "truncated": False, "topics": topics}, "diagnostics": []}
    if topic not in index:
        return _error("CONTENT_TOPIC_NOT_FOUND", "/topic", f"Unknown content topic: {topic}")
    entries = index[topic]
    available_keys = sorted(entries.keys())
    if not key or (key == "index" and key not in entries):
        return {"status": "ok", "data": {"topic": topic, "keys": available_keys, "truncated": False}, "diagnostics": []}
    if key not in entries:
        return _error(
            "CONTENT_KEY_NOT_FOUND",
            "/key",
            f"Unknown key '{key}' in topic '{topic}'. Available keys: {', '.join(available_keys)}",
            availableKeys=available_keys,
        )
    relative = entries[key]
    target = (root / relative).resolve()
    if not target.is_relative_to(root.resolve()) or not target.is_file():
        return _error("CONTENT_PATH_INVALID", "/key", f"Invalid content path: {relative}")
    text = target.read_text(encoding="utf-8")
    data = {"topic": topic, "key": key, "path": relative, "content": text, "truncated": False}
    if target.suffix == ".json":
        data["json"] = json.loads(text)
    return {"status": "ok", "data": data, "diagnostics": []}


def invoke(operation, value):
    from jsonschema import Draft202012Validator

    errors = list(Draft202012Validator(OPERATIONS[operation]["inputSchema"]).iter_errors(value))
    if errors:
        return {
            "status": "error",
            "data": {},
            "diagnostics": [
                {
                    "code": "QUERY_ARGUMENTS_INVALID",
                    "path": "/" + "/".join(map(str, error.absolute_path)),
                    "message": error.message,
                }
                for error in errors
            ],
        }
    root = Path(os.environ["METRICCANVAS_PRODUCT_ROOT"]) / "mc-content"
    if not (root / "scripts" / "mc_resources.py").is_file():
        return _read_profile_content(root, value["topic"], value.get("key", ""))
    sys.path.insert(0, str(root / "scripts"))
    from mc_resources import ContentError, query_content

    try:
        data = query_content(value["topic"], value.get("key", ""), value.get("options"), root=root)
        return {"status": "partial" if data["truncated"] else "ok", "data": data, "diagnostics": []}
    except ContentError as error:
        return {"status": "error", "data": {}, "diagnostics": [error.issue]}
