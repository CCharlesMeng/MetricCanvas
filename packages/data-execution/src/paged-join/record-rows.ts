import {
  copyFieldFallback,
  ownEntry,
  setOwnEntry,
  dqeDefaultSort,
  calendarEndpoint,
  objectDateBoundary,
  timeFilterBoundaryError,
  validateCalendarTimeRange,
  validateTimePointValue,
  type Row,
  type EffectiveQuery,
} from '@metriccanvas/page/internal';
import { recordConfig, type PagedJoinPlan } from './plan';
import { rowFailure } from './rows';
import { memberKey } from './member-diagnostics';
import { validateRecordRows } from './record-batches';
type Key = string | number;
/** Read ordering is independent from the table view and respects the DQE sort contract. */
export function recordReadOrder(
  plan: PagedJoinPlan,
  id: string,
  query: EffectiveQuery,
): EffectiveQuery {
  if ((query.sort?.length ?? 0) > 0 || dqeDefaultSort(query.body.dsl_list[0]).length > 0) {
    return query;
  }
  return {
    ...query,
    sort: [{ queryField: plan.source.source.members[id].key.queryField, direction: 'asc' }],
  };
}
export function projectRecordRows(
  plan: PagedJoinPlan,
  domain: Row[],
  members: Map<string, Map<Key, Row>>,
  offset = 0,
): Row[] {
  const source = plan.source.source;
  const seen = new Set<unknown>();
  const rows = domain.map((input, index): Row => {
    const key = memberKey(plan, source.domainMember, input, index);
    const row: Row = {};
    for (const [field, projection] of Object.entries(source.projection)) {
      const raw =
        projection.member === source.domainMember
          ? input
          : members.get(projection.member)?.get(key);
      setOwnEntry(row, field, ownEntry(raw, projection.field) ?? null);
      copyFieldFallback(raw, projection.field, row, field);
    }
    if (!Object.hasOwn(source.projection, source.rowKey)) {
      setOwnEntry(row, source.rowKey, String(offset + index).padStart(12, '0'));
    }
    if (source.ordinalField) {
      setOwnEntry(row, source.ordinalField, 0);
    }
    const identity = ownEntry(row, source.rowKey);
    if (identity == null || seen.has(identity)) {
      throw rowFailure('审批记录行标识重复或缺失');
    }
    seen.add(identity);
    return row;
  });
  validateRecordRows(rows, plan.source.fields);
  return rows;
}
export function filterRecordTimes(plan: PagedJoinPlan, rows: Row[], domain = false): Row[] {
  let result = rows;
  for (const [id, binding] of Object.entries(recordConfig(plan).timeFilters ?? {})) {
    const range = recordTimeRange(plan, id, binding.valueFormat);
    if (!range) {
      continue;
    }
    const { from, to } = range;
    result = result.filter((row): boolean => {
      const field = domain ? plan.source.source.projection[binding.field].field : binding.field;
      const date = row[field];
      if (date == null) {
        return false;
      }
      if (typeof date !== 'string') {
        throw rowFailure('审批时间字段必须是字符串');
      }
      assertDateFormat(date, binding.valueFormat);
      return date >= from && date <= to;
    });
  }
  return result;
}

function recordDateBoundary(
  value: string,
  end: boolean,
  format: 'iso' | 'compact' | 'datetime',
): string {
  const endpoint = calendarEndpoint(value, end);
  return objectDateBoundary(endpoint, end, format);
}

function recordTimeRange(
  plan: PagedJoinPlan,
  id: string,
  format: 'iso' | 'compact' | 'datetime',
): { from: string; to: string } | undefined {
  const value = plan.conditions.get(id);
  const declaration = plan.page.filters?.find((filter): boolean => filter.id === id);
  if (!value) {
    if (declaration?.type === 'timeRange' && declaration.required === true) {
      throw rowFailure('必需的审批期间尚未就绪');
    }
    return undefined;
  }
  if (value.type !== 'timeRange' || declaration?.type !== 'timeRange') {
    throw rowFailure('审批期间必须是时间范围');
  }
  if (
    validateCalendarTimeRange(value, declaration.precision ?? 'date').length > 0 ||
    timeFilterBoundaryError(declaration, value, plan.now ?? new Date())
  ) {
    throw rowFailure('审批期间范围无效');
  }
  return {
    from: recordDateBoundary(value.from, false, format),
    to: recordDateBoundary(value.to, true, format),
  };
}
function assertDateFormat(value: string, format: 'iso' | 'compact' | 'datetime'): void {
  const date =
    format === 'compact'
      ? value.replace(/^(?<year>\d{4})(?<month>\d{2})(?<day>\d{2})$/, '$<year>-$<month>-$<day>')
      : value;
  const pattern =
    format === 'datetime'
      ? /^\d{4}-\d{2}-\d{2} (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/
      : /^\d{4}-\d{2}-\d{2}$/;
  if (!pattern.test(date) || validateTimePointValue(date.slice(0, 10), 'date')) {
    throw rowFailure('审批时间不符合声明的日历格式');
  }
}
