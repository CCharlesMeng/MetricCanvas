import {
  editDateQueryBindings,
  inferredPeriodPolicy,
  periodBindable,
  queryTime,
  type EditableDateBinding,
} from './report-date-bindings';
import { parsePage, type Page } from '@metriccanvas/page';
import {
  documentIocHeader,
  flattenPageComponents,
  type DataSource,
  type DqeQueryDefinition,
  type IocHeaderDeclaration,
  type FilterDeclaration,
  type DqeFilterBinding,
  type TimeWindow,
} from '../../page-bridge';
import {
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from './document-edit';
export interface ReportDateEdit {
  filterId: string;
  declaration?: Extract<FilterDeclaration, { type: 'timePoint' | 'timeRange' }>;
  bindings?: EditableDateBinding[];
  remove?: boolean;
}
export interface DateBindingChoice {
  id: string;
  dataSourceId: string;
  label: string;
  binding: DqeFilterBinding;
}
export function dateBindingChoices(
  draft: CanvasAuthoringDraft,
  granularity: 'month' | 'date',
  range: boolean,
  window: TimeWindow,
  period = false,
): DateBindingChoice[] {
  const parsed = parsePage(draft.pageDocument);
  if (!parsed.ok) {
    return [];
  }
  const selection = { granularity, range, window, period };
  return Object.entries(parsed.page.dataSources).flatMap(([id, source]): DateBindingChoice[] =>
    dateSourceChoices(id, source, selection),
  );
}
function dateSourceChoices(
  id: string,
  source: DataSource,
  { granularity, range, window, period }: {
    granularity: 'month' | 'date';
    range: boolean;
    window: TimeWindow;
    period: boolean;
  },
): DateBindingChoice[] {
  if (source.source.type !== 'query') {
    return [];
  }
  const query = source.source.query;
  if (period) {
    return periodChoices(id, query);
  }
  if (query.timeModes || !query.body) {
    return [];
  }
  const choices: DateBindingChoice[] = [];
  const time = queryTime(query);
  if (time?.period === (granularity === 'month' ? 'month' : 'day')) {
    choices.push({
      id: `${id}:time`,
      dataSourceId: id,
      label: `${id} · 查询时间`,
      binding: range ? { target: 'time' } : { target: 'time', window },
    });
  }
  if (!range) {
    for (const field of Object.values(source.fields)) {
      if (
        'queryField' in field &&
        typeof field.queryField === 'string' &&
        field.role === 'dimension'
      ) {
        choices.push({
          id: `${id}:${field.queryField}`,
          dataSourceId: id,
          label: `${id} · ${field.queryField}`,
          binding: { target: 'timePoint', queryField: field.queryField, valueFormat: 'iso' },
        });
      }
    }
  }
  return choices;
}
function periodChoices(id: string, query: DqeQueryDefinition): DateBindingChoice[] {
  if (!periodBindable(query)) {
    return [];
  }
  const periodPolicy = inferredPeriodPolicy(query);
  return [
    {
      id: `${id}:time`,
      dataSourceId: id,
      label: `${id} · 查询时间`,
      binding: { target: 'time', ...(periodPolicy ? { periodPolicy } : {}) },
    },
  ];
}
interface MutableComponentNode {
  id: string;
  type: string;
  props: Record<string, unknown> & { filterIds?: string[] };
}

interface MutableSectionNode {
  id: string;
  components: MutableComponentNode[];
}

interface MutableDataSourceNode {
  source: { type: string; query?: DqeQueryDefinition; initial?: unknown };
}

interface MutableReportDocument extends Record<string, unknown> {
  schemaVersion?: string;
  filters?: FilterDeclaration[];
  sections: MutableSectionNode[];
  dataSources: Record<string, MutableDataSourceNode>;
  params?: { query?: { times?: Array<{ id: string }> } & Record<string, unknown> } & Record<
    string,
    unknown
  >;
}

function stripFilterFromReportHeader(target: MutableComponentNode, filterId: string): void {
  const ids = (target.props.filterIds ?? []).filter((id): boolean => id !== filterId);
  if (ids.length) {
    target.props.filterIds = ids;
  } else {
    delete target.props.filterIds;
  }
}

function removeReportDateFilter(
  document: MutableReportDocument,
  ioc: IocHeaderDeclaration | null,
  parsedPage: Page,
  filterId: string,
): void {
  document.filters = (document.filters ?? []).filter((f): boolean => f.id !== filterId);
  removeHeaderFilter(ioc, filterId);
  const allComponents = document.sections.flatMap((section): MutableComponentNode[] => section.components);
  for (const component of flattenPageComponents(parsedPage)) {
    if (component.type !== 'reportHeader') {
      continue;
    }
    const target = allComponents.find((c): boolean => c.id === component.id);
    if (target) {
      stripFilterFromReportHeader(target, filterId);
    }
  }
}

function upsertReportDateFilter(
  document: MutableReportDocument,
  header: MutableComponentNode | null,
  ioc: IocHeaderDeclaration | null,
  edit: ReportDateEdit,
): string | null {
  if (!edit.declaration || !edit.bindings?.length) {
    return '请选择日期形态、初值和至少一个查询目标';
  }
  if (new Set(edit.bindings.map((b): string => b.dataSourceId)).size !== edit.bindings.length) {
    return '同一查询只能选择一个日期目标';
  }
  const declaration = { ...edit.declaration, id: edit.filterId };
  document.filters = [
    ...(document.filters ?? []).filter((f): boolean => f.id !== edit.filterId),
    declaration,
  ];
  for (const section of document.sections) {
    for (const other of section.components) {
      if (other.type === 'reportHeader' && other !== header) {
        stripFilterFromReportHeader(other, edit.filterId);
      }
    }
  }
  if (header) {
    header.props.filterIds = [...new Set([...(header.props.filterIds ?? []), edit.filterId])];
    removeHeaderFilter(ioc, edit.filterId);
    return null;
  }
  if (ioc) {
    ioc.filterIds = [...new Set([...(ioc.filterIds ?? []), edit.filterId])];
  }
  return null;
}

function updateQueryDateBindings(document: MutableReportDocument, edit: ReportDateEdit): void {
  for (const [id, source] of Object.entries(document.dataSources)) {
    if (source.source.type !== 'query' || !source.source.query) {
      continue;
    }
    const binding = edit.remove ? undefined : edit.bindings?.find((b): boolean => b.dataSourceId === id);
    if (editDateQueryBindings(source.source.query, edit.filterId, binding)) {
      delete source.source.initial;
    }
  }
}

function validateReportDateEditTarget(
  document: MutableReportDocument,
  parsedPage: Page,
  locator: ComponentLocator | null,
  edit: ReportDateEdit,
): { header?: MutableComponentNode; existing?: FilterDeclaration; error?: string } {
  const header = locator
    ? document.sections
        .find((s): boolean => s.id === locator.sectionId)
        ?.components.find((c): boolean => c.id === locator.componentId)
    : undefined;
  if (!locator && parsedPage.layout !== 'dashboard') {
    return { error: '页面级日期配置仅支持 Dashboard' };
  }
  if (locator && header?.type !== 'reportHeader') {
    return { error: '请选择报告页头' };
  }
  const existing = (document.filters ?? []).find((f): boolean => f.id === edit.filterId);
  if (existing && !['timePoint', 'timeRange'].includes(existing.type)) {
    return { error: '筛选器 ID 已被其他类型占用' };
  }
  const usedByTimeModes = Object.values(parsedPage.dataSources).some(
    (source): boolean =>
      source.source.type === 'query' && source.source.query.timeModes?.filterId === edit.filterId,
  );
  if (usedByTimeModes) {
    return { error: '时间模式需通过原子时间程序配置同步修改全部查询case' };
  }
  return { header, existing };
}

/** Atomic manual configuration; the same Page contract rejects mismatched precision/ownership. */
export function editReportDate(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator | null,
  edit: ReportDateEdit,
): DocumentEditResult {
  const document = JSON.parse(JSON.stringify(draft.canvasDocument)) as MutableReportDocument;
  const parsed = parsePage(document);
  if (!parsed.ok) {
    return { ok: false, message: '页面基线无效' };
  }
  const check = validateReportDateEditTarget(document, parsed.page, locator, edit);
  if (check.error) {
    return { ok: false, message: check.error };
  }
  document.schemaVersion = parsed.page.schemaVersion;
  const ioc = (documentIocHeader(document) ?? null) as IocHeaderDeclaration | null;
  if (edit.remove) {
    removeReportDateFilter(document, ioc, parsed.page, edit.filterId);
  } else {
    const error = upsertReportDateFilter(document, check.header ?? null, ioc, edit);
    if (error) {
      return { ok: false, message: error };
    }
  }
  updateQueryDateBindings(document, edit);
  if (check.existing && 'initialParam' in check.existing && check.existing.initialParam) {
    pruneOwnedTimeParam(document, check.existing.initialParam);
  }
  return projectCanvasDraft(document);
}

/** Remove only the replaced filter's initialization declaration when it has no remaining references. */
function pruneOwnedTimeParam(document: MutableReportDocument, id: string): void {
  function consumes(node: unknown): boolean {
    if (!node || typeof node !== 'object') {
      return false;
    }
    if (Array.isArray(node)) {
      return node.some(consumes);
    }
    const obj = node as Record<string, unknown>;
    const paramBindings =
      obj.paramBindings && typeof obj.paramBindings === 'object'
        ? (obj.paramBindings as Record<string, unknown>)
        : {};
    return (
      obj.param === id ||
      obj.initialParam === id ||
      obj.sectionGroupParam === id ||
      (obj.source === 'param' && obj.id === id) ||
      Object.hasOwn(paramBindings, id) ||
      Object.entries(obj).some(([key, value]): boolean => key !== 'params' && consumes(value))
    );
  }
  if (consumes(document) || !document.params?.query?.times) {
    return;
  }
  document.params.query.times = document.params.query.times.filter((p): boolean => p.id !== id);
  if (!document.params.query.times.length) {
    delete document.params.query.times;
  }
  if (!Object.keys(document.params.query).length) {
    delete document.params.query;
  }
  if (!Object.keys(document.params).length) {
    delete document.params;
  }
}

function removeHeaderFilter(header: IocHeaderDeclaration | null, id: string): void {
  if (!header?.filterIds) {
    return;
  }
  const ids = header.filterIds.filter((value): boolean => value !== id);
  if (ids.length) {
    header.filterIds = ids;
  } else {
    delete header.filterIds;
  }
}
