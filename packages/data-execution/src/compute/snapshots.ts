import {
  declaredPaginationLimit,
  restoreCellFallbacks,
  snapshotCellFallbacks,
  validateContractRows,
  queryResultFieldContract,
} from '@metriccanvas/page/internal';
import { checkOrdinaryRange } from '../source-program/range-policy';
import type { ComputationContext } from './time-fill';
import {
  computeDependencies,
  type DataSource,
  type DataSnapshot,
  type DataRow,
  type DataWarning,
} from '@metriccanvas/page/internal';
import { applyComputation } from './index';
import { ComputationError } from './join-aggregate';
import type { ComputationDiagnostics } from './key-rows';

/** 每次发布从同一份原始快照图推导；缓存不保存计算产物。 */
export function computedSnapshots(
  sources: ReadonlyMap<string, DataSource>,
  raw: ReadonlyMap<string, DataSnapshot>,
  context?: ComputationContext,
  /** Display-only compatibility; complete reads leave this disabled. */
  options: { allowZeroTotal?: boolean } = {},
): Map<string, DataSnapshot> {
  const result = new Map<string, DataSnapshot>();
  const visiting = new Set<string>();
  function visit(id: string): DataSnapshot {
    const known = result.get(id);
    if (known) {
      return known;
    }
    if (visiting.has(id)) {
      return fail('页面数据源计算依赖成环');
    }
    const source = sources.get(id);
    const snapshot = restoreSnapshot(raw.get(id));
    if (!source || !snapshot) {
      return fail('页面数据源计算依赖不存在');
    }
    visiting.add(id);
    const dependencies = collectDependencies(
      source,
      sources,
      raw,
      visit,
      options.allowZeroTotal === true,
    );
    const computed = computeSnapshot(id, source, snapshot, dependencies, {
      context,
      allowZeroTotal: options.allowZeroTotal === true,
    });
    visiting.delete(id);
    result.set(id, computed);
    return computed;
  }
  for (const id of sources.keys()) {
    visit(id);
  }
  return result;
}

interface Dependencies {
  rows: Map<string, readonly DataRow[]>;
  warnings: DataWarning[];
  state?: DataSnapshot;
}
function fail(message: string): DataSnapshot {
  return { status: 'error', error: { code: 'UNKNOWN', message } };
}

function collectDependencies(
  source: DataSource,
  sources: ReadonlyMap<string, DataSource>,
  raw: ReadonlyMap<string, DataSnapshot>,
  visit: (id: string) => DataSnapshot,
  allowZeroTotal: boolean,
): Dependencies {
  const result: Dependencies = { rows: new Map(), warnings: [] };
  const unionSources = new Set(
    (source.compute ?? []).flatMap((op): string[] => (op.op === 'unionKeys' ? op.sources : [])),
  );
  const scalarSources = new Set(
    (source.compute ?? []).flatMap((op): string[] =>
      op.op === 'joinAggregate' && op.keys.length === 0 ? [op.source] : [],
    ),
  );
  for (const dependency of computeDependencies(source.compute ?? [])) {
    const scalar = scalarSources.has(dependency);
    const definition = sources.get(dependency);
    const unionMember = unionSources.has(dependency);
    const resultSnapshot = visit(dependency);
    const input = unionMember
      ? pivotUnionInput({
          source: definition,
          raw: raw.get(dependency),
          result: resultSnapshot,
          allowZeroTotal,
        })
      : resultSnapshot;
    const snapshot = completeDependency({
      source: definition,
      snapshot: input,
      requireCompleteCount: scalar || unionMember,
      allowZeroTotal: !scalar && allowZeroTotal,
    });
    if ('warnings' in snapshot) {
      result.warnings.push(
        ...(snapshot.warnings ?? []).filter(
          (warning): boolean => warning.code === 'COMPUTE_MISSING_KEY_ROWS',
        ),
      );
    }
    switch (snapshot.status) {
      case 'error':
        result.state = snapshot;
        break;
      case 'loading':
        if (result.state?.status !== 'error') {
          result.state = snapshot;
        }
        break;
      case 'ready':
        result.rows.set(dependency, snapshot.rows);
        break;
      case 'empty':
        result.rows.set(dependency, []);
        break;
      default:
        break;
    }
  }
  return result;
}

interface ComputationOptions {
  context?: ComputationContext;
  allowZeroTotal: boolean;
}

function computeSnapshot(
  id: string,
  source: DataSource,
  snapshot: DataSnapshot,
  dependencies: Dependencies,
  { context, allowZeroTotal }: ComputationOptions,
): DataSnapshot {
  if (snapshot.status === 'error') {
    return snapshot;
  }
  if (dependencies.state?.status === 'error') {
    return {
      status: 'error',
      error: { code: dependencies.state.error.code, message: '依赖数据源执行或计算失败' },
    };
  }
  if (snapshot.status === 'loading' || dependencies.state?.status === 'loading') {
    return { status: 'loading' };
  }
  const checked = checkOrdinaryRange(source, snapshot, undefined, undefined, {
    allowZeroTotal:
      canRenderZeroTotal(source) || (allowZeroTotal && hasZeroTotalRows(snapshot, source)),
  });
  if (checked.status === 'error') {
    return checked;
  }
  return evaluateRows(id, source, snapshot, dependencies, context);
}

function evaluateRows(
  id: string,
  source: DataSource,
  snapshot: Extract<DataSnapshot, { status: 'ready' | 'empty' }>,
  dependencies: Dependencies,
  context?: ComputationContext,
): DataSnapshot {
  try {
    const rows = snapshot.status === 'ready' ? snapshot.rows : [];
    const warnings = mergedWarnings(snapshot.warnings ?? [], dependencies.warnings);
    const diagnostics: ComputationDiagnostics = { sourceId: id, warnings };
    const output = applyComputation(
      source.compute ?? [],
      rows,
      dependencies.rows,
      context,
      diagnostics,
    );
    validateComputedJoin(source, output);
    const changesCount =
      diagnostics.rowCountChanged === true ||
      (source.compute ?? []).some(
        (op): boolean => op.op === 'timeFill' || op.op === 'unionKeys' || op.op === 'distinct',
      );
    let total: { totalCount?: number } = {};
    if (changesCount) {
      total = { totalCount: output.length };
    } else if (snapshot.totalCount !== undefined) {
      total = { totalCount: snapshot.totalCount };
    }
    const diagnostic = warnings.length > 0 ? { warnings } : {};
    return output.length > 0
      ? {
          status: 'ready',
          rows: output,
          ...snapshotCellFallbacks(output),
          ...total,
          ...diagnostic,
        }
      : { status: 'empty', ...total, ...diagnostic };
  } catch (cause) {
    return fail(cause instanceof ComputationError ? cause.message : '页面数据源计算失败');
  }
}

function mergedWarnings(own: DataWarning[], dependencies: DataWarning[]): DataWarning[] {
  return structuredClone([
    ...new Map(
      [...own, ...dependencies].map((warning): [string, DataWarning] => [JSON.stringify(warning), warning]),
    ).values(),
  ]);
}

function validateComputedJoin(source: DataSource, rows: DataRow[]): void {
  if (source.source.type !== 'pagedJoin' || !source.compute?.length) {
    return;
  }
  const fields = Object.fromEntries(
    Object.entries(source.fields).map(([id, field]): [string, ReturnType<typeof queryResultFieldContract>] => [id, queryResultFieldContract(field)]),
  );
  if (!validateContractRows(rows, fields).ok) {
    throw new ComputationError('组合计算结果违反字段契约');
  }
}

function restoreSnapshot(snapshot?: DataSnapshot): DataSnapshot | undefined {
  if (snapshot?.status === 'ready') {
    restoreCellFallbacks(snapshot.rows, snapshot.cellFallbacks);
  }
  return snapshot;
}

interface PivotUnionInput {
  source?: DataSource;
  raw?: DataSnapshot;
  result: DataSnapshot;
  allowZeroTotal: boolean;
}

/** A pivot changes grain. Validate its service count against the original rows first. */
function pivotUnionInput({ source, raw, result, allowZeroTotal }: PivotUnionInput): DataSnapshot {
  if (source?.compute?.length !== 1 || source.compute[0].op !== 'pivot') {
    return result;
  }
  if (raw?.status !== 'ready' || raw.totalCount === undefined) {
    return result;
  }
  if (result.status !== 'ready' && result.status !== 'empty') {
    return result;
  }
  if (raw.totalCount !== raw.rows.length && !(allowZeroTotal && hasZeroTotalRows(raw, source))) {
    return {
      status: 'error',
      error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '完整透视来源与 totalCount 不一致' },
    };
  }
  return { ...result, totalCount: result.status === 'ready' ? result.rows.length : 0 };
}

interface CompleteDependencyInput {
  source?: DataSource;
  snapshot: DataSnapshot;
  requireCompleteCount: boolean;
  allowZeroTotal: boolean;
}

function hasCompleteCountMismatch(snapshot: DataSnapshot): boolean {
  if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
    return false;
  }
  if (snapshot.totalCount === undefined) {
    return false;
  }
  const rowCount = snapshot.status === 'ready' ? snapshot.rows.length : 0;
  return snapshot.totalCount !== rowCount;
}

/** Screen computation may consume zero-total rows without rewriting the upstream receipt. */
function completeDependency({
  source,
  snapshot,
  requireCompleteCount,
  allowZeroTotal,
}: CompleteDependencyInput): DataSnapshot {
  const provisional = allowZeroTotal && hasZeroTotalRows(snapshot, source);
  if (!provisional && requireCompleteCount && hasCompleteCountMismatch(snapshot)) {
    return {
      status: 'error',
      error: {
        code: 'DQE_ROW_CONTRACT_ERROR',
        message: '完整依赖结果与 totalCount 不一致，不能证明完整行集',
      },
    };
  }
  return source
    ? checkOrdinaryRange(source, snapshot, undefined, undefined, { allowZeroTotal: provisional })
    : snapshot;
}

function hasZeroTotalRows(snapshot: DataSnapshot, source?: DataSource): boolean {
  if (source?.source.type !== 'query' || source.source.resultScope !== 'complete') {
    return false;
  }
  if (declaredPaginationLimit(source.source.query) !== undefined) {
    return false;
  }
  return snapshot.status === 'ready' && snapshot.rows.length > 0 && snapshot.totalCount === 0;
}

function canRenderZeroTotal(source: DataSource): boolean {
  return computeDependencies(source.compute ?? []).length === 0;
}
