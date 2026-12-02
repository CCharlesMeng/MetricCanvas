import {
  CONTENT_SELF_TESTS,
  runContentReadOperation,
} from '../../metriccanvas-authoring/core/content/read-operation';
import {
  DATA_SELF_TESTS,
  runDataOperation,
} from '../../metriccanvas-authoring/core/data/operations';
import {
  MULTISLOT_SELF_TESTS,
  runMultislotOperation,
} from '../../metriccanvas-authoring/core/multislot/operations';
import {
  GOVERNANCE_SELF_TESTS,
  runGovernanceOperation,
} from '../../metriccanvas-authoring/core/page/governance-operations';
import { runAuthoringPageOperation } from '../../metriccanvas-authoring/core/page/product';
import { SELF_TESTS as PAGE_SELF_TESTS } from '../../metriccanvas-authoring/core/page/product-contract';
import { PRESENTATION_SELF_TESTS } from '../../metriccanvas-authoring/core/presentation/contract';
import { runPresentationOperation } from '../../metriccanvas-authoring/core/presentation/operation';
import { runAnalysisOperation } from '../scripts/authoring-analysis-program';
import { extensionSelfTests } from '../scripts/authoring-extension-self-tests';
import { executeProfileCli, type OperationResult, type SelfTestVector } from './profile-tool-cli';

function dispatchReport(
  contentRoot: string,
  operation: string,
  input: Record<string, unknown>,
): OperationResult {
  if (operation === 'content.read') return runContentReadOperation(contentRoot, input);
  if (operation === 'query.prepare' || operation === 'results.normalize.v2') {
    return runDataOperation(operation, input);
  }
  if (operation === 'page.compose.v2' || operation === 'page.edit.v2') {
    return runMultislotOperation(operation, input);
  }
  if (operation === 'page.lint' || operation === 'page.normalize' || operation === 'page.bind') {
    return runGovernanceOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.presentation') return runPresentationOperation(input) as OperationResult;
  if (operation === 'page.analyze' || operation === 'page.rebind') {
    return runAnalysisOperation(operation, input) as OperationResult;
  }
  return runAuthoringPageOperation(operation, input) as OperationResult;
}

function reportVectors(): SelfTestVector[] {
  return [
    ...(CONTENT_SELF_TESTS as unknown as SelfTestVector[]),
    ...(PAGE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(extensionSelfTests() as unknown as SelfTestVector[]),
    ...(PRESENTATION_SELF_TESTS as unknown as SelfTestVector[]),
    ...(GOVERNANCE_SELF_TESTS as unknown as SelfTestVector[]),
    ...(DATA_SELF_TESTS as unknown as SelfTestVector[]),
    ...(MULTISLOT_SELF_TESTS as unknown as SelfTestVector[]),
  ];
}

executeProfileCli(import.meta.url, {
  profile: 'report',
  dispatch: dispatchReport,
  vectors: reportVectors,
});
