"""Unit and integration tests for MC-2 deterministic EDD quality checkers."""
from __future__ import annotations

import importlib.util
from pathlib import Path
import sys
import unittest
from unittest import mock

sys.dont_write_bytecode = True

REPO = Path(__file__).resolve().parents[3]
SCRIPTS_DIR = REPO / 'tools/mc-content/scripts'


def _load_source_modules():
    """Load source mc_quality and mc_inspection without polluting mc_* sys.modules."""
    tracked = ('mc_resources', 'mc_quality', 'mc_inspection')
    saved_modules = {name: sys.modules.get(name) for name in tracked}
    loaded = {}
    try:
        for name in tracked:
            spec = importlib.util.spec_from_file_location(name, SCRIPTS_DIR / f'{name}.py')
            assert spec is not None and spec.loader is not None
            module = importlib.util.module_from_spec(spec)
            sys.modules[name] = module
            spec.loader.exec_module(module)
            loaded[name] = module
    finally:
        for name, previous in saved_modules.items():
            if previous is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = previous
    return loaded['mc_quality'], loaded['mc_inspection']


mc_quality, mc_inspection = _load_source_modules()


def _base_document(sections, data_sources=None):
    return {
        'id': 'edd-quality-demo',
        'schemaVersion': '6.146',
        'layout': 'report',
        'dataSources': data_sources or {},
        'sections': sections,
    }


class DqeEquivalenceTest(unittest.TestCase):
    def test_shuffled_unordered_arrays_and_noise_are_equivalent(self):
        expected = {
            'dsl_list': [{
                'output_dims': ['区域', '月份'],
                'output_metrics': ['营收', '利润'],
                'filter': {
                    'dims': [
                        {'dim_name': '渠道', 'operator': 'IN', 'dim_value_list': ['线上', '线下']},
                        {'dim_name': '区域', 'operator': 'in', 'dim_value_list': ['华北', '华东']},
                    ],
                    'metrics': [],
                    'time': {
                        'start_time': '2026/01/01',
                        'end_time': '2026/08/31',
                        'is_aggregate': False,
                        'note': '   ',
                    },
                },
                'order': {
                    'order_by': [{'field': '营收', 'direction': 'DESC'}],
                    'limit': 20,
                    'offset': 0,
                },
            }],
        }
        actual = {
            'dsl_list': [{
                'output_dims': ['月份', ' 区域 '],
                'output_metrics': ['利润', '营收'],
                'filter': {
                    'dims': [
                        {'dim_name': '区域', 'operator': 'in', 'dim_value_list': ['华东', '华北']},
                        {'dim_name': '渠道', 'operator': 'in', 'dim_value_list': ['线下', '线上']},
                    ],
                    'time': {
                        'end_time': '2026-08-31 ',
                        'is_aggregate': False,
                        'start_time': ' 2026-01-01',
                        'emptyField': None,
                    },
                },
                'order': {
                    'limit': 20,
                    'order_by': [{'direction': 'desc', 'field': '营收'}],
                },
            }],
        }
        result = mc_quality.compare_dqe_equivalence(expected, actual)
        self.assertTrue(result['equivalent'], result)
        self.assertEqual(result['diffs'], [])
        self.assertEqual(result['expectedCanonical'], result['actualCanonical'])
        self.assertFalse(result['expectedCanonical']['dsl_list'][0]['filter']['time']['is_aggregate'])

    def test_single_query_item_different_filter_is_not_equivalent(self):
        expected = {
            'output_dims': ['区域'],
            'output_metrics': ['营收'],
            'filter': {
                'dims': [{'dim_name': '区域', 'operator': '=', 'dim_value_list': ['华东']}],
                'metrics': [{'metric_name': '营收', 'operator': '>=', 'value': 0}],
            },
        }
        actual = {
            'output_dims': ['区域'],
            'output_metrics': ['营收'],
            'filter': {
                'dims': [{'dim_name': '区域', 'operator': '=', 'dim_value_list': ['华南']}],
                'metrics': [{'metric_name': '营收', 'operator': '>=', 'value': 0}],
            },
        }
        result = mc_quality.compare_dqe_equivalence(expected, actual)
        self.assertFalse(result['equivalent'])
        self.assertTrue(any('dim_value_list' in diff['path'] for diff in result['diffs']))

    def test_sort_order_sequence_matters(self):
        expected = {'output_dims': ['区域'], 'order': {'order_by': [{'field': '营收', 'direction': 'desc'}, {'field': '利润', 'direction': 'asc'}]}}
        actual = {'output_dims': ['区域'], 'order': {'order_by': [{'field': '利润', 'direction': 'asc'}, {'field': '营收', 'direction': 'desc'}]}}
        result = mc_quality.compare_dqe_equivalence(expected, actual)
        self.assertFalse(result['equivalent'])
        self.assertTrue(result['diffs'])


class ReportNumberVerificationTest(unittest.TestCase):
    def test_exact_and_scaled_numbers_and_dates_pass(self):
        doc = _base_document(
            sections=[{
                'id': 'summary',
                'components': [
                    {
                        'id': 'intro',
                        'type': 'text',
                        'props': {
                            'body': (
                                '1. 2026年8月（2026-08）经营概览：\n'
                                '一、华东区营收 123.5万元（原值 1,234,567 元），订单量 1.25千单，Top 3 区域表现稳定。'
                            ),
                        },
                    },
                    {
                        'id': 'ai-box',
                        'type': 'aiSummary',
                        'props': {
                            'body': '<p>第1章总结：2026Q3 营收约 <strong>1.23百万</strong>，利润 350,000 元。</p>',
                        },
                    },
                    {
                        'id': 'dynamic-ai',
                        'type': 'aiSummary',
                        'props': {'promptTemplate': '请根据本期数据生成 3 条摘要'},
                    },
                ],
            }],
            data_sources={
                'sales': {
                    'fields': {
                        'revenue': {'type': 'money', 'currency': 'CNY', 'role': 'measure'},
                        'orders': {'type': 'number', 'role': 'measure'},
                        'profit': {'type': 'money', 'currency': 'CNY', 'role': 'measure'},
                    },
                    'source': {
                        'type': 'inline',
                        'rows': [{'revenue': 1234567, 'orders': 1250, 'profit': 350000}],
                    },
                },
            },
        )
        result = mc_quality.verify_report_numbers(doc)
        self.assertEqual(result['status'], 'pass', result)
        self.assertEqual(result['issues'], [])
        self.assertEqual(result['checkedClaims'], 5)

    def test_fabricated_number_is_blocked(self):
        doc = _base_document(
            sections=[{
                'id': 'summary',
                'components': [{
                    'id': 'note',
                    'type': 'text',
                    'props': {'body': '2026年8月营收达到 980 万元。'},
                }],
            }],
            data_sources={
                'sales': {
                    'fields': {'revenue': {'type': 'money', 'currency': 'CNY', 'role': 'measure'}},
                    'source': {
                        'type': 'query',
                        'initial': {'capturedAt': '2026-08-31T00:00:00Z', 'rows': [{'revenue': 1250000}]},
                        'query': {'language': 'dqe', 'body': {'dsl_list': [{}]}},
                    },
                },
            },
        )
        result = mc_quality.verify_report_numbers(doc)
        self.assertEqual(result['status'], 'fail')
        self.assertEqual([item['code'] for item in result['issues']], ['REPORT_NUMBER_UNGROUNDED'])
        self.assertEqual(result['issues'][0]['claim'], '980 万')

    def test_unapproved_derived_percentage_blocked_and_allowed_when_approved(self):
        doc = _base_document(
            sections=[{
                'id': 'summary',
                'components': [{
                    'id': 'note',
                    'type': 'text',
                    'props': {'body': '华东营收 120万，同比增长 20%。'},
                }],
            }],
            data_sources={
                'sales': {
                    'fields': {'revenue': {'type': 'money', 'currency': 'CNY', 'role': 'measure'}},
                    'source': {'type': 'inline', 'rows': [{'revenue': 1200000}, {'revenue': 1000000}]},
                },
            },
        )
        blocked = mc_quality.verify_report_numbers(doc, allow_derived_percentages=False)
        self.assertEqual(blocked['status'], 'fail')
        self.assertEqual([item['code'] for item in blocked['issues']], ['UNAPPROVED_DERIVED_PERCENTAGE'])

        allowed = mc_quality.verify_report_numbers(doc, allow_derived_percentages=True)
        self.assertEqual(allowed['status'], 'pass', allowed)
        self.assertEqual(allowed['issues'], [])

    def test_percent_evidence_field_grounds_real_ratio_and_catches_fabricated_ratio(self):
        doc = _base_document(
            sections=[{
                'id': 'summary',
                'components': [{
                    'id': 'note',
                    'type': 'text',
                    'props': {'body': '毛利率为 15.2%，转化率为 88.8%。'},
                }],
            }],
            data_sources={
                'kpi': {
                    'fields': {
                        'gross_margin': {'type': 'number', 'role': 'measure', 'unit': '%'},
                    },
                    'source': {'type': 'inline', 'rows': [{'gross_margin': 0.1524}]},
                },
            },
        )
        result = mc_quality.verify_report_numbers(doc, allow_derived_percentages=False)
        self.assertEqual(result['status'], 'fail')
        self.assertEqual([item['code'] for item in result['issues']], ['REPORT_NUMBER_UNGROUNDED'])
        self.assertEqual(result['issues'][0]['claim'], '88.8%')


class ComponentPresentationTest(unittest.TestCase):
    def test_series_scale_disparity_detected_and_dual_axis_exempted(self):
        rows = {'trend': [{'month': '2026-07', 'revenue': 5000000, 'margin': 25}, {'month': '2026-08', 'revenue': 6000000, 'margin': 28}]}
        single_axis_doc = _base_document(
            sections=[{
                'id': 'charts',
                'components': [{
                    'id': 'trend-line',
                    'type': 'lineChart',
                    'data': {'main': 'trend'},
                    'props': {'xField': 'month', 'series': [{'field': 'revenue'}, {'field': 'margin'}]},
                }],
            }],
        )
        gap_res = mc_quality.inspect_component_presentation(single_axis_doc, rows)
        self.assertEqual(gap_res['status'], 'gap')
        self.assertEqual([g['code'] for g in gap_res['gaps']], ['SERIES_SCALE_DISPARITY'])

        dual_axis_doc = _base_document(
            sections=[{
                'id': 'charts',
                'components': [{
                    'id': 'trend-bar',
                    'type': 'barChart',
                    'data': {'main': 'trend'},
                    'props': {
                        'categoryField': 'month',
                        'dualAxis': True,
                        'series': [
                            {'field': 'revenue', 'axis': 'primary'},
                            {'field': 'margin', 'axis': 'secondary'},
                        ],
                    },
                }],
            }],
        )
        pass_res = mc_quality.inspect_component_presentation(dual_axis_doc, rows)
        self.assertEqual(pass_res['status'], 'pass', pass_res)

    def test_pie_chart_too_many_categories_and_negative_values_detected(self):
        many_rows = {'cats': [{'cat': f'C{i}', 'val': 10} for i in range(13)]}
        pie_doc = _base_document(
            sections=[{
                'id': 'dist',
                'components': [{
                    'id': 'share-pie',
                    'type': 'pieChart',
                    'data': {'main': 'cats'},
                    'props': {'categoryField': 'cat', 'valueField': 'val'},
                }],
            }],
        )
        too_many = mc_quality.inspect_component_presentation(pie_doc, many_rows)
        self.assertEqual(too_many['status'], 'gap')
        self.assertEqual(too_many['gaps'][0]['code'], 'PIE_DATA_MISMATCH')
        self.assertEqual(too_many['gaps'][0]['reason'], 'too_many_categories')

        negative_rows = {'cats': [{'cat': 'A', 'val': 100}, {'cat': 'B', 'val': -20}]}
        neg_res = mc_quality.inspect_component_presentation(pie_doc, negative_rows)
        self.assertEqual(neg_res['status'], 'gap')
        self.assertEqual(neg_res['gaps'][0]['code'], 'PIE_DATA_MISMATCH')
        self.assertEqual(neg_res['gaps'][0]['reason'], 'negative_value')

    def test_empty_section_and_field_format_conflict_detected(self):
        doc = _base_document(
            sections=[
                {'id': 'empty-sec', 'components': []},
                {
                    'id': 'detail',
                    'components': [{
                        'id': 'tbl',
                        'type': 'table',
                        'data': {'main': 'sales'},
                        'props': {
                            'columns': [
                                {'field': {'data': 'main', 'field': 'revenue', 'format': 'percent-2'}},
                            ],
                        },
                    }],
                },
            ],
            data_sources={
                'sales': {
                    'fields': {
                        'revenue': {'type': 'money', 'currency': 'CNY', 'role': 'measure'},
                    },
                    'source': {'type': 'inline', 'rows': [{'revenue': 10000}]},
                },
            },
        )
        result = mc_quality.inspect_component_presentation(doc)
        self.assertEqual(result['status'], 'gap')
        codes = {gap['code'] for gap in result['gaps']}
        self.assertEqual(codes, {'EMPTY_SECTION_GAP', 'FIELD_FORMAT_CONFLICT'})

    def test_masks_chinese_month_ranges_and_checks_layout_component_compatibility(self):
        report_doc = _base_document(
            sections=[{
                'id': 'trend',
                'components': [{
                    'id': 'note',
                    'type': 'text',
                    'props': {'body': '2026年6至8月，请求量由 900 次升至 1200 次，2025至2026年整体平稳。'},
                }],
            }],
            data_sources={
                'trend': {
                    'fields': {'requests': {'type': 'number', 'role': 'measure'}},
                    'source': {'type': 'inline', 'rows': [{'requests': 900}, {'requests': 1200}]},
                },
            },
        )
        num_res = mc_quality.verify_report_numbers(report_doc)
        self.assertEqual(num_res['status'], 'pass', num_res)

        bad_dashboard = _base_document(
            sections=[{
                'id': 's1',
                'components': [{'id': 'sum', 'type': 'aiSummary', 'props': {'body': '仅报表支持'}}],
            }],
        )
        bad_dashboard['layout'] = 'dashboard'
        dash_res = mc_quality.inspect_component_presentation(bad_dashboard)
        self.assertEqual(dash_res['status'], 'gap')
        self.assertEqual(dash_res['gaps'][0]['code'], 'LAYOUT_COMPONENT_MISMATCH')

        bad_report = _base_document(
            sections=[{
                'id': 's1',
                'components': [{'id': 'hdr', 'type': 'iocHeader', 'props': {'title': 'IOC'}}],
            }],
        )
        rep_res = mc_quality.inspect_component_presentation(bad_report)
        self.assertEqual(rep_res['status'], 'gap')
        self.assertEqual(rep_res['gaps'][0]['code'], 'LAYOUT_COMPONENT_MISMATCH')


class InspectAssemblyQualityIntegrationTest(unittest.TestCase):
    def _spec(self):
        return {
            'formatVersion': 1,
            'contentSha256': 'stub-sha',
            'requirements': [],
            'bindings': [],
        }

    def _stub_schema(self):
        return {'readable': True, 'components': [], 'fieldUses': []}

    def test_default_behavior_backward_compatible_and_quality_opt_in_merges_gaps(self):
        doc = _base_document(
            sections=[{
                'id': 'summary',
                'components': [
                    {'id': 'note', 'type': 'text', 'props': {'body': '营收 999万，增长 15%。'}},
                ],
            }],
            data_sources={
                'sales': {
                    'fields': {'revenue': {'type': 'money', 'currency': 'CNY', 'role': 'measure'}},
                    'source': {'type': 'inline', 'rows': [{'revenue': 500000}]},
                },
            },
        )
        manifest = {'contentSha256': 'stub-sha'}
        with (
            mock.patch.object(mc_inspection, 'verify_package', return_value=(Path('.'), manifest)),
            mock.patch.object(mc_inspection, 'inspect_schema', return_value=self._stub_schema()),
        ):
            default_res = mc_inspection.inspect_assembly(doc, self._spec())
            self.assertEqual(default_res['status'], 'ok')
            self.assertEqual(default_res['gaps'], [])
            self.assertNotIn('quality', default_res)
            self.assertNotIn('report-number-grounding', default_res['coverage'])

            quality_res = mc_inspection.inspect_assembly(doc, self._spec(), check_quality=True)
            self.assertEqual(quality_res['status'], 'gap')
            self.assertIn('quality', quality_res)
            self.assertEqual(quality_res['quality']['status'], 'gap')
            codes = {gap['code'] for gap in quality_res['gaps']}
            self.assertEqual(codes, {'REPORT_NUMBER_UNGROUNDED', 'UNAPPROVED_DERIVED_PERCENTAGE'})
            self.assertIn('report-number-grounding', quality_res['coverage'])
            self.assertIn('component-presentation-rules', quality_res['coverage'])

            passing_res = mc_inspection.inspect_assembly(
                doc,
                self._spec(),
                evidence_rows={'sales': [{'revenue': 9990000}]},
                allow_derived_percentages=True,
            )
            self.assertEqual(passing_res['status'], 'ok', passing_res)
            self.assertEqual(passing_res['quality']['status'], 'ok')
            self.assertEqual(passing_res['gaps'], [])


if __name__ == '__main__':
    unittest.main()
