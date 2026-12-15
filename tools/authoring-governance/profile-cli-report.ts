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
  collectDocumentDqeFilterErrors,
  collectGroupedFieldsAuthoringErrors,
} from '../../metriccanvas-authoring/core/page/dqe-filter-guards';
import {
  GOVERNANCE_SELF_TESTS,
  runGovernanceOperation,
} from '../../metriccanvas-authoring/core/page/governance-operations';
import { runAuthoringPageOperation } from '../../metriccanvas-authoring/core/page/product';
import { SELF_TESTS as PAGE_SELF_TESTS } from '../../metriccanvas-authoring/core/page/product-contract';
import { PRESENTATION_SELF_TESTS } from '../../metriccanvas-authoring/core/presentation/contract';
import { runPresentationOperation } from '../../metriccanvas-authoring/core/presentation/operation';
import { versionPolicy } from '../../packages/page/src/version';
import { runAnalysisOperation } from '../scripts/authoring-analysis-program';
import { extensionSelfTests } from '../scripts/authoring-extension-self-tests';
import { executeProfileCli, type OperationResult, type SelfTestVector } from './profile-tool-cli';

function runReportValidate(input: Record<string, unknown>): OperationResult {
  const result = runAuthoringPageOperation('page.validate', input) as OperationResult;
  const dqeErrors = [
    ...collectGroupedFieldsAuthoringErrors(input.document),
    ...collectDocumentDqeFilterErrors(input.document),
  ];
  if (dqeErrors.length === 0) {
    return result;
  }
  const data = result.data as { errors?: unknown[]; schemaVersion?: string };
  const mergedErrors = [...(Array.isArray(data.errors) ? data.errors : []), ...dqeErrors];
  return {
    status: 'error',
    data: { ...data, ok: false, errors: mergedErrors },
    diagnostics: [...result.diagnostics, ...dqeErrors],
  };
}

function dispatchReport(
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
  if (operation === 'page.compose.v2' || operation === 'page.edit.v2') {
    return runMultislotOperation(operation, input);
  }
  if (operation === 'page.lint' || operation === 'page.normalize' || operation === 'page.bind') {
    return runGovernanceOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.presentation') {
    return runPresentationOperation(input) as OperationResult;
  }
  if (operation === 'page.analyze' || operation === 'page.rebind') {
    return runAnalysisOperation(operation, input) as OperationResult;
  }
  if (operation === 'page.validate') {
    return runReportValidate(input);
  }
  return runAuthoringPageOperation(operation, input) as OperationResult;
}

function makeReportGuardPage(dslFilter: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'report-dqe-guard-self-test',
    layout: 'report',
    dataSources: {
      ds1: {
        fields: {
          region: { type: 'string', role: 'dimension', label: '区域', queryField: '区域' },
          amount: { type: 'number', role: 'measure', label: '金额', queryField: '金额' },
        },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [{ output_dims: ['区域'], output_metrics: ['金额'], filter: dslFilter }],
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
            id: 't1',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'ds1' },
            props: {
              columns: [
                { field: 'region', title: '区域' },
                { field: 'amount', title: '金额' },
              ],
            },
          },
        ],
      },
    ],
  };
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
    {
      operation: 'page.validate',
      input: {
        document: makeReportGuardPage({
          dims: [{ dim_name: '区域', dim_value_list: ['华东'] }],
          metrics: [],
        }),
      },
      expectedStatus: 'ok',
    },
    {
      operation: 'page.validate',
      input: {
        document: makeReportGuardPage({
          dims: [{ name: '区域', values: ['华东'] }],
          metrics: [],
        }),
      },
      expectedStatus: 'error',
    },
  ];
}

executeProfileCli(import.meta.url, {
  profile: 'report',
  dispatch: dispatchReport,
  vectors: reportVectors,
});
