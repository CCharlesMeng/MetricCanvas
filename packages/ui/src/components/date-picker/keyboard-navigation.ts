import type { DateRangeValue } from '../../types';
import {
  type CalendarCell,
  type CalendarPrecision,
  type CalendarView,
  calendarBound,
  calendarExclusion,
  calendarSpan,
  calendarView,
  moveCalendarValue,
  shiftCalendar,
} from './calendar';

export interface CalendarBoundsOptions {
  level: CalendarPrecision;
  precision: CalendarPrecision;
  range: boolean;
  min?: string;
  maximum?: string;
  floor?: string;
  max?: string;
  blockedRanges?: readonly DateRangeValue[];
}

export interface CalendarKeyInput extends CalendarBoundsOptions {
  key: string;
  shiftKey?: boolean;
  cell: CalendarCell;
  view: CalendarView;
}

export type CalendarKeyResult =
  | { kind: 'noop' }
  | { kind: 'blocked' }
  | { kind: 'move'; active: string; view: CalendarView; updateHover: boolean }
  | { kind: 'row-edge'; edge: 'first' | 'last' };

const GRID_COLUMNS: Record<CalendarPrecision, number> = {
  date: 7,
  quarter: 2,
  month: 4,
  year: 4,
};

const pad2 = (value: number): string => String(value).padStart(2, '0');
const pad4 = (value: number): string => String(value).padStart(4, '0');

function sliceBoundForLevel(bound: string, level: CalendarPrecision): string {
  return level === 'month' ? bound.slice(0, 7) : bound.slice(0, 10);
}

function yearOfBound(bound: string): number {
  return Number(bound.slice(0, 4));
}

function pageStepMonths(level: CalendarPrecision, shiftKey: boolean): number {
  if (level === 'year') {
    return 120;
  }
  if (level === 'month' || level === 'quarter' || shiftKey) {
    return 12;
  }
  return 1;
}

function defaultActiveForView(view: CalendarView, level: CalendarPrecision): string {
  const year = pad4(view.year);
  if (level === 'year') {
    return year;
  }
  if (level === 'quarter') {
    return `${year}-Q${Math.ceil(view.month / 3)}`;
  }
  const month = `${year}-${pad2(view.month)}`;
  return level === 'date' ? `${month}-01` : month;
}

export function canNavigateCalendarView(
  view: CalendarView,
  months: number,
  options: Pick<CalendarBoundsOptions, 'level' | 'floor' | 'max' | 'range'>,
): boolean {
  const { level, floor, max, range } = options;
  const next = shiftCalendar(view, months);
  if (next.year < 1 || next.year > 9998) {
    return false;
  }
  if (max && !withinMaxView(next, level, max)) {
    return false;
  }
  if (!floor) {
    return true;
  }
  return withinFloorView(next, level, floor, range);
}

function withinMaxView(next: CalendarView, level: CalendarPrecision, max: string): boolean {
  const maxYear = yearOfBound(max);
  if (level === 'year') {
    return Math.floor(next.year / 10) * 10 <= maxYear;
  }
  if (level === 'month' || level === 'quarter') {
    return next.year <= maxYear;
  }
  return `${pad4(next.year)}-${pad2(next.month)}` <= max.slice(0, 7);
}

function withinFloorView(
  next: CalendarView,
  level: CalendarPrecision,
  floor: string,
  range: boolean,
): boolean {
  const floorYear = yearOfBound(floor);
  if (level === 'year') {
    return (Math.floor(next.year / 10) * 10) + 9 >= floorYear;
  }
  if (level === 'month' || level === 'quarter') {
    return next.year + (range ? 1 : 0) >= floorYear;
  }
  const last = range ? shiftCalendar(next, 1) : next;
  return `${pad4(last.year)}-${pad2(last.month)}` >= floor.slice(0, 7);
}

export function isCalendarCellDisabled(
  cell: CalendarCell,
  options: CalendarBoundsOptions,
): boolean {
  const { level, precision, min, maximum, floor, max, blockedRanges = [] } = options;
  if (level === precision) {
    if (min && calendarSpan(cell.value, precision).from < calendarBound(min, 'date')) {
      return true;
    }
    if (maximum && calendarSpan(cell.value, precision).to > calendarBound(maximum, 'date', true)) {
      return true;
    }
    if (calendarExclusion({ from: cell.value, to: cell.value }, precision, blockedRanges)) {
      return true;
    }
  }
  if (max && exceedsMaxCell(cell, level, max)) {
    return true;
  }
  if (floor && belowFloorCell(cell, level, floor)) {
    return true;
  }
  return false;
}

function exceedsMaxCell(cell: CalendarCell, level: CalendarPrecision, max: string): boolean {
  if (level === 'year') {
    return cell.label > yearOfBound(max);
  }
  return cell.value > sliceBoundForLevel(max, level);
}

function belowFloorCell(cell: CalendarCell, level: CalendarPrecision, floor: string): boolean {
  if (level === 'year') {
    return cell.label < yearOfBound(floor);
  }
  return cell.value < sliceBoundForLevel(floor, level);
}

function arrowDelta(key: string, level: CalendarPrecision): number | undefined {
  const columns = GRID_COLUMNS[level];
  if (key === 'ArrowLeft') {
    return -1;
  }
  if (key === 'ArrowRight') {
    return 1;
  }
  if (key === 'ArrowUp') {
    return -columns;
  }
  if (key === 'ArrowDown') {
    return columns;
  }
  return undefined;
}

function resolveArrowMove(input: CalendarKeyInput, amount: number): CalendarKeyResult {
  const { level, cell, view, floor, max } = input;
  if (level === 'year') {
    const year = cell.label + amount;
    if (year < 1 || year > 9998) {
      return { kind: 'blocked' };
    }
    if (floor && year < yearOfBound(floor)) {
      return { kind: 'blocked' };
    }
    if (max && year > yearOfBound(max)) {
      return { kind: 'blocked' };
    }
    return {
      kind: 'move',
      active: pad4(year),
      view: { ...view, year },
      updateHover: true,
    };
  }
  const next = moveCalendarValue(cell.value, level, amount);
  if (floor && next < sliceBoundForLevel(floor, level)) {
    return { kind: 'blocked' };
  }
  if (max && next > sliceBoundForLevel(max, level)) {
    return { kind: 'blocked' };
  }
  return {
    kind: 'move',
    active: next,
    view: calendarView(next),
    updateHover: true,
  };
}

function resolvePageMove(input: CalendarKeyInput): CalendarKeyResult {
  const { key, shiftKey = false, level, view, floor, max, range } = input;
  const direction = key === 'PageUp' ? -1 : 1;
  const deltaMonths = direction * pageStepMonths(level, shiftKey);
  const nextView = canNavigateCalendarView(view, deltaMonths, { level, floor, max, range })
    ? shiftCalendar(view, deltaMonths)
    : view;
  let active = defaultActiveForView(nextView, level);
  if (level !== 'year') {
    if (floor) {
      const floorBound = sliceBoundForLevel(floor, level);
      if (active < floorBound) {
        active = floorBound;
      }
    }
    if (max) {
      const maxBound = sliceBoundForLevel(max, level);
      if (active > maxBound) {
        active = maxBound;
      }
    }
  }
  return {
    kind: 'move',
    active,
    view: nextView,
    updateHover: false,
  };
}

export function resolveCalendarKeyTarget(input: CalendarKeyInput): CalendarKeyResult {
  const amount = arrowDelta(input.key, input.level);
  if (amount !== undefined) {
    return resolveArrowMove(input, amount);
  }
  if (input.key === 'PageUp' || input.key === 'PageDown') {
    return resolvePageMove(input);
  }
  if (input.key === 'Home') {
    return { kind: 'row-edge', edge: 'first' };
  }
  if (input.key === 'End') {
    return { kind: 'row-edge', edge: 'last' };
  }
  return { kind: 'noop' };
}

/**
 * Resolves the actual focusable cell value after a keyboard move.
 * Falls back to `fallbackValue` (if still rendered and enabled) or the nearest
 * enabled value in the visible calendar when the target cell is disabled.
 */
export function resolveCalendarFocusTarget(
  targetValue: string,
  enabledValues: readonly string[],
  fallbackValue?: string,
): string | null {
  if (enabledValues.length === 0) {
    return null;
  }
  if (enabledValues.includes(targetValue)) {
    return targetValue;
  }
  if (fallbackValue && enabledValues.includes(fallbackValue)) {
    return fallbackValue;
  }
  const nextEnabled = enabledValues.find((value): boolean => value >= targetValue);
  return nextEnabled ?? enabledValues[enabledValues.length - 1];
}
