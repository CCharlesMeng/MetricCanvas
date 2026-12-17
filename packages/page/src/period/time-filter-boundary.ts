import { evaluationTimeValue, type TemporalEvaluation } from './temporal-evaluation';
import { modeRangeIssue, type TimeMode } from './time-mode';
import { timeAvailabilityIssue } from './period-facts';
import {
  validateCalendarTimeRange,
  validateTimePointValue,
  type FilterDeclaration,
  type TimeRangePrecision,
} from '../filters/filter';
import type { AppliedPeriodSelection } from './period-filter';

type TimeFilterValue =
  | { type: 'timePoint'; granularity: 'month' | 'date'; value: string }
  | {
      type: 'timeRange';
      from: string;
      to: string;
      selection?: AppliedPeriodSelection;
      mode?: TimeMode;
    };

/** Local business time; datetime inputs have minute precision. */
export function currentTimeValue(
  precision: TimeRangePrecision,
  now?: Date,
  evaluation?: TemporalEvaluation,
): string {
  if (evaluation) {
    return evaluationTimeValue(precision, evaluation);
  }
  const instant = now ?? new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  const month = `${String(instant.getFullYear()).padStart(4, '0')}-${pad(instant.getMonth() + 1)}`;
  if (precision === 'month') {
    return month;
  }
  const date = `${month}-${pad(instant.getDate())}`;
  return precision === 'datetime'
    ? `${date}T${pad(instant.getHours())}:${pad(instant.getMinutes())}`
    : date;
}

/** The UI, URL, initial values and external state writes share one boundary. */
export function timeFilterBoundaryError(
  declaration: FilterDeclaration,
  value: TimeFilterValue,
  now?: Date,
  evaluation?: TemporalEvaluation,
): string | undefined {
  const staticIssue = timeAvailabilityIssue(
    { ...declaration, ...('availability' in declaration ? { availability: undefined } : {}) },
    value,
  );
  if (staticIssue) {
    return staticIssue;
  }
  if (declaration.type === 'timePoint' && value.type === 'timePoint') {
    return validateTimePointValue(
      value.value,
      declaration.granularity,
      declaration.min,
      declaration.disableFuture !== false,
      now,
      evaluation,
    );
  }
  if (declaration.type !== 'timeRange' || value.type !== 'timeRange') {
    return undefined;
  }
  const calendarIssue = validateCalendarTimeRange(
    value,
    value.mode === 'month' ? 'month' : (declaration.precision ?? 'date'),
  )[0]?.message;
  if (calendarIssue) {
    return calendarIssue;
  }
  const modeIssue = modeRangeIssue(declaration, value);
  if (modeIssue) {
    return modeIssue;
  }
  if (declaration.disableFuture === false) {
    return undefined;
  }
  return futureRangeError(declaration, value, now, evaluation);
}

function periodLimitForSelection(mode: 'year' | 'quarter' | 'month', month: string): string {
  if (mode === 'year') {
    return month.slice(0, 4);
  }
  if (mode === 'quarter') {
    return `${month.slice(0, 4)}-Q${Math.ceil(Number(month.slice(5, 7)) / 3)}`;
  }
  return month;
}

function futureRangeError(
  declaration: Extract<FilterDeclaration, { type: 'timeRange' }>,
  value: Extract<TimeFilterValue, { type: 'timeRange' }>,
  now?: Date,
  evaluation?: TemporalEvaluation,
): string | undefined {
  if (declaration.display === 'modes') {
    const modeLimit = currentTimeValue(value.mode === 'month' ? 'month' : 'date', now, evaluation);
    return value.to > modeLimit ? '日期不得晚于当前期间' : undefined;
  }
  if (declaration.display === 'period' && value.selection) {
    const selected = value.selection;
    if (declaration.periodModes && !declaration.periodModes.includes(selected.mode)) {
      return '期间模式不在允许的 periodModes 中';
    }
    if (selected.mode === 'last12Months') {
      return undefined;
    }
    const periodLimit = periodLimitForSelection(
      selected.mode,
      currentTimeValue('month', now, evaluation),
    );
    return selected.value > periodLimit ? `期间不得晚于 ${periodLimit}` : undefined;
  }
  const maximum = currentTimeValue(declaration.precision ?? 'date', now, evaluation);
  return value.to > maximum ? `日期不得晚于 ${maximum}` : undefined;
}
