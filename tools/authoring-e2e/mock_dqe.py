"""Local Mock DQE executor & schema-metadata fixture loader for Layer 1 & Layer 2."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_DATA_CONTEXT_PATH = ROOT / "metriccanvas-authoring/test-harness/fixtures/data-context.json"

SAMPLE_DIM_VALUES = {
    "区域": ["华东", "华南", "华北"],
    "region": ["华东", "华南", "华北"],
    "月份": ["2026-07", "2026-08", "2026-09"],
    "month": ["2026-07", "2026-08", "2026-09"],
    "产品": ["云服务", "计算", "存储"],
}


def load_local_data_context(path: Path = DEFAULT_DATA_CONTEXT_PATH) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _dim_values(dim_name: str, count: int) -> list[str]:
    preset = SAMPLE_DIM_VALUES.get(dim_name)
    if preset:
        return [preset[i % len(preset)] for i in range(count)]
    return [f"{dim_name}-{i + 1}" for i in range(count)]


def execute_dsl_item(dsl_item: dict, captured_at: str = "2026-09-02T00:00:01.000Z") -> dict:
    """Execute one DQE DSL request deterministically offline."""
    dims = list(dsl_item.get("output_dims") or [])
    metrics = list(dsl_item.get("output_metrics") or [])
    row_count = 3 if dims else 1
    rows = []
    for idx in range(row_count):
        row = {}
        for dim in dims:
            row[dim] = _dim_values(dim, row_count)[idx]
        for m_idx, metric in enumerate(metrics):
            row[metric] = round((idx + 1) * 1000 + m_idx * 125.5, 2)
        rows.append(row)
    return {"rows": rows, "totalCount": len(rows), "capturedAt": captured_at}


def execute_prepared_queries(prepared_data: dict) -> list[dict]:
    """Run all prepared queries from `query.prepare` output through Mock DQE (canonical form)."""
    executions = []
    for item in prepared_data.get("units", prepared_data.get("queries", [])):
        body = item.get("query", {}).get("body") or item.get("body") or {}
        dsl_list = body.get("dsl_list") or [{}]
        executions.append(execute_dsl_item(dsl_list[0]))
    return executions


def execute_dsl_item_raw_dqe(dsl_item: dict, captured_at: str = "2026-09-02T00:00:01.000Z") -> dict:
    """Execute one DQE DSL request offline and return raw DQE single-item response shape."""
    canonical = execute_dsl_item(dsl_item, captured_at=captured_at)
    return {
        "code": "SUCCESS",
        "data": canonical["rows"],
        "total_count": canonical["totalCount"],
        "dqe": {
            "output_dims": list(dsl_item.get("output_dims") or []),
            "output_metrics": list(dsl_item.get("output_metrics") or []),
            "captured_at": captured_at,
        },
    }


def execute_prepared_queries_raw_dqe(prepared_data: dict) -> list[dict]:
    """Run all prepared queries from `query.prepare` output into raw DQE response items."""
    executions = []
    for item in prepared_data.get("units", prepared_data.get("queries", [])):
        body = item.get("query", {}).get("body") or item.get("body") or {}
        dsl_list = body.get("dsl_list") or [{}]
        executions.append(execute_dsl_item_raw_dqe(dsl_list[0]))
    return executions
