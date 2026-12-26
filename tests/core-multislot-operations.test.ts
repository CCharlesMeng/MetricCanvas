import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { issueDetails, resolvedFields } from '../metriccanvas-authoring/core/multislot/shared';
import {
  applyPostprocess,
  invokeMultislotOperation,
  MULTISLOT_OPERATIONS,
  MULTISLOT_SELF_TESTS,
  POSTPROCESS_SELF_TESTS,
  runMultislotOperation,
} from '../metriccanvas-authoring/core/multislot/operations';
import { runGovernanceOperation } from '../metriccanvas-authoring/core/page/governance-operations';
import { runAuthoringPageOperation } from '../metriccanvas-authoring/core/page/product';
import { versionPolicy } from '../packages/page/src/version';

type RecordMap = Record<string, unknown>;
interface SampleField extends RecordMap {
  role: string;
  queryField: string;
}
interface QuerySource {
  type: string;
  query: { language: string; body: { dsl_list: RecordMap[] } };
  initial: RecordMap;
  resultScope?: string;
}
interface QueryRecord extends RecordMap {
  source: { fields: Record<string, SampleField>; source: QuerySource };
  rows: RecordMap[];
  totalCount: number | null;
}
interface QueryOperation extends RecordMap {
  adjustments: Array<{ slots: Array<{ missingKeys: unknown; extraKeys: unknown }>; code: string }>;
  issues: Array<{ code: string }>;
}
interface SampleDocument extends RecordMap {
  sections: Array<{
    components: Array<{ id: string; type: string; layout: { span: number }; props: RecordMap }>;
  }>;
}
interface TableDocument extends RecordMap {
  sections: Array<{
    components: Array<{
      data: { prior?: string };
      layout: { span: number };
      props: { columns: Array<{ title?: string; width?: number; field: unknown }> };
    }>;
  }>;
}

const PERIOD_JAN = { start: '2026-01', end: '2026-01', granularity: 'month' } as const;
const PERIOD_AUG = { start: '2026-08', end: '2026-08', granularity: 'month' } as const;

function makeQueryRecord(
  rows: RecordMap[],
  options: {
    totalCount?: number | null;
    status?: string;
    period?: RecordMap;
    resultScope?: string | null;
    order?: RecordMap;
    fields?: Record<string, SampleField>;
    relations?: RecordMap[];
  } = {},
): QueryRecord {
  const fields = options.fields ?? {
    region: { queryField: 'region', type: 'string', role: 'dimension', nullable: false },
    amount: { queryField: 'amount', type: 'number', role: 'measure', nullable: false },
  };
  const dims = Object.entries(fields)
    .filter(([, f]): boolean => f.role === 'dimension')
    .map(([, f]): string => f.queryField);
  const metrics = Object.entries(fields)
    .filter(([, f]): boolean => f.role === 'measure')
    .map(([, f]): string => f.queryField);
  const dslItem: RecordMap = { output_dims: dims, output_metrics: metrics };
  if (options.order) {
    dslItem.order = options.order;
  }
  const rawSource: QuerySource = {
    type: 'query',
    query: { language: 'dqe', body: { dsl_list: [dslItem] } },
    initial: {
      capturedAt: '2026-02-01T00:00:00Z',
      rows,
      totalCount:
        options.totalCount === undefined ? rows.length : (options.totalCount ?? rows.length),
    },
  };
  if (options.resultScope !== null) {
    rawSource.resultScope = options.resultScope ?? 'complete';
  }
  return {
    ...(options.status ? { status: options.status } : {}),
    source: { fields, source: rawSource },
    rows,
    totalCount: options.totalCount === undefined ? rows.length : options.totalCount,
    ...(options.relations ? { relations: options.relations } : {}),
    request: { time: structuredClone(options.period ?? PERIOD_JAN) },
  };
}

function makeMultislotComposePayload(): {
  pageId: string;
  request: {
    title: string;
    layout: string;
    sources: Record<string, string>;
    sections: Array<{
      id: string;
      pattern: string;
      blocks: Array<RecordMap & { pagination?: { mode: string; pageSize?: number } }>;
    }>;
  };
  resultRecords: Record<string, QueryRecord>;
} {
  return {
    pageId: 'multislot-test',
    request: {
      title: '显式合成证据',
      layout: 'dashboard',
      sources: { current: 'current-ref', prior: 'prior-ref' },
      sections: [
        {
          id: 'main',
          pattern: 'custom',
          blocks: [
            {
              id: 'comparison',
              type: 'data',
              component: 'table',
              source: 'current',
              fields: ['region', 'amount'],
              title: '期间对比',
              purpose: 'reconciliation',
              rowKey: 'region',
              tableSlots: { prior: { source: 'prior', fields: ['amount'] } },
              periods: { main: structuredClone(PERIOD_JAN), prior: structuredClone(PERIOD_JAN) },
              pagination: { mode: 'local', pageSize: 5 },
            },
          ],
        },
      ],
    },
    resultRecords: {
      current: makeQueryRecord([
        { region: 'a', amount: 2 },
        { region: 'b', amount: 3 },
      ]),
      prior: makeQueryRecord([
        { region: 'b', amount: 1 },
        { region: 'c', amount: 4 },
      ]),
    },
  };
}

function makeInlineBaseline(): RecordMap {
  return {
    schemaVersion: '6.5',
    layout: 'report',
    id: 'edit-example',
    meta: { description: 'manual-description' },
    dataSources: {
      sales: {
        fields: {
          region: { type: 'string', role: 'dimension' },
          amount: { type: 'number', role: 'measure' },
        },
        source: { type: 'inline', rows: [{ region: '北京市', amount: 12 }] },
      },
      total: {
        fields: {
          amount: { type: 'number', role: 'measure' },
        },
        source: { type: 'inline', rows: [{ amount: 12 }] },
      },
      narrative: {
        fields: {
          summary: { type: 'string', role: 'dimension' },
        },
        source: { type: 'inline', rows: [{ summary: '核心经营指标稳定增长' }] },
      },
    },
    sections: [
      {
        id: 'header',
        container: 'plain',
        components: [
          {
            id: 'page-header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: 'Original', tags: ['manual'] },
          },
        ],
      },
      {
        id: 'main',
        container: 'panel',
        components: [
          {
            id: 'chart',
            type: 'barChart',
            layout: { span: 6 },
            data: { main: 'sales' },
            props: {
              title: 'Chart',
              categoryField: 'region',
              series: [{ field: 'amount', label: 'Manual' }],
              rounded: true,
            },
          },
          {
            id: 'table',
            type: 'table',
            layout: { span: 6 },
            data: { main: 'sales' },
            props: {
              title: 'Table',
              columns: [
                { field: 'region', title: 'Region', width: 150 },
                { field: 'amount', title: 'Amount' },
              ],
            },
          },
          {
            id: 'metric',
            type: 'metricCard',
            layout: { span: 12 },
            data: { main: 'total' },
            props: {
              title: 'Metric',
              rows: [{ label: 'Amount', valueField: 'amount', context: 'Manual context' }],
            },
          },
        ],
      },
    ],
  };
}

describe('MULTISLOT_OPERATIONS descriptors and self-tests', (): void => {
  it('exports compact standalone descriptors for page.compose.v2 and page.edit.v2', (): void => {
    expect(Object.keys(MULTISLOT_OPERATIONS)).toEqual(['page.compose.v2', 'page.edit.v2']);
    for (const op of ['page.compose.v2', 'page.edit.v2'] as const) {
      const desc = MULTISLOT_OPERATIONS[op];
      expect(desc.sideEffects).toBe('none');
      expect(desc.errorCodes.includes('TABLE_SLOT_INCOMPLETE')).toBe(true);
      expect(desc.errorCodes.includes('BASELINE_INVALID')).toBe(true);
      const serialized = JSON.stringify(desc.inputSchema);
      expect(serialized.includes('$ref')).toBe(false);
      expect(serialized.length < 80_000).toBe(true);
    }
  });

  it('passes all 6 MULTISLOT_SELF_TESTS without mutating inputs', (): void => {
    expect(MULTISLOT_SELF_TESTS).toHaveLength(6);
    for (const vector of MULTISLOT_SELF_TESTS) {
      const snapshot = structuredClone(vector);
      const res = runMultislotOperation(vector.operation, vector.input);
      expect(res.status).toBe(vector.expectedStatus);
      if (vector.expectedDiagnostic) {
        const codes = res.diagnostics.map((d): unknown => d.code ?? d.type);
        expect(codes.includes(vector.expectedDiagnostic)).toBe(true);
      }
      expect(vector).toEqual(snapshot);
    }
  });

  it('passes all POSTPROCESS_SELF_TESTS and merges presentation findings in order', (): void => {
    for (const vector of POSTPROCESS_SELF_TESTS) {
      const merged = applyPostprocess(
        vector.operation,
        vector.input,
        vector.result,
        vector.auditResult,
      );
      expect(merged.status).toBe(vector.expectedStatus);
      expect(merged.data.document).toEqual(vector.expectedDocument);
    }

    const payload = makeMultislotComposePayload();
    payload.resultRecords.current.source.fields.amount = {
      queryField: 'amount',
      type: 'number',
      role: 'measure',
      nullable: false,
      unit: '元',
      defaultFormat: 'compact-million-1',
    };
    const audited = runMultislotOperation('page.compose.v2', payload);
    expect(audited.status).toBe('partial');
    expect((audited.data.document as SampleDocument).id).toBe('multislot-test');
    expect(audited.diagnostics.map((d): unknown => d.code)).toContain(
      'PRESENTATION_TOKENS_SCALE_CONFLICT',
    );
  });
});

describe('layer1_replay report chain parity', (): void => {
  it('executes compose.v2 barChart + edit.v2 add_multislot_table and passes validate + lint with 0 warnings', (): void => {
    const fields = {
      region: {
        queryField: '区域',
        type: 'string',
        role: 'dimension',
        nullable: false,
        label: '区域',
      },
      tokens: {
        queryField: 'Tokens请求量',
        type: 'number',
        role: 'measure',
        nullable: false,
        label: 'Tokens请求量',
        unit: 'Tokens',
        defaultFormat: 'compact-million-1',
      },
    };
    const rows = [
      { 区域: '华东', Tokens请求量: 1_200_000 },
      { 区域: '华北', Tokens请求量: 850_000 },
    ];
    const record = makeQueryRecord(rows, { fields, period: PERIOD_AUG });
    const dsId = 'region-tokens';
    const priorId = 'region-tokens-prior';
    const records = { [dsId]: record, [priorId]: structuredClone(record) };

    const composed = runMultislotOperation('page.compose.v2', {
      pageId: 'layer1-report-replay',
      request: {
        title: '区域 Tokens 月度经营报告',
        layout: 'report',
        sources: { [dsId]: dsId, [priorId]: priorId },
        sections: [
          {
            id: 'overview',
            pattern: 'custom',
            blocks: [
              {
                id: 'region-chart',
                type: 'data',
                component: 'barChart',
                source: dsId,
                fields: ['region', 'tokens'],
                title: '各区域 Tokens 请求量',
                purpose: 'comparison',
              },
            ],
          },
        ],
      },
      resultRecords: records,
    });
    expect(composed.status).toBe('ok');
    const composedDoc = composed.data.document as SampleDocument;
    expect(composedDoc.schemaVersion).toBe(versionPolicy.current);

    const edited = runMultislotOperation('page.edit.v2', {
      baseline: composedDoc,
      request: {
        operations: [
          {
            id: 'add-detail',
            type: 'add_multislot_table',
            sectionId: 'overview',
            block: {
              id: 'region-table',
              type: 'data',
              component: 'table',
              source: dsId,
              fields: ['region', 'tokens'],
              title: '各区域 Tokens 期间对比明细',
              purpose: 'reconciliation',
              rowKey: 'region',
              tableSlots: { prior: { source: priorId, fields: ['tokens'] } },
              periods: { main: structuredClone(PERIOD_AUG), prior: structuredClone(PERIOD_AUG) },
              pagination: { mode: 'local', pageSize: 10 },
            },
            resultRefs: { main: dsId, prior: priorId },
          },
        ],
      },
      resultRecords: records,
    });
    expect(edited.status).toBe('ok');
    const finalDoc = edited.data.document as SampleDocument;

    const validated = runAuthoringPageOperation('page.validate', {
      document: finalDoc,
      expectedLayout: 'report',
    });
    expect(validated.status).toBe('ok');

    const linted = runGovernanceOperation('page.lint', { document: finalDoc });
    expect(linted.status).toBe('ok');
    expect((linted.data as RecordMap).warnings).toEqual([]);
  });
});

describe('multislot table rules, coverage, pagination, and extend_multislot_table', (): void => {
  it('computes slot alignment coverage and allows empty auxiliary or empty main+aux slots', (): void => {
    const payload = makeMultislotComposePayload();
    const res = runMultislotOperation('page.compose.v2', payload);
    expect(res.status).toBe('ok');
    const ops = res.data.operations as QueryOperation[];
    const slots = ops[0].adjustments[0].slots;
    expect(slots[1].missingKeys).toBe(1);
    expect(slots[1].extraKeys).toBe(1);

    const emptyAux = makeMultislotComposePayload();
    emptyAux.resultRecords.prior = makeQueryRecord([]);
    const emptyAuxRes = runMultislotOperation('page.compose.v2', emptyAux);
    expect(emptyAuxRes.status).toBe('ok');
    expect(
      (emptyAuxRes.data.operations as QueryOperation[])[0].adjustments[0].slots[1].missingKeys,
    ).toBe(2);
  });

  it('enforces duplicate/invalid keys, period mismatch, missing evidence, and query pagination windows', (): void => {
    const cases: Array<[() => RecordMap, string]> = [
      [
        (): ReturnType<typeof makeMultislotComposePayload> => {
          const p = makeMultislotComposePayload();
          p.resultRecords.prior = makeQueryRecord([
            { region: 'a', amount: 1 },
            { region: 'a', amount: 2 },
          ]);
          return p;
        },
        'TABLE_SLOT_KEY_DUPLICATE',
      ],
      [
        (): ReturnType<typeof makeMultislotComposePayload> => {
          const p = makeMultislotComposePayload();
          p.resultRecords.prior = makeQueryRecord([{ amount: 1 }]);
          return p;
        },
        'TABLE_SLOT_KEY_INVALID',
      ],
      [
        (): ReturnType<typeof makeMultislotComposePayload> => {
          const p = makeMultislotComposePayload();
          p.resultRecords.prior = makeQueryRecord([{ region: 'b', amount: 1 }], {
            status: 'failed',
          });
          return p;
        },
        'TABLE_SLOT_EVIDENCE_REQUIRED',
      ],
      [
        (): ReturnType<typeof makeMultislotComposePayload> => {
          const p = makeMultislotComposePayload();
          p.resultRecords.prior = makeQueryRecord([{ region: 'b', amount: 1 }], {
            period: { start: '2025-01', end: '2025-01', granularity: 'month' },
          });
          return p;
        },
        'TABLE_SLOT_PERIOD_MISMATCH',
      ],
      [
        (): ReturnType<typeof makeMultislotComposePayload> => {
          const p = makeMultislotComposePayload();
          delete p.request.sections[0].blocks[0].pagination;
          p.resultRecords.current.totalCount = 20;
          return p;
        },
        'TABLE_SLOT_PAGINATION_UNVERIFIED',
      ],
    ];
    for (const [buildPayload, expectedCode] of cases) {
      const res = runMultislotOperation('page.compose.v2', buildPayload());
      expect(res.status).toBe('error');
      const opCode = (res.data.operations as QueryOperation[])[0].issues[0].code;
      expect(opCode).toBe(expectedCode);
    }

    const queryPaged = makeMultislotComposePayload();
    queryPaged.request.sections[0].blocks[0].pagination = { mode: 'query' };
    queryPaged.resultRecords.current = makeQueryRecord(
      [
        { region: 'a', amount: 2 },
        { region: 'b', amount: 3 },
      ],
      { totalCount: 20, resultScope: null, order: { offset: 0, limit: 2 } },
    );
    const okQueryPaged = runMultislotOperation('page.compose.v2', queryPaged);
    expect(okQueryPaged.status).toBe('ok');
  });

  it.each([
    { fields: ['region', 'amount'], status: 'ok' },
    { fields: ['region'], status: 'error' },
  ])('checks omitted main slots when extending with $fields', ({ fields, status }): void => {
    const payload = makeMultislotComposePayload();
    const columns = [{ field: 'region' }, { field: { field: 'amount' }, width: 185 }];
    const baseline = {
      id: 'extend-implicit-main',
      schemaVersion: versionPolicy.current,
      layout: 'dashboard',
      dataSources: { current: payload.resultRecords.current.source },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'comparison',
              type: 'table',
              data: { main: 'current' },
              layout: { span: 12 },
              props: { title: '期间对比', columns },
            },
          ],
        },
      ],
    };
    const edited = runMultislotOperation('page.edit.v2', {
      baseline,
      request: {
        operations: [
          {
            id: 'extend',
            type: 'extend_multislot_table',
            componentId: 'comparison',
            block: { ...payload.request.sections[0].blocks[0], fields },
            resultRefs: { main: 'current', prior: 'prior' },
          },
        ],
      },
      resultRecords: payload.resultRecords,
    });
    expect(edited.status).toBe(status);
    if (status === 'ok') {
      expect(edited.data.document).toHaveProperty('sections.0.components.0.props.columns', [
        ...columns,
        expect.objectContaining({ field: { data: 'prior', field: 'amount' } }),
      ]);
    } else {
      expect(edited.data.document).toBeNull();
      expect(edited.diagnostics).toContainEqual(
        expect.objectContaining({ code: 'TABLE_SLOT_CONFIGURATION_INVALID' }),
      );
    }
  });

  it.each([
    { mainStatus: 'pending', priorRef: 'prior', status: 'error' },
    { mainStatus: 'ready', priorRef: 'prior', status: 'error' },
    { mainStatus: 'ready', priorRef: 'current', status: 'ok' },
  ])(
    'keeps same-source evidence consistent for $mainStatus and $priorRef',
    ({ mainStatus, priorRef, status }): void => {
      const payload = makeMultislotComposePayload();
      payload.resultRecords.current.status = mainStatus;
      const block = {
        ...payload.request.sections[0].blocks[0],
        tableSlots: { prior: { source: 'current', fields: ['amount'] } },
      };
      const edited = runMultislotOperation('page.edit.v2', {
        baseline: { ...makeInlineBaseline(), schemaVersion: versionPolicy.current },
        request: {
          operations: [
            {
              id: 'add',
              type: 'add_multislot_table',
              sectionId: 'main',
              block,
              resultRefs: { main: 'current', prior: priorRef },
            },
          ],
        },
        resultRecords: payload.resultRecords,
      });
      expect(edited.status).toBe(status);
      if (status === 'error') {
        expect(edited.data.document).toBeNull();
        expect(edited.diagnostics).toContainEqual(
          expect.objectContaining({
            code: 'DATA_SOURCE_CONFLICT',
            path: '/operations/0/resultRefs/prior',
          }),
        );
      }
    },
  );

  it.each([
    { noteId: 'manual', body: '保留原文', values: [1], refresh: false },
    { noteId: 'manual', body: '保留原文', values: null, refresh: false },
    { noteId: 'comparison', body: undefined, values: ['a'], refresh: false },
    { noteId: 'manual', body: '保留原文', values: ['a'], refresh: true },
  ])(
    'checks scope note on $noteId with $values before removing any component',
    ({ noteId, body, values, refresh }): void => {
      const { current } = makeMultislotComposePayload().resultRecords;
      const { initial: _initial, ...source } = current.source.source;
      const member = {
        sourceId: 'current',
        source: { ...current.source, source },
        request: {
          businessDomain: '销售',
          groupBy: ['region'],
          filters: [{ dimension: 'region', values }],
        },
      };
      const members = values === null ? null : { comparison: member };
      const edited = runMultislotOperation('page.edit.v2', {
        ...MULTISLOT_SELF_TESTS[1].input,
        scopeAnnotations: { [noteId]: { body, members } },
      });
      expect(edited.status).toBe('ok');
      const expected = refresh
        ? '数据口径：\n销售；未指定 至 未指定；未指定粒度；按region；region=a'
        : '保留原文';
      expect(edited.data.document).toMatchObject({
        sections: [
          { id: 'header' },
          { components: [{ id: 'manual', props: { body: expected } }, { id: 'comparison' }] },
        ],
      });
      if (refresh) {
        expect(edited.data.scopeAnnotations).toMatchObject({ manual: { body: expected, members } });
      } else {
        expect(edited.data.adjustments).toContainEqual(
          expect.objectContaining({ code: 'SCOPE_NOTE_REVIEW_REQUIRED' }),
        );
      }
    },
  );

  it('extends an existing table while preserving manual column overrides and layout span', (): void => {
    const payload = makeMultislotComposePayload();
    const composed = runMultislotOperation('page.compose.v2', payload);
    const baseline = structuredClone(composed.data.document as TableDocument);
    const table = baseline.sections[1].components[0];
    delete table.data.prior;
    table.props.columns = table.props.columns.slice(0, 2);
    table.props.columns[1].title = '人工标题';
    table.props.columns[1].width = 180;
    table.layout.span = 6;
    const before = structuredClone(baseline);

    const edited = runMultislotOperation('page.edit.v2', {
      baseline,
      request: {
        operations: [
          {
            id: 'extend',
            type: 'extend_multislot_table',
            componentId: 'comparison',
            block: payload.request.sections[0].blocks[0],
            resultRefs: { main: 'current', prior: 'prior' },
          },
        ],
      },
      resultRecords: payload.resultRecords,
    });
    expect(edited.status).toBe('ok');
    const actual = (edited.data.document as TableDocument).sections[1].components[0];
    expect(actual.layout.span).toBe(6);
    expect(actual.props.columns.slice(0, 2)).toEqual(
      before.sections[1].components[0].props.columns,
    );
    expect(actual.props.columns[2].field).toEqual({ data: 'prior', field: 'amount' });
    expect(baseline).toEqual(before);
  });
});

function buildRichReportFixtures(): {
  kpiRecord: ReturnType<typeof makeQueryRecord>;
  trendRecord: ReturnType<typeof makeQueryRecord>;
} {
  const kpiFields = {
    region: {
      queryField: 'region',
      type: 'string',
      role: 'dimension',
      nullable: false,
      label: '区域',
    },
    revenue: {
      queryField: 'revenue',
      type: 'number',
      role: 'measure',
      nullable: false,
      label: '收入',
      unit: '元',
    },
    yoy: {
      queryField: 'yoy',
      type: 'number',
      role: 'measure',
      nullable: false,
      label: '同比',
      unit: '%',
      defaultFormat: 'percent-1',
    },
  };
  const kpiRecord = makeQueryRecord(
    [
      { region: '华东', revenue: 500, yoy: 0.12 },
      { region: '华北', revenue: 300, yoy: -0.05 },
    ],
    {
      fields: kpiFields,
      relations: [
        {
          evidenceRef: 'rel-1',
          primaryField: 'revenue',
          changeField: 'yoy',
          match: { field: 'region', equals: '华东' },
        },
      ],
    },
  );
  const trendRecord = makeQueryRecord(
    [
      { dt: '2026-01', visits: 100 },
      { dt: '2026-02', visits: 140 },
    ],
    {
      fields: {
        dt: {
          queryField: 'dt',
          type: 'date',
          role: 'dimension',
          nullable: false,
          label: '月份',
        },
        visits: {
          queryField: 'visits',
          type: 'number',
          role: 'measure',
          nullable: false,
          label: '访问量',
        },
      },
    },
  );
  return { kpiRecord, trendRecord };
}

function buildRichReportRequest(): Record<string, unknown> {
  return {
    title: '多组件经营周报',
    layout: 'report',
    sources: { kpi: 'r-kpi', trend: 'r-trend' },
    sections: [
      {
        id: 'sec-1',
        pattern: 'overview-with-trend',
        blocks: [
          {
            id: 'east-kpi',
            type: 'data',
            component: 'metricCard',
            source: 'kpi',
            fields: ['revenue', 'yoy'],
            match: { field: 'region', equals: '华东' },
            title: '华东收入',
            purpose: 'primary-value',
            presentation: {
              kind: 'metric-summary',
              metrics: [
                {
                  field: 'revenue',
                  label: '华东收入',
                  changes: [{ field: 'yoy', label: '同比', evidenceRef: 'rel-1' }],
                },
              ],
            },
          },
          {
            id: 'visit-line',
            type: 'data',
            component: 'lineChart',
            source: 'trend',
            fields: ['dt', 'visits'],
            title: '访问趋势',
            purpose: 'trend',
          },
          {
            id: 'share-pie',
            type: 'data',
            component: 'pieChart',
            source: 'kpi',
            fields: ['region', 'revenue'],
            title: '区域收入占比',
            purpose: 'distribution',
            width: 'half',
          },
          {
            id: 'rank-card',
            type: 'data',
            component: 'rankingCard',
            source: 'kpi',
            fields: ['region', 'revenue'],
            title: '区域排行',
            purpose: 'ranking',
            width: 'half',
          },
          {
            id: 'summary-note',
            type: 'text',
            title: '结论',
            body: '华东保持领先。',
          },
        ],
      },
    ],
  };
}

function buildRichEditOperations(relatedSales: Record<string, unknown>): Record<string, unknown>[] {
  return [
    {
      id: 'op-text',
      type: 'add_text',
      componentId: 'added-text',
      sectionId: 'main',
      body: '补充说明',
      variant: 'insight',
    },
    {
      id: 'op-field-text',
      type: 'add_field_text',
      componentId: 'added-ft',
      sectionId: 'main',
      dataSourceId: 'narrative',
      fieldId: 'summary',
    },
    {
      id: 'op-map',
      type: 'add_map_chart',
      componentId: 'china-map',
      sectionId: 'main',
      dataSourceId: 'sales',
      nameField: 'region',
      valueField: 'amount',
      map: 'china',
    },
    {
      id: 'op-comp',
      type: 'add_composite_card',
      componentId: 'comp-card',
      sectionId: 'main',
      children: [{ componentId: 'inner-kpi', componentType: 'metricCard', dataSourceId: 'total' }],
    },
    {
      id: 'op-tabs',
      type: 'add_tab_container',
      componentId: 'tabs-1',
      sectionId: 'main',
      tabs: [
        {
          id: 'tab-sales',
          label: '销售明细',
          children: [{ componentId: 'tab-table', componentType: 'table', dataSourceId: 'sales' }],
        },
      ],
    },
    {
      id: 'op-ai',
      type: 'add_ai_summary',
      componentId: 'ai-1',
      sectionId: 'main',
      generation: 'runtime_sse',
      promptTemplate: '请总结经营表现',
      relatedData: relatedSales,
    },
    {
      id: 'op-link',
      type: 'set_table_link',
      componentId: 'table',
      fieldId: 'region',
      navigate: {
        href: '/detail',
        query: { region: { source: 'row', field: 'region' } },
      },
    },
    {
      id: 'op-type',
      type: 'change_component_type',
      componentId: 'chart',
      componentType: 'lineChart',
    },
  ];
}

function buildTolerantComposeInput(): Record<string, unknown> {
  const record = makeQueryRecord([{ region: '华东', amount: 10 }]);
  record.source.source.query.body.dsl_list[0].filter = {
    time: { period: 'month', start: '2026-01', end: '2026-01' },
  };
  return {
    pageId: 'tolerant-compose',
    request: {
      title: '容错与日期筛选',
      layout: 'invalid-layout',
      sources: { 'main-src': 'ref-1' },
      sections: [
        {
          id: 'sec',
          title: null,
          container: 'bad-container',
          blocks: [
            {
              id: 'fallback-comp',
              type: 'data',
              component: 'unknownChartType',
              source: 'main-src',
              fields: ['region', 'amount'],
              title: '回退表格',
              width: 'bad-width',
              presentation: null,
            },
          ],
        },
      ],
      dateFilters: [
        {
          id: 'df-op',
          type: 'add_date_filter',
          filterId: 'period-filter',
          headerId: 'page-header',
          declaration: {
            type: 'timeRange',
            precision: 'month',
            label: '月份',
            default: { from: '2026-01', to: '2026-01' },
          },
          bindings: [{ dataSourceId: 'main-src', target: 'time' }],
        },
      ],
    },
    resultRecords: { 'main-src': record },
  };
}

function buildPartialEditOperations(): Record<string, unknown>[] {
  return [
    {
      id: 'add-dim',
      type: 'add_dimension_filter',
      filterId: 'region-filter',
      dimension: 'region',
      label: '区域',
      bindings: [{ dataSourceId: 'main-src', queryField: 'region' }],
    },
    {
      id: 'bad-op',
      type: 'set_title',
      componentId: 'missing-comp',
      title: '不存在',
    },
    {
      id: 'skipped-op',
      type: 'set_title',
      componentId: 'fallback-comp',
      title: '跳过',
      dependsOn: ['bad-op'],
    },
    {
      id: 'add-sec',
      type: 'add_section',
      sectionId: 'notes',
      title: '备注分区',
      blocks: [{ id: 'sec-note', type: 'text', body: '新增分区文本', purpose: 'explanation' }],
    },
  ];
}

describe('component families, presentations, filters, and controlled edits', (): void => {
  it('composes metricCard (metric-summary + match), barChart, lineChart, pieChart, rankingCard, table, and text', (): void => {
    const { kpiRecord, trendRecord } = buildRichReportFixtures();
    const res = runMultislotOperation('page.compose.v2', {
      pageId: 'rich-report',
      request: buildRichReportRequest(),
      resultRecords: { kpi: kpiRecord, trend: trendRecord },
    });
    expect(res.status).toBe('ok');
    const doc = res.data.document as SampleDocument;
    const types = doc.sections[1].components.map((c): string => c.type);
    expect(types).toEqual(['metricCard', 'lineChart', 'pieChart', 'rankingCard', 'text']);
    expect(runAuthoringPageOperation('page.validate', { document: doc }).status).toBe('ok');
  });

  it('supports text, fieldText, mapChart, compositeCard, tabContainer, aiSummary, and presentation edits', (): void => {
    const baseline = makeInlineBaseline();
    const relatedSales = {
      sales: {
        source: 'sales',
        description: '区域销售数据',
        fields: [{ field: 'amount', term: '销售额' }],
      },
    };
    const deniedSummary = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      summaryEnabled: false,
      request: {
        operations: [
          {
            id: 'ai-denied',
            type: 'add_ai_summary',
            componentId: 'ai-1',
            sectionId: 'main',
            generation: 'runtime_sse',
            promptTemplate: '总结 {{sales}}',
            relatedData: relatedSales,
          },
        ],
      },
    });
    expect(deniedSummary.status).toBe('error');
    expect(deniedSummary.diagnostics[0].code).toBe('RUNTIME_SUMMARY_CONFIG_REQUIRED');

    const richEdit = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      summaryEnabled: true,
      request: { operations: buildRichEditOperations(relatedSales) },
    });
    expect(richEdit.status).toBe('ok');
    const doc = richEdit.data.document as SampleDocument;
    expect(runAuthoringPageOperation('page.validate', { document: doc }).status).toBe('ok');
  });

  it('isolates query-paginated sources on add_result_component and refreshes scopeAnnotations', (): void => {
    const pagedRecord = makeQueryRecord(
      [
        { region: '华东', amount: 10 },
        { region: '华北', amount: 20 },
      ],
      { totalCount: 10, resultScope: null, order: { offset: 0, limit: 2 } },
    );
    const composed = runMultislotOperation('page.compose.v2', {
      pageId: 'paged-isolation',
      request: {
        title: '分页隔离测试',
        layout: 'report',
        sources: { 'paged-src': 'ref-paged' },
        sections: [
          {
            id: 'main',
            pattern: 'custom',
            blocks: [
              {
                id: 'paged-table',
                type: 'data',
                component: 'table',
                source: 'paged-src',
                fields: ['region', 'amount'],
                title: '明细表',
                purpose: 'reconciliation',
              },
            ],
          },
        ],
      },
      resultRecords: { 'paged-src': pagedRecord },
    });
    expect(composed.status).toBe('ok');
    const baseDoc = composed.data.document as SampleDocument;
    expect(baseDoc.sections[1].components[0].props.pagination).toEqual({ mode: 'query' });

    baseDoc.sections[1].components.push({
      id: 'scope-untracked',
      type: 'text',
      layout: { span: 12 },
      props: { body: '旧数据口径说明' },
    });

    const chartRecord = makeQueryRecord(
      [
        { region: '华东', amount: 10 },
        { region: '华北', amount: 20 },
      ],
      { resultScope: null, order: {} },
    );
    const edited = runMultislotOperation('page.edit.v2', {
      baseline: baseDoc,
      resultRecords: { 'chart-ref': chartRecord },
      request: {
        operations: [
          {
            id: 'add-res',
            type: 'add_result_component',
            sectionId: 'main',
            resultRef: 'chart-ref',
            block: {
              id: 'isolated-chart',
              type: 'data',
              component: 'barChart',
              source: 'paged-src',
              fields: ['region', 'amount'],
              title: '新增对比图',
              purpose: 'comparison',
            },
          },
          {
            id: 'switch-layout',
            type: 'set_page_layout',
            layout: 'dashboard',
          },
        ],
      },
    });
    expect(edited.status).toBe('ok');
    const opAdjustments = (edited.data.operations as QueryOperation[])[0]
      .adjustments as RecordMap[];
    expect(opAdjustments[0].code).toBe('SOURCE_ISOLATED_FOR_QUERY_PAGINATION');
    const pageAdjustments = (edited.data.adjustments as RecordMap[]).map((a): unknown => a.code);
    expect(pageAdjustments).toContain('SCOPE_NOTE_REVIEW_REQUIRED');
    expect((edited.data.document as SampleDocument).layout).toBe('dashboard');
  });

  it('handles date/dimension filters, section ops, partial rollback, input tolerance, and evaluation checks', (): void => {
    const tolerantCompose = runMultislotOperation('page.compose.v2', buildTolerantComposeInput());
    expect(tolerantCompose.status).toBe('ok');
    const adjustments = (tolerantCompose.data.adjustments as RecordMap[]).map(
      (a): unknown => a.code,
    );
    expect(adjustments).toContain('COMPONENT_FALLBACK_TABLE');
    expect(adjustments).toContain('PRESENTATION_DEFAULTED');
    expect(adjustments).toContain('OPTIONAL_NULL_OMITTED');

    const baseDoc = tolerantCompose.data.document as SampleDocument;
    const partialEdit = runMultislotOperation('page.edit.v2', {
      baseline: baseDoc,
      resultRecords: {},
      request: { operations: buildPartialEditOperations() },
    });
    expect(partialEdit.status).toBe('partial');
    const statuses = (partialEdit.data.operations as QueryOperation[]).map(
      (o): unknown => o.status,
    );
    expect(statuses).toEqual(['applied', 'failed', 'skipped', 'applied']);

    const badEval = runMultislotOperation('page.compose.v2', {
      ...MULTISLOT_SELF_TESTS[3].input,
      evaluation: { instant: 'not-an-instant', timeZone: 'Asia/Shanghai' },
    });
    expect(badEval.status).toBe('error');
    expect(badEval.diagnostics[0].code).toBe('INVALID_EVALUATION_CONTEXT');

    const unsupported = runMultislotOperation('page.unknown', {});
    expect(unsupported.status).toBe('error');
    expect(unsupported.diagnostics[0].code).toBe('OPERATION_UNSUPPORTED');
  });

  it('bundles cleanly with esbuild into a standalone ESM module with zero runtime fs reads', async (): Promise<void> => {
    const result = await build({
      entryPoints: ['metriccanvas-authoring/core/multislot/operations.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: 'node22',
    });
    expect(result.outputFiles).toHaveLength(1);
    const code = result.outputFiles[0].text;
    expect(code.includes('readFileSync')).toBe(false);
    expect(code.includes('page.compose.v2')).toBe(true);
    expect(code.includes('page.edit.v2')).toBe(true);
  });

  it('matches invokeMultislotOperation status and diagnostics on single-source compose', (): void => {
    const payload = makeMultislotComposePayload();
    const block = payload.request.sections[0].blocks[0];
    delete block.tableSlots;
    delete block.rowKey;
    delete block.periods;
    delete block.pagination;
    const invoked = invokeMultislotOperation('page.compose.v2', payload);
    expect(invoked.status).toBe('ok');
    expect(invoked.data.saveStatus).toBe('not_requested');
  });
});

it('preserves own field names and limits issue guidance to declared codes', (): void => {
  const key = '__proto__';
  const field = { type: 'string', role: 'dimension' };
  const flat = resolvedFields({ [key]: field }, '/fields');
  const grouped = resolvedFields({ dimensions: { [key]: { type: 'string' } } }, '/fields');
  for (const result of [flat, grouped]) {
    expect(result.issues).toEqual([]);
    expect(Object.entries(result.fields)).toEqual([[key, field]]);
    expect(Object.getPrototypeOf(result.fields)).toBe(Object.prototype);
  }
  expect(Object.entries(grouped.paths)).toEqual([[key, '/fields/dimensions/__proto__']]);
  expect(issueDetails('constructor')).toMatchObject({ action: 'correct_affected_input' });
});

describe('Lane C: 双入口编辑意图保全与批量完成度解耦（问题 01 / 02 / 07 / 03）', (): void => {
  function makeIntentRichBaseline(): RecordMap {
    return {
      schemaVersion: versionPolicy.current,
      layout: 'dashboard',
      id: 'lane-c-intent-baseline',
      params: {
        query: {
          times: [
            {
              id: 'report-month',
              granularity: 'month',
              required: true,
              start: '2026-01',
              end: '2026-03',
            },
          ],
        },
      },
      filters: [
        {
          id: 'region-filter',
          type: 'dimension',
          dimension: 'region',
          label: '区域',
          emptyLabel: '全部区域',
          default: ['华东'],
          hint: '点击选择区域',
        },
        {
          id: 'period-filter',
          type: 'timeRange',
          precision: 'month',
          label: '统计月份',
          initialParam: 'report-month',
          hint: '默认一季度',
        },
        {
          id: 'snapshot-date',
          type: 'timePoint',
          granularity: 'month',
          label: '快照月',
          default: '2026-03',
          min: '2025-01',
        },
        {
          id: 'amount-range',
          type: 'numberRange',
          label: '金额范围',
          visible: true,
          default: { from: 10, to: 500 },
          constraints: { min: 0, max: 1000, bounds: 'inclusive' },
          hint: '按消耗额过滤',
        },
      ],
      dataSources: {
        perf: {
          fields: {
            month: { queryField: '月份', type: 'date', role: 'dimension', label: '月份' },
            region: { queryField: '区域', type: 'string', role: 'dimension', label: '区域' },
            channel: { queryField: '渠道', type: 'string', role: 'dimension', label: '渠道' },
            actual: {
              queryField: '实际消耗',
              type: 'number',
              role: 'measure',
              label: '实际消耗',
              unit: '元',
            },
            budget: {
              queryField: '预算',
              type: 'number',
              role: 'measure',
              label: '预算',
              unit: '元',
            },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['月份', '区域', '渠道'],
                    output_metrics: ['实际消耗', '预算'],
                    filter: { time: { period: 'month' }, dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'region-filter': { target: 'dimension', queryField: '区域' },
                'period-filter': { target: 'time' },
                'snapshot-date': { target: 'timePoint', queryField: '月份' },
                'amount-range': { target: 'numberRange', metric: '实际消耗' },
              },
            },
            initial: {
              capturedAt: '2026-04-01T00:00:00Z',
              rows: [
                { 月份: '2026-01-01', 区域: '华东', 渠道: '直客', 实际消耗: 120, 预算: 150 },
                { 月份: '2026-02-01', 区域: '华南', 渠道: '代理', 实际消耗: 90, 预算: 100 },
              ],
              totalCount: 2,
            },
          },
        },
        secondary: {
          fields: {
            region: { queryField: '区域', type: 'string', role: 'dimension', label: '区域' },
            actual: {
              queryField: '实际消耗',
              type: 'number',
              role: 'measure',
              label: '实际消耗',
              unit: '元',
            },
          },
          source: {
            type: 'query',
            resultScope: 'complete',
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['区域'],
                    output_metrics: ['实际消耗'],
                    filter: { time: { period: 'month' }, dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'region-filter': { target: 'dimension', queryField: '区域' },
                'period-filter': { target: 'time' },
                'amount-range': { target: 'numberRange', metric: '实际消耗' },
              },
            },
            initial: {
              capturedAt: '2026-04-01T00:00:00Z',
              rows: [{ 区域: '华东', 实际消耗: 120 }],
              totalCount: 1,
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          container: 'panel',
          components: [
            {
              id: 'grouped-bar',
              type: 'barChart',
              layout: { span: 6 },
              data: { main: 'perf' },
              props: {
                title: '渠道消耗',
                categoryField: 'region',
                seriesField: 'channel',
                series: [{ field: 'actual', label: '实际消耗（自定义）' }],
                rounded: true,
                horizontal: true,
                actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
              },
            },
            {
              id: 'detail-table',
              type: 'table',
              layout: { span: 6 },
              data: { main: 'perf' },
              props: {
                title: '消耗明细表',
                subtitle: '含搜索与导出',
                fit: 'container',
                toolbar: {
                  search: { fields: ['region', 'channel'], placeholder: '搜区域或渠道' },
                  export: { format: 'xlsx', filename: '消耗明细' },
                },
                columns: [
                  { field: 'region', title: '区域', width: 140, fixed: 'left' },
                  { field: 'actual', title: '实际消耗', align: 'right' },
                ],
              },
            },
            {
              id: 'single-metric',
              type: 'metricCard',
              layout: { span: 12 },
              data: { main: 'secondary' },
              props: {
                title: '华东消耗',
                variant: 'primaryDetail',
                showTrendArrows: true,
                rows: [{ label: '实际消耗', valueField: 'actual', context: 'Q1累计', unit: '元' }],
              },
            },
          ],
        },
      ],
    };
  }

  it('问题 01：page.edit.v2 change_component_type 保全已选度量子集、seriesField、非首维度、自定义标签与 droppedProps', (): void => {
    const baseline = makeIntentRichBaseline();
    const toLine = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'bar-to-line',
            type: 'change_component_type',
            componentId: 'grouped-bar',
            componentType: 'lineChart',
          },
        ],
      },
    });
    expect(toLine.status).toBe('ok');
    const lineDoc = toLine.data.document as SampleDocument;
    const lineChart = lineDoc.sections[0].components[0];
    expect(lineChart.type).toBe('lineChart');
    expect(lineChart.props).toEqual({
      title: '渠道消耗',
      xField: 'region',
      seriesField: 'channel',
      series: [{ field: 'actual', label: '实际消耗（自定义）' }],
      actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
    });
    const opOutcome = (toLine.data.operations as Array<{ adjustments: string[] }>)[0];
    expect(opOutcome.adjustments).toEqual(['props.horizontal', 'props.rounded']);

    // 降维到 pieChart 时保留主维度与单度量，并在 adjustments 中显式记录被裁剪的 props.seriesField
    const toPie = runMultislotOperation('page.edit.v2', {
      baseline: lineDoc,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'line-to-pie',
            type: 'change_component_type',
            componentId: 'grouped-bar',
            componentType: 'pieChart',
          },
        ],
      },
    });
    expect(toPie.status).toBe('ok');
    const pieDoc = toPie.data.document as SampleDocument;
    expect(pieDoc.sections[0].components[0].props).toEqual({
      title: '渠道消耗',
      categoryField: 'region',
      valueField: 'actual',
      actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
    });
    expect((toPie.data.operations as Array<{ adjustments: string[] }>)[0].adjustments).toEqual([
      'props.seriesField',
    ]);
  });

  function applyToolbarSearchAndExportPatch(baseline: RecordMap): SampleDocument {
    const updateSearchOnly = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'patch-search',
            type: 'set_properties',
            componentId: 'detail-table',
            properties: {
              toolbar: { search: { fields: ['region'], placeholder: '仅搜区域' } },
            },
          },
        ],
      },
    });
    expect(updateSearchOnly.status).toBe('ok');
    const doc1 = updateSearchOnly.data.document as SampleDocument;
    expect(doc1.sections[0].components[1].props.toolbar).toEqual({
      search: { fields: ['region'], placeholder: '仅搜区域' },
      export: { format: 'xlsx', filename: '消耗明细' },
    });

    const updateExportOnly = runMultislotOperation('page.edit.v2', {
      baseline: doc1,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'patch-export',
            type: 'set_properties',
            componentId: 'detail-table',
            properties: {
              toolbar: { export: { format: 'xlsx', filename: '新文件名' } },
            },
          },
        ],
      },
    });
    expect(updateExportOnly.status).toBe('ok');
    const doc2 = updateExportOnly.data.document as SampleDocument;
    expect(doc2.sections[0].components[1].props.toolbar).toEqual({
      search: { fields: ['region'], placeholder: '仅搜区域' },
      export: { format: 'xlsx', filename: '新文件名' },
    });
    return doc2;
  }

  function applyLocalFilterDeclarationUpdates(baseline: RecordMap): RecordMap {
    const localOnly = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'upd-dim-label',
            type: 'update_dimension_filter',
            filterId: 'region-filter',
            changes: { label: '业务大区', hint: null, emptyLabel: null },
          },
          {
            id: 'upd-range-label',
            type: 'update_date_filter',
            filterId: 'period-filter',
            changes: { label: '考核周期', hint: null },
          },
          {
            id: 'upd-point-label',
            type: 'update_date_filter',
            filterId: 'snapshot-date',
            changes: { label: '统计快照月', min: null },
          },
          {
            id: 'upd-num-label',
            type: 'update_number_range_filter',
            filterId: 'amount-range',
            changes: { label: '消耗区间（元）', hint: null, constraints: null },
          },
        ],
      },
    });
    expect(localOnly.status).toBe('ok');
    return localOnly.data.document as RecordMap;
  }

  it('问题 02：table.props.toolbar 支持 search/export 单项合并保留既有子项', (): void => {
    applyToolbarSearchAndExportPatch(makeIntentRichBaseline());
  });

  it('问题 02：table.props.toolbar 与组件/列/指标行可选属性支持 null 显式删除', (): void => {
    const baseline = makeIntentRichBaseline();
    const doc2 = applyToolbarSearchAndExportPatch(baseline);

    // 显式删除 toolbar.search: null（保留 export），并同时测试组件/列/指标行可选属性 null 删除
    const deleteSubItems = runMultislotOperation('page.edit.v2', {
      baseline: doc2,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'del-search-and-subtitle',
            type: 'set_properties',
            componentId: 'detail-table',
            properties: { toolbar: { search: null }, subtitle: null, fit: null },
          },
          {
            id: 'del-col-props',
            type: 'set_table_column',
            componentId: 'detail-table',
            fieldId: 'region',
            properties: { width: null, fixed: null },
          },
          {
            id: 'del-metric-row-props',
            type: 'set_metric_row',
            componentId: 'single-metric',
            index: 0,
            properties: { context: null, unit: null },
          },
        ],
      },
    });
    expect(deleteSubItems.status).toBe('ok');
    const doc3 = deleteSubItems.data.document as SampleDocument;
    const tableProps = doc3.sections[0].components[1].props;
    expect(tableProps.toolbar).toEqual({ export: { format: 'xlsx', filename: '新文件名' } });
    expect(tableProps).not.toHaveProperty('subtitle');
    expect(tableProps).not.toHaveProperty('fit');
    expect((tableProps.columns as RecordMap[])[0]).toEqual({ field: 'region', title: '区域' });
    expect((doc3.sections[0].components[2].props.rows as RecordMap[])[0]).toEqual({
      label: '实际消耗',
      valueField: 'actual',
    });

    // 删除最后一个子项 export: null 时自动移除空 toolbar；直接传 toolbar: null 也可显式删除整块 toolbar
    const deleteLastSub = runMultislotOperation('page.edit.v2', {
      baseline: doc3,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'del-export',
            type: 'set_properties',
            componentId: 'detail-table',
            properties: { toolbar: { export: null } },
          },
        ],
      },
    });
    expect(deleteLastSub.status).toBe('ok');
    expect(
      (deleteLastSub.data.document as SampleDocument).sections[0].components[1].props,
    ).not.toHaveProperty('toolbar');

    const deleteWholeToolbar = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'del-whole-toolbar',
            type: 'set_properties',
            componentId: 'detail-table',
            properties: { toolbar: null },
          },
        ],
      },
    });
    expect(deleteWholeToolbar.status).toBe('ok');
    expect(
      (deleteWholeToolbar.data.document as SampleDocument).sections[0].components[1].props,
    ).not.toHaveProperty('toolbar');
  });

  it('问题 07：三类筛选器局部修改声明与 null 删除可选字段时不丢失跨源绑定', (): void => {
    const baseline = makeIntentRichBaseline();
    const updatedDoc = applyLocalFilterDeclarationUpdates(baseline);
    const filters = updatedDoc.filters as RecordMap[];
    expect(filters[0]).toEqual({
      id: 'region-filter',
      type: 'dimension',
      dimension: 'region',
      label: '业务大区',
      default: ['华东'],
    });
    // period-filter 未提及的 initialParam 与 precision 完整保留，params.query.times 未被误删
    expect(filters[1]).toEqual({
      id: 'period-filter',
      type: 'timeRange',
      precision: 'month',
      label: '考核周期',
      initialParam: 'report-month',
    });
    expect(updatedDoc.params).toEqual(baseline.params);
    expect(filters[2]).toEqual({
      id: 'snapshot-date',
      type: 'timePoint',
      granularity: 'month',
      label: '统计快照月',
      default: '2026-03',
    });
    expect(filters[3]).toEqual({
      id: 'amount-range',
      type: 'numberRange',
      label: '消耗区间（元）',
      visible: true,
      default: { from: 10, to: 500 },
    });

    // 跨两个数据源的全部既有 filterBindings 100% 原样保留！
    const dataSources = updatedDoc.dataSources as Record<
      string,
      { source: { query: { filterBindings: RecordMap } } }
    >;
    expect(dataSources.perf.source.query.filterBindings).toEqual({
      'region-filter': { target: 'dimension', queryField: '区域' },
      'period-filter': { target: 'time' },
      'snapshot-date': { target: 'timePoint', queryField: '月份' },
      'amount-range': { target: 'numberRange', metric: '实际消耗' },
    });
    expect(dataSources.secondary.source.query.filterBindings).toEqual({
      'region-filter': { target: 'dimension', queryField: '区域' },
      'period-filter': { target: 'time' },
      'amount-range': { target: 'numberRange', metric: '实际消耗' },
    });
  });

  it('问题 07：三类筛选器显式传 bindings 或不兼容变更时精确生效', (): void => {
    const updatedDoc = applyLocalFilterDeclarationUpdates(makeIntentRichBaseline());

    // 仅传 bindings（包括空数组 []）不传 changes 时，只更新绑定不篡改声明
    const unbindSecondary = runMultislotOperation('page.edit.v2', {
      baseline: updatedDoc,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'rebind-dim-only',
            type: 'update_dimension_filter',
            filterId: 'region-filter',
            bindings: [{ dataSourceId: 'perf', queryField: '区域' }],
          },
          {
            id: 'clear-num-bindings',
            type: 'update_number_range_filter',
            filterId: 'amount-range',
            bindings: [],
          },
        ],
      },
    });
    expect(unbindSecondary.status).toBe('ok');
    const reboundSources = (unbindSecondary.data.document as RecordMap).dataSources as Record<
      string,
      { source: { query: { filterBindings?: RecordMap } } }
    >;
    expect(reboundSources.secondary.source.query.filterBindings).toEqual({
      'period-filter': { target: 'time' },
    });
    expect(reboundSources.perf.source.query.filterBindings).toEqual({
      'region-filter': { target: 'dimension', queryField: '区域' },
      'period-filter': { target: 'time' },
      'snapshot-date': { target: 'timePoint', queryField: '月份' },
    });

    // 不传 bindings 却把 timeRange 完整替换为 timePoint 导致既有无 window 的 time 绑定不兼容时，明确报错拒绝
    const incompatibleDateSwitch = runMultislotOperation('page.edit.v2', {
      baseline: updatedDoc,
      resultRecords: {},
      request: {
        operations: [
          {
            id: 'bad-type-switch',
            type: 'update_date_filter',
            filterId: 'period-filter',
            declaration: { type: 'timePoint', granularity: 'month', label: '改单点但漏改绑定' },
          },
        ],
      },
    });
    expect(incompatibleDateSwitch.status).toBe('error');
    expect(incompatibleDateSwitch.diagnostics[0]?.code).toBe('DATE_WINDOW_REQUIRED');
  });

  it('问题 03：批量操作全部成功时严格区分 changed 与 unchanged', (): void => {
    const baseline = makeIntentRichBaseline();

    // 对照 1：全部步骤成功且页面变化 → top: 'ok', data.status: 'changed', documentChanged: true
    const allAppliedChanged = invokeMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          { id: 'op-1', type: 'set_title', componentId: 'grouped-bar', title: '新渠道标题' },
        ],
      },
    });
    expect(allAppliedChanged.status).toBe('ok');
    expect(allAppliedChanged.data.status).toBe('changed');
    expect(allAppliedChanged.data.documentChanged).toBe(true);
    expect(allAppliedChanged.data.document).not.toBeNull();

    // 对照 2：全部步骤成功但净变化为零（先改标题再改回原标题）→ top: 'ok', data.status: 'unchanged', documentChanged: false
    const allSucceededZeroDiff = invokeMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          { id: 'op-1', type: 'set_title', componentId: 'grouped-bar', title: '临时标题' },
          {
            id: 'op-2',
            type: 'set_title',
            componentId: 'grouped-bar',
            title: '渠道消耗',
            dependsOn: ['op-1'],
          },
        ],
      },
    });
    expect(allSucceededZeroDiff.status).toBe('ok');
    expect(allSucceededZeroDiff.data.status).toBe('unchanged');
    expect(allSucceededZeroDiff.data.documentChanged).toBe(false);
    expect(allSucceededZeroDiff.data.document).toBeNull();
    expect(allSucceededZeroDiff.diagnostics).toEqual([]);
  });

  it('问题 03：批量操作部分失败或全失败时严格解耦任务完成度与页面净差异', (): void => {
    const baseline = makeIntentRichBaseline();

    // 对照 3：部分成功（页面已变化）+ 部分失败/跳过 → top: 'partial', data.status: 'partial', documentChanged: true
    const partialWithDiff = invokeMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          { id: 'op-ok', type: 'set_title', componentId: 'grouped-bar', title: '有效修改' },
          { id: 'op-fail', type: 'set_title', componentId: 'non-existent', title: '失败' },
          {
            id: 'op-skip',
            type: 'set_title',
            componentId: 'grouped-bar',
            title: '被跳过',
            dependsOn: ['op-fail'],
          },
        ],
      },
    });
    expect(partialWithDiff.status).toBe('partial');
    expect(partialWithDiff.data.status).toBe('partial');
    expect(partialWithDiff.data.documentChanged).toBe(true);
    expect(partialWithDiff.data.document).not.toBeNull();
    expect(partialWithDiff.diagnostics.map((d): unknown => d.code)).toEqual([
      'COMPONENT_NOT_FOUND',
      'DEPENDENCY_NOT_SUCCEEDED',
    ]);

    // 对照 4（核心回归）：无变化成功（unchanged）+ 失败（failed）+ 跳过（skipped），净变化为零
    // 绝不伪装成顶层 'ok' / 'unchanged'，必须返回 top: 'partial', data.status: 'partial', documentChanged: false！
    const partialZeroDiff = runMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          { id: 'op-noop', type: 'set_title', componentId: 'grouped-bar', title: '渠道消耗' },
          { id: 'op-fail', type: 'set_title', componentId: 'missing-id', title: '不存在' },
          {
            id: 'op-skip',
            type: 'set_title',
            componentId: 'detail-table',
            title: '跳过修改',
            dependsOn: ['op-fail'],
          },
        ],
      },
    });
    expect(partialZeroDiff.status).toBe('partial');
    expect(partialZeroDiff.data.status).toBe('partial');
    expect(partialZeroDiff.data.documentChanged).toBe(false);
    expect(partialZeroDiff.data.document).toBeNull();
    expect(
      (partialZeroDiff.data.operations as Array<{ status: string }>).map((o): string => o.status),
    ).toEqual(['unchanged', 'failed', 'skipped']);
    expect(partialZeroDiff.diagnostics.map((d): unknown => d.code)).toEqual([
      'COMPONENT_NOT_FOUND',
      'DEPENDENCY_NOT_SUCCEEDED',
    ]);

    // 对照 5：全部失败/跳过 → top: 'error', data.status: 'failed', documentChanged: false
    const allFailed = invokeMultislotOperation('page.edit.v2', {
      baseline,
      resultRecords: {},
      request: {
        operations: [
          { id: 'op-fail', type: 'set_title', componentId: 'missing-id', title: '不存在' },
          {
            id: 'op-skip',
            type: 'set_title',
            componentId: 'grouped-bar',
            title: '跳过',
            dependsOn: ['op-fail'],
          },
        ],
      },
    });
    expect(allFailed.status).toBe('error');
    expect(allFailed.data.status).toBe('failed');
    expect(allFailed.data.documentChanged).toBe(false);
    expect(allFailed.data.document).toBeNull();
  });
});
