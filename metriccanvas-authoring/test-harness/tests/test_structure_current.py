"""Current shared structure rules; public behavior is covered by test_result_relations."""
import unittest
from authoring_fixtures import plan
from metriccanvas_authoring.pages.composition.page_structure import validate_plan, block_component, StructureError
from metriccanvas_authoring.pages.components.structure_presentation import capabilities, purpose_intent
from metriccanvas_authoring.pages.components.structure_presentation import apply_presentation


class CurrentStructureTest(unittest.TestCase):
    def test_record_list_compiles_table_toolbar(self):
        toolbar = {'search': {'fields': ['customer'], 'placeholder': '搜索客户'}, 'export': {'format': 'xlsx'}}
        component = {'type': 'table', 'props': {'columns': [{'field': 'customer'}]}}
        source = {'fields': {'customer': {'type': 'string', 'role': 'dimension', 'queryField': '客户'}}}
        result = apply_presentation({'presentation': {'kind': 'record-list', 'toolbar': toolbar}}, source, component)
        self.assertEqual(result['props']['toolbar'], toolbar)
        result['props']['toolbar']['search']['fields'].append('other')
        self.assertEqual(toolbar['search']['fields'], ['customer'])

    def test_only_current_plan_version_is_accepted(self):
        self.assertEqual(capabilities()['versions'], ['3'])
        validate_plan(plan())
        for version in ('1', '2', None, '4'):
            with self.subTest(version=version):
                value = plan(); value['version'] = version
                with self.assertRaises(StructureError) as raised:
                    validate_plan(value)
                self.assertEqual(raised.exception.code, 'STRUCTURE_PLAN_INVALID')

    def test_purpose_intent_aligns_distribution_to_proportion(self):
        self.assertEqual(purpose_intent('distribution'), 'proportion')

    def test_ranking_detail_card_smart_defaults_and_explicit_presentation(self):
        source = {
            'fields': {
                'customer': {'type': 'string', 'role': 'dimension', 'queryField': '客户名称', 'label': '客户名称'},
                'industry': {'type': 'string', 'role': 'dimension', 'queryField': '行业', 'label': '行业'},
                'tier': {'type': 'string', 'role': 'dimension', 'queryField': '等级', 'label': '等级'},
                'reason': {'type': 'string', 'role': 'dimension', 'queryField': '归因说明', 'label': '归因说明'},
                'revenue': {'type': 'money', 'role': 'measure', 'currency': 'CNY', 'queryField': '收入', 'label': '收入'},
                'mom': {'type': 'number', 'role': 'measure', 'unit': '%', 'queryField': '环比增速', 'label': '环比增速'},
            },
            'source': {
                'type': 'inline',
                'rows': [
                    {'customer': '华星科技', 'industry': '金融', 'tier': 'KA', 'reason': '核心大单落地带动流水增长', 'revenue': 8200000, 'mom': 18.4},
                ],
            },
        }
        block = {
            'id': 'top-customers',
            'type': 'data',
            'source': 'top',
            'fields': ['customer', 'industry', 'tier', 'reason', 'revenue', 'mom'],
            'title': 'TOP 增长客户归因',
            'purpose': 'ranking',
        }
        auto_built = block_component(block, {'top': source}, layout='report')
        self.assertEqual(auto_built['type'], 'rankingDetailCard')
        self.assertEqual(auto_built['props']['variant'], 'report')
        self.assertEqual(auto_built['props']['nameField'], 'customer')
        self.assertEqual(auto_built['props']['valueField'], 'revenue')
        self.assertEqual(auto_built['props']['changeField'], 'mom')
        self.assertEqual(auto_built['props']['badgeFields'], ['industry', 'tier'])
        self.assertEqual(auto_built['props']['descriptionField'], 'reason')

        explicit_block = {
            **block,
            'component': 'rankingDetailCard',
            'presentation': {
                'kind': 'ranking-detail',
                'tone': 'positive',
                'metricLabel': '月度收入',
                'badgeFields': ['行业'],
                'descriptionField': '归因说明',
            },
        }
        explicit_built = block_component(explicit_block, {'top': source}, layout='report')
        self.assertEqual(explicit_built['props']['tone'], 'positive')
        self.assertEqual(explicit_built['props']['metricLabel'], '月度收入')
        self.assertEqual(explicit_built['props']['badgeFields'], ['industry'])
        self.assertEqual(explicit_built['props']['descriptionField'], 'reason')

    def test_optional_component_selection_and_trend_rule_enforcement(self):
        trend_source = {
            'fields': {
                'month': {'type': 'string', 'role': 'dimension', 'queryField': '周期(month)', 'label': '周期'},
                'revenue': {'type': 'money', 'role': 'measure', 'currency': 'CNY', 'queryField': '收入', 'label': '收入'},
            },
            'source': {
                'type': 'inline',
                'rows': [{'month': '2026-03', 'revenue': 100}, {'month': '2026-04', 'revenue': 120}],
            },
        }
        omitted = block_component(
            {'id': 'rev-trend', 'type': 'data', 'source': 's', 'fields': ['month', 'revenue'], 'title': '月度趋势', 'purpose': 'trend'},
            {'s': trend_source},
            layout='report',
        )
        self.assertEqual(omitted['type'], 'lineChart')

        adjustments = []
        corrected = block_component(
            {'id': 'bad-trend', 'type': 'data', 'source': 's', 'component': 'pieChart', 'fields': ['month', 'revenue'], 'title': '月度趋势', 'purpose': 'trend'},
            {'s': trend_source},
            layout='report',
            adjustments=adjustments,
            block_path='/sections/0/blocks/0',
        )
        self.assertEqual(corrected['type'], 'lineChart')
        self.assertEqual(len(adjustments), 1)
        self.assertEqual(adjustments[0]['code'], 'CHART_TYPE_RULE_ENFORCED')
        self.assertEqual(adjustments[0]['from'], 'pieChart')
        self.assertEqual(adjustments[0]['to'], 'lineChart')

        share_source = {
            'fields': {
                'region': {'type': 'string', 'role': 'dimension', 'queryField': '区域', 'label': '区域'},
                'revenue': {'type': 'money', 'role': 'measure', 'currency': 'CNY', 'queryField': '收入', 'label': '收入'},
            },
            'source': {
                'type': 'inline',
                'rows': [{'region': '华东', 'revenue': 60}, {'region': '华南', 'revenue': 40}],
            },
        }
        dist = block_component(
            {'id': 'region-dist', 'type': 'data', 'source': 's', 'fields': ['region', 'revenue'], 'title': '区域占比', 'purpose': 'distribution'},
            {'s': share_source},
            layout='report',
        )
        self.assertEqual(dist['type'], 'pieChart')

    def test_text_block_forwards_semantic_html_and_variant(self):
        built = block_component(
            {
                'id': 'summary',
                'type': 'text',
                'title': '核心结论',
                'bodyFormat': 'semanticHtml',
                'variant': 'reportInline',
                'body': '<p>收入同比增长 <span class="tone-positive">+14.2%</span></p>',
                'purpose': 'explanation',
            },
            {},
            layout='report',
        )
        self.assertEqual(built['props']['bodyFormat'], 'semanticHtml')
        self.assertEqual(built['props']['variant'], 'reportInline')
        self.assertEqual(built['props']['title'], '核心结论')

    def test_time_dimension_granularity_uses_string_for_non_day(self):
        from metriccanvas_authoring.data.data_context import DataContext, SemanticDimension, SemanticMetric, SemanticSurface
        from metriccanvas_authoring.data.executable_units import derive_executable_units

        surface = SemanticSurface(
            business_domain='经营域',
            metrics_by_name={'收入': SemanticMetric(name='收入', field_type='money', unit='元', nullable=False, sensitive=False, dimensions=('周期',))},
            dimensions_by_name={'周期': SemanticDimension(name='周期', field_type='date', nullable=False, sensitive=False, values=None, granularities=('year', 'month', 'day'), is_time=True)},
        )
        ctx = DataContext(version='v1', surfaces_by_domain={'经营域': surface}, metric_entries=(), dimension_entries=(), search_candidates=())
        for granularity, expected_type, start, end in (
            ('month', 'string', '2026-01', '2026-04'),
            ('year', 'string', '2025', '2026'),
            ('day', 'date', '2026-04-01', '2026-04-30'),
        ):
            with self.subTest(granularity=granularity):
                units = derive_executable_units({
                    'question': '趋势',
                    'units': [{
                        'businessDomain': '经营域',
                        'metrics': [{'kind': 'metric', 'name': '收入'}],
                        'groupBy': ['周期'],
                        'filters': [],
                        'time': {'granularity': granularity, 'start': start, 'end': end, 'providedBy': 'user'},
                        'intent': 'trend',
                    }],
                }, ctx)
                time_field = next(f for f in units[0].fields.values() if f['role'] == 'dimension')
                self.assertEqual(time_field['type'], expected_type)
