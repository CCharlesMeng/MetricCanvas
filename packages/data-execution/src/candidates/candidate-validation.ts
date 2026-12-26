import {
  candidateDependencies,
  canonicalizeJson,
  conditionSourceIds,
  type DisplayInputsSnapshot,
  dimensionSelectionIssue,
  type FilterDeclaration,
  filterExecutionDependencies,
  filterGroupOptions,
  hasIocRegionHeaderFilter,
  independentExclusionFilterIds,
  isIocGlobalRegionValue,
  isIocRegionFilterId,
  isUnrestrictedIocRegion,
  numberRangeIssue,
  optionalFilterGroupIds,
  overriddenFilterIds,
  type Page,
  queryFilterIds,
  rangeContextIssue,
  requiresTimeValidation,
  timeAvailabilityIssue,
  timeFilterBoundaryError,
} from '@metriccanvas/page/internal';
import {
  candidateContextKey,
  filterCandidatesRequest,
  validFilterCandidates,
} from './filter-candidates';
import type { FilterValue, FilterValues } from '../query/filter-values';
import type {
  DimensionValueCandidate,
  FilterCandidatesRequest,
  FilterCandidate,
  RuntimeDataGateway,
} from '../ports';
import { withSourceCandidateSelection } from './source-candidate-window';

interface CandidateValidatorContext {
  displayInputs?: () => DisplayInputsSnapshot | undefined;
  filterRevision?: () => number;
  now?: Date;
}

type DimensionFilter = Extract<FilterDeclaration, { type: 'dimension' }>;
interface ValidatorModel {
  page: Page;
  declarations: readonly FilterDeclaration[];
  byId: ReadonlyMap<string, FilterDeclaration>;
  localOptions: ReadonlyMap<string, readonly string[]>;
  optionalLocalIds: ReadonlySet<string>;
  exclusions: ReadonlySet<string>;
  context: CandidateValidatorContext;
}

function collectFilterIds(
  model: ValidatorModel,
  sourceId: string,
  values?: FilterValues,
): string[] {
  const ids = new Set<string>();
  for (const source of conditionSourceIds(model.page, sourceId)) {
    const definition = model.page.dataSources[source];
    if (definition?.source.type === 'query') {
      for (const id of queryFilterIds(definition.source.query, values)) {
        ids.add(id);
      }
    }
  }
  let level = [...ids];
  while (level.length > 0) {
    const next: string[] = [];
    for (const id of level) {
      const filter = model.byId.get(id);
      if (!filter) {
        continue;
      }
      for (const parent of filterExecutionDependencies(filter)) {
        if (!ids.has(parent)) {
          ids.add(parent);
          next.push(parent);
        }
      }
    }
    level = next;
  }
  const overridden = overriddenFilterIds(model.declarations, values ?? new Map());
  return [...ids].filter((id): boolean => !overridden.has(id));
}

function isDynamicDimension(
  filter: FilterDeclaration,
  localOptions: ReadonlyMap<string, readonly string[]>,
): filter is DimensionFilter {
  return filter.type === 'dimension' && !filter.options && !localOptions.has(filter.id);
}

function buildCandidateKey(
  model: ValidatorModel,
  filter: DimensionFilter,
  values: FilterValues,
): { request: FilterCandidatesRequest; key: string } {
  const selected = values.get(filter.id);
  const level =
    selected?.type === 'dimension'
      ? selected.level
      : (filter.defaultLevel ?? filter.hierarchy?.[0]?.id);
  const frozen = {
    page: model.page,
    displayInputs: model.context.displayInputs?.(),
    filterRevision: model.context.filterRevision?.(),
    now: model.context.now ?? new Date(),
  };
  const request = withSourceCandidateSelection(
    model.page ?? null,
    filter,
    values,
    filterCandidatesRequest(filter, model.declarations, values, level, frozen),
  );
  return {
    request,
    key: canonicalizeJson([
      request,
      candidateContextKey(filter, model.declarations, values, frozen),
    ]),
  };
}

function isTimeFilterValue(
  value?: FilterValue,
): value is Extract<FilterValue, { type: 'timeRange' | 'timePoint' }> {
  return value?.type === 'timeRange' || value?.type === 'timePoint';
}

function isTimeSelectionValid(
  filter: Extract<FilterDeclaration, { type: 'timeRange' | 'timePoint' }>,
  values: FilterValues,
  context: CandidateValidatorContext,
): boolean {
  const value = values.get(filter.id);
  const typeValid = !value ? !filter.required : value.type === filter.type;
  if (!typeValid) {
    return false;
  }
  if (timeAvailabilityIssue(filter, value, context.displayInputs?.(), context.filterRevision?.())) {
    return false;
  }
  if (isTimeFilterValue(value) && timeFilterBoundaryError(filter, value, context.now)) {
    return false;
  }
  return !(
    filter.type === 'timeRange' &&
    filter.display === 'modes' &&
    value?.type !== 'timeRange'
  );
}

function isNumberRangeSelectionValid(
  filter: Extract<FilterDeclaration, { type: 'numberRange' }>,
  values: FilterValues,
): boolean {
  const value = values.get(filter.id);
  if (value != null && value.type !== 'numberRange') {
    return false;
  }
  if (value?.type === 'numberRange' && numberRangeIssue(filter, value)) {
    return false;
  }
  return !rangeContextIssue(filter, values);
}

function isDimensionSelectionValid(
  filter: DimensionFilter,
  values: FilterValues,
  localOptions: ReadonlyMap<string, readonly string[]>,
  optionalLocalIds: ReadonlySet<string>,
): boolean {
  const value = values.get(filter.id);
  const local = localOptions.get(filter.id);
  if (local) {
    const isEmptyDimension = !value || (value.type === 'dimension' && value.values.length === 0);
    if (optionalLocalIds.has(filter.id) && isEmptyDimension) {
      return true;
    }
    return (
      value?.type === 'dimension' && value.values.length === 1 && local.includes(value.values[0])
    );
  }
  return !dimensionSelectionIssue(filter, value?.type === 'dimension' ? value.values : []);
}

function isSelectionValid(
  model: ValidatorModel,
  filter: FilterDeclaration,
  values: FilterValues,
): boolean {
  if (filter.type === 'timeRange' || filter.type === 'timePoint') {
    return isTimeSelectionValid(filter, values, model.context);
  }
  if (filter.type === 'numberRange') {
    return isNumberRangeSelectionValid(filter, values);
  }
  if (filter.type === 'dimension') {
    return isDimensionSelectionValid(filter, values, model.localOptions, model.optionalLocalIds);
  }
  return true;
}

function areSelectedValuesAllowed(
  filter: DimensionFilter,
  values: FilterValues,
  candidates: readonly FilterCandidate[],
): boolean {
  const selected = values.get(filter.id);
  const targetLevel =
    selected?.type === 'dimension'
      ? selected.level
      : (filter.defaultLevel ?? filter.hierarchy?.[0]?.id);
  const effective = candidates.filter(
    (item): boolean =>
      !item.disabled && (filter.treeSelection !== 'level' || item.level === targetLevel),
  );
  if (effective.length === 0) {
    return false;
  }
  if (selected?.type !== 'dimension') {
    return true;
  }
  return selected.values.every((value): boolean =>
    effective.some((item): boolean => item.value === value),
  );
}

function requiresDimensionValidation(filter: DimensionFilter): boolean {
  return (
    Boolean(filter.selection) ||
    filter.options != null ||
    filter.candidates != null ||
    filter.candidateContext != null ||
    Boolean(filter.treeSelection) ||
    filter.candidateWindow != null
  );
}

function filterRequiresValidation(
  localOptions: ReadonlyMap<string, readonly string[]>,
  filter?: FilterDeclaration,
): boolean {
  if (!filter) {
    return false;
  }
  if (localOptions.has(filter.id)) {
    return true;
  }
  if (filter.type === 'dimension') {
    return requiresDimensionValidation(filter);
  }
  if (requiresTimeValidation(filter)) {
    return true;
  }
  return (
    filter.type === 'numberRange' &&
    (filter.constraints != null || filter.units != null || filter.presets != null)
  );
}

function requiresSourceValidation(model: ValidatorModel, sourceId: string): boolean {
  return collectFilterIds(model, sourceId).some((id): boolean =>
    filterRequiresValidation(model.localOptions, model.byId.get(id)),
  );
}

function usesStructuredCandidates(dimension: DimensionFilter): boolean {
  return (
    dimension.candidates != null ||
    dimension.candidateContext != null ||
    dimension.treeSelection === 'level' ||
    dimension.candidateWindow != null
  );
}

async function fetchStructuredCandidates(
  gateway: RuntimeDataGateway,
  dimension: DimensionFilter,
  request: FilterCandidatesRequest,
  signal: AbortSignal,
): Promise<readonly FilterCandidate[]> {
  if (!gateway.fetchFilterCandidates) {
    reject();
  }
  const result = await gateway.fetchFilterCandidates(request, { signal });
  signal.throwIfAborted();
  const levels =
    dimension.treeSelection === 'level'
      ? dimension.hierarchy?.map((item): string => item.id)
      : undefined;
  if (
    result.kind !== 'values' ||
    !Array.isArray(result.candidates) ||
    !validFilterCandidates(result.candidates, levels)
  ) {
    reject();
  }
  return result.kind === 'values' ? result.candidates : [];
}

interface SelectionContext {
  values: FilterValues;
  overridden: ReadonlySet<string>;
  signal: AbortSignal;
}

async function fetchLegacyCandidates(
  page: Page,
  gateway: RuntimeDataGateway,
  dimension: DimensionFilter,
  request: FilterCandidatesRequest,
  { values, overridden, signal }: SelectionContext,
): Promise<readonly FilterCandidate[]> {
  if (!gateway.fetchDimensionValues) {
    reject();
  }
  const result = await gateway.fetchDimensionValues(request.dimension, {
    signal,
    constraints: legacyConstraints(page, dimension, values, overridden),
  });
  signal.throwIfAborted();
  if (result.kind !== 'values') {
    reject();
  }
  const candidates = [
    ...new Map(
      result.candidates.map((item): [string, DimensionValueCandidate] => [item.value, item]),
    ).values(),
  ];
  if (!validFilterCandidates(candidates)) {
    reject();
  }
  return candidates;
}

async function requestCandidateList(
  page: Page,
  gateway: RuntimeDataGateway,
  dimension: DimensionFilter,
  request: FilterCandidatesRequest,
  selection: SelectionContext,
): Promise<readonly FilterCandidate[]> {
  if (usesStructuredCandidates(dimension)) {
    return fetchStructuredCandidates(gateway, dimension, request, selection.signal);
  }
  return fetchLegacyCandidates(page, gateway, dimension, request, selection);
}

interface ValidationPass extends SelectionContext {
  done: Set<string>;
  cache: Map<string, readonly FilterCandidate[]>;
}

async function verifySingleFilter(
  id: string,
  model: ValidatorModel,
  gateway: RuntimeDataGateway,
  pass: ValidationPass,
): Promise<void> {
  const { values, signal, overridden, done, cache } = pass;
  if (done.has(id) || overridden.has(id)) {
    return;
  }
  done.add(id);
  signal.throwIfAborted();
  const filter = model.byId.get(id);
  if (!filter || !isSelectionValid(model, filter, values)) {
    reject();
  }
  for (const parent of candidateDependencies(filter)) {
    await verifySingleFilter(parent, model, gateway, pass);
  }
  if (!isDynamicDimension(filter, model.localOptions)) {
    return;
  }
  const selected = values.get(id);
  if (model.exclusions.has(id) || !needsCandidateReceipt(filter, selected)) {
    return;
  }
  const identity = buildCandidateKey(model, filter, values);
  let candidates = cache.get(identity.key);
  if (!candidates) {
    candidates = await requestCandidateList(model.page, gateway, filter, identity.request, pass);
    validateGlobalRegionNames(model.page, filter, candidates);
    cache.set(identity.key, candidates);
  }
  if (!areSelectedValuesAllowed(filter, values, candidates)) {
    reject();
  }
}

interface CandidateValidator {
  trusted: (sourceId: string, values: FilterValues) => boolean;
  verify: (
    sourceId: string,
    values: FilterValues,
    signal: AbortSignal,
    extraIds?: readonly string[],
  ) => Promise<void>;
  requires: (sourceId: string) => boolean;
}

/** Execution consumers share this fail-closed boundary, including seeded/initial receipts. */
export function createCandidateValidator(
  page: Page,
  gateway: RuntimeDataGateway,
  context: CandidateValidatorContext = {},
): CandidateValidator {
  const declarations = page.filters ?? [];
  const model: ValidatorModel = {
    page,
    declarations,
    byId: new Map(declarations.map((filter): [string, FilterDeclaration] => [filter.id, filter])),
    localOptions: filterGroupOptions(page),
    optionalLocalIds: optionalFilterGroupIds(page),
    exclusions: independentExclusionFilterIds(page),
    context,
  };
  const requires = (sourceId: string): boolean => requiresSourceValidation(model, sourceId);
  function trusted(sourceId: string, values: FilterValues): boolean {
    return collectFilterIds(model, sourceId, values).every((id): boolean => {
      const filter = model.byId.get(id);
      if (!filter || !isSelectionValid(model, filter, values)) {
        return false;
      }
      const receipt =
        filter.type === 'dimension' &&
        !model.exclusions.has(id) &&
        needsCandidateReceipt(filter, values.get(filter.id));
      return !isDynamicDimension(filter, model.localOptions) || !requires(sourceId) || !receipt;
    });
  }
  async function verify(
    sourceId: string,
    values: FilterValues,
    signal: AbortSignal,
    extraIds: readonly string[] = [],
  ): Promise<void> {
    const overridden = overriddenFilterIds(model.declarations, values);
    const done = new Set<string>();
    const cache = new Map<string, readonly FilterCandidate[]>();
    const pass: ValidationPass = {
      values,
      signal,
      overridden,
      done,
      cache,
    };
    for (const id of new Set([...collectFilterIds(model, sourceId, values), ...extraIds])) {
      await verifySingleFilter(id, model, gateway, pass);
    }
  }
  return { trusted, verify, requires };
}
function legacyConstraints(
  page: Page,
  filter: Extract<FilterDeclaration, { type: 'dimension' }>,
  values: FilterValues,
  overridden: ReadonlySet<string>,
): Record<string, string[]> {
  const parent =
    filter.dependsOn &&
    !overridden.has(filter.dependsOn) &&
    !isUnrestrictedIocRegion(page, filter.dependsOn, values.get(filter.dependsOn))
      ? values.get(filter.dependsOn)
      : undefined;
  return parent?.type === 'dimension' && parent.values.length > 0
    ? { [parent.dimension]: parent.values }
    : {};
}
function reject(): never {
  throw Object.assign(new Error('筛选条件尚未通过当前完整候选或选择规则校验'), {
    code: 'DQE_QUERY_REJECTED',
  });
}

function validateGlobalRegionNames(
  page: Page,
  filter: FilterDeclaration,
  candidates: readonly FilterCandidate[],
): void {
  if (!isIocRegionFilterId(filter.id) || !hasIocRegionHeaderFilter(page)) {
    return;
  }
  if (
    candidates.some(
      (candidate): boolean =>
        isIocGlobalRegionValue(candidate.label) && !isIocGlobalRegionValue(candidate.value),
    )
  ) {
    throw Object.assign(new Error('IOC Region 的全球节点必须归一为中文值“全球”'), {
      code: 'DQE_CONFIG_ERROR',
    });
  }
}

function needsCandidateReceipt(
  filter: Extract<FilterDeclaration, { type: 'dimension' }>,
  selected?: FilterValue,
): boolean {
  return (
    filter.candidates != null ||
    filter.candidateContext != null ||
    filter.candidateWindow != null ||
    (selected?.type === 'dimension' && selected.values.length > 0)
  );
}
