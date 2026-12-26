import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv } from 'ajv';
import { describe, expect, it } from 'vitest';
import {
  CONTENT_OPERATIONS,
  runContentReadOperation,
} from '../metriccanvas-authoring/core/content/read-operation';
import {
  DATA_SELF_TESTS,
  ERROR_CODES,
  runDataOperation,
} from '../metriccanvas-authoring/core/data/operations';
import {
  GOVERNANCE_OPERATIONS,
  GOVERNANCE_SELF_TESTS,
  runGovernanceOperation,
} from '../metriccanvas-authoring/core/page/governance-operations';
import {
  collectDocumentDqeFilterErrors,
  collectGroupedFieldsAuthoringErrors,
  collectUntrustedDimensionBlockingErrors,
} from '../metriccanvas-authoring/core/page/dqe-filter-guards';
import { dryRunSelfTests, runPageDryRun } from '../metriccanvas-authoring/core/page/dry-run';
import { runAuthoringPageOperation } from '../metriccanvas-authoring/core/page/product';
import {
  enrichSemanticDiagnostic,
  SEMANTIC_DIAGNOSTIC_CODES,
} from '../packages/page/src/validate/semantic-diagnostic-enrichment';
import catalog from '../tools/authoring-governance/invariants.json';
import { versionPolicy } from '../packages/page/src/version';

function cloneHarnessInput(index: number): Record<string, unknown> {
  return structuredClone(DATA_SELF_TESTS[index].input);
}

function withTempContentDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'mc-relay-102-content-'));
  try {
    writeFileSync(
      join(dir, 'index.json'),
      JSON.stringify({
        guides: { intro: 'intro.md' },
        schemas: { spec: 'spec.json' },
      }),
      'utf8',
    );
    writeFileSync(join(dir, 'intro.md'), '# Guide\nHello MetricCanvas\n', 'utf8');
    writeFileSync(
      join(dir, 'spec.json'),
      JSON.stringify({ type: 'object', title: 'Spec' }),
      'utf8',
    );
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Track B1: results.normalize.v2 native DQE shape & failure guardrails', (): void => {
  it('passes all DATA_SELF_TESTS including raw DQE success & non-SUCCESS failure without mutating inputs', (): void => {
    expect(ERROR_CODES).toContain('DQE_EXECUTION_FAILED');
    expect(DATA_SELF_TESTS.length).toBeGreaterThanOrEqual(5);
    for (const vector of DATA_SELF_TESTS) {
      const before = structuredClone(vector);
      const receipt = runDataOperation(vector.operation, vector.input);
      expect(receipt.status).toBe(vector.expectedStatus);
      if (vector.expectedDiagnostic) {
        expect(receipt.diagnostics.map((item): unknown => item.code)).toContain(vector.expectedDiagnostic);
      }
      expect(vector).toEqual(before);
    }
  });

  it('normalizes raw DQE payload with gateway tracing metadata losslessly and preserves input immutability', (): void => {
    const base = cloneHarnessInput(0);
    const payload = {
      ...base,
      executions: [
        {
          code: 'SUCCESS',
          retDesc: 'OK',
          data: [
            { 区域: '华东', Tokens请求量: 18 },
            { 区域: '华南', Tokens请求量: 12 },
          ],
          total_count: 2,
          capturedAt: '2026-09-02T00:00:01.000Z',
          dqe: { limit: -1 },
          gatewayTraceId: 'trace-abc-001',
        },
      ],
    };
    const snapshot = structuredClone(payload);
    const receipt = runDataOperation('results.normalize.v2', payload);

    expect(payload).toEqual(snapshot);
    expect(receipt.status).toBe('ok');
    const sources = receipt.data.sources as Record<
      string,
      {
        fields: Record<string, Record<string, unknown>>;
        source: {
          type: string;
          initial?: { rows: Array<Record<string, unknown>>; totalCount?: number };
        };
      }
    >;
    expect(sources.result?.source.type).toBe('query');
    expect(sources.result?.source.initial?.rows).toEqual([
      { 区域: '华东', Tokens请求量: 18 },
      { 区域: '华南', Tokens请求量: 12 },
    ]);
    expect(sources.result?.source.initial?.totalCount).toBe(2);
    const coverage = receipt.data.coverage as Array<Record<string, unknown>>;
    expect(coverage[0]?.complete).toBe(true);
    expect(coverage[0]?.returnedCount).toBe(2);
  });

  it('intercepts non-SUCCESS DQE code with DQE_EXECUTION_FAILED and never treats empty data as empty result', (): void => {
    const base = cloneHarnessInput(0);
    const payload = {
      ...base,
      executions: [
        {
          code: 'ERR_QUERY_TIMEOUT',
          retDesc: '后端查询超时（30s）',
          data: [],
          total_count: 0,
        },
      ],
    };
    const snapshot = structuredClone(payload);
    const receipt = runDataOperation('results.normalize.v2', payload);

    expect(payload).toEqual(snapshot);
    expect(receipt.status).toBe('error');
    expect(receipt.data).toEqual({ execution: 'not-run' });
    expect(receipt.diagnostics[0]?.code).toBe('DQE_EXECUTION_FAILED');
    expect(receipt.diagnostics[0]?.path).toBe('/executions/0');
    expect(String(receipt.diagnostics[0]?.message)).toContain('ERR_QUERY_TIMEOUT');
    expect(String(receipt.diagnostics[0]?.message)).toContain('后端查询超时（30s）');
  });

  it('rejects mixing canonical rows/totalCount with raw DQE data', (): void => {
    const base = cloneHarnessInput(0);
    const mixedRowsAndData = runDataOperation('results.normalize.v2', {
      ...base,
      executions: [{ rows: [], data: [] }],
    });
    expect(mixedRowsAndData.status).toBe('error');
    expect(mixedRowsAndData.diagnostics[0]?.code).toBe('INPUT_INVALID');
    expect(String(mixedRowsAndData.diagnostics[0]?.hint)).toContain(
      'content.read(topic="schemas", key="executions")',
    );

    const mixedTotalCount = runDataOperation('results.normalize.v2', {
      ...base,
      executions: [{ data: [{ 区域: '华东', Tokens请求量: 1 }], totalCount: 1 }],
    });
    expect(mixedTotalCount.status).toBe('error');
    expect(mixedTotalCount.diagnostics[0]?.code).toBe('INPUT_INVALID');
  });
});

describe('Track B2: verbose Ajv inputIssues diagnostics & content.read hints', (): void => {
  it('surfaces allowedValues on additionalProperties and enum, missingProperty on required, and schema hints', (): void => {
    const extraFieldInput = cloneHarnessInput(0);
    (extraFieldInput.spec as Record<string, unknown>).unexpectedKey = true;
    const extraRes = runDataOperation('query.prepare', extraFieldInput);
    expect(extraRes.status).toBe('error');
    const extraDiag = extraRes.diagnostics[0];
    expect(extraDiag.code).toBe('INPUT_INVALID');
    expect(extraDiag.constraint).toBe('additionalProperties');
    expect(String(extraDiag.message)).toContain('unexpectedKey');
    expect(Array.isArray(extraDiag.allowedValues)).toBe(true);
    expect(extraDiag.allowedValues).toContain('units');
    expect(String(extraDiag.hint)).toContain('content.read(topic="schemas", key="spec")');

    const badEnumInput = cloneHarnessInput(0);
    const units = (badEnumInput.spec as { units: Array<{ time: Record<string, unknown> }> }).units;
    units[0].time.providedBy = 'unknown_actor';
    const enumRes = runDataOperation('query.prepare', badEnumInput);
    expect(enumRes.status).toBe('error');
    const enumDiag = enumRes.diagnostics[0];
    expect(enumDiag.constraint).toBe('enum');
    expect(Array.isArray(enumDiag.allowedValues)).toBe(true);
    expect(enumDiag.allowedValues).toContain('user');
    expect(enumDiag.allowedValues).toContain('model');
    expect(String(enumDiag.expected)).toContain('user');
    expect(String(enumDiag.hint)).toContain('content.read(topic="schemas", key="spec")');

    const missingReqRes = runDataOperation('results.normalize.v2', {
      spec: cloneHarnessInput(0).spec,
      dataContext: cloneHarnessInput(0).dataContext,
    });
    expect(missingReqRes.status).toBe('error');
    const reqDiag = missingReqRes.diagnostics[0];
    expect(reqDiag.constraint).toBe('required');
    expect(reqDiag.missingProperty).toBe('executions');
    expect(String(reqDiag.message)).toContain('executions');
    expect(String(reqDiag.hint)).toContain('content.read(topic="schemas", key="executions")');
  });
});

describe('Track B3: content.read explicit 4-branch oneOf outputSchema', (): void => {
  it('validates all four content.read output shapes and rejects mixed or malformed payloads', (): void => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    const validateOutput = ajv.compile(CONTENT_OPERATIONS['content.read'].outputSchema);

    withTempContentDir((dir): void => {
      const indexRes = runContentReadOperation(dir, { topic: 'index' });
      expect(indexRes.status).toBe('ok');
      expect(validateOutput(indexRes.data)).toBe(true);

      const keysRes = runContentReadOperation(dir, { topic: 'guides' });
      expect(keysRes.status).toBe('ok');
      expect(validateOutput(keysRes.data)).toBe(true);

      const mdRes = runContentReadOperation(dir, { topic: 'guides', key: 'intro' });
      expect(mdRes.status).toBe('ok');
      expect(validateOutput(mdRes.data)).toBe(true);

      const jsonRes = runContentReadOperation(dir, { topic: 'schemas', key: 'spec' });
      expect(jsonRes.status).toBe('ok');
      expect(validateOutput(jsonRes.data)).toBe(true);
    });

    // Rejects mixing content + json
    expect(
      validateOutput({
        topic: 'schemas',
        key: 'spec',
        path: 'spec.json',
        truncated: false,
        content: 'raw',
        json: {},
      }),
    ).toBe(false);
    // Rejects arbitrary unshaped object
    expect(validateOutput({ foo: 'bar' })).toBe(false);
  });
});

function buildNormalizeFullDoc(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'normalize-full-test',
    layout: 'dashboard',
    dataSources: {
      sales: {
        fields: {
          region: { type: 'string', role: 'dimension', unit: null },
          amount: {
            type: 'number',
            role: 'measure',
            nullable: true,
            defaultFormat: null,
          },
        },
        source: {
          type: 'inline',
          rows: [
            { region: '华东', amount: 100 },
            { region: '华南', amount: null },
          ],
        },
      },
      queried: {
        fields: {
          region: { queryField: '区域', type: 'string', role: 'dimension' },
          calls: { queryField: 'Tokens请求量', type: 'number', role: 'measure', nullable: true },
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
                  output_metrics: ['Tokens请求量'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
          },
          initial: {
            capturedAt: '2026-09-02T00:00:01.000Z',
            totalCount: null,
            rows: [{ 区域: '华东', Tokens请求量: null }],
          },
        },
      },
    },
    sections: [
      {
        id: 's1',
        components: [
          {
            id: 'hdr',
            type: 'iocHeader',
            props: {
              identity: { title: '运营总览' },
              back: 'none',
              note: null,
            },
          },
          {
            id: 'tbl',
            type: 'table',
            data: { main: 'sales' },
            props: {
              title: null,
              defaultSort: { field: 'amount', direction: 'desc' },
              columns: [
                {
                  field: 'region',
                  title: '区域',
                  enumValues: [{ value: '华东', label: '华东大区' }],
                },
                { field: 'amount', title: '金额' },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('Track B4: page.normalize authoring tolerance operator', (): void => {
  it('registers page.normalize and page.bind in GOVERNANCE_OPERATIONS and passes all GOVERNANCE_SELF_TESTS', (): void => {
    expect(Object.keys(GOVERNANCE_OPERATIONS)).toEqual([
      'page.lint',
      'page.scaffold',
      'table.scaffold',
      'page.normalize',
      'page.bind',
      'dataSource.build',
      'chart.patch',
      'turn.policy',
    ]);
    for (const vector of GOVERNANCE_SELF_TESTS) {
      const before = structuredClone(vector);
      const receipt = runGovernanceOperation(
        vector.operation,
        vector.input as Record<string, unknown>,
      );
      expect(receipt.status, `self-test ${vector.operation}`).toBe(vector.expectedStatus);
      expect(vector).toEqual(before);
    }
  });

  it('cleans optional nulls, defaults top-level layout, wraps defaultSort, normalizes iocHeader back, and preserves data rows/enumValues', (): void => {
    const rawDoc = buildNormalizeFullDoc();

    const snapshot = structuredClone(rawDoc);
    const receipt = runGovernanceOperation('page.normalize', { document: rawDoc });

    // Input must remain immutable
    expect(rawDoc).toEqual(snapshot);
    expect(receipt.status).toBe('ok');
    expect(receipt.data.ok).toBe(true);
    expect(receipt.data.errors).toEqual([]);

    const adjustments = receipt.data.adjustments as Array<{ code: string; path: string }>;
    const codes = new Set(adjustments.map((item): string => item.code));
    expect(codes.has('OPTIONAL_NULL_OMITTED')).toBe(true);
    expect(codes.has('COMPONENT_LAYOUT_DEFAULTED')).toBe(true);
    expect(codes.has('DEFAULT_SORT_WRAPPED')).toBe(true);
    expect(codes.has('IOC_HEADER_BACK_NORMALIZED')).toBe(true);

    const normalized = receipt.data.document as {
      dataSources: {
        sales: { source: { rows: Array<Record<string, unknown>> } };
        queried: {
          source: { initial: { rows: Array<Record<string, unknown>>; totalCount?: unknown } };
        };
      };
      sections: Array<{
        components: Array<{
          layout?: { span: number };
          props: Record<string, unknown>;
        }>;
      }>;
    };

    // Business data rows MUST keep null intact!
    expect(normalized.dataSources.sales.source.rows[1]?.amount).toBeNull();
    expect(normalized.dataSources.queried.source.initial.rows[0]?.['Tokens请求量']).toBeNull();
    expect('totalCount' in normalized.dataSources.queried.source.initial).toBe(false);

    // Default layout, iocHeader back, and wrapped defaultSort verified
    expect(normalized.sections[0].components[0].layout).toEqual({ span: 12 });
    expect(normalized.sections[0].components[0].props.back).toBe(false);
    expect(normalized.sections[0].components[1].layout).toEqual({ span: 12 });
    expect(normalized.sections[0].components[1].props.defaultSort).toEqual([
      { field: 'amount', direction: 'desc' },
    ]);
  });

  it('applies LEGACY_DOCUMENT_NORMALIZED for layoutForm upgrade and legacy root iocHeader migration', (): void => {
    const legacyDoc = {
      schemaVersion: '6.120',
      id: 'legacy-ioc-page',
      layoutForm: 'dashboard',
      iocHeader: {
        identity: { title: '历史 IOC 页面' },
        back: 'none',
      },
      dashboardToolbar: 'hidden',
      dataSources: {},
      sections: [
        {
          id: 's1',
          components: [{ id: 'txt', type: 'text', layout: { span: 12 }, props: { body: 'hello' } }],
        },
      ],
    };

    const receipt = runGovernanceOperation('page.normalize', { document: legacyDoc });
    expect(receipt.status).toBe('ok');
    expect(receipt.data.ok).toBe(true);

    const adjustments = receipt.data.adjustments as Array<{ code: string; path: string }>;
    expect(adjustments.some((item): boolean => item.code === 'IOC_HEADER_BACK_NORMALIZED')).toBe(true);
    expect(adjustments.some((item): boolean => item.code === 'LEGACY_DOCUMENT_NORMALIZED')).toBe(true);

    const doc = receipt.data.document as {
      layout?: string;
      layoutForm?: string;
      iocHeader?: unknown;
      sections: Array<{ components: Array<{ type: string; props: Record<string, unknown> }> }>;
    };
    expect(doc.layout).toBe('dashboard');
    expect(doc.layoutForm).toBeUndefined();
    expect(doc.iocHeader).toBeUndefined();
    expect(doc.sections[0].components[0].type).toBe('iocHeader');
    expect(doc.sections[0].components[0].props.back).toBe(false);
  });
});

const staleBindingDiagnosticTitle =
  'reports BIND_ALIGNMENT_REQUIRED with candidates for stale filterBindings, ordering, and component field bindings without silently stuffing invalid entries';

function buildRegionQueryDataSource(options?: {
  withResultScope?: boolean;
  withLabels?: boolean;
  queryExtras?: Record<string, unknown>;
}): Record<string, unknown> {
  const withLabels = options?.withLabels ?? false;
  return {
    fields: {
      'field-1': {
        queryField: '区域',
        type: 'string',
        role: 'dimension',
        ...(withLabels ? { label: '区域' } : {}),
      },
      'field-2': {
        queryField: 'Tokens请求量',
        type: 'number',
        role: 'measure',
        ...(withLabels ? { label: 'Tokens请求量' } : {}),
      },
    },
    source: {
      type: 'query',
      ...(options?.withResultScope ? { resultScope: 'complete' } : {}),
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['区域'],
              output_metrics: ['Tokens请求量'],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
        ...(options?.queryExtras ?? {}),
      },
    },
  };
}

function buildRegionTableSection(sourceId: string): Record<string, unknown>[] {
  return [
    {
      id: 's1',
      components: [
        {
          id: 'tbl1',
          type: 'table',
          layout: { span: 12 },
          data: { main: sourceId },
          props: {
            columns: [
              { field: 'field-1', title: '区域' },
              { field: 'field-2', title: '请求量' },
            ],
          },
        },
      ],
    },
  ];
}

function buildBindPreserveTemplate(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'bind-preserve-ok',
    layout: 'dashboard',
    filters: [{ id: 'region-filter', type: 'dimension', label: '区域', dimension: 'region' }],
    params: [{ id: 'region-param', type: 'dimension', required: false }],
    dataSources: {
      'template-ds': buildRegionQueryDataSource({
        withResultScope: true,
        queryExtras: {
          filterBindings: { 'region-filter': { target: 'dimension', queryField: '区域' } },
        },
      }),
      'param-ds': buildRegionQueryDataSource({
        withResultScope: true,
        queryExtras: {
          paramBindings: { 'region-param': { target: 'dimension', queryField: '区域' } },
        },
      }),
    },
    sections: buildRegionTableSection('template-ds'),
  };
}

function buildStaleBindingTemplate(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'bind-alignment-required',
    layout: 'dashboard',
    filters: [{ id: 'dept_filter', type: 'dimension', label: '部门' }],
    dataSources: {
      sales: {
        fields: {
          old_dept: { queryField: '部门', type: 'string', role: 'dimension' },
          old_revenue: { queryField: '旧营收', type: 'number', role: 'measure' },
        },
        source: {
          type: 'query',
          ordering: {
            default: [{ field: 'old_revenue', direction: 'desc' }],
            sortableFields: ['old_revenue'],
            nulls: 'last',
          },
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['部门'],
                  output_metrics: ['旧营收'],
                  filter: { dims: [], metrics: [] },
                  order: {},
                },
              ],
            },
            filterBindings: {
              dept_filter: { target: 'dimension', queryField: '部门' },
            },
          },
        },
      },
    },
    sections: [
      {
        id: 's1',
        components: [
          {
            id: 'tbl1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales' },
            props: {
              columns: [
                { field: 'old_dept', title: '部门' },
                { field: 'old_revenue', title: '营收' },
              ],
            },
          },
        ],
      },
    ],
  };
}

function buildResultBindingsTemplate(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'bind-result-bindings',
    layout: 'dashboard',
    dataSources: {
      upstream: buildRegionQueryDataSource({ withResultScope: true }),
      downstream: buildRegionQueryDataSource({
        withResultScope: true,
        queryExtras: {
          resultBindings: [
            {
              source: 'upstream',
              field: 'field-1',
              target: 'dimension',
              queryField: '区域',
              maxValues: 50,
            },
            {
              source: 'upstream',
              field: 'field-1',
              target: 'dimension',
              queryField: '已失效维度',
              maxValues: 50,
            },
          ],
        },
      }),
    },
    sections: buildRegionTableSection('downstream'),
  };
}

describe('Track B5: page.bind deterministic data source binding', (): void => {
  it('binds results.normalize.v2 output via sourceMap, preserves valid bindings, and keeps inputs immutable', (): void => {
    const rawNormalizeInput = {
      ...cloneHarnessInput(0),
      executions: [
        {
          code: 'SUCCESS',
          data: [
            { 区域: '华东', Tokens请求量: 18 },
            { 区域: '华南', Tokens请求量: 12 },
          ],
          total_count: 2,
          capturedAt: '2026-09-02T00:00:01.000Z',
        },
      ],
    };
    const normalized = runDataOperation('results.normalize.v2', rawNormalizeInput);
    expect(normalized.status).toBe('ok');
    const sources = normalized.data.sources as Record<string, unknown>;
    const templateDoc = buildBindPreserveTemplate();

    const docSnapshot = structuredClone(templateDoc);
    const sourcesSnapshot = structuredClone(sources);
    const sourceMap = { 'template-ds': 'result', 'param-ds': 'result' };

    const bound = runGovernanceOperation('page.bind', {
      document: templateDoc,
      sources,
      sourceMap,
    });

    expect(templateDoc).toEqual(docSnapshot);
    expect(sources).toEqual(sourcesSnapshot);
    expect(bound.status).toBe('ok');
    expect(bound.data.ok).toBe(true);
    expect(bound.data.boundSources).toEqual(['template-ds', 'param-ds']);
    expect(bound.data.errors).toEqual([]);

    const boundDoc = bound.data.document as {
      dataSources: {
        'template-ds': {
          source: {
            resultScope?: string;
            initial?: { rows: Array<Record<string, unknown>> };
            query: {
              filterBindings?: Record<string, unknown>;
            };
          };
        };
        'param-ds': {
          source: {
            query: {
              paramBindings?: Record<string, unknown>;
            };
          };
        };
      };
    };
    expect(boundDoc.dataSources['template-ds'].source.resultScope).toBe('complete');
    expect(boundDoc.dataSources['template-ds'].source.initial?.rows.length).toBe(2);
    expect(boundDoc.dataSources['template-ds'].source.query.filterBindings).toEqual({
      'region-filter': { target: 'dimension', queryField: '区域' },
    });
    expect(boundDoc.dataSources['param-ds'].source.query.paramBindings).toEqual({
      'region-param': { target: 'dimension', queryField: '区域' },
    });
  });

  it(staleBindingDiagnosticTitle, (): void => {
    const templateDoc = buildStaleBindingTemplate();
    const incomingSources = { sales: buildRegionQueryDataSource({ withLabels: true }) };

    const bound = runGovernanceOperation('page.bind', {
      document: templateDoc,
      sources: incomingSources,
    });

    expect(bound.status).toBe('error');
    expect(bound.data.ok).toBe(false);
    const alignmentDiags = bound.diagnostics.filter((d): boolean => d.code === 'BIND_ALIGNMENT_REQUIRED');
    // Stale filterBindings ('部门'), stale ordering ('old_revenue'), and stale component columns ('old_dept', 'old_revenue')
    expect(
      alignmentDiags.some(
        (d): boolean => d.path === '/dataSources/sales/source/query/filterBindings/dept_filter',
      ),
    ).toBe(true);
    expect(
      alignmentDiags.some(
        (d): boolean => d.missing === '部门' && (d.candidates as string[]).includes('区域'),
      ),
    ).toBe(true);
    expect(alignmentDiags.some((d): boolean => String(d.path).includes('/ordering/'))).toBe(true);
    expect(
      alignmentDiags.some(
        (d): boolean =>
          d.missing === 'old_dept' &&
          (d.candidates as string[]).includes('field-1') &&
          (d.candidates as string[]).includes('field-2'),
      ),
    ).toBe(true);

    // Must NOT silently stuff invalid filterBindings or ordering into the bound document!
    const boundDoc = bound.data.document as {
      dataSources: {
        sales: {
          source: {
            ordering?: unknown;
            query: { filterBindings?: unknown };
          };
        };
      };
    };
    expect(boundDoc.dataSources.sales.source.query.filterBindings).toBeUndefined();
    expect(boundDoc.dataSources.sales.source.ordering).toBeUndefined();
  });

  it('skips binding preservation when preserveBindings is false', (): void => {
    const templateDoc = {
      schemaVersion: versionPolicy.current,
      id: 'bind-no-preserve',
      layout: 'dashboard',
      filters: [{ id: 'dept-filter', type: 'dimension', label: '部门', dimension: 'dept' }],
      dataSources: {
        sales: buildRegionQueryDataSource({
          withResultScope: true,
          queryExtras: {
            filterBindings: { 'dept-filter': { target: 'dimension', queryField: '部门' } },
          },
        }),
      },
      sections: buildRegionTableSection('sales'),
    };
    const incomingSources = { sales: buildRegionQueryDataSource() };

    const bound = runGovernanceOperation('page.bind', {
      document: templateDoc,
      sources: incomingSources,
      preserveBindings: false,
    });
    expect(bound.status).toBe('ok');
    expect(bound.data.ok).toBe(true);
    const boundSource = (
      bound.data.document as {
        dataSources: {
          sales: { source: { resultScope?: unknown; query: { filterBindings?: unknown } } };
        };
      }
    ).dataSources.sales.source;
    expect(boundSource.resultScope).toBeUndefined();
    expect(boundSource.query.filterBindings).toBeUndefined();
  });

  it('preserves valid resultBindings, reports stale resultBindings & unmapped sourceMap as partial/BIND_ALIGNMENT_REQUIRED', (): void => {
    const templateDoc = buildResultBindingsTemplate();
    const incomingSources = { downstream: buildRegionQueryDataSource() };

    const bound = runGovernanceOperation('page.bind', {
      document: templateDoc,
      sources: incomingSources,
    });
    expect(bound.status).toBe('partial');
    expect(bound.data.ok).toBe(false);
    expect(bound.data.errors).toEqual([]);
    const resultBindings = (
      bound.data.document as {
        dataSources: { downstream: { source: { query: { resultBindings?: unknown[] } } } };
      }
    ).dataSources.downstream.source.query.resultBindings;
    expect(resultBindings).toHaveLength(1);
    expect(
      bound.diagnostics.some(
        (d): boolean =>
          d.code === 'BIND_ALIGNMENT_REQUIRED' &&
          d.path === '/dataSources/downstream/source/query/resultBindings/1' &&
          d.missing === '已失效维度',
      ),
    ).toBe(true);
  });
});

describe('content.read 韧性与 dataSource.build 零 initial 接数算子', (): void => {
  it('content.read 读取 JSON 返回 json，兼容 key="index"，缺失 key 附带 availableKeys', (): void => {
    const dir = mkdtempSync(join(tmpdir(), 'mc-content-read-test-'));
    try {
      mkdirSync(join(dir, 'examples'), { recursive: true });
      writeFileSync(
        join(dir, 'examples', 'demo.json'),
        JSON.stringify({ id: 'demo', layout: 'dashboard' }),
      );
      writeFileSync(
        join(dir, 'index.json'),
        JSON.stringify({ examples: { demo: 'examples/demo.json' } }),
      );

      const okRes = runContentReadOperation(dir, { topic: 'examples', key: 'demo' });
      expect(okRes.status).toBe('ok');
      expect(okRes.data.json).toEqual({ id: 'demo', layout: 'dashboard' });

      const indexFallback = runContentReadOperation(dir, { topic: 'examples', key: 'index' });
      expect(indexFallback.status).toBe('ok');
      expect(indexFallback.data.keys).toEqual(['demo']);

      const missing = runContentReadOperation(dir, { topic: 'examples', key: 'missing-id' });
      expect(missing.status).toBe('error');
      expect(missing.diagnostics[0]?.code).toBe('CONTENT_KEY_NOT_FOUND');
      expect(missing.diagnostics[0]?.availableKeys).toEqual(['demo']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function inlineRegionTable(): Record<string, unknown> {
    return {
      schemaVersion: versionPolicy.current,
      id: 'strip-initial-test',
      layout: 'dashboard',
      filters: [
        {
          id: 'period',
          type: 'timeRange',
          display: 'period',
          precision: 'month',
          label: '统计期间',
          required: true,
          default: { mode: 'month' },
        },
      ],
      dataSources: {
        'region-norms': {
          fields: {
            region: { type: 'string', role: 'dimension' },
            'norm-rate': { type: 'number', role: 'measure' },
          },
          source: { type: 'inline', rows: [{ region: '旧', 'norm-rate': 1 }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'tbl',
              type: 'table',
              layout: { span: 12 },
              data: { main: 'region-norms' },
              props: {
                pagination: { mode: 'query' },
                columns: [
                  { field: 'region', title: '地区部' },
                  { field: 'norm-rate', title: '规范率' },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  it('dataSource.build 直接消费自由 DQE DSL 与样本行产出零 initial 合规数据源，且可直连 page.bind', (): void => {
    const built = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'region-norms',
      dsl: {
        dsl_list: [
          {
            output_dims: ['地区部'],
            output_metrics: ['商务申请规范率'],
            filter: { dims: [], metrics: [], time: { is_aggregate: 0 } },
          },
        ],
      },
      sampleRows: [{ 地区部: '华东', 商务申请规范率: 92.4 }],
      filterBindings: { period: { target: 'time' } },
      paginationMode: 'query',
      pageSize: 25,
      fieldHints: { 地区部: { id: 'region' }, 商务申请规范率: { id: 'norm-rate' } },
    });
    expect(built.status).toBe('ok');
    const ds = built.data.dataSource as {
      fields: Record<string, { queryField: string; defaultFormat?: string }>;
      source: {
        type: string;
        initial?: unknown;
        query: {
          language: string;
          body: { dsl_list: Array<{ order?: { offset?: number; limit?: number } }> };
        };
      };
    };
    expect(ds.source.type).toBe('query');
    expect('initial' in ds.source).toBe(false);
    expect(ds.source.query.language).toBe('dqe');
    expect(ds.source.query.body.dsl_list[0]?.order).toEqual({ offset: 0, limit: 25 });
    expect(ds.fields.region?.queryField).toBe('地区部');
    expect(ds.fields['norm-rate']?.defaultFormat).toBe('percent-1');
    expect(built.data.tableHints).toEqual(
      expect.objectContaining({
        pagination: { mode: 'query' },
        forbiddenTableProps: ['pagination.pageSize', 'defaultSort'],
      }),
    );

    const localBuilt = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'office-local',
      dsl: {
        output_dims: ['代表处'],
        output_metrics: ['决策次数'],
        filter: { dims: [], metrics: [] },
        order: { offset: 0, limit: 10 },
      },
      paginationMode: 'local',
    });
    expect(localBuilt.status).toBe('ok');
    const localDs = localBuilt.data.dataSource as {
      source: {
        resultScope?: string;
        query: { body: { dsl_list: Array<{ order?: Record<string, unknown> }> } };
      };
    };
    expect(localDs.source.resultScope).toBe('complete');
    expect(localDs.source.query.body.dsl_list[0]?.order).toEqual({});

    const bound = runGovernanceOperation('page.bind', {
      document: inlineRegionTable(),
      sources: built.data.sources as Record<string, unknown>,
      stripInitial: true,
    });
    expect(bound.status).toBe('ok');
    const boundDoc = bound.data.document as {
      dataSources: { 'region-norms': { source: Record<string, unknown> } };
    };
    expect('initial' in boundDoc.dataSources['region-norms'].source).toBe(false);
  });

  it('hard-blocks DQE silent-failure filter.dims/metrics, untrusted bare dimension filters, and groupedQueryFields', (): void => {
    const badDims = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'bad-dims',
      dsl: {
        output_dims: ['代表处'],
        output_metrics: ['商务申请规范率'],
        filter: { dims: [{ name: '国内或海外', values: ['国内'] }], metrics: [] },
      },
    });
    expect(badDims.status).toBe('error');
    expect(badDims.diagnostics.some((d): boolean => d.code === 'FILTER_DIMS_INVALID')).toBe(true);

    const badMetrics = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'bad-metrics',
      dsl: {
        output_dims: ['代表处'],
        output_metrics: ['商务申请规范率'],
        filter: {
          dims: [],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: 0.5 }],
        },
      },
    });
    expect(badMetrics.status).toBe('error');
    expect(badMetrics.diagnostics.some((d): boolean => d.code === 'FILTER_METRICS_INVALID')).toBe(true);

    const goodDsl = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'good-dsl',
      dsl: {
        output_dims: ['代表处'],
        output_metrics: ['商务申请规范率'],
        filter: {
          dims: [{ dim_name: '国内或海外', dim_value_list: ['国内'] }],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: [0.5] }],
        },
      },
    });
    expect(goodDsl.status).toBe('ok');

    const badDoc = {
      filters: [
        { id: 'site-type', type: 'dimension', dimension: 'data-site-type', label: '站点范围' },
      ],
      dataSources: {
        ds1: {
          fields: { dimensions: { a: {} }, measures: { b: {} } },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: { 'site-type': { target: 'dimension', queryField: '国内或海外' } },
              body: {
                dsl_list: [
                  {
                    output_dims: ['代表处'],
                    output_metrics: ['商务申请规范率'],
                    filter: {
                      dims: [{ name: '国内或海外', values: ['国内'] }],
                      metrics: [
                        { metric_name: '商务申请规范率', operator: '>', metric_value_list: 0.8 },
                      ],
                    },
                  },
                ],
              },
            },
          },
        },
      },
      sections: [],
    };
    expect(collectDocumentDqeFilterErrors(badDoc).map((e): typeof e.code => e.code)).toEqual([
      'FILTER_DIMS_INVALID',
      'FILTER_METRICS_INVALID',
    ]);
    expect(collectUntrustedDimensionBlockingErrors(badDoc).map((e): typeof e.code => e.code)).toEqual([
      'UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES',
    ]);
    expect(collectGroupedFieldsAuthoringErrors(badDoc).map((e): typeof e.code => e.code)).toEqual([
      'GROUPED_QUERY_FIELDS_FORBIDDEN',
    ]);
  });
});

function dryRunValidate(
  doc: Record<string, unknown>,
  baseInput: Record<string, unknown>,
): { errors: Array<Record<string, unknown>> } {
  const res = runAuthoringPageOperation('page.validate', {
    document: doc,
    ...(baseInput.expectedLayout !== undefined ? { expectedLayout: baseInput.expectedLayout } : {}),
    ...(baseInput.evaluation !== undefined ? { evaluation: baseInput.evaluation } : {}),
  }) as { data: { errors?: Array<Record<string, unknown>> } };
  return { errors: Array.isArray(res.data.errors) ? res.data.errors : [] };
}

describe('L2/L3 容错归一与 page.dry-run 写入前预检算子', (): void => {
  it('每个语义诊断码均可脱离文案解析到所属布局的唯一发布规则', (): void => {
    for (const code of SEMANTIC_DIAGNOSTIC_CODES) {
      const diagnostic = enrichSemanticDiagnostic({ type: 'SCHEMA_ERROR', code, path: '/', message: '' });
      const profiles = code.startsWith('IOC_HEADER_') ? ['dashboard'] : ['dashboard', 'report'];
      const matches = catalog.invariants.filter((item): boolean => item.errorCodes.includes(code));
      expect(matches, code).toHaveLength(1);
      expect(matches[0]?.id, code).toEqual(diagnostic.invariantId);
      expect(matches[0]?.profiles, code).toEqual(profiles);
    }
  });

  it('dataSource.build 自动消除 mtime 固定时间冲突', (): void => {
    const built = runGovernanceOperation('dataSource.build', {
      dataSourceId: 'mtime-kpi',
      dsl: {
        output_dims: ['地区部'],
        output_metrics: ['签约额'],
        filter: {
          dims: [],
          metrics: [],
          time: { period: 'month', start: '2026-01', end: '2026-08', is_aggregate: 0 },
        },
      },
      filterBindings: { mtime: { target: 'time' } },
    });
    expect(built.status).toBe('ok');
    const builtTime = (
      built.data.dataSource as {
        source: { query: { body: { dsl_list: Array<{ filter: { time: Record<string, unknown> } }> } } };
      }
    ).source.query.body.dsl_list[0]?.filter.time;
    expect(builtTime).toEqual({ is_aggregate: 0 });
    expect(
      (built.data.adjustments as Array<{ code: string }>).some(
        (a): boolean => a.code === 'PERIOD_FILTER_FIXED_TIME_STRIPPED',
      ),
    ).toBe(true);
  });

  it('page.normalize 自动消除 mtime 固定时间冲突并包装标量 filter.default', (): void => {
    const dirtyPage = {
      schemaVersion: versionPolicy.current,
      id: 'mtime-and-scalar-default',
      layout: 'dashboard',
      filters: [
        {
          id: 'currency',
          type: 'dimension',
          dimension: 'currency_code',
          display: 'tabs',
          label: '币种',
          selection: { mode: 'single', required: true },
          options: [
            { value: 'CNY', label: '人民币' },
            { value: 'USD', label: '美元' },
          ],
          default: 'CNY',
        },
      ],
      dataSources: {
        kpi: {
          fields: {
            amt_cny: { type: 'money', currency: 'CNY', role: 'measure', queryField: '签约额人民币' },
            amt_usd: { type: 'money', currency: 'USD', role: 'measure', queryField: '签约额美元' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              filterBindings: { mtime: { target: 'time' } },
              body: {
                dsl_list: [
                  {
                    output_dims: [],
                    output_metrics: ['签约额人民币', '签约额美元'],
                    filter: {
                      dims: [],
                      metrics: [],
                      time: { period: 'month', start: '2026-01', end: '2026-08', is_aggregate: 1 },
                    },
                  },
                ],
              },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'hdr',
              type: 'iocHeader',
              layout: { span: 12 },
              props: {
                identity: { title: '经营总览' },
                components: [
                  { id: 'cf', type: 'filterControl', props: { filterId: 'currency' } },
                  { id: 'pf', type: 'periodFilter', props: {} },
                ],
              },
            },
            {
              id: 'mc',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'kpi' },
              props: {
                rows: [
                  {
                    label: '签约额',
                    valueField: {
                      byFilter: { filterId: 'currency', cases: { CNY: 'amt_cny', USD: 'amt_usd' } },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const norm = runGovernanceOperation('page.normalize', { document: dirtyPage });
    expect(norm.status).toBe('ok');
    const adjCodes = new Set((norm.data.adjustments as Array<{ code: string }>).map((a): string => a.code));
    expect(adjCodes.has('DIMENSION_FILTER_DEFAULT_WRAPPED')).toBe(true);
    expect(adjCodes.has('PERIOD_FILTER_FIXED_TIME_STRIPPED')).toBe(true);
    const normDoc = norm.data.document as {
      filters: Array<{ default: unknown }>;
      dataSources: { kpi: { source: { query: { body: { dsl_list: Array<{ filter: { time: Record<string, unknown> } }> } } } } };
    };
    expect(normDoc.filters[0]?.default).toEqual(['CNY']);
    expect(normDoc.dataSources.kpi.source.query.body.dsl_list[0]?.filter.time).toEqual({
      is_aggregate: 1,
    });
  });

  function createDryRunMapPage(): Record<string, unknown> {
    return {
      schemaVersion: versionPolicy.current,
      id: 'dry-run-map-test',
      layout: 'dashboard',
      dataSources: {
        geo: {
          fields: {
            region: { type: 'string', role: 'dimension', queryField: '地区部' },
            amount: { type: 'number', role: 'measure', queryField: '签约额' },
          },
          source: {
            type: 'query',
            query: {
              language: 'dqe',
              body: { dsl_list: [{ output_dims: ['地区部'], output_metrics: ['签约额'] }] },
            },
          },
        },
      },
      sections: [
        {
          id: 's1',
          components: [
            {
              id: 'm1',
              type: 'mapChart',
              layout: { span: 12 },
              data: { main: 'geo' },
              props: {
                map: 'world',
                nameField: 'region',
                valueField: 'amount',
                nameMap: { 中国: 'China' },
              },
            },
          ],
        },
      ],
    };
  }

  it('page.dry-run 通过内置自检并阻止原型污染 patch', (): void => {
    for (const profile of ['dashboard', 'report'] as const) {
      for (const vector of dryRunSelfTests(profile)) {
        const res = runPageDryRun(vector.input, { profile, validateDocument: dryRunValidate });
        expect(res.status).toBe(vector.expectedStatus);
        if (vector.expectedDiagnostic) {
          expect(res.diagnostics.map((d): unknown => d.code)).toContain(vector.expectedDiagnostic);
        }
      }
    }

    const baseMapPage = createDryRunMapPage();
    const protoRes = runPageDryRun(
      {
        document: baseMapPage,
        patch: [{ op: 'add', path: '/__proto__/polluted', value: true }],
      },
      { profile: 'dashboard', validateDocument: dryRunValidate },
    );
    expect(protoRes.status).toBe('error');
    expect(protoRes.diagnostics[0]?.code).toBe('PATCH_APPLY_FAILED');
  });

  it('page.dry-run 离线预演 RFC 6902 patch、合并校验与 Lint 并核验地图样本行', (): void => {
    const baseMapPage = createDryRunMapPage();
    const snapshot = structuredClone(baseMapPage);

    // 1. Patch + sampleRowsBySource with mismatched region-dept names -> MAP_REGION_UNRESOLVED
    const mismatchRes = runPageDryRun(
      {
        document: baseMapPage,
        patch: [
          { op: 'test', path: '/sections/0/components/0/props/map', value: 'world' },
          { op: 'add', path: '/sections/0/components/0/props/title', value: '全球热力' },
        ],
        sampleRowsBySource: {
          geo: [
            { 地区部: '亚太地区部', 签约额: 100 },
            { 地区部: '拉美地区部', 签约额: 80 },
          ],
        },
        includeNormalizedPreview: true,
      },
      { profile: 'dashboard', validateDocument: dryRunValidate },
    );
    expect(baseMapPage).toEqual(snapshot);
    expect(mismatchRes.status).toBe('partial');
    expect(mismatchRes.data.patchApplied).toBe(true);
    const findings = mismatchRes.data.findings as Array<{
      code: string;
      scope: string;
      invariantId?: string;
    }>;
    expect(findings.some((f): boolean => f.code === 'MAP_REGION_UNRESOLVED' && f.scope === 'cross-node')).toBe(true);
    expect(findings.some((f): boolean => f.invariantId === 'map-chart-region-namespace-alignment')).toBe(true);
    expect(mismatchRes.data.mapCoverage).toEqual([
      {
        componentId: 'm1',
        map: 'world',
        sourceId: 'geo',
        matched: 0,
        total: 2,
        unresolvedSample: ['亚太地区部', '拉美地区部'],
      },
    ]);
    expect(Array.isArray(mismatchRes.data.normalizedAdjustments)).toBe(true);

    // 2. Full-match sample rows -> clean ok
    const matchedRes = runPageDryRun(
      {
        document: baseMapPage,
        sampleRowsBySource: {
          geo: [
            { 地区部: '中国', 签约额: 100 },
            { 地区部: 'Germany', 签约额: 80 },
          ],
        },
      },
      { profile: 'dashboard', validateDocument: dryRunValidate },
    );
    expect(matchedRes.status).toBe('ok');
    expect(matchedRes.data.mapCoverage).toEqual([
      {
        componentId: 'm1',
        map: 'world',
        sourceId: 'geo',
        matched: 2,
        total: 2,
        unresolvedSample: [],
      },
    ]);
  });
});
