import { copyRowFallbacks } from '@metriccanvas/page/internal';
import type { DataRow, TimeFillOperator } from '@metriccanvas/page/internal';
import { ComputationError } from './error';

export interface ComputationContext {
  /** 同一页面会话的日历锚点，不在算子中读取时钟。 */
  currentYear: number;
  modes: ReadonlyMap<string, readonly string[]>;
  ranges: ReadonlyMap<string, { from: string; to: string }>;
}

interface PeriodGroup {
  keys: DataRow;
  periods: Map<number, DataRow>;
}

function isValidCalendarDate(
  date: Date,
  year: number,
  monthNumber: number,
  day: number,
): boolean {
  if (year < 1 || date.getUTCFullYear() !== year) {
    return false;
  }
  return date.getUTCMonth() === monthNumber - 1 && date.getUTCDate() === day;
}

function isValidGroupKeyScalar(value: unknown): value is string | number | boolean {
  if (typeof value === 'string' || typeof value === 'boolean') {
    return true;
  }
  return typeof value === 'number' && Number.isFinite(value);
}

function periodIndex(operator: TimeFillOperator, value: unknown): number {
  const month = operator.granularity === 'month';

  if (typeof value !== 'string') {
    throw new ComputationError('补齐时间字段必须是规范日期字符串');
  }
  let pattern: RegExp;
  if (operator.format === 'compact') {
    pattern = month
      ? /^(?<year>\d{4})(?<month>\d{2})$/
      : /^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})$/;
  } else {
    pattern = month
      ? /^(?<year>\d{4})-(?<month>\d{2})$/
      : /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/;
  }
  const parts = pattern.exec(value)?.groups;
  if (!parts) {
    throw new ComputationError('补齐时间字段格式不合法');
  }
  const year = Number(parts.year);
  const monthNumber = Number(parts.month);
  const day = Number(parts.day ?? 1);
  const date = new Date(0);
  date.setUTCFullYear(year, monthNumber - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  if (!isValidCalendarDate(date, year, monthNumber, day)) {
    throw new ComputationError('补齐时间字段包含非法日历日期');
  }
  return month ? (year * 12) + monthNumber - 1 : date.getTime() / 86400000;
}

function formatPeriod(index: number, operator: TimeFillOperator): string {
  const month = operator.granularity === 'month';
  const date = month ? undefined : new Date(index * 86400000);
  const year = date ? date.getUTCFullYear() : Math.floor(index / 12);
  const monthNumber = date ? date.getUTCMonth() + 1 : (index % 12) + 1;
  const separator = operator.format === 'iso' ? '-' : '';
  const parts = [String(year).padStart(4, '0'), String(monthNumber).padStart(2, '0')];
  if (date) {
    parts.push(String(date.getUTCDate()).padStart(2, '0'));
  }
  return parts.join(separator);
}

function periodBounds(
  operator: TimeFillOperator,
  context?: ComputationContext,
): { from: number; to: number } {
  const month = operator.granularity === 'month';
  let from: number;
  let to: number;
  if ('currentYearOffset' in operator.range) {
    if (!context) {
      throw new ComputationError('缺少补齐日历锚点');
    }
    const year = context.currentYear + operator.range.currentYearOffset;
    if (!Number.isInteger(year) || year < 1 || year > 9999) {
      throw new ComputationError('补齐日历锚点不合法');
    }
    const separator = operator.format === 'iso' ? '-' : '';
    const start = month ? [year, '01'] : [year, '01', '01'];
    const end = month ? [year, '12'] : [year, '12', '31'];
    from = periodIndex(operator, start.join(separator));
    to = periodIndex(operator, end.join(separator));
  } else if ('filter' in operator.range) {
    const range = context?.ranges.get(operator.range.filter);
    if (!range) {
      throw new ComputationError('时间补齐缺少有效筛选范围');
    }
    const adapt = (value: string): string =>
      (month ? value.slice(0, 7) : value).replaceAll('-', operator.format === 'iso' ? '-' : '');
    from = periodIndex(operator, adapt(range.from));
    to = periodIndex(operator, adapt(range.to));
  } else {
    from = periodIndex(operator, operator.range.from);
    to = periodIndex(operator, operator.range.to);
  }
  if (from > to || to - from >= 3660) {
    throw new ComputationError('补齐范围必须有序且不超过3660期');
  }
  return { from, to };
}

function groupPeriods(
  operator: TimeFillOperator,
  rows: readonly DataRow[],
): Map<string, PeriodGroup> {
  const groupFields = operator.groupBy ?? [];
  const groups = new Map<string, PeriodGroup>();
  if (!groupFields.length) {
    groups.set('[]', { keys: {}, periods: new Map() });
  }
  for (const row of rows) {
    const index = periodIndex(operator, row[operator.timeField]);
    const values = groupFields.map((field): string | number | boolean => {
      const value = row[field];
      if (!isValidGroupKeyScalar(value)) {
        throw new ComputationError('补齐分组键缺失或不合法');
      }
      return value;
    });
    const id = JSON.stringify(values);
    const group = groups.get(id) ?? {
      keys: Object.fromEntries(
        groupFields.map((field, i): [string, string | number | boolean] => [field, values[i]]),
      ),
      periods: new Map<number, DataRow>(),
    };
    if (group.periods.has(index)) {
      throw new ComputationError('补齐输入存在重复分组期间');
    }
    group.periods.set(index, row);
    groups.set(id, group);
  }
  return groups;
}

export function timeFill(
  operator: TimeFillOperator,
  rows: readonly DataRow[],
  context?: ComputationContext,
): DataRow[] {
  const { from, to } = periodBounds(operator, context);
  const groups = groupPeriods(operator, rows);
  if (groups.size * (to - from + 1) > 100000) {
    throw new ComputationError('补齐结果超过100000行');
  }
  const blank = Object.fromEntries(
    [...new Set([...operator.measures, ...rows.flatMap((row): string[] => Object.keys(row))])].map(
      (field): [string, null] => [field, null],
    ),
  );
  return [...groups.values()].flatMap((group): DataRow[] =>
    Array.from({ length: to - from + 1 }, (_, offset): DataRow => {
      const index = from + offset;
      const source = group.periods.get(index) ?? blank;
      return copyRowFallbacks(source, {
        ...source,
        ...group.keys,
        [operator.timeField]: formatPeriod(index, operator),
      });
    }),
  );
}
