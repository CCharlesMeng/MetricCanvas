import {
  copyRowFallbacks,
  type DataSnapshot,
  type DataSource,
  type Row,
} from '@metriccanvas/page/internal';
import { keyRows } from '../../compute/key-rows';
import { debugWarn } from '../../debug-warnings';
import {
  operationFields,
  progressComputation,
  progressSnapshot,
  type ScreenProgress,
} from '../../screen-progress';

/** Only row-preserving operations can expose the already selected raw row domain. */
export function ordinaryScreenProgress(
  source: DataSource | undefined,
  raw: DataSnapshot | undefined,
  snapshots: ReadonlyMap<string, DataSnapshot>,
): ScreenProgress | undefined {
  if (
    !source ||
    source.source.type !== 'query' ||
    raw?.status !== 'ready' ||
    !source.compute?.length
  ) {
    return undefined;
  }
  const outputs = progressOutputs(source.compute);
  if (!outputs || !stableRowDomain(source.compute, raw.rows, outputs)) {
    return undefined;
  }
  const dependencies = new Map<string, readonly Row[]>();
  for (const [id, snapshot] of snapshots) {
    let currentRows: Row[] | undefined;
    if (snapshot.status === 'ready') {
      currentRows = snapshot.rows;
    } else if (snapshot.status === 'empty') {
      currentRows = [];
    }
    if (!currentRows) {
      continue;
    }
    const scalar = source.compute.some(
      (op): boolean => op.op === 'joinAggregate' && op.source === id && !op.keys.length,
    );
    if (
      scalar &&
      'totalCount' in snapshot &&
      snapshot.totalCount !== undefined &&
      snapshot.totalCount !== currentRows.length
    ) {
      continue;
    }
    dependencies.set(id, currentRows);
  }
  const available = new Set(Object.keys(source.fields).filter((field): boolean => !outputs.has(field)));
  const rows = progressComputation(
    raw.rows.map((input): Row => copyRowFallbacks(input, { ...input })),
    source.compute,
    available,
    dependencies,
  );
  return progressSnapshot(
    rows,
    [...outputs].filter((field): boolean => !available.has(field)),
    raw.totalCount,
  );
}

/** Join keys must already prove that the computation preserves every raw main row. */
function progressOutputs(operators: NonNullable<DataSource['compute']>): Set<string> | undefined {
  const outputs = new Set<string>();
  for (const op of operators) {
    const fields = operationFields(op);
    if (!fields) {
      return undefined;
    }
    for (const field of fields.outputs) {
      outputs.add(field);
    }
  }
  return outputs;
}

function stableRowDomain(
  operations: NonNullable<DataSource['compute']>,
  rows: Row[],
  outputs: ReadonlySet<string>,
): boolean {
  try {
    for (const op of operations) {
      if (op.op !== 'joinAggregate') {
        continue;
      }
      if (op.keys.some((key): boolean => outputs.has(key.local))) {
        return false;
      }
      if (
        keyRows(
          rows,
          op.keys.map((key): string => key.local),
          'screen',
        ).length !== rows.length
      ) {
        return false;
      }
    }
    return true;
  } catch (cause) {
    debugWarn('[MetricCanvas][SCREEN_PROGRESS] 主表行域稳定性校验失败，回退完整计算', { cause });
    return false;
  }
}
