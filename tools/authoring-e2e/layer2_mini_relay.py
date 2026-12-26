"""Layer 2: Lightweight Mini-Relay local Agent A/B evaluation harness.

Exposes the exact 3 Relay-shaped tools (`read_mc_content`, `invoke_mc_tool`,
`mock_dqe_query`) against any sealed Relay 4-artifact pack (legacy 34 MB `--profile all`
vs slim ~350–520 KB `--profile report|dashboard`), supporting:
  - `--driver openai`: real OpenAI-compatible LLM API A/B benchmarking
  - `--driver script`: deterministic offline dry-run verifying the full A/B pipeline
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.request

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))

from mock_dqe import execute_dsl_item

TOOL_SCHEMAS = [
    {
        "type": "function",
        "function": {
            "name": "read_mc_content",
            "description": "Read MetricCanvas product knowledge/examples/schemas by topic and key.",
            "parameters": {
                "type": "object",
                "properties": {"topic": {"type": "string"}, "key": {"type": "string"}},
                "required": ["topic"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "invoke_mc_tool",
            "description": "Invoke an offline MetricCanvas product operation (e.g. table.scaffold, page.validate, page.lint, query.prepare, results.normalize.v2, page.compose.v2).",
            "parameters": {
                "type": "object",
                "properties": {"operation": {"type": "string"}, "input": {"type": "object"}},
                "required": ["operation", "input"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "mock_dqe_query",
            "description": "Execute a prepared DQE dsl_list against local Mock DQE.",
            "parameters": {
                "type": "object",
                "properties": {"dsl_list": {"type": "array", "items": {"type": "object"}}},
                "required": ["dsl_list"],
            },
        },
    },
]


def dir_bytes(path: Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


class MiniRelaySession:
    """In-process lightweight Relay tool host backed by one sealed 4-artifact pack."""

    def __init__(self, pack_dir: Path):
        self.pack_dir = pack_dir.resolve()
        mjs_cli = self.pack_dir / "mc-tools" / "cli.mjs"
        self.cli_cmd = (
            ["node", str(mjs_cli)]
            if mjs_cli.is_file()
            else [sys.executable, str(self.pack_dir / "mc-tools" / "cli.py")]
        )
        self.req_seq = 0
        self.tool_calls = 0
        self.read_bytes = 0
        self.validate_attempts = 0
        self.first_turn_passed = False
        self.final_passed = False
        self.last_document = None

    def invoke_mc_tool(self, operation: str, payload: dict) -> dict:
        self.req_seq += 1
        self.tool_calls += 1
        envelope = {
            "format": "metriccanvas-mc-request/1",
            "requestId": f"mini-relay-{self.req_seq}",
            "input": payload,
        }
        proc = subprocess.run(
            [*self.cli_cmd, "invoke", operation],
            input=json.dumps(envelope, ensure_ascii=False),
            text=True,
            capture_output=True,
            timeout=60,
        )
        raw = proc.stdout
        self.read_bytes += len(raw.encode("utf-8"))
        result = json.loads(raw)
        if operation == "page.validate":
            self.validate_attempts += 1
            if result.get("status") == "ok":
                if self.validate_attempts == 1:
                    self.first_turn_passed = True
                self.final_passed = True
                self.last_document = payload.get("document")
        return result

    def read_mc_content(self, topic: str, key: str = "") -> dict:
        return self.invoke_mc_tool("content.read", {"topic": topic, "key": key})

    def mock_dqe_query(self, dsl_list: list[dict]) -> dict:
        self.tool_calls += 1
        results = [execute_dsl_item(item) for item in (dsl_list or [{}])]
        payload = {"status": "ok", "results": results}
        self.read_bytes += len(json.dumps(payload, ensure_ascii=False).encode("utf-8"))
        return payload

    def dispatch(self, name: str, arguments: dict) -> dict:
        if name == "read_mc_content":
            return self.read_mc_content(arguments.get("topic", "index"), arguments.get("key", ""))
        if name == "invoke_mc_tool":
            return self.invoke_mc_tool(arguments["operation"], arguments.get("input", {}))
        if name == "mock_dqe_query":
            return self.mock_dqe_query(arguments.get("dsl_list", []))
        return {"status": "error", "message": f"Unknown tool: {name}"}


def _pick_golden_example(case: dict, pack_dir: Path) -> str:
    examples_dir = pack_dir / "mc-content" / "examples"
    if case["profile"] == "report":
        return "golden-report-comparison-ranking" if "gauge" in case["expectedComponents"] else "golden-report-business-overview"
    if "mapChart" in case["expectedComponents"]:
        return "golden-dashboard-map-and-ranking"
    if "lineChart" in case["expectedComponents"]:
        return "golden-dashboard-line-gauge-kv"
    if "tabContainer" in case["expectedComponents"]:
        return "golden-dashboard-ioc-overview"
    if "pieChart" in case["expectedComponents"]:
        return "golden-dashboard-charts-and-filters"
    if (examples_dir / "golden-dashboard-period-comparison.json").is_file() and (
        "compute.ratio" in case["utterance"] or "layout.before" in case["utterance"]
    ):
        return "golden-dashboard-period-comparison"
    return "golden-dashboard-detail-table"


def run_case_script_driver(session: MiniRelaySession, case: dict) -> dict:
    """Offline deterministic driver exercising real pack tools with 0 LLM API calls."""
    started = time.perf_counter()
    session.read_mc_content("index", "knowledge")
    if case.get("expectedTableKind") and "table.scaffold" in _describe_ops(session.pack_dir):
        scaf = session.invoke_mc_tool(
            "table.scaffold",
            {"kind": case["expectedTableKind"], "pageId": f"eval-{case['id']}", "title": case["utterance"][:24]},
        )
        doc = scaf["data"]["document"]
    else:
        key = _pick_golden_example(case, session.pack_dir)
        ex = session.read_mc_content("examples", key)
        if ex.get("status") == "ok" and ex["data"].get("json"):
            doc = ex["data"]["json"]
        else:
            doc = _fallback_inline_page(case)
    validation = {"document": doc, "expectedLayout": case["expectedLayout"]}
    if "evaluation" in case:
        validation["evaluation"] = case["evaluation"]
    session.invoke_mc_tool("page.validate", validation)
    if "page.lint" in _describe_ops(session.pack_dir):
        session.invoke_mc_tool("page.lint", {"document": doc})
    return _case_metrics(case, session, started, tokens=None)


def _describe_ops(pack_dir: Path) -> set[str]:
    iface = json.loads((pack_dir / "mc-tools" / "interface.json").read_text(encoding="utf-8"))
    return set(iface.get("operations", {}).keys())


def _fallback_inline_page(case: dict) -> dict:
    return {
        "schemaVersion": "6.143",
        "id": f"eval-{case['id']}",
        "layout": case["expectedLayout"],
        "meta": {"title": case["utterance"][:24]},
        "dataSources": {},
        "sections": [{"id": "main", "components": [{"id": "note", "type": "text", "layout": {"span": 12}, "props": {"body": "fallback"}}]}],
    }


def _call_openai_chat(api_base: str, api_key: str, model: str, messages: list[dict]) -> dict:
    url = api_base.rstrip("/") + "/chat/completions"
    payload: dict[str, Any] = {"model": model, "messages": messages, "tools": TOOL_SCHEMAS, "temperature": 0}
    max_tokens_env = os.environ.get("EVAL_MAX_TOKENS")
    if max_tokens_env:
        payload["max_tokens"] = int(max_tokens_env)
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=180) as resp:
        return json.loads(resp.read().decode("utf-8"))


def run_case_openai_driver(session: MiniRelaySession, case: dict, max_turns: int = 8) -> dict:
    started = time.perf_counter()
    api_base = os.environ["EVAL_API_BASE"]
    api_key = os.environ["EVAL_API_KEY"]
    model = os.environ["EVAL_MODEL"]
    guide = (session.pack_dir / "mc-content.md").read_text(encoding="utf-8")
    messages = [
        {"role": "system", "content": f"你是 MetricCanvas 页面创作助手。请只调用提供的工具生成合法页面并通过 page.validate。\n\n{guide}"},
        {"role": "user", "content": case["utterance"]},
    ]
    total_tokens = 0
    for _ in range(max_turns):
        resp = _call_openai_chat(api_base, api_key, model, messages)
        total_tokens += resp.get("usage", {}).get("total_tokens", 0)
        choice = resp["choices"][0]
        if choice.get("finish_reason") == "length":
            break
        msg = choice["message"]
        messages.append(msg)
        tool_calls = msg.get("tool_calls") or []
        if not tool_calls:
            break
        for tc in tool_calls:
            fn = tc["function"]["name"]
            raw_args = tc["function"].get("arguments") or "{}"
            try:
                args = json.loads(raw_args)
            except json.JSONDecodeError as exc:
                out = {"status": "error", "error": f"INVALID_JSON_ARGS: {exc}"}
            else:
                out = session.dispatch(fn, args)
            messages.append({"role": "tool", "tool_call_id": tc["id"], "content": json.dumps(out, ensure_ascii=False)})
        if session.final_passed:
            break
    return _case_metrics(case, session, started, tokens=total_tokens)


def _case_metrics(case: dict, session: MiniRelaySession, started: float, tokens: int | None) -> dict:
    return {
        "caseId": case["id"],
        "profile": case["profile"],
        "firstTurnPassed": session.first_turn_passed,
        "finalPassed": session.final_passed,
        "repairRounds": max(0, session.validate_attempts - 1),
        "toolCalls": session.tool_calls,
        "readBytes": session.read_bytes,
        "totalTokens": tokens,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    }


def evaluate_arm(name: str, pack_dir: Path, cases: list[dict], driver: str) -> dict:
    results = []
    for case in cases:
        session = MiniRelaySession(pack_dir)
        item = run_case_openai_driver(session, case) if driver == "openai" else run_case_script_driver(session, case)
        results.append(item)
    count = max(1, len(results))
    tokens_list = [r["totalTokens"] for r in results if r["totalTokens"] is not None]
    return {
        "arm": name,
        "packDir": str(pack_dir),
        "contentBytes": dir_bytes(pack_dir / "mc-content"),
        "totalBytes": dir_bytes(pack_dir),
        "cases": len(results),
        "firstTurnPassRate": round(sum(1 for r in results if r["firstTurnPassed"]) / count, 4),
        "finalPassRate": round(sum(1 for r in results if r["finalPassed"]) / count, 4),
        "avgRepairRounds": round(sum(r["repairRounds"] for r in results) / count, 2),
        "avgToolCalls": round(sum(r["toolCalls"] for r in results) / count, 2),
        "avgReadBytes": round(sum(r["readBytes"] for r in results) / count, 1),
        "avgTotalTokens": round(sum(tokens_list) / len(tokens_list), 1) if tokens_list else None,
        "avgElapsedMs": round(sum(r["elapsedMs"] for r in results) / count, 1),
        "details": results,
    }


def run_ab_eval(pack_a: Path, pack_b: Path, cases: list[dict], driver: str = "script") -> dict:
    arm_a = evaluate_arm("baseline_A", pack_a, cases, driver)
    arm_b = evaluate_arm("candidate_B", pack_b, cases, driver)
    return {
        "format": "metriccanvas-mini-relay-ab-report/1",
        "driver": driver,
        "armA": arm_a,
        "armB": arm_b,
        "delta": {
            "contentBytesReductionPct": round((1 - arm_b["contentBytes"] / max(1, arm_a["contentBytes"])) * 100, 2),
            "firstTurnPassRateDiff": round(arm_b["firstTurnPassRate"] - arm_a["firstTurnPassRate"], 4),
            "avgRepairRoundsDiff": round(arm_b["avgRepairRounds"] - arm_a["avgRepairRounds"], 2),
            "avgReadBytesDiff": round(arm_b["avgReadBytes"] - arm_a["avgReadBytes"], 1),
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack-a", type=Path, required=True)
    parser.add_argument("--pack-b", type=Path, required=True)
    parser.add_argument("--cases", type=Path, default=HERE / "ab_cases.json")
    parser.add_argument("--profile", choices=["all", "dashboard", "report"], default="all")
    parser.add_argument("--driver", choices=["script", "openai"], default="script")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    all_cases = json.loads(args.cases.read_text(encoding="utf-8"))["cases"]
    selected = [c for c in all_cases if args.profile == "all" or c["profile"] == args.profile]
    report = run_ab_eval(args.pack_a, args.pack_b, selected, driver=args.driver)
    rendered = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered, encoding="utf-8")
    print(rendered)


if __name__ == "__main__":
    main()
