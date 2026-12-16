import { isValidCalendarDate } from './ajv-helpers';
import { isRecord } from './types';

const PATTERNS: Record<string, RegExp> = {
  year: /^[0-9]{4}$/,
  month: /^[0-9]{4}-?[0-9]{2}$/,
  day: /^(?:[0-9]{8}|[0-9]{4}-[0-9]{2}-[0-9]{2})$/,
};

export class TimeRangeError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, field: string) {
    super(code);
    this.name = 'TimeRangeError';
    this.code = code;
    this.path = `/${field}`;
  }
}

function formatNormalizedDigits(digits: string, granularity: string): string {
  if (granularity === 'year') {
    return digits;
  }
  if (granularity === 'month') {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}`;
  }
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
}

export function timeValue(value: unknown, granularity: unknown, field: string): string {
  if (typeof granularity !== 'string') {
    throw new TimeRangeError('TIME_GRANULARITY_UNSUPPORTED', 'granularity');
  }
  const pattern = Object.hasOwn(PATTERNS, granularity) ? PATTERNS[granularity] : undefined;
  if (!pattern) {
    throw new TimeRangeError('TIME_GRANULARITY_UNSUPPORTED', 'granularity');
  }
  if (typeof value !== 'string' || !pattern.test(value)) {
    throw new TimeRangeError('TIME_VALUE_PRECISION_INVALID', field);
  }
  const digits = value.replaceAll('-', '');
  const year = Number(digits.slice(0, 4));
  const month = granularity !== 'year' ? Number(digits.slice(4, 6)) : 1;
  const day = granularity === 'day' ? Number(digits.slice(6, 8)) : 1;
  if (!isValidCalendarDate(year, month, day)) {
    throw new TimeRangeError('TIME_VALUE_CALENDAR_INVALID', field);
  }
  return formatNormalizedDigits(digits, granularity);
}

export function normalizeTime(value: Record<string, unknown>): Record<string, unknown> {
  const granularity = value.granularity === 'M' ? 'month' : value.granularity;
  const start = timeValue(value.start, granularity, 'start');
  const end = timeValue(value.end, granularity, 'end');
  if (start > end) {
    throw new TimeRangeError('TIME_RANGE_REVERSED', 'end');
  }
  return { ...value, granularity, start, end };
}

export function timeIssue(value: unknown, path: string): { code: string; path: string } | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isRecord(value)) {
    return null;
  }
  try {
    normalizeTime(value);
  } catch (error) {
    if (error instanceof TimeRangeError) {
      return { code: error.code, path: `${path}${error.path}` };
    }
    throw error;
  }
  return null;
}
