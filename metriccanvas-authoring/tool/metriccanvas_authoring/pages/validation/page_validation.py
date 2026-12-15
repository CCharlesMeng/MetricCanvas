"""Single-source page validation delegating 100% to @metriccanvas/page via Node 22+."""
from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from typing import Any, Mapping

from .node_validator import (
    VALIDATOR_ENVIRONMENT_ERROR,
    ValidatorEnvironmentError,
    validate_with_node,
)


@dataclass(frozen=True, slots=True)
class PageContractIssue:
    type: str
    path: str
    message: str
    code: str | None = None
    expected: str | None = None
    allowedValues: tuple[str | int | float | bool, ...] | None = None
    hint: str | None = None
    relatedPaths: tuple[str, ...] | None = None
    fixOptions: tuple[str, ...] | None = None

    def as_dict(self) -> dict[str, Any]:
        result: dict[str, Any] = {
            "type": self.type,
            "path": self.path,
            "message": self.message,
        }
        if self.code is not None:
            result["code"] = self.code
        if self.expected is not None:
            result["expected"] = self.expected
        if self.allowedValues is not None:
            result["allowedValues"] = list(self.allowedValues)
        if self.hint is not None:
            result["hint"] = self.hint
        if self.relatedPaths is not None:
            result["relatedPaths"] = list(self.relatedPaths)
        if self.fixOptions is not None:
            result["fixOptions"] = list(self.fixOptions)
        return result


def is_environment_issue(issue: PageContractIssue) -> bool:
    """Return True when a validation issue reports a Node/bridge environment failure."""
    return issue.type == VALIDATOR_ENVIRONMENT_ERROR


def validate_page_document(
    value: Any,
    *,
    schema: Mapping[str, Any] | None = None,
    node_resources=None,
) -> list[PageContractIssue]:
    """Validate structure and semantics through the @metriccanvas/page Node bridge."""
    _ = schema
    return validate_with_node(value, resources=node_resources)


def _current_schema_version(schema: Mapping[str, Any] | None) -> str:
    if schema is not None:
        versions = schema["properties"]["schemaVersion"]["enum"]
        return max(versions, key=lambda version: tuple(map(int, version.split("."))))
    from metriccanvas_authoring.bundle_info import load_bundle_info

    return str(load_bundle_info()["pageSchemaVersion"])


def normalize_page_document(
    value: Any,
    *,
    schema: Mapping[str, Any] | None = None,
    node_resources=None,
) -> dict[str, Any]:
    """Validate a complete baseline and copy it into the canonical write form.

    Preserves source fields and rows, including parameter references; never writes
    validation-time materialized values back into the document.
    """
    issues = validate_page_document(value, schema=schema, node_resources=node_resources)
    if issues:
        return {"ok": False, "errors": [issue.as_dict() for issue in issues]}
    document = deepcopy(value)
    if document["schemaVersion"] not in ("6.5", "6.13", "6.14"):
        document["schemaVersion"] = _current_schema_version(schema)
    document["layout"] = document.get("layout", document.get("layoutForm", "report"))
    document.pop("layoutForm", None)
    return {"ok": True, "document": document, "errors": []}


def _escape_pointer(part: object) -> str:
    return str(part).replace("~", "~0").replace("/", "~1")


def _resolved_group_fields(
    raw_fields: Mapping[Any, Any],
    base_path: str,
) -> tuple[dict[str, Mapping[str, Any]], dict[str, str], list[PageContractIssue]]:
    fields: dict[str, Mapping[str, Any]] = {}
    paths: dict[str, str] = {}
    issues: list[PageContractIssue] = []
    for group_name, role in (("dimensions", "dimension"), ("measures", "measure")):
        group = raw_fields.get(group_name)
        if not isinstance(group, Mapping):
            continue
        for field_id, raw_definition in group.items():
            if not isinstance(raw_definition, Mapping):
                continue
            name = str(field_id)
            path = f"{base_path}/{group_name}/{_escape_pointer(field_id)}"
            if name in fields:
                issues.append(PageContractIssue("SCHEMA_ERROR", path, f"duplicate grouped field: {name}"))
                continue
            if raw_definition.get("label") == name:
                issues.append(
                    PageContractIssue(
                        "SCHEMA_ERROR",
                        f"{path}/label",
                        f"field label equals its id and must be omitted: {name}",
                    )
                )
            definition = dict(raw_definition)
            definition["role"] = "measure" if definition.get("type") == "money" else role
            fields[name] = definition
            paths[name] = path
    return fields, paths, issues


def _resolved_fields(
    raw_fields: Mapping[Any, Any],
    base_path: str,
) -> tuple[dict[str, Mapping[str, Any]], dict[str, str], list[PageContractIssue]]:
    """Expand the Page grouped-query shorthand into stable field definitions."""
    if "dimensions" in raw_fields or "measures" in raw_fields:
        return _resolved_group_fields(raw_fields, base_path)
    fields = {
        str(field_id): definition
        for field_id, definition in raw_fields.items()
        if isinstance(definition, Mapping)
    }
    paths = {
        str(field_id): f"{base_path}/{_escape_pointer(field_id)}"
        for field_id, definition in raw_fields.items()
        if isinstance(definition, Mapping)
    }
    return fields, paths, []


__all__ = [
    "PageContractIssue",
    "VALIDATOR_ENVIRONMENT_ERROR",
    "ValidatorEnvironmentError",
    "is_environment_issue",
    "normalize_page_document",
    "validate_page_document",
    "_resolved_fields",
]
