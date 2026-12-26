/**
 * Shared profile-agnostic governance operations (`page.lint`, `page.normalize`, `page.bind`,
 * `chart.patch`, `turn.policy`) kept separate from Dashboard-only `table.scaffold` and
 * `dataSource.build` so Report profile bundles never pull Dashboard-only generators.
 */
import { lintPageTables } from '../../../packages/page/src/lint/table-linter';
import { versionPolicy } from '../../../packages/page/src/index';
import { formatLintDiagnostics, normalizeAuthoringPage } from './authoring-tolerance';
import { applyChartPatch } from './chart-patch';
import { lintPageIntent, type PageIntentCheck } from './intent-lint';
import { bindPageSources } from './source-bind';
import { evaluateTurnPolicy } from './turn-policy';

export {
  applyChartPatch,
  type ChartGridPatch,
  type ChartLegendPatch,
  type ChartPatchInput,
  type ChartPatchIntent,
  type ChartPatchReceipt,
  type ChartPiePatch,
  type ChartReferenceLinePatch,
  type ChartSeriesStylePatch,
  type ChartXAxisPatch,
  type ChartYAxisPatch,
} from './chart-patch';
export {
  evaluateTurnPolicy,
  type TurnPolicyAction,
  type TurnPolicyInput,
  type TurnPolicyIntentKind,
  type TurnPolicyProfile,
  type TurnPolicyReceipt,
} from './turn-policy';

export interface OperationReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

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
  const intentWarnings = isObject(input.intentCheck)
    ? lintPageIntent(input.document, input.intentCheck as unknown as PageIntentCheck)
    : [];
  const allWarnings = [...report.warnings, ...intentWarnings];
  const ok = report.ok && intentWarnings.length === 0;
  return {
    status: ok ? 'ok' : 'partial',
    data: {
      ok,
      warnings: allWarnings,
      runtimePreconditions: report.runtimePreconditions,
      ...(report.advisories?.length ? { advisories: report.advisories } : {}),
    },
    diagnostics: formatLintDiagnostics(allWarnings),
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

export function runCoreGovernanceOperation(
  operation: string,
  input: Record<string, unknown>,
): OperationReceipt {
  if (operation === 'page.lint') {
    return runPageLint(input ?? {});
  }
  if (operation === 'page.normalize') {
    return runPageNormalize(input ?? {});
  }
  if (operation === 'page.bind') {
    return runPageBind(input ?? {});
  }
  if (operation === 'chart.patch') {
    return applyChartPatch(input ?? {});
  }
  if (operation === 'turn.policy') {
    return evaluateTurnPolicy(input ?? {});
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

const chartPatchSelfTestPage = {
  schemaVersion: versionPolicy.current,
  id: 'chart-patch-self-test',
  layout: 'dashboard',
  dataSources: {
    trend: {
      fields: {
        month: { type: 'string', role: 'dimension', label: '月份' },
        amount: { type: 'number', role: 'measure', label: '金额', unit: '万元' },
      },
      source: {
        type: 'inline',
        rows: [{ month: '2026-08', amount: 120 }],
      },
    },
  },
  sections: [
    {
      id: 's1',
      components: [
        {
          id: 'bar1',
          type: 'barChart',
          layout: { span: 12 },
          data: { main: 'trend' },
          props: {
            title: '月度金额',
            categoryField: 'month',
            series: [{ field: 'amount', label: '金额' }],
          },
        },
      ],
    },
  ],
};

export const CORE_GOVERNANCE_SELF_TESTS = [
  { operation: 'page.lint', input: { document: cleanLintPage }, expectedStatus: 'ok' },
  { operation: 'page.lint', input: { document: null }, expectedStatus: 'error' },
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
  {
    operation: 'chart.patch',
    input: {
      document: chartPatchSelfTestPage,
      componentId: 'bar1',
      patch: { legend: { show: true, position: 'bottom' }, palette: ['#2563eb'] },
    },
    expectedStatus: 'ok',
  },
  {
    operation: 'chart.patch',
    input: { document: chartPatchSelfTestPage, componentId: 'missing-id', patch: {} },
    expectedStatus: 'error',
  },
  {
    operation: 'turn.policy',
    input: { profile: 'dashboard', intentKind: 'style_edit', errorCount: 0, warningCount: 0 },
    expectedStatus: 'ok',
  },
  {
    operation: 'turn.policy',
    input: { profile: 'invalid', intentKind: 'style_edit' },
    expectedStatus: 'error',
  },
];
