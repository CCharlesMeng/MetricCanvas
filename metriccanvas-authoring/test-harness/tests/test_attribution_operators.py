"""Unit tests for MC-5 closed-whitelist deterministic attribution operators."""
from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True

BUNDLE_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BUNDLE_ROOT / 'tool'))

from metriccanvas_authoring.data.attribution_operators import (
    ATTRIBUTION_OPERATORS,
    compute_dimension_contribution,
    compute_fluctuation_fact,
    compute_structure_shift,
    evaluate_attribution_stop,
    run_attribution_operator,
)


class FluctuationFactTest(unittest.TestCase):
    def test_up_down_and_flat_fluctuation_facts(self) -> None:
        up = compute_fluctuation_fact(
            metric_name='营业收入',
            current_value=1250.0,
            baseline_value=1000.0,
            unit='万元',
            baseline_label='去年同期',
        )
        self.assertEqual(up['status'], 'ok')
        self.assertEqual(up['evidenceTier'], 'fluctuation_fact')
        self.assertFalse(up['overridableByHypothesis'])
        self.assertEqual(up['direction'], 'up')
        self.assertEqual(up['delta'], 250.0)
        self.assertEqual(up['deltaRate'], 0.25)
        self.assertIsNone(up['rateUndefinedReason'])
        self.assertEqual(up['unit'], '万元')
        self.assertEqual(up['baselineLabel'], '去年同期')

        down = compute_fluctuation_fact(metric_name='营业收入', current_value=800.0, baseline_value=1000.0)
        self.assertEqual(down['direction'], 'down')
        self.assertEqual(down['delta'], -200.0)
        self.assertEqual(down['deltaRate'], -0.2)

        flat = compute_fluctuation_fact(metric_name='营业收入', current_value=1000.0, baseline_value=1000.0)
        self.assertEqual(flat['direction'], 'flat')
        self.assertEqual(flat['delta'], 0.0)
        self.assertEqual(flat['deltaRate'], 0.0)

    def test_baseline_zero_marks_rate_undefined(self) -> None:
        result = compute_fluctuation_fact(metric_name='新增订单数', current_value=42.0, baseline_value=0.0)
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['evidenceTier'], 'fluctuation_fact')
        self.assertEqual(result['delta'], 42.0)
        self.assertIsNone(result['deltaRate'])
        self.assertEqual(result['rateUndefinedReason'], 'BASELINE_ZERO')
        self.assertEqual(result['direction'], 'up')

    def test_negative_baseline_preserves_direction_sign(self) -> None:
        result = compute_fluctuation_fact(metric_name='净利润', current_value=-80.0, baseline_value=-100.0)
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['delta'], 20.0)
        self.assertEqual(result['deltaRate'], 0.2)
        self.assertEqual(result['direction'], 'up')

    def test_rejects_non_finite_and_invalid_numeric_inputs(self) -> None:
        for bad_current, bad_baseline in (
            (float('nan'), 100.0),
            (100.0, float('inf')),
            (float('-inf'), 100.0),
            (True, 100.0),
            ('100', 100.0),
        ):
            result = run_attribution_operator(
                'fluctuation_fact',
                {
                    'metric_name': '营业收入',
                    'current_value': bad_current,
                    'baseline_value': bad_baseline,
                },
            )
            self.assertEqual(result['status'], 'rejected')
            self.assertEqual(result['code'], 'INVALID_NUMERIC_VALUE')


class DimensionContributionTest(unittest.TestCase):
    def test_single_dimension_contribution_reconciles_and_truncates_top_k(self) -> None:
        rows = [
            {'region': '华东', 'cur': 140.0, 'base': 100.0},
            {'region': '华东', 'cur': 60.0, 'base': 50.0},
            {'region': '华南', 'cur': 70.0, 'base': 100.0},
            {'region': '华北', 'cur': 105.0, 'base': 100.0},
        ]
        result = compute_dimension_contribution(
            rows,
            metric_name='销售额',
            dimension_field='region',
            current_field='cur',
            baseline_field='base',
            additivity='可加',
            top_k=2,
        )
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['scope'], {'dimension': 'region', 'crossDimensionSummable': False})
        self.assertEqual(result['totalCurrent'], 375.0)
        self.assertEqual(result['totalBaseline'], 350.0)
        self.assertEqual(result['totalDelta'], 25.0)
        self.assertEqual(result['totalMemberCount'], 3)
        self.assertEqual(result['shownMemberCount'], 2)
        self.assertTrue(result['truncated'])
        self.assertEqual([item['member'] for item in result['members']], ['华东', '华南'])
        self.assertEqual(result['members'][0]['delta'], 50.0)
        self.assertEqual(result['members'][0]['contributionRate'], 2.0)
        self.assertEqual(result['members'][1]['delta'], -30.0)
        self.assertEqual(result['members'][1]['contributionRate'], -1.2)
        self.assertEqual(result['reconciliation']['sumMemberDelta'], 25.0)
        self.assertEqual(result['reconciliation']['totalDelta'], 25.0)
        self.assertEqual(result['reconciliation']['residual'], 0.0)
        self.assertTrue(result['reconciliation']['reconciled'])

    def test_semi_additive_metric_allowed_on_non_time_dimension_and_zero_total_delta_safe(self) -> None:
        rows = [
            {'warehouse': '上海仓', 'cur': 120.0, 'base': 100.0},
            {'warehouse': '北京仓', 'cur': 80.0, 'base': 100.0},
        ]
        result = compute_dimension_contribution(
            rows,
            metric_name='库存金额',
            dimension_field='warehouse',
            current_field='cur',
            baseline_field='base',
            additivity='半可加',
        )
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['totalDelta'], 0.0)
        self.assertTrue(result['reconciliation']['reconciled'])
        self.assertTrue(all(item['contributionRate'] is None for item in result['members']))

    def test_rejects_non_additive_or_missing_additivity(self) -> None:
        rows = [{'region': '华东', 'cur': 0.35, 'base': 0.30}]
        for additivity in ('不可加', None, ''):
            result = compute_dimension_contribution(
                rows,
                metric_name='毛利率',
                dimension_field='region',
                current_field='cur',
                baseline_field='base',
                additivity=additivity,
            )
            self.assertEqual(result['status'], 'rejected')
            self.assertEqual(result['code'], 'NON_ADDITIVE_METRIC_FOLD_FORBIDDEN')

    def test_rejects_non_finite_row_value(self) -> None:
        rows = [{'region': '华东', 'cur': math.nan, 'base': 100.0}]
        result = compute_dimension_contribution(
            rows,
            metric_name='销售额',
            dimension_field='region',
            current_field='cur',
            baseline_field='base',
            additivity='可加',
        )
        self.assertEqual(result['status'], 'rejected')
        self.assertEqual(result['code'], 'INVALID_NUMERIC_VALUE')


class StructureShiftTest(unittest.TestCase):
    def test_computes_shares_and_percentage_point_deltas(self) -> None:
        rows = [
            {'channel': '线上', 'cur': 110.0, 'base': 40.0},
            {'channel': '线下', 'cur': 60.0, 'base': 40.0},
            {'channel': '代理', 'cur': 30.0, 'base': 20.0},
        ]
        result = compute_structure_shift(
            rows,
            metric_name='订单金额',
            dimension_field='channel',
            current_field='cur',
            baseline_field='base',
            additivity='可加',
            top_k=2,
        )
        self.assertEqual(result['status'], 'ok')
        self.assertEqual(result['scope'], {'dimension': 'channel', 'crossDimensionSummable': False})
        self.assertEqual(result['totalMemberCount'], 3)
        self.assertEqual(result['shownMemberCount'], 2)
        self.assertTrue(result['truncated'])
        self.assertEqual([item['member'] for item in result['topMovers']], ['线上', '线下'])
        online = result['topMovers'][0]
        self.assertEqual(online['currentShare'], 0.55)
        self.assertEqual(online['baselineShare'], 0.4)
        self.assertEqual(online['shareDeltaPp'], 15.0)
        offline = result['topMovers'][1]
        self.assertEqual(offline['currentShare'], 0.3)
        self.assertEqual(offline['baselineShare'], 0.4)
        self.assertEqual(offline['shareDeltaPp'], -10.0)
        self.assertEqual(result['reconciliation']['sumCurrentShare'], 1.0)
        self.assertEqual(result['reconciliation']['sumBaselineShare'], 1.0)
        self.assertEqual(result['reconciliation']['sumShareDeltaPp'], 0.0)

    def test_rejects_non_additive_negative_and_zero_totals(self) -> None:
        non_additive = compute_structure_shift(
            [{'channel': '线上', 'cur': 50.0, 'base': 40.0}],
            metric_name='转化率',
            dimension_field='channel',
            current_field='cur',
            baseline_field='base',
            additivity='不可加',
        )
        self.assertEqual(non_additive['status'], 'rejected')
        self.assertEqual(non_additive['code'], 'NON_ADDITIVE_METRIC_FOLD_FORBIDDEN')

        missing_additivity = compute_structure_shift(
            [{'channel': '线上', 'cur': 50.0, 'base': 40.0}],
            metric_name='转化率',
            dimension_field='channel',
            current_field='cur',
            baseline_field='base',
            additivity=None,
        )
        self.assertEqual(missing_additivity['status'], 'rejected')
        self.assertEqual(missing_additivity['code'], 'NON_ADDITIVE_METRIC_FOLD_FORBIDDEN')

        negative = compute_structure_shift(
            [
                {'channel': '线上', 'cur': -10.0, 'base': 40.0},
                {'channel': '线下', 'cur': 110.0, 'base': 60.0},
            ],
            metric_name='净额',
            dimension_field='channel',
            current_field='cur',
            baseline_field='base',
            additivity='可加',
        )
        self.assertEqual(negative['status'], 'rejected')
        self.assertEqual(negative['code'], 'NEGATIVE_VALUE_FOR_SHARE')

        zero_total = compute_structure_shift(
            [{'channel': '线上', 'cur': 0.0, 'base': 40.0}],
            metric_name='订单金额',
            dimension_field='channel',
            current_field='cur',
            baseline_field='base',
            additivity='可加',
        )
        self.assertEqual(zero_total['status'], 'rejected')
        self.assertEqual(zero_total['code'], 'ZERO_TOTAL_FOR_SHARE')


class AttributionStopRulesTest(unittest.TestCase):
    def test_platform_hard_limits_take_priority_over_metric_rules(self) -> None:
        result = evaluate_attribution_stop(
            platform_limits={'maxQueries': 5, 'maxDepth': 3, 'maxSeconds': 30, 'maxRows': 1000},
            state={
                'queriesUsed': 5,
                'depth': 3,
                'elapsedSeconds': 31.5,
                'rowsReturned': 1000,
                'cancelled': True,
                'permissionDenied': True,
                'coverage': 0.95,
                'nextDimension': '非法维度',
            },
            metric_rule={
                'coverageThreshold': 0.8,
                'allowedDimensions': ['区域', '渠道'],
            },
        )
        self.assertEqual(result['status'], 'ok')
        self.assertTrue(result['shouldStop'])
        self.assertEqual(result['layer'], 'platform')
        self.assertFalse(result['degradedToGeneric'])
        self.assertEqual(
            set(result['reasons']),
            {
                'CANCELLED',
                'PERMISSION_DENIED',
                'MAX_QUERIES_REACHED',
                'MAX_DEPTH_REACHED',
                'MAX_SECONDS_REACHED',
                'MAX_ROWS_REACHED',
            },
        )

    def test_metric_rule_triggers_when_within_platform_limits(self) -> None:
        result = evaluate_attribution_stop(
            platform_limits={'maxQueries': 10, 'maxDepth': 4, 'maxSeconds': 60, 'maxRows': 5000},
            state={
                'queriesUsed': 2,
                'depth': 1,
                'elapsedSeconds': 4.2,
                'rowsReturned': 120,
                'coverage': 0.85,
                'residualFluctuation': 0.005,
                'sampleSize': 12,
                'nextDimension': '未授权维度',
            },
            metric_rule={
                'coverageThreshold': 0.8,
                'minResidualFluctuation': 0.01,
                'minSampleSize': 30,
                'allowedDimensions': ['区域', '产品线'],
            },
        )
        self.assertEqual(result['status'], 'ok')
        self.assertTrue(result['shouldStop'])
        self.assertEqual(result['layer'], 'metric_rule')
        self.assertFalse(result['degradedToGeneric'])
        self.assertEqual(
            set(result['reasons']),
            {
                'COVERAGE_THRESHOLD_REACHED',
                'RESIDUAL_FLUCTUATION_BELOW_THRESHOLD',
                'SAMPLE_SIZE_BELOW_MINIMUM',
                'DIMENSION_NOT_ALLOWED',
            },
        )

    def test_missing_metric_rule_marks_generic_degradation(self) -> None:
        keep_going = evaluate_attribution_stop(
            platform_limits={'maxQueries': 6, 'maxDepth': 3, 'maxSeconds': 30, 'maxRows': 1000},
            state={'queriesUsed': 1, 'depth': 1, 'elapsedSeconds': 2.0, 'rowsReturned': 50},
            metric_rule=None,
        )
        self.assertEqual(keep_going['status'], 'ok')
        self.assertFalse(keep_going['shouldStop'])
        self.assertIsNone(keep_going['layer'])
        self.assertEqual(keep_going['reasons'], [])
        self.assertTrue(keep_going['degradedToGeneric'])

        stopped_by_platform = evaluate_attribution_stop(
            platform_limits={'maxQueries': 2},
            state={'queriesUsed': 2},
            metric_rule=None,
        )
        self.assertTrue(stopped_by_platform['shouldStop'])
        self.assertEqual(stopped_by_platform['layer'], 'platform')
        self.assertTrue(stopped_by_platform['degradedToGeneric'])


class WhitelistDispatchTest(unittest.TestCase):
    def test_dispatches_all_whitelisted_operators_and_rejects_unknown_fail_closed(self) -> None:
        self.assertEqual(
            ATTRIBUTION_OPERATORS,
            ('fluctuation_fact', 'dimension_contribution', 'structure_shift', 'attribution_stop'),
        )

        fact = run_attribution_operator(
            'fluctuation_fact',
            {'metric_name': '销售额', 'current_value': 120, 'baseline_value': 100},
        )
        self.assertEqual(fact['status'], 'ok')
        self.assertEqual(fact['delta'], 20.0)

        contrib = run_attribution_operator(
            'dimension_contribution',
            {
                'rows': [{'region': '华东', 'cur': 120, 'base': 100}],
                'metric_name': '销售额',
                'dimension_field': 'region',
                'current_field': 'cur',
                'baseline_field': 'base',
                'additivity': '可加',
            },
        )
        self.assertEqual(contrib['status'], 'ok')
        self.assertTrue(contrib['reconciliation']['reconciled'])

        shift = run_attribution_operator(
            'structure_shift',
            {
                'rows': [
                    {'region': '华东', 'cur': 60, 'base': 50},
                    {'region': '华南', 'cur': 40, 'base': 50},
                ],
                'metric_name': '销售额',
                'dimension_field': 'region',
                'current_field': 'cur',
                'baseline_field': 'base',
                'additivity': '可加',
            },
        )
        self.assertEqual(shift['status'], 'ok')
        self.assertEqual(shift['topMovers'][0]['shareDeltaPp'], 10.0)

        stop = run_attribution_operator(
            'attribution_stop',
            {'platform_limits': {'maxDepth': 2}, 'state': {'depth': 1}},
        )
        self.assertEqual(stop['status'], 'ok')
        self.assertFalse(stop['shouldStop'])
        self.assertTrue(stop['degradedToGeneric'])

        for unknown in ('eval', 'custom_sql', 'cross_dimension_rank', ''):
            rejected = run_attribution_operator(unknown, {})
            self.assertEqual(rejected['status'], 'rejected')
            self.assertEqual(rejected['code'], 'UNKNOWN_ATTRIBUTION_OPERATOR')
            self.assertEqual(rejected['operator'], unknown)

        bad_payload = run_attribution_operator('fluctuation_fact', {'metric_name': '销售额', 'extra': 1})
        self.assertEqual(bad_payload['status'], 'rejected')
        self.assertEqual(bad_payload['code'], 'INVALID_OPERATOR_PAYLOAD')


if __name__ == '__main__':
    unittest.main()
