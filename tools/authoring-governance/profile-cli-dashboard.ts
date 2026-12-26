import {
  CONTENT_SELF_TESTS,
  runContentReadOperation,
} from '../../metriccanvas-authoring/core/content/read-operation';
import {
  DATA_SELF_TESTS,
  runDataOperation,
} from '../../metriccanvas-authoring/core/data/operations';
import {
  collectDocumentDqeFilterErrors,
  collectGroupedFieldsAuthoringErrors,
  collectUntrustedDimensionBlockingErrors,
} from '../../metriccanvas-authoring/core/page/dqe-filter-guards';
import {
  dryRunSelfTests,
  runPageDryRun,
} from '../../metriccanvas-authoring/core/page/dry-run';
import { runCoreGovernanceOperation } from '../../metriccanvas-authoring/core/page/core-governance';
import {
  GOVERNANCE_SELF_TESTS,
  runGovernanceOperation,
} from '../../metriccanvas-authoring/core/page/governance-operations';
import { runAuthoringPageOperation } from '../../metriccanvas-authoring/core/page/product';
import { SELF_TESTS as PAGE_SELF_TESTS } from '../../metriccanvas-authoring/core/page/product-contract';
import {
  scaffoldTablePage,
  type TableScaffoldIntent,
} from '../../metriccanvas-authoring/core/page/table-scaffold';
import { PRESENTATION_SELF_TESTS } from '../../metriccanvas-authoring/core/presentation/contract';
import { runPresentationOperation } from '../../metriccanvas-authoring/core/presentation/operation';
import { lintPageTables } from '../../packages/page/src/lint/table-linter';
import { parsePage } from '../../packages/page/src/validate';
import { versionPolicy } from '../../packages/page/src/version';
import { runAnalysisOperation } from '../scripts/authoring-analysis-program';
import { extensionSelfTests } from '../scripts/authoring-extension-self-tests';
import { executeProfileCli, type OperationResult, type SelfTestVector } from './profile-tool-cli';

function hasQueryInitial(source: unknown): boolean {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    return false;
  }
  return 'initial' in source;
}

function collectDashboardInitialErrors(
  document: unknown,
): Array<{ type: 'SCHEMA_ERROR'; path: string; code: string; message: string; hint: string }> {
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    return [];
  }
  const dataSources = (document as { dataSources?: unknown }).dataSources;
  if (!dataSources || typeof dataSources !== 'object' || Array.isArray(dataSources)) {
    return [];
  }
  const errors: Array<{
    type: 'SCHEMA_ERROR';
    path: string;
    code: string;
    message: string;
    hint: string;
  }> = [];
  for (const [id, entry] of Object.entries(dataSources as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }
    const source = (entry as { source?: unknown }).source;
    if (hasQueryInitial(source)) {
      const encodedId = id.replaceAll('~', '~0').replaceAll('/', '~1');
      errors.push({
        type: 'SCHEMA_ERROR',
        code: 'UNKNOWN_FIELD',
        path: `/dataSources/${encodedId}/source/initial`,
        message: 'Dashboard 创作态已裁剪 source.initial，禁止在页面 JSON 中固化静态初始数据',
        hint: '请删除 source.initial；页面加载时由运行时自动向 DQE 发起实时查询',
      });
    }
  }
  return errors;
}

const GOVERNANCE_OPS = new Set([
  'page.lint',
  'page.normalize',
  'page.bind',
  'chart.patch',
  'turn.policy',
  'dataSource.build',
  'page.scaffold',
  'table.scaffold',
]);

function runDashboardValidate(input: Record<string, unknown>): OperationResult {
  const result = runAuthoringPageOperation('page.validate', input) as OperationResult;
  const extraErrors = [
    ...collectDashboardInitialErrors(input.document),
    ...collectGroupedFieldsAuthoringErrors(input.document),
    ...collectDocumentDqeFilterErrors(input.document),
    ...collectUntrustedDimensionBlockingErrors(input.document),
  ];
  if (extraErrors.length === 0) {
    return result;
  }
  const data = result.data as { errors?: unknown[]; schemaVersion?: string };
  const mergedErrors = [...(Array.isArray(data.errors) ? data.errors : []), ...extraErrors];
  return {
    status: 'error',
    data: { ...data, ok: false, errors: mergedErrors },
    diagnostics: [...result.diagnostics, ...extraErrors],
  };
}

function dispatchDashboard(
  contentRoot: string,
  operation: string,
  input: Record<string, unknown>,
): OperationResult {
  if (operation === 'content.read') {
    return runContentReadOperation(contentRoot, input);
  }
  if (operation === 'query.prepare' || operation === 'results.normalize.v2') {
    return runDataOperation(operation, input);
  }
  if (GOVERNANCE_OPS.has(operation)) {
    if (operation === 'chart.patch' || operation === 'turn.policy') {
      return runCoreGovernanceOperation(operation, input) as OperationResult;
    }
    const needsStrip =
      (operation === 'page.bind' || operation === 'page.normalize') &&
      input.stripInitial === undefined;
    return runGovernanceOperation(
      operation,
      needsStrip ? { ...input, stripInitial: true } : input,
    ) as OperationResult;
  }
  if (operation === 'page.presentation') {
    return runPresentationOperation(input) as OperationResult;
  }
  if (operation === 'page.analyze' || operation === 'page.rebind') {
    return runAnalysisOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.validate') {
    return runDashboardValidate(input);
  }
  if (operation === 'page.dry-run') {
    return runPageDryRun(input, {
      profile: 'dashboard',
      validateDocument: (doc, baseInput): { errors: Array<Record<string, unknown>> } => {
        const res = runDashboardValidate({
          document: doc,
          ...(baseInput.expectedLayout !== undefined ? { expectedLayout: baseInput.expectedLayout } : {}),
          ...(baseInput.evaluation !== undefined ? { evaluation: baseInput.evaluation } : {}),
        });
        const data = res.data as { errors?: Array<Record<string, unknown>> };
        return { errors: Array.isArray(data.errors) ? data.errors : [] };
      },
    }) as OperationResult;
  }
  return runAuthoringPageOperation(operation, input) as OperationResult;
}

function makeGuardTestPage(
  dslFilter: Record<string, unknown>,
  extraFilters: Array<Record<string, unknown>> = [],
  filterBindings: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'dqe-guard-self-test',
    layout: 'dashboard',
    ...(extraFilters.length > 0 ? { filters: extraFilters } : {}),
    dataSources: {
      ds1: {
        fields: {
          office: { type: 'string', role: 'dimension', label: '代表处', queryField: '代表处' },
          rate: { type: 'number', role: 'measure', label: '规范率', queryField: '商务申请规范率' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: ['代表处'],
                  output_metrics: ['商务申请规范率'],
                  filter: dslFilter,
                },
              ],
            },
            ...(Object.keys(filterBindings).length > 0 ? { filterBindings } : {}),
          },
        },
      },
    },
    sections: [
      {
        id: 's1',
        components: [
          {
            id: 't1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'ds1' },
            props: {
              columns: [
                { field: 'office', title: '代表处' },
                { field: 'rate', title: '规范率' },
              ],
            },
          },
        ],
      },
    ],
  };
}

function dashboardGuardSelfTests(): SelfTestVector[] {
  return [
    {
      operation: 'page.validate',
      input: {
        document: makeGuardTestPage({
          dims: [{ dim_name: '国内或海外', dim_value_list: ['国内'] }],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: [0.5] }],
        }),
      },
      expectedStatus: 'ok',
    },
    {
      operation: 'page.validate',
      input: {
        document: makeGuardTestPage({
          dims: [{ name: '国内或海外', values: ['国内'] }],
          metrics: [],
        }),
      },
      expectedStatus: 'error',
    },
    {
      operation: 'page.validate',
      input: {
        document: makeGuardTestPage({
          dims: [],
          metrics: [{ metric_name: '商务申请规范率', operator: '>', metric_value_list: 0.5 }],
        }),
      },
      expectedStatus: 'error',
    },
    {
      operation: 'page.validate',
      input: {
        document: makeGuardTestPage(
          { dims: [], metrics: [] },
          [{ id: 'site-type', type: 'dimension', dimension: 'data-site-type', label: '站点范围' }],
          { 'site-type': { target: 'dimension', queryField: '国内或海外' } },
        ),
      },
      expectedStatus: 'error',
    },
  ];
}

function dashboardVectors(): SelfTestVector[] {
  return [
    ...(CONTENT_SELF_TESTS as unknown as SelfTestVector[]),
    ...(PAGE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(extensionSelfTests() as unknown as SelfTestVector[]),
    ...(PRESENTATION_SELF_TESTS as unknown as SelfTestVector[]),
    ...(GOVERNANCE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(DATA_SELF_TESTS as unknown as SelfTestVector[]),
    ...dryRunSelfTests('dashboard'),
    ...dashboardGuardSelfTests(),
  ];
}

function directScaffold(rawIntent: unknown): { code: number; payload: unknown } {
  const document = scaffoldTablePage(rawIntent as TableScaffoldIntent);
  const parsed = parsePage(document);
  const lint = lintPageTables(document);
  const ok = parsed.ok && lint.ok;
  return {
    code: ok ? 0 : 2,
    payload: { ok, document, errors: parsed.ok ? [] : parsed.errors, lint },
  };
}

executeProfileCli(import.meta.url, {
  profile: 'dashboard',
  dispatch: dispatchDashboard,
  vectors: dashboardVectors,
  directScaffold,
});
