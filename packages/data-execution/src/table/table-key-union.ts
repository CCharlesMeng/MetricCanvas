import {
  evaluateCondition,
  flattenPageComponents,
  mainColumnField,
  resultSourceIds,
  tableColumnLeaves,
  type Condition,
  type ConditionContext,
  type DataSource,
  type JoinAggregateOperator,
  type Page,
  type TableComponent,
  type UnionKeysOperator,
} from '@metriccanvas/page/internal';

interface TableKeyUnion {
  key: string;
  periodArms: Map<string, Condition>;
}

function keyScopedJoins(source: DataSource, key: string): JoinAggregateOperator[] | undefined {
  if (source.source.type !== 'inline') {
    return undefined;
  }
  const [union, ...rest] = source.compute ?? [];
  if (union?.op !== 'unionKeys' || union.keys.length !== 1 || union.keys[0] !== key) {
    return undefined;
  }
  const joins = rest.filter((op): op is JoinAggregateOperator => op.op === 'joinAggregate');
  if (joins.length !== rest.length) {
    return undefined;
  }
  const valid = joins.every(
    (join): boolean => join.keys.length === 0 || (join.keys.length === 1 && join.keys[0].local === key),
  );
  return valid ? joins : undefined;
}

function isUniqueKeyJoin(join: JoinAggregateOperator, key: string): boolean {
  return (
    join.keys.length === 1 &&
    join.keys[0].local === key &&
    join.keys[0].foreign === key &&
    join.values.every((value): boolean => value.aggregate === 'unique')
  );
}

function periodGuard(source: DataSource, condition?: Condition): condition is Condition {
  if (source.source.type !== 'query' || !condition || !('filter' in condition)) {
    return false;
  }
  if (condition.part !== 'mode' || condition.op !== 'eq') {
    return false;
  }
  const query = source.source.query;
  if (!query.body || query.queryModes != null) {
    return false;
  }
  if (query.timeModes != null || query.periodAggregation != null) {
    return false;
  }
  const binding = query.filterBindings?.[condition.filter];
  if (binding?.target !== 'time' || binding.periodPolicy?.kind !== 'selection') {
    return false;
  }
  const supported = binding.periodPolicy.supportedPeriods;
  return supported?.length === 1 && supported[0] === condition.value;
}

function guardedArms(
  table: TableComponent,
  union: UnionKeysOperator,
  joins: JoinAggregateOperator[],
  key: string,
  page: Page,
): Map<string, Condition> {
  const columns = tableColumnLeaves(table.props.columns);
  const arms = new Map<string, Condition>();
  for (const member of union.sources) {
    const memberJoins = joins.filter((join): boolean => join.source === member);
    if (!memberJoins.length || !memberJoins.every((join): boolean => isUniqueKeyJoin(join, key))) {
      continue;
    }
    const guards = memberJoins.flatMap((join): Array<Condition | undefined> =>
      join.values.map(
        (value): Condition | undefined =>
          columns.find((column): boolean => mainColumnField(column.field) === value.output)?.visibleWhen,
      ),
    );
    const first = guards[0];
    if (
      periodGuard(page.dataSources[member], first) &&
      guards.every((guard): boolean => JSON.stringify(guard) === JSON.stringify(first))
    ) {
      arms.set(member, first);
    }
  }
  return arms;
}

const plansByPage = new WeakMap<Page, ReadonlyMap<string, TableKeyUnion>>();

/** Single-table keyed detail unions support progressive display and optional period-arm pruning. */
export function tableKeyUnions(page: Page): ReadonlyMap<string, TableKeyUnion> {
  const cached = plansByPage.get(page);
  if (cached) {
    return cached;
  }
  const plans = new Map<string, TableKeyUnion>();
  const components = flattenPageComponents(page);
  const dependencies = new Set(Object.values(page.dataSources).flatMap(resultSourceIds));
  for (const table of components) {
    if (table.type !== 'table' || !table.props.rowKey) {
      continue;
    }
    const id = table.data.main;
    const source = page.dataSources[id];
    const union = source?.compute?.[0];
    if (union?.op !== 'unionKeys' || dependencies.has(id)) {
      continue;
    }
    if (
      components.some((other): boolean => other !== table && Object.values(other.data ?? {}).includes(id))
    ) {
      continue;
    }
    const joins = keyScopedJoins(source, table.props.rowKey);
    if (!joins) {
      continue;
    }
    const periodArms = guardedArms(table, union, joins, table.props.rowKey, page);
    plans.set(id, { key: table.props.rowKey, periodArms });
  }
  plansByPage.set(page, plans);
  return plans;
}

/** Only omit a formally inapplicable row source whose measure join was also pruned. */
export function projectPeriodKeyUnions(
  page: Page,
  sources: Map<string, DataSource>,
  context: ConditionContext,
): void {
  for (const [id, plan] of tableKeyUnions(page)) {
    if (!plan.periodArms.size) {
      continue;
    }
    const source = sources.get(id);
    if (!source?.compute?.length) {
      continue;
    }
    const [union, ...joins] = source.compute;
    if (union.op !== 'unionKeys' || source.source.type !== 'inline') {
      continue;
    }
    const joined = new Set(joins.flatMap((op): string[] => (op.op === 'joinAggregate' ? [op.source] : [])));
    const members = union.sources.filter((member): boolean => {
      const guard = plan.periodArms.get(member);
      return !guard || joined.has(member) || evaluateCondition(guard, context).status !== 'deny';
    });
    if (members.length !== union.sources.length) {
      const projected: UnionKeysOperator = { ...union, sources: members };
      sources.set(id, { ...source, source: source.source, compute: [projected, ...joins] });
    }
  }
}
