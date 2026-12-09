import { isEnglishUiLocale } from '../../shared/locale';
import { formatUiTemplate, uiMessages } from '../../shared/messages';

export type CalendarPrecision = 'month' | 'date' | 'year' | 'quarter';
export interface CalendarView { year: number; month: number }
export interface CalendarCell { value: string; label: number; adjacent: 'pre-month' | 'next-month' | null }
const pad = (value: number) => String(value).padStart(2, '0');

/** Calendar values are business dates, never UTC instants. */
export function calendarValue(date: Date, precision: CalendarPrecision): string {
  const year = String(date.getFullYear()).padStart(4,'0');
  if (precision === 'year') return year;
  if (precision === 'quarter') return `${year}-Q${Math.floor(date.getMonth()/3)+1}`;
  const month = `${year}-${pad(date.getMonth() + 1)}`;
  return precision === 'month' ? month : `${month}-${pad(date.getDate())}`;
}
export function validCalendarValue(value: string, precision: CalendarPrecision): boolean {
  return calendarValueError(value, precision, 'from') === undefined;
}
export function calendarView(value: string, today = new Date()): CalendarView {
  return { year: Number(value.slice(0, 4)) || today.getFullYear(), month: (value.includes('-Q') ? (Number(value.slice(6))-1)*3+1 : Number(value.slice(5, 7))) || today.getMonth() + 1 };
}
export function shiftCalendar(view: CalendarView, months: number): CalendarView {
  const index = view.year * 12 + view.month - 1 + months;
  return { year: Math.floor(index / 12), month: ((index % 12) + 12) % 12 + 1 };
}
function localDate(year: number, month: number, day: number): Date {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(12, 0, 0, 0);
  return date;
}
export function calendarDays(view: CalendarView): CalendarCell[][] {
  const weekday = localDate(view.year, view.month, 1).getDay();
  // Tiny includes the previous week's Sunday when the month begins on Sunday.
  const offset = weekday || 7;
  return Array.from({ length: 6 }, (_, row) => Array.from({ length: 7 }, (_, col) => {
    const date = localDate(view.year, view.month, row * 7 + col + 1 - offset);
    const value = calendarValue(date, 'date');
    const viewMonth = `${view.year}-${pad(view.month)}`;
    return { value, label: date.getDate(), adjacent: value.slice(0, 7) < viewMonth ? 'pre-month' : value.slice(0, 7) > viewMonth ? 'next-month' : null };
  }));
}
export function calendarMonths(year: number): CalendarCell[][] {
  return Array.from({ length: 3 }, (_, row) => Array.from({ length: 4 }, (_, col) => {
    const month = row * 4 + col + 1;
    return { value: `${String(year).padStart(4, '0')}-${pad(month)}`, label: month, adjacent: null };
  }));
}
export function calendarQuarters(year: number): CalendarCell[][] {
  return [[1,2],[3,4]].map(row => row.map(q => ({value:`${String(year).padStart(4,'0')}-Q${q}`,label:q,adjacent:null})));
}
export function calendarDisplayValue(value: string, precision: CalendarPrecision, locale?: string): string {
  if (!value) return '';
  if (isEnglishUiLocale(locale)) {
    return precision === 'quarter' ? value.replace('-Q', ' Q') : value;
  }
  const suffix = uiMessages(locale).yearSuffix;
  return precision === 'year' ? `${value}${suffix}` : precision === 'quarter' ? value.replace('-Q', `${suffix} Q`) : value;
}
export function calendarInputValue(value: string, precision: CalendarPrecision): string {
  return precision === 'year'
    ? value.replace(/\s*\u5e74\s*$/, '').trim()
    : precision === 'quarter'
      ? value.replace(/(?:\s*\u5e74\s*|\s+)Q/, '-Q').trim()
      : value;
}
export function moveCalendarValue(value: string, precision: CalendarPrecision, amount: number): string {
  const view = calendarView(value);
  return calendarValue(localDate(view.year + (precision === 'year' ? amount : 0), view.month + (precision === 'quarter' ? amount*3 : precision === 'month' ? amount : 0), precision === 'date' ? Number(value.slice(8)) + amount : 1), precision);
}
export function calendarDraft(from: string, to: string, precision: CalendarPrecision, range: boolean, required: boolean, min?: string, max?: string, locale?: string):
  { ok: true; value: { from: string; to: string } | null } | { ok: false; error: string } {
  const ui = uiMessages(locale);
  if (!from && (!range || !to)) return required ? { ok: false, error: ui.pleaseSelectDate } : { ok: true, value: null };
  if (range && (!from || !to)) return { ok: false, error: ui.pleaseCompleteRange };
  const value = { from, to: range ? to : from };
  const error = calendarValueError(from, precision, 'from', locale) ?? calendarValueError(value.to, precision, 'to', locale) ?? (from > value.to ? ui.rangeOrderInvalid : undefined)
    ?? (min !== undefined && from < min ? formatUiTemplate(ui.dateNotBefore, min) : undefined)
    ?? (max !== undefined && value.to > max ? formatUiTemplate(ui.dateNotAfter, max) : undefined);
  return error ? { ok: false, error } : { ok: true, value };
}

/** Strict neutral Gregorian date validation, independent of Page Metadata. */
function calendarValueError(value: string, precision: CalendarPrecision, field: 'from' | 'to', locale?: string): string | undefined {
  const ui = uiMessages(locale);
  if (precision === 'year' || precision === 'quarter') {
    const match = (precision === 'year' ? /^(\d{4})$/ : /^(\d{4})-Q([1-4])$/).exec(value);
    return match && Number(match[1]) >= 1 && Number(match[1]) <= 9999
      ? undefined
      : formatUiTemplate(ui.invalidDateFormat, field, precision === 'year' ? 'YYYY' : 'YYYY-Q1…Q4');
  }
  const match = (precision === 'month' ? /^(\d{4})-(\d{2})$/ : /^(\d{4})-(\d{2})-(\d{2})$/).exec(value);
  if (!match) return formatUiTemplate(ui.invalidDateFormat, field, precision === 'month' ? 'YYYY-MM' : 'YYYY-MM-DD');
  const year = Number(match[1]), month = Number(match[2]), day = precision === 'month' ? 1 : Number(match[3]);
  const days = month === 2 ? (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days) return formatUiTemplate(ui.invalidGregorianDate, field);
  return undefined;
}

/** Whole natural periods are checked, including blocked dates inside a range. */
export function calendarSpan(value:string,precision:CalendarPrecision):{from:string;to:string} {
 const year=Number(value.slice(0,4));
 if(precision==='date')return {from:value,to:value};
 const first=precision==='year'?1:precision==='quarter'?(Number(value.slice(-1))-1)*3+1:Number(value.slice(5,7));
 const last=precision==='year'?12:precision==='quarter'?first+2:first;
 const days=last===2?(year%4===0&&(year%100!==0||year%400===0)?29:28):[4,6,9,11].includes(last)?30:31;
 return {from:`${value.slice(0,4)}-${pad(first)}-01`,to:`${value.slice(0,4)}-${pad(last)}-${days}`};
}
export function calendarExclusion(value:{from:string;to:string},precision:CalendarPrecision,blocked:readonly {from:string;to:string}[]):boolean {
 const from=calendarSpan(value.from,precision).from,to=calendarSpan(value.to,precision).to;
 return blocked.some(range=>from<=calendarSpan(range.to,range.to.length===7?'month':'date').to&&to>=calendarSpan(range.from,range.from.length===7?'month':'date').from);
}

export function calendarBound(value:string,precision:CalendarPrecision,end=false):string {
 const source:CalendarPrecision=value.length===4?'year':value.includes('-Q')?'quarter':value.length===7?'month':'date';
 const span=calendarSpan(value,source),day=end?span.to:span.from;
 return precision==='date'?day:precision==='month'?day.slice(0,7):precision==='year'?day.slice(0,4):`${day.slice(0,4)}-Q${Math.ceil(Number(day.slice(5,7))/3)}`;
}
