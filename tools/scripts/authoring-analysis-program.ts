import { checkTemporalEvaluation } from '../../metriccanvas-authoring/core/page/evaluation-context';
import { checkAnalysisInput } from '../../metriccanvas-authoring/core/page/extension-input';
import { invokeAnalysisOperation } from './authoring-analysis-adapter';

type AnalysisReceipt = ReturnType<typeof invokeAnalysisOperation | typeof checkTemporalEvaluation>;

export function runAnalysisOperation(operation: string, input: unknown): AnalysisReceipt {
  if (input && typeof input === 'object' && 'evaluation' in input) {
    const temporalCheck = checkTemporalEvaluation(input.evaluation);
    if (temporalCheck.status === 'error') {
      return temporalCheck;
    }
  }
  const checked = checkAnalysisInput(operation, input);
  if ('diagnostics' in checked) {
    return { status: 'error', data: {}, diagnostics: checked.diagnostics };
  }
  return invokeAnalysisOperation(checked);
}
