import {
  CONTENT_SELF_TESTS,
  runContentReadOperation,
} from '../../metriccanvas-authoring/core/content/read-operation';
import {
  DATA_SELF_TESTS,
  runDataOperation,
} from '../../metriccanvas-authoring/core/data/operations';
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
import { runAnalysisOperation } from '../scripts/authoring-analysis-program';
import { extensionSelfTests } from '../scripts/authoring-extension-self-tests';
import { executeProfileCli, type OperationResult, type SelfTestVector } from './profile-tool-cli';

function collectDashboardInitialErrors(
  document: unknown,
): Array<{ type: 'SCHEMA_ERROR'; path: string; code: string; message: string; hint: string }> {
  if (!document || typeof document !== 'object' || Array.isArray(document)) return [];
  const dataSources = (document as { dataSources?: unknown }).dataSources;
  if (!dataSources || typeof dataSources !== 'object' || Array.isArray(dataSources)) return [];
  const errors: Array<{ type: 'SCHEMA_ERROR'; path: string; code: string; message: string; hint: string }> = [];
  for (const [id, entry] of Object.entries(dataSources as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const source = (entry as { source?: unknown }).source;
    if (source && typeof source === 'object' && !Array.isArray(source) && 'initial' in source) {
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
  'dataSource.build',
  'table.scaffold',
]);

function runDashboardValidate(input: Record<string, unknown>): OperationResult {
  const result = runAuthoringPageOperation('page.validate', input) as OperationResult;
  const initialErrors = collectDashboardInitialErrors(input.document);
  if (initialErrors.length === 0) return result;
  const data = result.data as { errors?: unknown[]; schemaVersion?: string };
  const mergedErrors = [...(Array.isArray(data.errors) ? data.errors : []), ...initialErrors];
  return {
    status: 'error',
    data: { ...data, ok: false, errors: mergedErrors },
    diagnostics: [...result.diagnostics, ...initialErrors],
  };
}

function dispatchDashboard(
  contentRoot: string,
  operation: string,
  input: Record<string, unknown>,
): OperationResult {
  if (operation === 'content.read') return runContentReadOperation(contentRoot, input);
  if (operation === 'query.prepare' || operation === 'results.normalize.v2') {
    return runDataOperation(operation, input);
  }
  if (GOVERNANCE_OPS.has(operation)) {
    const needsStrip =
      (operation === 'page.bind' || operation === 'page.normalize') &&
      input.stripInitial === undefined;
    return runGovernanceOperation(
      operation,
      needsStrip ? { ...input, stripInitial: true } : input,
    ) as OperationResult;
  }
  if (operation === 'page.presentation') return runPresentationOperation(input) as OperationResult;
  if (operation === 'page.analyze' || operation === 'page.rebind') {
    return runAnalysisOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.validate') return runDashboardValidate(input);
  return runAuthoringPageOperation(operation, input) as OperationResult;
}

function dashboardVectors(): SelfTestVector[] {
  return [
    ...(CONTENT_SELF_TESTS as unknown as SelfTestVector[]),
    ...(PAGE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(extensionSelfTests() as unknown as SelfTestVector[]),
    ...(PRESENTATION_SELF_TESTS as unknown as SelfTestVector[]),
    ...(GOVERNANCE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(DATA_SELF_TESTS as unknown as SelfTestVector[]),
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
