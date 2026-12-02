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

function dispatchDashboard(
  contentRoot: string,
  operation: string,
  input: Record<string, unknown>,
): OperationResult {
  if (operation === 'content.read') return runContentReadOperation(contentRoot, input);
  if (operation === 'query.prepare' || operation === 'results.normalize.v2') {
    return runDataOperation(operation, input);
  }
  if (
    operation === 'page.lint' ||
    operation === 'page.normalize' ||
    operation === 'page.bind' ||
    operation === 'table.scaffold'
  ) {
    return runGovernanceOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.presentation') return runPresentationOperation(input) as OperationResult;
  if (operation === 'page.analyze' || operation === 'page.rebind') {
    return runAnalysisOperation(operation, input) as OperationResult;
  }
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
