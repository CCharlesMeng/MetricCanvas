import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { lintPageTables } from '../packages/page/src/lint/table-linter';
import { parsePage } from '../packages/page/src/validate';
import { requiredFixture } from './fixtures/required-fixture';
import {
  ALL_DASHBOARD_COMPONENTS,
  DASHBOARD_FULL_BENCHMARK,
} from '../tools/authoring-governance/relay-eval/benchmark-suite';
import {
  filterCasesByTier,
  RELAY_EVAL_CASES,
  resolveCaseTier,
  selectEvalCases,
} from '../tools/authoring-governance/relay-eval/cases';
import { CHECKPOINT_EVAL_SUITE } from '../tools/authoring-governance/relay-eval/checkpoint-suite';
import {
  compareEvaluations,
  evaluate,
  relayRun,
} from '../tools/authoring-governance/relay-eval/evidence';
import {
  IOC_REAL_BENCHMARK,
  IOC_REAL_SOURCE_PAGES,
} from '../tools/authoring-governance/relay-eval/ioc-real-suite';
import { applyDocAblation } from '../tools/authoring-governance/relay-eval/live-runner';
import { replay } from '../tools/authoring-governance/relay-eval/replay';
import { resolveSuiteCases } from '../tools/authoring-governance/relay-eval/run-eval';
import {
  type CaseEvalResult,
  computeEfficiencyMetrics,
  computeRepeatReliability,
  renderComparisonReport,
  scoreCaseOutput,
  summarizeByTier,
  summarizePackResults,
} from '../tools/authoring-governance/relay-eval/score';

function buildSampleEfficiencyEvents(): Parameters<typeof computeEfficiencyMetrics>[0] {
  return [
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
  ];
}

function buildStrongLinkedPageDoc(): Record<string, unknown> {
  return {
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
}

describe('relay-eval cases & scorer', (): void => {
  it('validates case-02 and bench-06 seed pages cleanly with zero errors and zero warnings', (): void => {
    const editCase = RELAY_EVAL_CASES.find((c): boolean => c.id === 'case-02-iterative-patch-filters');
    expect(editCase?.seedPage).toBeDefined();
    const res1 = parsePage(requiredFixture(editCase, 'editCase').seedPage);
    expect(res1.ok).toBe(true);
    expect(lintPageTables(requiredFixture(editCase, 'editCase').seedPage).warnings).toEqual([]);

    const bench06 = DASHBOARD_FULL_BENCHMARK.find(
      (c): boolean => c.id === 'bench-06-incremental-board-edit',
    );
    expect(bench06?.seedPage).toBeDefined();
    const res2 = parsePage(requiredFixture(bench06, 'bench06').seedPage);
    expect(res2.ok).toBe(true);
    expect(lintPageTables(requiredFixture(bench06, 'bench06').seedPage).warnings).toEqual([]);
  });

  it('covers 18/18 (100%) Dashboard components across the 6-case full benchmark suite', (): void => {
    const covered = new Set(
      DASHBOARD_FULL_BENCHMARK.flatMap((c): string[] => c.requirements.requiredComponents ?? []),
    );
    expect([...covered].sort()).toEqual([...ALL_DASHBOARD_COMPONENTS].sort());
  });

  it('scores a valid linked dynamic-candidate page higher than an unlinked static page', (): void => {
    const case01 = selectEvalCases(['case-01-ioc-overview-filters'])[0];
    const eff = computeEfficiencyMetrics(buildSampleEfficiencyEvents(), 18.4);
    expect(eff.firstPassValidate).toBe(true);
    expect(eff.usedDataSourceBuild).toBe(true);

    const strongResult = scoreCaseOutput({
      caseDef: case01,
      packLabel: '1.0.4',
      pageDoc: buildStrongLinkedPageDoc(),
      validation: {
        valid: true,
        errorCount: 0,
        warningCount: 0,
        errorCodes: [],
        warningCodes: [],
      },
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

  it('defines 5 real IOC benchmark cases with valid seed page and metric fidelity checks', (): void => {
    expect(IOC_REAL_BENCHMARK).toHaveLength(5);
    for (const c of IOC_REAL_BENCHMARK) {
      expect(c.requirements.requiredQueryFields?.length).toBeGreaterThan(0);
    }
    const editCase = IOC_REAL_BENCHMARK.find((c): boolean => c.id === 'ioc-05-efficiency-incremental-edit');
    expect(editCase?.seedPage).toBeDefined();
    expect(parsePage(requiredFixture(editCase, 'editCase').seedPage).ok).toBe(true);

    const case01 = IOC_REAL_BENCHMARK[0];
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

interface OpportunityFixture {
  [key: string]: unknown;
  sections: { 0: { components: { 0: { props: { filterIds: string[] } } } } };
  filters: Array<{ id: string }>;
  dataSources: Record<
    string,
    { source: { initial?: { rows: object[] }; query: { filterBindings: Record<string, object> } } }
  >;
}

describe('Dashboard EDD evidence and repeat accounting', (): void => {
  const caseDef = IOC_REAL_BENCHMARK[3];
  const plan = {
    batchId: 'sample',
    source: 'synthetic',
    releaseId: 'fixture',
    model: 'script',
    caseIds: [caseDef.id],
    repeats: 1,
  };
  const interaction = { status: 'pass' as const, evidence: 'synthetic/interaction' };
  function control(range = true): ReturnType<typeof scoreCaseOutput> {
    const doc: OpportunityFixture = JSON.parse(
      readFileSync(IOC_REAL_SOURCE_PAGES.opportunityList, 'utf8'),
    );
    const ids: string[] = doc.sections[0].components[0].props.filterIds;
    ids.splice(0, 2, 'key-office', 'mtime');
    if (!range) {
      doc.filters = doc.filters.filter((filter: { id: string }): boolean => filter.id !== 'bidding-amount');
      ids.splice(ids.indexOf('bidding-amount'), 1);
    }
    for (const id of Object.keys(doc.dataSources)) {
      const source = doc.dataSources[id].source;
      delete source.initial;
      if (!range) {
        delete source.query.filterBindings['bidding-amount'];
      }
    }
    expect(parsePage(doc).ok).toBe(true);
    return scoreCaseOutput({
      caseDef,
      pageDoc: doc,
      packLabel: 'fixture',
      validation: {
        valid: true,
        errorCount: 0,
        warningCount: 0,
        errorCodes: [],
        warningCodes: [],
      },
      efficiency: computeEfficiencyMetrics([], 0),
    });
  }
  it.each([
    [false, undefined, 'fail', 1],
    [true, interaction, 'pass', 0],
    [true, undefined, 'not-run', 2],
  ] as const)(
    'keeps schema independent from range=%s and runtime=%j',
    (range, runtime, status, exitCode): void => {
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
      if (!range) {
        expect(md).toContain('numberRange');
      }
    },
  );
  it('keeps unobserved documents out of schema coverage', (): void => {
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
  it('requires independent attempts, complete evidence and a known version', (): void => {
    const sample = { ...control(), runtime: interaction };
    const two = [1, 2].map((i): ReturnType<typeof relayRun> => relayRun(sample, i));
    const three = { ...plan, repeats: 3 };
    const partial = evaluate(three, [...two, two[0]]);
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

describe('offline report adapters', (): void => {
  it('keeps template validation and aggregate scorecards out of business passes', (): void => {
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

describe('installed Dashboard business controls', (): void => {
  it.each(IOC_REAL_BENCHMARK.map((item, i): [string, number] => [item.id, i] as const))(
    'requires observed evidence for %s',
    (id, i): void => {
      const reference = controls[i];
      const correct = gradeFacts(id, reference, structuredClone(reference), 'sample');
      expect(correct.every((c): boolean => c.status === 'pass')).toBe(true);
      const wrong = gradeFacts(id, reference, { ...reference, ...faults[i] }, 'sample');
      expect(wrong.filter((c): boolean => c.status === 'fail').map((c): string => c.checkId)).toEqual(
        Object.keys(faults[i]),
      );
      expect(gradeFacts(id, reference, {}, '').every((c): boolean => c.status === 'not-run')).toBe(true);
    },
  );
  it.each([true, false])(
    'checks exclusion semantics on valid edit and range wiring on a query page, negative=%s',
    (negative): void => {
      const edit = IOC_REAL_BENCHMARK[4];
      const doc = efficiencyPage({ page: edit.seedPage, caseDef: edit }, negative);
      expect(parsePage(doc).ok).toBe(true);
      expect(iocChecks(edit.id, doc, doc.sections[0].components).serviceExclusion).toBe(!negative);
      const list = opportunityPage(
        JSON.parse(readFileSync(IOC_REAL_SOURCE_PAGES.opportunityList, 'utf8')),
        negative,
      );
      expect(parsePage(list).ok).toBe(true);
      expect(
        iocChecks(IOC_REAL_BENCHMARK[3].id, list, list.sections[0].components).amountBinding,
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
  ] as const)('distinguishes positive and negative %s observations', (kind, yes, no): void => {
    expect(probe(kind, yes)).toBe(true);
    expect(probe(kind, no)).toBe(false);
  });
  it('replays G2 from the same G1 and carries each branch through G4', (): void => {
    const direct = runGoals();
    const repaired = runGoals(
      (s, p): ReturnType<typeof scriptedTurn> =>
        p === goals[1] ? { minimum: 500 } : scriptedTurn(s, p),
    );
    expect(direct).toMatchObject({ stop: 'complete', corrections: 0, firstPass: 4, undo: 1 });
    expect(repaired).toMatchObject({
      stop: 'complete',
      corrections: 1,
      repaired: 1,
      firstPass: 3,
      undo: 1,
    });
    expect(repaired.turns[1]?.status).toBe('fail');
    expect(replayGoal(1, repaired.turns[1].previous, scriptedTurn)).toEqual(direct.turns[1]);
    expect(repaired.turns.at(-1)?.pages).toEqual(['AHCEF', 'BG']);
    expect(runGoals((): null => null).blocked).toEqual(goals.slice(1));
    expect(runGoals(scriptedTurn, 2).stop).toBe('budget');
    expect(runGoals((): 'abandoned' => 'abandoned').stop).toBe('abandoned');
    expect(runGoals((): 'interrupted' => 'interrupted').stop).toBe('interrupted');
  });
});

import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { importFeedback, manual, sha256 } from '../tools/authoring-governance/relay-eval/feedback';
import { regressionDraft } from '../tools/authoring-governance/relay-eval/regression';
import { analyze } from '../tools/authoring-governance/relay-eval/triage';

describe('offline feedback and first observable deviation', (): void => {
  const sample = {
    format: 'dashboard-manual/1',
    batchId: 'local',
    taskId: 'task',
    userId: 'alias',
    messages: ['保留区域', '金额至少500万'],
    goal: '筛选',
    expected: '华东',
    actual: '区域丢失',
    outcome: 'modified',
    reason: '修正',
    change: 'correction',
  };
  const event = {
    turnId: '2',
    expected: '华东',
    actual: '区域丢失',
    evidence: 'same-input',
    proof: 'boundary',
    kind: 'context-omitted',
  };
  const record = (events: object[]): ReturnType<typeof manual> =>
    manual(JSON.stringify({ ...sample, events }));
  it.each([
    ['context-omitted', 'boundary', 'relay'],
    ['workflow-misdirected', 'replay', 'business-skill'],
    ['workflow-misdirected', 'hint', undefined],
    ['tool-replay', 'unknown', undefined],
    ['success', 'boundary', undefined],
    ['changed-goal', 'boundary', undefined],
    ['missing-key', 'replay', 'content'],
    ['render-mismatch', 'boundary', 'engine'],
    ['dependency-error', 'boundary', 'dependency'],
    ['definition-conflict', 'boundary', 'knowledge'],
  ] as const)('checks %s under %s evidence', (kind, proof, owner): void => {
    const result = analyze([record([{ ...event, kind, proof }])]);
    expect(result.drafts.map((d): string | undefined => d.owner)).toEqual(owner ? [owner] : []);
    expect(result.eligibleTasks).toBe(0);
    if (owner) {
      expect(result.drafts[0]?.occurrences[0]).toMatchObject({
        turnId: '2',
        evidence: 'same-input',
      });
    }
  });
  it('keeps multiple causes and repeated occurrences under one goal', (): void => {
    const batch = record([
      { ...event, kind: 'tool-replay', proof: 'replay' },
      { ...event, kind: 'false-pass' },
      { ...event, kind: 'tool-replay', proof: 'replay' },
    ]);
    const report = analyze([batch, batch]);
    expect(report.affectedTasks).toBe(1);
    expect(report.drafts.map((d): string | undefined => d.owner)).toEqual(['tools', 'grader']);
    expect(report.drafts[0]?.occurrences).toHaveLength(2);
    expect(report.summaries[0]?.sessions[0]?.firstError?.turnId).toBe('2');
    expect((): ReturnType<typeof regressionDraft> =>
      regressionDraft(batch, 'task', 'unused', 'unused', {
        reason: 'preference',
        reviewer: 'example',
      }),
    ).toThrow('confirmed');
  });
  it('preserves incomplete historical records, risks and specific evidence requests', (): void => {
    const batch = record([{ ...event, evidence: '', tag: 'edit_scope_leak' }]);
    const report = analyze([batch]);
    expect(report.risks).toHaveLength(1);
    expect(report.drafts).toHaveLength(0);
    expect(report.summaries[0]?.issues[0]?.request).toContain('注入前后');
    const historical = manual(JSON.stringify({ format: sample.format, batchId: 'unknown' }));
    expect(analyze([historical]).summaries[0]?.status).toBe('missing-proof');
  });
  it('commits a checked directory once and rejects corrupt, conflicting and restricted input without polluting history', (): void => {
    const root = mkdtempSync(join(tmpdir(), 'edd-test-'));
    try {
      const input = join(root, 'input');
      const ledger = join(root, 'ledger');
      mkdirSync(input);
      const batch = record([event]);
      const files: Record<string, string> = {};
      function save(name: string, value: unknown): void {
        const text = `${JSON.stringify(value)}\n`;
        writeFileSync(join(input, name), text);
        files[name] = sha256(text);
      }
      for (const kind of ['tasks', 'runs', 'turns', 'checks'] as const) {
        const text = batch[kind].map((row): string => JSON.stringify(row)).join('\n');
        writeFileSync(join(input, `${kind}.jsonl`), text);
        files[`${kind}.jsonl`] = sha256(text);
      }
      const manifest = {
        format: 'dashboard-feedback/1',
        batchId: 'one',
        source: 'relay',
        redacted: true,
        files,
      };
      const emit = (patch = {}): void =>
        writeFileSync(join(input, 'manifest.json'), JSON.stringify({ ...manifest, ...patch }));
      emit();
      expect(importFeedback(input, ledger).duplicate).toBe(false);
      expect(importFeedback(input, ledger).duplicate).toBe(true);
      emit({ format: 'unknown' });
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow('unknown format');
      emit({ files: { ...files, '../secret.txt': 'invalid' } });
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow(
        'unexpected attachment',
      );
      emit();
      writeFileSync(join(input, 'tasks.jsonl'), '{}');
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow('digest');
      save('tasks.jsonl', { taskId: 'task', goal: 'changed' });
      emit();
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow('batch conflict');
      emit({ batchId: 'two' });
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow('record conflict');
      save('runs.jsonl', { runId: 'other', taskId: 'not-present' });
      emit();
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow('dangling');
      mkdirSync(join(input, 'evidence'));
      symlinkSync(join(input, 'tasks.jsonl'), join(input, 'evidence', 'link.txt'));
      expect((): ReturnType<typeof importFeedback> => importFeedback(input, ledger)).toThrow(
        'restricted attachment',
      );
      expect(readdirSync(ledger)).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it.each([
    { rows: [1] },
    { goal: 'https://private.invalid' },
    { apiKey: 'dummy' },
    { goal: 'Bearer sample-token' },
  ])('quarantines sensitive fields %j', (extra): void => {
    expect(
      (): ReturnType<typeof manual> => manual(JSON.stringify({ ...sample, ...extra })),
    ).toThrow(/sensitive|restricted/);
  });
  it('counts a confirmed failed real task once and excludes unknown versions and fixed cases', (): void => {
    const b = record([event]);
    const run = {
      ...b.runs[0],
      sessionId: 'session',
      hit: 'yes',
      releaseId: 'pack',
      status: 'fail',
    };
    const group = { ...b, source: 'relay', combinationId: 'combo', runs: [run] };
    const repeated = { ...group, batchId: 'supplement', supersedes: group.batchId };
    expect(analyze([group, repeated]).eligibleTasks).toBe(1);
    expect(analyze([group, repeated]).drafts[0]?.occurrences).toHaveLength(1);
    const patches: Record<string, string>[] = [
      { caseId: 'ioc-04' },
      { releaseId: 'unknown' },
      { crossVersion: 'yes' },
      { status: 'unknown' },
    ];
    for (const patch of patches) {
      expect(analyze([{ ...group, runs: [{ ...run, ...patch }] }]).eligibleTasks).toBe(0);
    }
  });
});

describe('frozen Dashboard outputs', (): void => {
  it('regrades the same attempts without inferring independent sessions from turn numbers', (): void => {
    const caseDef = IOC_REAL_BENCHMARK[3];
    const pageDoc = opportunityPage(
      JSON.parse(readFileSync(IOC_REAL_SOURCE_PAGES.opportunityList, 'utf8')),
    );
    const raw = {
      caseDef,
      pageDoc,
      packLabel: 'control',
      validation: {
        valid: parsePage(pageDoc).ok,
        errorCount: 0,
        warningCount: 0,
        errorCodes: [],
        warningCodes: [],
      },
      efficiency: computeEfficiencyMetrics([], 0),
    };
    const plan = {
      batchId: 'frozen',
      caseIds: [caseDef.id],
      model: 'script',
      source: 'synthetic',
      releaseId: 'control',
      repeats: 3,
    };
    interface ReplayAttempt {
      trial: number;
      raw: typeof raw;
      runtime: { status: 'pass'; evidence: string };
    }

    const attempts = [1, 2, 3].map((trial): ReplayAttempt => ({
      trial,
      raw,
      runtime: { status: 'pass' as const, evidence: 'simulated' },
    }));
    const input = { format: 'dashboard-outputs/1' as const, plan, attempts };
    const [partial] = replay(input, 'frozen');
    expect(partial?.passAll3.rate).toBeNull();
    expect(partial?.exitCode).toBe(2);
    const complete = {
      ...input,
      attempts: attempts.map((item): ReplayAttempt & { raw: { conversationId: string } } => ({
        ...item,
        raw: { ...raw, conversationId: `s${item.trial}` },
      })),
    };
    const [full] = replay(complete, 'frozen');
    expect(full?.passAll3.rate).toBe(1);
    expect(full?.started).toBe(3);
    expect(replay(complete, 'frozen')[0]).toEqual(full);
    expect(
      replay({ ...complete, plan: { ...plan, softRequired: ['analysis'] } }, 'frozen')[0]?.exitCode,
    ).toBe(2);
  });
});

import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { cpSync, existsSync } from 'node:fs';

describe('standalone Dashboard feedback adapter', (): void => {
  const root = join(process.cwd(), 'tools/dashboard-feedback-adapter');
  function invoke(input: string, output: string): SpawnSyncReturns<string> {
    return spawnSync(process.execPath, [join(root, 'adapter.mjs'), input, output], {
      encoding: 'utf8',
    });
  }
  function withCase(run: (input: string, out: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), 'adapter-'));
    try {
      const input = join(dir, 'input');
      cpSync(join(root, 'examples/mixed'), input, { recursive: true });
      run(input, join(dir, 'out'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  interface AdapterCheck {
    [key: string]: string | number | string[] | undefined;
    expected: string;
    actual: string;
  }
  interface AdapterFiles {
    index: Array<{
      folder: string;
      unresolvedCriteria: number;
      needsReview: boolean;
      owners: Record<string, number>;
    }>;
    audit: {
      investigations: Array<{ side: string; indices: number[] }>;
      audit: { truncatedTools: number; matchedPreviewIndices: number[] };
    };
    trace: {
      observations: Array<{
        idx: number;
        name: string;
        type: string;
        output_preview?: { ok: boolean; sha256: string };
      }>;
      score: { value: number };
      user_input: string;
    };
    review: { checks: AdapterCheck[]; key: string };
    'review.template': { checks: AdapterCheck[] };
    score: {
      scores: Array<{
        id: string;
        value: number;
        metadata: {
          target_trace_id: string;
          output: { 得分: number; 判定条件明细: Record<string, string> };
        };
      }>;
    };
  }
  type AdapterFile<K extends string> = K extends keyof AdapterFiles
    ? AdapterFiles[K]
    : { items: Array<{ issue: string; asset: string }> };

  function read<K extends string>(dir: string, file: K): AdapterFile<K> {
    return JSON.parse(readFileSync(join(dir, `${file}.json`), 'utf8'));
  }
  function save(dir: string, file: string, data: unknown): void {
    writeFileSync(join(dir, `${file}.json`), JSON.stringify(data));
  }
  it('routes a mixed batch per finding and keeps gateway errors out of both queues', (): void => {
    withCase((_, out): void => {
      const result = invoke(join(root, 'examples'), out);
      expect(result.status, result.stderr).toBe(0);
      const [gap, mixed] = read(out, 'index');
      expect(gap.unresolvedCriteria).toBe(1);
      expect(gap.needsReview).toBe(true);
      expect(read(join(out, gap.folder), 'audit').investigations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ side: 'Relay', indices: [1] }),
          expect.objectContaining({ side: 'MC', indices: [2] }),
        ]),
      );
      expect(gap.owners).toEqual({ MC: 0, Relay: 0, external: 0, pending: 0 });
      expect(read(join(out, gap.folder), 'audit').audit.truncatedTools).toBe(1);
      const dir = join(out, mixed.folder);
      expect(read(dir, 'mc').items.map((i: { issue: string }): string => i.issue)).toEqual(['rate-swap']);
      expect(read(dir, 'relay').items.map((i: { issue: string }): string => i.issue)).toEqual([
        'area-drop',
      ]);
      expect(manual(readFileSync(join(dir, 'session.json'), 'utf8')).checks).toHaveLength(7);
      expect(invoke(join(root, 'examples'), out).status).toBe(2);
    });
  });
  it.each([
    ['skill-ab', 'expected', 'relay', 'business-skill'],
    ['state-replay', 'expected', 'relay', 'state'],
    ['grader-replay', 'actual', 'mc', 'grader'],
    ['runtime-replay', 'actual', 'mc', 'engine'],
    ['content-read', 'actual', 'mc', 'mc-content'],
    ['dependency-check', 'actual', 'external', 'dependency'],
  ])('validates the independent comparison for %s', (probeKind, comparison, queue, asset): void => {
    withCase((input, out): void => {
      const review = read(input, 'review');
      const item = review.checks[0];
      const trace = read(input, 'trace');
      if (probeKind === 'content-read') {
        trace.observations[0].name = 'mc_read_knowledge';
      }
      if (probeKind === 'dependency-check') {
        trace.observations[0].name = 'unified_dsl_execute';
      }
      save(input, 'trace', trace);
      rmSync(join(input, 'review.json'));
      expect(invoke(input, `${out}-first`).status).toBe(0);
      const template = read(`${out}-first`, 'review.template');
      template.checks = [{ ...item, probe: probeKind, control: item[comparison] }];
      save(input, 'review', template);
      expect(invoke(input, out).status).toBe(0);
      expect(read(out, queue).items[0].asset).toBe(asset);
    });
  });
  it.each([
    { version: 'unknown' },
    { refs: ['a', 'a'] },
    { control: 'undetermined' },
    { idx: 999 },
    { probe: 'content-read' },
  ])('holds back weak evidence %j', (delta): void => {
    withCase((input, out): void => {
      const review = read(input, 'review');
      review.checks = [{ ...review.checks[0], ...delta }];
      save(input, 'review', review);
      expect(invoke(input, out).status).toBe(0);
      expect(read(out, 'index')[0].owners).toEqual({ pending: 1, MC: 0, Relay: 0, external: 0 });
    });
  });
  it('checks original page bytes, selected score and an all-pass control without leaking raw text', (): void => {
    withCase((input, out): void => {
      const score = read(input, 'score');
      const trace = read(input, 'trace');
      rmSync(join(input, 'review.json'));
      const chosen = structuredClone(score.scores[0]);
      chosen.id = 'second';
      trace.score.value = 1;
      chosen.metadata.output.得分 = 1;
      chosen.value = 1;
      chosen.metadata.output.判定条件明细.真动态查询 = '通过';
      chosen.metadata.output.判定条件明细.指标保真 = '通过';
      score.scores.push(chosen);
      const page = { title: 'private-fixture' };
      trace.user_input = page.title;
      trace.observations.push({
        idx: 3,
        type: 'TOOL',
        name: 'preview_local_page',
        output_preview: { ok: true, sha256: sha256(JSON.stringify(page)) },
      });
      save(input, 'page', page);
      save(input, 'trace', trace);
      save(input, 'score', score);
      save(input, 'selection', { scoreId: 'second' });
      expect(invoke(input, out).status).toBe(0);
      expect(read(out, 'index')[0]).toMatchObject({
        score: 1,
        needsReview: false,
        unresolvedCriteria: 0,
      });
      expect(read(out, 'audit').audit.matchedPreviewIndices).toEqual([3]);
      for (const file of readdirSync(out)) {
        expect(readFileSync(join(out, file), 'utf8')).not.toContain(page.title);
      }
    });
  });
  it.each(['trace', 'review', 'selection', 'page', 'private', 'duplicate'])(
    'rejects %s conflicts before writing',
    (mode): void => {
      withCase((input, out): void => {
        const score = read(input, 'score');
        const review = read(input, 'review');
        if (mode === 'trace') {
          score.scores[0].metadata.target_trace_id = 'other';
        }
        if (mode === 'selection') {
          score.scores.push({ ...score.scores[0], id: 'other' });
        }
        if (mode === 'review') {
          review.key = 'stale';
        }
        if (mode === 'page') {
          save(input, 'page', {});
        }
        if (mode === 'private') {
          review.checks[0].actual = 'token=sample';
        }
        if (mode === 'duplicate') {
          review.checks.push(review.checks[0]);
        }
        save(input, 'review', review);
        save(input, 'score', score);
        expect(invoke(input, out).status).toBe(2);
        expect(existsSync(out)).toBe(false);
      });
    },
  );
});

import {
  DEFAULT_PACK_MODEL_MAX_TOKENS,
  estimateDeepSeekFlashCost,
  isDeepSeekPeakHour,
  runPackModel,
} from '../tools/authoring-governance/relay-eval/pack-model.mjs';

describe('runPackModel DeepSeek caller guardrails', (): void => {
  const createStubPack = (): {
    dir: string;
    invocations: Array<{ op: string; input: unknown }>;
    pack: Parameters<typeof runPackModel>[0];
  } => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-pack-model-test-'));
    writeFileSync(join(dir, 'mc-content.md'), '# content', 'utf8');
    writeFileSync(join(dir, 'mc-tools.md'), '# tools', 'utf8');
    const invocations: Array<{ op: string; input: unknown }> = [];
    const pack: Parameters<typeof runPackModel>[0] = {
      identity: { profiles: { dashboard: { root: dir, releaseId: 'rel-test', sha256: 'abc' } } },
      invoke: (op, input): Record<string, unknown> => {
        invocations.push({ op, input });
        return { status: 'ok', data: { ok: true } };
      },
    };
    return { dir, invocations, pack };
  };

  it('defaults max_tokens to 32768 and supports page.dry-run', async (): Promise<void> => {
    const { dir, invocations, pack } = createStubPack();
    const requests: Array<Record<string, unknown>> = [];
    try {
      let step = 0;
      const res = await runPackModel(pack, { id: 'T-1', userPrompt: '建看板' }, async (req) => {
        requests.push(req);
        step += 1;
        if (step === 1) {
          return {
            model: 'deepseek-v4-flash',
            usage: { total_tokens: 1200, completion_tokens: 400 },
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  content: JSON.stringify({
                    operation: 'page.dry-run',
                    input: { document: { id: 'p1' } },
                  }),
                },
              },
            ],
          };
        }
        return {
          model: 'deepseek-v4-flash',
          usage: { total_tokens: 1500, completion_tokens: 500 },
          choices: [
            {
              finish_reason: 'stop',
              message: { content: JSON.stringify({ document: { id: 'p1' } }) },
            },
          ],
        };
      });
      expect(DEFAULT_PACK_MODEL_MAX_TOKENS).toBe(32768);
      expect(requests[0]?.max_tokens).toBe(32768);
      expect(invocations.map((i): string => i.op)).toEqual(['page.dry-run', 'page.validate']);
      expect(res.status).toBe('delivered');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports OUTPUT_TRUNCATED_MAX_TOKENS explicitly when finish_reason is length', async (): Promise<void> => {
    const { dir, pack } = createStubPack();
    try {
      const res = await runPackModel(pack, { id: 'T-2', userPrompt: '建复杂看板' }, async () => ({
        model: 'deepseek-v4-flash',
        usage: {
          total_tokens: 14000,
          completion_tokens: 8192,
          completion_tokens_details: { reasoning_tokens: 5200 },
        },
        choices: [
          {
            finish_reason: 'length',
            message: { content: '{"document":{"id":"truncated' },
          },
        ],
      }));
      expect(res.status).toBe('blocked');
      expect(res.reason).toBe('OUTPUT_TRUNCATED_MAX_TOKENS');
      expect(res.finishReason).toBe('length');
      expect(res.completionTokens).toBe(8192);
      expect(res.reasoningTokens).toBe(5200);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports INVALID_MODEL_JSON cleanly when non-truncated JSON is malformed', async (): Promise<void> => {
    const { dir, pack } = createStubPack();
    try {
      const res = await runPackModel(pack, { id: 'T-3', userPrompt: '建看板' }, async () => ({
        model: 'deepseek-v4-flash',
        usage: { total_tokens: 800, completion_tokens: 120 },
        choices: [{ finish_reason: 'stop', message: { content: '{not-valid-json' } }],
      }));
      expect(res.status).toBe('blocked');
      expect(res.reason).toBe('INVALID_MODEL_JSON');
      expect(res.finishReason).toBe('stop');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detects Beijing peak hours and accounts itemized DeepSeek Flash CNY cost', async (): Promise<void> => {
    expect(isDeepSeekPeakHour(new Date('2026-12-24T02:30:00Z'))).toBe(true); // Thu 10:30 CST
    expect(isDeepSeekPeakHour(new Date('2026-12-24T06:30:00Z'))).toBe(true); // Thu 14:30 CST
    expect(isDeepSeekPeakHour(new Date('2026-12-24T04:30:00Z'))).toBe(false); // Thu 12:30 CST
    expect(isDeepSeekPeakHour(new Date('2026-12-24T11:30:00Z'))).toBe(false); // Thu 19:30 CST
    expect(isDeepSeekPeakHour(new Date('2026-12-26T02:30:00Z'))).toBe(false); // Sat 10:30 CST

    const sampleUsage = {
      promptTokens: 2_000_000,
      promptCacheHitTokens: 1_500_000,
      promptCacheMissTokens: 500_000,
      completionTokens: 250_000,
      reasoningTokens: 150_000,
      totalTokens: 2_250_000,
    };
    const peakCost = estimateDeepSeekFlashCost(sampleUsage, new Date('2026-12-24T06:30:00Z'));
    expect(peakCost.pricingTier).toBe('peak');
    expect(peakCost.costCny).toBe(3.06); // 1.5*0.04 + 0.5*2.0 + 0.25*8.0 = 0.06 + 1.0 + 2.0
    expect(peakCost.offPeakCostCny).toBe(1.53);
    expect(peakCost.cacheHitRatePct).toBe(75);

    const { dir, pack } = createStubPack();
    try {
      const res = await runPackModel(
        pack,
        { id: 'T-4', userPrompt: '建看板' },
        async () => ({
          model: 'deepseek-v4-flash',
          usage: {
            prompt_tokens: 100_000,
            prompt_cache_hit_tokens: 80_000,
            prompt_cache_miss_tokens: 20_000,
            completion_tokens: 10_000,
            completion_tokens_details: { reasoning_tokens: 6_000 },
            total_tokens: 110_000,
          },
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ document: { id: 'p4' } }) } }],
        }),
        6,
        { now: new Date('2026-12-24T12:00:00Z') }, // Thu 20:00 CST off-peak
      );
      expect(res.status).toBe('delivered');
      expect(res.usage).toEqual({
        promptTokens: 100_000,
        promptCacheHitTokens: 80_000,
        promptCacheMissTokens: 20_000,
        completionTokens: 10_000,
        reasoningTokens: 6_000,
        totalTokens: 110_000,
      });
      expect(res.cost?.pricingTier).toBe('off-peak');
      expect(res.cost?.costCny).toBe(0.06); // 0.08*0.02 + 0.02*1.0 + 0.01*4.0 = 0.0616
      expect(res.cost?.peakCostCny).toBe(0.12);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

type CheckpointJson = Record<string, unknown>;

function findSectionComp(doc: CheckpointJson, compId: string): CheckpointJson {
  const sections = doc.sections as Array<{ components: CheckpointJson[] }>;
  for (const sec of sections) {
    const found = sec.components.find((c): boolean => c.id === compId);
    if (found) {
      return found;
    }
  }
  throw new Error(`Missing component ${compId}`);
}

function buildValidCheckpointSolution(caseId: string, seedPage: CheckpointJson): CheckpointJson {
  const doc = structuredClone(seedPage);
  if (caseId === 'cp-01-bar-constant-reference-line') {
    const barProps = findSectionComp(doc, 'region-revenue-bar').props as CheckpointJson;
    (barProps.series as CheckpointJson[]).push({ value: 120_000_000, label: '达标线' });
    return doc;
  }
  if (caseId === 'cp-02-line-dual-axis-bottom-legend') {
    const lineProps = findSectionComp(doc, 'monthly-trend-line').props as CheckpointJson;
    lineProps.dualAxis = true;
    lineProps.echartsOption = { legend: { bottom: 0 }, grid: { bottom: 44, containLabel: true } };
    return doc;
  }
  if (caseId === 'cp-03-bar-stacked-width-palette') {
    const barProps = findSectionComp(doc, 'region-revenue-bar').props as CheckpointJson;
    barProps.stacked = true;
    barProps.echartsOption = {
      color: ['#2563EB', '#10B981'],
      series: [{ barWidth: 20 }, { barWidth: 20 }],
    };
    return doc;
  }
  if (caseId === 'cp-04-pie-radius-legend-no-grid') {
    const pieProps = findSectionComp(doc, 'service-share-pie').props as CheckpointJson;
    pieProps.ring = '45%';
    pieProps.echartsOption = {
      legend: { right: 8, orient: 'vertical' },
      series: [{ radius: ['45%', '72%'] }],
    };
    return doc;
  }
  if (caseId === 'cp-05-long-table-line-second-series-dashed') {
    const lineProps = findSectionComp(doc, 'monthly-trend-line').props as CheckpointJson;
    lineProps.echartsOption = {
      series: [{}, { lineStyle: { type: 'dashed', color: '#D97706' } }],
    };
    return doc;
  }
  if (caseId === 'cp-06-repair-damaged-echarts-option') {
    const barProps = findSectionComp(doc, 'region-revenue-bar').props as CheckpointJson;
    delete barProps.xField;
    delete barProps.echartsOption;
    barProps.title = '区域签约对比';
    barProps.categoryField = 'region-name';
    (barProps.series as CheckpointJson[]).push({ value: 120_000_000, label: '达标线' });
    return doc;
  }
  if (caseId === 'cp-07-repair-visiblewhen-binding-when-sync') {
    const dsMap = doc.dataSources as Record<string, CheckpointJson>;
    const query = (dsMap['region-revenue'].source as CheckpointJson).query as CheckpointJson;
    const bindings = query.filterBindings as Record<string, CheckpointJson>;
    bindings['channel-scope'].when = { filter: 'sales-area', part: 'values', op: 'isNotEmpty' };
    return doc;
  }
  const lineProps = findSectionComp(doc, 'monthly-trend-line').props as CheckpointJson;
  lineProps.smooth = true;
  lineProps.echartsOption = { legend: { top: 0 }, grid: { top: 40, containLabel: true } };
  const barProps = findSectionComp(doc, 'region-revenue-bar').props as CheckpointJson;
  barProps.rounded = true;
  return doc;
}

function makeSyntheticTrial(
  caseId: string,
  tier: 'regression' | 'capability' | 'holdout',
  trial: number,
  passed: boolean,
): CaseEvalResult {
  return {
    caseId,
    caseTitle: caseId,
    tier,
    trial,
    packLabel: 'p1',
    conversationId: `${caseId}-t${trial}`,
    quality: {
      outputPresent: true,
      schemaValid: passed,
      errorCount: passed ? 0 : 1,
      warningCount: 0,
      errorCodes: passed ? [] : ['SCHEMA_ERROR'],
      warningCodes: [],
      noInitial: true,
      noInline: true,
      dataSourceCount: 1,
      headerFilterCount: 1,
      headerLinkedCount: 1,
      headerLinkageRate: 1,
      dynamicCandidateFilterCount: 1,
      searchableFilterCount: 1,
      multiSelectFilterCount: 1,
      hasFilterRows: false,
      querySourceFilterBindingAvg: 1,
      caseChecks: { deterministic: passed },
      qualityScore: passed ? 100 : 40,
    },
    efficiency: computeEfficiencyMetrics([], 5),
  };
}

describe('tier filtering, checkpoint-suite assertions, pass@1/pass^k & doc ablation', (): void => {
  it('defaults unspecified tier to regression and filters suites by tier accurately', (): void => {
    expect(RELAY_EVAL_CASES.every((c): boolean => resolveCaseTier(c) === 'regression')).toBe(true);
    expect(filterCasesByTier(CHECKPOINT_EVAL_SUITE, 'all')).toHaveLength(8);
    expect(resolveSuiteCases('checkpoint', undefined, 'regression')).toHaveLength(4);
    expect(resolveSuiteCases('checkpoint', undefined, 'capability')).toHaveLength(2);
    expect(resolveSuiteCases('checkpoint', undefined, 'holdout')).toHaveLength(2);
    expect((): ReturnType<typeof resolveSuiteCases> =>
      resolveSuiteCases('checkpoint', ['cp-07-repair-visiblewhen-binding-when-sync'], 'regression'),
    ).toThrow(/Unknown eval case/);
  });

  it.each(CHECKPOINT_EVAL_SUITE.map((c): [string, typeof c] => [c.id, c]))(
    'validates checkpoint seed and deterministic check() for %s',
    (id, caseDef): void => {
      const seedPage = requiredFixture(caseDef.seedPage, `${id}.seedPage`);
      const checkFn = requiredFixture(caseDef.check, `${id}.check`);
      const seedParse = parsePage(seedPage);
      if (id === 'cp-06-repair-damaged-echarts-option') {
        expect(seedParse.ok).toBe(false);
      } else {
        expect(seedParse.ok).toBe(true);
        expect(lintPageTables(seedPage).warnings).toEqual([]);
      }

      const rawChecks = checkFn(seedPage, seedPage);
      expect(Object.values(rawChecks).some((ok): boolean => !ok)).toBe(true);

      const solved = buildValidCheckpointSolution(id, seedPage);
      expect(parsePage(solved).ok).toBe(true);
      expect(lintPageTables(solved).warnings).toEqual([]);
      const solvedChecks = checkFn(solved, seedPage);
      expect(Object.values(solvedChecks).every(Boolean)).toBe(true);

      const scored = scoreCaseOutput({
        caseDef,
        packLabel: 'checkpoint-test',
        pageDoc: solved,
        validation: {
          valid: true,
          errorCount: 0,
          warningCount: 0,
          errorCodes: [],
          warningCodes: [],
        },
        efficiency: computeEfficiencyMetrics([], 4),
      });
      expect(scored.tier).toBe(caseDef.tier);
      expect(Object.values(scored.quality.caseChecks).every(Boolean)).toBe(true);
    },
  );

  it('computes pass@1, pass^k and tier summaries accurately across repeated trials', (): void => {
    const trials: CaseEvalResult[] = [
      makeSyntheticTrial('reg-a', 'regression', 1, true),
      makeSyntheticTrial('reg-a', 'regression', 2, true),
      makeSyntheticTrial('reg-a', 'regression', 3, true),
      makeSyntheticTrial('cap-b', 'capability', 1, true),
      makeSyntheticTrial('cap-b', 'capability', 2, true),
      makeSyntheticTrial('cap-b', 'capability', 3, false),
      makeSyntheticTrial('hold-c', 'holdout', 1, false),
      makeSyntheticTrial('hold-c', 'holdout', 2, false),
      makeSyntheticTrial('hold-c', 'holdout', 3, false),
    ];

    const rel = computeRepeatReliability(trials, 3);
    expect(rel.repeats).toBe(3);
    expect(rel.caseCount).toBe(3);
    expect(rel.perCase['reg-a']).toEqual({
      passedTrials: 3,
      totalTrials: 3,
      passAt1: 1,
      passPowK: 1,
      passAllK: true,
    });
    expect(rel.perCase['cap-b']).toEqual({
      passedTrials: 2,
      totalTrials: 3,
      passAt1: 0.6667,
      passPowK: 0,
      passAllK: false,
    });
    expect(rel.perCase['hold-c']).toEqual({
      passedTrials: 0,
      totalTrials: 3,
      passAt1: 0,
      passPowK: 0,
      passAllK: false,
    });
    expect(rel.passAt1).toBe(0.5556);
    expect(rel.passPowK).toBe(0.3333);

    const incomplete = computeRepeatReliability(trials.slice(0, 2), 3);
    expect(incomplete.perCase['reg-a']?.passPowK).toBe(0);
    expect(incomplete.perCase['reg-a']?.passAllK).toBe(false);

    const tiers = summarizeByTier(trials, 3);
    expect(tiers.map((t): string => t.tier)).toEqual(['regression', 'capability', 'holdout']);
    expect(tiers[0]).toMatchObject({ caseCount: 1, trialCount: 3, passAt1: 1, passPowK: 1 });
    expect(tiers[1]).toMatchObject({ caseCount: 1, trialCount: 3, passAt1: 0.6667, passPowK: 0 });
    expect(tiers[2]).toMatchObject({ caseCount: 1, trialCount: 3, passAt1: 0, passPowK: 0 });

    const pack = summarizePackResults('baseline', '/tmp/baseline.tar.gz', trials, 'rel-1', {
      batchId: 'b1',
      source: 'relay',
      model: 'test-model',
      releaseId: 'rel-1',
      caseIds: ['reg-a', 'cap-b', 'hold-c'],
      repeats: 3,
    });
    const reportMd = renderComparisonReport({ runId: 'r1', model: 'test-model', packs: [pack] });
    expect(reportMd).toContain('pass@1');
    expect(reportMd).toContain('pass^k');
    expect(reportMd).toContain('`regression`');
    expect(reportMd).toContain('`capability`');
    expect(reportMd).toContain('`holdout`');
  });

  it('ablates specified reference docs inside unpacked pack dir and rejects path traversal', (): void => {
    const dir = mkdtempSync(join(tmpdir(), 'ablate-pack-'));
    try {
      mkdirSync(join(dir, 'mc-content/components'), { recursive: true });
      writeFileSync(join(dir, 'mc-content/components/barChart.md'), '# bar');
      writeFileSync(join(dir, 'mc-content/components/pieChart.md'), '# pie');
      writeFileSync(join(dir, 'mc-content/components/lineChart.md'), '# line');

      const removed = applyDocAblation(dir, [
        'mc-content/components/barChart.md',
        'components/pieChart.md',
      ]);
      expect(removed).toEqual([
        'mc-content/components/barChart.md',
        'mc-content/components/pieChart.md',
      ]);
      expect(existsSync(join(dir, 'mc-content/components/barChart.md'))).toBe(false);
      expect(existsSync(join(dir, 'mc-content/components/pieChart.md'))).toBe(false);
      expect(existsSync(join(dir, 'mc-content/components/lineChart.md'))).toBe(true);

      expect((): string[] => applyDocAblation(dir, ['../escape.md'])).toThrow(/outside pack root/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
