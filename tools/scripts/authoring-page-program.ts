import { createInterface } from 'node:readline';
import { runAuthoringPageOperation } from '../../metriccanvas-authoring/core/page/product';
import { runGovernanceOperation } from '../../metriccanvas-authoring/core/page/governance-operations';
import { checkTemporalEvaluation } from '../../metriccanvas-authoring/core/page/evaluation-context';
import { runAnalysisOperation } from './authoring-analysis-program';
import { runPresentationOperation } from '../../metriccanvas-authoring/core/presentation/operation';

type PageReceipt = ReturnType<
  | typeof checkTemporalEvaluation
  | typeof runGovernanceOperation
  | typeof runPresentationOperation
  | typeof runAnalysisOperation
  | typeof runAuthoringPageOperation
>;

function runRequest(request: { operation: string; input: Record<string, unknown> }): PageReceipt {
  if (request.operation === 'internal.evaluation.validate') {
    return checkTemporalEvaluation(request.input?.evaluation);
  }
  if (request.operation === 'page.lint' || request.operation === 'table.scaffold') {
    return runGovernanceOperation(request.operation, request.input);
  }
  if (request.operation === 'page.presentation') {
    return runPresentationOperation(request.input);
  }
  if (['page.analyze', 'page.rebind'].includes(request.operation)) {
    return runAnalysisOperation(request.operation, request.input);
  }
  return runAuthoringPageOperation(request.operation, request.input);
}

async function validationSession(): Promise<void> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    const message: {
      sequence: unknown;
      request?: { operation?: unknown; input?: unknown };
    } = JSON.parse(line);
    if (!Number.isSafeInteger(message.sequence) || message.request?.operation !== 'page.validate') {
      throw new Error('Invalid internal validation request');
    }
    const receipt = runAuthoringPageOperation('page.validate', message.request.input);
    process.stdout.write(
      `${JSON.stringify({
        sequence: message.sequence,
        returncode: receipt.status === 'error' ? 2 : 0,
        receipt,
      })}\n`,
    );
  }
}

try {
  if (process.argv.includes('--validation-session')) {
    await validationSession();
  } else {
    const chunks: Buffer[] = [];
    const input: AsyncIterable<Buffer | string> = process.stdin;
    for await (const chunk of input) {
      chunks.push(Buffer.from(chunk));
    }
    const result = runRequest(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exitCode = result.status === 'error' ? 2 : 0;
  }
} catch (cause) {
  process.stderr.write(`${String(cause)}\n`);
  process.exitCode = 3;
}
