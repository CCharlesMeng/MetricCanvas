import type { QueryRunner } from '../query-runner';
import { createUnionReader } from '../paged-union/execute';
import type { DataSnapshot } from '@metriccanvas/page/internal';
import type { ColumnCandidatesPage } from '../ports';

/** Operational priority only: keep query identity, cache, cancellation and results shared. */
export function candidateQueryRunner(runner: QueryRunner, background = false): QueryRunner {
  if (!background) {
    return runner;
  }
  return {
    ...runner,
    run: (query, diagnostics, scope, signal): Promise<DataSnapshot> =>
      runner.run(query, diagnostics, scope, signal, true),
    runCandidates: (
      request,
      diagnostics,
      scope,
      signal,
      { onProgress } = {},
    ): Promise<ColumnCandidatesPage> =>
      runner.runCandidates(request, diagnostics, scope, signal, { background: true, onProgress }),
  };
}

export function candidateUnionReader(
  reader: ReturnType<typeof createUnionReader>,
  runner: QueryRunner,
  background = false,
): ReturnType<typeof createUnionReader> {
  return background ? createUnionReader(runner) : reader;
}
