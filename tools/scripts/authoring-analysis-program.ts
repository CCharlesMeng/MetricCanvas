import { checkTemporalEvaluation } from '../../metriccanvas-authoring/core/page/evaluation-context';
import { analysisInputIssues } from '../../metriccanvas-authoring/core/page/extension-input';
import { invokeAnalysisOperation } from './authoring-analysis-adapter';

type AnalysisReceipt = ReturnType<typeof invokeAnalysisOperation | typeof checkTemporalEvaluation>;

export function runAnalysisOperation(operation: string, input: unknown): AnalysisReceipt {
  if (input && typeof input === 'object' && 'evaluation' in input) {
    const checked = checkTemporalEvaluation(input.evaluation);
    if (checked.status === 'error') {
      return checked;
    }
  }
  const diagnostics = analysisInputIssues(operation, input);
  if (diagnostics.length > 0) {
    return { status: 'error', data: {}, diagnostics };
  }
  return invokeAnalysisOperation(operation, input as Record<string, unknown>);
}
