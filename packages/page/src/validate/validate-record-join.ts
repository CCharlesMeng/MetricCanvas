import { queryFilterIds } from '../filters/amount-filter';
import type { Page } from '../page';
import type { PagedJoinDataSource, PagedJoinSource, PagedJoinMember } from '../query/paged-join';
import { hasQueryFieldMapping } from '../fields/field';
import { isPagedJoinQuery } from '../query/paged-join-view';
type ErrorReporter = (path: string, message: string) => void;

function isValidNotApplicableFilter(
  source: PagedJoinSource,
  name: string,
  id: string,
  filters: ReadonlySet<string>,
  consumed: ReadonlySet<string>,
): boolean {
  if (!source.records || name === source.domainMember) {
    return false;
  }
  return filters.has(id) && !consumed.has(id);
}

function hasUnsupportedQueryRecordBudget(records?: NonNullable<PagedJoinSource['records']>): boolean {
  if (!records) {
    return false;
  }
  return (
    records.batchSize !== undefined ||
    records.maxRows !== undefined ||
    records.timeFilters !== undefined
  );
}

function isDomainRawTimeProjection(
  domainMember: string,
  projection?: PagedJoinSource['projection'][string],
  input?: Page['dataSources'][string]['fields'][string],
): boolean {
  if (!projection || projection.member !== domainMember) {
    return false;
  }
  if (!input || !hasQueryFieldMapping(input)) {
    return false;
  }
  return ['string', 'date', 'datetime'].includes(input.type);
}

export function recordFilterIds(source: PagedJoinSource, name: string): string[] {
  return Object.entries(source.records?.timeFilters ?? {})
    .filter(([, binding]): boolean => source.projection[binding.field]?.member === name)
    .map(([id]): string => id);
}
export function memberFilterErrors(
  page: Page,
  source: PagedJoinSource,
  {
    name,
    member,
    filters,
    path,
    error,
  }: {
    name: string;
    member: PagedJoinMember;
    filters: Set<string>;
    path: string;
    error: ErrorReporter;
  },
): void {
  const ref = page.dataSources[member.source];
  if (ref?.source.type !== 'query') {
    return;
  }
  const consumed = new Set([
    ...Object.keys(ref.source.query.filterBindings ?? {}),
    ...recordFilterIds(source, name),
  ]);
  const excluded = member.notApplicableFilters ?? [];
  for (const id of filters) {
    if (!consumed.has(id) && !excluded.includes(id)) {
      error(`${path}/source`, '每个成员必须显式消费全部组合业务筛选');
    }
  }
  for (const id of excluded) {
    if (!isValidNotApplicableFilter(source, name, id, filters, consumed)) {
      error(`${path}/notApplicableFilters`, '不适用筛选须来自记录模式的其他成员，且不能同时消费');
    }
  }
  if (new Set(excluded).size !== excluded.length) {
    error(`${path}/notApplicableFilters`, '不适用筛选不得重复');
  }
}
export function recordJoinErrors(
  page: Page,
  data: PagedJoinDataSource,
  path: string,
  error: ErrorReporter,
): void {
  const source = data.source;
  const records = source.records;
  queryPaginationErrors(data, path, error);
  if (!records) {
    return;
  }
  const key = data.fields[source.rowKey];
  if (!source.projection[source.rowKey] && key?.type !== 'string') {
    error(`${path}/source/rowKey`, '自动记录标识必须是 string 维度');
  }
  recordTimeFilterErrors(page, source, path, error);
}

function queryPaginationErrors(
  data: PagedJoinDataSource,
  path: string,
  error: ErrorReporter,
): void {
  const source = data.source;
  const records = source.records;
  if (!isPagedJoinQuery(source)) {
    completeBudgetErrors(source, path, error);
    return;
  }
  if (source.fallback) {
    error(`${path}/source/fallback`, '查询分页不能声明完整关联回退');
  }
  if (hasUnsupportedQueryRecordBudget(records)) {
    error(
      `${path}/source/records`,
      '查询分页的批次只在 pagination 声明，不支持完整读取预算或本地时间筛选',
    );
  }
  if (!source.projection[source.rowKey]) {
    error(`${path}/source/rowKey`, '查询分页必须投影真实的唯一记录标识');
  }
  if (source.projection[source.rowKey]?.member !== source.domainMember) {
    error(`${path}/source/rowKey`, '记录标识必须来自基准查询源');
  }
  const owners = new Set(
    source.ordering.default.map((rule): string => source.projection[rule.field]?.member),
  );
  if (owners.size !== 1) {
    error(`${path}/source/ordering/default`, '查询分页默认排序必须来自同一成员');
  }
}

function completeBudgetErrors(source: PagedJoinSource, path: string, error: ErrorReporter): void {
  if ('mode' in source.pagination && source.pagination.mode === 'auto' && !source.records) {
    error(`${path}/source/records`, '自动分页目前只支持保留主表记录的组合源');
  }
  if (!source.fallback) {
    error(`${path}/source/fallback`, '历史组合源必须声明完整关联上限');
  }
  if (source.records && source.records.batchSize === undefined) {
    error(`${path}/source/records/batchSize`, '历史记录模式必须声明读取批次');
  }
}

function recordTimeFilterErrors(
  page: Page,
  source: PagedJoinSource,
  path: string,
  error: ErrorReporter,
): void {
  for (const [id, binding] of Object.entries(source.records?.timeFilters ?? {})) {
    const location = `${path}/source/records/timeFilters/${id}`;
    const filter = page.filters?.find((candidate): boolean => candidate.id === id);
    const projection = source.projection[binding.field];
    const member = projection && source.members[projection.member];
    const input = member && page.dataSources[member.source]?.fields[projection.field];
    if (filter?.type !== 'timeRange' || filter.precision === 'datetime') {
      error(location, '记录时间筛选必须引用日或月精度的 timeRange 筛选器');
    }
    if (!isDomainRawTimeProjection(source.domainMember, projection, input)) {
      error(location, '本地时间筛选必须引用主表的原始时间字段');
    }
    const domain = source.members[source.domainMember];
    const ref = domain && page.dataSources[domain.source];
    if (ref?.source.type === 'query' && queryFilterIds(ref.source.query).includes(id)) {
      error(location, '本地时间筛选不能与主表查询绑定重复');
    }
  }
}
