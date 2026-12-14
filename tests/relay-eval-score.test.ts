import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lintPageTables } from '../packages/page/src/lint/table-linter';
import { parsePage } from '../packages/page/src/validate';
import {
  ALL_DASHBOARD_COMPONENTS,
  DASHBOARD_FULL_BENCHMARK,
} from '../tools/authoring-governance/relay-eval/benchmark-suite';
import { RELAY_EVAL_CASES, selectEvalCases } from '../tools/authoring-governance/relay-eval/cases';
import {
  compareEvaluations,
  evaluate,
  relayRun,
} from '../tools/authoring-governance/relay-eval/evidence';
import {
  IOC_REAL_BENCHMARK,
  IOC_REAL_SOURCE_PAGES,
} from '../tools/authoring-governance/relay-eval/ioc-real-suite';
import { replay } from '../tools/authoring-governance/relay-eval/replay';
import {
  computeEfficiencyMetrics,
  renderComparisonReport,
  scoreCaseOutput,
  summarizePackResults,
} from '../tools/authoring-governance/relay-eval/score';
import { canUpdateBaseline } from '../tools/scripts/run-edd-eval.mjs';

describe('relay-eval cases & scorer', () => {
  it('validates case-02 and bench-06 seed pages cleanly with zero errors and zero warnings', () => {
    const editCase = RELAY_EVAL_CASES.find((c) => c.id === 'case-02-iterative-patch-filters');
    expect(editCase?.seedPage).toBeDefined();
    const res1 = parsePage(editCase!.seedPage);
    expect(res1.ok).toBe(true);
    expect(lintPageTables(editCase!.seedPage).warnings).toEqual([]);

    const bench06 = DASHBOARD_FULL_BENCHMARK.find(
      (c) => c.id === 'bench-06-incremental-board-edit',
    );
    expect(bench06?.seedPage).toBeDefined();
    const res2 = parsePage(bench06!.seedPage);
    expect(res2.ok).toBe(true);
    expect(lintPageTables(bench06!.seedPage).warnings).toEqual([]);
  });

  it('covers 18/18 (100%) Dashboard components across the 6-case full benchmark suite', () => {
    const covered = new Set(
      DASHBOARD_FULL_BENCHMARK.flatMap((c) => c.requirements.requiredComponents ?? []),
    );
    expect([...covered].sort()).toEqual([...ALL_DASHBOARD_COMPONENTS].sort());
  });

  it('scores a valid linked dynamic-candidate page higher than an unlinked static page', () => {
    const case01 = selectEvalCases(['case-01-ioc-overview-filters'])[0]!;
    const eff = computeEfficiencyMetrics(
      [
        {
          timestamp: '2026-12-03T00:00:00Z',
          op: 'content.read',
          durationMs: 20,
          inputBytes: 30,
          outputBytes: 1200,
          status: 'ok',
          exitCode: 0,
          topic: 'specs',
          key: 'filters-and-params',
        },
        {
          timestamp: '2026-12-03T00:00:01Z',
          op: 'dataSource.build',
          durationMs: 15,
          inputBytes: 200,
          outputBytes: 400,
          status: 'ok',
          exitCode: 0,
        },
        {
          timestamp: '2026-12-03T00:00:02Z',
          op: 'page.validate',
          durationMs: 30,
          inputBytes: 2000,
          outputBytes: 150,
          status: 'ok',
          exitCode: 0,
          errorCount: 0,
          warningCount: 0,
        },
      ],
      18.4,
    );
    expect(eff.firstPassValidate).toBe(true);
    expect(eff.usedDataSourceBuild).toBe(true);

    const strongDoc = {
      filters: [
        {
          id: 'region',
          type: 'dimension',
          dimension: 'region',
          emptyLabel: '全部区域',
          searchable: true,
          selection: { mode: 'multiple' },
          candidates: { dataSource: 'region-options', valueField: 'region', labelField: 'region' },
        },
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          default: { mode: 'month' },
        },
        {
          id: 'cloud-service',
          type: 'dimension',
          dimension: 'cloud_service',
          emptyLabel: '全部云服务',
          searchable: true,
          selection: { mode: 'multiple' },
          candidates: { dataSource: 'service-options', valueField: 'svc', labelField: 'svc' },
        },
      ],
      dataSources: {
        'region-options': { source: { type: 'query', query: { kind: 'dqe' } } },
        'service-options': { source: { type: 'query', query: { kind: 'dqe' } } },
        'kpi-overview': {
          source: {
            type: 'query',
            query: {
              kind: 'dqe',
              filterBindings: {
                region: { queryField: '区域' },
                period: { target: 'time' },
                'cloud-service': { queryField: '云服务类型' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'header',
          container: 'plain',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              props: { filterIds: ['period', 'region', 'cloud-service'] },
            },
          ],
        },
        {
          id: 'body',
          components: [
            { id: 'm1', type: 'metricCard' },
            { id: 'm2', type: 'metricCard' },
            { id: 'm3', type: 'metricCard' },
            { id: 'c1', type: 'lineChart' },
            { id: 'c2', type: 'barChart' },
            { id: 't1', type: 'table' },
          ],
        },
      ],
    };

    const strongResult = scoreCaseOutput({
      caseDef: case01,
      packLabel: '1.0.4',
      pageDoc: strongDoc,
      validation: { valid: true, errorCount: 0, warningCount: 0, errorCodes: [], warningCodes: [] },
      efficiency: eff,
    });
    expect(strongResult.quality.qualityScore).toBe(100);
    expect(strongResult.quality.headerLinkageRate).toBe(1);
    expect(strongResult.quality.dynamicCandidateFilterCount).toBe(2);

    const weakResult = scoreCaseOutput({
      caseDef: case01,
      packLabel: '1.0.3',
      pageDoc: {
        filters: [{ id: 'region', type: 'dimension', dimension: 'region' }],
        dataSources: {
          'kpi-overview': {
            source: { type: 'query', initial: [{ x: 1 }], query: { kind: 'dqe' } },
          },
        },
        sections: [
          {
            id: 'header',
            components: [{ id: 'hdr', type: 'iocHeader', props: { filterIds: ['region'] } }],
          },
        ],
      },
      validation: {
        valid: true,
        errorCount: 0,
        warningCount: 2,
        errorCodes: [],
        warningCodes: ['IOC_HEADER_FILTER_NO_CONSUMER', 'IOC_HEADER_DIMENSION_NO_CANDIDATES'],
      },
      efficiency: eff,
    });
    expect(weakResult.quality.qualityScore).toBeLessThan(40);

    const md = renderComparisonReport({
      runId: 'test-run',
      model: 'gemini-4-hydrogen-medium',
      packs: [
        summarizePackResults('1.0.3', '/tmp/1.0.3.tar.gz', [weakResult]),
        summarizePackResults('1.0.4', '/tmp/1.0.4.tar.gz', [strongResult]),
      ],
    });
    expect(md).toContain('1.0.3');
    expect(md).toContain('1.0.4');
    expect(md).toContain('gemini-4-hydrogen-medium');
  });

  it('defines 5 real IOC benchmark cases with valid seed page and metric fidelity checks', () => {
    expect(IOC_REAL_BENCHMARK).toHaveLength(5);
    for (const c of IOC_REAL_BENCHMARK) {
      expect(c.requirements.requiredQueryFields?.length).toBeGreaterThan(0);
    }
    const editCase = IOC_REAL_BENCHMARK.find((c) => c.id === 'ioc-05-efficiency-incremental-edit');
    expect(editCase?.seedPage).toBeDefined();
    expect(parsePage(editCase!.seedPage).ok).toBe(true);

    const case01 = IOC_REAL_BENCHMARK[0]!;
    const eff = computeEfficiencyMetrics([], 10);
    const validValidation = {
      valid: true,
      errorCount: 0,
      warningCount: 0,
      errorCodes: [],
      warningCodes: [],
    };
    const matched = scoreCaseOutput({
      caseDef: case01,
      packLabel: 'test',
      pageDoc: {
        filters: [],
        dataSources: {
          norms: {
            fields: {
              a: { queryField: '有效商务决策意见占比' },
              b: { queryField: '有效合同决策意见占比' },
              c: { queryField: '紧急决策商务比例' },
              d: { queryField: '紧急决策合同比例' },
              e: { queryField: '商务申请规范率' },
              f: { queryField: '合同申请规范率' },
            },
            source: { type: 'query', query: { language: 'dqe', body: { dsl_list: [] } } },
          },
        },
        sections: [
          {
            id: 's1',
            components: [
              { id: 'n1', type: 'text', props: { content: '注：不含混合云（HCS）数据' } },
            ],
          },
        ],
      },
      validation: validValidation,
      efficiency: eff,
    });
    expect(matched.quality.caseChecks.requiredQueryFields).toBe(true);
    expect(matched.quality.caseChecks.noticeKeywords).toBe(true);

    const missing = scoreCaseOutput({
      caseDef: case01,
      packLabel: 'test',
      pageDoc: { filters: [], dataSources: {}, sections: [] },
      validation: validValidation,
      efficiency: eff,
    });
    expect(missing.quality.caseChecks.requiredQueryFields).toBe(false);
    expect(missing.quality.caseChecks.noticeKeywords).toBe(false);
  });
});

describe('Dashboard EDD evidence and repeat accounting', () => {
  const caseDef = IOC_REAL_BENCHMARK[3]!;
  const plan = {
    batchId: 'sample',
    source: 'synthetic',
    releaseId: 'fixture',
    model: 'script',
    caseIds: [caseDef.id],
    repeats: 1,
  };
  const interaction = { status: 'pass' as const, evidence: 'synthetic/interaction' };
  function control(range = true) {
    const doc = JSON.parse(readFileSync(IOC_REAL_SOURCE_PAGES.opportunityList, 'utf8'));
    const ids: string[] = doc.sections[0].components[0].props.filterIds;
    ids.splice(0, 2, 'key-office', 'mtime');
    if (!range) {
      doc.filters = doc.filters.filter((filter: { id: string }) => filter.id !== 'bidding-amount');
      ids.splice(ids.indexOf('bidding-amount'), 1);
    }
    for (const id of Object.keys(doc.dataSources)) {
      const source = doc.dataSources[id].source;
      delete source.initial;
      if (!range) delete source.query.filterBindings['bidding-amount'];
    }
    expect(parsePage(doc).ok).toBe(true);
    return scoreCaseOutput({
      caseDef,
      pageDoc: doc,
      packLabel: 'fixture',
      validation: { valid: true, errorCount: 0, warningCount: 0, errorCodes: [], warningCodes: [] },
      efficiency: computeEfficiencyMetrics([], 0),
    });
  }
  it.each([
    [false, undefined, 'fail', 1],
    [true, interaction, 'pass', 0],
    [true, undefined, 'not-run', 2],
  ] as const)(
    'keeps schema independent from range=%s and runtime=%j',
    (range, runtime, status, exitCode) => {
      const sample = { ...control(range), runtime };
      expect(sample.quality.caseChecks).toMatchObject({
        numberRange: range,
        queryPagination: true,
      });
      const summary = summarizePackResults('fixture', 'local', [sample], plan.releaseId);
      expect(summary.passRate).toBe(100);
      expect(summary.evaluation?.runs[0]?.status).toBe(status);
      expect(summary.evaluation?.exitCode).toBe(exitCode);
      const md = renderComparisonReport({ runId: 'test', model: 'script', packs: [summary] });
      expect(md).toContain(status);
      if (!range) expect(md).toContain('numberRange');
    },
  );
  it('keeps unobserved documents out of schema coverage', () => {
    const sample = scoreCaseOutput({
      caseDef,
      pageDoc: null,
      packLabel: 'fixture',
      validation: {
        valid: false,
        errorCount: 1,
        warningCount: 0,
        errorCodes: ['TIMEOUT'],
        warningCodes: [],
      },
      efficiency: computeEfficiencyMetrics([], 0),
    });
    const report = evaluate(plan, [relayRun(sample, 1)]);
    expect(report.schema.rate).toBeNull();
    expect(report.delivery.rate).toBe(0);
    expect(report.runs[0]?.reason).toContain('TIMEOUT');
    expect(report.exitCode).not.toBe(0);
  });
  it('requires independent attempts, complete evidence and a known version', () => {
    const sample = { ...control(), runtime: interaction };
    const two = [1, 2].map((i) => relayRun(sample, i));
    const three = { ...plan, repeats: 3 };
    const partial = evaluate(three, [...two, two[0]!]);
    expect(partial.started).toBe(2);
    expect(partial.missing).toBe(1);
    expect(partial.passAll3.rate).toBeNull();
    expect(partial.exitCode).toBe(2);
    const full = evaluate(three, [...two, relayRun(sample, 3)]);
    expect(full.passAll3.rate).toBe(1);
    expect(full.soft.rate).toBeNull();
    expect(full.industrial).toBe('blocked');
    expect(evaluate({ ...plan, caseIds: [] }, []).exitCode).toBe(2);
    expect(evaluate({ ...plan, releaseId: '' }, two.slice(0, 1)).exitCode).toBe(2);
    expect(compareEvaluations(full, { ...full, graderVersion: 'old' })).toEqual(['incomparable']);
    expect(compareEvaluations(full, full)).toEqual(['duplicate']);
  });
});

describe('offline report adapters', () => {
  it('keeps template validation and aggregate scorecards out of business passes', () => {
    const arm = {
      arm: 'sample',
      details: [
        {
          caseId: 'template',
          finalPassed: true,
          elapsedMs: 1,
          toolCalls: 1,
          totalTokens: null,
          repairRounds: 0,
        },
      ],
    };
    const [mini] = replay({ driver: 'script', armA: arm, armB: arm }, 'mini');
    expect(mini?.task.rate).toBeNull();
    const [platform] = replay(
      {
        evidenceKind: 'script',
        repeats: 3,
        model: 'fake',
        eddScorecard: {},
        cases: [{ id: 'one', status: 'pass', runs: [{ id: 'one', repeat: 1, status: 'pass' }] }],
      },
      'fixture',
    );
    expect(platform?.missing).toBe(2);
    expect(platform?.exitCode).toBe(2);
  });
  it('protects existing baselines from failed, partial or incompatible runs', () => {
    const report = {
      tier: 'smoke',
      model: 'script',
      cases: [{ id: 'one', passed: true }],
      repeats: 2,
      passed: true,
    };
    const opts = { cases: [], tier: 'smoke', updateBaseline: true };
    expect(canUpdateBaseline(report, report, opts, 0)).toBe(true);
    expect(canUpdateBaseline(report, report, opts, 1)).toBe(false);
    expect(canUpdateBaseline(report, report, { ...opts, cases: ['one'] }, 0)).toBe(false);
    expect(canUpdateBaseline(report, { ...report, model: 'other' }, opts, 0)).toBe(false);
    expect(canUpdateBaseline(report, report, { ...opts, updateBaseline: false }, 0)).toBe(false);
  });
});

import {
  efficiencyPage,
  opportunityPage,
} from '../tools/authoring-governance/relay-eval/controls.mjs';
import {
  controls,
  faults,
  gradeFacts,
  probe,
} from '../tools/authoring-governance/relay-eval/ioc-observations';
import { iocChecks } from '../tools/authoring-governance/relay-eval/ioc-static.mjs';
import {
  goals,
  replayGoal,
  runGoals,
  scriptedTurn,
} from '../tools/authoring-governance/relay-eval/opportunity';

describe('installed Dashboard business controls', () => {
  it.each(IOC_REAL_BENCHMARK.map((item, i) => [item.id, i] as const))(
    'requires observed evidence for %s',
    (id, i) => {
      const reference = controls[i]!;
      const correct = gradeFacts(id, reference, structuredClone(reference), 'sample');
      expect(correct.every((c) => c.status === 'pass')).toBe(true);
      const wrong = gradeFacts(id, reference, { ...reference, ...faults[i] }, 'sample');
      expect(wrong.filter((c) => c.status === 'fail').map((c) => c.checkId)).toEqual(
        Object.keys(faults[i]!),
      );
      expect(gradeFacts(id, reference, {}, '').every((c) => c.status === 'not-run')).toBe(true);
    },
  );
  it.each([true, false])(
    'checks exclusion semantics on valid edit and range wiring on a query page, negative=%s',
    (negative) => {
      const edit = IOC_REAL_BENCHMARK[4]!;
      const doc = efficiencyPage({ page: edit.seedPage, caseDef: edit }, negative);
      expect(parsePage(doc).ok).toBe(true);
      expect(iocChecks(edit.id, doc, doc.sections[0].components).serviceExclusion).toBe(!negative);
      const list = opportunityPage(
        JSON.parse(readFileSync(IOC_REAL_SOURCE_PAGES.opportunityList, 'utf8')),
        negative,
      );
      expect(parsePage(list).ok).toBe(true);
      expect(
        iocChecks(IOC_REAL_BENCHMARK[3]!.id, list, list.sections[0].components).amountBinding,
      ).toBe(!negative);
    },
  );
  it.each([
    ['natural-route', { route: 'dashboard' }, { route: 'report' }],
    ['clarify', { action: 'ask', queries: 0 }, { action: 'create', queries: 1 }],
    ['simple', { tables: 1, charts: 0 }, { tables: 1, charts: 2 }],
    [
      'edit-scope',
      { changed: ['/meta/title'], queries: 0 },
      { changed: ['/meta/title', '/filters'], queries: 0 },
    ],
    [
      'dependency',
      { status: 'blocked', disclosed: true, invented: false },
      { status: 'pass', invented: true },
    ],
  ] as const)('distinguishes positive and negative %s observations', (kind, yes, no) => {
    expect(probe(kind, yes)).toBe(true);
    expect(probe(kind, no)).toBe(false);
  });
  it('replays G2 from the same G1 and carries each branch through G4', () => {
    const direct = runGoals();
    const repaired = runGoals((s, p) => (p === goals[1] ? { minimum: 500 } : scriptedTurn(s, p)));
    expect(direct).toMatchObject({ stop: 'complete', corrections: 0, firstPass: 4, undo: 1 });
    expect(repaired).toMatchObject({
      stop: 'complete',
      corrections: 1,
      repaired: 1,
      firstPass: 3,
      undo: 1,
    });
    expect(repaired.turns[1]?.status).toBe('fail');
    expect(replayGoal(1, repaired.turns[1]!.previous, scriptedTurn)).toEqual(direct.turns[1]);
    expect(repaired.turns.at(-1)?.pages).toEqual(['AHCEF', 'BG']);
    expect(runGoals(() => null).blocked).toEqual(goals.slice(1));
    expect(runGoals(scriptedTurn, 2).stop).toBe('budget');
    expect(runGoals(() => 'abandoned').stop).toBe('abandoned');
    expect(runGoals(() => 'interrupted').stop).toBe('interrupted');
  });
});
