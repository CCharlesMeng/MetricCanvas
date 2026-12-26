import {
  previewPageDataSource as preview,
  type PageDataSourcePreviewRequest as PreviewRequest,
  type PageDataSourcePreviewResult,
  type ColumnCandidatesPage,
} from '@metriccanvas/data-execution';
import { preservedQueryError, type SourceProgram } from '@metriccanvas/data-execution/runtime';
import { observeAuxiliary } from './session';
import type { DataInspector } from './model';

export interface PageDataSourcePreviewRequest extends PreviewRequest {
  dataInspector?: DataInspector;
}

export function previewPageDataSource(
  input: PageDataSourcePreviewRequest,
): Promise<PageDataSourcePreviewResult> {
  const observe = observeAuxiliary('preview', input.dataInspector);
  if (!observe) {
    return preview(input);
  }
  return preview({
    ...input,
    onQuery(fact): void {
      observe(fact);
      return input.onQuery?.(fact);
    },
  });
}

export async function readInspectedColumn(
  program: SourceProgram,
  input: Parameters<SourceProgram['readColumnCandidates']>[0],
): Promise<ColumnCandidatesPage> {
  const observe = observeAuxiliary('candidate', program);
  if (!observe) {
    return program.readColumnCandidates(input);
  }
  const startedAt = Date.now();
  const base = {
    startedAt,
    sourceIds: [input.sourceId],
    fieldId: input.field,
    origin: 'gateway' as const,
  };
  try {
    const page = await program.readColumnCandidates(input);
    observe({
      ...base,
      elapsedMs: Date.now() - startedAt,
      unavailable: page.kind === 'unavailable',
      rowCount: page.kind === 'values' ? page.candidates.length : undefined,
      errorCode: input.signal?.aborted ? 'DQE_CANCELLED' : undefined,
    });
    return page;
  } catch (cause) {
    observe({
      ...base,
      elapsedMs: Date.now() - startedAt,
      errorCode: preservedQueryError(cause).code,
    });
    throw cause;
  }
}
