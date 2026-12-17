import {
  canonicalizeJson,
  periodFact,
  type DisplayInputsSnapshot,
} from '@metriccanvas/page/internal';
import {
  candidateDependencies,
  filterDependencies,
  type DimensionFilterDeclaration,
  type FilterDeclaration,
} from '@metriccanvas/page/internal';
import type { FilterCandidatesRequest, FilterCandidate } from '../ports';
import type { FilterValue, FilterValues } from '../query/filter-values';
import { overriddenFilterIds, isUnrestrictedIocRegion } from '@metriccanvas/page/internal';

function candidateValues(
  declarations: readonly FilterDeclaration[],
  values: FilterValues,
  page?: import('@metriccanvas/page/internal').Page,
): FilterValues {
  const overridden = overriddenFilterIds(declarations, values);
  return new Map(
    [...values].filter(
      ([id, value]): boolean => !overridden.has(id) && !isUnrestrictedIocRegion(page ?? null, id, value),
    ),
  );
}

export function candidateContextKey(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  input: FilterValues,
  context: {
    page?: import('@metriccanvas/page/internal').Page;
    displayInputs?: DisplayInputsSnapshot;
    filterRevision?: number;
    now?: Date;
  } = {},
): string {
  const values = candidateValues(declarations, input, context.page);
  const now = context.now ?? new Date();
  const ids = collectDependencyIds(declaration, declarations, filterDependencies);
  let scope: {
    window: NonNullable<DimensionFilterDeclaration['candidateWindow']>;
    context?: string;
    fact?: ReturnType<typeof periodFact>;
    month: string;
  } | null = null;
  if (declaration.candidateWindow) {
    scope = {
      window: declaration.candidateWindow,
      context: context.displayInputs?.permissionRevision,
      fact: declaration.candidateWindow.anchorFact
        ? periodFact(
            context.displayInputs,
            declaration.candidateWindow.anchorFact,
            context.filterRevision,
          )
        : undefined,
      month: `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
    };
  }
  return JSON.stringify([
    scope,
    [...ids].sort().map((id): [string, FilterValue | null] => {
      const value = values.get(id);
      return [
        id,
        value?.type === 'dimension'
          ? { ...value, values: [...new Set(value.values)].sort() }
          : (value ?? null),
      ];
    }),
  ]);
}
interface CandidateContext {
  page?: import('@metriccanvas/page/internal').Page;
  now?: Date;
  displayInputs?: DisplayInputsSnapshot;
  filterRevision?: number;
}
export function candidateDependencyIds(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
): Set<string> {
  return collectDependencyIds(declaration, declarations, candidateDependencies);
}

function collectDependencyIds(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  dependencies: typeof filterDependencies,
): Set<string> {
  const ids = new Set<string>();
  let level = dependencies(declaration);
  if (level.length === 0) {
    return ids;
  }
  const byId = new Map<string, FilterDeclaration>();
  for (const filter of declarations) {
    if (!byId.has(filter.id)) {
      byId.set(filter.id, filter);
    }
  }
  while (level.length > 0) {
    level = level.flatMap((id): string[] => {
      if (ids.has(id)) {
        return [];
      }
      ids.add(id);
      const parent = byId.get(id);
      return parent === undefined ? [] : dependencies(parent);
    });
  }
  return ids;
}

function candidateConstraints(
  ids: Iterable<string>,
  values: FilterValues,
): FilterCandidatesRequest['constraints'] {
  const dimensions = new Map<string, string[]>();
  const times = new Map<string, FilterCandidatesRequest['constraints']['times'][string]>();
  const booleans = new Map<string, boolean>();
  for (const id of ids) {
    const value = values.get(id);
    if (value?.type === 'dimension' && value.values.length > 0) {
      const previous = dimensions.get(value.dimension);
      dimensions.set(
        value.dimension,
        previous
          ? previous.filter((item): boolean => value.values.includes(item))
          : [...new Set(value.values)].sort(),
      );
    }
    if (value?.type === 'timePoint') {
      times.set(id, { from: value.value, to: value.value });
    }
    if (value?.type === 'timeRange') {
      times.set(id, {
        from: value.from,
        to: value.to,
        ...(value.mode ? { mode: value.mode } : {}),
      });
    }
    if (value?.type === 'boolean') {
      booleans.set(id, value.value);
    }
  }
  return {
    dimensions: Object.fromEntries(dimensions),
    times: Object.fromEntries(times),
    ...(booleans.size > 0 ? { booleans: Object.fromEntries(booleans) } : {}),
  };
}
function calendarWindow(
  declaration: DimensionFilterDeclaration,
  context: CandidateContext,
): FilterCandidatesRequest['calendarWindow'] {
  const window = declaration.candidateWindow;
  if (!window) {
    return undefined;
  }
  let anchor: string;
  if (window.anchorFact) {
    const fact = periodFact(context.displayInputs, window.anchorFact, context.filterRevision);
    if (fact.status !== 'ready') {
      throw Object.assign(new Error('月份候选锚点事实未就绪'), { code: 'DQE_QUERY_REJECTED' });
    }
    anchor = fact.latest.slice(0, 7);
  } else {
    const now = context.now ?? new Date();
    anchor = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }
  const [year, month] = anchor.split('-').map(Number);
  const end = (year * 12) + month - 1 - (window.includeCurrent ? 0 : 1);
  const start = end - window.n + 1;
  if (start < 12 || end > 119999) {
    throw Object.assign(new Error('月份窗口超出四位公历年份范围'), { code: 'DQE_QUERY_REJECTED' });
  }
  const format = (index: number): string =>
    `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
  return { granularity: 'month', from: format(start), to: format(end) };
}
export function filterCandidatesRequest(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  values: FilterValues,
  level?: string,
  context: CandidateContext = {},
): FilterCandidatesRequest {
  const window = calendarWindow(declaration, context);
  return {
    ...(declaration.candidates
      ? { sourceValues: sourceCandidateValues(declaration, declarations, values) }
      : {}),
    ...(window ? { calendarWindow: window } : {}),
    ...(declaration.candidateWindow?.anchorFact
      ? {
          permissions: {},
          values: {},
          permissionRevision: context.displayInputs?.permissionRevision,
          filterRevision: context.filterRevision,
          factRevision: canonicalizeJson(
            periodFact(
              context.displayInputs,
              declaration.candidateWindow.anchorFact,
              context.filterRevision,
            ),
          ),
        }
      : {}),
    filterId: declaration.id,
    dimension:
      declaration.hierarchy?.find((item): boolean => item.id === level)?.dimension ?? declaration.dimension,
    ...(level ? { level } : {}),
    constraints: candidateConstraints(
      candidateDependencyIds(declaration, declarations),
      candidateValues(declarations, values, context.page),
    ),
  };
}
function candidateNodeKey(value: string, level?: string): string {
  return JSON.stringify([level ?? null, value]);
}

function isValidCandidateNode(node: FilterCandidate, levels?: readonly string[]): boolean {
  if (!node || typeof node.value !== 'string' || !node.value) {
    return false;
  }
  if (typeof node.label !== 'string') {
    return false;
  }
  return !levels || (!!node.level && levels.includes(node.level));
}

function hasValidParentChain(
  start: FilterCandidate,
  nodes: ReadonlyMap<string, FilterCandidate>,
  levels?: readonly string[],
): boolean {
  const seen = new Set<string>();
  let current: FilterCandidate | undefined = start;
  while (current) {
    const id = candidateNodeKey(current.value, current.level);
    if (seen.has(id)) {
      return false;
    }
    seen.add(id);
    if (!current.parent) {
      return true;
    }
    if (!levels?.includes(current.parent.level)) {
      return false;
    }
    current = nodes.get(candidateNodeKey(current.parent.value, current.parent.level));
    if (!current) {
      return false;
    }
  }
  return true;
}

/** Validate a complete structural receipt before it can authorize a selection. */
export function validFilterCandidates(
  candidates: readonly FilterCandidate[],
  levels?: readonly string[],
): boolean {
  if (candidates.length > 10000) {
    return false;
  }
  const nodes = new Map<string, FilterCandidate>();
  for (const node of candidates) {
    if (!isValidCandidateNode(node, levels)) {
      return false;
    }
    const id = candidateNodeKey(node.value, node.level);
    if (nodes.has(id)) {
      return false;
    }
    nodes.set(id, node);
  }
  return candidates.every((node): boolean => hasValidParentChain(node, nodes, levels));
}

function sourceCandidateValues(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  values: FilterValues,
): Record<string, import('../query/filter-values').FilterValue> {
  const ids = candidateDependencyIds(declaration, declarations);
  return Object.fromEntries(
    [...values].filter(([id]): boolean => ids.has(id)).map(([id, value]): [string, FilterValue] => [id, structuredClone(value)]),
  );
}
