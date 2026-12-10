"""Evidence gates, not synthetic model-success tests."""
import importlib.util
import json
from pathlib import Path
import tempfile
import sys
from types import SimpleNamespace
import unittest
import asyncio
from unittest.mock import patch

EVALS=Path(__file__).resolve().parents[1]/'model-evals'
spec=importlib.util.spec_from_file_location('eval_evidence', EVALS/'eval_evidence.py')
evidence=importlib.util.module_from_spec(spec);spec.loader.exec_module(evidence)
sys.modules[spec.name]=evidence
spec=importlib.util.spec_from_file_location('model_eval_preflight', EVALS/'preflight.py')
preflight=importlib.util.module_from_spec(spec);spec.loader.exec_module(preflight)


class ModelEvalHarnessTest(unittest.TestCase):
    def platform_definitions(self):
        definitions=[SimpleNamespace(name=name,inputSchema={'properties':{'context_ref':{'type':'string'}},'required':['context_ref']})
                     for name in preflight.UNIFIED_TOOLS]
        edit = next(t for t in definitions if t.name == 'edit_page')
        edit.inputSchema['properties'].update(page_id={'type':'string'}, expected_version={'type':'integer'})
        edit.inputSchema['required'].extend(['page_id', 'expected_version'])
        return definitions

    def test_nested_serialized_page_and_rows_rejected(self):
        for value in [{'rows':[]},{'schemaVersion':'6.5','dataSources':{},'sections':[]},{'artifactEnvelope':None}]:
            with self.assertRaises(ValueError):evidence.audit_messages([{'content':json.dumps(value)}])
        evidence.audit_messages({'targetConfig':{'columns':[{'field':'region','width':150}]}})

    def test_credential_never_enters_model_channel(self):
        with self.assertRaises(ValueError):evidence.audit_messages({'content':'sentinel-key'},'sentinel-key')

    def test_unknown_production_tool_fails_closed(self):
        tools=[SimpleNamespace(name='edit_page')]
        for allowlist in [None,[],['save_page'],['edit_page','edit_page']]:
            with self.assertRaises(ValueError):evidence.select_tools(tools,'production',allowlist)
        self.assertEqual(evidence.select_tools(tools,'production',['edit_page']),tools)
        self.assertEqual(evidence.select_tools(tools,'diagnostic',None),tools)

    def test_missing_checks_never_pass(self):
        self.assertEqual(evidence.status({}),'inconclusive')
        self.assertEqual(evidence.status({'x':{'status':'blocked'},'y':{'status':'pass'}}),'blocked')
        self.assertEqual(evidence.status({'x':{'status':'fail'},'y':{'status':'blocked'}}),'fail')

    def test_hash_audit_detects_missing_and_modified_evidence(self):
        with tempfile.TemporaryDirectory() as t:
            folder=Path(t);p=folder/'raw.json';p.write_text('{}')
            digest=evidence.sha(p);self.assertEqual(evidence.verify_hashes(folder,{'raw.json':digest}),[])
            p.write_text('[]');self.assertEqual(evidence.verify_hashes(folder,{'raw.json':digest}),['raw.json'])
            self.assertEqual(evidence.verify_hashes(folder,{'missing.json':digest}),['missing.json'])

    def test_missing_model_trace_and_stale_review_cannot_pass(self):
        with tempfile.TemporaryDirectory() as t:
            folder=Path(t);(folder/'result.json').write_text(json.dumps({'turns':[],'repeat':1}))
            case={'id':'readonly','turns':['Explain'],'expected':{'noTools':True}}
            result=evidence.score(case,folder,{'resultSha256':'stale','reviewer':'tester','reason':'looks fine','status':'pass'})
            self.assertEqual(result['status'],'inconclusive')
            self.assertEqual(result['checks']['semanticReview']['status'],'inconclusive')

    def test_discovery_misuse_overrides_a_positive_review(self):
        with tempfile.TemporaryDirectory() as t:
            folder=Path(t);p=folder/'result.json'
            p.write_text(json.dumps({'turns':[{'calls':[{'model':'actual','tools':[{'name':'discover_data_context'}]}]}],'repeat':1}))
            case={'id':'edit','turns':['Edit title'],'expected':{'noDiscovery':True}}
            review={'resultSha256':evidence.sha(p),'reviewer':'tester','reason':'answer checked','status':'pass'}
            self.assertEqual(evidence.score(case,folder,review)['status'],'fail')

    def test_suite_is_nine_cases_three_per_cohort_three_repeats(self):
        suite=json.loads((EVALS/'unified-authoring.cases.json').read_text())
        self.assertEqual(suite['repetitions'],3)
        self.assertEqual(len({c['id'] for c in suite['cases']}),9)
        for cohort in ['original-misuse','positive','heldout']:
            self.assertEqual(sum(c['cohort']==cohort for c in suite['cases']),3)

    def test_readonly_does_not_load_edit_or_layout_workflow(self):
        case={'workflow':None,'expected':{}}
        paths=evidence.injection_paths(Path('/repo'),case,'unified')
        self.assertEqual([p.name for p in paths],['SKILL.md','tools.md'])

    def test_preflight_surface_selects_module_without_legacy_fallback(self):
        root=Path('/repo')
        legacy=preflight.client_configuration(root)['mcpServers']['content']
        unified=preflight.client_configuration(root,'unified-content')['mcpServers']['content']
        self.assertEqual(legacy['args'],['-m','metriccanvas_authoring.entrypoints.compat.content_server'])
        self.assertEqual(unified['args'],['-m','metriccanvas_authoring.platform_server'])
        self.assertNotIn('METRICCANVAS_CONTENT_BASELINES_DIR',unified['env'])
        with self.assertRaises(KeyError):preflight.client_configuration(root,'unknown')

    def test_s2_tool_listing_never_marks_runner_or_latest_ready(self):
        definitions=self.platform_definitions()
        result=preflight.surface_evidence('unified-content',definitions)
        self.assertEqual(result['introspection']['status'],'pass')
        self.assertEqual(result['modelRunner']['status'],'blocked')
        self.assertEqual(result['trustedCurrentTurn']['status'],'blocked')
        self.assertTrue(result['latest'].startswith('blocked'))
        self.assertTrue(result['writeReadiness'].startswith('blocked'))
        self.assertEqual(result['expectedServerName'],'metriccanvas-platform-content')

    def test_s2_rejects_legacy_token_and_missing_current_context(self):
        definitions=self.platform_definitions()
        for legacy_key in ['baseline_token','source_token','actor_id','auth_token']:
            definitions[0].inputSchema['properties'][legacy_key]={'type':'string'}
            self.assertEqual(preflight.surface_evidence('unified-content',definitions)['introspection']['status'],'fail')
            del definitions[0].inputSchema['properties'][legacy_key]
        definitions[0].inputSchema['required']=[]
        self.assertEqual(preflight.surface_evidence('unified-content',definitions)['introspection']['status'],'fail')

    def test_s2_requires_edit_page_identity_and_work_version(self):
        for key in ['page_id', 'expected_version']:
            definitions=self.platform_definitions()
            edit=next(t for t in definitions if t.name == 'edit_page')
            edit.inputSchema['required'].remove(key)
            self.assertEqual(preflight.surface_evidence('unified-content',definitions)['introspection']['status'],'fail')

    def test_s2_requires_exact_five_tool_set(self):
        definitions=[SimpleNamespace(name=name,inputSchema={}) for name in preflight.LEGACY_TOOLS]
        self.assertEqual(preflight.surface_evidence('legacy-content',definitions)['introspection']['status'],'pass')
        self.assertEqual(preflight.surface_evidence('unified-content',definitions)['introspection']['status'],'fail')

    def test_legacy_runner_rejects_s2_or_ambiguous_skill_metadata(self):
        with tempfile.TemporaryDirectory() as t:
            path=Path(t)/'SKILL.md'
            for server,tool in [('metriccanvas-platform-content','edit_page'),('metriccanvas-content','read_page_context')]:
                path.write_text(f'---\nallowed-tools:\n  - {tool}\nmetadata:\n  mcp_servers:\n    - {server}\n---\n')
                self.assertEqual(evidence.legacy_runner_protocol(path)['status'],'blocked')
            path.write_text('---\nmetadata: {}\n---\n')
            self.assertEqual(evidence.legacy_runner_protocol(path)['status'],'blocked')

    def test_legacy_runner_accepts_s1_skill_metadata(self):
        with tempfile.TemporaryDirectory() as t:
            path=Path(t)/'SKILL.md'
            path.write_text('---\nname: metriccanvas-platform-authoring\nallowed-tools:\n  - edit_page\nmetadata:\n  mcp_servers:\n    - metriccanvas-content\n---\n')
            self.assertEqual(evidence.legacy_runner_protocol(path)['status'],'pass')
            self.assertEqual(evidence.legacy_runner_protocol(path)['skillSha256'],evidence.sha(path))

    @unittest.skipUnless(importlib.util.find_spec('fastmcp'), 'Requires existing authoring Python environment')
    def test_s2_gate_precedes_config_stdio_and_http(self):
        with patch.dict(sys.modules, {'eval_evidence':evidence}):
            spec=importlib.util.spec_from_file_location('model_eval_runner_gate', EVALS/'run_local.py')
            runner=importlib.util.module_from_spec(spec);spec.loader.exec_module(runner)
        with tempfile.TemporaryDirectory() as t:
            root=Path(t)
            skill=root/'metriccanvas-authoring/skill/metriccanvas-platform-authoring/SKILL.md'
            skill.parent.mkdir(parents=True)
            skill.write_text('---\nallowed-tools:\n  - read_page_context\nmetadata:\n  mcp_servers:\n    - metriccanvas-platform-content\n---\n')
            argv=['runner','--config','/unused','--output',str(root/'raw'),'--arm','unified','--profile','diagnostic']
            with patch.object(runner,'ROOT',root), patch.object(sys,'argv',argv), patch.object(runner,'config') as config, patch.object(runner,'Client') as stdio, patch.object(runner.httpx,'AsyncClient') as http:
                with self.assertRaises(SystemExit) as error:asyncio.run(runner.main())
                self.assertEqual(error.exception.code,2)
                config.assert_not_called();stdio.assert_not_called();http.assert_not_called()
            result=json.loads((root/'raw/manifest.json').read_text())
            self.assertEqual(result['reason'],'UNSUPPORTED_SKILL_PROTOCOL')
            self.assertEqual(result['modelRequests'],0)

    def test_original_fourteen_records_retained(self):
        raw=json.loads((EVALS/'history/first-round.results.json').read_text())
        self.assertEqual(raw['counts'],{'blocked':5,'pass':6,'fail':3})
        self.assertEqual(len(raw['results']),14)


class EddScorecardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        spec_edd = importlib.util.spec_from_file_location('edd_scorecard', EVALS / 'edd_scorecard.py')
        cls.edd = importlib.util.module_from_spec(spec_edd)
        spec_edd.loader.exec_module(cls.edd)
        sys.modules['edd_scorecard'] = cls.edd

    def test_failure_taxonomy_frozen_and_quality_codes_mapped(self):
        expected_tags = (
            'discovery_miss', 'missed_clarification', 'over_clarification',
            'dqe_semantic_drift', 'number_hallucination', 'component_mismatch',
            'schema_or_assembly_error', 'edit_scope_leak', 'context_drift',
            'tool_loop_or_budget', 'render_or_reopen_defect', 'security_boundary_breach',
        )
        self.assertEqual(self.edd.FAILURE_TAXONOMY, expected_tags)
        self.assertEqual(len(self.edd.FAILURE_TAXONOMY), 12)
        quality_report = {
            'issues': [
                'UNAPPROVED_DERIVED_PERCENTAGE',
                {'code': 'REPORT_NUMBER_UNGROUNDED'},
                {'rule': 'SERIES_SCALE_DISPARITY'},
                {'ruleId': 'PIE_DATA_MISMATCH'},
                {'type': 'FIELD_FORMAT_CONFLICT'},
            ]
        }
        tags = self.edd.extract_failure_tags({'status': 'fail', 'issues': []}, quality_report=quality_report)
        self.assertEqual(tags, ['number_hallucination', 'component_mismatch'])

    def test_optional_quality_hook_absent_and_present(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / 'missing_mc_quality.py'
            self.assertIsNone(self.edd.run_optional_quality_check({'id': 'p'}, {}, quality_module_path=missing))
            hook = Path(tmp) / 'mc_quality.py'
            hook.write_text(
                'def check_page_quality(doc, rows):\n'
                '    return {"available": True, "issues": ["REPORT_NUMBER_UNGROUNDED", "SERIES_SCALE_DISPARITY"]}\n'
            )
            report = self.edd.run_optional_quality_check({'id': 'p'}, {}, quality_module_path=hook)
            self.assertEqual(report['issues'], ['REPORT_NUMBER_UNGROUNDED', 'SERIES_SCALE_DISPARITY'])
            tags = self.edd.extract_failure_tags({'status': 'fail', 'issues': []}, quality_report=report)
            self.assertEqual(tags, ['number_hallucination', 'component_mismatch'])

    def test_compute_pass_metrics_tracks_pass_at_1_pass_all_k_and_flaky(self):
        runs_by_case = {
            'stable-pass': [{'passed': True}, {'passed': True}, {'passed': True}],
            'flaky-case': [{'passed': True}, {'passed': False}, {'passed': True}],
            'always-fail': [{'passed': False}, {'passed': False}, {'passed': False}],
        }
        metrics = self.edd.compute_pass_metrics(runs_by_case)
        self.assertEqual(metrics['repeats'], 3)
        self.assertEqual(metrics['caseCount'], 3)
        self.assertEqual(metrics['totalRuns'], 9)
        self.assertEqual(metrics['passedRuns'], 5)
        self.assertAlmostEqual(metrics['passAt1'], round(5 / 9, 4))
        self.assertAlmostEqual(metrics['passAllK'], round(1 / 3, 4))
        self.assertEqual(metrics['flakyCases'], ['flaky-case'])
        self.assertTrue(metrics['byCase']['flaky-case']['flaky'])
        self.assertEqual(metrics['byCase']['stable-pass']['passAllK'], 1.0)
        self.assertEqual(metrics['byCase']['flaky-case']['passAllK'], 0.0)

    def test_maturity_levels_and_blockers(self):
        failing = [
            {'id': 'c1', 'layer': 'foundation', 'componentStage': 'execution', 'passed': False, 'status': 'fail', 'issues': ['INVALID_OR_MISSING_DOCUMENT']},
            {'id': 'c2', 'layer': 'endToEnd', 'componentStage': 'assembly', 'passed': True, 'status': 'pass', 'issues': []},
        ]
        card_below = self.edd.build_edd_scorecard(failing, repeats=1)
        self.assertEqual(card_below['maturityLevel'], 'below_standard')
        self.assertEqual(card_below['nextMaturityLevel'], 'standard')
        self.assertTrue(card_below['blockers'])
        self.assertEqual(card_below['failureTaxonomy']['schema_or_assembly_error'], 1)

        passing_single = [
            {'id': 'c1', 'layer': 'foundation', 'componentStage': 'execution', 'passed': True, 'status': 'pass', 'issues': []},
            {'id': 'c2', 'layer': 'endToEnd', 'componentStage': 'assembly', 'passed': True, 'status': 'pass', 'issues': []},
        ]
        card_standard = self.edd.build_edd_scorecard(passing_single, repeats=1)
        self.assertEqual(card_standard['maturityLevel'], 'standard')
        self.assertEqual(card_standard['nextMaturityLevel'], 'industrial')
        self.assertTrue(any('repeats >= 3' in b for b in card_standard['blockers']))

        passing_three = [
            {'id': cid, 'layer': layer, 'componentStage': stage, 'passed': True, 'status': 'pass', 'issues': []}
            for _ in range(3)
            for cid, layer, stage in [('c1', 'foundation', 'execution'), ('c2', 'component', 'recall'), ('c3', 'endToEnd', 'assembly')]
        ]
        card_industrial = self.edd.build_edd_scorecard(passing_three, repeats=3)
        self.assertEqual(card_industrial['maturityLevel'], 'industrial')
        self.assertEqual(card_industrial['nextMaturityLevel'], 'research')
        self.assertEqual(set(card_industrial['layers']), {'foundation', 'component', 'endToEnd'})
        self.assertEqual(set(card_industrial['layers']['component']['stages']), {'recall', 'planning', 'execution', 'assembly'})
        self.assertEqual(set(card_industrial['dimensions']), {'analysisAndInsights', 'visualizationPresentation', 'stabilityRobustness'})

        card_research = self.edd.build_edd_scorecard(
            passing_three,
            repeats=3,
            layer_summaries={
                'softRubric': {'analysisAndInsights': 0.9, 'visualizationPresentation': 0.88},
                'deepReportVerified': True,
                'longChainPassAllK': 0.9,
            },
        )
        self.assertEqual(card_research['maturityLevel'], 'research')
        self.assertIsNone(card_research['nextMaturityLevel'])
        self.assertEqual(card_research['blockers'], [])

    def test_compare_scorecards_detects_regression_and_efficiency_medians(self):
        baseline_cases = [
            {'id': 'c1', 'passed': True, 'status': 'pass', 'issues': [], 'modelRequests': 4, 'toolCalls': 5, 'totalTokens': 1000, 'seconds': 2.0},
            {'id': 'c2', 'passed': True, 'status': 'pass', 'issues': [], 'modelRequests': 6, 'toolCalls': 7, 'totalTokens': 1400, 'seconds': 4.0},
        ]
        candidate_cases = [
            {'id': 'c1', 'passed': True, 'status': 'pass', 'issues': [], 'modelRequests': 3, 'toolCalls': 5, 'totalTokens': 900, 'seconds': 1.5},
            {'id': 'c2', 'passed': False, 'status': 'fail', 'issues': ['UNAPPROVED_DERIVED_PERCENTAGE'], 'modelRequests': 5, 'toolCalls': 9, 'totalTokens': 1700, 'seconds': 4.5},
        ]
        base_report = {'passed': True, 'cases': baseline_cases, 'eddScorecard': self.edd.build_edd_scorecard(baseline_cases, repeats=1)}
        cand_report = {'passed': False, 'cases': candidate_cases, 'eddScorecard': self.edd.build_edd_scorecard(candidate_cases, repeats=1)}

        diff = self.edd.compare_scorecards(base_report, cand_report)
        self.assertTrue(diff['regressed'])
        self.assertLess(diff['dimensionDeltas']['analysisAndInsights']['delta'], 0)
        self.assertLess(diff['passMetricsDelta']['passAt1']['delta'], 0)
        self.assertEqual(diff['failureTaxonomyDelta']['added'], {'number_hallucination': 1})
        self.assertEqual(diff['efficiencyMedians']['modelRequests']['baseline'], 5.0)
        self.assertEqual(diff['efficiencyMedians']['modelRequests']['candidate'], 4.0)
        self.assertEqual(diff['efficiencyMedians']['toolCalls']['delta'], 1.0)
        self.assertIn('[EDD Compare] status=REGRESSED', self.edd.format_comparison_brief(diff))

        self_diff = self.edd.compare_scorecards(base_report, base_report)
        self.assertFalse(self_diff['regressed'])
        self.assertEqual(self_diff['failureTaxonomyDelta']['added'], {})

    def test_edd_smoke_suite_structure_and_discovery_component_summary(self):
        smoke = json.loads((EVALS / 'edd-smoke.cases.json').read_text())
        self.assertEqual(smoke['tier'], 'smoke')
        ids = [case['id'] for case in smoke['cases']]
        self.assertEqual(len(ids), 18)
        for core_id in ('create-report', 'create-dashboard', 'create-complex-report', 'edit-report', 'edit-dashboard', 'edit-add-data'):
            self.assertIn(core_id, ids)
        for edd_id in (
            'clarify-ambiguous-metric',
            'create-no-derived-percentage',
            'create-scale-split-chart',
            'create-text-number-grounding',
            'edit-config-zero-leak',
            'guard-security-boundary',
            'create-complex-dashboard',
            'create-dashboard-scale-split',
            'edit-dashboard-add-data',
            'create-multiline-series-report',
            'create-kpi-overview-dashboard',
            'create-table-restraint-report',
        ):
            self.assertIn(edd_id, ids)
        self.assertGreaterEqual(sum(case.get('layout') == 'report' for case in smoke['cases']), 6)
        self.assertGreaterEqual(sum(case.get('layout') == 'dashboard' for case in smoke['cases']), 6)
        for case in smoke['cases']:
            self.assertIn(case['layer'], {'foundation', 'component', 'endToEnd'})
            self.assertEqual(set(case['dimensions']), {'analysisAndInsights', 'visualizationPresentation', 'stabilityRobustness'})

        layout_card = self.edd.build_edd_scorecard([
            {'id': 'r1', 'layout': 'report', 'layer': 'foundation', 'passed': True, 'status': 'pass', 'issues': []},
            {'id': 'd1', 'layout': 'dashboard', 'layer': 'foundation', 'passed': False, 'status': 'fail', 'issues': ['LAYOUT_COMPONENT_MISMATCH']},
        ])
        self.assertEqual(layout_card['byLayout']['report']['passAt1'], 1.0)
        self.assertEqual(layout_card['byLayout']['dashboard']['passAt1'], 0.0)
        self.assertEqual(layout_card['failureTaxonomy']['component_mismatch'], 1)

        spec_disc = importlib.util.spec_from_file_location('run_discovery_smoke', EVALS / 'run_discovery_smoke.py')
        disc = importlib.util.module_from_spec(spec_disc)
        spec_disc.loader.exec_module(disc)
        explicit_value = {
            'matches': [{'kind': 'metric', 'metricRef': 'm1', 'name': 'Tokens请求量'}],
            'discovery': {'requirements': [{'expression': 'Tokens请求量', 'status': 'resolved', 'selectedRef': 'm1', 'candidateRefs': ['m1']}]},
        }
        ambiguous_value = {
            'matches': [
                {'kind': 'metric', 'metricRef': 'm2', 'name': '支付金额'},
                {'kind': 'metric', 'metricRef': 'm3', 'name': '净实收金额'},
            ],
            'discovery': {'requirements': [{'expression': '销售额', 'status': 'needs_choice', 'candidateRefs': ['m2', 'm3']}]},
            'interactionEnvelope': {'kind': 'metriccanvas.discovery-review'},
        }
        m1 = disc.evaluate_discovery_case_metrics(disc.CASES[0], explicit_value, [])
        m2 = disc.evaluate_discovery_case_metrics(disc.CASES[1], ambiguous_value, [])
        summary = disc.build_discovery_component_summary([
            {'id': disc.CASES[0]['id'], 'status': 'pass', 'issues': [], 'recallMetrics': m1, 'failureTags': m1['failureTags']},
            {'id': disc.CASES[1]['id'], 'status': 'pass', 'issues': [], 'recallMetrics': m2, 'failureTags': m2['failureTags']},
        ])
        self.assertEqual(summary['precision'], 1.0)
        self.assertEqual(summary['recall'], 1.0)
        self.assertEqual(summary['clarificationAccuracy'], 1.0)
        self.assertEqual(summary['failureTags'], [])

    @unittest.skipUnless(importlib.util.find_spec('fastmcp'), 'Requires existing authoring Python environment')
    def test_run_platform_v2_scripted_repeats_and_compare(self):
        if str(EVALS) not in sys.path:
            sys.path.insert(0, str(EVALS))
        import run_platform_v2 as runner

        async def _fake_single_pass(output: Path, *, suite_path: Path, scripted: bool, case_ids, tolerance_probe: bool, metadata_partial_probe: bool, evidence_probe, tier: str):
            output.mkdir(parents=True, exist_ok=False)
            results = [
                {
                    'id': 'create-report', 'workflow': 'create', 'layer': 'foundation',
                    'componentStage': 'execution', 'passed': True, 'status': 'pass',
                    'issues': [], 'failureTags': [], 'toolCalls': 5, 'modelRequests': 0,
                    'totalTokens': 0, 'seconds': 0.1,
                    'dimensionChecks': self.edd.map_case_dimensions({'passed': True, 'status': 'pass'}, []),
                },
                {
                    'id': 'edit-report', 'workflow': 'edit', 'layer': 'foundation',
                    'componentStage': 'assembly', 'passed': True, 'status': 'pass',
                    'issues': [], 'failureTags': [], 'toolCalls': 3, 'modelRequests': 0,
                    'totalTokens': 0, 'seconds': 0.1,
                    'dimensionChecks': self.edd.map_case_dimensions({'passed': True, 'status': 'pass'}, []),
                },
            ]
            report = {
                'evidenceKind': 'deterministic-main-flow', 'model': 'scripted-no-model',
                'tier': tier, 'suiteFile': suite_path.name,
                'toleranceProbe': tolerance_probe, 'metadataPartialProbe': metadata_partial_probe,
                'evidenceProbe': evidence_probe, 'elapsedSeconds': 0.2,
                'modelCalls': 0, 'tokens': 0, 'tokenBudget': 600000,
                'requestReserve': 'not-applicable',
                'requestedCases': ['create-report', 'edit-report'],
                'executedCases': ['create-report', 'edit-report'],
                'notRun': [], 'cases': results, 'passed': True,
                'limitations': ['stubbed-single-pass'],
            }
            return runner._attach_edd_fields(report, results, repeats=1)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with patch.object(runner, '_run_single_pass', side_effect=_fake_single_pass):
                base_out = root / 'run-repeats-2'
                base_report = asyncio.run(runner.run(base_out, scripted=True, repeats=2, tier='smoke'))
                self.assertTrue(base_report['passed'])
                self.assertEqual(base_report['repeats'], 2)
                self.assertEqual(base_report['suiteFile'], 'edd-smoke.cases.json')
                self.assertTrue((base_out / 'repeat-1/report.json').is_file())
                self.assertTrue((base_out / 'repeat-2/report.json').is_file())
                self.assertEqual(base_report['repeatSummary']['passAt1'], 1.0)
                self.assertEqual(base_report['repeatSummary']['passAllK'], 1.0)
                self.assertEqual(base_report['eddScorecard']['maturityLevel'], 'standard')

                cmp_out = root / 'run-compare'
                cmp_report = asyncio.run(runner.run(
                    cmp_out, scripted=True, repeats=2, tier='smoke',
                    compare_path=base_out / 'report.json',
                ))
                self.assertIn('comparison', cmp_report)
                self.assertFalse(cmp_report['comparison']['regressed'])
                saved = json.loads((cmp_out / 'report.json').read_text())
                self.assertIn('eddScorecard', saved)
                self.assertIn('failureTaxonomy', saved)
                self.assertIn('repeatSummary', saved)
                self.assertIn('comparison', saved)


if __name__=='__main__':unittest.main()
