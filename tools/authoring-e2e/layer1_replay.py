"""Layer 1: 0-model second-level deterministic offline toolchain replay.

Chains real pure-JS `mc-tools/cli.mjs invoke <op>` across both converged `report` and
`dashboard` Relay 4-artifact packs using local `schema-metadata` + Mock DQE.
"""
from __future__ import annotations

import argparse
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from mock_dqe import (
    execute_prepared_queries,
    execute_prepared_queries_raw_dqe,
    load_local_data_context,
)


def build_profile(output_dir: Path, profile: str, root: Path = ROOT) -> Path:
    tsx_bin = root / "node_modules" / ".bin" / ("tsx.cmd" if sys.platform == "win32" else "tsx")
    script = root / "tools" / "authoring-governance" / "build-profile-pack.ts"
    cmd = (
        [str(tsx_bin), str(script)]
        if tsx_bin.is_file()
        else ["pnpm", "exec", "tsx", str(script)]
    )
    proc = subprocess.run(
        [*cmd, "--profile", profile, "--output", str(output_dir)],
        cwd=str(root),
        text=True,
        capture_output=True,
        timeout=120,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"build-profile-pack failed ({proc.returncode}): {proc.stderr or proc.stdout}")
    return output_dir

SCAFFOLD_KINDS = (
    "multi-metric-paged-join",
    "multi-metric-record-join",
    "multi-object-paged-union",
    "pinned-summary",
)


def invoke_op(pack_dir: Path, operation: str, payload: dict, req_id: str) -> tuple[int, dict]:
    envelope = {"format": "metriccanvas-mc-request/1", "requestId": req_id, "input": payload}
    mjs_cli = pack_dir / "mc-tools" / "cli.mjs"
    cmd = (
        ["node", str(mjs_cli), "invoke", operation]
        if mjs_cli.is_file()
        else [sys.executable, str(pack_dir / "mc-tools" / "cli.py"), "invoke", operation]
    )
    proc = subprocess.run(
        cmd,
        input=json.dumps(envelope, ensure_ascii=False),
        text=True,
        capture_output=True,
        timeout=60,
    )
    return proc.returncode, json.loads(proc.stdout)


def _must_ok(pack_dir: Path, operation: str, payload: dict, req_id: str) -> dict:
    code, result = invoke_op(pack_dir, operation, payload, req_id)
    if code != 0 or result.get("status") not in {"ok", "partial"}:
        raise RuntimeError(f"{operation} failed (code={code}): {result}")
    return result


def _report_build_spec(data_context: dict) -> dict:
    return {
        "question": "上个月各区域的 Tokens 请求量是多少？",
        "description": "区域 Tokens 请求量月度报告",
        "dataContextVersion": data_context["version"],
        "units": [
            {
                "dataSourceId": "region-tokens",
                "businessDomain": "运营分析",
                "metrics": [{"kind": "metric", "name": "Tokens请求量"}],
                "groupBy": ["区域"],
                "filters": [],
                "time": {"granularity": "month", "start": "2026-08", "end": "2026-08", "providedBy": "user"},
                "title": "各区域 Tokens 请求量",
                "intent": "comparison",
                "pinnedComponent": "barChart",
            }
        ],
    }


def _build_compose_records(normalized_data: dict, executions: list[dict], spec: dict) -> tuple[dict, str, str, str]:
    sources = normalized_data.get("sources") or {}
    ds_id = next(iter(sources))
    source_obj = json.loads(json.dumps(sources[ds_id]))
    source_obj["source"]["resultScope"] = "complete"
    dim_field = next(k for k, v in source_obj["fields"].items() if v.get("role") == "dimension")
    measure_field = next(k for k, v in source_obj["fields"].items() if v.get("role") == "measure")
    raw_rows = executions[0]["rows"]
    time_spec = spec["units"][0]["time"]
    record = {
        "source": source_obj,
        "rows": raw_rows,
        "totalCount": executions[0]["totalCount"],
        "request": {"time": {"start": time_spec["start"], "end": time_spec["end"], "granularity": time_spec["granularity"]}},
    }
    return {ds_id: record, f"{ds_id}-prior": record}, ds_id, dim_field, measure_field


def _verify_pack_protocols(pack_dir: Path, profile: str) -> int:
    inv_res = _must_ok(pack_dir, "content.read", {"topic": "protocols", "key": "invariants"}, f"{profile}-inv")
    inv_json = inv_res["data"].get("json") or {}
    invariants = inv_json.get("invariants") or []
    if inv_json.get("format") != "metriccanvas-authoring-invariants/1" or not invariants:
        raise RuntimeError(f"protocols/invariants invalid for {profile}")
    if profile == "report" and any(item["id"] == "currency-filter-tabs-required" for item in invariants):
        raise RuntimeError("report protocols/invariants leaked dashboard-only invariant")
    if profile == "dashboard":
        map_res = _must_ok(pack_dir, "content.read", {"topic": "protocols", "key": "map-regions"}, "dash-map-regions")
        maps = (map_res["data"].get("json") or {}).get("maps") or {}
        if len(maps.get("china", {}).get("regions") or []) != 31 or len(maps.get("world", {}).get("regions") or []) != 177:
            raise RuntimeError("dashboard protocols/map-regions count mismatch")
    return len(invariants)


def verify_pack_contract_surface(pack_dir: Path, profile: str) -> dict:
    """Verify tool input schema slices (schemas/spec, schemas/executions) and interface.json integrity."""
    spec_json = _must_ok(pack_dir, "content.read", {"topic": "schemas", "key": "spec"}, f"{profile}-spec")["data"].get("json") or {}
    exec_json = _must_ok(pack_dir, "content.read", {"topic": "schemas", "key": "executions"}, f"{profile}-exec")["data"].get("json") or {}
    unit_props = spec_json.get("$defs", {}).get("unit", {}).get("properties", {})
    intent_enum = unit_props.get("intent", {}).get("enum") or []
    comp_enum = unit_props.get("pinnedComponent", {}).get("enum") or []
    if spec_json.get("format") != "metriccanvas-tool-schema/1" or not intent_enum or not comp_enum:
        raise RuntimeError(f"schemas/spec materialized enums missing for {profile}")
    if "x-metriccanvas-closed-set" in json.dumps(spec_json):
        raise RuntimeError(f"schemas/spec leaked x-metriccanvas-closed-set for {profile}")
    if exec_json.get("format") != "metriccanvas-tool-schema/1" or len(exec_json.get("examples") or []) < 2:
        raise RuntimeError(f"schemas/executions invalid for {profile}")

    iface = json.loads((pack_dir / "mc-tools" / "interface.json").read_text(encoding="utf-8"))
    norm_exec = iface["operations"]["results.normalize.v2"]["inputSchema"]["properties"]["executions"]
    if not isinstance(norm_exec.get("items"), dict) or "page.dry-run" not in iface["operations"]:
        raise RuntimeError(f"interface.json contract incomplete for {profile}")

    return {
        "op": "contract.surface",
        "status": "ok",
        "intentCount": len(intent_enum),
        "componentCount": len(comp_enum),
        "invariantCount": _verify_pack_protocols(pack_dir, profile),
    }


def run_raw_dqe_normalize_replay(
    pack_dir: Path,
    spec: dict,
    data_context: dict,
    prepared_data: dict,
    req_id: str = "raw-dqe-norm",
) -> dict:
    """Replay `results.normalize.v2` using raw DQE single-item responses (Phase 2 DQE passthrough)."""
    raw_executions = execute_prepared_queries_raw_dqe(prepared_data)
    return _must_ok(
        pack_dir,
        "results.normalize.v2",
        {"spec": spec, "dataContext": data_context, "executions": raw_executions},
        req_id,
    )


def run_report_chain(report_pack: Path, *, verify_raw_dqe: bool = True) -> dict:
    started = time.perf_counter()
    steps = []
    steps.append(verify_pack_contract_surface(report_pack, "report"))
    read_res = _must_ok(report_pack, "content.read", {"topic": "components", "key": "index"}, "rep-1")
    steps.append({"op": "content.read", "status": read_res["status"]})

    data_context = load_local_data_context()
    spec = _report_build_spec(data_context)
    prep = _must_ok(report_pack, "query.prepare", {"spec": spec, "dataContext": data_context}, "rep-2")
    steps.append({"op": "query.prepare", "status": prep["status"]})

    executions = execute_prepared_queries(prep["data"])
    norm = _must_ok(
        report_pack,
        "results.normalize.v2",
        {"spec": spec, "dataContext": data_context, "executions": executions},
        "rep-3",
    )
    steps.append({"op": "results.normalize.v2", "status": norm["status"]})

    if verify_raw_dqe:
        raw_norm = run_raw_dqe_normalize_replay(report_pack, spec, data_context, prep["data"], "rep-3-raw-dqe")
        steps.append({"op": "results.normalize.v2(raw-dqe)", "status": raw_norm["status"]})

    records, ds_id, dim_field, measure_field = _build_compose_records(norm["data"], executions, spec)
    prior_id = f"{ds_id}-prior"
    compose_req = {
        "title": "区域 Tokens 月度经营报告",
        "layout": "report",
        "sources": {ds_id: ds_id, prior_id: prior_id},
        "sections": [
            {
                "id": "overview",
                "pattern": "custom",
                "blocks": [
                    {
                        "id": "region-chart",
                        "type": "data",
                        "component": "barChart",
                        "source": ds_id,
                        "fields": [dim_field, measure_field],
                        "title": "各区域 Tokens 请求量",
                        "purpose": "comparison",
                    }
                ],
            }
        ],
    }
    composed = _must_ok(
        report_pack,
        "page.compose.v2",
        {"pageId": "layer1-report-replay", "request": compose_req, "resultRecords": records},
        "rep-4",
    )
    steps.append({"op": "page.compose.v2", "status": composed["status"]})

    doc = composed["data"]["document"]
    edited = _must_ok(
        report_pack,
        "page.edit.v2",
        {
            "baseline": doc,
            "request": {
                "operations": [
                    {
                        "id": "add-detail",
                        "type": "add_multislot_table",
                        "sectionId": "overview",
                        "block": {
                            "id": "region-table",
                            "type": "data",
                            "component": "table",
                            "source": ds_id,
                            "fields": [dim_field, measure_field],
                            "title": "各区域 Tokens 期间对比明细",
                            "purpose": "reconciliation",
                            "rowKey": dim_field,
                            "tableSlots": {"prior": {"source": prior_id, "fields": [measure_field]}},
                            "periods": {
                                "main": {"start": "2026-08", "end": "2026-08", "granularity": "month"},
                                "prior": {"start": "2026-08", "end": "2026-08", "granularity": "month"},
                            },
                            "pagination": {"mode": "local", "pageSize": 10},
                        },
                        "resultRefs": {"main": ds_id, "prior": prior_id},
                    }
                ]
            },
            "resultRecords": records,
        },
        "rep-5",
    )
    steps.append({"op": "page.edit.v2", "status": edited["status"]})

    final_doc = edited["data"]["document"]
    pres = _must_ok(report_pack, "page.presentation", {"document": final_doc}, "rep-6")
    val = _must_ok(report_pack, "page.validate", {"document": final_doc, "expectedLayout": "report"}, "rep-7")
    lint = _must_ok(report_pack, "page.lint", {"document": final_doc}, "rep-8")
    dry = _must_ok(
        report_pack,
        "page.dry-run",
        {"document": final_doc, "expectedLayout": "report"},
        "rep-9",
    )
    steps.extend(
        [
            {"op": "page.presentation", "status": pres["status"]},
            {"op": "page.validate", "status": val["status"]},
            {"op": "page.lint", "status": lint["status"], "warnings": len(lint["data"]["warnings"])},
            {"op": "page.dry-run", "status": dry["status"]},
        ]
    )
    return {
        "chain": "report",
        "ok": val["status"] == "ok" and lint["data"]["ok"] is True and dry["data"]["ok"] is True,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
        "steps": steps,
        "pageId": final_doc["id"],
    }


def raw_lint_documents() -> dict:
    sibling = {"type": "tabContainer", "props": {"defaultTab": "absent", "tabs": []}}
    main = {"data": {"main": "rows"}}

    def document(source, component, fields=None):
        return {
            "dataSources": {"rows": {"source": source, "fields": fields or {}}},
            "sections": [{"components": [component, sibling]}],
        }

    def fixture(name):
        path = ROOT / "packages/page/fixtures/contract-valid" / (name + ".json")
        return json.loads(path.read_text(encoding="utf8"))

    def expanded(include_scope):
        page = fixture("table-child-keyless")
        table = next(item for item in page["sections"][0]["components"]
                     if item["id"] == "keyless-query-table")
        if not include_scope:
            del table["props"]["toolbar"]["export"]["rowExpansion"]
        return {**page, "sections": [{"components": [table, sibling]}]}

    def filter_group(include_when):
        page = fixture("filter-binding-when")
        bindings = page["dataSources"]["offices"]["source"]["query"]["filterBindings"]
        del bindings["site"]
        if include_when:
            bindings["region"]["when"] = {
                "filter": "site", "part": "values", "op": "containsAny", "values": ["国内"],
            }
        group = next(item for item in page["sections"][0]["components"] if item["type"] == "filterGroup")
        return {**page, "sections": [{"components": [group, sibling]}]}

    return {
        "expandedExport": expanded(True),
        "missingExportScope": expanded(False),
        "whenFilter": filter_group(True),
        "unusedFilter": filter_group(False),
        "cyclicJoin": document(
            {"type": "pagedJoin", "members": {"m": {"source": "rows"}},
             "projection": {"a": {"member": "m", "field": "a"}}},
            {**main, "type": "table", "props": {"toolbar": {"search": {"fields": ["a"]}}}},
        ),
        "incompleteRecord": document(
            {"type": "query", "initial": {"rows": [{"a": []}]}},
            {"type": "text", "props": {}},
            {"a": {"type": "recordList", "role": "detail", "queryField": "a"}},
        ),
        "invalidAxis": document(
            {"type": "inline", "rows": [{"x": {"toString": 1}}, {"x": "A"}]},
            {**main, "type": "lineChart", "props": {"xField": "x"}},
        ),
        "inheritedSource": document(
            {"type": "inline", "rows": []},
            {"type": "aiSummary", "props": {"relatedDataSources": ["constructor"]}},
        ),
        "groupedLegend": document(
            {"type": "query"},
            {**main, "type": "pieChart", "props": {"legend": {"type": "table", "columns": [{"field": "amount"}]}}},
            {"measures": {"amount": {"type": "number", "queryField": "amount", "label": "Amount"}}},
        ),
    }


def path_lint_documents() -> dict:
    """One changed input per control, including a non-empty body and a disabled sort."""
    missing = {"filter": "missing", "part": "value", "op": "eq", "value": True}
    nested = {"all": [{"permission": "canView"}, {"any": [{"not": missing}]}]}
    source = {"type": "pagedJoin", "ordering": {"sortableFields": ["id"]},
              "members": {"m": {"source": "base", "canSelectPage": False}},
              "projection": {"name": {"member": "m", "field": "name"}}}

    def document(component, paged=False):
        sources = {"s": {"source": source}} if paged else {}
        return {"dataSources": sources, "sections": [{"components": [component]}]}

    def summary(body):
        props = {"body": body, "relatedDataSources": ["missing"], "relatedSections": ["missing"]}
        return document({"type": "aiSummary", "props": props})

    def table(column, *, paged=True, child=False):
        group = {"kind": "group", "id": "g", "title": "组", "children": [{"field": "name", **column}]}
        props = {"columns": [group]}
        if child:
            props = {"columns": [{"field": "id"}], "rowExpansion": {"table": props}}
        return document({"type": "table", "data": {"main": "s"}, "props": props}, paged)

    def ioc(include_header):
        filters = ("region", "mtime", "key-national-only", "currency", "missing")
        conditions = [{"filter": key, "op": "eq", "value": True} for key in filters]
        header = {"type": "iocHeader", "props": {"components": [
            {"type": kind, "props": {}}
            for kind in ("keyOfficeFilter", "currencyFilter", "periodFilter", "regionFilter")
        ]}}
        components = [header] if include_header else []
        components.extend({"type": "text", "visibleWhen": when, "props": {}}
                          for when in ({"any": conditions}, conditions[0]))
        return {"sections": [{"components": components}]}

    def header_order_doc(controls):
        return {
            "filters": [
                {"id": "biz-type", "type": "dimension", "dimension": "biz_type", "label": "业务类型",
                 "emptyLabel": "全部业务类型", "options": [{"label": "云", "value": "cloud"}]},
                {"id": "amount", "type": "numberRange", "label": "预签金额"},
            ],
            "dataSources": {
                "q1": {
                    "fields": {"val": {"type": "number", "role": "measure", "queryField": "val"}},
                    "source": {"type": "query", "query": {"language": "dqe", "body": {}, "filterBindings": {
                        "mtime": {"target": "time"},
                        "region": {"target": "dimension", "levelQueryFields": {
                            "geo": "geo_pc_code", "region-dept": "地区部", "office": "代表处"
                        }},
                        "biz-type": {"target": "dimension", "queryField": "业务类型"},
                        "amount": {"target": "numberRange", "metric": "金额"},
                    }}},
                }
            },
            "sections": [{"components": [
                {"type": "iocHeader", "props": {"components": controls}},
            ]}],
        }

    def currency_header(display):
        flt = {
            "id": "currency",
            "type": "dimension",
            "dimension": "currency_code",
            "label": "币种",
            "selection": {"mode": "single", "required": True},
            "options": [{"value": "CNY", "label": "人民币"}, {"value": "USD", "label": "美元"}],
            "default": ["CNY"],
        }
        if display:
            flt["display"] = display
        return {
            "filters": [flt],
            "dataSources": {
                "kpi": {
                    "fields": {
                        "amt_cny": {"type": "money", "currency": "CNY", "role": "measure"},
                        "amt_usd": {"type": "money", "currency": "USD", "role": "measure"},
                    },
                    "source": {"type": "inline", "rows": []},
                }
            },
            "sections": [{"components": [
                {"type": "iocHeader", "props": {"filterIds": ["currency"]}},
                {"type": "metricCard", "data": {"main": "kpi"}, "props": {
                    "rows": [{"label": "签约额", "valueField": {"byFilter": {
                        "filterId": "currency", "cases": {"CNY": "amt_cny", "USD": "amt_usd"}
                    }}}]
                }},
            ]}],
        }

    return {
        "map-projected": {"sections": [{"components": [
            {"type": "iocHeader", "props": {"components": [{"type": "regionFilter", "props": {}}]}},
            {"type": "mapChart", "props": {"hierarchyFilter": "region"}},
            {"type": "mapChart", "props": {"hierarchyFilter": "city"}},
        ]}]},
        "map-missing": {"sections": [{"components": [
            {"type": "mapChart", "props": {"hierarchyFilter": "region"}},
        ]}]},
        "ioc-projected": ioc(True),
        "ioc-missing": ioc(False),
        "currency-header-dropdown": currency_header(None),
        "currency-header-tabs": currency_header("tabs"),
        "header-order-currency-before-time-valid": header_order_doc([
            {"type": "keyOfficeFilter"},
            {"type": "currencyFilter"},
            {"type": "periodFilter"},
            {"type": "regionFilter"},
        ]),
        "header-order-time-before-currency-invalid": header_order_doc([
            {"type": "keyOfficeFilter"},
            {"type": "periodFilter"},
            {"type": "currencyFilter"},
            {"type": "regionFilter"},
        ]),
        "header-order-components-invalid": header_order_doc([
            {"type": "regionFilter"},
            {"type": "periodFilter"},
        ]),
        "header-order-trailing-advisory-ok": header_order_doc([
            {"type": "periodFilter"},
            {"type": "regionFilter"},
            {"type": "filterControl", "props": {"filterId": "amount"}},
            {"type": "filterControl", "props": {"filterId": "biz-type"}},
        ]),
        "currency-group-select": {
            "filters": [{"id": "currency", "type": "dimension", "dimension": "currency_code", "default": ["CNY"]}],
            "sections": [{"components": [
                {"type": "filterGroup", "props": {
                    "filterId": "currency",
                    "display": "select",
                    "options": [{"value": "CNY", "label": "人民币"}, {"value": "USD", "label": "美元"}],
                }},
                {"type": "metricCard", "props": {
                    "rows": [{"label": "签约额", "valueField": {"byFilter": {
                        "filterId": "currency", "cases": {"CNY": "amt_cny", "USD": "amt_usd"}
                    }}}]
                }},
            ]}],
        },
        "map-name-map-invalid": {
            "sections": [{"components": [{
                "type": "mapChart",
                "props": {"map": "world", "nameField": "region", "valueField": "amount", "nameMap": {"亚太区": "Asia-Pacific"}},
            }]}],
        },
        "map-name-map-valid": {
            "sections": [{"components": [{
                "type": "mapChart",
                "props": {"map": "world", "nameField": "country", "valueField": "amount", "nameMap": {"中国": "China", "美国": "United States of America"}},
            }]}],
        },
        "named-set": {
            "dataSources": {"sales": {"rowFilter": [
                {"in": key} for key in ("constructor", "toString", "__proto__", "region-dep")
            ]}},
            "sections": [{"components": [{"type": "table", "data": {"main": "sales"},
                "props": {"defaultSort": [{"order": "constructor"}, {"order": "region-dep"}]}}]}],
        },
        "provided": summary("已有正文"),
        "blank": summary("  "),
        "group-sort": table({"sortable": True}),
        "group-conditional": table({"visibleWhen": nested}, paged=False),
        "component-conditional": document({"type": "text", "props": {"body": "正文"}, "visibleWhen": nested}),
        "child-conditional": table({"sortable": True, "visibleWhen": missing}, child=True),
        "group-control": table({"sortable": False, "visibleWhen": {"not": {"permission": "canView"}}}),
    }


def verify_lint_paths(pack: Path, controls: dict) -> dict:
    documents = path_lint_documents()
    expected = controls["pathCases"]
    if documents.keys() != expected.keys():
        raise ValueError("Incomplete page.lint path controls")
    results = {}
    for name, document in documents.items():
        code, result = invoke_op(pack, controls["operation"], {"document": document}, name)
        target = expected[name]
        data = result.get("data") or {}
        status = "ok" if target["ok"] else "partial"
        advisories_ok = (
            [[item["code"], item["path"]] for item in data.get("advisories", [])]
            == target["advisories"]
            if "advisories" in target
            else True
        )
        results[name] = (
            code == 0 and result.get("status") == status and data.get("ok") is target["ok"]
            and advisories_ok
            and all([[item["code"], item["path"]] for item in data[key]] == target[key]
                    for key in ("warnings", "runtimePreconditions"))
        )
    return results


def verify_page_lint_controls(pack: Path) -> dict:
    """Replay the same raw document boundary as the installed dashboard CLI."""
    controls = json.loads((HERE / "ab_cases.json").read_text(encoding="utf8"))["pageLintControls"]
    table = {
        "type": "table",
        "data": {"main": "joined"},
        "props": {"defaultSort": [{"field": "id", "direction": "desc"}]},
    }
    tabs = {"type": "tabContainer", "props": {"tabs": [{"component": table}, {"components": [table]}]}}
    card = {"type": "compositeCard", "props": {"components": [table]}}
    binding = {"data": {"main": "rows"}, "props": {"swatches": True, "categoryField": "city"}}
    breakdown = {**binding, "type": "categoryBreakdown"}
    unknown = [{"type": name, "props": {}} for name in ("unknown", "__proto__", "constructor")]
    raw = raw_lint_documents()
    documents = {
        **raw,
        "dispatch": {"sections": [{"components": [
            *unknown, {"type": "filterGroup", "props": {"filterId": "absent"}},
        ]}]},
        "pagination": {
            "dataSources": {"joined": {"source": {"type": "pagedJoin"}}},
            "sections": [{"components": [table, tabs, card]}],
            "detailViews": [{"components": [table]}],
        },
        "visibility": {
            "sections": [{"components": [breakdown]}],
            "detailViews": [{"components": [{**binding, "type": "pieChart"}]}, {"components": [breakdown]}],
        },
    }
    expected = {
        "expandedExport": (["TAB_DEFAULT_NOT_FOUND"], []),
        "missingExportScope": (["TABLE_ROW_EXPANSION_EXPORT_CONFLICT", "TAB_DEFAULT_NOT_FOUND"], []),
        "whenFilter": (["TAB_DEFAULT_NOT_FOUND"], []),
        "unusedFilter": (["FILTER_GROUP_NO_QUERY_CONSUMER", "TAB_DEFAULT_NOT_FOUND"], []),
        "cyclicJoin": (["TABLE_SEARCH_FIELD_MISSING_QUERY_FIELD", "TAB_DEFAULT_NOT_FOUND"],
                       ["DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED"]),
        "incompleteRecord": (["TAB_DEFAULT_NOT_FOUND"], []),
        "invalidAxis": (["TAB_DEFAULT_NOT_FOUND"], []),
        "inheritedSource": (["AI_SUMMARY_RELATED_SOURCE_MISSING", "TAB_DEFAULT_NOT_FOUND"], []),
        "groupedLegend": (["TAB_DEFAULT_NOT_FOUND"], []),
        "dispatch": (["FILTER_GROUP_UNDECLARED_FILTER"], []),
        "pagination": (["TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION"] * 5,
                       ["DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED"] * 5),
        "visibility": (["CATEGORY_BREAKDOWN_SWATCHES_WITHOUT_PIE"] * 2, []),
    }
    results = {}
    for name, *_ in controls["cases"]:
        _, result = invoke_op(pack, controls["operation"], {"document": documents[name]}, name)
        if result.get("status") != "partial":
            results[name] = False
            continue
        data = result["data"]
        warnings = [item["code"] for item in data.get("warnings", [])]
        prerequisites = [item["code"] for item in data.get("runtimePreconditions", [])]
        results[name] = (warnings, prerequisites) == expected[name]
        if name in raw:
            paths = [item["path"] for item in data.get("warnings", [])]
            results[name] = results[name] and paths[-1:] == ["/sections/0/components/1/props/defaultTab"]
    if results.keys() != expected.keys():
        raise ValueError("Incomplete page.lint case list")
    return {**results, **verify_lint_paths(pack, controls)}


def verify_forward_minor_compat(dashboard_pack: Path, sample_doc: dict) -> tuple[str, bool]:
    """Verify same-major higher-minor precheck passes compatible docs and rejects unknown future fields."""
    current_ver = str(sample_doc.get("schemaVersion", "6.153"))
    major_str, minor_str = current_ver.split(".")
    future_minor = f"{major_str}.{int(minor_str) + 1}"
    forward_doc = json.loads(json.dumps(sample_doc))
    forward_doc["schemaVersion"] = future_minor
    fwd_proj = _must_ok(dashboard_pack, "page.project", {"document": forward_doc}, "dash-fwd-project")
    fwd_val = _must_ok(
        dashboard_pack,
        "page.validate",
        {"document": forward_doc, "expectedLayout": "dashboard"},
        "dash-fwd-validate",
    )
    patch = (
        [{"op": "replace", "path": "/meta/title", "value": "高次版本前向实检回归"}]
        if isinstance(forward_doc.get("meta"), dict)
        else [{"op": "add", "path": "/meta", "value": {"title": "高次版本前向实检回归"}}]
    )
    fwd_dry = _must_ok(
        dashboard_pack,
        "page.dry-run",
        {"document": forward_doc, "patch": patch, "expectedLayout": "dashboard"},
        "dash-fwd-dry-run",
    )
    incompat_doc = json.loads(json.dumps(forward_doc))
    incompat_doc["futureFeature"] = True
    incompat_code, incompat_val = invoke_op(
        dashboard_pack,
        "page.validate",
        {"document": incompat_doc, "expectedLayout": "dashboard"},
        "dash-fwd-incompat",
    )
    incompat_paths = {item.get("path") for item in incompat_val.get("data", {}).get("errors", [])}
    passed = (
        fwd_proj["data"].get("readable") is True
        and fwd_proj["data"].get("declaredVersion") == future_minor
        and fwd_val["data"].get("ok") is True
        and fwd_dry["data"].get("ok") is True
        and fwd_dry["data"].get("document", {}).get("schemaVersion") == future_minor
        and incompat_code == 2
        and "/schemaVersion" in incompat_paths
        and "/futureFeature" in incompat_paths
    )
    return future_minor, passed


def run_dashboard_chain(dashboard_pack: Path) -> dict:
    started = time.perf_counter()
    steps = []
    steps.append(verify_pack_contract_surface(dashboard_pack, "dashboard"))
    cat = _must_ok(dashboard_pack, "content.read", {"topic": "root", "key": "catalog"}, "dash-1")
    steps.append({"op": "content.read", "status": cat["status"], "examples": len(cat["data"]["json"]["examples"])})

    scaffolded_docs = {}
    for idx, kind in enumerate(SCAFFOLD_KINDS, 1):
        scaf = _must_ok(
            dashboard_pack,
            "table.scaffold",
            {"kind": kind, "pageId": f"layer1-{kind}", "title": f"回放测试：{kind}"},
            f"dash-scaf-{idx}",
        )
        doc = scaf["data"]["document"]
        scaffolded_docs[kind] = doc
        val = _must_ok(dashboard_pack, "page.validate", {"document": doc, "expectedLayout": "dashboard"}, f"dash-val-{idx}")
        lint = _must_ok(dashboard_pack, "page.lint", {"document": doc}, f"dash-lint-{idx}")
        steps.append(
            {
                "kind": kind,
                "validate": val["status"],
                "lintWarnings": len(lint["data"]["warnings"]),
                "preconditions": len(lint["data"]["runtimePreconditions"]),
            }
        )

    sample_doc = scaffolded_docs["multi-metric-paged-join"]
    scan = _must_ok(dashboard_pack, "page.scan", {"document": sample_doc}, "dash-scan")
    proj = _must_ok(dashboard_pack, "page.project", {"document": sample_doc}, "dash-proj")
    params = _must_ok(
        dashboard_pack,
        "page.parameters",
        {"action": "extract", "document": sample_doc, "context": {"baseline": "layer1-replay"}},
        "dash-params",
    )
    pres = _must_ok(dashboard_pack, "page.presentation", {"document": sample_doc}, "dash-pres")
    upg = _must_ok(dashboard_pack, "page.upgrade", {"document": sample_doc}, "dash-upg")

    # Raw DQE -> results.normalize.v2 -> page.bind -> page.normalize end-to-end check on Dashboard pack
    data_context = load_local_data_context()
    spec = _report_build_spec(data_context)
    dash_prep = _must_ok(dashboard_pack, "query.prepare", {"spec": spec, "dataContext": data_context}, "dash-prep")
    dash_raw_norm = run_raw_dqe_normalize_replay(
        dashboard_pack, spec, data_context, dash_prep["data"], "dash-raw-dqe-norm"
    )
    dirty_template = {
        "schemaVersion": sample_doc["schemaVersion"],
        "id": "layer1-dash-bound",
        "layout": "dashboard",
        "dataSources": {
            "region-tokens": {
                "fields": {"old_dim": {"type": "string", "role": "dimension", "queryField": "区域"}},
                "source": {"type": "query", "query": {"language": "dqe", "body": {"dsl_list": [{}]}}},
            }
        },
        "sections": [
            {
                "id": "main",
                "components": [
                    {
                        "id": "summary-note",
                        "type": "text",
                        "props": {"body": "OK", "title": None},
                    }
                ],
            }
        ],
    }
    _, bound = invoke_op(
        dashboard_pack,
        "page.bind",
        {"document": dirty_template, "sources": dash_raw_norm["data"]["sources"]},
        "dash-bind",
    )
    if bound["data"].get("boundSources") != ["region-tokens"]:
        raise RuntimeError(f"page.bind did not bind region-tokens: {bound}")
    norm_final = _must_ok(dashboard_pack, "page.normalize", {"document": bound["data"]["document"]}, "dash-normalize")
    steps.append(
        {
            "op": "dashboard-raw-dqe-bind-normalize",
            "rawDqeNormalize": dash_raw_norm["status"],
            "boundSources": bound["data"]["boundSources"],
            "normalize": norm_final["status"],
            "adjustments": len(norm_final["data"].get("adjustments", [])),
        }
    )

    # Negative check: page.dry-run with patch adding defaultSort under pagedJoin must surface TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION
    _, dry_neg = invoke_op(
        dashboard_pack,
        "page.dry-run",
        {
            "document": sample_doc,
            "patch": [
                {
                    "op": "add",
                    "path": "/sections/0/components/1/props/defaultSort",
                    "value": [{"field": "item-code", "direction": "desc"}],
                }
            ],
            "expectedLayout": "dashboard",
        },
        "dash-dry-neg",
    )
    dry_codes = [f["code"] for f in dry_neg["data"].get("findings", [])]
    codes = dry_codes
    steps.append(
        {
            "opsChecked": ["page.scan", "page.project", "page.parameters", "page.presentation", "page.upgrade", "page.dry-run"],
            "statuses": [scan["status"], proj["status"], params["status"], pres["status"], upg["status"], dry_neg["status"]],
            "negativeLintCaught": "TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION" in codes,
        }
    )
    future_minor, forward_minor_ok = verify_forward_minor_compat(dashboard_pack, sample_doc)
    steps.append(
        {
            "op": "forward-minor-compat",
            "futureVersion": future_minor,
            "ok": forward_minor_ok,
        }
    )

    controls = verify_page_lint_controls(dashboard_pack)
    return {
        "chain": "dashboard",
        "pageLintControls": controls,
        "forwardMinorCompat": forward_minor_ok,
        "ok": all(controls.values()) and forward_minor_ok and "TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION" in codes
        and all(item.get("lintWarnings", 0) == 0 for item in steps if "lintWarnings" in item),
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
        "steps": steps,
    }


def mixed_mapping_fixture(page: dict, name: str, paths: set[str]) -> tuple[dict, set[str]]:
    mixed = deepcopy(page)
    query = mixed["dataSources"]["amount-trend"]["source"]["query"]["queryModes"]
    case = query["cases"]["contracts"]
    expected = paths
    if name == "sameSourceMissingField":
        del case["fieldMappings"]["amount"]
    elif name == "otherSourceUnknownField":
        other = mixed["dataSources"]["amount-total"]["source"]["query"]["queryModes"]
        other["cases"]["contracts"]["fieldMappings"]["unknown"] = "不存在"
    elif name == "missingBranchMappings":
        del case["fieldMappings"]
        expected = {path for path in paths if "/opportunities/" in path}
    elif name == "missingSelector":
        query["filterId"] = "absent"
    else:
        raise ValueError(name)
    return mixed, expected


def verify_mixed_mappings(dashboard: Path, spec: dict, page: dict, paths: set[str]) -> dict[str, bool]:
    checks = {}
    for name in spec["mixedCases"]:
        mixed, expected = mixed_mapping_fixture(page, name, paths)
        _, response = invoke_op(dashboard, spec["operation"], {"document": mixed, "expectedLayout": "dashboard"}, name)
        errors = response["data"]["errors"]
        found = [e["path"] for e in errors if e["type"] == "QUERY_MAPPING_ERROR"]
        checks[name] = (
            response["status"] == "error" and len(found) == len(expected) and set(found) == expected
            and sum(e["type"] == "SCHEMA_ERROR" for e in errors) >= 2
        )
    return checks


def verify_profile_protocols(dashboard: Path, report: Path, spec: dict) -> dict[str, bool]:
    checks = {}
    for profile, pack in [("dashboard", dashboard), ("report", report)]:
        for file in spec["protocols"]:
            key = Path(file).stem
            _, result = invoke_op(pack, "content.read", {"topic": "protocols", "key": key}, profile + key)
            data = result["data"]
            if file.endswith(".json"):
                catalog = data.get("json", {})
                errors = catalog.get("errors", {})
                valid = catalog.get("profile") == profile and "page.validate" in errors.get("QUERY_MAPPING_ERROR", {}).get("operations", [])
            else:
                content = data.get("content", "")
                valid = "DQE_TOTAL_COUNT_AND_STABLE_ORDER_REQUIRED" in content and all(
                    f"| {item.stem} |" in content for item in (pack / "mc-content/schemas/components").glob("*.json")
                )
            checks[profile + "/" + key] = result["status"] == "ok" and data.get("truncated") is False and valid
    return checks


def verify_repair_hints(dashboard: Path, spec: dict, page: dict) -> dict[str, bool]:
    # One stale value, one missing mapping in the other case and a root conflict.
    doc = deepcopy(page)
    source = doc["dataSources"]["amount-trend"]
    source["fields"]["amount"]["queryField"] = "签约金额"
    cases = source["source"]["query"]["queryModes"]["cases"]
    cases["contracts"]["fieldMappings"]["amount"] = "旧名称"
    del cases["opportunities"]["fieldMappings"]["amount"]
    path = "/dataSources/amount-trend/source/query"
    targets = {
        "rootConflict": path,
        "missingOutput": path + "/queryModes/cases/contracts/fieldMappings/amount",
        "fixedOutput": path + "/queryModes/cases/contracts/fieldMappings",
        "missingMapping": path + "/queryModes/cases/opportunities/fieldMappings",
    }
    _, result = invoke_op(dashboard, spec["operation"], {"document": doc, "expectedLayout": "dashboard"}, "hints")
    guidance = {item["path"]: " ".join(item.get("fixOptions", [])) for item in result["data"]["errors"]}
    return {
        name: all(term in guidance.get(targets[name], "") for term in terms)
        for name, terms in spec["repairHints"].items()
    }


def verify_mapping_and_protocols(dashboard: Path, report: Path) -> dict[str, bool]:
    spec = json.loads((HERE / "ab_cases.json").read_text(encoding="utf8"))["relay1079"]
    page = json.loads((ROOT / spec["fixture"]).read_text(encoding="utf8"))
    source = page["dataSources"]["amount-trend"]
    cases = source["source"]["query"]["queryModes"]["cases"]
    checks = {}
    paths = set()

    def check(name: str) -> None:
        _, response = invoke_op(dashboard, spec["operation"], {"document": page, "expectedLayout": "dashboard"}, name)
        errors = response["data"]["errors"]
        count = spec["counts"][name]
        checks[name] = len(errors) == count and response["status"] == ("error" if count else "ok")
        if name in ("mixed", "caseOnly"):
            checks[name + "Paths"] = {e["path"] for e in errors if e["type"] == "QUERY_MAPPING_ERROR"} == paths
        if name in ("mixed", "rootOnly"):
            root = errors[0] if errors else {}
            checks[name + "Hint"] = (
                any("output_metrics" in fix for fix in root.get("fixOptions", []))
                and "/dataSources/amount-trend/fields" in root.get("relatedPaths", [])
            )

    check("valid")
    checks.update(verify_repair_hints(dashboard, spec, page))
    source["fields"]["amount"]["queryField"] = "签约金额"
    check("rootOnly")
    for i in range(12):
        field = f"extra-{i}"
        source["fields"][field] = {"type": "number", "role": "measure"}
        for key, leaf in cases.items():
            leaf["fieldMappings"][field] = f"bad-{i}"
            paths.add(f"/dataSources/amount-trend/source/query/queryModes/cases/{key}/fieldMappings/{field}")
    check("mixed")
    checks.update(verify_mixed_mappings(dashboard, spec, page, paths))
    del source["fields"]["amount"]["queryField"]
    check("caseOnly")
    for leaf in cases.values():
        leaf["body"]["dsl_list"][0]["output_metrics"].extend(f"bad-{i}" for i in range(12))
    check("fixed")
    checks.update(verify_profile_protocols(dashboard, report, spec))
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report-pack", type=Path)
    parser.add_argument("--dashboard-pack", type=Path)
    parser.add_argument("--verify-raw-dqe", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="mc-layer1-replay-") as tmp:
        report_pack = args.report_pack or (Path(tmp) / "report")
        dashboard_pack = args.dashboard_pack or (Path(tmp) / "dashboard")
        if not args.report_pack:
            build_profile(report_pack, "report", root=ROOT)
        if not args.dashboard_pack:
            build_profile(dashboard_pack, "dashboard", root=ROOT)
        report_res = run_report_chain(report_pack, verify_raw_dqe=True)
        dashboard_res = run_dashboard_chain(dashboard_pack)
        controls = verify_mapping_and_protocols(dashboard_pack, report_pack)
        summary = {"ok": report_res["ok"] and dashboard_res["ok"] and all(controls.values()), "relay1079": controls, "report": report_res, "dashboard": dashboard_res}
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        if not summary["ok"]:
            sys.exit(1)


if __name__ == "__main__":
    main()
