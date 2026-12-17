import { validateCalendarTimeRange } from '../filters/filter';
import type {
  AppliedPeriodSelection,
  PeriodMode,
  PeriodRange,
  PeriodSelection,
  TimeRangeValue,
} from '../filters/filter-types';
import { isFinalizationDefault } from './finalization-default';

export type { AppliedPeriodSelection, PeriodMode, PeriodRange, PeriodSelection };
const pad = (n: number): string => String(n).padStart(2, '0');
const yearText = (n: number): string => String(n).padStart(4, '0');

export function isPeriodSelection(value: unknown): value is PeriodSelection {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const v = value as Record<string, unknown>;
  return (
    ['year', 'quarter', 'month', 'last12Months'].includes(String(v.mode)) &&
    Object.keys(v).every((k): boolean =>
      ['mode', 'value', 'finalizationName', 'anchor'].includes(k),
    ) &&
    (v.mode === 'last12Months'
      ? v.value === undefined
      : v.value === undefined || typeof v.value === 'string') &&
    validPeriodAnchor(v)
  );
}

/** One clock and one canonical selection produce both display and query boundaries. */
export function resolvePeriodSelection(
  input: PeriodSelection,
  now: Date,
  precision: 'month' | 'date' = 'date',
): PeriodRange {
  if (!isPeriodSelection(input) || !Number.isFinite(now.getTime())) {
    throw new Error('期间选择不合法');
  }
  if (input.mode === 'last12Months') {
    return resolveLast12Months(input, now, precision);
  }
  const value = input.value ?? currentPeriodValue(input.mode, now);
  return resolveNaturalPeriod(input.mode, value, precision);
}

function resolveLast12Months(
  input: Extract<PeriodSelection, { mode: 'last12Months' }>,
  now: Date,
  precision: 'month' | 'date',
): PeriodRange {
  const range = anchoredLast12Months(input.anchor ?? currentPeriodValue('month', now), precision);
  return input.anchor || input.finalizationName
    ? range
    : { ...range, selection: { mode: 'last12Months' } };
}

function anchoredLast12Months(anchor: string, precision: 'month' | 'date'): PeriodRange {
  const [year, month] = anchor.split('-').map(Number);
  const start = (year * 12) + month - 12;
  const first = resolveNaturalPeriod(
    'month',
    `${yearText(Math.floor(start / 12))}-${pad((start % 12) + 1)}`,
    precision,
  );
  const last = resolveNaturalPeriod('month', anchor, precision);
  return { from: first.from, to: last.to, selection: { mode: 'last12Months', anchor } };
}

function currentPeriodValue(mode: 'year' | 'quarter' | 'month', now: Date): string {
  if (mode === 'year') {
    return yearText(now.getFullYear());
  }
  if (mode === 'quarter') {
    return `${yearText(now.getFullYear())}-Q${Math.floor(now.getMonth() / 3) + 1}`;
  }
  return `${yearText(now.getFullYear())}-${pad(now.getMonth() + 1)}`;
}

function resolveNaturalPeriod(
  mode: 'year' | 'quarter' | 'month',
  value: string,
  precision: 'month' | 'date',
): PeriodRange {
  const patterns = {
    year: /^(?<year>\d{4})$/,
    quarter: /^(?<year>\d{4})-Q(?<part>[1-4])$/,
    month: /^(?<year>\d{4})-(?<part>0[1-9]|1[0-2])$/,
  };
  const match = patterns[mode].exec(value);
  const year = Number(match?.groups?.year);
  if (!match?.groups || year < 1 || year > 9999) {
    throw new Error('期间选择不合法');
  }
  let start: number;
  let end: number;
  if (mode === 'year') {
    start = 1;
    end = 12;
  } else if (mode === 'quarter') {
    start = ((Number(match.groups.part) - 1) * 3) + 1;
    end = start + 2;
  } else {
    start = Number(match.groups.part);
    end = start;
  }
  const from = `${yearText(year)}-${pad(start)}`;
  const to = `${yearText(year)}-${pad(end)}`;
  return {
    from: precision === 'month' ? from : `${from}-01`,
    to: precision === 'month' ? to : `${to}-${monthLastDay(year, end)}`,
    selection: { mode, value },
  };
}

function monthLastDay(year: number, month: number): number {
  if (month !== 2) {
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
  }
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
}

/** Parameters and external range writes must exactly match the explicitly selected mode. */
export function periodSelectionFromRange(
  range: TimeRangeValue,
  mode: Exclude<PeriodMode, 'last12Months'>,
  precision: 'month' | 'date',
): AppliedPeriodSelection | undefined {
  if (validateCalendarTimeRange(range, precision).length > 0) {
    return undefined;
  }
  const year = range.from.slice(0, 4);
  const month = Number(range.from.slice(5, 7));
  let value: string;
  if (mode === 'year') {
    value = year;
  } else if (mode === 'quarter') {
    value = `${year}-Q${Math.ceil(month / 3)}`;
  } else {
    value = range.from.slice(0, 7);
  }
  const resolved = resolvePeriodSelection({ mode, value }, new Date(2026, 0, 1), precision);
  return resolved.from === range.from && resolved.to === range.to ? resolved.selection : undefined;
}

import { isEnglishLocale } from '../i18n/locale';

export function periodRangeLabel(range: TimeRangeValue, locale?: string): string {
  if (isEnglishLocale(locale)) {
    return `${range.from.slice(0, 7)}–${range.to.slice(0, 7)}`;
  }
  const month = (value: string): string => `${value.slice(2, 4)}年${Number(value.slice(5, 7))}月`;
  return `${month(range.from)}~${month(range.to)}`;
}

function validPeriodAnchor(value: Record<string, unknown>): boolean {
  if (
    value.finalizationName !== undefined &&
    (value.value !== undefined || !isFinalizationDefault(value))
  ) {
    return false;
  }
  if (value.anchor === undefined) {
    return true;
  }
  return (
    value.mode === 'last12Months' &&
    typeof value.anchor === 'string' &&
    validateCalendarTimeRange({ from: value.anchor, to: value.anchor }, 'month').length === 0
  );
}
