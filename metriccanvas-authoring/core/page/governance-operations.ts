/**
 * Profile-pack Node operations (`page.lint`, `table.scaffold`, `page.normalize`, `page.bind`)
 * sharing the exact product validator, Table Capability Linter, deterministic table scaffold,
 * authoring tolerance normalizer, and deterministic source binder.
 */
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { validate } from '../../../packages/page/src/validate';
import { versionPolicy } from '../../../packages/page/src/version';
import { formatLintDiagnostics, normalizeAuthoringPage } from './authoring-tolerance';
import {
  buildDashboardDataSource,
  type DataSourceBuildInput,
  type DataSourceBuildReceipt,
} from './data-source-build';
import { bindPageSources } from './source-bind';
import {
  scaffoldTablePage,
  type TableScaffoldIntent,
  type TableScaffoldKind,
} from './table-scaffold';

export {
  normalizeAuthoringPage,
  type PageAdjustment,
  type PageNormalizeReceipt,
} from './authoring-tolerance';
export {
  buildDashboardDataSource,
  type DataSourceBuildInput,
  type DataSourceBuildReceipt,
  type FieldHint,
} from './data-source-build';
export { bindPageSources, type PageBindInput, type PageBindReceipt } from './source-bind';

export interface OperationReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

const VALID_SCAFFOLD_KINDS = new Set<TableScaffoldKind>([
  'multi-metric-paged-join',
  'multi-metric-record-join',
  'multi-object-paged-union',
  'pinned-summary',
]);

const FINDING_SCHEMA = {
  type: 'object',
  properties: {
    severity: { enum: ['warning', 'precondition'] },
    code: { type: 'string' },
    path: { type: 'string' },
    message: { type: 'string' },
    relatedPaths: { type: 'array', items: { type: 'string' } },
    fixOptions: { type: 'array', items: { type: 'string' } },
  },
  required: ['severity', 'code', 'path', 'message'],
};

const ADJUSTMENT_SCHEMA = {
  type: 'object',
  properties: {
    code: { type: 'string' },
    path: { type: 'string' },
    detail: { type: 'string' },
  },
  required: ['code', 'path', 'detail'],
};

export const GOVERNANCE_OPERATIONS = {
  'page.lint': {
    inputSchema: {
      type: 'object',
      properties: { document: {} },
      required: ['document'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'warnings', 'runtimePreconditions'],
    },
    errorCodes: ['INVALID_REQUEST', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
  'table.scaffold': {
    inputSchema: {
      type: 'object',
      properties: {
        kind: { enum: [...VALID_SCAFFOLD_KINDS] },
        pageId: { type: 'string', minLength: 1 },
        title: { type: 'string', minLength: 1 },
        mainObjectType: { type: 'string', minLength: 1 },
        supplementObjectType: { type: 'string', minLength: 1 },
        joinKey: {
          type: 'object',
          properties: {
            field: { type: 'string', minLength: 1 },
            queryField: { type: 'string', minLength: 1 },
            label: { type: 'string', minLength: 1 },
          },
          required: ['field', 'queryField'],
          additionalProperties: false,
        },
        recordKey: {
          type: 'object',
          properties: {
            field: { type: 'string', minLength: 1 },
            queryField: { type: 'string', minLength: 1 },
            label: { type: 'string', minLength: 1 },
          },
          required: ['field', 'queryField'],
          additionalProperties: false,
        },
        searchField: { type: 'string', minLength: 1 },
        defaultSortField: { type: 'string', minLength: 1 },
        pageSize: { type: 'integer', minimum: 1 },
        columns: { type: 'array', items: { type: 'object' } },
      },
      required: ['kind', 'pageId', 'title'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { const: true },
        schemaVersion: { type: 'string' },
        document: { type: 'object' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'schemaVersion', 'document', 'warnings', 'runtimePreconditions'],
    },
    errorCodes: ['INVALID_REQUEST', 'SCAFFOLD_VALIDATION_FAILED'],
    sideEffects: 'none' as const,
  },
  'page.normalize': {
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        stripInitial: {
          type: 'boolean',
          description:
            '是否移除所有数据源中的 source.initial 静态数据（Dashboard Profile 默认启用）',
        },
      },
      required: ['document'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        schemaVersion: { type: 'string' },
        document: { type: 'object' },
        adjustments: { type: 'array', items: ADJUSTMENT_SCHEMA },
        errors: { type: 'array', items: { type: 'object' } },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: [
        'ok',
        'schemaVersion',
        'document',
        'adjustments',
        'errors',
        'warnings',
        'runtimePreconditions',
      ],
    },
    errorCodes: ['INVALID_REQUEST', 'SCHEMA_ERROR', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
  'page.bind': {
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        sources: { type: 'object', additionalProperties: { type: 'object' } },
        sourceMap: {
          type: 'object',
          description:
            '模板数据源重命名映射：{ "<模板既有 dataSources 键>": "<传入 sources 中的键>" }',
          additionalProperties: { type: 'string', minLength: 1 },
        },
        preserveBindings: { type: 'boolean' },
        stripInitial: {
          type: 'boolean',
          description: '是否在绑定时省略 source.initial 静态数据（Dashboard Profile 默认启用）',
        },
      },
      required: ['document', 'sources'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        document: { type: 'object' },
        boundSources: { type: 'array', items: { type: 'string' } },
        adjustments: { type: 'array', items: ADJUSTMENT_SCHEMA },
        errors: { type: 'array', items: { type: 'object' } },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: [
        'ok',
        'document',
        'boundSources',
        'adjustments',
        'errors',
        'warnings',
        'runtimePreconditions',
      ],
    },
    errorCodes: ['INVALID_REQUEST', 'BIND_ALIGNMENT_REQUIRED', 'SCHEMA_ERROR', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
  'dataSource.build': {
    inputSchema: {
      type: 'object',
      properties: {
        dataSourceId: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]*$' },
        dsl: {
          type: 'object',
          description:
            '单条 DQE 查询对象（指标型或对象型），也可传 { dsl_list: [singleItem] } 自动解包',
        },
        sampleRows: {
          type: 'array',
          items: { type: 'object' },
          description:
            '可选 DQE 样本行，仅用于推断字段类型、可空性与默认格式，绝不写入 source.initial',
        },
        filterBindings: { type: 'object' },
        paramBindings: { type: 'object' },
        paginationMode: { enum: ['none', 'local', 'query'] },
        pageSize: { type: 'integer', minimum: 1 },
        resultScope: { const: 'complete' },
        fieldHints: { type: 'object', additionalProperties: { type: 'object' } },
      },
      required: ['dataSourceId', 'dsl'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        dataSourceId: { type: 'string' },
        dataSource: { type: 'object' },
        sources: { type: 'object' },
        fieldMap: { type: 'object', additionalProperties: { type: 'string' } },
        tableHints: { type: ['object', 'null'] },
        adjustments: { type: 'array', items: ADJUSTMENT_SCHEMA },
      },
      required: [
        'ok',
        'dataSourceId',
        'dataSource',
        'sources',
        'fieldMap',
        'tableHints',
        'adjustments',
      ],
    },
    errorCodes: [
      'INVALID_REQUEST',
      'SCHEMA_ERROR',
      'FILTER_DIMS_INVALID',
      'FILTER_METRICS_INVALID',
    ],
    sideEffects: 'none' as const,
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function runPageLint(input: Record<string, unknown>): OperationReceipt {
  if (!isObject(input.document)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        { code: 'INVALID_REQUEST', path: '/document', message: 'Expected a page document object' },
      ],
    };
  }
  const report = lintPageTables(input.document);
  return {
    status: report.ok ? 'ok' : 'partial',
    data: {
      ok: report.ok,
      warnings: report.warnings,
      runtimePreconditions: report.runtimePreconditions,
    },
    diagnostics: formatLintDiagnostics(report.warnings),
  };
}

function isValidTableScaffoldInput(kind: unknown, pageId: unknown, title: unknown): boolean {
  if (typeof kind !== 'string' || !VALID_SCAFFOLD_KINDS.has(kind as TableScaffoldKind)) {
    return false;
  }
  if (typeof pageId !== 'string' || !pageId.trim()) {
    return false;
  }
  return typeof title === 'string' && Boolean(title.trim());
}

function runTableScaffold(input: Record<string, unknown>): OperationReceipt {
  const { kind, pageId, title } = input;
  if (!isValidTableScaffoldInput(kind, pageId, title)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/',
          message: [
            'kind must be one of multi-metric-paged-join | multi-metric-record-join | ',
            'multi-object-paged-union | pinned-summary, and pageId/title must be non-empty strings',
          ].join(''),
        },
      ],
    };
  }
  const document = scaffoldTablePage(input as unknown as TableScaffoldIntent);
  const errors = validate(document);
  if (errors.length > 0) {
    return {
      status: 'error',
      data: {},
      diagnostics: errors.map((e): { code: string; path: string; message: string } => ({
        code: 'SCAFFOLD_VALIDATION_FAILED',
        path: e.path,
        message: e.message,
      })),
    };
  }
  const lint = lintPageTables(document);
  return {
    status: 'ok',
    data: {
      ok: true,
      schemaVersion: versionPolicy.current,
      document,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
    },
    diagnostics: [],
  };
}

function runPageNormalize(input: Record<string, unknown>): OperationReceipt {
  if (!isObject(input.document)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        { code: 'INVALID_REQUEST', path: '/document', message: 'Expected a page document object' },
      ],
    };
  }
  return normalizeAuthoringPage(input.document, {
    stripInitial: input.stripInitial === true,
  });
}

function validateSourceMap(value: unknown): Record<string, string> | null {
  if (value === undefined) {
    return {};
  }
  if (!isObject(value)) {
    return null;
  }
  const out = new Map<string, string>();
  for (const [key, mapped] of Object.entries(value)) {
    if (typeof mapped !== 'string' || mapped.trim().length === 0) {
      return null;
    }
    out.set(key, mapped);
  }
  return Object.fromEntries(out);
}

function runPageBind(input: Record<string, unknown>): OperationReceipt {
  if (!isObject(input.document)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        { code: 'INVALID_REQUEST', path: '/document', message: 'Expected a page document object' },
      ],
    };
  }
  if (!isObject(input.sources)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        { code: 'INVALID_REQUEST', path: '/sources', message: 'Expected a sources record object' },
      ],
    };
  }
  const sourceMap = validateSourceMap(input.sourceMap);
  if (sourceMap === null) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/sourceMap',
          message: 'sourceMap must map template dataSource IDs to non-empty source keys',
        },
      ],
    };
  }
  if (input.preserveBindings !== undefined && typeof input.preserveBindings !== 'boolean') {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        {
          code: 'INVALID_REQUEST',
          path: '/preserveBindings',
          message: 'preserveBindings must be a boolean',
        },
      ],
    };
  }
  return bindPageSources({
    document: input.document,
    sources: input.sources,
    sourceMap,
    preserveBindings: input.preserveBindings,
    stripInitial: input.stripInitial === true,
  });
}

function runDataSourceBuild(input: Record<string, unknown>): OperationReceipt {
  if (!isObject(input.dsl)) {
    return {
      status: 'error',
      data: {},
      diagnostics: [
        { code: 'INVALID_REQUEST', path: '/dsl', message: 'Expected a single DQE DSL object' },
      ],
    };
  }
  return buildDashboardDataSource(input as unknown as DataSourceBuildInput);
}

export function runGovernanceOperation(
  operation: string,
  input: Record<string, unknown>,
): OperationReceipt {
  if (operation === 'page.lint') {
    return runPageLint(input ?? {});
  }
  if (operation === 'table.scaffold') {
    return runTableScaffold(input ?? {});
  }
  if (operation === 'page.normalize') {
    return runPageNormalize(input ?? {});
  }
  if (operation === 'page.bind') {
    return runPageBind(input ?? {});
  }
  if (operation === 'dataSource.build') {
    return runDataSourceBuild(input ?? {});
  }
  return {
    status: 'error',
    data: {},
    diagnostics: [
      { code: 'INVALID_REQUEST', path: '/', message: `Unknown operation: ${operation}` },
    ],
  };
}

const cleanLintPage = {
  schemaVersion: versionPolicy.current,
  id: 'lint-self-test',
  layout: 'dashboard',
  dataSources: {},
  sections: [
    {
      id: 's1',
      components: [{ id: 't1', type: 'text', props: { body: 'ok' }, layout: { span: 12 } }],
    },
  ],
};

const normalizeSelfTestPage = {
  schemaVersion: versionPolicy.current,
  id: 'normalize-self-test',
  layout: 'dashboard',
  dataSources: {},
  sections: [
    { id: 's1', components: [{ id: 't1', type: 'text', props: { body: 'ok', title: null } }] },
  ],
};

const bindSelfTestPage = {
  schemaVersion: versionPolicy.current,
  id: 'bind-self-test',
  layout: 'dashboard',
  dataSources: {
    result: {
      fields: {
        region: { type: 'string', role: 'dimension' },
        requests: { type: 'number', role: 'measure' },
      },
      source: {
        type: 'inline',
        rows: [{ region: '华东', requests: 10 }],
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
          data: { main: 'result' },
          props: {
            columns: [
              { field: 'region', title: '区域' },
              { field: 'requests', title: '请求量' },
            ],
          },
        },
      ],
    },
  ],
};

const bindSelfTestSources = {
  result: {
    fields: {
      region: { queryField: '区域', type: 'string', role: 'dimension', label: '区域' },
      requests: {
        queryField: 'Tokens请求量',
        type: 'number',
        role: 'measure',
        label: 'Tokens请求量',
      },
    },
    source: {
      type: 'query',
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
        rows: [{ 区域: '华东', Tokens请求量: 18 }],
        totalCount: 1,
      },
    },
  },
};

export const GOVERNANCE_SELF_TESTS = [
  { operation: 'page.lint', input: { document: cleanLintPage }, expectedStatus: 'ok' },
  { operation: 'page.lint', input: { document: null }, expectedStatus: 'error' },
  {
    operation: 'table.scaffold',
    input: { kind: 'multi-metric-paged-join', pageId: 'self-test-join', title: '自检多指标联查表' },
    expectedStatus: 'ok',
  },
  {
    operation: 'table.scaffold',
    input: { kind: 'unknown-kind', pageId: 'bad', title: 'bad' },
    expectedStatus: 'error',
  },
  {
    operation: 'dataSource.build',
    input: {
      dataSourceId: 'region-norms',
      dsl: {
        output_dims: ['地区部'],
        output_metrics: ['商务申请规范率'],
        filter: {
          dims: [{ dim_name: '国内或海外', dim_value_list: ['国内'] }],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: [0.5] }],
        },
      },
      sampleRows: [{ 地区部: '华东', 商务申请规范率: 92.4 }],
      paginationMode: 'query',
      pageSize: 20,
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'dataSource.build',
    input: {
      dataSourceId: 'bad-dims-keys',
      dsl: {
        output_dims: ['地区部'],
        output_metrics: ['商务申请规范率'],
        filter: { dims: [{ name: '国内或海外', values: ['国内'] }], metrics: [] },
      },
    },
    expectedStatus: 'error',
  },
  {
    operation: 'dataSource.build',
    input: {
      dataSourceId: 'bad-metrics-scalar',
      dsl: {
        output_dims: ['地区部'],
        output_metrics: ['商务申请规范率'],
        filter: {
          dims: [],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: 0.5 }],
        },
      },
    },
    expectedStatus: 'error',
  },
  {
    operation: 'dataSource.build',
    input: { dataSourceId: 'BAD_ID', dsl: {} },
    expectedStatus: 'error',
  },
  { operation: 'page.normalize', input: { document: normalizeSelfTestPage }, expectedStatus: 'ok' },
  { operation: 'page.normalize', input: { document: null }, expectedStatus: 'error' },
  {
    operation: 'page.bind',
    input: { document: bindSelfTestPage, sources: bindSelfTestSources },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.bind',
    input: { document: bindSelfTestPage, sources: null },
    expectedStatus: 'error',
  },
];
