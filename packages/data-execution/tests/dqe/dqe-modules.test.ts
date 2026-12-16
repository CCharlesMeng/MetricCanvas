import type { EffectiveQuery, QueryRowNormalizationIssue } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import { createDqeGateway } from '../../src/dqe/dqe';
import {
  createInMemoryDqeDiagnostics,
  diagnosticErrorCode,
  recordDqeDiagnostic,
} from '../../src/dqe/http-gateway/diagnostics';
import {
  cancelledError,
  classifiedFetchError,
  DqeGatewayError,
  gatewayNormalizationError,
  httpStatusError,
} from '../../src/dqe/errors';
import {
  canConsumeResult,
  decodeEncodedColumnCandidates,
  dedupedDimensionValues,
  envelopeResults,
  unpackBatchResult,
  unpackDimensionValuesResult,
} from '../../src/dqe/response';
import { TableFilterConflict } from '../../src/dqe/table-filters';
import type { DataGatewayResult, ColumnCandidatesPage } from '../../src/ports';

const baseQuery: EffectiveQuery = {
  language: 'dqe',
  body: {
    dsl_list: [
      {
        output_dims: ['地区'],
        output_metrics: ['收入'],
        filter: { dims: [], metrics: [] },
        order: {},
      },
    ],
  },
  fieldMappings: {
    region: { queryField: '地区', type: 'string', role: 'dimension', nullable: false },
    revenue: { queryField: '收入', type: 'number', role: 'measure', nullable: false },
  },
  filterValues: [],
};

const normalizationCases: Array<[QueryRowNormalizationIssue, string, string]> = [
  [{ code: 'ROWS_NOT_ARRAY' }, 'DQE_ROW_CONTRACT_ERROR', 'DQE data 必须是数组'],
  [{ code: 'ROW_NOT_OBJECT', rowIndex: 1 }, 'DQE_ROW_CONTRACT_ERROR', 'DQE data[1] 必须是对象'],
  [
    {
      code: 'MISSING_QUERY_FIELD',
      rowIndex: 0,
      fieldId: 'region',
      queryField: '地区',
      actualFields: ['收入'],
    },
    'DQE_FIELD_MAPPING_ERROR',
    '响应缺少映射字段:地区',
  ],
  [
    {
      code: 'NULL_NOT_ALLOWED',
      rowIndex: 2,
      fieldId: 'region',
      queryField: '地区',
      expectedType: 'string',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '字段 地区 为 null,契约声明 nullable=false',
  ],
  [
    {
      code: 'TYPE_MISMATCH',
      rowIndex: 0,
      fieldId: 'revenue',
      queryField: '收入',
      expectedType: 'number',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '字段 收入 不符合类型 number',
  ],
  [
    {
      code: 'DETAIL_LIST_TOO_LARGE',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      maximum: 100,
      actualLength: 101,
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 明细 超过 100 项上限',
  ],
  [
    {
      code: 'SEMANTIC_HTML_TOO_LARGE',
      rowIndex: 0,
      fieldId: 'note',
      queryField: '说明',
      maximum: 500,
      actualLength: 600,
    },
    'DQE_ROW_CONTRACT_ERROR',
    '语义 HTML 字段 说明 超过 500 字符上限',
  ],
  [
    {
      code: 'DETAIL_ITEM_NOT_OBJECT',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 3,
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 明细[3] 必须是对象',
  ],
  [
    {
      code: 'MISSING_DETAIL_QUERY_FIELD',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 1,
      itemFieldId: 'code',
      itemQueryField: '编码',
      actualFields: ['名称'],
    },
    'DQE_FIELD_MAPPING_ERROR',
    '嵌套明细 明细[1] 缺少映射字段:编码',
  ],
  [
    {
      code: 'DETAIL_UNDECLARED_FIELD',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 0,
      itemFieldId: 'extra',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 明细[0] 包含未声明字段:extra',
  ],
  [
    {
      code: 'DETAIL_MISSING_FIELD',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 2,
      itemFieldId: 'name',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 明细[2] 缺少字段:name',
  ],
  [
    {
      code: 'DETAIL_NULL_NOT_ALLOWED',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 0,
      itemFieldId: 'name',
      expectedType: 'string',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 name 为 null,契约声明 nullable=false',
  ],
  [
    {
      code: 'DETAIL_TYPE_MISMATCH',
      rowIndex: 0,
      fieldId: 'items',
      queryField: '明细',
      itemIndex: 1,
      itemFieldId: 'amount',
      itemQueryField: '金额',
      expectedType: 'number',
    },
    'DQE_ROW_CONTRACT_ERROR',
    '嵌套明细字段 金额 不符合类型 number',
  ],
];
describe('DQE errors module', (): void => {
  it.each(normalizationCases)(
    'maps normalization issue %o to %s',
    (issue, expectedCode, expectedMessage): void => {
      const error = gatewayNormalizationError(issue);
      expect(error).toBeInstanceOf(DqeGatewayError);
      expect(error.code).toBe(expectedCode);
      expect(error.message).toBe(expectedMessage);
    },
  );

  it('classifies HTTP status and fetch failures deterministically', (): void => {
    expect(httpStatusError(401).code).toBe('DQE_AUTH_REQUIRED');
    expect(httpStatusError(403).code).toBe('DQE_FORBIDDEN');
    expect(httpStatusError(502).code).toBe('DQE_TRANSPORT_ERROR');

    const existing = cancelledError();
    expect(classifiedFetchError(existing, true, 1000)).toBe(existing);
    expect(classifiedFetchError(new Error('late'), true, 180_000).code).toBe('DQE_TIMEOUT');
    expect(
      classifiedFetchError(
        Object.assign(new Error('aborted'), { name: 'AbortError' }),
        false,
        180_000,
      ).code,
    ).toBe('DQE_CANCELLED');
    expect(classifiedFetchError(new Error('network down'), false, 180_000).code).toBe(
      'DQE_TRANSPORT_ERROR',
    );
  });
});

describe('DQE response unpacking module', (): void => {
  it('validates envelope retCode and results length', (): void => {
    expect(envelopeResults({ retCode: 'CBC.0000', results: [{}] }, 1)).toEqual([{}]);
    expect((): unknown[] => envelopeResults({ retCode: 'ERR.1', results: [] }, 1)).toThrow(
      DqeGatewayError,
    );
    expect((): unknown[] => envelopeResults({ retCode: 'CBC.0000', results: [] }, 1)).toThrow(
      DqeGatewayError,
    );
  });

  it('unpacks batch results and allows non-SUCCESS payloads when data rows exist', (): void => {
    expect(canConsumeResult({ code: 'SUCCESS', data: [] })).toBe(true);
    expect(canConsumeResult({ code: 'PARTIAL', data: [{ 地区: '华东' }] })).toBe(true);
    expect(canConsumeResult({ code: 'FAILED', data: [] })).toBe(false);

    const unpacked = unpackBatchResult(
      { code: 'SUCCESS', total_count: 1, data: [{ 地区: '华东', 收入: 42 }] },
      baseQuery,
    );
    expect(unpacked).toEqual({
      rows: [{ region: '华东', revenue: 42 }],
      totalCount: 1,
    });
    expect(
      (): DataGatewayResult => unpackBatchResult({ code: 'FAILED', data: [] }, baseQuery),
    ).toThrow(DqeGatewayError);
  });

  it('dedupes dimension values and unpacks unavailable results cleanly', (): void => {
    expect(unpackDimensionValuesResult({ code: 'REJECTED', data: [] }, '地区')).toEqual({
      kind: 'unavailable',
    });
    expect(
      dedupedDimensionValues(
        [
          { 地区: 'east', 地区__label: '华东' },
          { 地区: 'east', 地区__label: '重复' },
          { 地区: null },
          { 地区: 2 },
        ],
        '地区',
      ),
    ).toEqual([
      { value: 'east', label: '华东' },
      { value: '2', label: '2' },
    ]);
  });

  it('validates encoded column candidate totals and value/label contracts', (): void => {
    expect(
      decodeEncodedColumnCandidates(
        { rows: [{ code: 'A', name: '甲' }], totalCount: 1 },
        { valueField: 'code', labelField: 'name' },
        0,
        50,
      ),
    ).toEqual({
      kind: 'values',
      candidates: [{ value: 'A', label: '甲' }],
      totalCount: 1,
    });
    expect(
      (): ColumnCandidatesPage =>
        decodeEncodedColumnCandidates({ rows: [{ code: 'A' }] }, { valueField: 'code' }, 0, 50),
    ).toThrow(DqeGatewayError);
  });
});

describe('DQE diagnostics module', (): void => {
  it('classifies error codes and publishes bounded in-memory records', (): void => {
    expect(diagnosticErrorCode(new DqeGatewayError('DQE_TIMEOUT', 'timeout'))).toBe('DQE_TIMEOUT');
    expect(diagnosticErrorCode(new TableFilterConflict('conflict'))).toBe(
      'DQE_FILTER_BINDING_ERROR',
    );
    expect(diagnosticErrorCode(new Error('other'))).toBe('UNKNOWN');

    const store = createInMemoryDqeDiagnostics(1);
    const seen: number[] = [];
    const unsubscribe = store.subscribe((records): number => seen.push(records.length));

    recordDqeDiagnostic(
      store,
      {
        executionId: 'exec-1',
        startedAt: '2026-01-01T00:00:00.000Z',
        startedMs: Date.now(),
        context: { pageId: 'p1', dataSourceIds: ['s1'] },
      },
      { status: 'success', batchId: 'b1', rowCount: 3, totalCount: 3 },
    );
    recordDqeDiagnostic(
      store,
      { executionId: 'exec-2', startedAt: '2026-01-01T00:00:01.000Z', startedMs: Date.now() },
      { status: 'error', errorCode: 'DQE_TIMEOUT' },
    );

    expect(store.records()).toHaveLength(1);
    expect(store.records()[0]?.executionId).toBe('exec-2');
    expect(seen).toEqual([0, 1, 1]);
    unsubscribe();
  });

  it('invokes fetchImpl unbound so browser window.fetch never throws Illegal invocation', async (): Promise<void> => {
    let observedThis: unknown = Symbol('unset');
    const strictFetch = async function (this: unknown): Promise<Response> {
      observedThis = this;
      return new Response(
        JSON.stringify({
          retCode: 'CBC.0000',
          results: [{ code: 'SUCCESS', total_count: 1, data: [{ 地区: '华东', 收入: 42 }] }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    } as unknown as typeof fetch;

    const gateway = createDqeGateway({ endpoint: '/dqe', fetchImpl: strictFetch });
    const result = await gateway.fetchData(baseQuery);
    expect(observedThis).toBeUndefined();
    expect(result.rows).toEqual([{ region: '华东', revenue: 42 }]);
  });
});
