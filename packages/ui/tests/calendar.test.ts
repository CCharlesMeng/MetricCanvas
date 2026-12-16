import { describe, expect, it } from 'vitest';
import {
  calendarDays,
  calendarDraft,
  calendarInputValue,
  calendarMonths,
  calendarValue,
  moveCalendarValue,
  shiftCalendar,
  validCalendarValue,
} from '../src/components/date-picker/calendar';

describe('日期选择器业务日期与提交边界', (): void => {
  it('闰年及月底严格校验，不把非法日期归一化', (): void => {
    expect(validCalendarValue('2024-02-29', 'date')).toBe(true);
    for (const value of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-1-01', 'bad']) {
      expect(validCalendarValue(value, 'date')).toBe(false);
    }
    expect(validCalendarValue('2026-12', 'month')).toBe(true);
    expect(validCalendarValue('2026-13', 'month')).toBe(false);
  });
  it('半范围及倒置范围无可应用值', (): void => {
    expect(
      calendarDraft('2026-01', '', { precision: 'month', range: true, required: false }).ok,
    ).toBe(false);
    expect(
      calendarDraft('', '2026-06', { precision: 'month', range: true, required: false }).ok,
    ).toBe(false);
    expect(
      calendarDraft('2026-06', '2026-01', { precision: 'month', range: true, required: false }).ok,
    ).toBe(false);
    expect(
      calendarDraft('2026-02-29', '2026-03-01', { precision: 'date', range: true, required: false })
        .ok,
    ).toBe(false);
  });
  it('同日及跨年完整范围提交原字符串', (): void => {
    expect(
      calendarDraft('2026-12', '2027-01', { precision: 'month', range: true, required: false }),
    ).toEqual({
      ok: true,
      value: { from: '2026-12', to: '2027-01' },
    });
    expect(
      calendarDraft('2024-02-29', '2024-02-29', { precision: 'date', range: true, required: true }),
    ).toEqual({
      ok: true,
      value: { from: '2024-02-29', to: '2024-02-29' },
    });
  });
  it('单值不依赖范围终点；required 不允许清空', (): void => {
    expect(
      calendarDraft('2026-01', '', { precision: 'month', range: false, required: true }),
    ).toEqual({
      ok: true,
      value: { from: '2026-01', to: '2026-01' },
    });
    expect(calendarDraft('', '', { precision: 'date', range: false, required: true }).ok).toBe(
      false,
    );
    expect(calendarDraft('', '', { precision: 'date', range: true, required: true }).ok).toBe(
      false,
    );
    expect(calendarDraft('', '', { precision: 'date', range: true, required: false })).toEqual({
      ok: true,
      value: null,
    });
  });
  it('日历显示周日开头、相邻月份与闰日，42 个连续业务日期', (): void => {
    const rows = calendarDays({ year: 2024, month: 2 });
    expect(rows).toHaveLength(6);
    expect(rows.every((row): boolean => row.length === 7)).toBe(true);
    expect(rows[0][0]).toEqual({ value: '2024-01-28', label: 28, adjacent: 'pre-month' });
    expect(rows.flat().find((cell): boolean => cell.value === '2024-02-29')?.adjacent).toBe(null);
    expect(rows[5][6].value).toBe('2024-03-09');
    expect(new Set(rows.flat().map((cell): string => cell.value)).size).toBe(42);
  });
  it('翻页与键盘跨年/闰日不经过 UTC 序列化', (): void => {
    expect(shiftCalendar({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(moveCalendarValue('2026-12', 'month', 1)).toBe('2027-01');
    expect(moveCalendarValue('2024-02-28', 'date', 1)).toBe('2024-02-29');
    expect(moveCalendarValue('2024-02-29', 'date', 1)).toBe('2024-03-01');
    expect(
      calendarMonths(2027)
        .flat()
        .map((cell): string => cell.value),
    ).toEqual(
      Array.from({ length: 12 }, (_, i): string => `2027-${String(i + 1).padStart(2, '0')}`),
    );
    expect(calendarValue(new Date(2026, 0, 31, 23, 59), 'date')).toBe('2026-01-31');
  });
});

import { calendarConformance } from '../fixtures/calendar-conformance';
it('中性日历的边界向量', (): void => {
  for (const [precision, value, valid] of calendarConformance) {
    expect(validCalendarValue(value, precision)).toBe(valid);
  }
});

it('包含式下限阻止手工越界，月份与日期格式保持独立', (): void => {
  expect(
    calendarDraft('2020-05', '', {
      precision: 'month',
      range: false,
      required: true,
      min: '2020-06',
    }),
  ).toEqual({
    ok: false,
    error: '日期不得早于 2020-06',
  });
  expect(
    calendarDraft('2020-06', '', {
      precision: 'month',
      range: false,
      required: true,
      min: '2020-06',
    }).ok,
  ).toBe(true);
  expect(
    calendarDraft('2020-06-14', '', {
      precision: 'date',
      range: false,
      required: true,
      min: '2020-06-15',
    }).ok,
  ).toBe(false);
  expect(
    calendarDraft('2020-06-15', '', {
      precision: 'date',
      range: false,
      required: true,
      min: '2020-06-15',
    }).ok,
  ).toBe(true);
});

it('包含式上限阻止未来月份及日期，当前期间和范围终点均校验', (): void => {
  expect(
    calendarDraft('2026-10', '', {
      precision: 'month',
      range: false,
      required: true,
      max: '2026-10',
    }).ok,
  ).toBe(true);
  expect(
    calendarDraft('2026-11', '', {
      precision: 'month',
      range: false,
      required: true,
      max: '2026-10',
    }),
  ).toEqual({
    ok: false,
    error: '日期不得晚于 2026-10',
  });
  expect(
    calendarDraft('2026-10-16', '', {
      precision: 'date',
      range: false,
      required: true,
      max: '2026-10-15',
    }).ok,
  ).toBe(false);
  expect(
    calendarDraft('2026-09', '2026-11', {
      precision: 'month',
      range: true,
      required: true,
      max: '2026-10',
    }).ok,
  ).toBe(false);
});

it('年季值与键盘移动严格使用期间编码', (): void => {
  expect(calendarValue(new Date(2026, 9, 15), 'quarter')).toBe('2026-Q4');
  expect(calendarValue(new Date(2026, 9, 15), 'year')).toBe('2026');
  expect(moveCalendarValue('2026-Q4', 'quarter', 1)).toBe('2027-Q1');
  expect(moveCalendarValue('2026', 'year', -1)).toBe('2025');
  expect(
    calendarDraft('2026-Q4', '', { precision: 'quarter', range: false, required: true }),
  ).toMatchObject({
    ok: true,
    value: { from: '2026-Q4', to: '2026-Q4' },
  });
  expect(validCalendarValue('2026-Q5', 'quarter')).toBe(false);
});
import {
  calendarBound,
  calendarSpan,
  calendarExclusion,
} from '../src/components/date-picker/calendar';
it('projects caps to navigation precision but checks whole natural spans', (): void => {
  expect(calendarBound('2026-10-19', 'quarter', true)).toBe('2026-Q4');
  expect(calendarSpan('2026-Q4', 'quarter').to).toBe('2026-12-31');
  expect(calendarBound('2026-10', 'date', true)).toBe('2026-10-31');
  expect(calendarSpan('2024-02', 'month').to).toBe('2024-02-29');
});
it('detects a blocked date inside a range and within a larger natural period', (): void => {
  const blocked = [{ from: '2026-07-15', to: '2026-07-16' }];
  expect(calendarExclusion({ from: '2026-07-01', to: '2026-08-01' }, 'date', blocked)).toBe(true);
  expect(calendarExclusion({ from: '2026-Q3', to: '2026-Q3' }, 'quarter', blocked)).toBe(true);
  expect(calendarExclusion({ from: '2026-08', to: '2026-09' }, 'month', blocked)).toBe(false);
});

import { uiMessages } from '../src/shared/messages';
it('localizes calendar labels, validation messages, and UI message catalog to English without CJK', (): void => {
  expect(uiMessages('en-US').monthLabels[0]).toBe('Jan');
  expect(
    calendarDraft('2020-05', '', {
      precision: 'month',
      range: false,
      required: true,
      min: '2020-06',
      locale: 'en-US',
    }),
  ).toEqual({
    ok: false,
    error: 'Date must not be earlier than 2020-06',
  });
  expect(
    calendarDraft('2026-11', '', {
      precision: 'month',
      range: false,
      required: true,
      max: '2026-10',
      locale: 'en-US',
    }),
  ).toEqual({
    ok: false,
    error: 'Date must not be later than 2026-10',
  });
  const en = uiMessages('en-US');
  expect(uiMessages('zh-CN').closeDialog).toBe('关闭对话框');
  expect(en.closeDialog).toBe('Close dialog');
  expect(calendarInputValue('2026-Q4', 'quarter')).toBe('2026-Q4');
  expect(calendarInputValue('2026 Q4', 'quarter')).toBe('2026-Q4');
  expect(calendarInputValue('2026 年 Q4', 'quarter')).toBe('2026-Q4');
  const messages: Array<(typeof en)[keyof typeof en]> = Object.values(en);
  for (const value of messages) {
    const sample = Array.isArray(value) ? value.join(' ') : String(value);
    expect(sample).not.toMatch(/[\u4e00-\u9fff]/);
  }
});

it('reports the first invalid endpoint before range order or bounds', (): void => {
  const draft = (from: string, to: string): ReturnType<typeof calendarDraft> =>
    calendarDraft(from, to, {
      precision: 'date',
      range: true,
      required: true,
      min: '2024-03-01',
      max: '2024-03-31',
      locale: 'en-US',
    });
  expect(draft('1900-02-29', '2024-04-31')).toEqual({
    ok: false,
    error: 'Date from is not a valid calendar date',
  });
  expect(draft('2000-02-29', '2024-04-31')).toEqual({
    ok: false,
    error: 'Date to is not a valid calendar date',
  });
  expect(draft('2024-02-29', '2024-01-01')).toEqual({
    ok: false,
    error: 'Start date must not be later than end date',
  });
  expect(draft('2024-02-29', '2024-04-01')).toEqual({
    ok: false,
    error: 'Date must not be earlier than 2024-03-01',
  });
});

it('accepts only four-digit positive years and single-digit quarters', (): void => {
  expect(validCalendarValue('0001', 'year')).toBe(true);
  expect(validCalendarValue('9999-Q4', 'quarter')).toBe(true);
  expect(validCalendarValue('0000', 'year')).toBe(false);
  expect(validCalendarValue('0000-Q1', 'quarter')).toBe(false);
  expect(validCalendarValue('2026-Q01', 'quarter')).toBe(false);
  expect(validCalendarValue('10000-Q1', 'quarter')).toBe(false);
});
