import type { JsonRecord, MultislotOperationResult } from './shared';

export interface MultislotSelfTest {
  operation: 'page.compose.v2' | 'page.edit.v2';
  input: JsonRecord;
  expectedStatus: 'ok' | 'partial' | 'error';
  expectedDiagnostic?: string;
}

export interface PostprocessSelfTest {
  operation: 'page.compose.v2' | 'page.edit.v2';
  input: JsonRecord;
  result: MultislotOperationResult;
  auditResult: MultislotOperationResult;
  expectedStatus: 'ok' | 'partial' | 'error';
  expectedDocument: JsonRecord | null;
}

function multislotFields(): JsonRecord {
  return {
    region: { queryField: 'region', type: 'string', role: 'dimension', nullable: false },
    amount: { queryField: 'amount', type: 'number', role: 'measure', nullable: false },
  };
}

function multislotSource(rows: JsonRecord[]): JsonRecord {
  return {
    fields: multislotFields(),
    source: {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: { dsl_list: [{ output_dims: ['region'], output_metrics: ['amount'] }] },
      },
      initial: {
        capturedAt: '2026-02-01T00:00:00Z',
        rows,
        totalCount: rows.length,
      },
    },
  };
}

function multislotRecord(rows: JsonRecord[], totalCount: number | null = rows.length): JsonRecord {
  return {
    source: multislotSource(rows),
    rows,
    totalCount,
    request: { time: { start: '2026-01', end: '2026-01', granularity: 'month' } },
  };
}

function multislotComparisonBlock(): JsonRecord {
  return {
    id: 'comparison',
    type: 'data',
    component: 'table',
    source: 'current',
    fields: ['region', 'amount'],
    title: '期间对比',
    purpose: 'reconciliation',
    rowKey: 'region',
    tableSlots: { prior: { source: 'prior', fields: ['amount'] } },
    periods: {
      main: { start: '2026-01', end: '2026-01', granularity: 'month' },
      prior: { start: '2026-01', end: '2026-01', granularity: 'month' },
    },
    pagination: { mode: 'local', pageSize: 5 },
  };
}

const currentRows = [
  { region: 'a', amount: 2 },
  { region: 'b', amount: 3 },
];
const priorRows = [
  { region: 'b', amount: 1 },
  { region: 'c', amount: 4 },
];

export const MULTISLOT_SELF_TESTS: MultislotSelfTest[] = [
  {
    operation: 'page.compose.v2',
    input: {
      pageId: 'multislot-test',
      request: {
        title: '显式合成证据',
        layout: 'dashboard',
        sources: { current: 'current-ref', prior: 'prior-ref' },
        sections: [{ id: 'main', pattern: 'custom', blocks: [multislotComparisonBlock()] }],
      },
      resultRecords: {
        current: multislotRecord(currentRows, 2),
        prior: multislotRecord(priorRows, 2),
      },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.edit.v2',
    input: {
      baseline: {
        id: 'multislot-test',
        schemaVersion: '6.82',
        layout: 'dashboard',
        dataSources: {
          current: multislotSource(currentRows),
          prior: multislotSource(priorRows),
        },
        sections: [
          {
            id: 'header',
            container: 'plain',
            components: [
              { id: 'page-header', type: 'reportHeader', layout: { span: 12 }, props: { title: '显式合成证据' } },
            ],
          },
          {
            id: 'main',
            container: 'panel',
            components: [{ id: 'manual', type: 'text', layout: { span: 12 }, props: { body: '保留原文' } }],
          },
        ],
      },
      request: {
        operations: [
          {
            id: 'add',
            type: 'add_multislot_table',
            sectionId: 'main',
            block: multislotComparisonBlock(),
            resultRefs: { main: 'current', prior: 'prior' },
          },
        ],
      },
      resultRecords: {
        current: multislotRecord(currentRows, 2),
        prior: multislotRecord(priorRows, 2),
      },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.compose.v2',
    input: {
      pageId: 'multislot-test',
      request: {
        title: '显式合成证据',
        layout: 'dashboard',
        sources: { current: 'current-ref', prior: 'prior-ref' },
        sections: [{ id: 'main', pattern: 'custom', blocks: [multislotComparisonBlock()] }],
      },
      resultRecords: {
        current: multislotRecord(currentRows, 2),
        prior: multislotRecord(priorRows, null),
      },
    },
    expectedStatus: 'error',
    expectedDiagnostic: 'TABLE_SLOT_INCOMPLETE',
  },
  {
    operation: 'page.compose.v2',
    input: {
      pageId: 'offline-example',
      resultRecords: {},
      request: {
        title: '离线候选',
        sources: {},
        sections: [
          {
            id: 'main',
            pattern: 'custom',
            blocks: [{ id: 'note', type: 'text', body: '明确输入生成候选' }],
          },
        ],
      },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.edit.v2',
    input: {
      baseline: {},
      request: { operations: [] },
      resultRecords: {},
    },
    expectedStatus: 'error',
    expectedDiagnostic: 'BASELINE_INVALID',
  },
  {
    operation: 'page.edit.v2',
    input: {
      baseline: {
        schemaVersion: '6.5',
        id: 'offline-edit',
        layout: 'dashboard',
        dataSources: {},
        sections: [
          {
            id: 'main',
            container: 'plain',
            components: [{ id: 'note', type: 'text', layout: { span: 12 }, props: { body: '原文' } }],
          },
        ],
      },
      resultRecords: {},
      request: {
        operations: [{ id: 'width', type: 'set_component_layout', componentId: 'note', changes: { span: 6 } }],
      },
    },
    expectedStatus: 'ok',
  },
];

export const POSTPROCESS_SELF_TESTS: PostprocessSelfTest[] = [
  {
    operation: 'page.compose.v2',
    input: {},
    result: {
      status: 'ok',
      data: { document: { id: 'synthetic-only' }, status: 'changed', issues: [] },
      diagnostics: [],
    },
    auditResult: {
      status: 'partial',
      data: { scope: 'data-only', findings: [] },
      diagnostics: [{ code: 'PRESENTATION_PERCENT_UNIT_CONFLICT' }],
    },
    expectedStatus: 'partial',
    expectedDocument: { id: 'synthetic-only' },
  },
  {
    operation: 'page.edit.v2',
    input: {},
    result: {
      status: 'ok',
      data: { document: { id: 'synthetic-only' }, status: 'changed', issues: [] },
      diagnostics: [],
    },
    auditResult: {
      status: 'error',
      data: {},
      diagnostics: [{ code: 'INVALID_EVALUATION_CONTEXT' }],
    },
    expectedStatus: 'error',
    expectedDocument: null,
  },
];
