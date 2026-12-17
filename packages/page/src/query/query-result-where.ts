import { hasQueryFieldMapping, type QueryDataSourceFieldDefinition } from '../fields/field';
import { matchesFieldValue } from './result-field-contract';
import {
  MAX_QUERY_RESULT_WHERE_DEPTH,
  MAX_QUERY_RESULT_WHERE_LEAVES,
  MAX_QUERY_RESULT_WHERE_VALUES,
  type QueryResultWhere,
} from './query-primitives';
import type { Row } from './snapshot-types';
import type { TypedError } from '../errors';

export {
  MAX_QUERY_RESULT_WHERE_DEPTH,
  MAX_QUERY_RESULT_WHERE_LEAVES,
  MAX_QUERY_RESULT_WHERE_VALUES,
};

type WhereLeaf = Exclude<
  QueryResultWhere,
  { all: QueryResultWhere[] } | { any: QueryResultWhere[] }
>;

function whereLiteralValues(node: WhereLeaf): readonly unknown[] {
  if ('values' in node) {
    return node.values;
  }
  return 'value' in node ? [node.value] : [];
}

function validateWhereLeaf(
  node: WhereLeaf,
  at: string,
  fields: Record<string, QueryDataSourceFieldDefinition>,
  fail: (at: string, message: string) => void,
): void {
  const field = fields[node.field];
  if (
    !field ||
    !hasQueryFieldMapping(field) ||
    ['recordList', 'semanticHtml'].includes(field.type)
  ) {
    fail(`${at}/field`, '查询输入过滤必须引用同一上游查询的原始标量字段');
    return;
  }
  if (['gt', 'gte', 'lt', 'lte'].includes(node.op) && !['number', 'money'].includes(field.type)) {
    fail(`${at}/op`, '查询输入有序比较只支持number或money字段');
    return;
  }
  if (
    'values' in node &&
    (!node.values.length || node.values.length > MAX_QUERY_RESULT_WHERE_VALUES)
  ) {
    fail(`${at}/values`, '查询输入过滤集合必须包含1到1000个字面量');
    return;
  }
  const values = whereLiteralValues(node);
  values.forEach((value, index): void => {
    if (!matchesFieldValue(value, field)) {
      fail(
        `${at}/${'values' in node ? `values/${index}` : 'value'}`,
        '查询输入过滤字面量与字段类型不符',
      );
    }
  });
}

function matchNumericComparison(
  op: 'gt' | 'gte' | 'lt' | 'lte',
  value: unknown,
  bound: number,
): boolean {
  if (typeof value !== 'number') {
    return false;
  }
  switch (op) {
    case 'gt':
      return value > bound;
    case 'gte':
      return value >= bound;
    case 'lt':
      return value < bound;
    case 'lte':
      return value <= bound;
    default: {
      const exhaustive: never = op;
      throw new Error(`未处理的数值比较算子: ${String(exhaustive)}`);
    }
  }
}

function matchWhereLeaf(row: Row, node: WhereLeaf): boolean {
  const value = row[node.field];
  if (node.op === 'isNull') {
    return value === null;
  }
  if (node.op === 'isNotNull') {
    return value !== null;
  }
  if (value === null) {
    return false;
  }
  switch (node.op) {
    case 'eq':
      return value === node.value;
    case 'ne':
      return value !== node.value;
    case 'in':
      return node.values.some((candidate): boolean => candidate === value);
    case 'notIn':
      return !node.values.some((candidate): boolean => candidate === value);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte':
      return matchNumericComparison(node.op, value, node.value);
    default:
      return false;
  }
}

/** Semantic checks shared by page validation and execution; literals never get coerced. */
export function queryResultWhereErrors(
  where: QueryResultWhere,
  fields: Record<string, QueryDataSourceFieldDefinition>,
  path: string,
): TypedError[] {
  const errors: TypedError[] = [];
  const fail = (at: string, message: string): number =>
    errors.push({ type: 'SCHEMA_ERROR' as const, path: at, message });
  let leaves = 0;
  function visit(node: QueryResultWhere, at: string, depth: number): void {
    if ('all' in node || 'any' in node) {
      const key = 'all' in node ? 'all' : 'any';
      const children = 'all' in node ? node.all : node.any;
      if (!children.length || children.length > MAX_QUERY_RESULT_WHERE_LEAVES) {
        fail(at, '查询输入过滤组合必须包含1到64个条件');
        return;
      }
      if (depth >= MAX_QUERY_RESULT_WHERE_DEPTH) {
        fail(at, '查询输入过滤组合超过4层');
        return;
      }
      children.forEach((child, index): void => visit(child, `${at}/${key}/${index}`, depth + 1));
      return;
    }
    leaves++;
    validateWhereLeaf(node, at, fields, fail);
  }
  visit(where, path, 0);
  if (leaves > MAX_QUERY_RESULT_WHERE_LEAVES) {
    fail(path, '查询输入过滤超过64个叶子条件');
  }
  return errors;
}

/** Read-only projection. Validate all referenced values before any boolean short circuit. */
export function filterQueryResultRows(
  rows: Row[],
  where: QueryResultWhere,
  fields: Record<string, QueryDataSourceFieldDefinition>,
): Row[] {
  if (queryResultWhereErrors(where, fields, '').length > 0) {
    throw new Error('查询输入过滤声明不合法');
  }
  const referenced = new Set<string>();
  function collect(node: QueryResultWhere): void {
    if ('all' in node) {
      node.all.forEach(collect);
    } else if ('any' in node) {
      node.any.forEach(collect);
    } else {
      referenced.add(node.field);
    }
  }
  collect(where);
  for (const row of rows) {
    for (const field of referenced) {
      if (!Object.hasOwn(row, field) || !matchesFieldValue(row[field], fields[field])) {
        throw new Error('查询输入过滤字段缺失或类型不合法');
      }
    }
  }
  function match(row: Row, node: QueryResultWhere): boolean {
    if ('all' in node) {
      return node.all.every((child): boolean => match(row, child));
    }
    if ('any' in node) {
      return node.any.some((child): boolean => match(row, child));
    }
    return matchWhereLeaf(row, node);
  }
  return rows.filter((row): boolean => match(row, where));
}
