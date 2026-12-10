from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path
from typing import Any


BUNDLE_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BUNDLE_ROOT / "tool"))

from metriccanvas_authoring.pages.components.component_selection import (  # noqa: E402
    recommend_components,
    should_use_horizontal_bar,
)


def fields_of(
    *,
    dimensions: int = 1,
    measures: int = 1,
    has_time: bool = False,
) -> dict[str, dict[str, Any]]:
    fields: dict[str, dict[str, Any]] = {}
    for index in range(dimensions):
        fields[f"dimension-{index + 1}"] = {
            "role": "dimension",
            "type": "date" if has_time and index == 0 else "string",
        }
    for index in range(measures):
        fields[f"measure-{index + 1}"] = {
            "role": "measure",
            "type": "number",
        }
    return fields


def candidate_of(candidates, component_type: str):
    return next(
        candidate
        for candidate in candidates
        if candidate.component_type == component_type
    )


class ComponentSelectionParityTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.catalog = json.loads(
            (
                BUNDLE_ROOT
                / "contract-snapshot"
                / "page"
                / "component-catalog.json"
            ).read_text(encoding="utf-8")
        )

    def test_candidate_surface_is_the_full_component_catalog(self) -> None:
        candidates = recommend_components(
            fields_of(), row_count=10, intent=None, pinned=None
        )

        self.assertEqual(len(candidates), len(self.catalog))
        self.assertEqual(
            {candidate.component_type for candidate in candidates},
            {entry["type"] for entry in self.catalog},
        )
        spans = {entry["type"]: entry["defaultSpan"] for entry in self.catalog}
        for candidate in candidates:
            self.assertEqual(
                candidate.default_span,
                spans[candidate.component_type],
            )
            self.assertEqual(candidate.ok, not candidate.reasons)
            if not candidate.ok:
                self.assertFalse(candidate.recommended)

    def test_hard_gate_rejections_match_the_typescript_behavior_table(self) -> None:
        cases = (
            ("barChart", fields_of(dimensions=0, measures=2), 1, "0 个维度字段"),
            ("barChart", fields_of(dimensions=3, measures=2), 100, "3 个维度字段"),
            ("barChart", fields_of(dimensions=2, measures=2), 10, "seriesField"),
            ("lineChart", fields_of(dimensions=3, has_time=True), 10, "3 个维度字段"),
            ("lineChart", fields_of(dimensions=2, measures=2, has_time=True), 10, "seriesField"),
            ("lineChart", fields_of(measures=0), 10, "0 个度量字段"),
            ("pieChart", fields_of(measures=2), 10, "2 个度量字段"),
            ("rankingCard", fields_of(measures=3), 10, "3 个度量字段"),
            (
                "rankingDetailCard",
                fields_of(dimensions=0, measures=2),
                10,
                "0 个维度字段",
            ),
            ("metricCard", fields_of(), 1, "1 个维度字段"),
            ("metricCard", fields_of(dimensions=0), 12, "12 行"),
            ("metricCard", fields_of(dimensions=0), None, "行数未经真实执行证明"),
            ("mapChart", fields_of(), 10, "不得从样例值推断"),
            ("table", fields_of(dimensions=0, measures=0), 10, "不含任何 dimension/measure"),
            ("reportHeader", fields_of(), 10, "不消费页面数据源"),
            ("text", fields_of(), 10, "不消费页面数据源"),
            ("aiSummary", fields_of(), 10, "不消费页面数据源"),
            ("compositeCard", fields_of(dimensions=0, measures=2), 1, "不消费页面数据源"),
        )
        for component_type, fields, row_count, reason in cases:
            with self.subTest(component_type=component_type, reason=reason):
                candidate = candidate_of(
                    recommend_components(
                        fields,
                        row_count=row_count,
                        intent=None,
                        pinned=None,
                    ),
                    component_type,
                )
                self.assertFalse(candidate.ok)
                self.assertFalse(candidate.recommended)
                self.assertIn(reason, "；".join(candidate.reasons))

    def test_intent_sorting_and_pin_never_relax_the_hard_gate(self) -> None:
        trend_fields = fields_of(has_time=True)
        for intent, expected in (
            ("trend", "lineChart"),
            ("comparison", "barChart"),
            ("ranking", "rankingCard"),
        ):
            with self.subTest(intent=intent):
                first = recommend_components(
                    trend_fields,
                    row_count=6,
                    intent=intent,
                    pinned=None,
                )[0]
                self.assertEqual(first.component_type, expected)
                self.assertTrue(first.ok)
                self.assertTrue(first.recommended)

        pinned = recommend_components(
            trend_fields,
            row_count=6,
            intent="trend",
            pinned="barChart",
        )
        self.assertTrue(candidate_of(pinned, "barChart").recommended)
        self.assertFalse(candidate_of(pinned, "lineChart").recommended)

        rejected_pin = recommend_components(
            trend_fields,
            row_count=6,
            intent="trend",
            pinned="mapChart",
        )
        self.assertFalse(candidate_of(rejected_pin, "mapChart").ok)
        self.assertFalse(any(candidate.recommended for candidate in rejected_pin))

    def test_ranking_detail_card_accepts_multi_dim_multi_measure_attribution(self) -> None:
        fields = fields_of(dimensions=4, measures=2)
        candidates = recommend_components(
            fields,
            row_count=10,
            intent="ranking",
            pinned=None,
        )
        ranking_detail = candidate_of(candidates, "rankingDetailCard")
        self.assertTrue(ranking_detail.ok)
        self.assertTrue(ranking_detail.recommended)

    def test_monthly_string_time_dimension_still_prefers_line_chart_for_trend(self) -> None:
        fields = {
            "month": {"role": "dimension", "type": "string", "queryField": "周期(month)", "label": "周期"},
            "revenue": {"role": "measure", "type": "number", "queryField": "收入", "label": "收入"},
        }
        first = recommend_components(fields, row_count=6, intent="trend", pinned=None)[0]
        self.assertEqual(first.component_type, "lineChart")
        self.assertTrue(first.recommended)

    def test_long_table_two_dim_trend_and_data_feature_thresholds(self) -> None:
        fields = fields_of(dimensions=2, measures=1, has_time=True)
        rows_ok = [
            {"dimension-1": f"2026-0{m}", "dimension-2": f"产品{s}", "measure-1": m * 10 + s}
            for m in range(1, 4)
            for s in range(1, 7)
        ]
        first = recommend_components(
            fields, row_count=len(rows_ok), intent="trend", pinned=None, rows=rows_ok
        )[0]
        self.assertEqual(first.component_type, "lineChart")
        self.assertTrue(first.recommended)

        rows_too_many = [
            {"dimension-1": "2026-01", "dimension-2": f"产品{s}", "measure-1": s * 10}
            for s in range(1, 8)
        ]
        line_over = candidate_of(
            recommend_components(
                fields, row_count=len(rows_too_many), intent="trend", pinned=None, rows=rows_too_many
            ),
            "lineChart",
        )
        self.assertFalse(line_over.ok)
        self.assertIn("超过上限 6", "；".join(line_over.reasons))

        pie_fields = fields_of(dimensions=1, measures=1)
        pie_eight = [{"dimension-1": f"类{i}", "measure-1": i * 10} for i in range(1, 9)]
        self.assertTrue(
            candidate_of(
                recommend_components(pie_fields, row_count=8, intent="composition", pinned=None, rows=pie_eight),
                "pieChart",
            ).ok
        )
        pie_nine = [*pie_eight, {"dimension-1": "类9", "measure-1": 90}]
        self.assertFalse(
            candidate_of(
                recommend_components(pie_fields, row_count=9, intent="composition", pinned=None, rows=pie_nine),
                "pieChart",
            ).ok
        )
        pie_neg = [{"dimension-1": "类1", "measure-1": 100}, {"dimension-1": "类2", "measure-1": -20}]
        self.assertFalse(
            candidate_of(
                recommend_components(pie_fields, row_count=2, intent="composition", pinned=None, rows=pie_neg),
                "pieChart",
            ).ok
        )

        dims = [("dimension-1", {"role": "dimension", "type": "string"})]
        self.assertFalse(should_use_horizontal_bar(dims, [{"dimension-1": "华东"}]))
        self.assertTrue(should_use_horizontal_bar(dims, [{"dimension-1": "政企智算底座方案"}]))
        self.assertTrue(
            should_use_horizontal_bar(dims, [{"dimension-1": f"区{i}"} for i in range(11)])
        )

    def test_rejects_same_axis_cartesian_charts_when_scale_spread_reaches_10x(self) -> None:
        fields = fields_of(dimensions=1, measures=2, has_time=True)
        compatible_rows = [
            {"dimension-1": "2026-06", "measure-1": 500, "measure-2": 100},
            {"dimension-1": "2026-07", "measure-1": 600, "measure-2": 120},
        ]
        self.assertTrue(
            candidate_of(
                recommend_components(fields, row_count=2, intent="comparison", pinned=None, rows=compatible_rows),
                "barChart",
            ).ok
        )
        disparate_rows = [
            {"dimension-1": "2026-06", "measure-1": 540, "measure-2": 24},
            {"dimension-1": "2026-07", "measure-1": 390, "measure-2": 18},
        ]
        bar_over = candidate_of(
            recommend_components(fields, row_count=2, intent="comparison", pinned=None, rows=disparate_rows),
            "barChart",
        )
        line_over = candidate_of(
            recommend_components(fields, row_count=2, intent="trend", pinned=None, rows=disparate_rows),
            "lineChart",
        )
        self.assertFalse(bar_over.ok)
        self.assertFalse(line_over.ok)
        self.assertIn("红线", "；".join(bar_over.reasons))
        self.assertTrue(
            candidate_of(
                recommend_components(fields, row_count=2, intent="comparison", pinned=None, rows=disparate_rows),
                "table",
            ).ok
        )

    def test_table_restraint_and_dual_factor_keyword_disambiguation(self) -> None:
        # 1-row heterogeneous entity profile should prefer keyValuePanel over table
        profile_fields = fields_of(dimensions=4, measures=2)
        profile_top = recommend_components(profile_fields, row_count=1, intent=None, pinned=None)[0]
        self.assertEqual(profile_top.component_type, "keyValuePanel")

        # Ambiguous "流水" disambiguation: analytical action words beat business noun
        time_fields = fields_of(dimensions=1, measures=1, has_time=True)
        six_months = [{"dimension-1": f"2026-0{i}", "measure-1": 100 * i} for i in range(1, 7)]
        self.assertEqual(
            recommend_components(time_fields, row_count=6, intent="近6个月流水走势", pinned=None, rows=six_months)[0].component_type,
            "lineChart",
        )
        cat_fields = fields_of(dimensions=1, measures=1)
        three_channels = [{"dimension-1": c, "measure-1": v} for c, v in (("直客", 500), ("代理", 320), ("生态", 180))]
        self.assertEqual(
            recommend_components(cat_fields, row_count=3, intent="各渠道流水对比", pinned=None, rows=three_channels)[0].component_type,
            "barChart",
        )
        self.assertEqual(
            recommend_components(fields_of(dimensions=0, measures=1), row_count=1, intent="本月总流水", pinned=None)[0].component_type,
            "metricCard",
        )
        ledger_fields = fields_of(dimensions=3, measures=2)
        self.assertEqual(
            recommend_components(ledger_fields, row_count=10, intent="交易流水明细", pinned=None)[0].component_type,
            "table",
        )

        # Free-text analytical keywords route to charts/ranking cards instead of table
        four_cats = [{"dimension-1": f"类{i}", "measure-1": 100 * i} for i in range(1, 5)]
        self.assertEqual(
            recommend_components(cat_fields, row_count=4, intent="各品类收入结构", pinned=None, rows=four_cats)[0].component_type,
            "pieChart",
        )
        self.assertEqual(
            recommend_components(cat_fields, row_count=5, intent="Top 5 增长榜", pinned=None)[0].component_type,
            "rankingCard",
        )
        self.assertEqual(
            recommend_components(ledger_fields, row_count=5, intent="异动归因榜单", pinned=None)[0].component_type,
            "rankingDetailCard",
        )

        # Only 2~3 single-dim time points should prefer vertical barChart over lineChart
        two_months = [{"dimension-1": "2026-07", "measure-1": 420}, {"dimension-1": "2026-08", "measure-1": 540}]
        self.assertEqual(
            recommend_components(time_fields, row_count=2, intent="近两月趋势", pinned=None, rows=two_months)[0].component_type,
            "barChart",
        )


if __name__ == "__main__":
    unittest.main()
