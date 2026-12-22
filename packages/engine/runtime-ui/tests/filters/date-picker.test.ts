import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  calendarDays,
  calendarDraft,
  calendarMonths,
  calendarValue,
  moveCalendarValue,
  shiftCalendar,
  validCalendarValue,
} from '../../../../ui/src/components/date-picker/calendar';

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

import { validateCalendarTimeRange } from '@metriccanvas/page/internal';
import { calendarConformance } from '../../../../ui/fixtures/calendar-conformance';
it('UI 日历与页面协议按共用向量校验，不引入反向依赖', (): void => {
  for (const [precision, value, valid] of calendarConformance) {
    expect(validCalendarValue(value, precision)).toBe(valid);
    expect(validateCalendarTimeRange({ from: value, to: value }, precision).length === 0).toBe(
      valid,
    );
  }
});

it('单时点筛选转发 --mc-period-picker-width 到日期选择器且不影响双日期区间控件', (): void => {
  const timePoint = readFileSync(
    new URL('../../src/filters/TimePointFilter.svelte', import.meta.url),
    'utf8',
  );
  const timeRange = readFileSync(
    new URL('../../src/filters/TimeRangeFilter.svelte', import.meta.url),
    'utf8',
  );
  const wrapperStyle = /\.time-point\s*\{(?<body>[^}]*)\}/.exec(timePoint)?.groups?.body ?? '';

  expect(timePoint).toContain('<svelte:options css="injected" />');
  expect(timePoint).toMatch(/<div class="time-point">\s*<DatePicker/s);
  expect(wrapperStyle).toContain('max-width: 100%;');
  expect(wrapperStyle).toContain('--mc-date-picker-width: var(--mc-period-picker-width, 220px);');
  expect(timeRange).not.toContain('--mc-date-picker-width');
});
