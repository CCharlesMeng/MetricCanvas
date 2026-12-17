import {
  isObjectDqeItem,
  querySelection,
  type DataSource,
  type DqeFilterBinding,
  type DqeQueryDefinition,
  type JsonObject,
  type PeriodQueryPolicy,
  QUERY_PERIODS,
} from '../../page-bridge';

interface DateFilterBinding {
  key: string;
  binding: Extract<DqeFilterBinding, { target: 'time' | 'timePoint' }>;
  mixed: boolean;
}

export interface EditableDateBinding {
  dataSourceId: string;
  binding: DqeFilterBinding;
  preserve?: boolean;
}
type EditableQueryLeaf = Pick<DqeQueryDefinition, 'body' | 'filterBindings'>;
export function dateQueryLeaves(query: DqeQueryDefinition): EditableQueryLeaf[] {
  const selection = querySelection(query);
  return selection ? Object.values(selection.cases) : [query];
}
export function queryTime(query: EditableQueryLeaf): JsonObject | undefined {
  const filter = query.body?.dsl_list[0].filter;
  const time = filter && typeof filter === 'object' && !Array.isArray(filter) ? filter.time : undefined;
  return time && typeof time === 'object' && !Array.isArray(time) ? time : undefined;
}
export function inferredPeriodPolicy(query: DqeQueryDefinition): PeriodQueryPolicy | undefined {
  const periods = dateQueryLeaves(query).map(
    (leaf): JsonObject[string] | undefined => queryTime(leaf)?.period,
  );
  const period = periods[0];
  return QUERY_PERIODS.includes(period as (typeof QUERY_PERIODS)[number]) &&
    periods.every((item): boolean => item === period)
    ? { kind: 'fixed', period: period as (typeof QUERY_PERIODS)[number] }
    : undefined;
}
export function periodBindable(query: DqeQueryDefinition): boolean {
  if (query.timeModes) {
    return false;
  }
  return dateQueryLeaves(query).every(
    (leaf): boolean => !!queryTime(leaf) && !isObjectDqeItem(leaf.body?.dsl_list[0]),
  );
}
export function dateBindingsForFilter(
  sources: Record<string, DataSource>,
  id: string,
): DateFilterBinding[] {
  return Object.entries(sources).flatMap(([sourceId, source]): DateFilterBinding[] => {
    if (source.source.type !== 'query') {
      return [];
    }
    const leaves = dateQueryLeaves(source.source.query);
    const binding = leaves
      .map((leaf): DqeFilterBinding | undefined => leaf.filterBindings?.[id])
      .find(Boolean);
    if (!binding || (binding.target !== 'time' && binding.target !== 'timePoint')) {
      return [];
    }
    const signatures = leaves.map((leaf): string =>
      JSON.stringify([leaf.filterBindings?.[id], queryTime(leaf)?.period]),
    );
    return [
      {
        key: `${sourceId}:${binding.target === 'time' ? 'time' : binding.queryField}`,
        binding,
        mixed: new Set(signatures).size > 1,
      },
    ];
  });
}
/** Each static leaf retains its own binding unless migration was explicitly selected. */
export function editDateQueryBindings(
  query: DqeQueryDefinition,
  filterId: string,
  edit?: EditableDateBinding,
): boolean {
  return dateQueryLeaves(query)
    .map((leaf): boolean => editLeaf(leaf, filterId, edit))
    .some(Boolean);
}
function editLeaf(
  leaf: EditableQueryLeaf,
  filterId: string,
  edit?: EditableDateBinding,
): boolean {
  const bindings = leaf.filterBindings;
  const previous = bindings?.[filterId];
  if (edit?.preserve) {
    return false;
  }
  if (!edit) {
    if (!bindings || !previous) {
      return false;
    }
    delete bindings[filterId];
    if (!Object.keys(bindings).length) {
      delete leaf.filterBindings;
    }
    return true;
  }
  const binding = edit.binding;
  (leaf.filterBindings ??= {})[filterId] = binding;
  const time = queryTime(leaf);
  if (binding.target === 'time' && time) {
    delete time.start;
    delete time.end;
    if (binding.periodPolicy) {
      delete time.period;
      delete time.param;
      delete time.window;
    }
  }
  if (binding.target === 'timePoint') {
    removeBoundDimension(leaf, binding.queryField);
  }
  return JSON.stringify(previous) !== JSON.stringify(binding);
}
function isFilterWithDims(filter: unknown): filter is { dims: unknown[] } {
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return false;
  }
  return 'dims' in filter && Array.isArray(filter.dims);
}

function isBoundDim(dim: unknown, field: string): boolean {
  if (!dim || typeof dim !== 'object' || Array.isArray(dim)) {
    return false;
  }
  return 'dim_name' in dim && dim.dim_name === field;
}

function removeBoundDimension(leaf: EditableQueryLeaf, field: string): void {
  const filter = leaf.body?.dsl_list[0].filter;
  if (isFilterWithDims(filter)) {
    filter.dims = filter.dims.filter((dim): boolean => !isBoundDim(dim, field));
  }
}
