import {
  availabilityInitial,
  finalizationMonthIssue,
  finalizationName,
  isPeriodSelection,
  monthFinalizationName,
  rollingFinalizationName,
  supportsNativePreparation,
  type Page,
  type DisplayInputsSnapshot,
  type FilterDeclaration,
  type PeriodMode,
} from '@metriccanvas/page/internal';
import type { RuntimeDataGateway } from '../ports';
import {
  initialFilterValues,
  type FilterValue,
  type FilterValues,
  type TimeRangeFilterValue,
} from '../query/filter-values';
import { lookupFinalizationDates } from './finalization';

interface FinalizationPreparation {
  immediate: Map<string, FilterValue>;
  deferred: Map<string, TimeRangeFilterValue>;
  pending: Set<string>;
  periodModes: Map<string, PeriodMode>;
  unresolved: Set<string>;
  initialDates: () => Promise<undefined> | Promise<ReadonlyMap<string, string>>;
  resolve: () => Promise<ReadonlyMap<string, string>>;
  values: (
    dates: ReadonlyMap<string, string>,
    pendingIds?: ReadonlySet<string>,
  ) => Map<string, FilterValue>;
}

/** Keep month inputs out of the applied state until their finalization limit is known. */
export function createFinalizationPreparation(
  page: Page,
  gateway: RuntimeDataGateway,
  explicit: FilterValues,
  now: Date,
  signal: AbortSignal,
  displayInputs?: DisplayInputsSnapshot,
  rollingInputs: ReadonlySet<string> = new Set(),
): FinalizationPreparation {
  const nativePreparation = supportsNativePreparation(page);
  const configured = !!gateway.finalizationSource;
  const asynchronous = nativePreparation && configured;
  const declarations = page.filters ?? [];
  const immediate = new Map(explicit);
  const deferred = configured
    ? deferMonthInputs(declarations, immediate)
    : new Map<string, TimeRangeFilterValue>();
  const filters = declarations
    .filter(
      (filter): boolean =>
        !!finalizationName(filter) &&
        !immediate.has(filter.id) &&
        !availabilityInitial(filter, displayInputs, 0),
    )
    .map((filter): FilterDeclaration => (rollingInputs.has(filter.id) ? rollingDefault(filter) : filter));
  const unresolved = new Set(filters.map((filter): string => filter.id));
  const pending = new Set(asynchronous ? unresolved : []);
  const periodModes = pendingPeriodModes(filters, pending, deferred);
  const lookupFilters = nativePreparation
    ? declarations.filter(
        (filter): boolean | ReturnType<typeof rollingFinalizationName> =>
          unresolved.has(filter.id) ||
          rollingFinalizationName(filter) ||
          monthFinalizationName(filter),
      )
    : declarations;
  let request: Promise<ReadonlyMap<string, string>> | undefined;
  function resolve(): Promise<ReadonlyMap<string, string>> {
    request ??= lookupFinalizationDates({ ...page, filters: lookupFilters }, gateway, signal);
    return request;
  }
  function values(
    dates: ReadonlyMap<string, string>,
    pendingIds: ReadonlySet<string> = unresolved,
  ): Map<string, FilterValue> {
    const pendingFilters = filters.filter((filter): boolean => pendingIds.has(filter.id));
    const restored = new Map<string, FilterValue>();
    for (const filter of pendingFilters) {
      const input = deferred.get(filter.id);
      if (input != null && !finalizationMonthIssue(filter, input.selection, dates, now)) {
        restored.set(filter.id, input);
      }
    }
    const defaults = initialFilterValues(
      pendingFilters.filter((filter): boolean => !restored.has(filter.id)),
      now,
      displayInputs,
      0,
      dates,
    );
    return new Map([...defaults, ...restored]);
  }
  return {
    immediate,
    deferred,
    pending,
    periodModes,
    unresolved,
    initialDates: (): ReturnType<FinalizationPreparation['initialDates']> => (asynchronous ? Promise.resolve(undefined) : resolve()),
    resolve,
    values,
  };
}

function deferMonthInputs(
  declarations: readonly FilterDeclaration[],
  immediate: Map<string, FilterValue>,
): Map<string, TimeRangeFilterValue> {
  const deferred = new Map<string, TimeRangeFilterValue>();
  for (const filter of declarations) {
    const value = immediate.get(filter.id);
    if (
      value?.type !== 'timeRange' ||
      !finalizationMonthIssue(filter, value.selection, undefined)
    ) {
      continue;
    }
    deferred.set(filter.id, value);
    immediate.delete(filter.id);
  }
  return deferred;
}

function rollingDefault(filter: FilterDeclaration): FilterDeclaration {
  const name = rollingFinalizationName(filter);
  if (filter.type !== 'timeRange' || !name) {
    return filter;
  }
  return { ...filter, default: { mode: 'last12Months', finalizationName: name } };
}

function pendingPeriodModes(
  filters: readonly FilterDeclaration[],
  pending: ReadonlySet<string>,
  deferred: ReadonlyMap<string, TimeRangeFilterValue>,
): Map<string, PeriodMode> {
  const modes = new Map<string, PeriodMode>();
  for (const filter of filters) {
    if (filter.type !== 'timeRange' || filter.display !== 'period' || !pending.has(filter.id)) {
      continue;
    }
    const mode =
      deferred.get(filter.id)?.selection?.mode ??
      (isPeriodSelection(filter.default) ? filter.default.mode : undefined);
    if (mode) {
      modes.set(filter.id, mode);
    }
  }
  return modes;
}
