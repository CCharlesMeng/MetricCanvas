import {
  declaredPaginationLimit,
  flattenPageComponents,
  hasQueryFieldMapping,
  ownEntry,
  selectQuerySource,
  tableHeaders,
  tablePinnedFollowsFilters,
  tablePinnedMemberSlots,
  tablePinnedSlots,
  type DataSource,
  type EffectiveQuery,
  type FieldDefinition,
  type Page,
  type PagedJoinDataSource,
  type PagedUnionDataSource,
  type PagedUnionMember,
  type QueryDataSource,
  type Row,
  type TableComponent,
  type TableHeaderFilters,
  type TablePredicate,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import type { FilterValues } from '../query/filter-values';
import { filterTableRows, searchTableRows } from '../table/table-view';

export type PinnedSourcePlan =
  | { kind: 'pruned' }
  | {
      kind: 'active';
      view: TableQueryView;
      extraTableFilters?: EffectiveQuery['filterValues'];
      extraSearch?: NonNullable<EffectiveQuery['search']>;
    };

interface SourceFieldRef {
  id: string;
  queryField?: string;
}

export function pinnedPlanHasFilters(plan?: PinnedSourcePlan): boolean {
  if (!plan) {
    return false;
  }
  if (plan.kind === 'pruned') {
    return true;
  }
  return (
    plan.view.predicates.length > 0 ||
    Boolean(plan.view.search?.query.trim()) ||
    (plan.extraTableFilters?.length ?? 0) > 0 ||
    Boolean(plan.extraSearch?.query.trim())
  );
}

export function applyPinnedQueryOverrides(
  query: EffectiveQuery,
  plan?: PinnedSourcePlan,
): EffectiveQuery {
  if (!plan || plan.kind === 'pruned') {
    return query;
  }
  if (plan.extraTableFilters != null && plan.extraTableFilters.length > 0) {
    const bindingValues = query.bindingValues ?? [...query.filterValues];
    const tableFilters = [...(query.tableFilters ?? []), ...plan.extraTableFilters];
    query.bindingValues = bindingValues;
    query.tableFilters = tableFilters;
    query.filterValues = [...bindingValues, ...tableFilters];
  }
  if (plan.extraSearch?.query.trim()) {
    const existing = query.search?.queryFields ?? [];
    const queryFields = [...new Set([...existing, ...plan.extraSearch.queryFields])];
    query.search = {
      queryFields,
      query: plan.extraSearch.query,
      ...(plan.extraSearch.match ? { match: plan.extraSearch.match } : {}),
    };
  }
  return query;
}

function fieldQueryName(def?: FieldDefinition): string | undefined {
  return def != null && hasQueryFieldMapping(def) ? def.queryField : undefined;
}

function matchPinnedField(
  pinnedFields: QueryDataSource['fields'],
  ref?: SourceFieldRef,
): string | undefined {
  if (!ref) {
    return undefined;
  }
  const directQuery = fieldQueryName(pinnedFields[ref.id]);
  if (directQuery !== undefined && (!ref.queryField || directQuery === ref.queryField)) {
    return ref.id;
  }
  if (ref.queryField) {
    const matched = Object.entries(pinnedFields).find(
      ([, def]): boolean => fieldQueryName(def) === ref.queryField,
    );
    if (matched) {
      return matched[0];
    }
  }
  return directQuery !== undefined ? ref.id : undefined;
}

function unionMemberLiterals(
  data: PagedUnionDataSource,
  memberId: string,
  member: PagedUnionMember,
): Row {
  return Object.fromEntries([
    [data.source.sourceField, memberId],
    ...Object.entries(member.projection).flatMap(
      ([field, projection]): Array<[string, string | number | boolean | null]> =>
        'value' in projection ? [[field, projection.value]] : [],
    ),
  ]);
}

function resolveUnionMemberField(
  member: PagedUnionMember,
  memberInput: QueryDataSource,
  field: string,
): SourceFieldRef | undefined {
  const projection = ownEntry(member.projection, field);
  if (!projection || !('field' in projection)) {
    return undefined;
  }
  return {
    id: projection.field,
    queryField: fieldQueryName(memberInput.fields[projection.field]),
  };
}

function resolvePagedJoinField(
  page: Page,
  mainSource: PagedJoinDataSource,
  conditions: FilterValues,
  field: string,
): SourceFieldRef | undefined {
  const projection = ownEntry(mainSource.source.projection, field);
  if (!projection) {
    return undefined;
  }
  const memberDef = ownEntry(mainSource.source.members, projection.member);
  const rawMember = memberDef != null ? ownEntry(page.dataSources, memberDef.source) : undefined;
  if (rawMember?.source.type !== 'query') {
    return { id: projection.field };
  }
  const memberSource = selectQuerySource(rawMember as QueryDataSource, conditions);
  return {
    id: projection.field,
    queryField: fieldQueryName(memberSource.fields[projection.field]),
  };
}

function resolveUnionFallbackField(
  page: Page,
  mainSource: PagedUnionDataSource,
  conditions: FilterValues,
  field: string,
): SourceFieldRef {
  for (const member of Object.values(mainSource.source.members)) {
    const projection = ownEntry(member.projection, field);
    if (!projection || !('field' in projection)) {
      continue;
    }
    const rawMember = page.dataSources[member.source];
    const memberSource =
      rawMember?.source.type === 'query'
        ? selectQuerySource(rawMember as QueryDataSource, conditions)
        : undefined;
    return {
      id: projection.field,
      queryField: fieldQueryName(memberSource?.fields[projection.field]),
    };
  }
  return { id: field };
}

function resolveMainSourceField(
  page: Page,
  source: DataSource,
  conditions: FilterValues,
  field: string,
): SourceFieldRef | undefined {
  if (source.source.type === 'pagedJoin') {
    return resolvePagedJoinField(page, source as PagedJoinDataSource, conditions, field);
  }
  if (source.source.type === 'pagedUnion') {
    return resolveUnionFallbackField(page, source as PagedUnionDataSource, conditions, field);
  }
  if (source.source.type === 'query') {
    const selected = selectQuerySource(source as QueryDataSource, conditions);
    return { id: field, queryField: fieldQueryName(selected.fields[field]) };
  }
  return { id: field };
}

function headerFilterToTableFilters(
  queryField: string,
  filter: TableHeaderFilters[string],
): EffectiveQuery['filterValues'] {
  if (filter.mode === 'isNull') {
    throw Object.assign(new Error('数据网关未确认完整的为空查询能力'), {
      code: 'DQE_CONFIG_ERROR',
    });
  }
  if (filter.mode === 'select') {
    return filter.values.length > 0
      ? [{ target: 'dimension', queryField, values: [...filter.values] }]
      : [];
  }
  if (filter.mode === 'numberRange') {
    if (filter.from === undefined && filter.to === undefined) {
      return [];
    }
    return [
      {
        target: 'metricRange',
        metric: queryField,
        ...(filter.from !== undefined ? { from: filter.from } : {}),
        ...(filter.to !== undefined ? { to: filter.to } : {}),
      },
    ];
  }
  if (filter.from.length === 0 && filter.to.length === 0) {
    return [];
  }
  return [
    {
      target: 'dimensionRange',
      queryField,
      ...(filter.from.length > 0 ? { from: filter.from } : {}),
      ...(filter.to.length > 0 ? { to: filter.to } : {}),
    },
  ];
}

function mapPredicatesToPinned(
  predicates: readonly TablePredicate[],
  pinnedFields: QueryDataSource['fields'],
  resolveFieldRef: (field: string) => SourceFieldRef | undefined,
): { viewPredicates: TablePredicate[]; extraTableFilters: EffectiveQuery['filterValues'] } {
  const viewPredicates: TablePredicate[] = [];
  const extraPredicates: TablePredicate[] = [];
  for (const predicate of predicates) {
    const ref = resolveFieldRef(predicate.field);
    const target = matchPinnedField(pinnedFields, ref);
    if (target !== undefined) {
      viewPredicates.push({ ...predicate, field: target });
      continue;
    }
    if (ref?.queryField) {
      extraPredicates.push({ ...predicate, field: ref.queryField });
    }
  }
  const extraTableFilters: EffectiveQuery['filterValues'] = [];
  for (const [queryField, filter] of Object.entries(tableHeaders(extraPredicates))) {
    extraTableFilters.push(...headerFilterToTableFilters(queryField, filter));
  }
  return { viewPredicates, extraTableFilters };
}

function mapSearchFieldsToPinned(
  fields: readonly string[],
  search: NonNullable<TableQueryView['search']>,
  pinnedFields: QueryDataSource['fields'],
  resolveFieldRef: (field: string) => SourceFieldRef | undefined,
): {
  viewSearch?: NonNullable<TableQueryView['search']>;
  extraSearch?: NonNullable<EffectiveQuery['search']>;
} {
  const term = search.query.trim();
  if (!term) {
    return {};
  }
  const viewFields: string[] = [];
  const extraQueryFields: string[] = [];
  for (const field of fields) {
    const ref = resolveFieldRef(field);
    const target = matchPinnedField(pinnedFields, ref);
    if (target !== undefined) {
      viewFields.push(target);
      continue;
    }
    if (ref?.queryField) {
      extraQueryFields.push(ref.queryField);
    }
  }
  const match = search.match ? { match: search.match } : {};
  const uniqueView = [...new Set(viewFields)];
  const uniqueExtra = [...new Set(extraQueryFields)];
  return {
    ...(uniqueView.length > 0 ? { viewSearch: { fields: uniqueView, query: term, ...match } } : {}),
    ...(uniqueExtra.length > 0
      ? { extraSearch: { queryFields: uniqueExtra, query: term, ...match } }
      : {}),
  };
}

function buildPinnedView(
  pinnedSource: QueryDataSource,
  predicates: TablePredicate[],
  search: TableQueryView['search'],
): TableQueryView {
  return {
    pageIndex: 0,
    pageSize: declaredPaginationLimit(pinnedSource.source.query) ?? 20,
    sort: [],
    predicates,
    ...(search ? { search } : {}),
  };
}

function buildPinnedPlan(
  pinnedInput: QueryDataSource,
  predicates: TablePredicate[],
  extraTableFilters: EffectiveQuery['filterValues'],
  viewSearch: TableQueryView['search'],
  extraSearch: EffectiveQuery['search'],
): PinnedSourcePlan {
  return {
    kind: 'active',
    view: buildPinnedView(pinnedInput, predicates, viewSearch),
    ...(extraTableFilters.length > 0 ? { extraTableFilters } : {}),
    ...(extraSearch ? { extraSearch } : {}),
  };
}

interface PinnedViewContext {
  conditions: FilterValues;
  mainView?: TableQueryView;
  sources?: ReadonlyMap<string, DataSource>;
}

function resolveUnionMemberPinnedPlan(
  page: Page,
  mainSource: PagedUnionDataSource,
  memberId: string,
  pinnedSource: QueryDataSource,
  { conditions, mainView }: PinnedViewContext,
): PinnedSourcePlan {
  const pinnedInput = selectQuerySource(pinnedSource, conditions);
  const member = mainSource.source.members[memberId];
  if (!member || !mainView) {
    return { kind: 'active', view: buildPinnedView(pinnedInput, [], undefined) };
  }
  const literals = unionMemberLiterals(mainSource, memberId, member);
  const literalPredicates = mainView.predicates.filter((p): boolean => Object.hasOwn(literals, p.field));
  if (!filterTableRows([literals], literalPredicates).length) {
    return { kind: 'pruned' };
  }
  const search = mainView.search;
  const term = search?.query.trim();
  let searchFields: string[] | undefined;
  if (search != null && term && !searchTableRows([literals], search.fields, term, search.match).length) {
    const remaining = search.fields.filter((field): boolean => !Object.hasOwn(literals, field));
    if (!remaining.length) {
      return { kind: 'pruned' };
    }
    searchFields = remaining;
  }
  const rawMember = page.dataSources[member.source] as QueryDataSource;
  const memberInput = selectQuerySource(rawMember, conditions);
  const resolveRef = (field: string): SourceFieldRef | undefined => resolveUnionMemberField(member, memberInput, field);
  const nonLiteralPredicates = mainView.predicates.filter((p): boolean => !Object.hasOwn(literals, p.field));
  const { viewPredicates, extraTableFilters } = mapPredicatesToPinned(
    nonLiteralPredicates,
    pinnedInput.fields,
    resolveRef,
  );
  const mappedSearch =
    search != null && searchFields != null
      ? mapSearchFieldsToPinned(searchFields, search, pinnedInput.fields, resolveRef)
      : {};
  return buildPinnedPlan(
    pinnedInput,
    viewPredicates,
    extraTableFilters,
    mappedSearch.viewSearch,
    mappedSearch.extraSearch,
  );
}

function resolveDirectPinnedPlan(
  page: Page,
  table: TableComponent,
  mainSource: DataSource,
  pinnedSource: QueryDataSource,
  { conditions, mainView, sources }: PinnedViewContext,
): PinnedSourcePlan {
  const pinnedInput = selectQuerySource(pinnedSource, conditions);
  if (!mainView) {
    return { kind: 'active', view: buildPinnedView(pinnedInput, [], undefined) };
  }
  const resolveMain = (field: string): SourceFieldRef | undefined =>
    resolveMainSourceField(page, mainSource, conditions, field);
  const { viewPredicates, extraTableFilters } = mapPredicatesToPinned(
    mainView.predicates,
    pinnedInput.fields,
    resolveMain,
  );
  const search = mainView.search;
  let mappedSearch: {
    viewSearch?: NonNullable<TableQueryView['search']>;
    extraSearch?: NonNullable<EffectiveQuery['search']>;
  } = {};
  if (search?.query.trim()) {
    const searchSlot = search.data ?? 'main';
    const searchSourceId = table.data[searchSlot];
    const searchSource =
      (searchSourceId
        ? (sources?.get(searchSourceId) ?? page.dataSources[searchSourceId])
        : undefined) ?? mainSource;
    const resolveSearch = (field: string): SourceFieldRef | undefined =>
      resolveMainSourceField(page, searchSource, conditions, field);
    mappedSearch = mapSearchFieldsToPinned(
      search.fields,
      search,
      pinnedInput.fields,
      resolveSearch,
    );
  }
  return buildPinnedPlan(
    pinnedInput,
    viewPredicates,
    extraTableFilters,
    mappedSearch.viewSearch,
    mappedSearch.extraSearch,
  );
}

function lookupSource(
  page: Page,
  id?: string,
  sources?: ReadonlyMap<string, DataSource>,
): DataSource | undefined {
  if (!id) {
    return undefined;
  }
  return sources?.get(id) ?? page.dataSources[id];
}

function resolveTablePinnedPlans(
  page: Page,
  table: TableComponent,
  context: PinnedViewContext,
  plans: Map<string, PinnedSourcePlan>,
): void {
  const { sources } = context;
  const mainSource = lookupSource(page, table.data.main, sources);
  if (!mainSource) {
    return;
  }
  const byMember = tablePinnedMemberSlots(table.props);
  if (byMember != null && mainSource.source.type === 'pagedUnion') {
    for (const [memberId, slot] of Object.entries(byMember)) {
      const pinnedId = table.data[slot];
      const pinnedSource = lookupSource(page, pinnedId, sources);
      if (pinnedSource?.source.type !== 'query') {
        continue;
      }
      plans.set(
        pinnedId,
        resolveUnionMemberPinnedPlan(
          page,
          mainSource as PagedUnionDataSource,
          memberId,
          pinnedSource as QueryDataSource,
          context,
        ),
      );
    }
    return;
  }
  for (const slot of tablePinnedSlots(table.props)) {
    const pinnedId = table.data[slot];
    const pinnedSource = lookupSource(page, pinnedId, sources);
    if (pinnedSource?.source.type !== 'query') {
      continue;
    }
    plans.set(
      pinnedId,
      resolveDirectPinnedPlan(
        page,
        table,
        mainSource,
        pinnedSource as QueryDataSource,
        context,
      ),
    );
  }
}

/**
 * Derive per-source views and member-pruning decisions for tables declaring
 * `pinnedTop.followFilters: true`. Tables without `followFilters` are untouched.
 */
export function resolvePinnedSourcePlans(
  page: Page,
  conditions: FilterValues,
  views?: ReadonlyMap<string, TableQueryView>,
  sources?: ReadonlyMap<string, DataSource>,
  pinnedViews?: ReadonlyMap<string, TableQueryView>,
): Map<string, PinnedSourcePlan> {
  const plans = new Map<string, PinnedSourcePlan>();
  for (const node of flattenPageComponents(page)) {
    if (node.type !== 'table' || !tablePinnedFollowsFilters(node.props)) {
      continue;
    }
    const mainView = pinnedViews?.get(node.data.main) ?? views?.get(node.data.main);
    resolveTablePinnedPlans(page, node, { conditions, mainView, sources }, plans);
  }
  return plans;
}
