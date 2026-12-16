import {
  calendarDateClock,
  finalizationName,
  isPeriodSelection,
  localCalendarDate,
  resolvedFinalizationDate,
  resolvePeriodSelection,
  type FilterDeclaration,
} from '@metriccanvas/page/internal';
import type { FilterValue } from '../query/filter-values';

export function finalizationFilterValue(
  declaration: FilterDeclaration,
  now: Date,
  dates?: ReadonlyMap<string, string>,
): Extract<FilterValue, { type: 'timePoint' | 'timeRange' }> | undefined {
  const name = finalizationName(declaration);
  if (!name) {
    return undefined;
  }
  const fallback = localCalendarDate(now);
  const date = resolvedFinalizationDate(name, dates, now) ?? fallback;
  const month =
    declaration.type === 'timeRange' &&
    declaration.display === 'period' &&
    isPeriodSelection(declaration.default) &&
    declaration.default.mode === 'month';
  if (month && date.slice(0, 7) > fallback.slice(0, 7)) {
    return valueAtDate(declaration, fallback);
  }
  try {
    return valueAtDate(declaration, date);
  } catch {
    return valueAtDate(declaration, fallback);
  }
}

function valueAtDate(
  declaration: FilterDeclaration,
  date: string,
): Extract<FilterValue, { type: 'timePoint' | 'timeRange' }> | undefined {
  if (declaration.type === 'timePoint') {
    return {
      type: 'timePoint',
      granularity: declaration.granularity,
      value: declaration.granularity === 'month' ? date.slice(0, 7) : date,
    };
  }
  if (declaration.type !== 'timeRange') {
    return undefined;
  }
  if (isPeriodSelection(declaration.default)) {
    return {
      type: 'timeRange',
      ...resolvePeriodSelection(
        declaration.default,
        calendarDateClock(date),
        declaration.precision === 'month' ? 'month' : 'date',
      ),
    };
  }
  const point = declaration.precision === 'month' ? date.slice(0, 7) : date;
  return { type: 'timeRange', from: point, to: point };
}
