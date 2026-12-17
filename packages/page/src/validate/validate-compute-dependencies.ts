import { escapePointer } from '../json-pointer';
import { queryLeaves } from '../query/query-selection';
import { isBoundedResultSource } from '../query/query-dependencies';
import type { Page } from '../page';
import type { TypedError } from '../errors';
import { computeDependencies, computeOutputFields, type ComputeOperator } from '../compute';
import { flattenPageComponents } from '../components/component-walk';
import type { DataSource } from '../query/data-source';
import type { FieldDefinition } from '../fields/field';

type ErrorReporter = (path: string, message: string) => void;
type FullRowsCheck = (id: string, source: DataSource, path: string) => void;
type JoinOperator = Extract<ComputeOperator, { op: 'joinAggregate' }>;
const pointer = (id: string): string =>
  `/dataSources/${escapePointer(id)}`;

/** 跨源约束只用于新算子，不收紧存量单源页面。 */
export function crossSourceComputeErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const error: ErrorReporter = (path, message): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message });
  const paged = new Set(
    flattenPageComponents(page).flatMap((component): string[] =>
      component.type === 'table' && component.props.pagination?.mode === 'query'
        ? [component.data.main]
        : [],
    ),
  );
  const full: FullRowsCheck = (id, source, path): void =>
    fullRowsErrors(id, source, path, paged, error);
  for (const [id, source] of Object.entries(page.dataSources)) {
    sourceComputeErrors(page, id, source, full, error);
  }
  dependencyCycleErrors(page, error);
  return errors;
}

function fullRowsErrors(
  id: string,
  source: DataSource,
  path: string,
  paged: ReadonlySet<string>,
  error: ErrorReporter,
): void {
  if (source.source.type === 'inline') {
    return;
  }
  if (source.source.type === 'pagedJoin' || source.source.type === 'pagedUnion') {
    error(path, '组合源是窗口结果，不能用于完整跨源计算');
    return;
  }
  const hasWindow = queryLeaves(source.source.query).some((query): boolean | '' | 0 | null => {
    const order = query.body.dsl_list[0].order;
    return order && typeof order === 'object' && ('limit' in order || 'offset' in order);
  });
  if (source.source.resultScope !== 'complete' || paged.has(id) || hasWindow) {
    error(
      path,
      `跨源计算要求完整行集；查询源 ${id} 必须声明 resultScope: complete，且不得带查询分页窗口`,
    );
  }
}

function compatible(a: FieldDefinition, b: FieldDefinition): boolean {
  return (
    a.type === b.type &&
    a.role === b.role &&
    ('unit' in a ? a.unit : undefined) === ('unit' in b ? b.unit : undefined) &&
    (a.type !== 'money' || (b.type === 'money' && a.currency === b.currency))
  );
}

function sourceComputeErrors(
  page: Page,
  id: string,
  source: DataSource,
  full: FullRowsCheck,
  error: ErrorReporter,
): void {
  const operators = source.compute ?? [];
  if (
    !operators.some((op): boolean =>
      [
        'distinct',
        'unionKeys',
        'joinAggregate',
        'sumFields',
        'cagr',
        'timeFill',
        'selectField',
      ].includes(op.op),
    )
  ) {
    return;
  }
  if (
    operators.some(
      (op): boolean =>
        op.op === 'distinct' ||
        op.op === 'timeFill' ||
        (op.op === 'joinAggregate' && !isBoundedResultSource(page.dataSources, id)),
    )
  ) {
    full(id, source, pointer(id));
  }
  const produced = new Set(computeOutputFields(operators));
  const available = new Set(
    Object.keys(source.fields).filter((field): boolean => !produced.has(field)),
  );
  for (const [index, op] of operators.entries()) {
    const path = `${pointer(id)}/compute/${index}`;
    operatorFilterErrors(page, op, path, error);
    if (op.op === 'unionKeys') {
      unionErrors(page, source, op, index, { path, full, error });
    }
    if (op.op === 'joinAggregate') {
      joinErrors(page, source, op, available, { path, full, error });
    }
    for (const field of operatorInputs(op)) {
      if (!available.has(field)) {
        error(path, `算子输入尚不可用:${field}`);
      }
    }
    for (const field of computeOutputFields([op])) {
      available.add(field);
    }
  }
}

interface DependencyValidation {
  path: string;
  full: FullRowsCheck;
  error: ErrorReporter;
}

function isCompatibleUnionKey(local?: FieldDefinition, foreign?: FieldDefinition): boolean {
  if (!local || !foreign || local.role !== 'dimension') {
    return false;
  }
  if (
    foreign.role !== 'dimension' ||
    !['string', 'number', 'boolean', 'date', 'datetime'].includes(local.type)
  ) {
    return false;
  }
  return compatible(local, foreign);
}

function isCompatibleJoinKey(a?: FieldDefinition, b?: FieldDefinition): boolean {
  if (!a || !b) {
    return false;
  }
  return a.role === 'dimension' && b.role === 'dimension' && compatible(a, b);
}

function isCompatibleJoinMeasure(input?: FieldDefinition, output?: FieldDefinition): boolean {
  if (!input || !output || input.role !== 'measure') {
    return false;
  }
  return ['number', 'money'].includes(input.type) && compatible(input, output);
}

function isCollapsibleMeasureField(field?: FieldDefinition): boolean {
  return Boolean(field && field.role === 'measure' && field.collapsible === true);
}

function unionErrors(
  page: Page,
  source: DataSource,
  op: Extract<ComputeOperator, { op: 'unionKeys' }>,
  index: number,
  { path, full, error }: DependencyValidation,
): void {
  if (index !== 0 || source.source.type !== 'inline' || source.source.rows.length !== 0) {
    error(path, 'unionKeys 必须为无输入行 inline 数据源的首个算子');
  }
  for (const [position, id] of op.sources.entries()) {
    const reference = `${path}/sources/${position}`;
    const dependency = Object.hasOwn(page.dataSources, id) ? page.dataSources[id] : undefined;
    if (!dependency) {
      error(reference, `未知数据依赖:${id}`);
      continue;
    }
    full(id, dependency, reference);
    for (const key of op.keys) {
      const local = source.fields[key];
      const foreign = dependency.fields[key];
      if (!isCompatibleUnionKey(local, foreign)) {
        error(reference, `并集键必须引用同名且类型、单位相容的标量维度:${key}`);
      }
    }
  }
}

function operatorFilterErrors(
  page: Page,
  op: ComputeOperator,
  path: string,
  error: ErrorReporter,
): void {
  if (
    op.op === 'selectField' &&
    !page.filters?.some((f): boolean => f.id === op.filter && f.type === 'dimension')
  ) {
    error(`${path}/filter`, '字段模式必须引用已声明的维度筛选器');
  }
  if (op.op === 'timeFill' && 'filter' in op.range) {
    const filterId = op.range.filter;
    if (!page.filters?.some((f): boolean => f.id === filterId && f.type === 'timeRange')) {
      error(`${path}/range/filter`, '时间补齐范围必须引用时间范围筛选器');
    }
  }
}

function joinErrors(
  page: Page,
  source: DataSource,
  op: JoinOperator,
  available: ReadonlySet<string>,
  { path, full, error }: DependencyValidation,
): void {
  const dependency = Object.hasOwn(page.dataSources, op.source)
    ? page.dataSources[op.source]
    : undefined;
  if (!dependency) {
    error(`${path}/source`, `未知数据依赖:${op.source}`);
    return;
  }
  full(op.source, dependency, `${path}/source`);
  if (op.keys.length === 0) {
    op.values.forEach((value, index): void => {
      if (value.aggregate !== 'unique') {
        error(
          `${path}/values/${index}/aggregate`,
          '无键关联要求独立单行结果，仅允许 unique，不重新汇总指标',
        );
      }
    });
  }
  joinKeyErrors({ source, dependency }, op.keys, available, path, error);
  joinValueErrors(source, dependency, op.values, path, error);
}

interface JoinInputs {
  source: DataSource;
  dependency: DataSource;
}

function joinKeyErrors(
  { source, dependency }: JoinInputs,
  keys: JoinOperator['keys'],
  available: ReadonlySet<string>,
  path: string,
  error: ErrorReporter,
): void {
  const local = new Set<string>();
  const foreign = new Set<string>();
  for (const [index, key] of keys.entries()) {
    const a = source.fields[key.local];
    const b = dependency.fields[key.foreign];
    if (!available.has(key.local) || !isCompatibleJoinKey(a, b)) {
      error(`${path}/keys/${index}`, '组合键必须引用可用且类型、单位相容的维度字段');
    }
    if (local.has(key.local) || foreign.has(key.foreign)) {
      error(`${path}/keys/${index}`, '组合键字段不得重复');
    }
    local.add(key.local);
    foreign.add(key.foreign);
  }
}

function joinValueErrors(
  source: DataSource,
  dependency: DataSource,
  values: JoinOperator['values'],
  path: string,
  error: ErrorReporter,
): void {
  for (const [index, value] of values.entries()) {
    const input = dependency.fields[value.field];
    const output = source.fields[value.output];
    if (!isCompatibleJoinMeasure(input, output)) {
      error(`${path}/values/${index}`, '关联度量与产出字段必须为相同类型、单位、币种的数值度量');
    }
    if (output?.nullable === false) {
      error(`${path}/values/${index}/output`, '缺关联行产出 null，字段必须允许为空');
    }
    if (value.aggregate === 'sum' && !isCollapsibleMeasureField(input)) {
      error(`${path}/values/${index}/aggregate`, 'sum 要求依赖字段显式声明 collapsible: true');
    }
  }
}

// Keep the closed operator set explicit; input order determines diagnostics.
function operatorInputs(op: ComputeOperator): string[] {
  switch (op.op) {
    case 'distinct':
      return op.keys;
    case 'timeFill':
      return [op.timeField, ...op.measures, ...(op.groupBy ?? [])];
    case 'selectField':
      return Object.values(op.cases);
    case 'sumFields':
      return op.fields;
    case 'cagr':
      return [op.beginning, op.ending, op.periods];
    case 'ratio':
      return [op.numerator, op.denominator];
    case 'delta':
      return [op.minuend, op.subtrahend];
    case 'pivot':
      return [
        op.categoryField,
        op.valueField,
        ...op.columns.flatMap((c): string[] => (c.valueField ? [c.valueField] : [])),
        ...(op.keyFields ?? []),
      ];
    case 'grandTotal':
      return op.measures;
    case 'groupSubtotal':
      return [op.groupBy, ...op.measures];
    default:
      return [];
  }
}

function dependencyCycleErrors(page: Page, error: ErrorReporter): void {
  const visiting = new Set<string>();
  const visited = new Set<string>();
  function visit(id: string): void {
    if (visiting.has(id)) {
      error(pointer(id), '页面数据源计算依赖不得成环');
      return;
    }
    if (visited.has(id) || !Object.hasOwn(page.dataSources, id)) {
      return;
    }
    visiting.add(id);
    for (const dependency of computeDependencies(page.dataSources[id].compute ?? [])) {
      visit(dependency);
    }
    visiting.delete(id);
    visited.add(id);
  }
  for (const id of Object.keys(page.dataSources)) {
    visit(id);
  }
}
