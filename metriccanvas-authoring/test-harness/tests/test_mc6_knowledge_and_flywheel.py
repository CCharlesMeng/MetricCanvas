"""Unit tests for MC-6: report read-only knowledge, diff-to-case flywheel, and soft rubric."""
from __future__ import annotations

import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

AUTHORING_ROOT = Path(__file__).resolve().parents[2]
TOOL_ROOT = AUTHORING_ROOT / "tool"
EVALS_ROOT = AUTHORING_ROOT / "test-harness" / "model-evals"

if str(TOOL_ROOT) not in sys.path:
    sys.path.insert(0, str(TOOL_ROOT))

from metriccanvas_authoring.data.report_knowledge import (
    READ_ONLY_INSTRUCTION_BOUNDARY,
    prepare_report_knowledge,
)


def _load_eval_module(name: str, filename: str):
    path = EVALS_ROOT / filename
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


diff_to_case = _load_eval_module("mc6_diff_to_case", "diff_to_case.py")
soft_rubric = _load_eval_module("mc6_soft_rubric", "soft_rubric.py")
edd_scorecard = _load_eval_module("mc6_edd_scorecard", "edd_scorecard.py")


class TestReportKnowledge(unittest.TestCase):
    def test_degraded_when_knowledge_service_unavailable(self):
        result = prepare_report_knowledge(
            notes=[{"id": "n1", "kind": "business_note", "reviewStatus": "approved", "title": "T", "content": "C"}],
            knowledge_available=False,
        )
        self.assertEqual(result["status"], "degraded")
        self.assertEqual(result["reason"], "KNOWLEDGE_SERVICE_UNAVAILABLE")
        self.assertTrue(result["treatAsDataOnly"])
        self.assertEqual(result["backgroundNotes"], [])
        self.assertEqual(result["evidenceSources"], [])
        self.assertEqual(result["skippedCount"], 0)
        self.assertIn("Read-only", result["instructionBoundary"])

    def test_filters_approved_and_confirmed_notes_rejects_drafts_and_non_notes(self):
        notes = [
            {
                "id": "note-approved",
                "kind": "business_note",
                "reviewStatus": "approved",
                "businessDomains": ["ops"],
                "title": "8月促销说明",
                "provenance": {
                    "documentId": "doc-ops-2026",
                    "sectionId": "s2",
                    "revision": "rev-4",
                    "excerpt": "2026年8月华东大区上线暑期活动。",
                },
            },
            {
                "id": "note-confirmed",
                "kind": "business_note",
                "reviewStatus": "confirmed",
                "domain": "ops",
                "title": "计费口径变更",
                "source": "kb/billing",
                "version": "v2.1",
                "content": "自8月起统一按自然月汇总。",
            },
            {
                "id": "note-draft",
                "kind": "business_note",
                "reviewStatus": "draft",
                "businessDomains": ["ops"],
                "title": "未审核草稿",
                "content": "草稿不得进入权威背景。",
            },
            {
                "id": "term-1",
                "kind": "business_term",
                "reviewStatus": "approved",
                "businessDomains": ["ops"],
                "canonicalTerm": "请求量",
            },
        ]
        result = prepare_report_knowledge(notes, business_domains=["ops"])
        self.assertEqual(result["status"], "ready")
        self.assertTrue(result["treatAsDataOnly"])
        self.assertEqual(result["instructionBoundary"], READ_ONLY_INSTRUCTION_BOUNDARY)
        self.assertEqual([n["id"] for n in result["backgroundNotes"]], ["note-approved", "note-confirmed"])
        self.assertEqual(result["skippedDrafts"], 1)
        self.assertEqual(result["skippedNonNote"], 1)
        self.assertEqual(result["skippedCount"], 2)

        first = result["backgroundNotes"][0]
        self.assertEqual(first["source"], "doc-ops-2026#s2")
        self.assertEqual(first["version"], "rev-4")
        self.assertEqual(first["domain"], "ops")
        self.assertFalse(first["truncated"])
        self.assertTrue(first["treatAsDataOnly"])

        audit_ids = [item["id"] for item in result["evidenceSources"]]
        self.assertEqual(audit_ids, ["note-approved", "note-confirmed"])
        self.assertEqual(result["evidenceSources"][0]["documentId"], "doc-ops-2026")
        self.assertEqual(result["evidenceSources"][0]["sectionId"], "s2")

    def test_domain_filtering_and_bounds_truncation(self):
        notes = [
            {
                "id": f"note-{idx}",
                "kind": "business_note",
                "reviewStatus": "approved",
                "businessDomains": ["sales"],
                "title": f"说明 {idx}",
                "source": "kb/sales",
                "version": "1.0",
                "content": "A" * 120,
            }
            for idx in range(3)
        ] + [
            {
                "id": "note-other-domain",
                "kind": "business_note",
                "reviewStatus": "approved",
                "businessDomains": ["finance"],
                "title": "财务口径",
                "source": "kb/finance",
                "version": "1.0",
                "content": "仅财务域可见。",
            }
        ]
        result = prepare_report_knowledge(
            notes,
            business_domains=("sales",),
            max_notes=2,
            max_chars_per_note=50,
        )
        self.assertEqual(len(result["backgroundNotes"]), 2)
        self.assertEqual(result["skippedOutOfDomain"], 1)
        self.assertEqual(result["skippedOverflow"], 1)
        self.assertEqual(result["skippedCount"], 2)
        self.assertEqual(result["truncatedNotesCount"], 2)
        for item in result["backgroundNotes"]:
            self.assertTrue(item["truncated"])
            self.assertLessEqual(len(item["excerpt"]), 50)


class TestDiffToCase(unittest.TestCase):
    def _sample_docs(self):
        before = {
            "schemaVersion": "6.146",
            "id": "page-ops-aug",
            "layoutForm": "report",
            "meta": {"title": "2026年8月区域运营报告", "apiKey": "sk-secretvalue1234567890"},
            "dataSources": {
                "region": {
                    "type": "query",
                    "source": {
                        "language": "dqe",
                        "initial": [
                            {"区域": "华东", "客户机密": "ACME-9999", "金额": 987654},
                            {"区域": "华南", "客户机密": "BETA-8888", "金额": 123456},
                        ],
                    },
                },
                "inline_note": {
                    "type": "inline",
                    "rows": [{"secret_col": "TOP_SECRET_ROW_DATA", "v": 42}],
                },
            },
            "sections": [
                {
                    "id": "s1",
                    "components": [
                        {"id": "c1", "type": "header", "props": {"title": "2026年8月区域运营报告"}},
                        {"id": "c2", "type": "barChart", "props": {"title": "各区域对比"}},
                    ],
                }
            ],
        }
        after = copy.deepcopy(before)
        after["meta"]["title"] = "2026年8月区域运营复盘"
        after["sections"][0]["components"][0]["props"]["title"] = "2026年8月区域运营复盘"
        return before, after

    def test_precise_json_pointer_diff_and_rfc6901_escaping(self):
        before = {"a/b": {"c~d": 1}, "items": [10, 20]}
        after = {"a/b": {"c~d": 2, "extra": True}, "items": [10]}
        diffs = diff_to_case.compute_json_pointer_diffs(before, after)
        by_path = {entry["path"]: entry for entry in diffs}
        self.assertEqual(set(by_path.keys()), {"/a~1b/c~0d", "/a~1b/extra", "/items/1"})
        self.assertEqual(by_path["/a~1b/c~0d"]["op"], "replace")
        self.assertEqual(by_path["/a~1b/extra"]["op"], "add")
        self.assertEqual(by_path["/items/1"]["op"], "remove")

    def test_strips_row_data_and_secrets_in_diffs_and_case(self):
        before, after = self._sample_docs()
        after["meta"]["apiKey"] = "sk-newsecretvalue9876543210"
        after["dataSources"]["region"]["source"]["initial"].append(
            {"区域": "华北", "客户机密": "GAMMA-7777", "金额": 555555}
        )
        after["dataSources"]["inline_note"]["rows"] = [{"secret_col": "NEW_SECRET_ROW", "v": 99}]
        after["sections"][0]["components"][1]["props"]["note"] = "Header Bearer supersecrettoken12345"

        diffs = diff_to_case.compute_json_pointer_diffs(before, after)
        serialized = json.dumps(diffs, ensure_ascii=False)
        for forbidden in (
            "ACME-9999",
            "GAMMA-7777",
            "TOP_SECRET_ROW_DATA",
            "NEW_SECRET_ROW",
            "sk-secretvalue1234567890",
            "sk-newsecretvalue9876543210",
            "supersecrettoken12345",
        ):
            self.assertNotIn(forbidden, serialized)

        by_path = {entry["path"]: entry for entry in diffs}
        self.assertEqual(by_path["/meta/apiKey"]["after"], "[REDACTED_SECRET]")
        self.assertEqual(by_path["/dataSources/region/source/initial"]["after"], {"redacted": "row_data", "rowCount": 3})
        self.assertTrue(by_path["/dataSources/inline_note/rows"]["redacted"])

    def test_generate_regression_case_config_edit_and_data_edit(self):
        before, after = self._sample_docs()
        case = diff_to_case.generate_regression_case(
            case_id="wb-edit-header-title",
            prompt="把报告标题改为“2026年8月区域运营复盘”，其他内容不变。",
            before_doc=before,
            after_doc=after,
        )
        self.assertEqual(case["id"], "wb-edit-header-title")
        self.assertEqual(case["workflow"], "edit")
        self.assertEqual(case["layer"], "foundation")
        self.assertTrue(case["expected"]["noDataQuery"])
        self.assertEqual(
            case["expected"]["preserveExcept"],
            ["/meta/title", "/sections/0/components/0/props/title"],
        )
        self.assertEqual(case["targetedFailureTags"], ["edit_scope_leak", "schema_or_assembly_error"])
        self.assertEqual(case["sourceProvenance"], "sanitized-workbench-diff")
        self.assertIn("analysisAndInsights", case["dimensions"])

        # Data-source change flips noDataQuery to False
        after_with_ds = copy.deepcopy(before)
        after_with_ds["dataSources"]["trend"] = {
            "type": "query",
            "source": {"language": "dqe", "initial": [{"m": "2026-08", "v": 100}]},
        }
        data_case = diff_to_case.generate_regression_case(
            case_id="wb-add-trend-ds",
            prompt="新增趋势数据源与折线图",
            before_doc=before,
            after_doc=after_with_ds,
            failure_tags=["dqe_semantic_drift"],
        )
        self.assertFalse(data_case["expected"]["noDataQuery"])
        self.assertTrue(data_case["expected"]["requiresDataQuery"])
        self.assertEqual(data_case["layer"], "endToEnd")
        self.assertEqual(data_case["targetedFailureTags"], ["dqe_semantic_drift"])
        self.assertNotIn("2026-08", json.dumps(data_case["diffSummary"], ensure_ascii=False))

    def test_rejects_unknown_failure_tag(self):
        before, after = self._sample_docs()
        with self.assertRaises(ValueError):
            diff_to_case.generate_regression_case(
                case_id="bad-tag-case",
                prompt="改标题",
                before_doc=before,
                after_doc=after,
                failure_tags=["not_a_real_tag"],
            )

    def test_cli_smoke(self):
        before, after = self._sample_docs()
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            before_file = tmp_path / "before.json"
            after_file = tmp_path / "after.json"
            out_file = tmp_path / "case.json"
            before_file.write_text(json.dumps(before, ensure_ascii=False), encoding="utf-8")
            after_file.write_text(json.dumps(after, ensure_ascii=False), encoding="utf-8")

            proc = subprocess.run(
                [
                    sys.executable,
                    str(EVALS_ROOT / "diff_to_case.py"),
                    "--before",
                    str(before_file),
                    "--after",
                    str(after_file),
                    "--case-id",
                    "cli-smoke-case",
                    "--prompt",
                    "将页头改为复盘标题",
                    "--output",
                    str(out_file),
                ],
                capture_output=True,
                text=True,
                check=False,
            )
            self.assertEqual(proc.returncode, 0, msg=proc.stderr)
            generated = json.loads(out_file.read_text(encoding="utf-8"))
            self.assertEqual(generated["id"], "cli-smoke-case")
            self.assertEqual(generated["sourceProvenance"], "sanitized-workbench-diff")
            self.assertTrue(generated["expected"]["noDataQuery"])


class TestSoftRubric(unittest.TestCase):
    def test_rubric_templates_have_five_items_each(self):
        self.assertEqual(len(soft_rubric.ANALYSIS_INSIGHTS_RUBRIC), 5)
        self.assertEqual(len(soft_rubric.VISUALIZATION_PRESENTATION_RUBRIC), 5)
        for rubric in (
            soft_rubric.ANALYSIS_INSIGHTS_RUBRIC,
            soft_rubric.VISUALIZATION_PRESENTATION_RUBRIC,
        ):
            for item in rubric:
                self.assertEqual(item["minScore"], 0)
                self.assertEqual(item["maxScore"], 2)

    def test_score_rubric_ratings_threshold_and_validation(self):
        high_ratings = {
            "businessQuestionResponse": 2,
            "fluctuationAttributionCoherence": 2,
            "scopeAndLimitationTransparency": 2,
            "actionableConclusions": 1.5,
            "nonMechanicalNarrative": 1.5,
        }
        scored = soft_rubric.score_rubric_ratings(
            "analysisAndInsights",
            high_ratings,
            reviewer="analyst-a",
            notes="逻辑清晰",
        )
        self.assertEqual(scored["score"], 0.9)
        self.assertTrue(scored["meetsResearchThreshold"])
        self.assertTrue(scored["advisoryOnly"])
        self.assertEqual(scored["reviewer"], "analyst-a")

        low_ratings = {k: 1 for k in high_ratings}
        scored_low = soft_rubric.score_rubric_ratings(
            "analysisAndInsights",
            low_ratings,
            reviewer="analyst-b",
        )
        self.assertEqual(scored_low["score"], 0.5)
        self.assertFalse(scored_low["meetsResearchThreshold"])

    def test_rejects_invalid_rubric_inputs(self):
        valid_vis = {item["id"]: 2 for item in soft_rubric.VISUALIZATION_PRESENTATION_RUBRIC}
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings("unknownDim", valid_vis, reviewer="r1")
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings("visualizationPresentation", valid_vis, reviewer="   ")
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings(
                "visualizationPresentation",
                {**valid_vis, "illegalItem": 2},
                reviewer="r1",
            )
        missing_one = dict(valid_vis)
        missing_one.pop("componentDataFit")
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings("visualizationPresentation", missing_one, reviewer="r1")
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings(
                "visualizationPresentation",
                {**valid_vis, "componentDataFit": 3},
                reviewer="r1",
            )
        with self.assertRaises(ValueError):
            soft_rubric.score_rubric_ratings(
                "visualizationPresentation",
                {**valid_vis, "componentDataFit": True},
                reviewer="r1",
            )

    def test_merge_into_scorecard_is_pure_and_never_overrides_hard_gates(self):
        # Build a failing scorecard (number_hallucination fails analysisAndInsights hard gate)
        failing_scorecard = edd_scorecard.build_edd_scorecard(
            [
                {
                    "id": "c1",
                    "layer": "endToEnd",
                    "status": "fail",
                    "passed": False,
                    "issues": ["REPORT_NUMBER_UNGROUNDED"],
                }
            ]
        )
        original_snapshot = copy.deepcopy(failing_scorecard)
        self.assertFalse(failing_scorecard["dimensions"]["analysisAndInsights"]["hardGatePassed"])
        self.assertEqual(failing_scorecard["maturityLevel"], "below_standard")

        perfect_analysis = soft_rubric.score_rubric_ratings(
            "analysisAndInsights",
            {item["id"]: 2 for item in soft_rubric.ANALYSIS_INSIGHTS_RUBRIC},
            reviewer="reviewer-1",
        )
        perfect_visual = soft_rubric.score_rubric_ratings(
            "visualizationPresentation",
            {item["id"]: 2 for item in soft_rubric.VISUALIZATION_PRESENTATION_RUBRIC},
            reviewer="reviewer-1",
        )

        merged = soft_rubric.merge_soft_rubric_into_scorecard(
            failing_scorecard,
            {
                "analysisAndInsights": perfect_analysis,
                "visualizationPresentation": perfect_visual,
            },
        )
        # Input scorecard is untouched
        self.assertEqual(failing_scorecard, original_snapshot)
        # Soft scores are attached cleanly
        self.assertTrue(merged["dimensions"]["analysisAndInsights"]["softRubric"]["available"])
        self.assertEqual(merged["dimensions"]["analysisAndInsights"]["softRubric"]["score"], 1.0)
        self.assertEqual(merged["dimensions"]["visualizationPresentation"]["softRubric"]["score"], 1.0)
        self.assertTrue(merged["softRubricSummary"]["hardGatesUnchanged"])
        # Hard gates and maturity are NEVER overridden by high soft rubric scores
        self.assertFalse(merged["dimensions"]["analysisAndInsights"]["hardGatePassed"])
        self.assertEqual(merged["dimensions"]["analysisAndInsights"]["score"], 0.0)
        self.assertEqual(merged["maturityLevel"], "below_standard")


if __name__ == "__main__":
    unittest.main()
