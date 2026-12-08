"""Sanitized page JSON diff to EDD regression case flywheel generator (MC-6).

Computes RFC 6901 JSON Pointer diffs between before/after page metadata documents,
strips raw row data (``rows``, ``initial``, etc.) and secret/credential fields,
and emits a regression case skeleton compatible with ``edd-smoke.cases.json``.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import sys
from typing import Any


FAILURE_TAXONOMY_SET: frozenset[str] = frozenset({
    "discovery_miss",
    "missed_clarification",
    "over_clarification",
    "dqe_semantic_drift",
    "number_hallucination",
    "component_mismatch",
    "schema_or_assembly_error",
    "edit_scope_leak",
    "context_drift",
    "tool_loop_or_budget",
    "render_or_reopen_defect",
    "security_boundary_breach",
})

_ROW_DATA_KEYS: frozenset[str] = frozenset({
    "rows",
    "initial",
    "initialrows",
    "previewrows",
    "rawrows",
    "samplerows",
    "data",
})
_SECRET_KEY_TOKENS: tuple[str, ...] = (
    "token",
    "secret",
    "password",
    "passwd",
    "apikey",
    "api_key",
    "authorization",
    "cookie",
    "credential",
    "private_key",
    "privatekey",
    "access_key",
    "accesskey",
    "bearer",
    "session_id",
    "sessionid",
)
_SECRET_VALUE_RE = re.compile(
    r"(?i)(?:bearer\s+[A-Za-z0-9._\-]{8,}|sk-[A-Za-z0-9_\-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16})"
)
_MAX_SUMMARY_STR_LEN = 120
_MAX_SUMMARY_ITEMS = 8


def _escape_pointer_token(token: str) -> str:
    return token.replace("~", "~0").replace("/", "~1")


def _join_pointer(base: str, token: str | int) -> str:
    escaped = _escape_pointer_token(str(token))
    return f"{base}/{escaped}" if base else f"/{escaped}"


def _is_row_data_key(key: str, value: Any) -> bool:
    lowered = key.strip().lower()
    if lowered == "data":
        # Component data slots map slot->sourceId (dict); row payloads are list[dict].
        return isinstance(value, list)
    return lowered in _ROW_DATA_KEYS


def _is_secret_key(key: str) -> bool:
    lowered = key.strip().lower()
    return any(token in lowered for token in _SECRET_KEY_TOKENS)


def _redact_string(text: str) -> tuple[str, bool]:
    if _SECRET_VALUE_RE.search(text):
        cleaned = _SECRET_VALUE_RE.sub("[REDACTED_SECRET]", text)
        return _truncate_string(cleaned), True
    return _truncate_string(text), False


def _truncate_string(text: str) -> str:
    if len(text) <= _MAX_SUMMARY_STR_LEN:
        return text
    return f"{text[:_MAX_SUMMARY_STR_LEN]}..."


def _summarize_row_payload(value: Any) -> dict[str, Any]:
    if isinstance(value, list):
        return {"redacted": "row_data", "rowCount": len(value)}
    if isinstance(value, dict):
        return {"redacted": "row_data", "keyCount": len(value)}
    return {"redacted": "row_data"}


def _sanitize_value(value: Any, *, depth: int = 0) -> tuple[Any, bool]:
    if value is None or isinstance(value, (bool, int, float)):
        return value, False
    if isinstance(value, str):
        return _redact_string(value)
    if depth >= 4:
        return f"<{type(value).__name__}>", False
    if isinstance(value, list):
        return _sanitize_list(value, depth=depth)
    if isinstance(value, dict):
        return _sanitize_dict(value, depth=depth)
    return _truncate_string(str(value)), False


def _sanitize_list(items: list[Any], *, depth: int) -> tuple[Any, bool]:
    redacted = False
    out: list[Any] = []
    for item in items[:_MAX_SUMMARY_ITEMS]:
        clean, item_redacted = _sanitize_value(item, depth=depth + 1)
        out.append(clean)
        redacted = redacted or item_redacted
    if len(items) > _MAX_SUMMARY_ITEMS:
        out.append(f"...(+{len(items) - _MAX_SUMMARY_ITEMS} items)")
    return out, redacted


def _sanitize_dict(mapping: dict[str, Any], *, depth: int) -> tuple[dict[str, Any], bool]:
    redacted = False
    out: dict[str, Any] = {}
    for key in sorted(mapping.keys()):
        val = mapping[key]
        if _is_secret_key(key):
            out[key] = "[REDACTED_SECRET]"
            redacted = True
        elif _is_row_data_key(key, val):
            out[key] = _summarize_row_payload(val)
            redacted = True
        else:
            clean, val_redacted = _sanitize_value(val, depth=depth + 1)
            out[key] = clean
            redacted = redacted or val_redacted
    return out, redacted


def _make_diff_entry(
    path: str,
    op: str,
    before_val: Any,
    after_val: Any,
    *,
    force_kind: str | None = None,
) -> dict[str, Any]:
    if force_kind == "secret":
        b_clean = "[REDACTED_SECRET]" if op in ("remove", "replace") else None
        a_clean = "[REDACTED_SECRET]" if op in ("add", "replace") else None
        return {"path": path, "op": op, "before": b_clean, "after": a_clean, "redacted": True}
    if force_kind == "row_data":
        b_clean = _summarize_row_payload(before_val) if op in ("remove", "replace") else None
        a_clean = _summarize_row_payload(after_val) if op in ("add", "replace") else None
        return {"path": path, "op": op, "before": b_clean, "after": a_clean, "redacted": True}

    b_clean, b_red = _sanitize_value(before_val) if op in ("remove", "replace") else (None, False)
    a_clean, a_red = _sanitize_value(after_val) if op in ("add", "replace") else (None, False)
    return {
        "path": path,
        "op": op,
        "before": b_clean,
        "after": a_clean,
        "redacted": b_red or a_red,
    }


def _diff_dicts(before: dict[str, Any], after: dict[str, Any], base_path: str, out: list[dict[str, Any]]) -> None:
    keys = sorted(set(before.keys()) | set(after.keys()))
    for key in keys:
        child_path = _join_pointer(base_path, key)
        in_before = key in before
        in_after = key in after
        b_val = before.get(key)
        a_val = after.get(key)
        force_kind = _classify_sensitive_key(key, b_val, a_val)

        if not in_before:
            out.append(_make_diff_entry(child_path, "add", None, a_val, force_kind=force_kind))
        elif not in_after:
            out.append(_make_diff_entry(child_path, "remove", b_val, None, force_kind=force_kind))
        elif b_val != a_val:
            if force_kind is not None:
                out.append(_make_diff_entry(child_path, "replace", b_val, a_val, force_kind=force_kind))
            else:
                _diff_nodes(b_val, a_val, child_path, out)


def _classify_sensitive_key(key: str, before_val: Any, after_val: Any) -> str | None:
    if _is_secret_key(key):
        return "secret"
    if _is_row_data_key(key, before_val) or _is_row_data_key(key, after_val):
        return "row_data"
    return None


def _diff_lists(before: list[Any], after: list[Any], base_path: str, out: list[dict[str, Any]]) -> None:
    shared = min(len(before), len(after))
    for idx in range(shared):
        if before[idx] != after[idx]:
            _diff_nodes(before[idx], after[idx], _join_pointer(base_path, idx), out)
    for idx in range(shared, len(after)):
        out.append(_make_diff_entry(_join_pointer(base_path, idx), "add", None, after[idx]))
    for idx in range(shared, len(before)):
        out.append(_make_diff_entry(_join_pointer(base_path, idx), "remove", before[idx], None))


def _diff_nodes(before: Any, after: Any, base_path: str, out: list[dict[str, Any]]) -> None:
    if before == after:
        return
    if isinstance(before, dict) and isinstance(after, dict):
        _diff_dicts(before, after, base_path, out)
        return
    if isinstance(before, list) and isinstance(after, list):
        _diff_lists(before, after, base_path, out)
        return
    out.append(_make_diff_entry(base_path or "/", "replace", before, after))


def compute_json_pointer_diffs(before: dict[str, Any], after: dict[str, Any]) -> list[dict[str, Any]]:
    """Recursively diff two page JSON dicts into sanitized RFC 6901 JSON Pointer entries."""
    if not isinstance(before, dict) or not isinstance(after, dict):
        raise ValueError("before and after must both be JSON objects (dict)")
    diffs: list[dict[str, Any]] = []
    _diff_nodes(before, after, "", diffs)
    return diffs


def _validate_failure_tags(failure_tags: list[str] | None, *, workflow: str, no_data_query: bool) -> list[str]:
    if failure_tags is None:
        if workflow == "edit" and no_data_query:
            return ["edit_scope_leak", "schema_or_assembly_error"]
        if workflow == "edit":
            return ["dqe_semantic_drift", "edit_scope_leak"]
        return ["dqe_semantic_drift", "component_mismatch", "schema_or_assembly_error"]

    normalized: list[str] = []
    for tag in failure_tags:
        if tag not in FAILURE_TAXONOMY_SET:
            raise ValueError(f"Unknown failure taxonomy tag: {tag!r}")
        if tag not in normalized:
            normalized.append(tag)
    return normalized


def _infer_dimensions(workflow: str, no_data_query: bool) -> dict[str, float]:
    if workflow == "edit" and no_data_query:
        return {
            "analysisAndInsights": 0.1,
            "visualizationPresentation": 0.3,
            "stabilityRobustness": 0.6,
        }
    if workflow == "edit":
        return {
            "analysisAndInsights": 0.4,
            "visualizationPresentation": 0.2,
            "stabilityRobustness": 0.4,
        }
    return {
        "analysisAndInsights": 0.4,
        "visualizationPresentation": 0.4,
        "stabilityRobustness": 0.2,
    }


def _infer_layer_and_stage(workflow: str, no_data_query: bool, diff_count: int) -> tuple[str, str]:
    if workflow == "edit" and no_data_query and diff_count <= 3:
        return "foundation", "assembly"
    if workflow == "edit" and not no_data_query:
        return "endToEnd", "execution"
    return "endToEnd", "assembly"


def _extract_sanitized_metadata(doc: dict[str, Any]) -> dict[str, Any]:
    data_sources = doc.get("dataSources") if isinstance(doc.get("dataSources"), dict) else {}
    sections = doc.get("sections") if isinstance(doc.get("sections"), list) else []
    comp_counts: dict[str, int] = {}
    for section in sections:
        if not isinstance(section, dict):
            continue
        for comp in section.get("components") or []:
            if isinstance(comp, dict) and isinstance(comp.get("type"), str):
                ctype = comp["type"]
                comp_counts[ctype] = comp_counts.get(ctype, 0) + 1
    return {
        "schemaVersion": doc.get("schemaVersion"),
        "layoutForm": doc.get("layoutForm") or doc.get("layout"),
        "dataSourceIds": sorted(str(k) for k in data_sources.keys()),
        "sectionCount": len(sections),
        "componentTypes": comp_counts,
    }


def generate_regression_case(
    *,
    case_id: str,
    prompt: str,
    before_doc: dict[str, Any],
    after_doc: dict[str, Any],
    workflow: str = "edit",
    failure_tags: list[str] | None = None,
) -> dict[str, Any]:
    """Generate a sanitized regression case skeleton compatible with edd-smoke.cases.json."""
    if not isinstance(case_id, str) or not case_id.strip():
        raise ValueError("case_id must be a non-empty string")
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt must be a non-empty string")

    diffs = compute_json_pointer_diffs(before_doc, after_doc)
    preserve_except = [entry["path"] for entry in diffs]
    touches_data_sources = any(
        path == "/dataSources" or path.startswith("/dataSources/") for path in preserve_except
    )
    no_data_query = workflow == "edit" and not touches_data_sources
    layer, component_stage = _infer_layer_and_stage(workflow, no_data_query, len(preserve_except))
    targeted_tags = _validate_failure_tags(
        failure_tags, workflow=workflow, no_data_query=no_data_query
    )
    clean_prompt, _ = _redact_string(prompt.strip())

    expected: dict[str, Any] = {
        "preserveExcept": preserve_except,
        "noDataQuery": no_data_query,
    }
    if workflow == "edit" and not no_data_query:
        expected["requiresDataQuery"] = True

    layout = after_doc.get("layoutForm") or after_doc.get("layout") or before_doc.get("layoutForm")
    case: dict[str, Any] = {
        "id": case_id.strip(),
        "workflow": workflow,
        "layer": layer,
        "componentStage": component_stage,
        "dimensions": _infer_dimensions(workflow, no_data_query),
        "targetedFailureTags": targeted_tags,
        "expectedFailureTags": [],
        "prompt": clean_prompt,
        "expected": expected,
        "diffSummary": diffs,
        "sanitizedMetadata": {
            "before": _extract_sanitized_metadata(before_doc),
            "after": _extract_sanitized_metadata(after_doc),
        },
        "sourceProvenance": "sanitized-workbench-diff",
    }
    if isinstance(layout, str) and layout.strip():
        case["layout"] = layout.strip()
    return case


def _build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Convert sanitized before/after page JSON diff into an EDD regression case skeleton."
    )
    parser.add_argument("--before", required=True, type=Path, help="Path to before page JSON file")
    parser.add_argument("--after", required=True, type=Path, help="Path to after page JSON file")
    parser.add_argument("--case-id", required=True, help="Unique regression case id")
    parser.add_argument("--prompt", required=True, help="Original sanitized user instruction")
    parser.add_argument("--workflow", default="edit", help="Case workflow (default: edit)")
    parser.add_argument(
        "--failure-tag",
        action="append",
        dest="failure_tags",
        help="Optional failure taxonomy tag (repeatable)",
    )
    parser.add_argument("--output", type=Path, default=None, help="Output JSON path (stdout if omitted)")
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = _build_arg_parser()
    args = parser.parse_args(argv)
    before_doc = json.loads(args.before.read_text(encoding="utf-8"))
    after_doc = json.loads(args.after.read_text(encoding="utf-8"))
    case = generate_regression_case(
        case_id=args.case_id,
        prompt=args.prompt,
        before_doc=before_doc,
        after_doc=after_doc,
        workflow=args.workflow,
        failure_tags=args.failure_tags,
    )
    rendered = json.dumps(case, ensure_ascii=False, indent=2) + "\n"
    if args.output is not None:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
    else:
        sys.stdout.write(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
