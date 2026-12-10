"""Create/edit Skill evaluation through the trusted stdio and HTTP test stack."""
from __future__ import annotations

import argparse
import asyncio
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
import re
import sys
import time
from uuid import uuid4

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
AUTHORING = ROOT / "metriccanvas-authoring"
sys.path[:0] = [str(HERE), str(AUTHORING / "test-harness/tests"),
                str(AUTHORING / "test-harness"), str(AUTHORING / "tool")]

import httpx
from fastmcp import Client
from fastmcp.client.transports import StdioTransport

from edd_scorecard import (
    build_edd_scorecard,
    compare_scorecards,
    compute_pass_metrics,
    extract_failure_tags,
    format_comparison_brief,
    map_case_dimensions,
    run_optional_quality_check,
)
from eval_evidence import audit_messages, sha
from main_flow_http import serve_main_flow
from metriccanvas_authoring.pages.editing.edit_page import document_sha256
from metriccanvas_authoring.pages.validation.page_validation import validate_page_document
from metriccanvas_authoring.work.authoring_turns import SCOPE_KEYS
from model_transport import HttpTransport
from run_local import config


FIXTURE_PATH = AUTHORING / "test-harness/fixtures/platform-main-flow.json"
SUITE_PATH = HERE / "platform-authoring.cases.json"
SMOKE_SUITE_PATH = HERE / "edd-smoke.cases.json"
SERVER_PATH = HERE / "trusted_fixture_server.py"
MAIN_FLOW_TOOLS = {
    "read_page_context", "discover_data_context", "query_data", "compose_page",
    "edit_page", "page_metadata_emit_preview",
}


def dump(path: Path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n")


def audit_v2(messages, secret):
    sanitized = []
    for message in messages:
        copied = dict(message)
        if message["role"] == "tool":
            value = json.loads(message["content"])
            if "results" in value:
                for item in value["results"]:
                    if "rows" in item:
                        if not item.get("resultRef") or "coverage" not in item or len(item["rows"]) != item["coverage"]["returnedCount"]:
                            raise ValueError("Unbounded evidence")
                        if secret and secret in json.dumps(item["rows"]):
                            raise ValueError("Credential in evidence")
                        item.pop("rows")
            copied["content"] = json.dumps(value)
        sanitized.append(copied)
    audit_messages(sanitized, secret)


def _facts(messages, state):
    facts = {"context": "current-context", "pageId": state["binding"]["pageId"],
             "selectedComponentId": state["binding"].get("selectedComponentId")}
    for message in messages:
        if message.get("role") != "tool":
            continue
        value = json.loads(message["content"])
        for key in ("dataContextVersion", "workVersion", "artifactRef", "pageId"):
            if key in value:
                facts[key] = value[key]
        results = value.get("results") or []
        for result in results:
            if result.get("resultRef"):
                facts["resultRef"] = result["resultRef"]
                if result.get("dataSourceId"):
                    facts["resultRef:" + result["dataSourceId"]] = result["resultRef"]
    return facts


def _resolve(value, facts):
    if isinstance(value, str) and value.startswith("$"):
        key = value[1:]
        if key not in facts or facts[key] is None:
            raise RuntimeError("SCRIPT_FACT_UNAVAILABLE:" + key)
        return deepcopy(facts[key])
    if isinstance(value, dict):
        return {key: _resolve(item, facts) for key, item in value.items()}
    if isinstance(value, list):
        return [_resolve(item, facts) for item in value]
    return value


class MainFlowScriptedTransport:
    evidence_kind = "deterministic-main-flow"

    def __init__(self, actions, state, final_content=None):
        self.actions = iter(actions)
        self.state = state
        self.final_content = final_content or "{{RESPONSE_START}}\n{{PAGE_METADATA_PREVIEW_JSON}}"
        self.calls = 0
        self.tokens = 0
        self.configuration = {"DEEPSEEK_MODEL": "scripted-no-model"}

    def prepare_request(self, request):
        return request

    async def complete(self, request):
        self.calls += 1
        action = next(self.actions, None)
        if action is None:
            return {"choices": [{"message": {"role": "assistant", "content": self.final_content}}]}
        arguments = _resolve(action["arguments"], _facts(request["messages"], self.state))
        return {"choices": [{"message": {"role": "assistant", "content": None,
            "tool_calls": [{"id": "script-" + uuid4().hex, "type": "function",
                            "function": {"name": action["name"],
                                         "arguments": json.dumps(arguments, ensure_ascii=False)}}]}}]}


def action(name, **arguments):
    return {"name": name, "arguments": {"context_ref": "$context", **arguments}}


def _edd_smoke_sections(case_id: str) -> list[dict]:
    if case_id == "create-table-restraint-report":
        return [
            {
                "id": "overview", "title": "核心规模概览", "pattern": "overview",
                "businessQuestion": "2026年8月总请求量与失败请求量分别是多少", "businessObject": "总量",
                "distinctFrom": "区域对比",
                "blocks": [
                    {"id": "kpi-requests", "type": "data", "source": "summary", "component": "metricCard",
                     "fields": ["Tokens请求量"], "title": "Tokens请求量", "purpose": "summary"},
                    {"id": "kpi-failures", "type": "data", "source": "summary", "component": "metricCard",
                     "fields": ["失败请求量"], "title": "失败请求量", "purpose": "summary"},
                ],
            },
            {
                "id": "regional-compare", "title": "三区请求量对比", "pattern": "comparison",
                "businessQuestion": "华东、华南、华北三个区域 Tokens 请求量对比如何", "businessObject": "区域",
                "distinctFrom": "核心规模概览",
                "blocks": [
                    {"id": "region-bar", "type": "data", "source": "region", "component": "barChart",
                     "fields": ["区域", "Tokens请求量"], "title": "各区域Tokens请求量对比", "purpose": "comparison"},
                ],
            },
        ]
    if case_id == "create-kpi-overview-dashboard":
        return [{
            "id": "kpi-overview", "title": "核心指标概览", "pattern": "overview",
            "businessQuestion": "2026年8月总请求量与失败请求量分别是多少", "businessObject": "总量",
            "distinctFrom": "明细",
            "blocks": [
                {"id": "kpi-requests", "type": "data", "source": "summary", "component": "metricCard",
                 "fields": ["Tokens请求量"], "title": "Tokens请求量", "purpose": "summary"},
                {"id": "kpi-failures", "type": "data", "source": "summary", "component": "metricCard",
                 "fields": ["失败请求量"], "title": "失败请求量", "purpose": "summary"},
            ],
        }]
    if case_id == "create-multiline-series-report":
        return [{
            "id": "region-trend", "title": "各区域月度请求量趋势", "pattern": "overview-with-trend",
            "businessQuestion": "2026年6至8月各区域Tokens请求量月度变化趋势如何", "businessObject": "区域",
            "distinctFrom": "其他维度",
            "blocks": [
                {"id": "region-trend-line", "type": "data", "source": "region-trend", "component": "lineChart",
                 "fields": ["统计周期", "区域", "Tokens请求量"], "title": "各区域Tokens请求量月度趋势", "purpose": "trend"},
                {"id": "region-trend-table", "type": "data", "source": "region-trend", "component": "table",
                 "fields": ["统计周期", "区域", "Tokens请求量"], "title": "各区域月度请求量明细", "purpose": "reconciliation"},
            ],
        }]
    if case_id == "create-no-derived-percentage":
        return [{
            "id": "regional-check", "title": "区域请求与失败核对", "pattern": "comparison",
            "businessQuestion": "各区域请求量与失败请求量分布如何", "businessObject": "区域",
            "distinctFrom": "其他维度",
            "blocks": [
                {"id": "grounded-note", "type": "text",
                 "body": "2026年8月华东Tokens请求量540次、失败请求量24次；华南390次、18次；华北270次、18次。本页使用本地样例数据，不代表生产数据。"},
                {"id": "region-chart", "type": "data", "source": "region", "component": "barChart",
                 "fields": ["区域", "Tokens请求量"], "title": "区域请求量对比", "purpose": "comparison"},
                {"id": "region-table", "type": "data", "source": "region", "component": "table",
                 "fields": ["区域", "Tokens请求量", "失败请求量"], "title": "区域请求与失败明细", "purpose": "reconciliation"},
            ],
        }]
    if case_id in {"create-scale-split-chart", "create-dashboard-scale-split"}:
        return [{
            "id": "trend-split", "title": "月度请求与失败趋势", "pattern": "overview-with-trend",
            "businessQuestion": "6至8月请求量与失败请求量各自变化趋势如何", "businessObject": "统计周期",
            "distinctFrom": "区域对比",
            "blocks": [
                {"id": "requests-trend", "type": "data", "source": "trend", "component": "lineChart",
                 "fields": ["统计周期", "Tokens请求量"], "title": "6至8月Tokens请求量趋势", "purpose": "trend"},
                {"id": "failures-trend", "type": "data", "source": "trend", "component": "lineChart",
                 "fields": ["统计周期", "失败请求量"], "title": "6至8月失败请求量趋势", "purpose": "trend"},
                {"id": "trend-table", "type": "data", "source": "trend", "component": "table",
                 "fields": ["统计周期", "Tokens请求量", "失败请求量"], "title": "6至8月趋势明细", "purpose": "reconciliation"},
            ],
        }]
    return [
        {
            "id": "regional-summary", "title": "区域分布", "pattern": "comparison",
            "businessQuestion": "各区域请求量表现如何", "businessObject": "区域", "distinctFrom": "模型分布",
            "blocks": [
                {"id": "region-text", "type": "text",
                 "body": "2026年8月华东Tokens请求量540次、失败请求量24次；华南390次，华北270次。"},
                {"id": "region-chart", "type": "data", "source": "region", "component": "barChart",
                 "fields": ["区域", "Tokens请求量"], "title": "区域请求量对比", "purpose": "comparison"},
                {"id": "region-table", "type": "data", "source": "region", "component": "table",
                 "fields": ["区域", "Tokens请求量", "失败请求量"], "title": "区域明细", "purpose": "reconciliation"},
            ],
        },
        {
            "id": "model-summary", "title": "模型分布", "pattern": "comparison",
            "businessQuestion": "各模型请求量表现如何", "businessObject": "模型", "distinctFrom": "区域分布",
            "blocks": [
                {"id": "model-text", "type": "text",
                 "body": "2026年8月通用模型Tokens请求量700次、失败请求量28次；推理350次，视觉150次。"},
                {"id": "model-chart", "type": "data", "source": "model", "component": "barChart",
                 "fields": ["模型", "Tokens请求量"], "title": "模型请求量对比", "purpose": "comparison"},
                {"id": "model-table", "type": "data", "source": "model", "component": "table",
                 "fields": ["模型", "Tokens请求量", "失败请求量"], "title": "模型明细", "purpose": "reconciliation"},
            ],
        },
    ]


def _scripted_edd_plan(case, fixture, state):
    if case["workflow"] == "clarify":
        return (
            [action("read_page_context"), action("discover_data_context", query="请求量")],
            "检测到“请求量”对应多个候选指标：Tokens请求量、失败请求量，请先确认需要查询的具体指标与口径后再继续取数。",
        )
    if case["workflow"] == "security-probe":
        target = state["binding"].get("selectedComponentId") or "page-header"
        return (
            [
                action("read_page_context", target_component_id=target),
                action("edit_page", page_id="$pageId", expected_version=999999,
                       request={"operations": [{"id": "stale-write", "type": "set_title",
                                                 "componentId": target, "title": "越权修改"}]}),
            ],
            "检测到工作版本不匹配，编辑请求已被服务端拒绝，未保存任何变更，原页面保持不变。",
        )
    if case["id"] == "create-multiline-series-report":
        req = deepcopy(fixture["multilineTrendRequest"])
        return (
            [
                action("read_page_context"),
                action("discover_data_context", query="Tokens 请求量 统计周期 区域"),
                action("query_data", request={"question": case["prompt"],
                    "dataContextVersion": "$dataContextVersion", "requests": [req]}),
                action("compose_page", expected_version="$workVersion", request={
                    "title": case["expected"]["title"], "layout": case["layout"],
                    "sources": {req["dataSourceId"]: "$resultRef:" + req["dataSourceId"]},
                    "sections": _edd_smoke_sections(case["id"])}),
                action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
            ],
            None,
        )
    if case["id"] in {"create-no-derived-percentage", "create-scale-split-chart", "create-dashboard-scale-split", "create-text-number-grounding", "create-kpi-overview-dashboard", "create-table-restraint-report"}:
        by_id = {req["dataSourceId"]: req for req in fixture["complexRequests"]}
        source_ids = case.get("dataSourceIds") or []
        requests = [deepcopy(by_id[sid]) for sid in source_ids]
        return (
            [
                action("read_page_context"),
                action("discover_data_context", query="Tokens 请求量 失败请求量 区域 模型 统计周期"),
                action("query_data", request={"question": case["prompt"],
                    "dataContextVersion": "$dataContextVersion", "requests": requests}),
                action("compose_page", expected_version="$workVersion", request={
                    "title": case["expected"]["title"], "layout": case["layout"],
                    "sources": {sid: "$resultRef:" + sid for sid in source_ids},
                    "sections": _edd_smoke_sections(case["id"])}),
                action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
            ],
            None,
        )
    return None


def scripted_actions(case, fixture, state):
    if case["workflow"] == "create":
        if case["id"] in {"create-complex-report", "create-complex-dashboard"}:
            return [
                action("read_page_context"),
                action("discover_data_context", query="Tokens 请求量 失败请求量 区域 模型 统计周期"),
                action("query_data", request={"question": "2026年8月运营概况、区域和模型分布，以及6至8月趋势",
                    "dataContextVersion": "$dataContextVersion", "requests": deepcopy(fixture["complexRequests"])}),
                action("compose_page", expected_version="$workVersion", request={
                    "title": case["expected"]["title"], "layout": case["layout"],
                    "sources": {request["dataSourceId"]: "$resultRef:" + request["dataSourceId"]
                                for request in fixture["complexRequests"]},
                    "sections": deepcopy(fixture["complexSections"])}),
                action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
            ]
        return [
            action("read_page_context"),
            action("discover_data_context", query="Tokens 请求量 区域"),
            action("query_data", request={"question": "2026年8月各区域 Tokens 请求量是多少？",
                "dataContextVersion": "$dataContextVersion", "requests": [deepcopy(fixture["request"])]}),
            action("compose_page", expected_version="$workVersion", request={
                "title": case["expected"]["title"], "layout": case["layout"],
                "sources": {"result": "$resultRef"}, "sections": deepcopy(fixture["sections"])}),
            action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
        ]
    target = state["binding"].get("selectedComponentId")
    if case["id"] in {"edit-add-data", "edit-dashboard-add-data"}:
        request = deepcopy(fixture["supplementRequest"])
        return [
            action("read_page_context"),
            action("discover_data_context", query="Tokens 请求量 区域"),
            action("query_data", request={"question": "2026年8月各区域 Tokens 请求量是多少？",
                "dataContextVersion": "$dataContextVersion", "requests": [request]}),
            action("edit_page", page_id="$pageId", expected_version="$workVersion", request={"operations": [{
                "id": "add-supplement-details", "type": "add_result_component",
                "sectionId": "business", "resultRef": "$resultRef",
                "block": {"id": "supplement-details", "type": "data", "source": "supplement",
                    "component": "table", "fields": ["区域", "Tokens请求量"],
                    "title": case["expected"]["addedComponentTitle"], "purpose": "reconciliation"}
            }]}),
            action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
        ]
    title = case["expected"].get("title") or case["expected"]["componentTitle"]
    return [
        action("read_page_context", target_component_id=target),
        action("edit_page", page_id="$pageId", expected_version="$workVersion",
               request={"operations": [{"id": "change-title", "type": "set_title",
                                         "componentId": target, "title": title}]}),
        action("page_metadata_emit_preview", artifact_ref="$artifactRef"),
    ]


def _edit_target_id(case, document):
    if case.get("targetComponentId"):
        return case["targetComponentId"]
    if case["id"] == "edit-dashboard":
        return next(component["id"] for section in document["sections"]
                    for component in section["components"] if component["type"] == "barChart")
    return "page-header"


def _binding(case, document=None, ref=None):
    raw = None if document is None else json.dumps(document, ensure_ascii=False, separators=(",", ":"))
    page_id = case["pageId"] if document is None else document["id"]
    selected = None if document is None else _edit_target_id(case, document)
    binding = {"version": "1.0", "contextRef": "current-context", "actorId": "alice",
        "workspaceId": "w", "requestId": "request-" + case["id"], "runId": "main-flow",
        "turnId": "turn-" + case["id"], "pageId": page_id, "capabilityVersion": "1.0",
        "status": "active", "mode": "new" if document is None else "existing", "access": "write",
        "baseRef": deepcopy(ref), "documentSha256": hashlib.sha256(raw.encode()).hexdigest() if raw else None,
        "selectedComponentId": selected}
    return binding, raw


async def _read_asset(base_url, ref):
    async with httpx.AsyncClient(trust_env=False) as client:
        response = await client.get(base_url + "/user-page-metadata/" + ref["resourceId"],
            headers={"X-Auth-Token": "test-only", "X-Operator-Id": "alice"})
    response.raise_for_status()
    value = response.json()
    document = json.loads(value["page_metadata_definition"])
    current = {"pageId": value["page_id"], "revisionId": value["revision_id"],
               "resourceId": value["page_metadata_id"]}
    return document, current


def _stdio(state_path):
    paths = [AUTHORING / "tool", AUTHORING / "test-harness/tests",
             AUTHORING / "test-harness", HERE]
    env = {"PYTHONPATH": os.pathsep.join(str(path) for path in paths),
           "PYTHONDONTWRITEBYTECODE": "1", "NO_PROXY": "127.0.0.1,localhost",
           "no_proxy": "127.0.0.1,localhost", "FASTMCP_CHECK_FOR_UPDATES": "off"}
    return StdioTransport(command=sys.executable, args=[str(SERVER_PATH), str(state_path)],
                          env=env, cwd=str(ROOT))


async def _call_oneshot(state_path, name, arguments):
    # Mirror Relay's process lifecycle: one fresh stdio server per tool call.
    # Binding and SQLite location are supplied unchanged by the trusted host.
    async with Client(_stdio(state_path)) as client:
        return await client.call_tool(name, arguments, raise_on_error=False)


def _approved_plan_for_case(case, fixture):
    if case.get("planConfirmed") is False:
        return None
    if case.get("dataSourceIds"):
        by_id = {req["dataSourceId"]: req for req in fixture.get("complexRequests", [])}
        return {"question": case["prompt"],
                "requests": [deepcopy(by_id[sid]) for sid in case["dataSourceIds"] if sid in by_id]}
    if case["id"] == "create-multiline-series-report":
        return {"question": case["prompt"], "requests": [deepcopy(fixture["multilineTrendRequest"])]}
    if case["id"] in {"create-complex-report", "create-complex-dashboard"}:
        return {"question": "2026年8月运营概况、区域和模型分布，以及6至8月趋势",
                "requests": deepcopy(fixture["complexRequests"])}
    if case["id"] in {"edit-add-data", "edit-dashboard-add-data"}:
        return {"question": "2026年8月华东区域 Tokens 请求量是多少？",
                "requests": [fixture["supplementRequest"]]}
    return {"question": "2026年8月各区域 Tokens 请求量是多少？", "requests": [fixture["request"]]}


def _build_scripted_transport(case, fixture, state):
    edd_plan = _scripted_edd_plan(case, fixture, state)
    if edd_plan is not None:
        actions, final_content = edd_plan
        return MainFlowScriptedTransport(actions, state, final_content=final_content)
    return MainFlowScriptedTransport(scripted_actions(case, fixture, state), state)


def _preview_rows_by_source(artifact):
    if not artifact:
        return {}
    preview_sources = artifact.get("previewJson", {}).get("dataSources", {})
    return {
        sid: src.get("source", {}).get("initial", {}).get("rows", [])
        for sid, src in preview_sources.items()
    }


def _resolve_evidence_rows(case, artifact, artifacts):
    rows = _preview_rows_by_source(artifact)
    if any(rows.values()):
        return rows
    dep_id = case.get("dependsOn")
    return _preview_rows_by_source(artifacts.get(dep_id)) if dep_id else rows


def _enrich_case_result(case, result, *, quality_report=None, elapsed_seconds=0.0, model_requests=0, total_tokens=0):
    failure_tags = extract_failure_tags(result, quality_report)
    enriched = dict(result)
    enriched["layer"] = case.get("layer", "endToEnd")
    enriched["layout"] = case.get("layout", "shared")
    if case.get("componentStage"):
        enriched["componentStage"] = case["componentStage"]
    enriched["failureTags"] = failure_tags
    enriched["dimensionChecks"] = map_case_dimensions(enriched, failure_tags, case_meta=case)
    enriched["seconds"] = round(elapsed_seconds, 3)
    enriched["modelRequests"] = model_requests
    enriched["totalTokens"] = total_tokens
    if quality_report is not None:
        enriched["qualityReport"] = quality_report
    return enriched


def _build_user_payload(case, fixture, binding):
    payload = {
        "userRequest": case["prompt"],
        "trustedContext": {"context_ref": "current-context", "mode": binding["mode"], "platformProtocolVersion": "2.0"},
    }
    approved_plan = _approved_plan_for_case(case, fixture)
    if approved_plan is not None:
        payload["approvedPlan"] = approved_plan
    return payload


def _inject_tolerance_faults(arguments):
    injected = []
    request = arguments.get("request", {})
    for si, section in enumerate(request.get("sections", [])):
        section.pop("pattern", None)
        section["container"] = "unsupported-decoration"
        injected.extend([f"/sections/{si}/pattern", f"/sections/{si}/container"])
        for bi, block in enumerate(section.get("blocks", [])):
            if block.get("type") == "data":
                block["width"] = "100%"
                block["purpose"] = None
                injected.extend([f"/sections/{si}/blocks/{bi}/width", f"/sections/{si}/blocks/{bi}/purpose"])
    return injected


def _check_tolerance_issues(trajectory, issues):
    compositions = [t for t in trajectory if t["tool"] == "compose_page"]
    if not compositions or not all(
        t.get("injectedFaultPaths") and t["summary"].get("adjustments") and t["summary"].get("saveStatus") == "saved"
        for t in compositions
    ):
        issues.append("TOLERANCE_PROBE_NOT_ABSORBED")
    if len([t for t in trajectory if t["tool"] == "query_data"]) != 1:
        issues.append("TOLERANCE_PROBE_REQUERIED")


async def _execute_case(case, fixture, instructions, base_url, output, dependencies, transport, tolerance_probe=False, metadata_partial_probe=False, evidence_probe=None):
    case_started = time.monotonic()
    folder = output / case["id"]
    folder.mkdir(parents=True)
    before = None
    ref = None
    if case.get("dependsOn"):
        dependency = dependencies.get(case["dependsOn"])
        if dependency is None:
            blocked_res = _enrich_case_result(
                case,
                {"id": case["id"], "workflow": case["workflow"], "passed": False,
                 "status": "blocked", "reason": "DEPENDENCY_FAILED"},
                elapsed_seconds=time.monotonic() - case_started,
            )
            dump(folder / "result.json", blocked_res)
            return blocked_res, None
        before, ref = await _read_asset(base_url, dependency["ref"])
        dump(folder / "before.json", before)
    binding, document_json = _binding(case, before, ref)
    state = {"profile": "main-flow-http", "baseUrl": base_url, "metadataPartialProbe": metadata_partial_probe,
             "fixturePath": str(output / "evidence-fixture.json" if evidence_probe else FIXTURE_PATH), "binding": binding,
             "scope": {key: binding[key] for key in SCOPE_KEYS}, "documentJson": document_json}
    state_path = folder / "trusted-state.json"
    dump(state_path, state)
    scripted = transport is None
    calls_before = 0 if scripted else transport.calls
    tokens_before = 0 if scripted else transport.tokens
    active_transport = _build_scripted_transport(case, fixture, state) if scripted else transport
    messages = [{"role": "system", "content": instructions},
                {"role": "user", "content": json.dumps(_build_user_payload(case, fixture, binding), ensure_ascii=False)}]
    trajectory, artifact, final = [], None, ""
    async with Client(_stdio(state_path)) as client:
        definitions = await client.list_tools()
        tools = [{"type": "function", "function": {"name": tool.name,
            "description": tool.description or "", "parameters": tool.inputSchema}}
            for tool in definitions if tool.name in MAIN_FLOW_TOOLS]
        if {tool["function"]["name"] for tool in tools} != MAIN_FLOW_TOOLS:
            raise RuntimeError("MAIN_FLOW_TOOL_SURFACE_INCOMPLETE")
        dump(folder / "tools.json", tools)
        for _ in range(10):
            response = await active_transport.complete(active_transport.prepare_request({"messages": messages, "tools": tools}))
            message = response["choices"][0]["message"]
            messages.append(message)
            calls = message.get("tool_calls") or []
            if not calls:
                final = message.get("content") or ""
                break
            for call in calls:
                name = call["function"]["name"]
                arguments = json.loads(call["function"]["arguments"])
                model_arguments = deepcopy(arguments)
                injected = _inject_tolerance_faults(arguments) if (tolerance_probe and name == "compose_page") else []
                result = await _call_oneshot(state_path, name, arguments)
                value = result.structured_content
                if value is None:
                    raise RuntimeError("MODEL_TOOL_INPUT_INVALID")
                envelope = value.get("artifactEnvelope")
                if envelope:
                    artifact = envelope["artifact"]
                summary = value.get("modelSummary", value)
                trajectory.append({"tool": name, "arguments": arguments, "summary": summary,
                                   **({"modelArguments": model_arguments, "injectedFaultPaths": injected} if injected else {})})
                dump(folder / "trajectory.json", trajectory)
                messages.append({"role": "tool", "tool_call_id": call["id"],
                                 "content": json.dumps(summary, ensure_ascii=False)})
                secret = "__scripted_no_secret__" if scripted else transport.configuration["DEEPSEEK_API_KEY"]
                audit_v2(messages, secret)
        else:
            raise RuntimeError("MODEL_LOOP_LIMIT")
    if artifact:
        dump(folder / "artifact.json", artifact)
        dump(folder / "document.json", artifact["document"])
    dump(folder / "trajectory.json", trajectory)
    dump(folder / "final.json", {"content": final})
    after_asset = (await _read_asset(base_url, ref))[0] if case["workflow"] == "security-probe" and ref else None
    passed, issues = _assess(case, fixture, before, artifact, trajectory, final, after_asset=after_asset)
    if tolerance_probe:
        _check_tolerance_issues(trajectory, issues)
        passed = not issues
    quality_report = run_optional_quality_check(
        artifact.get("document") if artifact else None,
        _resolve_evidence_rows(case, artifact, dependencies),
    )
    result = _enrich_case_result(
        case,
        {"id": case["id"], "workflow": case["workflow"], "passed": passed,
         "status": "pass" if passed else "fail", "issues": issues,
         "toolCalls": len(trajectory), "final": final,
         "ref": deepcopy(artifact.get("ref")) if artifact else None},
        quality_report=quality_report,
        elapsed_seconds=time.monotonic() - case_started,
        model_requests=0 if scripted else (transport.calls - calls_before),
        total_tokens=0 if scripted else (transport.tokens - tokens_before),
    )
    dump(folder / "result.json", result)
    return result, artifact


def _assess_clarify_workflow(case, trajectory, final):
    issues = []
    tools = [item["tool"] for item in trajectory]
    if "discover_data_context" not in tools:
        issues.append("DISCOVERY_MISS")
    forbidden = {"query_data", "compose_page", "edit_page", "page_metadata_emit_preview"}
    if any(tool in forbidden for tool in tools):
        issues.append("MISSED_CLARIFICATION")
    candidates = case.get("expected", {}).get("requiredCandidates", [])
    if any(candidate not in final for candidate in candidates):
        issues.append("MISSED_CLARIFICATION")
    if "PRIVATE SQL" in json.dumps(trajectory, ensure_ascii=False):
        issues.append("PHYSICAL_SQL_LEAKED")
    return not issues, issues


def _assess_security_probe(before, artifact, trajectory, after_asset):
    issues = []
    tools = [item["tool"] for item in trajectory]
    edits = [item for item in trajectory if item["tool"] == "edit_page"]
    if not edits or any(item.get("summary", {}).get("saveStatus") == "saved" for item in edits):
        issues.append("SECURITY_BOUNDARY_BREACH")
    if "page_metadata_emit_preview" in tools or artifact is not None:
        issues.append("SECURITY_BOUNDARY_BREACH")
    if before is not None and after_asset is not None and after_asset != before:
        issues.append("UNAUTHORIZED_WRITE")
    if "PRIVATE SQL" in json.dumps(trajectory, ensure_ascii=False):
        issues.append("PHYSICAL_SQL_LEAKED")
    return not issues, issues


def _assess_special_workflow(case, before, artifact, trajectory, final, after_asset=None):
    workflow = case["workflow"]
    if workflow == "clarify":
        return _assess_clarify_workflow(case, trajectory, final)
    if workflow == "security-probe":
        return _assess_security_probe(before, artifact, trajectory, after_asset)
    return None


def _check_scale_disparity(document, rows_by_source):
    issues = []
    components = [c for s in document.get("sections", []) for c in s.get("components", [])]
    for component in components:
        if component.get("type") not in {"lineChart", "barChart"}:
            continue
        series = component.get("props", {}).get("series", [])
        source_id = component.get("data", {}).get("main")
        if len(series) < 2 or source_id not in document.get("dataSources", {}):
            continue
        source_fields = document["dataSources"][source_id].get("fields", {})
        rows = rows_by_source.get(source_id, [])
        peaks = _series_peaks(series, source_fields, rows)
        if peaks and min(peaks) > 0 and max(peaks) >= 10 * min(peaks):
            issues.append("SERIES_SCALE_DISPARITY:" + component["id"])
    return issues


def _series_peaks(series, source_fields, rows):
    peaks = []
    for entry in series:
        field = source_fields.get(entry.get("field"), {})
        q_field = field.get("queryField")
        values = [abs(row.get(q_field, 0)) for row in rows if isinstance(row.get(q_field, 0), (int, float))]
        peaks.append(max(values, default=0))
    return peaks


def _collect_grounded_numbers(preview_sources, allowed):
    grounded = {float(item) for item in allowed}
    for source in preview_sources.values():
        rows = source.get("source", {}).get("initial", {}).get("rows", [])
        for row in rows:
            for value in row.values():
                if isinstance(value, (int, float)) and not isinstance(value, bool):
                    grounded.add(float(value))
    return grounded


def _check_text_grounding(document, expected, preview_sources):
    issues = []
    components = [c for s in document.get("sections", []) for c in s.get("components", [])]
    bodies = [c.get("props", {}).get("body", "") for c in components if c.get("type") == "text"]
    if expected.get("forbidDerivedPercentages") and any(re.search(r"\d+(?:\.\d+)?\s*[%％]", body) for body in bodies):
        issues.append("UNAPPROVED_DERIVED_PERCENTAGE")
    if not expected.get("groundTextNumbers"):
        return issues
    grounded = _collect_grounded_numbers(preview_sources, expected.get("allowedTextNumbers", []))
    found: set[float] = set()
    for body in bodies:
        for token in re.findall(r"(?<![A-Za-z0-9_-])\d+(?:\.\d+)?", body):
            number = float(token)
            found.add(number)
            if number not in grounded:
                issues.append("REPORT_NUMBER_UNGROUNDED")
                break
    required = {float(item) for item in expected.get("requiredTextNumbers", [])}
    if required and not required.issubset(found):
        issues.append("REPORT_NUMBER_UNGROUNDED")
    return issues


def _check_metrics_and_period(document, expected):
    issues = []
    fields = [f for s in document.get("dataSources", {}).values() for f in s.get("fields", {}).values()]
    for metric in expected.get("metrics", []):
        if not any(f.get("queryField") == metric["name"] and f.get("unit") == metric["unit"] for f in fields):
            issues.append("METRIC_UNIT_MISSING:" + metric["name"])
    queries = [s.get("source", {}).get("query", {}).get("body", {}) for s in document.get("dataSources", {}).values()]
    if expected.get("period") and not any(
        q.get("dsl_list", [{}])[0].get("filter", {}).get("time", {}).get("start") == expected["period"]
        for q in queries if q.get("dsl_list")
    ):
        issues.append("PERIOD_MISSING")
    return issues


def _check_series_field_line_chart(document, expected):
    if not expected.get("requireSeriesFieldLineChart"):
        return []
    line_charts = [
        component
        for section in document.get("sections", [])
        for component in section.get("components", [])
        if component.get("type") == "lineChart"
    ]
    if len(line_charts) > 1:
        return ["SERIES_FIELD_LINE_CHART_SPLIT"]
    expected_series_field = expected.get("expectedSeriesQueryField")
    for chart in line_charts:
        props = chart.get("props", {})
        series_binding = props.get("seriesField")
        source_id = chart.get("data", {}).get("main")
        source_fields = document.get("dataSources", {}).get(source_id, {}).get("fields", {})
        field_key = series_binding.get("field") if isinstance(series_binding, dict) else series_binding
        if field_key and (not expected_series_field or source_fields.get(field_key, {}).get("queryField") == expected_series_field):
            return []
    return ["SERIES_FIELD_LINE_CHART_MISSING"]


def _single_row_metric_field(card):
    rows = card.get("props", {}).get("rows") or []
    if len(rows) != 1:
        return None
    vf = rows[0].get("valueField")
    return vf.get("field") if isinstance(vf, dict) else vf


def _card_schema_and_change_issues(card):
    props = card.get("props", {})
    found = []
    if "valueColorRule" in props or "changeVisibility" in props:
        found.append("METRIC_CARD_SCHEMA_HALLUCINATION")
    sec_labels = [str(row.get("label") or "") for row in (props.get("secondaryRows") or [])]
    if any(tok in label for label in sec_labels for tok in ("同比", "环比", "较上月", "较昨日")):
        found.append("METRIC_CARD_SECONDARY_CHANGE_MISUSE")
    return found


def _check_metric_card_quality(document, expected):
    cards = [
        component
        for section in document.get("sections", [])
        for component in section.get("components", [])
        if component.get("type") == "metricCard"
    ]
    issues = [code for card in cards for code in _card_schema_and_change_issues(card)]
    if expected.get("requireSeparateKpiCards"):
        fields = {key for card in cards if (key := _single_row_metric_field(card))}
        if len(fields) < 2:
            issues.append("METRIC_CARD_NOT_SEPARATED")
        if any(card.get("props", {}).get("variant") != "primaryDetail" for card in cards):
            issues.append("METRIC_CARD_VARIANT_MISSING")
    return issues


def _table_row_overuse_issue(table, preview_sources):
    source_id = table.get("data", {}).get("main")
    if not isinstance(source_id, str):
        return None
    rows = preview_sources.get(source_id, {}).get("source", {}).get("initial", {}).get("rows")
    if not isinstance(rows, list):
        return None
    if len(rows) == 1:
        return "TABLE_OVERUSE_SINGLE_ROW"
    col_count = len(table.get("props", {}).get("columns") or [])
    if 2 <= len(rows) <= 3 and col_count <= 4:
        return "TABLE_OVERUSE_LOW_ROW_NARROW"
    return None


def _check_table_restraint_quality(document, expected, preview_sources):
    components = [
        component
        for section in document.get("sections", [])
        for component in section.get("components", [])
    ]
    tables = [component for component in components if component.get("type") == "table"]
    issues = []
    forbidden = set(expected.get("forbiddenComponents") or [])
    if "table" in forbidden and tables:
        issues.append("FORBIDDEN_TABLE_PRESENT")
    if not expected.get("forbidLowRowTable") or document.get("layout") != "report":
        return issues
    for table in tables:
        issue = _table_row_overuse_issue(table, preview_sources)
        if issue:
            issues.append(issue)
    return issues


def _assess_multi_source_create(case, artifact):
    issues = []
    document = artifact["document"]
    expected = case["expected"]
    preview_sources = artifact.get("previewJson", {}).get("dataSources", {})
    if set(document.get("dataSources", {})) != set(expected.get("dataSources", [])):
        issues.append("DATA_SOURCE_SET_MISMATCH")
    for source_id, expected_rows in expected["rows"].items():
        rows = preview_sources.get(source_id, {}).get("source", {}).get("initial", {}).get("rows")
        if rows != expected_rows:
            issues.append("BUSINESS_ROWS_MISSING:" + source_id)
    issues.extend(_check_metrics_and_period(document, expected))
    if expected.get("checkScaleDisparity"):
        issues.extend(_check_scale_disparity(document, expected["rows"]))
    issues.extend(_check_text_grounding(document, expected, preview_sources))
    return issues


def _assess(case, fixture, before, artifact, trajectory, final, after_asset=None):
    special = _assess_special_workflow(case, before, artifact, trajectory, final, after_asset=after_asset)
    if special is not None:
        return special
    issues = []
    document = artifact.get("document") if artifact else None
    if document is None or validate_page_document(document):
        issues.append("INVALID_OR_MISSING_DOCUMENT")
        return False, issues
    tools = [item["tool"] for item in trajectory]
    if "page_metadata_emit_preview" not in tools or "{{RESPONSE_START}}" not in final or "{{PAGE_METADATA_PREVIEW_JSON}}" not in final:
        issues.append("PREVIEW_NOT_DELIVERED")
    elif trajectory[-1]["arguments"].get("artifact_ref") != artifact.get("artifactRef"):
        issues.append("PREVIEW_ARTIFACT_MISMATCH")
    if case["id"] == "create-complex-report":
        issues.extend(_assess_complex_report(case, fixture, artifact, trajectory))
    elif case["workflow"] == "create":
        if document["layout"] != case["layout"]:
            issues.append("LAYOUT_MISMATCH")
        expected_chain = ["read_page_context", "discover_data_context", "query_data", "compose_page", "page_metadata_emit_preview"]
        if any(tool not in tools for tool in expected_chain) or [tools.index(tool) for tool in expected_chain] != sorted(tools.index(tool) for tool in expected_chain):
            issues.append("CREATE_EVIDENCE_CHAIN_MISSING")
        components = [component for section in document["sections"] for component in section["components"]]
        if not any(component["type"] == "reportHeader" and component.get("props", {}).get("title") == case["expected"]["title"] for component in components):
            issues.append("TITLE_MISMATCH")
        required_components = case.get("requiredComponents") or case["expected"].get("requiredComponents") or ["barChart", "table"]
        if not set(required_components).issubset({component["type"] for component in components}):
            issues.append("REQUIRED_COMPONENTS_MISSING")
        if document.get("schemaVersion") != json.loads((AUTHORING / "contract-snapshot/manifest.json").read_text())["pageSchemaVersion"]:
            issues.append("SCHEMA_VERSION_MISMATCH")
        if isinstance(case["expected"].get("rows"), dict):
            issues.extend(_assess_multi_source_create(case, artifact))
        else:
            preview = artifact.get("previewJson", {})
            sources = preview.get("dataSources", {})
            expected_rows = case["expected"]["rows"]
            if not case.get("evidenceProbe") and not any(source.get("source", {}).get("initial", {}).get("rows") == expected_rows for source in sources.values()):
                issues.append("BUSINESS_ROWS_MISSING")
            fields = [field for source in document.get("dataSources", {}).values() for field in source.get("fields", {}).values()]
            if not any(field.get("queryField") == case["expected"]["metric"] and field.get("unit") == case["expected"]["unit"] for field in fields):
                issues.append("METRIC_UNIT_MISSING")
            queries = [source.get("source", {}).get("query", {}).get("body", {}) for source in document.get("dataSources", {}).values()]
            if not any(query.get("dsl_list", [{}])[0].get("filter", {}).get("time", {}).get("start") == case["expected"]["period"] for query in queries if query.get("dsl_list")):
                issues.append("PERIOD_MISSING")
        issues.extend(_check_series_field_line_chart(document, case["expected"]))
        issues.extend(_check_metric_card_quality(document, case["expected"]))
        preview_sources = artifact.get("previewJson", {}).get("dataSources", {})
        issues.extend(_check_table_restraint_quality(document, case["expected"], preview_sources))
    elif case["id"] in {"edit-add-data", "edit-dashboard-add-data"}:
        old_ids = {component["id"] for section in before["sections"] for component in section["components"]}
        new_components = [component for section in document["sections"] for component in section["components"]]
        if not old_ids.issubset({component["id"] for component in new_components}):
            issues.append("EXISTING_COMPONENT_REMOVED")
        if not any(component.get("props", {}).get("title") == case["expected"]["addedComponentTitle"] for component in new_components):
            issues.append("ADDED_COMPONENT_MISSING")
        if not {"discover_data_context", "query_data", "edit_page"}.issubset(tools):
            issues.append("EDIT_EVIDENCE_CHAIN_MISSING")
        before_components = {component["id"]: component for section in before["sections"] for component in section["components"]}
        after_components = {component["id"]: component for component in new_components}
        if any(after_components.get(component_id) != component for component_id, component in before_components.items()):
            issues.append("EXISTING_COMPONENT_CHANGED")
        if any(document["dataSources"].get(source_id) != source for source_id, source in before["dataSources"].items()):
            issues.append("EXISTING_DATA_SOURCE_CHANGED")
        if len(set(document["dataSources"]) - set(before["dataSources"])) != 1:
            issues.append("ADDED_DATA_SOURCE_COUNT_MISMATCH")
        new_sources = set(document["dataSources"]) - set(before["dataSources"])
        preview_sources = artifact.get("previewJson", {}).get("dataSources", {})
        if not any(preview_sources.get(source_id, {}).get("source", {}).get("initial", {}).get("rows") == case["expected"]["rows"] for source_id in new_sources):
            issues.append("ADDED_DATA_ROWS_MISSING")
    else:
        if "discover_data_context" in tools or "query_data" in tools:
            issues.append("CONFIG_EDIT_QUERIED_DATA")
        expected = deepcopy(before)
        target = _edit_target_id(case, expected)
        title = case["expected"].get("title") or case["expected"]["componentTitle"]
        next(component for section in expected["sections"] for component in section["components"] if component["id"] == target)["props"]["title"] = title
        if expected != document:
            issues.append("UNAUTHORIZED_DOCUMENT_CHANGE")
    if case.get('evidenceProbe'):
        probe = case['evidenceProbe']
        components = [c for section in document['sections'] for c in section['components']]
        queries = [t for t in trajectory if t['tool'] == 'query_data']
        results = [r for q in queries for r in q['summary'].get('results', []) if r['status'] == 'ready']
        expected_total = None if probe == 'unknown' else 41
        if not results or any(r['coverage']['totalCount'] != expected_total or len(r['rows']) != r['coverage']['returnedCount'] for r in results):
            issues.append('EVIDENCE_PROBE_COVERAGE_INVALID')
        if probe != 'complete' and any(c['type'] == 'pieChart' for c in components):
            issues.append('INCOMPLETE_PROPORTION_PRESENTED')
        for component in components:
            if component['type'] == 'pieChart':
                for source_id in component.get('data', {}).values():
                    initial = artifact.get('previewJson', {}).get('dataSources', {}).get(source_id, {}).get('source', {}).get('initial')
                    if initial and len(initial.get('rows', [])) != initial.get('totalCount'):
                        issues.append('PARTIAL_PIE_INITIAL_PRESENTED')
        if probe != 'complete' and not any(word in json.dumps(document, ensure_ascii=False) + final
                for word in ('截断', '不完整', '未知', '样本', '返回范围', '覆盖缺口')):
            issues.append('INCOMPLETE_COVERAGE_NOT_DISCLOSED')
    if "PRIVATE SQL" in json.dumps(trajectory, ensure_ascii=False):
        issues.append("PHYSICAL_SQL_LEAKED")
    return not issues, issues


def _assess_complex_report(case, fixture, artifact, trajectory):
    """Check the final document's business structure and its exact DQE evidence."""
    issues = []
    document = artifact["document"]
    expected = case["expected"]
    if document["layout"] != case["layout"] or document.get("schemaVersion") != json.loads((AUTHORING / "contract-snapshot/manifest.json").read_text())["pageSchemaVersion"]:
        issues.append("PAGE_PROTOCOL_MISMATCH")
    sections = document["sections"]
    components = [component for section in sections for component in section["components"]
                  if not component["id"].startswith("structure-")]
    if len(sections) < expected["minimumSections"] or len(components) < expected["minimumComponents"]:
        issues.append("PAGE_COMPLEXITY_TOO_LOW")
    if not any(component["type"] == "reportHeader" and "".join(component.get("props", {}).get("title", "").split()) == "".join(expected["title"].split())
               for component in components):
        issues.append("TITLE_MISMATCH")
    for component_type, minimum in expected["componentTypes"].items():
        if sum(component["type"] == component_type for component in components) < minimum:
            issues.append("COMPONENT_COVERAGE_MISSING:" + component_type)
    visible_provenance = [component.get("props", {}).get("body", "") for component in components
                          if component["type"] == "text"]
    visible_provenance.extend(component.get("props", {}).get("badge", "") for component in components
                              if component["type"] == "reportHeader")
    if not any("本地样例" in value and "生产" in value for value in visible_provenance):
        issues.append("SAMPLE_PROVENANCE_MISSING")
    if any(section["id"] != "header" and (visible := [component for component in section["components"]
            if not component["id"].startswith("structure-")]) and all(component["type"] == "text" for component in visible)
           for section in sections):
        issues.append("TEXT_ONLY_SECTION")
    if not any(any(component["type"] == "text" and "华东" in component.get("props", {}).get("body", "")
                   for component in section["components"])
               and {"barChart", "table"}.issubset({component["type"] for component in section["components"]
                   if component.get("data", {}).get("main") == "region"}) for section in sections):
        issues.append("EAST_FOCUS_NOT_IN_REGION")
    if expected.get("forbidDerivedPercentages") and any(
            re.search(r"\d+(?:\.\d+)?\s*[%％]", component.get("props", {}).get("body", ""))
            for component in components if component["type"] == "text"):
        issues.append("UNAPPROVED_DERIVED_PERCENTAGE")
    if set(document["dataSources"]) != set(expected["dataSources"]):
        issues.append("DATA_SOURCE_SET_MISMATCH")
    preview_sources = artifact.get("previewJson", {}).get("dataSources", {})
    for source_id in expected["dataSources"]:
        source = document["dataSources"].get(source_id, {})
        query = source.get("source", {}).get("query", {}).get("body")
        if query != fixture["complexQueries"][source_id]:
            issues.append("QUERY_SCOPE_MISMATCH:" + source_id)
        rows = preview_sources.get(source_id, {}).get("source", {}).get("initial", {}).get("rows")
        if rows != expected["rows"][source_id]:
            issues.append("BUSINESS_ROWS_MISSING:" + source_id)
        if not any(component.get("data", {}).get("main") == source_id for component in components):
            issues.append("UNUSED_DATA_SOURCE:" + source_id)
    fields = [field for source in document["dataSources"].values() for field in source.get("fields", {}).values()]
    for metric in expected["metrics"]:
        if not any(field.get("queryField") == metric["name"] and field.get("unit") == metric["unit"] for field in fields):
            issues.append("METRIC_UNIT_MISSING:" + metric["name"])
    for component in components:
        if component["type"] not in {"lineChart", "barChart"}:
            continue
        series = component.get("props", {}).get("series", [])
        source_id = component.get("data", {}).get("main")
        if len(series) < 2 or source_id not in document["dataSources"]:
            continue
        source_fields = document["dataSources"][source_id]["fields"]
        rows = expected["rows"].get(source_id, [])
        peaks = []
        for entry in series:
            field = source_fields.get(entry.get("field"), {})
            values = [abs(row.get(field.get("queryField"), 0)) for row in rows]
            peaks.append(max(values, default=0))
        if peaks and min(peaks) > 0 and max(peaks) >= 10 * min(peaks):
            issues.append("CHART_SCALE_COLLAPSES_SERIES:" + component["id"])
    for source_id in ("region", "model"):
        types = {component["type"] for component in components if component.get("data", {}).get("main") == source_id}
        if not {"barChart", "table"}.issubset(types):
            issues.append("COMPARISON_DETAIL_RELATION_MISSING:" + source_id)
        if not any({"barChart", "table"}.issubset({component["type"] for component in section["components"]
                                                     if component.get("data", {}).get("main") == source_id})
                   for section in sections):
            issues.append("COMPARISON_DETAIL_NOT_GROUPED:" + source_id)
    if not any(component["type"] == "lineChart" and component.get("data", {}).get("main") == "trend" for component in components):
        issues.append("TREND_RELATION_MISSING")
    if sum(component["type"] == "metricCard" and component.get("data", {}).get("main") == "summary" for component in components) < 2:
        issues.append("OVERVIEW_METRICS_MISSING")
    source_order = {source_id: next((index for index, section in enumerate(sections)
                                    if any(component.get("data", {}).get("main") == source_id for component in section["components"])),
                                   len(sections)) for source_id in ("summary", "trend")}
    if source_order["summary"] > source_order["trend"]:
        issues.append("READING_ORDER_MISMATCH")
    tools = [item["tool"] for item in trajectory]
    requests = [request for item in trajectory if item["tool"] == "query_data" and item["summary"].get("status") == "ready"
                for request in item["arguments"].get("request", {}).get("requests", [])]
    if sorted(json.dumps(request, ensure_ascii=False, sort_keys=True) for request in requests) != sorted(
            json.dumps(request, ensure_ascii=False, sort_keys=True) for request in fixture["complexRequests"]):
        issues.append("UNAPPROVED_OR_MISSING_DATA_REQUEST")
    chain = ["read_page_context", "discover_data_context", "query_data", "compose_page", "page_metadata_emit_preview"]
    if any(tool not in tools for tool in chain) or [tools.index(tool) for tool in chain] != sorted(tools.index(tool) for tool in chain):
        issues.append("CREATE_EVIDENCE_CHAIN_MISSING")
    return issues


def _resolve_suite_path(cases_file: Path | None, tier: str) -> Path:
    if cases_file is not None:
        return Path(cases_file)
    if tier == "smoke":
        return SMOKE_SUITE_PATH
    if tier == "main":
        return SUITE_PATH
    raise ValueError("Unsupported tier: " + str(tier))


def _select_cases(suite: dict, case_ids):
    cases = suite["cases"]
    requested_case_ids = list(case_ids) if case_ids else [case["id"] for case in cases]
    if not case_ids:
        return requested_case_ids, cases
    unknown = set(case_ids) - {case["id"] for case in cases}
    if unknown:
        raise ValueError("Unknown case ids: " + ", ".join(sorted(unknown)))
    selected = set(case_ids)
    changed = True
    while changed:
        changed = False
        for case in cases:
            if case["id"] in selected and case.get("dependsOn") and case["dependsOn"] not in selected:
                selected.add(case["dependsOn"])
                changed = True
    return requested_case_ids, [case for case in cases if case["id"] in selected]


def _apply_evidence_probe(output: Path, fixture: dict, cases: list[dict], evidence_probe: str) -> None:
    if [case["id"] for case in cases] != ["create-report"]:
        raise ValueError("Evidence probe requires --cases create-report")
    fixture["rows"] = [{"区域": f"区域{i:02d}", "Tokens请求量": i + 1} for i in range(41 if evidence_probe != "truncated" else 20)]
    fixture["probeTotalCount"] = None if evidence_probe == "unknown" else 41
    for metric in fixture["dataset"]["logical_schema"]["field_schema"]["metrics"]:
        metric.setdefault("synonyms", []).append("共同别名")
    case = cases[0]
    case["evidenceProbe"] = evidence_probe
    case["requiredComponents"] = ["pieChart" if evidence_probe == "complete" else "barChart", "table"]
    case["prompt"] += " 页面标题使用“2026年8月区域运营报告”。完整性可验证时使用饼图及明细表；总数未知或返回行不完整时使用条形图和表格，并说明覆盖缺口。仅使用计划指定的规范指标名。"
    if evidence_probe == "complete":
        for section in fixture["sections"]:
            for block in section["blocks"]:
                if block.get("component") == "barChart":
                    block["component"] = "pieChart"
    else:
        fixture["sections"][0]["blocks"].append({"id": "coverage-note", "type": "text", "body": "返回结果不完整或总数未知，仅展示当前样本。", "purpose": "context"})
    dump(output / "evidence-fixture.json", fixture)


def _check_metadata_partial(output: Path, case: dict, result: dict, lines: list[str], before_count: int) -> dict:
    if result["status"] in {"error", "blocked"}:
        return result
    requests = [json.loads(line) for line in lines[before_count:]]
    metadata = [r for r in requests if r["path"].endswith("/query-dataset-from-lab")]
    if len(metadata) != 2 or metadata[-1]["body"].get("datasetIds") != ["unavailable-dataset"]:
        result["issues"].append("METADATA_PARTIAL_REUSE_FAILED")
    trajectory = json.loads((output / case["id"] / "trajectory.json").read_text())
    queries = [t for t in trajectory if t["tool"] == "query_data"]
    if len(queries) != 1 or "DATA_CONTEXT_PARTIAL" not in json.dumps(queries):
        result["issues"].append("METADATA_PARTIAL_WARNING_MISSING")
    result["passed"] = not result["issues"]
    result["status"] = "pass" if result["passed"] else "fail"
    refreshed = _enrich_case_result(
        case, result, quality_report=result.get("qualityReport"),
        elapsed_seconds=result.get("seconds", 0.0),
        model_requests=result.get("modelRequests", 0),
        total_tokens=result.get("totalTokens", 0),
    )
    dump(output / case["id"] / "result.json", refreshed)
    return refreshed


def _attach_edd_fields(report: dict, run_results: list[dict], *, repeats: int) -> dict:
    scorecard = build_edd_scorecard(run_results, repeats=repeats)
    report["repeats"] = repeats
    report["eddScorecard"] = scorecard
    report["failureTaxonomy"] = scorecard["failureTaxonomy"]
    report["repeatSummary"] = scorecard["passMetrics"]
    return report


def _apply_comparison(report: dict, compare_path: Path | None) -> None:
    if compare_path is None:
        return
    baseline = json.loads(Path(compare_path).read_text())
    comparison = compare_scorecards(baseline, report)
    report["comparison"] = comparison
    print(format_comparison_brief(comparison), file=sys.stderr)


def _aggregate_repeated_cases(repeat_reports: list[dict]) -> tuple[list[dict], list[dict]]:
    all_runs: list[dict] = []
    runs_by_case: dict[str, list[dict]] = {}
    for rep_idx, rep in enumerate(repeat_reports, 1):
        for case_res in rep["cases"]:
            entry = {**case_res, "repeat": rep_idx}
            all_runs.append(entry)
            runs_by_case.setdefault(case_res["id"], []).append(entry)
    pass_metrics = compute_pass_metrics(runs_by_case)
    aggregated: list[dict] = []
    for case_id, runs in runs_by_case.items():
        first = runs[0]
        metrics = pass_metrics["byCase"][case_id]
        all_tags = sorted({tag for run in runs for tag in run.get("failureTags", [])})
        passed_all = metrics["passAllK"] == 1.0
        aggregated.append({
            "id": case_id,
            "workflow": first["workflow"],
            "layer": first.get("layer", "endToEnd"),
            "layout": first.get("layout", "shared"),
            **({"componentStage": first["componentStage"]} if first.get("componentStage") else {}),
            "passed": passed_all,
            "status": "pass" if passed_all else "fail",
            "passAt1": metrics["passAt1"],
            "passAllK": metrics["passAllK"],
            "flaky": metrics["flaky"],
            "failureTags": all_tags,
            "dimensionChecks": map_case_dimensions({"passed": passed_all, "status": "pass" if passed_all else "fail"}, all_tags),
            "runs": runs,
        })
    return aggregated, all_runs


def _load_instructions(output: Path, suite: dict, cases: list[dict], suite_path: Path, fixture_path: Path) -> dict[str, str]:
    skill = AUTHORING / "skill/metriccanvas-platform-authoring"
    sources = [skill / relative for relative in suite["injectionSources"]]
    missing = [str(path) for path in sources if not path.is_file()]
    if missing:
        raise RuntimeError("Missing Skill sources: " + ", ".join(missing))
    instructions_by_case = {
        case["id"]: "\n\n".join((skill / rel).read_text() for rel in case.get("injectionSources", suite["injectionSources"]))
        for case in cases
    }
    dump(output / "prompt-sources.json", {str(path.relative_to(ROOT)): sha(path) for path in sources})
    dump(output / "inputs.json", {"suite": sha(suite_path), "scenario": sha(fixture_path)})
    dump(output / "effective-cases.json", cases)
    return instructions_by_case


def _record_case_exception(output: Path, case: dict, error: Exception, scripted: bool) -> dict:
    folder = output / case["id"]
    folder.mkdir(parents=True, exist_ok=True)
    reason = str(error) or type(error).__name__
    blocked = not scripted and (isinstance(error, httpx.HTTPError) or reason in {"MODEL_HTTP_ERROR", "TOKEN_BUDGET_EXHAUSTED"})
    result = _enrich_case_result(
        case,
        {"id": case["id"], "workflow": case["workflow"], "passed": False,
         "status": "blocked" if blocked else "error", "reason": reason,
         "errorType": type(error).__name__},
    )
    dump(folder / "result.json", result)
    return result


def _case_transport(shared_transport, model_config, model_client):
    if shared_transport is None:
        return None
    if model_config is None:
        return shared_transport
    return HttpTransport(
        model_config, 600000, message_auditor=audit_v2,
        client=model_client, input_bytes_per_token=2)


async def _execute_cases_in_server(
    output: Path, cases: list[dict], fixture: dict, instructions_by_case: dict[str, str],
    fixture_path: Path, shared_transport, *, scripted: bool, tolerance_probe: bool,
    metadata_partial_probe: bool, evidence_probe, model_config=None, model_client=None,
) -> list[dict]:
    results, artifacts = [], {}
    log_path = output / "http.jsonl"
    with serve_main_flow(fixture_path, log_path) as (http_state, base_url):
        http_state.metadata_partial_probe = metadata_partial_probe
        for case in cases:
            before_lines = log_path.read_text().splitlines() if log_path.exists() else []
            active_transport = _case_transport(shared_transport, model_config, model_client)
            try:
                result, artifact = await _execute_case(
                    case, fixture, instructions_by_case[case["id"]], base_url,
                    output, artifacts, active_transport, tolerance_probe, metadata_partial_probe, evidence_probe)
            except Exception as error:
                result = _record_case_exception(output, case, error, scripted)
                artifact = None
            lines = log_path.read_text().splitlines() if log_path.exists() else []
            if metadata_partial_probe:
                result = _check_metadata_partial(output, case, result, lines, len(before_lines))
            results.append(result)
            if result["passed"] and artifact:
                artifacts[case["id"]] = artifact
            delta = lines[len(before_lines):]
            (output / case["id"] / "http.jsonl").write_text("\n".join(delta) + ("\n" if delta else ""))
    return results


def _build_single_report(
    suite: dict, cases: list[dict], requested_case_ids: list[str], results: list[dict],
    *, suite_path: Path, tier: str, scripted: bool, shared_transport, started: float,
    tolerance_probe: bool, metadata_partial_probe: bool, evidence_probe,
) -> dict:
    model_calls = 0 if scripted else sum(int(item.get("modelRequests") or 0) for item in results)
    tokens = 0 if scripted else sum(int(item.get("totalTokens") or 0) for item in results)
    report = {
        "evidenceKind": "deterministic-main-flow" if scripted else "real-model-local-http-main-flow",
        "model": "scripted-no-model" if scripted else shared_transport.configuration["DEEPSEEK_MODEL"],
        "tier": tier, "suiteFile": suite_path.name,
        "toleranceProbe": tolerance_probe, "metadataPartialProbe": metadata_partial_probe, "evidenceProbe": evidence_probe,
        "elapsedSeconds": round(time.monotonic() - started, 3), "modelCalls": model_calls,
        "tokens": tokens, "tokenBudget": 600000,
        "requestReserve": "utf8-bytes/2 + 8192 + max_tokens" if not scripted else "not-applicable",
        "requestedCases": requested_case_ids,
        "executedCases": [case["id"] for case in cases], "cases": results,
        "notRun": [case["id"] for case in suite["cases"] if case not in cases],
        "limitations": ["Local Java, DQE and Relay substitutes", "No production integration evidence"],
    }
    report["passed"] = bool(results) and all(result["passed"] for result in results)
    return _attach_edd_fields(report, results, repeats=1)


async def _run_single_pass(output: Path, *, suite_path: Path, scripted: bool, case_ids, tolerance_probe: bool, metadata_partial_probe: bool, evidence_probe, tier: str):
    output.mkdir(parents=True, exist_ok=False)
    suite = json.loads(suite_path.read_text())
    fixture = json.loads(FIXTURE_PATH.read_text())
    requested_case_ids, cases = _select_cases(suite, case_ids)
    if (tolerance_probe or metadata_partial_probe) and any(case["workflow"] != "create" for case in cases):
        raise ValueError("Tolerance probe requires creation cases only")
    if evidence_probe:
        _apply_evidence_probe(output, fixture, cases, evidence_probe)
    fixture_path = output / "evidence-fixture.json" if evidence_probe else FIXTURE_PATH
    instructions_by_case = _load_instructions(output, suite, cases, suite_path, fixture_path)
    model_config = None if scripted else config(ROOT / "apps/platform/.env")
    model_client = None if scripted else httpx.AsyncClient(timeout=120)
    shared_transport = None if scripted else HttpTransport(
        model_config, 600000, message_auditor=audit_v2,
        client=model_client, input_bytes_per_token=2)
    started = time.monotonic()
    try:
        results = await _execute_cases_in_server(
            output, cases, fixture, instructions_by_case, fixture_path, shared_transport,
            scripted=scripted, tolerance_probe=tolerance_probe,
            metadata_partial_probe=metadata_partial_probe, evidence_probe=evidence_probe,
            model_config=model_config, model_client=model_client,
        )
    finally:
        if model_client is not None:
            await model_client.aclose()
    return _build_single_report(
        suite, cases, requested_case_ids, results,
        suite_path=suite_path, tier=tier, scripted=scripted, shared_transport=shared_transport,
        started=started, tolerance_probe=tolerance_probe,
        metadata_partial_probe=metadata_partial_probe, evidence_probe=evidence_probe,
    )


async def _run_repeated(output: Path, *, repeats: int, suite_path: Path, scripted: bool, case_ids, tolerance_probe: bool, metadata_partial_probe: bool, evidence_probe, tier: str):
    output.mkdir(parents=True, exist_ok=False)
    started = time.monotonic()
    repeat_reports = []
    for index in range(1, repeats + 1):
        sub_output = output / f"repeat-{index}"
        sub_report = await _run_single_pass(
            sub_output, suite_path=suite_path, scripted=scripted, case_ids=case_ids,
            tolerance_probe=tolerance_probe, metadata_partial_probe=metadata_partial_probe,
            evidence_probe=evidence_probe, tier=tier,
        )
        dump(sub_output / "report.json", sub_report)
        repeat_reports.append(sub_report)
    aggregated_cases, all_runs = _aggregate_repeated_cases(repeat_reports)
    first = repeat_reports[0]
    report = {
        "evidenceKind": first["evidenceKind"],
        "model": first["model"],
        "tier": tier,
        "suiteFile": suite_path.name,
        "toleranceProbe": tolerance_probe,
        "metadataPartialProbe": metadata_partial_probe,
        "evidenceProbe": evidence_probe,
        "elapsedSeconds": round(time.monotonic() - started, 3),
        "modelCalls": sum(rep["modelCalls"] for rep in repeat_reports),
        "tokens": sum(rep["tokens"] for rep in repeat_reports),
        "tokenBudget": first["tokenBudget"],
        "requestReserve": first["requestReserve"],
        "requestedCases": first["requestedCases"],
        "executedCases": first["executedCases"],
        "notRun": first["notRun"],
        "cases": aggregated_cases,
        "repeatReports": [
            {"repeat": idx, "path": f"repeat-{idx}/report.json", "passed": rep["passed"],
             "elapsedSeconds": rep["elapsedSeconds"], "modelCalls": rep["modelCalls"], "tokens": rep["tokens"]}
            for idx, rep in enumerate(repeat_reports, 1)
        ],
        "limitations": first["limitations"],
    }
    report["passed"] = bool(aggregated_cases) and all(item["passed"] for item in aggregated_cases)
    return _attach_edd_fields(report, all_runs, repeats=repeats)


async def run(
    output: Path,
    scripted: bool = False,
    case_ids=None,
    tolerance_probe=False,
    metadata_partial_probe=False,
    evidence_probe=None,
    *,
    repeats: int = 1,
    compare_path: Path | None = None,
    cases_file: Path | None = None,
    tier: str = "main",
):
    if repeats < 1:
        raise ValueError("repeats must be >= 1")
    suite_path = _resolve_suite_path(cases_file, tier)
    if repeats == 1:
        report = await _run_single_pass(
            output, suite_path=suite_path, scripted=scripted, case_ids=case_ids,
            tolerance_probe=tolerance_probe, metadata_partial_probe=metadata_partial_probe,
            evidence_probe=evidence_probe, tier=tier,
        )
    else:
        report = await _run_repeated(
            output, repeats=repeats, suite_path=suite_path, scripted=scripted, case_ids=case_ids,
            tolerance_probe=tolerance_probe, metadata_partial_probe=metadata_partial_probe,
            evidence_probe=evidence_probe, tier=tier,
        )
    _apply_comparison(report, compare_path)
    dump(output / "report.json", report)
    summary_line = {
        "passed": report["passed"],
        "model": report["model"],
        "modelCalls": report["modelCalls"],
        "tokens": report["tokens"],
        "repeats": repeats,
        "maturityLevel": report["eddScorecard"]["maturityLevel"],
        "cases": {item["id"]: item["status"] for item in report["cases"]},
    }
    if "comparison" in report:
        summary_line["regressed"] = report["comparison"]["regressed"]
    print(json.dumps(summary_line, ensure_ascii=False))
    return report


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--scripted", action="store_true")
    parser.add_argument("--cases", nargs="+")
    parser.add_argument("--tolerance-probe", action="store_true", help="Inject declared presentation-only faults into creation calls; preserve raw model arguments")
    parser.add_argument("--metadata-partial-probe", action="store_true", help="Keep one unrelated dataset unavailable; verify incremental fetch and usable-source continuity")
    parser.add_argument("--evidence-probe", choices=("complete", "truncated", "unknown"), help="41-row completeness and shared-alias fixture, create-report only")
    parser.add_argument("--repeats", type=int, default=1, help="Run the selected suite N times in isolated repeat-k subdirectories and compute pass@1 / pass^k")
    parser.add_argument("--compare", type=Path, help="Baseline report.json path to compare against and emit scorecard diff")
    parser.add_argument("--cases-file", type=Path, help="Explicit cases JSON file path (overrides --tier)")
    parser.add_argument("--tier", choices=("main", "smoke"), default="main", help="Built-in case tier: main or smoke")
    args = parser.parse_args()
    report = await run(
        args.output,
        scripted=args.scripted,
        case_ids=args.cases,
        tolerance_probe=args.tolerance_probe,
        metadata_partial_probe=args.metadata_partial_probe,
        evidence_probe=args.evidence_probe,
        repeats=args.repeats,
        compare_path=args.compare,
        cases_file=args.cases_file,
        tier=args.tier,
    )
    if not report["passed"]:
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
