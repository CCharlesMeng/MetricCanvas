import { isEnglishUiLocale } from '../../shared/locale';
import { formatUiTemplate, uiMessages } from '../../shared/messages';

export type CalendarPrecision = 'month' | 'date' | 'year' | 'quarter';
export interface CalendarView {
  year: number;
  month: number;
}
export interface CalendarCell {
  value: string;
  label: number;
  adjacent: 'pre-month' | 'next-month' | null;
}
const pad = (value: number): string => String(value).padStart(2, '0');

/** Calendar values are business dates, never UTC instants. */
export function calendarValue(date: Date, precision: CalendarPrecision): string {
  const year = String(date.getFullYear()).padStart(4, '0');
  if (precision === 'year') {
    return year;
  }
  if (precision === 'quarter') {
    return `${year}-Q${Math.floor(date.getMonth() / 3) + 1}`;
  }
  const month = `${year}-${pad(date.getMonth() + 1)}`;
  return precision === 'month' ? month : `${month}-${pad(date.getDate())}`;
}
export function validCalendarValue(value: string, precision: CalendarPrecision): boolean {
  return calendarValueError(value, precision, 'from') === undefined;
}
export function calendarView(value: string, today = new Date()): CalendarView {
  return {
    year: Number(value.slice(0, 4)) || today.getFullYear(),
    month:
      (value.includes('-Q') ? ((Number(value.slice(6)) - 1) * 3) + 1 : Number(value.slice(5, 7))) ||
      today.getMonth() + 1,
  };
}
export function shiftCalendar(view: CalendarView, months: number): CalendarView {
  const index = (view.year * 12) + view.month - 1 + months;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}
function localDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return date;
}
function adjacentMonth(valueMonth: string, viewMonth: string): 'pre-month' | 'next-month' | null {
  if (valueMonth < viewMonth) {
    return 'pre-month';
  }
  if (valueMonth > viewMonth) {
    return 'next-month';
  }
  return null;
}
function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}
function inferCalendarPrecision(value: string): CalendarPrecision {
  if (value.length === 4) {
    return 'year';
  }
  if (value.includes('-Q')) {
    return 'quarter';
  }
  return value.length === 7 ? 'month' : 'date';
}
export function calendarDays(view: CalendarView): CalendarCell[][] {
  const weekday = localDate(view.year, view.month, 1).getDay();
  // Tiny includes the previous week's Sunday when the month begins on Sunday.
  const offset = weekday || 7;
  const viewMonth = `${view.year}-${pad(view.month)}`;
  return Array.from({ length: 6 }, (_row, row): CalendarCell[] =>
    Array.from({ length: 7 }, (_col, col): CalendarCell => {
      const date = localDate(view.year, view.month, (row * 7) + col + 1 - offset);
      const value = calendarValue(date, 'date');
      return {
        value,
        label: date.getDate(),
        adjacent: adjacentMonth(value.slice(0, 7), viewMonth),
      };
    }),
  );
}
export function calendarMonths(year: number): CalendarCell[][] {
  return Array.from({ length: 3 }, (_row, row): CalendarCell[] =>
    Array.from({ length: 4 }, (_col, col): CalendarCell => {
      const month = (row * 4) + col + 1;
      return {
        value: `${String(year).padStart(4, '0')}-${pad(month)}`,
        label: month,
        adjacent: null,
      };
    }),
  );
}
export function calendarQuarters(year: number): CalendarCell[][] {
  return [
    [1, 2],
    [3, 4],
  ].map((row): CalendarCell[] =>
    row.map(
      (q): CalendarCell => ({
        value: `${String(year).padStart(4, '0')}-Q${q}`,
        label: q,
        adjacent: null,
      }),
    ),
  );
}
export function calendarDisplayValue(
  value: string,
  precision: CalendarPrecision,
  locale?: string,
): string {
  if (!value) {
    return '';
  }
  if (isEnglishUiLocale(locale)) {
    return precision === 'quarter' ? value.replace('-Q', ' Q') : value;
  }
  const suffix = uiMessages(locale).yearSuffix;
  if (precision === 'year') {
    return `${value}${suffix}`;
  }
  if (precision === 'quarter') {
    return value.replace('-Q', `${suffix} Q`);
  }
  return value;
}
export function calendarInputValue(value: string, precision: CalendarPrecision): string {
  if (precision === 'year') {
    return value.replace(/\s*\u5e74\s*$/, '').trim();
  }
  if (precision === 'quarter') {
    return value.replace(/(?:\s*\u5e74\s*|\s+)Q/, '-Q').trim();
  }
  return value;
}
function monthStep(precision: CalendarPrecision, amount: number): number {
  if (precision === 'quarter') {
    return amount * 3;
  }
  if (precision === 'month') {
    return amount;
  }
  return 0;
}

export function moveCalendarValue(
  value: string,
  precision: CalendarPrecision,
  amount: number,
): string {
  const view = calendarView(value);
  const yearDelta = precision === 'year' ? amount : 0;
  const monthDelta = monthStep(precision, amount);
  const day = precision === 'date' ? Number(value.slice(8)) + amount : 1;
  return calendarValue(localDate(view.year + yearDelta, view.month + monthDelta, day), precision);
}
export function calendarDraft(
  from: string,
  to: string,
  {
    precision,
    range,
    required,
    min,
    max,
    locale,
  }: {
    precision: CalendarPrecision;
    range: boolean;
    required: boolean;
    min?: string;
    max?: string;
    locale?: string;
  },
): { ok: true; value: { from: string; to: string } | null } | { ok: false; error: string } {
  const ui = uiMessages(locale);
  if (!from && (!range || !to)) {
    return required ? { ok: false, error: ui.pleaseSelectDate } : { ok: true, value: null };
  }
  if (range && (!from || !to)) {
    return { ok: false, error: ui.pleaseCompleteRange };
  }
  const value = { from, to: range ? to : from };
  const error =
    calendarValueError(from, precision, 'from', locale) ??
    calendarValueError(value.to, precision, 'to', locale) ??
    calendarRangeError(value, ui, min, max);
  return error ? { ok: false, error } : { ok: true, value };
}

function calendarRangeError(
  value: { from: string; to: string },
  ui: ReturnType<typeof uiMessages>,
  min?: string,
  max?: string,
): string | undefined {
  if (value.from > value.to) {
    return ui.rangeOrderInvalid;
  }
  if (min !== undefined && value.from < min) {
    return formatUiTemplate(ui.dateNotBefore, min);
  }
  if (max !== undefined && value.to > max) {
    return formatUiTemplate(ui.dateNotAfter, max);
  }
  return undefined;
}

function validYearOrQuarter(value: string, precision: 'year' | 'quarter'): boolean {
  const pattern = precision === 'year' ? /^(?<year>\d{4})$/ : /^(?<year>\d{4})-Q[1-4]$/;
  const year = Number(pattern.exec(value)?.groups?.year);
  return year >= 1 && year <= 9999;
}

function isValidGregorianParts(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12) {
    return false;
  }
  return day >= 1 && day <= daysInMonth(year, month);
}

/** Strict neutral Gregorian date validation, independent of Page Metadata. */
function calendarValueError(
  value: string,
  precision: CalendarPrecision,
  field: 'from' | 'to',
  locale?: string,
): string | undefined {
  const ui = uiMessages(locale);
  if (precision === 'year' || precision === 'quarter') {
    if (validYearOrQuarter(value, precision)) {
      return undefined;
    }
    const expectedPattern = precision === 'year' ? 'YYYY' : 'YYYY-Q1…Q4';
    return formatUiTemplate(ui.invalidDateFormat, field, expectedPattern);
  }
  const pattern =
    precision === 'month'
      ? /^(?<year>\d{4})-(?<month>\d{2})$/
      : /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/;
  const match = pattern.exec(value)?.groups;
  if (!match) {
    return formatUiTemplate(
      ui.invalidDateFormat,
      field,
      precision === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD',
    );
  }
  const year = Number(match.year);
  const month = Number(match.month);
  const day = precision === 'month' ? 1 : Number(match.day);
  if (!isValidGregorianParts(year, month, day)) {
    return formatUiTemplate(ui.invalidGregorianDate, field);
  }
  return undefined;
}

function monthBounds(
  value: string,
  precision: CalendarPrecision,
): { first: number; last: number } {
  if (precision === 'year') {
    return { first: 1, last: 12 };
  }
  if (precision === 'quarter') {
    const first = ((Number(value.slice(-1)) - 1) * 3) + 1;
    return { first, last: first + 2 };
  }
  const month = Number(value.slice(5, 7));
  return { first: month, last: month };
}

/** Whole natural periods are checked, including blocked dates inside a range. */
export function calendarSpan(
  value: string,
  precision: CalendarPrecision,
): { from: string; to: string } {
  const year = Number(value.slice(0, 4));
  if (precision === 'date') {
    return { from: value, to: value };
  }
  const { first, last } = monthBounds(value, precision);
  const days = daysInMonth(year, last);
  return {
    from: `${value.slice(0, 4)}-${pad(first)}-01`,
    to: `${value.slice(0, 4)}-${pad(last)}-${days}`,
  };
}
export function calendarExclusion(
  value: { from: string; to: string },
  precision: CalendarPrecision,
  blocked: ReadonlyArray<{ from: string; to: string }>,
): boolean {
  const from = calendarSpan(value.from, precision).from;
  const to = calendarSpan(value.to, precision).to;
  return blocked.some((range): boolean => {
    const rangeTo = calendarSpan(range.to, range.to.length === 7 ? 'month' : 'date').to;
    const rangeFrom = calendarSpan(range.from, range.from.length === 7 ? 'month' : 'date').from;
    return from <= rangeTo && to >= rangeFrom;
  });
}

export function calendarBound(value: string, precision: CalendarPrecision, end = false): string {
  const source = inferCalendarPrecision(value);
  const span = calendarSpan(value, source);
  const day = end ? span.to : span.from;
  if (precision === 'date') {
    return day;
  }
  if (precision === 'month') {
    return day.slice(0, 7);
  }
  if (precision === 'year') {
    return day.slice(0, 4);
  }
  return `${day.slice(0, 4)}-Q${Math.ceil(Number(day.slice(5, 7)) / 3)}`;
}
