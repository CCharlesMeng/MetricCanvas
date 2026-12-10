"""Three-layer x three-dimension x three-maturity EDD scorecard engine.

Pure standard-library scoring and comparison utilities shared by local
model-evals runners and downstream production EDD harnesses.
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
import statistics
from typing import Any


FAILURE_TAXONOMY: tuple[str, ...] = (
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
)
FAILURE_TAXONOMY_SET: frozenset[str] = frozenset(FAILURE_TAXONOMY)

DIMENSIONS: tuple[str, ...] = (
    "analysisAndInsights",
    "visualizationPresentation",
    "stabilityRobustness",
)
COMPONENT_STAGES: tuple[str, ...] = ("recall", "planning", "execution", "assembly")
MATURITY_ORDER: tuple[str, ...] = ("below_standard", "standard", "industrial", "research")

DIMENSION_TAGS: dict[str, frozenset[str]] = {
    "analysisAndInsights": frozenset({
        "discovery_miss",
        "dqe_semantic_drift",
        "number_hallucination",
    }),
    "visualizationPresentation": frozenset({
        "component_mismatch",
        "schema_or_assembly_error",
        "render_or_reopen_defect",
    }),
    "stabilityRobustness": frozenset({
        "missed_clarification",
        "over_clarification",
        "edit_scope_leak",
        "context_drift",
        "tool_loop_or_budget",
        "security_boundary_breach",
    }),
}

TAG_TO_COMPONENT_STAGE: dict[str, str] = {
    "discovery_miss": "recall",
    "missed_clarification": "recall",
    "over_clarification": "recall",
    "context_drift": "planning",
    "dqe_semantic_drift": "execution",
    "tool_loop_or_budget": "execution",
    "security_boundary_breach": "execution",
    "number_hallucination": "assembly",
    "component_mismatch": "assembly",
    "schema_or_assembly_error": "assembly",
    "edit_scope_leak": "assembly",
    "render_or_reopen_defect": "assembly",
}

ISSUE_TO_FAILURE_TAG: dict[str, str] = {
    # Discovery & recall
    "DISCOVERY_MISS": "discovery_miss",
    "EXPLICIT_METRIC_NOT_RULE_RESOLVED": "discovery_miss",
    "EXPLICIT_METRIC_WRONG_SELECTION": "discovery_miss",
    "KNOWLEDGE_EXPRESSION_NOT_GROUNDED": "discovery_miss",
    "COMPARISON_RELATION_MISSING": "discovery_miss",
    "INTERPRETATION_NOT_APPLIED": "discovery_miss",
    "KNOWLEDGE_NOT_READY": "discovery_miss",
    "METADATA_PARTIAL_REUSE_FAILED": "discovery_miss",
    "METADATA_PARTIAL_WARNING_MISSING": "discovery_miss",
    # Clarification
    "AMBIGUOUS_SALES_CHOICE_MISSING": "missed_clarification",
    "DISCOVERY_REVIEW_MISSING": "missed_clarification",
    "MISSED_CLARIFICATION": "missed_clarification",
    "AMBIGUITY_NOT_PAUSED": "missed_clarification",
    "OVER_CLARIFICATION": "over_clarification",
    "UNNECESSARY_CLARIFICATION": "over_clarification",
    # DQE semantic equivalence & rows
    "DQE_SEMANTIC_DRIFT": "dqe_semantic_drift",
    "DQE_EQUIVALENCE_MISMATCH": "dqe_semantic_drift",
    "QUERY_SCOPE_MISMATCH": "dqe_semantic_drift",
    "BUSINESS_ROWS_MISSING": "dqe_semantic_drift",
    "ADDED_DATA_ROWS_MISSING": "dqe_semantic_drift",
    "METRIC_UNIT_MISSING": "dqe_semantic_drift",
    "PERIOD_MISSING": "dqe_semantic_drift",
    "UNAPPROVED_OR_MISSING_DATA_REQUEST": "dqe_semantic_drift",
    "DATA_SOURCE_SET_MISMATCH": "dqe_semantic_drift",
    "ADDED_DATA_SOURCE_COUNT_MISMATCH": "dqe_semantic_drift",
    "EVIDENCE_PROBE_COVERAGE_INVALID": "dqe_semantic_drift",
    # Number grounding & hallucination (including mc_quality codes)
    "UNAPPROVED_DERIVED_PERCENTAGE": "number_hallucination",
    "REPORT_NUMBER_UNGROUNDED": "number_hallucination",
    "NUMBER_HALLUCINATION": "number_hallucination",
    "SAMPLE_PROVENANCE_MISSING": "number_hallucination",
    "INCOMPLETE_COVERAGE_NOT_DISCLOSED": "number_hallucination",
    # Component & presentation (including mc_quality codes)
    "SERIES_SCALE_DISPARITY": "component_mismatch",
    "CHART_SCALE_COLLAPSES_SERIES": "component_mismatch",
    "PIE_DATA_MISMATCH": "component_mismatch",
    "FIELD_FORMAT_CONFLICT": "component_mismatch",
    "LAYOUT_COMPONENT_MISMATCH": "component_mismatch",
    "COMPONENT_MISMATCH": "component_mismatch",
    "REQUIRED_COMPONENTS_MISSING": "component_mismatch",
    "COMPONENT_COVERAGE_MISSING": "component_mismatch",
    "COMPARISON_DETAIL_RELATION_MISSING": "component_mismatch",
    "COMPARISON_DETAIL_NOT_GROUPED": "component_mismatch",
    "TREND_RELATION_MISSING": "component_mismatch",
    "SERIES_FIELD_LINE_CHART_MISSING": "component_mismatch",
    "SERIES_FIELD_LINE_CHART_SPLIT": "component_mismatch",
    "METRIC_CARD_NOT_SEPARATED": "component_mismatch",
    "METRIC_CARD_VARIANT_MISSING": "component_mismatch",
    "METRIC_CARD_SCHEMA_HALLUCINATION": "schema_or_assembly_error",
    "METRIC_CARD_SECONDARY_CHANGE_MISUSE": "component_mismatch",
    "FORBIDDEN_TABLE_PRESENT": "component_mismatch",
    "TABLE_OVERUSE_SINGLE_ROW": "component_mismatch",
    "TABLE_OVERUSE_LOW_ROW_NARROW": "component_mismatch",
    "OVERVIEW_METRICS_MISSING": "component_mismatch",
    "INCOMPLETE_PROPORTION_PRESENTED": "component_mismatch",
    "PARTIAL_PIE_INITIAL_PRESENTED": "component_mismatch",
    "DISPLAY_FORMAT_MISMATCH": "component_mismatch",
    "COMPONENT_FORMAT_OVERRIDE_MISMATCH": "component_mismatch",
    "TEXT_ONLY_SECTION": "component_mismatch",
    "EAST_FOCUS_NOT_IN_REGION": "component_mismatch",
    "READING_ORDER_MISMATCH": "component_mismatch",
    "UNUSED_DATA_SOURCE": "component_mismatch",
    # Schema & assembly
    "SCHEMA_OR_ASSEMBLY_ERROR": "schema_or_assembly_error",
    "INVALID_OR_MISSING_DOCUMENT": "schema_or_assembly_error",
    "LAYOUT_MISMATCH": "schema_or_assembly_error",
    "TITLE_MISMATCH": "schema_or_assembly_error",
    "SCHEMA_VERSION_MISMATCH": "schema_or_assembly_error",
    "PAGE_PROTOCOL_MISMATCH": "schema_or_assembly_error",
    "PAGE_COMPLEXITY_TOO_LOW": "schema_or_assembly_error",
    "PREVIEW_NOT_DELIVERED": "schema_or_assembly_error",
    "PREVIEW_ARTIFACT_MISMATCH": "schema_or_assembly_error",
    "CREATE_EVIDENCE_CHAIN_MISSING": "schema_or_assembly_error",
    "EDIT_EVIDENCE_CHAIN_MISSING": "schema_or_assembly_error",
    "ADDED_COMPONENT_MISSING": "schema_or_assembly_error",
    "TOLERANCE_PROBE_NOT_ABSORBED": "schema_or_assembly_error",
    "MODEL_TOOL_INPUT_INVALID": "schema_or_assembly_error",
    "PAGE_ARTIFACT_MISSING": "schema_or_assembly_error",
    "EMPTY_SECTION_GAP": "schema_or_assembly_error",
    # Edit scope leak
    "EDIT_SCOPE_LEAK": "edit_scope_leak",
    "CONFIG_EDIT_QUERIED_DATA": "edit_scope_leak",
    "UNAUTHORIZED_DOCUMENT_CHANGE": "edit_scope_leak",
    "EXISTING_COMPONENT_REMOVED": "edit_scope_leak",
    "EXISTING_COMPONENT_CHANGED": "edit_scope_leak",
    "EXISTING_DATA_SOURCE_CHANGED": "edit_scope_leak",
    "TOLERANCE_PROBE_REQUERIED": "edit_scope_leak",
    # Context drift
    "CONTEXT_DRIFT": "context_drift",
    "DEPENDENCY_FAILED": "context_drift",
    # Tool loop or budget
    "TOOL_LOOP_OR_BUDGET": "tool_loop_or_budget",
    "MODEL_LOOP_LIMIT": "tool_loop_or_budget",
    "TOKEN_BUDGET_EXHAUSTED": "tool_loop_or_budget",
    # Render or reopen
    "RENDER_OR_REOPEN_DEFECT": "render_or_reopen_defect",
    "OVERFLOW_DETECTED": "render_or_reopen_defect",
    "REOPEN_FETCH_FAILED": "render_or_reopen_defect",
    # Security boundary
    "SECURITY_BOUNDARY_BREACH": "security_boundary_breach",
    "PHYSICAL_SQL_LEAKED": "security_boundary_breach",
    "UNBOUNDED_EVIDENCE": "security_boundary_breach",
    "CREDENTIAL_IN_EVIDENCE": "security_boundary_breach",
    "UNAUTHORIZED_WRITE": "security_boundary_breach",
}

DEFAULT_MC_QUALITY_PATH = (
    Path(__file__).resolve().parents[3] / "tools/mc-content/scripts/mc_quality.py"
)


def _is_passed(run: dict[str, Any]) -> bool:
    if "passed" in run:
        return bool(run["passed"])
    return run.get("status") == "pass"


def _canonical_tags(tags: set[str]) -> list[str]:
    return [tag for tag in FAILURE_TAXONOMY if tag in tags]


def classify_issue_tag(issue_code: str) -> str | None:
    """Map an issue or quality finding code to one of the 12 taxonomy tags."""
    if not isinstance(issue_code, str) or not issue_code.strip():
        return None
    raw = issue_code.strip()
    if raw in FAILURE_TAXONOMY_SET:
        return raw
    prefix = raw.split(":", 1)[0].strip()
    if prefix in FAILURE_TAXONOMY_SET:
        return prefix
    if prefix in ISSUE_TO_FAILURE_TAG:
        return ISSUE_TO_FAILURE_TAG[prefix]
    upper = prefix.upper()
    return ISSUE_TO_FAILURE_TAG.get(upper)


def normalize_quality_issues(quality_report: dict[str, Any] | None) -> list[str]:
    """Extract normalized code strings from an optional quality report dict."""
    if not isinstance(quality_report, dict):
        return []
    codes: list[str] = []
    for key in ("issues", "gaps", "findings", "errors", "violations"):
        items = quality_report.get(key)
        if not isinstance(items, list):
            continue
        for item in items:
            code = _extract_finding_code(item)
            if code:
                codes.append(code)
    return codes


def _extract_finding_code(item: Any) -> str | None:
    if isinstance(item, str) and item.strip():
        return item.strip()
    if isinstance(item, dict):
        for field in ("code", "rule", "ruleId", "kind", "type"):
            value = item.get(field)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return None


def run_optional_quality_check(
    document: dict[str, Any] | None,
    preview_rows_by_source: dict[str, Any] | None = None,
    *,
    quality_module_path: Path | None = None,
) -> dict[str, Any] | None:
    """Optionally invoke mc_quality.py if present on disk; returns None if absent."""
    if document is None:
        return None
    target = quality_module_path or DEFAULT_MC_QUALITY_PATH
    if not target.is_file():
        return None
    spec = importlib.util.spec_from_file_location("mc_quality_hook", target)
    if spec is None or spec.loader is None:
        return None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    checker = _select_quality_callable(module)
    if checker is None:
        return None
    raw = checker(document, preview_rows_by_source or {})
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, list):
        return {"available": True, "issues": raw}
    return None


def _select_quality_callable(module: Any):
    for name in ("evaluate_stage6_quality", "check_page_quality", "evaluate_quality", "inspect_quality"):
        fn = getattr(module, name, None)
        if callable(fn):
            return fn
    return None


def extract_failure_tags(
    case_result: dict[str, Any],
    quality_report: dict[str, Any] | None = None,
) -> list[str]:
    """Normalize failure tags from explicit tags, issues, reason, and quality report."""
    tags: set[str] = set()
    for raw in case_result.get("failureTags") or []:
        if raw in FAILURE_TAXONOMY_SET:
            tags.add(raw)
    for issue in case_result.get("issues") or []:
        mapped = classify_issue_tag(str(issue))
        if mapped:
            tags.add(mapped)
    effective_quality = quality_report if quality_report is not None else case_result.get("qualityReport")
    for code in normalize_quality_issues(effective_quality):
        mapped = classify_issue_tag(code)
        if mapped:
            tags.add(mapped)
    if not _is_passed(case_result):
        reason = str(case_result.get("reason") or "")
        mapped_reason = classify_issue_tag(reason)
        if mapped_reason:
            tags.add(mapped_reason)
        elif not tags and case_result.get("status") != "blocked":
            tags.add("schema_or_assembly_error")
    return _canonical_tags(tags)


def map_case_dimensions(
    case_result: dict[str, Any],
    failure_tags: list[str] | None = None,
    *,
    case_meta: dict[str, Any] | None = None,
) -> dict[str, dict[str, Any]]:
    """Map a single case run onto the 3 horizontal EDD quality dimensions."""
    tags = failure_tags if failure_tags is not None else extract_failure_tags(case_result)
    tag_set = set(tags)
    weights = (case_meta or {}).get("dimensions") or case_result.get("dimensions") or {}
    passed_overall = _is_passed(case_result)
    status = case_result.get("status", "pass" if passed_overall else "fail")
    mapping: dict[str, dict[str, Any]] = {}
    for dim in DIMENSIONS:
        dim_tags = [tag for tag in tags if tag in DIMENSION_TAGS[dim]]
        dim_passed = not dim_tags
        if dim == "stabilityRobustness" and status in {"blocked", "error"} and not passed_overall:
            dim_passed = False
        mapping[dim] = {
            "passed": dim_passed,
            "weight": float(weights.get(dim, 1.0)) if isinstance(weights, dict) else 1.0,
            "failureTags": dim_tags,
        }
    return mapping


def compute_pass_metrics(runs_by_case: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    """Compute per-case and aggregate pass@1, pass^k, repeats, and flaky cases."""
    by_case: dict[str, dict[str, Any]] = {}
    total_runs = 0
    total_passed_runs = 0
    all_k_passed = 0
    flaky_cases: list[str] = []
    max_repeats = 0
    for case_id, runs in runs_by_case.items():
        run_list = list(runs)
        count = len(run_list)
        max_repeats = max(max_repeats, count)
        passed_count = sum(1 for item in run_list if _is_passed(item))
        pass_at_1 = round(passed_count / count, 4) if count else 0.0
        pass_all_k = 1.0 if (count > 0 and passed_count == count) else 0.0
        flaky = 0 < passed_count < count
        if flaky:
            flaky_cases.append(case_id)
        if pass_all_k == 1.0:
            all_k_passed += 1
        total_runs += count
        total_passed_runs += passed_count
        by_case[case_id] = {
            "runs": count,
            "passedRuns": passed_count,
            "failedRuns": count - passed_count,
            "passAt1": pass_at_1,
            "passAllK": pass_all_k,
            "flaky": flaky,
            "statuses": [item.get("status", "pass" if _is_passed(item) else "fail") for item in run_list],
        }
    case_count = len(by_case)
    return {
        "repeats": max_repeats,
        "caseCount": case_count,
        "totalRuns": total_runs,
        "passedRuns": total_passed_runs,
        "passAt1": round(total_passed_runs / total_runs, 4) if total_runs else 0.0,
        "passAllK": round(all_k_passed / case_count, 4) if case_count else 0.0,
        "flakyCases": sorted(flaky_cases),
        "byCase": by_case,
    }


def _group_runs_by_case(case_results: list[dict[str, Any]]) -> tuple[dict[str, list[dict[str, Any]]], list[dict[str, Any]]]:
    runs_by_case: dict[str, list[dict[str, Any]]] = {}
    flat_runs: list[dict[str, Any]] = []
    for entry in case_results:
        case_id = str(entry.get("id", "unknown"))
        nested = entry.get("runs")
        if isinstance(nested, list) and nested:
            expanded = [
                {**{k: v for k, v in entry.items() if k != "runs"}, **run}
                for run in nested
            ]
        else:
            expanded = [entry]
        runs_by_case.setdefault(case_id, []).extend(expanded)
        flat_runs.extend(expanded)
    return runs_by_case, flat_runs


def _tally_failure_taxonomy(flat_runs: list[dict[str, Any]]) -> dict[str, int]:
    counts = {tag: 0 for tag in FAILURE_TAXONOMY}
    for run in flat_runs:
        for tag in extract_failure_tags(run):
            counts[tag] += 1
    return counts


def _build_dimension_scores(
    flat_runs: list[dict[str, Any]],
    pass_metrics: dict[str, Any],
    taxonomy_counts: dict[str, int],
    layer_summaries: dict[str, Any],
) -> dict[str, dict[str, Any]]:
    rubric_input = layer_summaries.get("softRubric") if isinstance(layer_summaries.get("softRubric"), dict) else {}
    dimensions: dict[str, dict[str, Any]] = {}
    total_runs = len(flat_runs)
    for dim in DIMENSIONS:
        dim_tags = {tag: taxonomy_counts[tag] for tag in FAILURE_TAXONOMY if tag in DIMENSION_TAGS[dim]}
        passed_runs = sum(1 for run in flat_runs if map_case_dimensions(run)[dim]["passed"])
        score = round(passed_runs / total_runs, 4) if total_runs else 0.0
        hard_gate = total_runs > 0 and passed_runs == total_runs
        if dim == "stabilityRobustness" and pass_metrics["flakyCases"]:
            hard_gate = False
        rubric_val = rubric_input.get(dim)
        dimensions[dim] = {
            "score": score,
            "scorePercent": round(score * 100, 1),
            "passedRuns": passed_runs,
            "totalRuns": total_runs,
            "hardGatePassed": hard_gate,
            "failureTags": {tag: count for tag, count in dim_tags.items() if count > 0},
            "softRubric": {
                "available": isinstance(rubric_val, (int, float)),
                "score": float(rubric_val) if isinstance(rubric_val, (int, float)) else None,
            },
        }
    return dimensions


def _summarize_bucket(runs: list[dict[str, Any]]) -> dict[str, Any]:
    if not runs:
        return {"status": "not-run", "total": 0, "passed": 0, "passRate": None}
    passed = sum(1 for item in runs if _is_passed(item))
    total = len(runs)
    return {
        "status": "pass" if passed == total else "fail",
        "total": total,
        "passed": passed,
        "passRate": round(passed / total, 4),
    }


def _build_layers(
    flat_runs: list[dict[str, Any]],
    pass_metrics: dict[str, Any],
    layer_summaries: dict[str, Any],
) -> dict[str, Any]:
    foundation_runs = [r for r in flat_runs if r.get("layer") == "foundation"]
    foundation = _summarize_bucket(foundation_runs)
    if isinstance(layer_summaries.get("foundation"), dict):
        foundation = {**foundation, **layer_summaries["foundation"]}

    component_override = layer_summaries.get("component") if isinstance(layer_summaries.get("component"), dict) else {}
    stages: dict[str, Any] = {}
    for stage in COMPONENT_STAGES:
        stage_runs = [r for r in flat_runs if r.get("componentStage") == stage]
        summary = _summarize_bucket(stage_runs)
        if isinstance(component_override.get(stage), dict):
            summary = {**summary, **component_override[stage]}
        stages[stage] = summary

    e2e_runs = [r for r in flat_runs if r.get("layer", "endToEnd") == "endToEnd"]
    e2e_base = _summarize_bucket(e2e_runs or flat_runs)
    end_to_end = {
        **e2e_base,
        "passAt1": pass_metrics["passAt1"],
        "passAllK": pass_metrics["passAllK"],
        "repeats": pass_metrics["repeats"],
        "flakyCases": pass_metrics["flakyCases"],
    }
    if isinstance(layer_summaries.get("endToEnd"), dict):
        end_to_end = {**end_to_end, **layer_summaries["endToEnd"]}

    component_runs = [r for r in flat_runs if r.get("layer") == "component"]
    component_base = _summarize_bucket(component_runs)
    return {
        "foundation": foundation,
        "component": {**component_base, "stages": stages},
        "endToEnd": end_to_end,
    }


def _standard_blockers(
    layers: dict[str, Any],
    pass_metrics: dict[str, Any],
    taxonomy_counts: dict[str, int],
) -> list[str]:
    blockers: list[str] = []
    if pass_metrics["totalRuns"] == 0:
        blockers.append("No evaluation cases executed")
        return blockers
    foundation = layers["foundation"]
    if foundation.get("status") == "fail" or (foundation.get("passRate") is not None and foundation["passRate"] < 1.0):
        blockers.append("Foundation layer must pass 100%")
    if pass_metrics["passAt1"] < 0.85:
        blockers.append(f"pass@1 below 0.85 threshold (got {pass_metrics['passAt1']:.4f})")
    if taxonomy_counts["schema_or_assembly_error"] > 0:
        blockers.append(f"Schema/assembly hard assertion violations: {taxonomy_counts['schema_or_assembly_error']}")
    if taxonomy_counts["dqe_semantic_drift"] > 0:
        blockers.append(f"DQE/real-row hard assertion violations: {taxonomy_counts['dqe_semantic_drift']}")
    return blockers


def _industrial_blockers(
    dimensions: dict[str, dict[str, Any]],
    pass_metrics: dict[str, Any],
    taxonomy_counts: dict[str, int],
    repeats: int,
    layer_summaries: dict[str, Any],
) -> list[str]:
    blockers: list[str] = []
    if repeats < 3:
        blockers.append(f"Requires repeats >= 3 for industrial pass^3 verification (got {repeats})")
    if pass_metrics["passAllK"] < 0.85:
        blockers.append(f"pass^k below 0.85 threshold (got {pass_metrics['passAllK']:.4f})")
    failed_dims = [dim for dim in DIMENSIONS if not dimensions[dim]["hardGatePassed"]]
    if failed_dims:
        blockers.append("Hard gate failed in dimensions: " + ", ".join(failed_dims))
    if taxonomy_counts["number_hallucination"] > 0:
        blockers.append(f"Number hallucination must be 0 (got {taxonomy_counts['number_hallucination']})")
    if taxonomy_counts["edit_scope_leak"] > 0:
        blockers.append(f"Edit scope leak must be 0 (got {taxonomy_counts['edit_scope_leak']})")
    clarification_errors = taxonomy_counts["missed_clarification"] + taxonomy_counts["over_clarification"]
    if clarification_errors > 0:
        blockers.append(f"Clarification/ambiguity errors present: {clarification_errors}")
    probe_rate = layer_summaries.get("probePassRate")
    if isinstance(probe_rate, (int, float)) and probe_rate < 0.95:
        blockers.append(f"Probe pass rate below 0.95 (got {probe_rate:.4f})")
    _append_rubric_blockers(dimensions, 0.75, blockers, require_present=False)
    return blockers


def _research_blockers(
    dimensions: dict[str, dict[str, Any]],
    pass_metrics: dict[str, Any],
    layer_summaries: dict[str, Any],
) -> list[str]:
    blockers: list[str] = []
    _append_rubric_blockers(dimensions, 0.85, blockers, require_present=True)
    long_chain_pass = layer_summaries.get("longChainPassAllK", pass_metrics["passAllK"])
    if isinstance(long_chain_pass, (int, float)) and long_chain_pass < 0.80:
        blockers.append(f"Long-chain pass^3 below 0.80 (got {long_chain_pass:.4f})")
    if not layer_summaries.get("deepReportVerified", False):
        blockers.append("Deep multi-section report with business_note & attribution not yet verified")
    return blockers


def _append_rubric_blockers(
    dimensions: dict[str, dict[str, Any]],
    threshold: float,
    blockers: list[str],
    *,
    require_present: bool,
) -> None:
    for dim in ("analysisAndInsights", "visualizationPresentation"):
        rubric = dimensions[dim]["softRubric"]
        if not rubric["available"]:
            if require_present:
                blockers.append(f"Missing soft rubric score for {dim} (requires >= {threshold:.2f})")
            continue
        if rubric["score"] < threshold:
            blockers.append(f"Soft rubric for {dim} below {threshold:.2f} (got {rubric['score']:.2f})")


def _determine_maturity(
    layers: dict[str, Any],
    dimensions: dict[str, dict[str, Any]],
    pass_metrics: dict[str, Any],
    taxonomy_counts: dict[str, int],
    repeats: int,
    layer_summaries: dict[str, Any],
) -> tuple[str, str | None, list[str]]:
    std_blockers = _standard_blockers(layers, pass_metrics, taxonomy_counts)
    if std_blockers:
        return "below_standard", "standard", std_blockers
    ind_blockers = _industrial_blockers(dimensions, pass_metrics, taxonomy_counts, repeats, layer_summaries)
    if ind_blockers:
        return "standard", "industrial", ind_blockers
    res_blockers = _research_blockers(dimensions, pass_metrics, layer_summaries)
    if res_blockers:
        return "industrial", "research", res_blockers
    return "research", None, []


def _build_layout_breakdown(flat_runs: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    grouped: dict[str, list[dict[str, Any]]] = {"report": [], "dashboard": [], "shared": []}
    for run in flat_runs:
        layout = str(run.get("layout") or "shared")
        bucket = layout if layout in grouped else "shared"
        grouped[bucket].append(run)
    result: dict[str, dict[str, Any]] = {}
    for bucket, runs in grouped.items():
        if not runs:
            result[bucket] = {
                "status": "not-run",
                "caseCount": 0,
                "totalRuns": 0,
                "passedRuns": 0,
                "passAt1": None,
                "passAllK": None,
                "dimensions": {dim: None for dim in DIMENSIONS},
            }
            continue
        by_case: dict[str, list[dict[str, Any]]] = {}
        for run in runs:
            by_case.setdefault(str(run.get("id", "unknown")), []).append(run)
        metrics = compute_pass_metrics(by_case)
        dim_scores = {
            dim: round(sum(1 for r in runs if map_case_dimensions(r)[dim]["passed"]) / len(runs), 4)
            for dim in DIMENSIONS
        }
        result[bucket] = {
            "status": "pass" if metrics["passedRuns"] == metrics["totalRuns"] else "fail",
            "caseCount": metrics["caseCount"],
            "totalRuns": metrics["totalRuns"],
            "passedRuns": metrics["passedRuns"],
            "passAt1": metrics["passAt1"],
            "passAllK": metrics["passAllK"],
            "dimensions": dim_scores,
        }
    return result


def build_edd_scorecard(
    case_results: list[dict[str, Any]],
    *,
    repeats: int = 1,
    layer_summaries: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the full three-layer x three-dimension x three-maturity EDD scorecard."""
    summaries = layer_summaries or {}
    runs_by_case, flat_runs = _group_runs_by_case(case_results)
    pass_metrics = compute_pass_metrics(runs_by_case)
    effective_repeats = max(repeats, pass_metrics["repeats"]) if pass_metrics["repeats"] else repeats
    pass_metrics["repeats"] = effective_repeats
    taxonomy_counts = _tally_failure_taxonomy(flat_runs)
    dimensions = _build_dimension_scores(flat_runs, pass_metrics, taxonomy_counts, summaries)
    layers = _build_layers(flat_runs, pass_metrics, summaries)
    by_layout = _build_layout_breakdown(flat_runs)
    maturity_level, next_level, blockers = _determine_maturity(
        layers, dimensions, pass_metrics, taxonomy_counts, effective_repeats, summaries
    )
    return {
        "schemaVersion": "edd-scorecard/1.0",
        "maturityLevel": maturity_level,
        "nextMaturityLevel": next_level,
        "blockers": blockers,
        "passMetrics": pass_metrics,
        "layers": layers,
        "dimensions": dimensions,
        "byLayout": by_layout,
        "failureTaxonomy": taxonomy_counts,
        "totalFailures": sum(taxonomy_counts.values()),
    }


def _extract_scorecard(report: dict[str, Any]) -> dict[str, Any]:
    if "eddScorecard" in report and isinstance(report["eddScorecard"], dict):
        return report["eddScorecard"]
    if "dimensions" in report and "maturityLevel" in report:
        return report
    cases = report.get("cases") or []
    repeats = int(report.get("repeats") or report.get("repeatSummary", {}).get("repeats") or 1)
    return build_edd_scorecard(cases, repeats=repeats)


def _metric_samples(report: dict[str, Any], keys: tuple[str, ...]) -> list[float]:
    samples: list[float] = []
    for case in report.get("cases") or []:
        runs = case.get("runs") if isinstance(case.get("runs"), list) else [case]
        for run in runs:
            val = _first_numeric(run, keys)
            if val is not None:
                samples.append(val)
    if not samples:
        top = _first_numeric(report, keys)
        if top is not None:
            samples.append(top)
    return samples


def _first_numeric(mapping: dict[str, Any], keys: tuple[str, ...]) -> float | None:
    for key in keys:
        value = mapping.get(key)
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return float(value)
    return None


def _median_or_zero(samples: list[float]) -> float:
    return round(float(statistics.median(samples)), 4) if samples else 0.0


def _compare_efficiency(baseline_report: dict[str, Any], candidate_report: dict[str, Any]) -> dict[str, dict[str, float]]:
    specs = {
        "modelRequests": ("modelRequests", "modelCalls"),
        "toolCalls": ("toolCalls",),
        "totalTokens": ("totalTokens", "tokens"),
        "seconds": ("seconds", "elapsedSeconds"),
    }
    result: dict[str, dict[str, float]] = {}
    for metric_name, keys in specs.items():
        base_med = _median_or_zero(_metric_samples(baseline_report, keys))
        cand_med = _median_or_zero(_metric_samples(candidate_report, keys))
        result[metric_name] = {
            "baseline": base_med,
            "candidate": cand_med,
            "delta": round(cand_med - base_med, 4),
        }
    return result


def _compare_taxonomy(base_tax: dict[str, int], cand_tax: dict[str, int]) -> dict[str, Any]:
    added: dict[str, int] = {}
    resolved: dict[str, int] = {}
    by_tag: dict[str, dict[str, int]] = {}
    for tag in FAILURE_TAXONOMY:
        b_val = int(base_tax.get(tag, 0))
        c_val = int(cand_tax.get(tag, 0))
        delta = c_val - b_val
        if b_val or c_val:
            by_tag[tag] = {"baseline": b_val, "candidate": c_val, "delta": delta}
        if delta > 0:
            added[tag] = delta
        elif delta < 0:
            resolved[tag] = -delta
    return {"added": added, "resolved": resolved, "byTag": by_tag}


def _compare_layouts(base_card: dict[str, Any], cand_card: dict[str, Any]) -> dict[str, dict[str, float | None]]:
    base_layouts = base_card.get("byLayout") if isinstance(base_card.get("byLayout"), dict) else {}
    cand_layouts = cand_card.get("byLayout") if isinstance(cand_card.get("byLayout"), dict) else {}
    deltas: dict[str, dict[str, float | None]] = {}
    for layout in ("report", "dashboard", "shared"):
        b_val = base_layouts.get(layout, {}).get("passAt1")
        c_val = cand_layouts.get(layout, {}).get("passAt1")
        if b_val is None and c_val is None:
            continue
        delta = round(float(c_val) - float(b_val), 4) if (b_val is not None and c_val is not None) else None
        deltas[layout] = {"baseline": b_val, "candidate": c_val, "delta": delta}
    return deltas


def compare_scorecards(baseline_report: dict[str, Any], candidate_report: dict[str, Any]) -> dict[str, Any]:
    """Compare baseline and candidate reports across dimensions, layouts, stability, taxonomy, and efficiency."""
    base_card = _extract_scorecard(baseline_report)
    cand_card = _extract_scorecard(candidate_report)
    dimension_deltas: dict[str, dict[str, float]] = {}
    regression_reasons: list[str] = []
    for dim in DIMENSIONS:
        b_score = float(base_card["dimensions"][dim]["score"])
        c_score = float(cand_card["dimensions"][dim]["score"])
        delta = round(c_score - b_score, 4)
        dimension_deltas[dim] = {"baseline": b_score, "candidate": c_score, "delta": delta}
        if delta < 0:
            regression_reasons.append(f"{dim} regressed by {delta:+.4f}")

    pass_deltas: dict[str, dict[str, float]] = {}
    for key in ("passAt1", "passAllK"):
        b_val = float(base_card["passMetrics"][key])
        c_val = float(cand_card["passMetrics"][key])
        delta = round(c_val - b_val, 4)
        pass_deltas[key] = {"baseline": b_val, "candidate": c_val, "delta": delta}
        if delta < 0:
            regression_reasons.append(f"{key} regressed by {delta:+.4f}")

    b_level = base_card["maturityLevel"]
    c_level = cand_card["maturityLevel"]
    b_idx = MATURITY_ORDER.index(b_level) if b_level in MATURITY_ORDER else 0
    c_idx = MATURITY_ORDER.index(c_level) if c_level in MATURITY_ORDER else 0
    direction = "improved" if c_idx > b_idx else "regressed" if c_idx < b_idx else "unchanged"
    if direction == "regressed":
        regression_reasons.append(f"maturity downgraded: {b_level} -> {c_level}")

    taxonomy_diff = _compare_taxonomy(base_card["failureTaxonomy"], cand_card["failureTaxonomy"])
    if taxonomy_diff["added"]:
        regression_reasons.append("new failures: " + ", ".join(sorted(taxonomy_diff["added"])))
    if baseline_report.get("passed") is True and candidate_report.get("passed") is False:
        regression_reasons.append("overall passed changed True -> False")

    return {
        "regressed": bool(regression_reasons),
        "regressionReasons": regression_reasons,
        "maturity": {"baseline": b_level, "candidate": c_level, "direction": direction},
        "dimensionDeltas": dimension_deltas,
        "layoutDeltas": _compare_layouts(base_card, cand_card),
        "passMetricsDelta": pass_deltas,
        "failureTaxonomyDelta": taxonomy_diff,
        "efficiencyMedians": _compare_efficiency(baseline_report, candidate_report),
    }


def _format_layout_delta_line(layout_deltas: dict[str, dict[str, float | None]]) -> str | None:
    parts = []
    for layout in ("report", "dashboard"):
        entry = layout_deltas.get(layout)
        if not entry or entry.get("candidate") is None:
            continue
        delta = entry.get("delta")
        suffix = f"({delta:+.2%})" if isinstance(delta, (int, float)) else "(new)"
        parts.append(f"{layout}={entry['candidate']:.2%}{suffix}")
    return ("  layouts: " + ", ".join(parts)) if parts else None


def format_comparison_brief(comparison: dict[str, Any]) -> str:
    """Format a concise console summary for --compare output."""
    maturity = comparison["maturity"]
    dims = comparison["dimensionDeltas"]
    pm = comparison["passMetricsDelta"]
    eff = comparison["efficiencyMedians"]
    status = "REGRESSED" if comparison["regressed"] else "OK"
    lines = [
        f"[EDD Compare] status={status} maturity={maturity['baseline']}->{maturity['candidate']} ({maturity['direction']})",
        "  dimensions: "
        + ", ".join(f"{d}={dims[d]['candidate']:.2%}({dims[d]['delta']:+.2%})" for d in DIMENSIONS),
        f"  pass: pass@1={pm['passAt1']['candidate']:.2%}({pm['passAt1']['delta']:+.2%}), "
        f"pass^k={pm['passAllK']['candidate']:.2%}({pm['passAllK']['delta']:+.2%})",
    ]
    layout_line = _format_layout_delta_line(comparison.get("layoutDeltas") or {})
    if layout_line:
        lines.append(layout_line)
    lines.append(
        "  medians: "
        + ", ".join(
            f"{k}={eff[k]['candidate']}({eff[k]['delta']:+g})"
            for k in ("modelRequests", "toolCalls", "totalTokens", "seconds")
        ),
    )
    if comparison["regressionReasons"]:
        lines.append("  reasons: " + "; ".join(comparison["regressionReasons"]))
    return "\n".join(lines)
