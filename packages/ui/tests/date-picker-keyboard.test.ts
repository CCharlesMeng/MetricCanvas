import { describe, expect, it } from 'vitest';
import {
  canNavigateCalendarView,
  isCalendarCellDisabled,
  resolveCalendarFocusTarget,
  resolveCalendarKeyTarget,
} from '../src/components/date-picker/keyboard-navigation';

describe('DatePicker 键盘目标计算与焦点回退', (): void => {
  it('日期视图支持四向移动、跨月、跨年与 Shift 翻年', (): void => {
    const base = {
      level: 'date' as const,
      precision: 'date' as const,
      range: false,
      view: { year: 2026, month: 12 },
      cell: { value: '2026-12-31', label: 31, adjacent: null },
    };

    expect(resolveCalendarKeyTarget({ ...base, key: 'ArrowRight' })).toEqual({
      kind: 'move',
      active: '2027-01-01',
      view: { year: 2027, month: 1 },
      updateHover: true,
    });
    expect(resolveCalendarKeyTarget({ ...base, key: 'ArrowDown' })).toEqual({
      kind: 'move',
      active: '2027-01-07',
      view: { year: 2027, month: 1 },
      updateHover: true,
    });
    expect(
      resolveCalendarKeyTarget({
        ...base,
        view: { year: 2026, month: 3 },
        cell: { value: '2026-03-01', label: 1, adjacent: null },
        key: 'ArrowLeft',
      }),
    ).toEqual({
      kind: 'move',
      active: '2026-02-28',
      view: { year: 2026, month: 2 },
      updateHover: true,
    });
    expect(resolveCalendarKeyTarget({ ...base, key: 'PageDown' })).toEqual({
      kind: 'move',
      active: '2027-01-01',
      view: { year: 2027, month: 1 },
      updateHover: false,
    });
    expect(resolveCalendarKeyTarget({ ...base, key: 'PageUp', shiftKey: true })).toEqual({
      kind: 'move',
      active: '2025-12-01',
      view: { year: 2025, month: 12 },
      updateHover: false,
    });
  });

  it('月份、季度与年份视图按各自列数移动并支持跨年翻页', (): void => {
    expect(
      resolveCalendarKeyTarget({
        level: 'month',
        precision: 'month',
        range: false,
        view: { year: 2026, month: 10 },
        cell: { value: '2026-10', label: 10, adjacent: null },
        key: 'ArrowDown',
      }),
    ).toEqual({
      kind: 'move',
      active: '2027-02',
      view: { year: 2027, month: 2 },
      updateHover: true,
    });

    expect(
      resolveCalendarKeyTarget({
        level: 'quarter',
        precision: 'quarter',
        range: false,
        view: { year: 2026, month: 10 },
        cell: { value: '2026-Q4', label: 4, adjacent: null },
        key: 'ArrowUp',
      }),
    ).toEqual({
      kind: 'move',
      active: '2026-Q2',
      view: { year: 2026, month: 4 },
      updateHover: true,
    });
    expect(
      resolveCalendarKeyTarget({
        level: 'quarter',
        precision: 'quarter',
        range: false,
        view: { year: 2026, month: 10 },
        cell: { value: '2026-Q4', label: 4, adjacent: null },
        key: 'ArrowRight',
      }),
    ).toEqual({
      kind: 'move',
      active: '2027-Q1',
      view: { year: 2027, month: 1 },
      updateHover: true,
    });
    expect(
      resolveCalendarKeyTarget({
        level: 'quarter',
        precision: 'quarter',
        range: false,
        view: { year: 2026, month: 4 },
        cell: { value: '2026-Q2', label: 2, adjacent: null },
        key: 'PageUp',
      }),
    ).toEqual({
      kind: 'move',
      active: '2025-Q2',
      view: { year: 2025, month: 4 },
      updateHover: false,
    });

    expect(
      resolveCalendarKeyTarget({
        level: 'year',
        precision: 'year',
        range: false,
        view: { year: 2026, month: 1 },
        cell: { value: '2026', label: 2026, adjacent: null },
        key: 'ArrowDown',
      }),
    ).toEqual({
      kind: 'move',
      active: '2030',
      view: { year: 2030, month: 1 },
      updateHover: true,
    });
    expect(
      resolveCalendarKeyTarget({
        level: 'year',
        precision: 'year',
        range: false,
        view: { year: 2026, month: 1 },
        cell: { value: '2026', label: 2026, adjacent: null },
        key: 'PageDown',
      }),
    ).toEqual({
      kind: 'move',
      active: '2036',
      view: { year: 2036, month: 1 },
      updateHover: false,
    });
  });

  it('min/max 边界阻止越界移动并对翻页后的活动值做夹紧', (): void => {
    expect(
      resolveCalendarKeyTarget({
        level: 'date',
        precision: 'date',
        range: false,
        floor: '2026-06-15',
        max: '2026-06-20',
        view: { year: 2026, month: 6 },
        cell: { value: '2026-06-15', label: 15, adjacent: null },
        key: 'ArrowLeft',
      }),
    ).toEqual({ kind: 'blocked' });

    expect(
      resolveCalendarKeyTarget({
        level: 'date',
        precision: 'date',
        range: false,
        floor: '2026-06-15',
        max: '2026-06-20',
        view: { year: 2026, month: 6 },
        cell: { value: '2026-06-20', label: 20, adjacent: null },
        key: 'ArrowRight',
      }),
    ).toEqual({ kind: 'blocked' });

    expect(
      resolveCalendarKeyTarget({
        level: 'date',
        precision: 'date',
        range: false,
        floor: '2026-06-15',
        max: '2026-06-20',
        view: { year: 2026, month: 6 },
        cell: { value: '2026-06-18', label: 18, adjacent: null },
        key: 'PageUp',
      }),
    ).toEqual({
      kind: 'move',
      active: '2026-06-15',
      view: { year: 2026, month: 6 },
      updateHover: false,
    });

    expect(
      resolveCalendarKeyTarget({
        level: 'year',
        precision: 'year',
        range: false,
        floor: '2020',
        max: '2026',
        view: { year: 2020, month: 1 },
        cell: { value: '2020', label: 2020, adjacent: null },
        key: 'ArrowLeft',
      }),
    ).toEqual({ kind: 'blocked' });

    expect(
      resolveCalendarKeyTarget({
        level: 'year',
        precision: 'year',
        range: false,
        view: { year: 9998, month: 1 },
        cell: { value: '9998', label: 9998, adjacent: null },
        key: 'ArrowRight',
      }),
    ).toEqual({ kind: 'blocked' });

    expect(
      canNavigateCalendarView({ year: 2026, month: 5 }, -1, {
        level: 'date',
        floor: '2026-05-10',
        range: true,
      }),
    ).toBe(true);
    expect(
      canNavigateCalendarView({ year: 2026, month: 5 }, -2, {
        level: 'date',
        floor: '2026-05-10',
        range: true,
      }),
    ).toBe(false);
  });

  it('禁用判定覆盖整期 min/max 边界与 blockedRanges 排除', (): void => {
    const blockedRanges = [{ from: '2026-07-15', to: '2026-07-16' }];
    expect(
      isCalendarCellDisabled(
        { value: '2026-07-15', label: 15, adjacent: null },
        { level: 'date', precision: 'date', range: false, blockedRanges },
      ),
    ).toBe(true);
    expect(
      isCalendarCellDisabled(
        { value: '2026-07-14', label: 14, adjacent: null },
        { level: 'date', precision: 'date', range: false, blockedRanges },
      ),
    ).toBe(false);
    expect(
      isCalendarCellDisabled(
        { value: '2026-Q3', label: 3, adjacent: null },
        { level: 'quarter', precision: 'quarter', range: false, blockedRanges },
      ),
    ).toBe(true);
    expect(
      isCalendarCellDisabled(
        { value: '2026-06', label: 6, adjacent: null },
        { level: 'month', precision: 'month', range: false, min: '2026-06-10' },
      ),
    ).toBe(true);
    expect(
      isCalendarCellDisabled(
        { value: '2026-07', label: 7, adjacent: null },
        {
          level: 'month',
          precision: 'month',
          range: false,
          min: '2026-06-10',
          maximum: '2026-07-20',
        },
      ),
    ).toBe(true);
  });

  it('Home/End 与无关按键正确分流，禁用目标执行确定性焦点回退', (): void => {
    const base = {
      level: 'date' as const,
      precision: 'date' as const,
      range: false,
      view: { year: 2026, month: 7 },
      cell: { value: '2026-07-14', label: 14, adjacent: null },
    };
    expect(resolveCalendarKeyTarget({ ...base, key: 'Home' })).toEqual({
      kind: 'row-edge',
      edge: 'first',
    });
    expect(resolveCalendarKeyTarget({ ...base, key: 'End' })).toEqual({
      kind: 'row-edge',
      edge: 'last',
    });
    expect(resolveCalendarKeyTarget({ ...base, key: 'Tab' })).toEqual({ kind: 'noop' });

    expect(
      resolveCalendarFocusTarget(
        '2026-07-15',
        ['2026-07-14', '2026-07-15', '2026-07-17'],
        '2026-07-14',
      ),
    ).toBe('2026-07-15');
    expect(
      resolveCalendarFocusTarget('2026-07-15', ['2026-07-14', '2026-07-17'], '2026-07-14'),
    ).toBe('2026-07-14');
    expect(
      resolveCalendarFocusTarget('2026-08-01', ['2026-08-03', '2026-08-04'], '2026-07-31'),
    ).toBe('2026-08-03');
    expect(
      resolveCalendarFocusTarget('2026-08-31', ['2026-08-10', '2026-08-11'], '2026-07-31'),
    ).toBe('2026-08-11');
    expect(resolveCalendarFocusTarget('2026-08-01', [], '2026-07-31')).toBeNull();
  });
});
