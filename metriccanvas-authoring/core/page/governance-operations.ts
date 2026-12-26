/**
 * Profile-pack Node operations (`page.lint`, `table.scaffold`, `page.normalize`, `page.bind`)
 * sharing the exact product validator, Table Capability Linter, deterministic table scaffold,
 * authoring tolerance normalizer, and deterministic source binder.
 */
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { validate, versionPolicy } from '../../../packages/page/src/index';
import {
  CORE_GOVERNANCE_SELF_TESTS,
  runCoreGovernanceOperation,
  type OperationReceipt,
} from './core-governance';
import {
  buildDashboardDataSource,
  type DataSourceBuildInput,
  type DataSourceBuildReceipt,
} from './data-source-build';
import {
  scaffoldDashboardPage,
  validatePageScaffoldSpec,
  validateScaffoldOutput,
  type PageScaffoldSpec,
} from './page-scaffold';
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
export type { OperationReceipt } from './core-governance';
export {
  buildDashboardDataSource,
  type DataSourceBuildInput,
  type DataSourceBuildReceipt,
  type FieldHint,
} from './data-source-build';
export { bindPageSources, type PageBindInput, type PageBindReceipt } from './source-bind';

const VALID_SCAFFOLD_KINDS = new Set<TableScaffoldKind>([
  'multi-metric-paged-join',
  'multi-metric-record-join',
  'multi-object-paged-union',
  'pinned-summary',
]);

const FINDING_SCHEMA = {
  type: 'object',
  properties: {
    severity: { enum: ['warning', 'precondition', 'advisory'] },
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
      properties: {
        document: {},
        intentCheck: {
          type: 'object',
          properties: {
            requiredTypes: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string', minLength: 1 },
                  minCount: { type: 'integer', minimum: 1 },
                },
                required: ['type'],
                additionalProperties: false,
              },
            },
            forbiddenTypes: { type: 'array', items: { type: 'string', minLength: 1 } },
            pendingSlots: { type: 'array', items: { type: 'string', minLength: 1 } },
          },
          additionalProperties: false,
        },
      },
      required: ['document'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
        advisories: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'warnings', 'runtimePreconditions'],
    },
    errorCodes: ['INVALID_REQUEST', 'PAGE_LINT_WARNING'],
    sideEffects: 'none' as const,
  },
  'page.scaffold': {
    inputSchema: {
      type: 'object',
      properties: {
        archetype: {
          enum: ['overview', 'topic', 'detail', 'profile', 'custom'],
          description: 'IOC 标准页面范式：overview(总览页)/topic(专题页)/detail(下钻详情页)/profile(单对象档案页)/custom(自定义)',
        },
        pageId: { type: 'string', minLength: 1, description: '小写字母数字连字符页面ID' },
        title: { type: 'string', minLength: 1, description: '页面标题' },
        notice: { type: 'string', description: '可选顶部口径说明文字' },
        header: {
          type: 'object',
          properties: {
            back: { anyOf: [{ type: 'boolean' }, { const: 'auto' }] },
            filters: {
              type: 'array',
              items: {
                enum: [
                  'keyOffice',
                  'currency',
                  'period',
                  'yearOnly',
                  'monthRange',
                  'timeModes',
                  'monthPoint',
                  'datePoint',
                  'region',
                  'numberRange',
                ],
              },
              description: '页头筛选预设数组，自动按 IOC 标准序排列并对齐 DQE 绑定',
            },
            dropdowns: { type: 'array', items: { type: 'object' } },
            dataAsOf: { type: 'string' },
            officeNavigateHref: { type: 'string' },
            paramDim: { type: 'string' },
          },
          additionalProperties: false,
        },
        slots: {
          type: 'object',
          description:
            '按需填槽（0残留、直出真DQE）：metricCard(metric,yoyMetric,momMetric,definitionTip,progressMetric,selectTab,colorRule:"inverse",extraMetrics), mapChart(map,dim,metric), pieChart(dim,metric,donut,legendTable), barChart/lineChart(dim,metric|metrics,horizontal,dualAxis,referenceLine), table(dims,metrics,expand,export,search,dynamicCurrencyTitle,drillHref), button(title,href), fieldText(dim)。',
          properties: {
            kpiStrip: { type: 'array', items: { type: 'object' } },
            primarySplit: {
              type: 'object',
              properties: {
                left: { type: 'object' },
                right: { type: 'object' },
                leftSpan: { type: 'integer', minimum: 1, maximum: 11 },
              },
              required: ['left', 'right'],
            },
            charts: { type: 'array', items: { type: 'object' } },
            tables: { type: 'array', items: { type: 'object' } },
            tabs: { type: 'array', items: { type: 'object' } },
            narratives: { type: 'array', items: { type: 'object' } },
            detailArea: { type: 'object' },
          },
        },
        sections: { type: 'array', items: { type: 'object' } },
        sectionGroups: { type: 'array', items: { type: 'object' } },
        i18n: { type: 'boolean' },
      },
      required: ['archetype', 'pageId', 'title'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { const: true },
        schemaVersion: { type: 'string' },
        archetype: { type: 'string' },
        document: { type: 'object' },
        pendingSlots: { type: 'array', items: { type: 'object' } },
        intentSummary: { type: 'object' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: [
        'ok',
        'schemaVersion',
        'archetype',
        'document',
        'pendingSlots',
        'intentSummary',
        'warnings',
        'runtimePreconditions',
      ],
    },
    errorCodes: ['INVALID_REQUEST', 'SCAFFOLD_VALIDATION_FAILED'],
    sideEffects: 'none' as const,
  },
  'table.scaffold': {
    inputSchema: {
      type: 'object',
      properties: {
        kind: {
          enum: [
            'multi-metric-paged-join',
            'multi-metric-record-join',
            'multi-object-paged-union',
            'pinned-summary',
          ],
        },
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
  'chart.patch': {
    inputSchema: {
      type: 'object',
      properties: {
        document: { type: 'object' },
        componentId: { type: 'string', minLength: 1 },
        patch: {
          type: 'object',
          description: '结构化高频调图意图（编译为合法 props + 对齐的 echartsOption）',
          properties: {
            title: { type: 'string' },
            stacked: { type: 'boolean' },
            horizontal: { type: 'boolean' },
            dualAxis: { type: 'boolean' },
            smooth: { type: 'boolean' },
            areaGradient: { type: 'boolean' },
            rounded: { type: 'boolean' },
            showValueLabels: { type: 'boolean' },
            showPointLabels: { type: 'boolean' },
            palette: { type: 'array', items: { type: 'string' } },
            legend: {
              type: 'object',
              properties: {
                show: { type: 'boolean' },
                position: { enum: ['top', 'bottom', 'left', 'right'] },
              },
            },
            grid: {
              type: 'object',
              properties: {
                top: { type: ['number', 'string'] },
                bottom: { type: ['number', 'string'] },
                left: { type: ['number', 'string'] },
                right: { type: ['number', 'string'] },
                containLabel: { type: 'boolean' },
              },
            },
            xAxis: {
              type: 'object',
              properties: {
                hide: { type: 'boolean' },
                min: { type: ['number', 'string'] },
                max: { type: ['number', 'string'] },
                splitNumber: { type: 'integer' },
                labelRotate: { type: 'number' },
                labelMode: { enum: ['auto', 'rotate', 'stagger'] },
                name: { type: 'string' },
              },
            },
            yAxis: {
              type: 'object',
              properties: {
                hide: { type: 'boolean' },
                min: { type: ['number', 'string'] },
                max: { type: ['number', 'string'] },
                splitNumber: { type: 'integer' },
                name: { type: 'string' },
                index: { enum: [0, 1] },
              },
            },
            seriesStyles: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  match: { type: ['string', 'number'] },
                  color: { type: 'string' },
                  lineType: { enum: ['solid', 'dashed', 'dotted'] },
                  lineWidth: { type: 'number' },
                  barWidth: { type: ['number', 'string'] },
                  barMaxWidth: { type: ['number', 'string'] },
                  labelShow: { type: 'boolean' },
                  labelPosition: { type: 'string' },
                  axis: { enum: ['primary', 'secondary'] },
                  kind: { enum: ['bar', 'line'] },
                  format: { type: 'string' },
                  unit: { type: 'string' },
                },
                required: ['match'],
              },
            },
            referenceLines: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  value: { type: 'number' },
                  label: { type: 'string' },
                  color: { type: 'string' },
                  lineType: { enum: ['solid', 'dashed', 'dotted'] },
                },
                required: ['value'],
              },
            },
            pie: {
              type: 'object',
              properties: {
                radius: {
                  anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                },
                center: { type: 'array', items: { type: 'string' } },
                roseType: { anyOf: [{ type: 'boolean' }, { enum: ['radius', 'area'] }] },
              },
            },
            rawEchartsOption: { type: 'object' },
          },
        },
      },
      required: ['document', 'componentId', 'patch'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        schemaVersion: { type: 'string' },
        componentId: { type: 'string' },
        document: { type: 'object' },
        adjustments: { type: 'array', items: ADJUSTMENT_SCHEMA },
        errors: { type: 'array' },
        warnings: { type: 'array', items: FINDING_SCHEMA },
        runtimePreconditions: { type: 'array', items: FINDING_SCHEMA },
      },
      required: ['ok', 'document', 'adjustments', 'errors', 'warnings'],
    },
    errorCodes: ['INVALID_REQUEST', 'CHART_TARGET_NOT_FOUND', 'CHART_UNSUPPORTED_COMPONENT'],
    sideEffects: 'none' as const,
  },
  'turn.policy': {
    inputSchema: {
      type: 'object',
      properties: {
        profile: { enum: ['dashboard', 'report'] },
        intentKind: { enum: ['create', 'data_edit', 'style_edit', 'repair'] },
        stage: { type: 'string' },
        errorCount: { type: 'integer', minimum: 0 },
        warningCount: { type: 'integer', minimum: 0 },
        repairRound: { type: 'integer', minimum: 0 },
        maxRepairRounds: { type: 'integer', minimum: 1 },
      },
      required: ['profile', 'intentKind'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        action: { enum: ['allow', 'repair', 'halt'] },
        allowedOperations: { type: 'array', items: { type: 'string' } },
        recommendedDocs: { type: 'array', items: { type: 'string' } },
        remainingRepairRounds: { type: 'integer', minimum: 0 },
        reason: { type: 'string' },
      },
      required: [
        'action',
        'allowedOperations',
        'recommendedDocs',
        'remainingRepairRounds',
        'reason',
      ],
    },
    errorCodes: ['INVALID_REQUEST'],
    sideEffects: 'none' as const,
  },
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function runPageScaffold(input: Record<string, unknown>): OperationReceipt {
  const specErrors = validatePageScaffoldSpec(input);
  if (specErrors.length > 0) {
    return {
      status: 'error',
      data: {},
      diagnostics: specErrors.map((e) => ({
        code: 'INVALID_REQUEST',
        path: e.path,
        message: e.message,
      })),
    };
  }
  const spec = input as unknown as PageScaffoldSpec;
  const { document, pendingSlots, intentSummary } = scaffoldDashboardPage(spec);
  const { errors, lint } = validateScaffoldOutput(document);
  if (errors.length > 0 || !lint.ok) {
    return {
      status: 'error',
      data: { document, errors, warnings: lint.warnings },
      diagnostics: [
        ...errors.map((err) => ({
          code: 'SCAFFOLD_VALIDATION_FAILED',
          path: err.path,
          message: err.message,
        })),
        ...lint.warnings.map((w) => ({
          code: w.code,
          path: w.path,
          message: w.message,
        })),
      ],
    };
  }
  return {
    status: 'ok',
    data: {
      ok: true,
      schemaVersion: versionPolicy.current,
      archetype: spec.archetype,
      document,
      pendingSlots,
      intentSummary,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
    },
    diagnostics: [],
  };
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
  if (
    operation === 'page.lint' ||
    operation === 'page.normalize' ||
    operation === 'page.bind' ||
    operation === 'chart.patch' ||
    operation === 'turn.policy'
  ) {
    return runCoreGovernanceOperation(operation, input ?? {});
  }
  if (operation === 'page.scaffold') {
    return runPageScaffold(input ?? {});
  }
  if (operation === 'table.scaffold') {
    return runTableScaffold(input ?? {});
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

export const GOVERNANCE_SELF_TESTS = [
  ...CORE_GOVERNANCE_SELF_TESTS,
  {
    operation: 'page.scaffold',
    input: {
      archetype: 'overview',
      pageId: 'self-test-overview',
      title: '自检经营总览',
      header: { filters: ['keyOffice', 'period', 'region'] },
      slots: {
        kpiStrip: [{ type: 'metricCard', title: '签约额', withProgress: true }],
        primarySplit: {
          left: { type: 'mapChart', map: 'china' },
          right: { type: 'pieChart', donut: true },
        },
        detailArea: {
          type: 'tabContainer',
          tabs: [{ label: '明细', components: [{ type: 'table' }] }],
        },
      },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.scaffold',
    input: {
      archetype: 'overview',
      pageId: 'self-test-direct-dqe',
      title: '自检一步编译总览',
      header: { filters: ['keyOffice', 'period', 'region'] },
      slots: {
        kpiStrip: [
          { type: 'metricCard', title: '指标A', metric: '指标A', progressMetric: '指标A达成率' },
          { type: 'metricCard', title: '指标B', metric: '指标B', extraMetrics: [{ label: '子项', metric: '指标B子项' }] },
        ],
        charts: [
          {
            type: 'barChart',
            dim: '分类',
            metrics: [
              { metric: '指标A', kind: 'bar', axis: 'primary', unit: '万元' },
              { metric: '指标A达成率', kind: 'line', axis: 'secondary', unit: '%' },
            ],
          },
        ],
        tables: [{ type: 'table', dims: ['地区部'], metrics: ['指标A', '指标B'] }],
      },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'page.scaffold',
    input: {
      archetype: 'overview',
      pageId: 'self-test-forbidden',
      title: '非法排行卡自检',
      slots: { kpiStrip: [{ type: 'rankingCard', title: '非法排行' }] },
    },
    expectedStatus: 'error',
  },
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
];
