import { escapePointer, unescapePointer } from '../json-pointer';
import { documentLayoutForm } from '../page';
import type { Component, ReportHeaderComponent } from '../page-types';
import type { TemporalEvaluation } from '../period/temporal-evaluation';
import { ordinaryQuery } from '../period/time-mode';
import { isPeriodSelection } from '../period/period-filter';
import { flattenPageComponents } from '../components/component-walk';
import { compatibleWriteVersion } from '../normalize/write-version';
import {
  bindingQueryFields,
  type DqeFilterBinding,
  type DqeQueryDefinition,
  type DqeRequestBody,
} from '../query';
import { canonicalizeJson } from '../canonical-json';
import { dqeRecord } from '../query/dqe-object';
import { record } from './inline-query-params';
import { resolvePageParams, type ParamResolutionIssue } from './resolve-page-params';
import type { GroupedPageParams, PageParamValue, TextValue } from './page-param';
import type { PageDocument } from '../page-document';
import type { PageParamExtraction, ParameterCandidate } from '../edit/param-extraction-types';

interface Failure {
  ok: false;
  issues: ParamResolutionIssue[];
}
type Location = ParameterCandidate['locations'][number];
type DocumentComponent = PageDocument['sections'][number]['components'][number];
type Header = Extract<DocumentComponent, { type: 'reportHeader' }>;
type OriginalValues = Record<string, PageParamValue>;
const fail = (message: string, path = '/dataSources'): Failure => ({
  ok: false,
  issues: [{ code: 'INVALID_PAGE', path, message }],
});
const structuralTextKeys = new Set([
  'id',
  'type',
  'param',
  'filter',
  'format',
  'filterIds',
  'data',
  'layout',
  'actions',
  'links',
  'navigate',
  'writeFilter',
  'hierarchyFilter',
]);

export function applyParameterCandidates(
  extraction: PageParamExtraction,
  selectedIds: readonly string[],
  textReplacements: Readonly<Record<string, TextValue>>,
  evaluation?: TemporalEvaluation,
): { ok: true; document: PageDocument; originalValues: OriginalValues; issues: [] } | Failure {
  const invalidSelection = selectionError(extraction, selectedIds);
  if (invalidSelection) {
    return invalidSelection;
  }
  const selected = extraction.candidates.filter((c): boolean => selectedIds.includes(c.id));
  const document = structuredClone(extraction.source);
  const invalidDocument =
    initializeDocument(document, selected) ?? replaceText(document, textReplacements);
  if (invalidDocument) {
    return invalidDocument;
  }
  const originalValues: OriginalValues = {};
  for (const candidate of selected) {
    const issue = applyCandidate(document, candidate, originalValues);
    if (issue) {
      return issue;
    }
  }
  const pending = remainingLiteralPaths(document, selected);
  if (pending.length > 0) {
    return fail(`以下文本仍含原值，须显式替换或改为参数引用：${pending.join('、')}`, pending[0]);
  }
  if (selected.length > 0) {
    discardInitialData(document);
  }
  const resolved = resolvePageParams(document, originalValues, evaluation);
  if (!resolved.ok) {
    return resolved;
  }
  const inequivalent = originalQueryError(extraction.source, resolved.resolvedPage, selected);
  return inequivalent ?? { ok: true, document, originalValues, issues: [] };
}

function selectionError(
  extraction: PageParamExtraction,
  selectedIds: readonly string[],
): Failure | undefined {
  if (canonicalizeJson(extraction.source) !== extraction.sourceKey) {
    return fail('提取来源已改变，须重新提取');
  }
  if (
    new Set(selectedIds).size !== selectedIds.length ||
    selectedIds.some((id): boolean => !extraction.candidates.some((c): boolean => c.id === id))
  ) {
    return fail('选择包含未知或重复参数');
  }
  return undefined;
}

function initializeDocument(
  document: PageDocument,
  selected: ParameterCandidate[],
): Failure | undefined {
  const hasTimeRange = selected.some((c): boolean => c.declaration.type === 'timeRange');
  if (hasTimeRange) {
    document.schemaVersion = compatibleWriteVersion(document);
  }
  if (!hasTimeRange && selected.length > 0 && Number(document.schemaVersion.split('.')[1]) < 11) {
    document.schemaVersion = '6.11';
  }
  if (Array.isArray(document.params) && document.params.length > 0) {
    return fail('已有旧参数须先显式迁移，不能在提取时丢弃');
  }
  if (selected.length > 0 && (!document.params || Array.isArray(document.params))) {
    document.params = { query: {} };
  }
  return undefined;
}

function walkText(value: unknown, path: string, visit: (text: string, path: string) => void): void {
  if (typeof value === 'string') {
    visit(value, path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((child: unknown, index): void => walkText(child, `${path}/${index}`, visit));
    return;
  }
  if (record(value)) {
    for (const [key, child] of Object.entries(value)) {
      if (!structuralTextKeys.has(key)) {
        walkText(child, `${path}/${escapePointer(key)}`, visit);
      }
    }
  }
}

function replaceText(
  document: PageDocument,
  replacements: Readonly<Record<string, TextValue>>,
): Failure | undefined {
  const paths = new Set<string>();
  const collect = (_text: string, path: string): void => {
    paths.add(path);
  };
  walkText(document.sections, '/sections', collect);
  walkText(document.meta, '/meta', collect);
  for (const [path, value] of Object.entries(replacements)) {
    if (!paths.has(path) || !replaceExistingValue(document, path, value)) {
      return fail('只能替换现有文本槽位', path);
    }
  }
  return undefined;
}

function isTimeRangeParamObject(value: unknown): value is { start: string; end: string } {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function declareCandidate(
  document: PageDocument,
  candidate: ParameterCandidate,
  values: OriginalValues,
): Failure | undefined {
  if (!document.params || Array.isArray(document.params)) {
    return undefined;
  }
  document.params.query ??= {};
  const queryParams = document.params.query;
  if (candidate.declaration.type === 'dimension') {
    return declareDimension(document, candidate, queryParams, values);
  }
  if (candidate.declaration.type !== 'timeRange' || !candidate.declaration.granularity) {
    return fail('分组参数不支持此提取类型');
  }
  if (!isTimeRangeParamObject(candidate.originalValue)) {
    return fail('分组参数不支持此提取类型');
  }
  if (!queryParams.times?.some((t): boolean => t.id === candidate.id)) {
    (queryParams.times ??= []).push({
      id: candidate.id,
      granularity: candidate.declaration.granularity,
      label: candidate.declaration.label,
    });
  }
  const existing = queryParams.times?.find((t): boolean => t.id === candidate.id);
  if (existing) {
    delete existing.start;
    delete existing.end;
  }
  values[candidate.id] = { start: candidate.originalValue.start, end: candidate.originalValue.end };
  return undefined;
}

function declareDimension(
  document: PageDocument,
  candidate: ParameterCandidate,
  queryParams: NonNullable<GroupedPageParams['query']>,
  values: OriginalValues,
): Failure | undefined {
  const names = new Set(candidate.locations.map((l): string | undefined => l.queryField));
  if (names.size !== 1 || !candidate.locations[0].queryField) {
    return fail('分组维度参数的查询字段必须一致');
  }
  if (
    candidate.locations.some((location): boolean => {
      const ds = document.dataSources[location.dataSourceId];
      return (
        ds.source.type === 'query' &&
        Object.values(ds.source.query.filterBindings ?? {}).some((binding): boolean =>
          bindingQueryFields(binding).includes(location.queryField ?? ''),
        )
      );
    })
  ) {
    return fail('分组维度不能与页内筛选共同控制');
  }
  (queryParams.dimensions ??= []).push({
    id: candidate.id,
    dim_name: candidate.locations[0].queryField,
    label: candidate.declaration.label,
  });
  values[candidate.id] = Array.isArray(candidate.originalValue)
    ? [...candidate.originalValue]
    : [String(candidate.originalValue)];
  return undefined;
}

function applyCandidate(
  document: PageDocument,
  candidate: ParameterCandidate,
  values: OriginalValues,
): Failure | undefined {
  const declarationError = declareCandidate(document, candidate, values);
  if (declarationError) {
    return declarationError;
  }
  let dateFilterId: string | undefined;
  if (candidate.declaration.type === 'timeRange') {
    const filter = configureDateFilter(document, candidate);
    if (!filter.ok) {
      return filter;
    }
    dateFilterId = filter.id;
    if (documentLayoutForm(document) !== 'dashboard') {
      placeDateFilter(document, candidate, dateFilterId);
    }
  }
  for (const location of candidate.locations) {
    const issue =
      dateFilterId === undefined
        ? bindDimensionLocation(document, candidate, location)
        : bindDateLocation(document, candidate, location, dateFilterId);
    if (issue) {
      return issue;
    }
  }
  return undefined;
}

function availableId(base: string, occupied: ReadonlySet<string>): string {
  let id = base;
  let suffix = 2;
  while (occupied.has(id)) {
    id = `${base}-${suffix++}`;
  }
  return id;
}

function extractFixedPeriodMode(
  filter: NonNullable<PageDocument['filters']>[number],
): 'year' | 'quarter' | 'month' | undefined {
  if (filter.type !== 'timeRange' || filter.display !== 'period') {
    return undefined;
  }
  if (!isPeriodSelection(filter.default) || filter.default.mode === 'last12Months') {
    return undefined;
  }
  return filter.default.mode;
}

function configureDateFilter(
  document: PageDocument,
  candidate: ParameterCandidate,
): { ok: true; id: string } | Failure {
  const { granularity } = candidate.declaration;
  if (!granularity) {
    return fail('分组参数不支持此提取类型');
  }
  let id = candidate.locations.find((l): string | undefined => l.filterId)?.filterId;
  if (!id) {
    id = availableId(`${candidate.id}-filter`, new Set((document.filters ?? []).map((f): string => f.id)));
    const original = candidate.originalValue as { start: string; end: string };
    (document.filters ??= []).push(
      original.start === original.end
        ? {
            id,
            type: 'timePoint',
            granularity,
            label: candidate.declaration.label,
            required: true,
            initialParam: candidate.id,
          }
        : {
            id,
            type: 'timeRange',
            precision: granularity,
            label: candidate.declaration.label,
            required: true,
            initialParam: candidate.id,
          },
    );
  } else {
    const filter = document.filters?.find((f): boolean => f.id === id);
    if (filter?.type !== 'timeRange' && filter?.type !== 'timePoint') {
      return fail('日期筛选类型不匹配');
    }
    if (filter.type === 'timeRange') {
      const initialMode = extractFixedPeriodMode(filter);
      if (initialMode) {
        filter.initialMode = initialMode;
      }
    }
    delete filter.default;
    filter.initialParam = candidate.id;
    filter.required = true;
  }
  return { ok: true, id };
}

function ensureReportHeader(document: PageDocument, dateFilterId: string): Header {
  const headers = document.sections
    .flatMap((section): Component[] => section.components)
    .filter((c): c is ReportHeaderComponent => c.type === 'reportHeader');
  const existing =
    headers.find((c): boolean | undefined => c.type === 'reportHeader' && c.props.filterIds?.includes(dateFilterId)) ??
    headers[0];
  if (existing) {
    return existing;
  }
  const id = availableId(
    'report-header',
    new Set(flattenPageComponents(document).map((c): string => c.id)),
  );
  const header: Header = {
    id,
    type: 'reportHeader',
    layout: { span: 12 },
    props: { title: document.meta?.title ?? document.id },
  };
  const sectionId = availableId(`${id}-section`, new Set(document.sections.map((s): string => s.id)));
  document.sections.unshift({ id: sectionId, components: [header] });
  return header;
}

function matchesOriginalAsOfCaption(
  value: unknown,
  original: { start: string; end: string },
): boolean {
  return (
    typeof value === 'string' &&
    (value === original.start || value === `${original.start} 至 ${original.end}`)
  );
}

function placeDateFilter(
  document: PageDocument,
  candidate: ParameterCandidate,
  dateFilterId: string,
): void {
  const header = ensureReportHeader(document, dateFilterId);
  header.props.filterIds = [...new Set([...(header.props.filterIds ?? []), dateFilterId])];
  // Placement does not own authored text; replace only matching literal date captions.
  const original = candidate.originalValue as { start: string; end: string };
  const value = header.props.asOf?.value;
  if (!header.props.asOf || matchesOriginalAsOfCaption(value, original)) {
    header.props.asOf = {
      label: header.props.asOf?.label ?? '当前期间',
      value: { filter: dateFilterId, format: 'period' } as unknown as string,
    };
  }
}

function bindDimensionLocation(
  document: PageDocument,
  candidate: ParameterCandidate,
  location: Location,
): Failure | undefined {
  if (!replaceExistingValue(document, location.path, { param: candidate.id })) {
    return fail('参数位置已改变，须重新提取', location.path);
  }
  const ds = document.dataSources[location.dataSourceId];
  if (ds.source.type !== 'query') {
    return undefined;
  }
  for (const [id, binding] of Object.entries(ds.source.query.filterBindings ?? {})) {
    if (!bindingQueryFields(binding).includes(location.queryField ?? '')) {
      continue;
    }
    const filter = document.filters?.find((f): boolean => f.id === id);
    if (filter?.type !== 'dimension') {
      return fail('维度筛选类型不匹配');
    }
    const value = Array.isArray(candidate.originalValue)
      ? candidate.originalValue
      : [candidate.originalValue];
    if (filter.default && canonicalizeJson(filter.default) !== canonicalizeJson(value)) {
      return fail('筛选初值与已验证查询不同，须先确认查询基线');
    }
    delete filter.default;
    filter.initialParam = candidate.id;
  }
  return undefined;
}

function bindDateLocation(
  document: PageDocument,
  candidate: ParameterCandidate,
  location: Location,
  dateFilterId: string,
): Failure | undefined {
  const source = document.dataSources[location.dataSourceId].source;
  if (source.type !== 'query') {
    return fail('来源查询已改变');
  }
  if (location.filterId) {
    return undefined;
  }
  if (location.datePredicate && location.queryField) {
    const filter = dqeRecord(ordinaryQuery(source.query).body.dsl_list[0].filter);
    if (!Array.isArray(filter.dims)) {
      return fail('来源查询已改变');
    }
    filter.dims = filter.dims.filter((dim): boolean => dqeRecord(dim).dim_name !== location.queryField);
    (source.query.filterBindings ??= {})[dateFilterId] = {
      target: 'timePoint',
      queryField: location.queryField,
      valueFormat: location.valueFormat,
    };
    return undefined;
  }
  const time = dqeRecord(dqeRecord(ordinaryQuery(source.query).body.dsl_list[0].filter).time);
  delete time.start;
  delete time.end;
  const original = candidate.originalValue as { start: string; end: string };
  const dateBinding = (): DqeFilterBinding => {
    if (original.start !== original.end) {
      return { target: 'time' };
    }
    return {
      target: 'time',
      window: {
        kind: 'period',
        unit: candidate.declaration.granularity === 'month' ? 'month' : 'day',
      },
    };
  };
  (source.query.filterBindings ??= {})[dateFilterId] = dateBinding();
  return undefined;
}

function originalStrings(candidate: ParameterCandidate): string[] {
  const value = candidate.originalValue;
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value;
  }
  return typeof value === 'object' ? [value.start, value.end] : [];
}

function remainingLiteralPaths(document: PageDocument, selected: ParameterCandidate[]): string[] {
  const pending: string[] = [];
  const collect = (text: string, path: string): void => {
    if (
      selected.some((candidate): boolean => originalStrings(candidate).some((value): boolean => text.includes(value)))
    ) {
      pending.push(path);
    }
  };
  walkText(document.sections, '/sections', collect);
  walkText(document.meta, '/meta', collect);
  return pending;
}

function discardInitialData(document: PageDocument): void {
  for (const ds of Object.values(document.dataSources)) {
    if (ds.source.type !== 'inline') {
      delete ds.source.initial;
    }
  }
}

type RestorableLocation = Location & { queryField: string };
interface RestoredDimension {
  candidate: ParameterCandidate;
  location: RestorableLocation;
  index: number;
}

function needsDimensionRestore(
  location: Location,
  id: string,
  query: DqeQueryDefinition,
): location is RestorableLocation {
  return (
    !location.filterId &&
    location.dataSourceId === id &&
    !!location.queryField &&
    Object.values(query.filterBindings ?? {}).some(
      (binding): boolean =>
        bindingQueryFields(binding).includes(location.queryField ?? '') ||
        (binding.target === 'timePoint' && binding.queryField === location.queryField),
    )
  );
}

function restoredDimensionValues(
  candidate: ParameterCandidate,
  location: Location,
): Array<string | number | boolean> {
  const original = candidate.originalValue;
  if (typeof original === 'object' && !Array.isArray(original)) {
    return [original.start.replaceAll('-', location.valueFormat === 'compact' ? '' : '-')];
  }
  return Array.isArray(original) ? original : [original];
}

function restoreOriginalBody(
  query: DqeQueryDefinition,
  selected: ParameterCandidate[],
  id: string,
): DqeRequestBody {
  const body = structuredClone(ordinaryQuery(query).body);
  const filter = dqeRecord(body.dsl_list[0].filter);
  const restored = selected
    .flatMap((candidate): RestoredDimension[] =>
      candidate.locations
        .filter((location): location is RestorableLocation => needsDimensionRestore(location, id, query))
        .map((location): RestoredDimension => ({
          candidate,
          location,
          index: Number(location.path.split('/').at(-2)),
        })),
    )
    .sort((a, b): number => a.index - b.index);
  for (const { candidate, location, index } of restored) {
    filter.dims ??= [];
    const dimensions = filter.dims;
    if (!Array.isArray(dimensions)) {
      throw new Error('已校验的维度查询缺少维度列表');
    }
    dimensions.splice(index, 0, {
      dim_name: location.queryField,
      dim_value_list: restoredDimensionValues(candidate, location),
    });
    body.dsl_list[0].filter = filter;
  }
  restoreOriginalTimes(filter, selected, id);
  return body;
}

function isDirectTimeRangeLocation(
  candidate: ParameterCandidate,
  location: Location,
  id: string,
): boolean {
  if (candidate.declaration.type !== 'timeRange' || location.dataSourceId !== id) {
    return false;
  }
  return !location.filterId && !location.datePredicate;
}

function restoreOriginalTimes(
  filter: Record<string, unknown>,
  selected: ParameterCandidate[],
  id: string,
): void {
  for (const candidate of selected) {
    for (const location of candidate.locations) {
      if (!isDirectTimeRangeLocation(candidate, location, id)) {
        continue;
      }
      const original = candidate.originalValue as { start: string; end: string };
      const time = filter.time;
      if (record(time)) {
        time.start = original.start;
        time.end = original.end;
      }
    }
  }
}

function originalQueryError(
  before: PageDocument,
  after: PageDocument,
  selected: ParameterCandidate[],
): Failure | undefined {
  for (const id of new Set(selected.flatMap((c): string[] => c.coveredQueries))) {
    const previous = before.dataSources[id].source;
    const next = after.dataSources[id].source;
    if (previous.type !== 'query' || next.type !== 'query') {
      return fail('来源查询已改变');
    }
    // Filter-owned targets are compared with their initialized values reinstated.
    if (
      canonicalizeJson(restoreOriginalBody(next.query, selected, id)) !==
      canonicalizeJson(ordinaryQuery(previous.query).body)
    ) {
      return fail('原值回填与已验证查询不等价', `/dataSources/${escapePointer(id)}`);
    }
  }
  return undefined;
}

/** Selections refer to the extracted document. A stale pointer must never create new fields. */
function replaceExistingValue(root: unknown, path: string, value: unknown): boolean {
  if (!path.startsWith('/')) {
    return false;
  }
  const keys = path.slice(1).split('/');
  let target = root;
  for (const [index, segment] of keys.entries()) {
    const key = unescapePointer(segment);
    if (!target || typeof target !== 'object' || !Object.hasOwn(target, key)) {
      return false;
    }
    const parent = target as Record<string, unknown>;
    if (index === keys.length - 1) {
      parent[key] = structuredClone(value);
      return true;
    }
    target = parent[key];
  }
  return false;
}
