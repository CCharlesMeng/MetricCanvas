import {
  daysInGregorianMonth,
  validateCalendarTimeRange,
  validateTimePointValue,
} from '../filters/filter';
import type { FilterDeclaration } from '../filters/filter-types';
import { isEnglishLocale, normalizeLocale } from '../i18n/locale';
import type {
  DataPeriodFact,
  DisplayInputsSnapshot,
  DisplayInputsSource,
} from '../condition-types';

export type { DataPeriodFact, DisplayInputsSnapshot, DisplayInputsSource };
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasValidSnapshotMeta(snapshot: DisplayInputsSnapshot): boolean {
  if (!isNonEmptyString(snapshot.permissionRevision) || !isNonEmptyString(snapshot.timeZone)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: snapshot.timeZone });
    return true;
  } catch {
    return false;
  }
}

function hasValidFactBounds(fact: Extract<DataPeriodFact, { status: 'ready' }>): boolean {
  if (!['month', 'date'].includes(fact.granularity) || typeof fact.latest !== 'string') {
    return false;
  }
  if (validateTimePointValue(fact.latest, fact.granularity)) {
    return false;
  }
  if (fact.latestComplete === undefined) {
    return true;
  }
  if (typeof fact.latestComplete !== 'string') {
    return false;
  }
  return (
    !validateTimePointValue(fact.latestComplete, fact.granularity) &&
    fact.latestComplete <= fact.latest
  );
}

function hasValidMissingRanges(fact: Extract<DataPeriodFact, { status: 'ready' }>): boolean {
  if (fact.missingRanges === undefined) {
    return true;
  }
  if (!Array.isArray(fact.missingRanges)) {
    return false;
  }
  return fact.missingRanges.every(
    (range): boolean =>
      range &&
      typeof range.from === 'string' &&
      typeof range.to === 'string' &&
      validateCalendarTimeRange(range, fact.granularity).length === 0,
  );
}

function isValidFactTimestamp(stamp: unknown): boolean {
  if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(stamp)) {
    return false;
  }
  return !validateTimePointValue(stamp.slice(0, 10), 'date') && Number.isFinite(Date.parse(stamp));
}

function hasValidFactTimestamps(fact: Extract<DataPeriodFact, { status: 'ready' }>): boolean {
  for (const stamp of [fact.refreshedAt, fact.generatedAt]) {
    if (stamp === undefined) {
      continue;
    }
    if (!isValidFactTimestamp(stamp)) {
      return false;
    }
  }
  return true;
}

export function periodFact(
  snapshot: Partial<Record<'value', DisplayInputsSnapshot>>['value'],
  id: string,
  revision?: number,
): DataPeriodFact {
  const fact = snapshot?.periods?.[id];
  if (!snapshot || !fact) {
    return { status: 'unavailable' };
  }
  if (!hasValidSnapshotMeta(snapshot)) {
    return { status: 'error' };
  }
  if (fact.filterRevision !== undefined && fact.filterRevision !== revision) {
    return { status: 'loading' };
  }
  if (fact.status !== 'ready') {
    return ['loading', 'empty', 'unavailable', 'error'].includes(fact.status)
      ? fact
      : { status: 'error' };
  }
  if (!hasValidFactBounds(fact) || !hasValidMissingRanges(fact) || !hasValidFactTimestamps(fact)) {
    return { status: 'error' };
  }
  return fact;
}
export function calendarEndpoint(value: string, end = false): string {
  if (/^\d{4}-\d\d$/.test(value)) {
    const [year, month] = value.split('-').map(Number);
    return `${value}-${end ? String(daysInGregorianMonth(year, month)).padStart(2, '0') : '01'}`;
  }
  return value.slice(0, 10);
}
interface TimeSelectionValue {
  type: string;
  value?: unknown;
  from?: unknown;
  to?: unknown;
}

function extractBoundaryEndpoint(edge: 'from' | 'to', value?: TimeSelectionValue): string | undefined {
  if (value?.type === 'timePoint') {
    return typeof value.value === 'string' ? value.value : undefined;
  }
  const bound = edge === 'from' ? value?.from : value?.to;
  return typeof bound === 'string' ? bound : undefined;
}

function hasBlockedMissingRange(
  availability: NonNullable<
    Extract<FilterDeclaration, { type: 'timePoint' | 'timeRange' }>['availability']
  >,
  fact: Extract<DataPeriodFact, { status: 'ready' }>,
  from?: string,
  to?: string,
): boolean {
  if (!availability.blockMissing || !from || !to) {
    return false;
  }
  return (fact.missingRanges ?? []).some(
    (range): boolean =>
      calendarEndpoint(from) <= calendarEndpoint(range.to, true) &&
      calendarEndpoint(to, true) >= calendarEndpoint(range.from),
  );
}

function availabilityFactIssue(
  declaration: Extract<FilterDeclaration, { type: 'timePoint' | 'timeRange' }>,
  from?: string,
  to?: string,
  snapshot?: DisplayInputsSnapshot,
  revision?: number,
): string | undefined {
  const availability = declaration.availability;
  if (!availability) {
    return undefined;
  }
  const fact = periodFact(snapshot, availability.fact, revision);
  if (fact.status !== 'ready') {
    return `期间事实${fact.status === 'loading' ? '等待输入' : '不可用'}`;
  }
  const maximum = fact[availability.max];
  if (!maximum) {
    return '完成期间事实未提供';
  }
  if (to && calendarEndpoint(to, true) > calendarEndpoint(maximum, true)) {
    return '期间超过可信数据上限';
  }
  if (hasBlockedMissingRange(availability, fact, from, to)) {
    return '所选期间包含显式禁选缺数区间';
  }
  return undefined;
}

export function timeAvailabilityIssue(
  declaration: FilterDeclaration,
  value?: TimeSelectionValue,
  snapshot?: DisplayInputsSnapshot,
  revision?: number,
): string | undefined {
  if (declaration.type !== 'timePoint' && declaration.type !== 'timeRange') {
    return undefined;
  }
  const from = extractBoundaryEndpoint('from', value);
  const to = extractBoundaryEndpoint('to', value);
  const factIssue = availabilityFactIssue(declaration, from, to, snapshot, revision);
  if (factIssue) {
    return factIssue;
  }
  if (from && declaration.min && staticEndpoint(from) < staticEndpoint(declaration.min)) {
    return '期间早于声明下限';
  }
  if (to && declaration.max && staticEndpoint(to, true) > staticEndpoint(declaration.max, true)) {
    return '期间晚于声明上限';
  }
  if (
    from &&
    to &&
    declaration.blockedRanges?.some(
      (range): boolean =>
        staticEndpoint(from) <= staticEndpoint(range.to, true) &&
        staticEndpoint(to, true) >= staticEndpoint(range.from),
    )
  ) {
    return '所选期间包含禁选区间';
  }
  return undefined;
}
export function availabilityInitial(
  declaration: FilterDeclaration,
  snapshot?: DisplayInputsSnapshot,
  revision?: number,
): string | undefined {
  if (
    (declaration.type !== 'timePoint' && declaration.type !== 'timeRange') ||
    !declaration.availability?.initial
  ) {
    return undefined;
  }
  const fact = periodFact(snapshot, declaration.availability.fact, revision);
  if (fact.status !== 'ready') {
    return undefined;
  }
  return fact[declaration.availability.initial];
}
export function formatPeriodFact(
  snapshot: Partial<Record<'value', DisplayInputsSnapshot>>['value'],
  id: string,
  part: 'latest' | 'latestComplete' | 'refreshedAt' | 'generatedAt',
  revision?: number,
  locale?: string,
): string | undefined {
  const fact = periodFact(snapshot, id, revision);
  if (fact.status !== 'ready') {
    if (isEnglishLocale(locale)) {
      if (fact.status === 'loading') {
        return 'Loading period facts';
      }
      return fact.status === 'empty' ? 'No period data' : 'Period facts unavailable';
    }
    if (fact.status === 'loading') {
      return '等待期间事实';
    }
    return fact.status === 'empty' ? '暂无期间数据' : '期间事实不可用';
  }
  const value = fact[part];
  if (!value) {
    return undefined;
  }
  if (part === 'latest' || part === 'latestComplete') {
    return value;
  }
  return new Intl.DateTimeFormat(normalizeLocale(locale), {
    timeZone: snapshot?.timeZone,
    dateStyle: 'medium',
    timeStyle: 'medium',
    hour12: false,
  }).format(new Date(value));
}

function staticEndpoint(value: string, end = false): string {
  if (value.includes('T')) {
    return value;
  }
  return calendarEndpoint(value, end) + (end ? 'T23:59:59.999' : 'T00:00');
}
