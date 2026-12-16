import type { AnalysisInput, AnalysisIssue, BaselineIdentity } from './analysis-types';
import type { RebindInput } from './source-rebind';
import type { TemporalEvaluation } from '../../../packages/page/src/period/temporal-evaluation';
import { Ajv } from 'ajv';
import { EXTENSION_OPERATIONS } from './extension-contract';

export interface AnalysisPayload extends Omit<AnalysisInput, 'document' | 'schema' | 'baseline'> {
  documentJson: string;
  baseline: Pick<BaselineIdentity, 'source' | 'documentSha256' | 'binding' | 'workVersion'>;
  evaluation?: TemporalEvaluation;
}

interface RebindPayload extends AnalysisPayload,
  Pick<RebindInput, 'report' | 'sourceId' | 'resultRef' | 'fieldMap' | 'baselineScope'> {}

type CheckedOperation =
  | { operation: 'page.analyze'; input: AnalysisPayload }
  | { operation: 'page.rebind'; input: RebindPayload };

const analyze = new Ajv({ allErrors: true, strict: false }).compile<AnalysisPayload>(
  EXTENSION_OPERATIONS['page.analyze'].inputSchema,
);
const rebind = new Ajv({ allErrors: true, strict: false }).compile<RebindPayload>(
  EXTENSION_OPERATIONS['page.rebind'].inputSchema,
);

export function checkAnalysisInput(
  operation: string,
  input: unknown,
): CheckedOperation | { diagnostics: AnalysisIssue[] } {
  if (operation === 'page.analyze' && analyze(input)) {
    return { operation, input };
  }
  if (operation === 'page.rebind' && rebind(input)) {
    return { operation, input };
  }
  const errors = operation === 'page.analyze' ? analyze.errors : rebind.errors;
  return {
    diagnostics: [
      {
        code: 'ANALYSIS_INPUT_INVALID',
        path: '',
        message: JSON.stringify(
          Object.hasOwn(EXTENSION_OPERATIONS, operation) ? errors : 'Unknown analysis operation',
        ),
      },
    ],
  };
}
