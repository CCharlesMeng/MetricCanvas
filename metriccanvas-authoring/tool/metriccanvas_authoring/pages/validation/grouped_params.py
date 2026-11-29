"""Helpers for reading and clearing layered page parameter declarations."""
from __future__ import annotations

from typing import Any, Mapping


def _layered_entry(group: str, index: int, entry: Mapping[str, Any]) -> dict[str, Any]:
    prefix = f"/params/query/{group}" if group != "display" else "/params/display"
    item: dict[str, Any] = {
        "id": entry["id"],
        "required": entry.get("required", True),
        "path": f"{prefix}/{index}",
    }
    if group == "dimensions":
        item.update(type="dimension", multiple=True, dimName=entry["dim_name"])
        if "dim_value_list" in entry:
            item["value"] = entry["dim_value_list"]
    elif group == "times":
        item.update(type="timeRange", granularity=entry["granularity"])
        if "start" in entry or "end" in entry:
            item["value"] = {"start": entry.get("start"), "end": entry.get("end")}
    else:
        item["type"] = entry["type"]
        if "value" in entry:
            item["value"] = entry["value"]
    if "label" in entry:
        item["label"] = entry["label"]
    return item


def declarations(page: Mapping[str, Any]) -> list[dict[str, Any]]:
    params = page.get("params", [])
    if isinstance(params, list):
        return params
    query = params.get("query") or {}
    groups = (
        ("dimensions", query.get("dimensions")),
        ("times", query.get("times")),
        ("display", params.get("display")),
    )
    return [
        _layered_entry(group, index, entry)
        for group, entries in groups
        for index, entry in enumerate(entries or [])
    ]


def clear_values(page: dict[str, Any]) -> None:
    params = page.get("params", [])
    if isinstance(params, list):
        for entry in params:
            entry.pop("value", None)
            entry.pop("default", None)
        return
    for entry in params.get("query", {}).get("dimensions", []):
        entry.pop("dim_value_list", None)
    for entry in params.get("query", {}).get("times", []):
        entry.pop("start", None)
        entry.pop("end", None)
    for entry in params.get("display", []):
        entry.pop("value", None)
