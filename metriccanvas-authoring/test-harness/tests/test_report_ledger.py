"""Unit tests for MC-4 layered work state ledger (L0/L1/L2)."""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / 'tool'), str(ROOT / 'test-harness')]

from metriccanvas_authoring.canonical import canonical_sha256
from metriccanvas_authoring.work.authoring_turns import PreparedAuthoringTurn
from metriccanvas_authoring.work.content_ports import ContentBaselineError
from metriccanvas_authoring.work.report_ledger import (
    FORMAT_VERSION,
    LEDGER_NAMESPACE,
    ReportLedger,
    detect_scope_drift,
    project_model_summary,
)


class InMemoryStateStore:
    """In-memory CAS StateStore matching work/state.py Protocol."""

    def __init__(self) -> None:
        self._records: dict[tuple[str, str], tuple[int, dict]] = {}
        self.fail_next_cas = False

    async def read(self, namespace: str, key: str) -> tuple[int, dict | None]:
        entry = self._records.get((namespace, key))
        if entry is None:
            return 0, None
        version, value = entry
        return version, deepcopy(value)

    async def compare_and_swap(self, namespace: str, key: str, version: int, value: dict) -> bool:
        if self.fail_next_cas:
            self.fail_next_cas = False
            return False
        current = self._records.get((namespace, key))
        current_version = 0 if current is None else current[0]
        if current_version != version:
            return False
        self._records[(namespace, key)] = (version + 1, deepcopy(value))
        return True

    def inject_raw(self, namespace: str, key: str, version: int, value: dict) -> None:
        self._records[(namespace, key)] = (version, deepcopy(value))


class FakeClock:
    def __init__(self, start: float = 1700000000.0) -> None:
        self.now = start

    def __call__(self) -> float:
        current = self.now
        self.now += 1.0
        return current


def make_prepared(
    *,
    actor_id: str = 'alice',
    workspace_id: str = 'ws-1',
    page_id: str = 'report-sales-q3',
    turn_id: str = 'turn-1',
) -> PreparedAuthoringTurn:
    binding = {
        'version': '1.0',
        'contextRef': f'ctx-{turn_id}',
        'actorId': actor_id,
        'workspaceId': workspace_id,
        'requestId': f'req-{turn_id}',
        'runId': f'run-{turn_id}',
        'turnId': turn_id,
        'pageId': page_id,
        'capabilityVersion': '1.0',
        'status': 'active',
        'mode': 'new',
        'access': 'write',
        'baseRef': None,
        'documentSha256': None,
        'selectedComponentId': None,
    }
    return PreparedAuthoringTurn(binding=binding, baseline=None, document_json=None)


def base_scope() -> dict:
    return {
        'period': {'start': '2026-01-01', 'end': '2026-08-31', 'granularity': 'month'},
        'organizationScope': ['华东', '华北'],
        'businessDomains': ['sales', 'finance'],
        'confirmedDefinitions': {'营收': '含税口径', '毛利率': '毛利/营收'},
        'exclusions': ['测试账号', {'dim': 'channel', 'values': ['internal']}],
    }


class ReportLedgerTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self) -> None:
        self.store = InMemoryStateStore()
        self.clock = FakeClock()
        self.ledger = ReportLedger(self.store, clock=self.clock)
        self.prepared = make_prepared()

    async def test_l0_lock_idempotent_and_rejects_implicit_override(self) -> None:
        locked = await self.ledger.lock_global_scope(self.prepared, base_scope())
        self.assertEqual(locked['formatVersion'], FORMAT_VERSION)
        self.assertEqual(locked['ledgerVersion'], 1)
        self.assertEqual(locked['globalScope']['businessDomains'], ['finance', 'sales'])
        self.assertEqual(locked['globalScope']['organizationScope'], ['华东', '华北'])
        self.assertIsNotNone(locked['globalScope']['lockedAt'])

        expected_key = canonical_sha256(dict(self.prepared.binding))
        self.assertEqual(self.ledger.key(self.prepared), expected_key)
        stored_version, stored_record = await self.store.read(LEDGER_NAMESPACE, expected_key)
        self.assertEqual(stored_version, 1)
        self.assertEqual(stored_record['globalScope'], locked['globalScope'])

        # Equivalent scope with different list/dict ordering is idempotent.
        reordered = {
            'period': {'granularity': 'month', 'end': '2026-08-31', 'start': '2026-01-01'},
            'organizationScope': ['华北', '华东'],
            'businessDomains': ['finance', 'sales'],
            'confirmedDefinitions': {'毛利率': '毛利/营收', '营收': '含税口径'},
            'exclusions': [{'values': ['internal'], 'dim': 'channel'}, '测试账号'],
        }
        same = await self.ledger.lock_global_scope(self.prepared, reordered)
        self.assertEqual(same['ledgerVersion'], 1)
        self.assertEqual(same['globalScope']['lockedAt'], locked['globalScope']['lockedAt'])

        # Changing period without allow_override raises GLOBAL_SCOPE_LOCKED.
        changed = deepcopy(base_scope())
        changed['period'] = {'start': '2026-02-01', 'end': '2026-08-31', 'granularity': 'month'}
        with self.assertRaises(ContentBaselineError) as ctx:
            await self.ledger.lock_global_scope(self.prepared, changed)
        self.assertEqual(ctx.exception.code, 'GLOBAL_SCOPE_LOCKED')

        # Stored L0 remains untouched after rejection.
        _, current = await self.ledger.read(self.prepared)
        self.assertEqual(current['globalScope']['period']['start'], '2026-01-01')

    async def test_l0_explicit_override_updates_scope_and_timestamp(self) -> None:
        first = await self.ledger.lock_global_scope(self.prepared, base_scope())
        updated_scope = deepcopy(base_scope())
        updated_scope['organizationScope'] = '华南'
        updated_scope['exclusions'] = ['测试账号']

        second = await self.ledger.lock_global_scope(
            self.prepared,
            updated_scope,
            allow_override=True,
        )
        self.assertEqual(second['ledgerVersion'], 2)
        self.assertEqual(second['globalScope']['organizationScope'], '华南')
        self.assertEqual(second['globalScope']['exclusions'], ['测试账号'])
        self.assertGreater(second['globalScope']['lockedAt'], first['globalScope']['lockedAt'])

    async def test_l1_section_upsert_and_evidence_separation(self) -> None:
        await self.ledger.upsert_section(
            self.prepared,
            {
                'id': 'sec-overview',
                'title': '核心指标概况',
                'goal': '汇总本报告基准期营收与毛利表现',
                'status': 'planned',
                'resultRefs': ['ref-kpi', 'ref-kpi'],
                'notes': '待完成校验',
            },
        )
        await self.ledger.upsert_section(
            self.prepared,
            {
                'id': 'sec-trend',
                'title': '月度趋势与区域拆解',
                'goal': '分析月度波动与区域贡献度',
                'status': 'ready',
                'resultRefs': ['ref-trend'],
                'notes': ['已对账'],
            },
        )
        # Updating an existing section preserves section order in the plan.
        after_update = await self.ledger.upsert_section(
            self.prepared,
            {
                'id': 'sec-overview',
                'title': '核心指标概况',
                'goal': '汇总本报告基准期营收与毛利表现',
                'status': 'ready',
                'resultRefs': ['ref-kpi'],
                'notes': '已核验通过',
            },
        )
        self.assertEqual([s['id'] for s in after_update['sections']], ['sec-overview', 'sec-trend'])
        self.assertEqual(after_update['sections'][0]['status'], 'ready')
        self.assertEqual(after_update['sections'][0]['resultRefs'], ['ref-kpi'])

        # Invalid section status is rejected.
        with self.assertRaises(ContentBaselineError) as ctx:
            await self.ledger.upsert_section(
                self.prepared,
                {'id': 'sec-bad', 'title': '异常状态', 'status': 'unknown'},
            )
        self.assertEqual(ctx.exception.code, 'LEDGER_SECTION_STATUS_INVALID')

        # Register evidence: raw rows passed in summary must not leak into L1 evidenceIndex.
        rows = [{'month': f'2026-0{i}', 'revenue': i * 100} for i in range(1, 9)]
        after_evidence = await self.ledger.register_evidence(
            self.prepared,
            'ref-trend',
            {
                'sourceId': 'ds_monthly_trend',
                'rowCount': 8,
                'coverage': {'start': '2026-01', 'end': '2026-08', 'complete': True},
                'truncated': False,
                'verifiedStatus': 'verified',
                'rows': rows,  # Should be ignored by L1 allowlist
            },
            detail={'rows': rows, 'stats': {'totalRevenue': 3600}},
        )
        l1_entry = after_evidence['evidenceIndex']['ref-trend']
        self.assertEqual(
            set(l1_entry.keys()),
            {'resultRef', 'sourceId', 'rowCount', 'coverage', 'truncated', 'verifiedStatus'},
        )
        self.assertNotIn('rows', l1_entry)
        self.assertEqual(len(after_evidence['evidenceDetails']['ref-trend']['rows']), 8)

        # Updating L1 metadata without detail preserves existing L2 detail.
        after_l1_refresh = await self.ledger.register_evidence(
            self.prepared,
            'ref-trend',
            {
                'sourceId': 'ds_monthly_trend',
                'rowCount': 8,
                'coverage': {'start': '2026-01', 'end': '2026-08', 'complete': True},
                'truncated': False,
                'verifiedStatus': 'partial',
            },
        )
        self.assertEqual(after_l1_refresh['evidenceIndex']['ref-trend']['verifiedStatus'], 'partial')
        self.assertEqual(len(after_l1_refresh['evidenceDetails']['ref-trend']['rows']), 8)

    async def test_l2_on_demand_projection_and_explicit_truncation(self) -> None:
        await self.ledger.lock_global_scope(self.prepared, base_scope())
        await self.ledger.upsert_section(
            self.prepared,
            {
                'id': 'sec-overview',
                'title': '概况',
                'goal': '总览',
                'status': 'ready',
                'resultRefs': ['ref-kpi'],
            },
        )
        await self.ledger.upsert_section(
            self.prepared,
            {
                'id': 'sec-detail',
                'title': '区域明细',
                'goal': '按区域拆解',
                'status': 'ready',
                'resultRefs': ['ref-region'],
            },
        )
        await self.ledger.register_evidence(
            self.prepared,
            'ref-kpi',
            {'sourceId': 'ds_kpi', 'rowCount': 1, 'truncated': False, 'verifiedStatus': 'verified'},
            detail={'rows': [{'revenue': 1250000}]},
        )
        many_rows = [{'region': f'R{idx}', 'revenue': idx * 10} for idx in range(35)]
        latest = await self.ledger.register_evidence(
            self.prepared,
            'ref-region',
            {'sourceId': 'ds_region', 'rowCount': 35, 'truncated': False, 'verifiedStatus': 'verified'},
            detail={'rows': many_rows, 'stats': {'topRegion': 'R34'}},
        )

        # Default projection: full L0 + all L1, zero L2 expanded.
        summary_l0_l1 = project_model_summary(latest)
        self.assertEqual(summary_l0_l1['globalScope'], latest['globalScope'])
        self.assertEqual(len(summary_l0_l1['sections']), 2)
        self.assertEqual(set(summary_l0_l1['evidenceIndex'].keys()), {'ref-kpi', 'ref-region'})
        self.assertEqual(summary_l0_l1['l2Details'], {})
        self.assertEqual(summary_l0_l1['expandedRefs'], [])

        # Active section expands only that section's refs, with bounded rows and explicit truncation.
        summary_detail = project_model_summary(
            latest,
            active_section_id='sec-detail',
            max_l2_rows=10,
        )
        self.assertEqual(summary_detail['globalScope'], latest['globalScope'])
        self.assertEqual(summary_detail['expandedRefs'], ['ref-region'])
        self.assertNotIn('ref-kpi', summary_detail['l2Details'])
        region_l2 = summary_detail['l2Details']['ref-region']
        self.assertEqual(len(region_l2['rows']), 10)
        self.assertEqual(region_l2['returnedRows'], 10)
        self.assertEqual(region_l2['totalRows'], 35)
        self.assertTrue(region_l2['truncated'])
        self.assertEqual(region_l2['stats'], {'topRegion': 'R34'})

        # Explicit include_l2_refs expands requested ref alongside active section without duplicating.
        summary_combined = project_model_summary(
            latest,
            active_section_id='sec-overview',
            include_l2_refs=('ref-kpi', 'ref-region'),
            max_l2_rows=40,
        )
        self.assertEqual(summary_combined['expandedRefs'], ['ref-kpi', 'ref-region'])
        self.assertFalse(summary_combined['l2Details']['ref-kpi']['truncated'])
        self.assertEqual(summary_combined['l2Details']['ref-kpi']['totalRows'], 1)
        self.assertFalse(summary_combined['l2Details']['ref-region']['truncated'])
        self.assertEqual(summary_combined['l2Details']['ref-region']['totalRows'], 35)

        # Upstream truncated evidence stays truncated: True even when detail rows <= max_l2_rows.
        upstream_truncated = await self.ledger.register_evidence(
            self.prepared,
            'ref-partial',
            {'sourceId': 'ds_partial', 'rowCount': 120, 'truncated': True, 'verifiedStatus': 'partial'},
            detail={'rows': [{'id': 1}, {'id': 2}]},
        )
        summary_partial = project_model_summary(
            upstream_truncated,
            include_l2_refs=('ref-partial',),
            max_l2_rows=20,
        )
        partial_l2 = summary_partial['l2Details']['ref-partial']
        self.assertTrue(partial_l2['truncated'])
        self.assertEqual(partial_l2['totalRows'], 120)
        self.assertEqual(partial_l2['returnedRows'], 2)

    async def test_detect_scope_drift(self) -> None:
        _, unlocked = await self.ledger.read(self.prepared)
        self.assertEqual(detect_scope_drift(unlocked, base_scope()), [])

        locked = await self.ledger.lock_global_scope(self.prepared, base_scope())
        # Identical scope (even in different order) reports zero drift.
        matching = {
            'period': {'granularity': 'month', 'start': '2026-01-01', 'end': '2026-08-31'},
            'organizationScope': ['华北', '华东'],
            'businessDomains': ['finance', 'sales'],
            'exclusions': [{'values': ['internal'], 'dim': 'channel'}, '测试账号'],
        }
        self.assertEqual(detect_scope_drift(locked, matching), [])

        # Diverging period, organizationScope, businessDomains, exclusions, and confirmedDefinitions.
        drifted_candidate = {
            'period': {'start': '2026-03-01', 'end': '2026-08-31', 'granularity': 'month'},
            'organizationScope': ['华东'],
            'businessDomains': ['marketing'],
            'exclusions': [],
            'confirmedDefinitions': {'营收': '不含税口径'},
        }
        drifts = detect_scope_drift(locked, drifted_candidate)
        self.assertEqual(
            [item['field'] for item in drifts],
            ['period', 'organizationScope', 'businessDomains', 'confirmedDefinitions', 'exclusions'],
        )
        for item in drifts:
            self.assertEqual(item['failureTag'], 'context_drift')
            self.assertEqual(item['reason'], f"{item['field']}_mismatch")
            self.assertNotEqual(item['expected'], item['actual'])

    async def test_cas_conflict_raises_work_version_conflict(self) -> None:
        await self.ledger.lock_global_scope(self.prepared, base_scope())

        # Concurrent writer wins CAS -> WORK_VERSION_CONFLICT.
        self.store.fail_next_cas = True
        with self.assertRaises(ContentBaselineError) as cas_ctx:
            await self.ledger.upsert_section(
                self.prepared,
                {'id': 'sec-1', 'title': '概况', 'status': 'planned'},
            )
        self.assertEqual(cas_ctx.exception.code, 'WORK_VERSION_CONFLICT')

        # Stale expected_version -> WORK_VERSION_CONFLICT.
        with self.assertRaises(ContentBaselineError) as ver_ctx:
            await self.ledger.upsert_section(
                self.prepared,
                {'id': 'sec-1', 'title': '概况', 'status': 'planned'},
                expected_version=0,
            )
        self.assertEqual(ver_ctx.exception.code, 'WORK_VERSION_CONFLICT')

    async def test_cross_binding_isolation_and_scope_mismatch(self) -> None:
        other_prepared = make_prepared(actor_id='bob', turn_id='turn-2', page_id='report-other')
        await self.ledger.lock_global_scope(self.prepared, base_scope())

        # Another binding cannot see alice's ledger.
        other_version, other_ledger = await self.ledger.read(other_prepared)
        self.assertEqual(other_version, 0)
        self.assertIsNone(other_ledger['globalScope'])

        # Corrupted / cross-bound record under the same key triggers WORK_SCOPE_MISMATCH.
        bad_record = {
            'formatVersion': FORMAT_VERSION,
            'binding': dict(other_prepared.binding),
            'ledgerVersion': 1,
            'globalScope': None,
            'sections': [],
            'evidenceIndex': {},
            'evidenceDetails': {},
            'updatedAt': 1.0,
        }
        self.store.inject_raw(LEDGER_NAMESPACE, self.ledger.key(self.prepared), 1, bad_record)
        with self.assertRaises(ContentBaselineError) as ctx:
            await self.ledger.read(self.prepared)
        self.assertEqual(ctx.exception.code, 'WORK_SCOPE_MISMATCH')

        # Missing binding on prepared raises WORK_SCOPE_MISMATCH.
        with self.assertRaises(ContentBaselineError) as missing_ctx:
            await self.ledger.read(object())
        self.assertEqual(missing_ctx.exception.code, 'WORK_SCOPE_MISMATCH')


if __name__ == '__main__':
    unittest.main()
