import { rowCellFallback, type DataRow, type DistinctOperator } from '@metriccanvas/page/internal';
import { ComputationError } from './error';
import type { ComputationDiagnostics } from './key-rows';

function isEmptyKeyValue(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  return typeof value === 'string' && !value.trim();
}

function keyValue(row: DataRow, field: string): string | number | boolean {
  const value = row[field];
  if (rowCellFallback(row, field)) {
    throw new ComputationError(`去重键字段 ${field} 存在非法原始值`);
  }
  if (isEmptyKeyValue(value)) {
    throw new ComputationError(`去重键字段 ${field} 不能为空`);
  }
  if (typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  throw new ComputationError(`去重键字段 ${field} 类型不合法`);
}

function isObjectLike(value: unknown): value is object {
  return value !== null && typeof value === 'object';
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) {
    return true;
  }
  if (!isObjectLike(left) || !isObjectLike(right)) {
    return false;
  }
  return JSON.stringify(left) === JSON.stringify(right);
}

function rowsIdentical(existing: DataRow, candidate: DataRow): boolean {
  const keys = new Set([...Object.keys(existing), ...Object.keys(candidate)]);
  for (const field of keys) {
    if (!sameValue(rowCellFallback(existing, field), rowCellFallback(candidate, field))) {
      return false;
    }
    if (!sameValue(existing[field], candidate[field])) {
      return false;
    }
  }
  return true;
}

/**
 * 按声明键严格去重：保留首次出现顺序；同键多行除键外的全部字段必须完全一致，
 * 一旦发现字段值冲突立即报错，避免静默吞掉上游脏数据。
 */
export function distinctRows(
  operator: DistinctOperator,
  rows: readonly DataRow[],
  diagnostics?: ComputationDiagnostics,
): DataRow[] {
  const unique = new Map<string, DataRow>();
  for (const row of rows) {
    const identity = JSON.stringify(operator.keys.map((field): string | number | boolean => keyValue(row, field)));
    const existing = unique.get(identity);
    if (!existing) {
      unique.set(identity, row);
      continue;
    }
    if (!rowsIdentical(existing, row)) {
      throw new ComputationError('同一去重键对应的多条记录字段值不一致');
    }
  }
  const output = [...unique.values()];
  if (diagnostics != null && output.length !== rows.length) {
    diagnostics.rowCountChanged = true;
  }
  return output;
}
