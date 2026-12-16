import { canonicalizeJson, type Page } from '@metriccanvas/page';
import type { FilterDeclaration } from '@metriccanvas/page/internal';
import {
  type DisplaySnapshot,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
} from '../../../../runtime/src';
import {
  type PendingPeriodChoice,
  resolvePendingPeriodChoice,
} from '../../filters/pending-period-mode';
import { warnRuntimeFallback } from '../../runtime-errors';
import type { RuntimeFilterState } from '../types';

export function computePeriodFactKey(snapshot: DisplaySnapshot | undefined): string {
  return canonicalizeJson([snapshot?.periods ?? {}, snapshot?.timeZone ?? null]);
}

export function collectPendingInitialFilters(
  declarations: readonly FilterDeclaration[],
  filterValues: FilterValues,
  fromURL: ReadonlyMap<string, FilterValue>,
): Set<string> {
  return new Set(
    declarations
      .filter(
        (filter): boolean | undefined =>
          (filter.type === 'timePoint' || filter.type === 'timeRange') &&
          filter.availability?.initial &&
          !filterValues.has(filter.id) &&
          !fromURL.has(filter.id),
      )
      .map((filter): string => filter.id),
  );
}

export function seedPendingInitialFilters(
  pendingInitial: Set<string>,
  filterValues: FilterValues,
  defaults: ReadonlyMap<string, FilterValue>,
): Map<string, FilterValue> {
  const seeded = new Map(filterValues);
  for (const id of pendingInitial) {
    if (filterValues.has(id)) {
      pendingInitial.delete(id);
      continue;
    }
    const value = defaults.get(id);
    if (value) {
      seeded.set(id, value);
      pendingInitial.delete(id);
    }
  }
  return seeded;
}

export function computePeriodFactDefaults(
  declarations: readonly FilterDeclaration[],
  displaySnapshot: DisplaySnapshot | undefined,
  revision: number,
  finalizationDates: ReadonlyMap<string, string> | undefined,
): Map<string, FilterValue> {
  try {
    return initialFilterValues(
      [...declarations],
      new Date(),
      displaySnapshot,
      revision,
      finalizationDates,
    );
  } catch (cause) {
    warnRuntimeFallback('PERIOD_FACTS', '刷新统计期间默认值失败，回退空默认值', cause);
    return new Map();
  }
}

export function applyPendingPeriodsToFilterState(
  state: RuntimeFilterState,
  page: Page,
  dates: ReadonlyMap<string, string>,
  chosenPendingPeriods: ReadonlyMap<string, PendingPeriodChoice>,
  initialPeriodModes: ReadonlyMap<string, unknown>,
): void {
  const pending = state.preparation();
  const now = state.clock();
  const chosen = (page.filters ?? []).flatMap((filter): never[] | readonly [readonly [string, FilterValue]] => {
    const choice = chosenPendingPeriods.get(filter.id);
    return filter.type === 'timeRange' && choice != null && pending.has(filter.id)
      ? ([[filter.id, resolvePendingPeriodChoice(filter, choice, dates, now)] as const] as const)
      : [];
  });
  if (!chosen.length) {
    return;
  }
  const result = state.commit({ type: 'applyDraft', changes: chosen });
  if (!result.ok) {
    for (const [id] of chosen) {
      if (!initialPeriodModes.has(id)) {
        state.preparing(id, false);
      }
    }
  }
}
