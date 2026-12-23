/**
 * 创作期页面文档容错清洗算子（`page.normalize`）：
 * 执行零业务歧义的确定性清洗，不篡改业务数据载荷与输入对象，随后联动
 * `@metriccanvas/page` 的 `normalizePageDocument`、`parsePage` 与 `lintPageTables`。
 */
import { isRecord } from './analysis-types';
import { canonicalizeJson } from '../../../packages/page/src/canonical-json';
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import type { TypedError } from '../../../packages/page/src/errors';
import {
  lintPageTables,
  type TableLintFinding,
} from '../../../packages/page/src/lint/table-linter';
import { normalizePageDocument, parsePage } from '../../../packages/page/src/validate';
import {
  enrichSemanticDiagnostics,
  type EnrichedTypedError,
} from '../../../packages/page/src/validate/semantic-diagnostic-enrichment';
import { versionPolicy } from '../../../packages/page/src/version';

export interface PageAdjustment {
  code: string;
  path: string;
  detail: string;
}

export interface PageNormalizeReceipt {
  status: 'ok' | 'partial' | 'error';
  data: {
    ok: boolean;
    schemaVersion: string;
    document: Record<string, unknown>;
    adjustments: PageAdjustment[];
    errors: TypedError[];
    warnings: TableLintFinding[];
    runtimePreconditions: TableLintFinding[];
    advisories?: TableLintFinding[];
  };
  diagnostics: Array<Record<string, unknown>>;
}

function encodePointerSegment(part: string | number): string {
  return String(part).replaceAll('~', '~0').replaceAll('/', '~1');
}

function shouldSkipNullPruning(path: string, key: string): boolean {
  if (key === 'enumValues') {
    return true;
  }
  return key === 'rows' && path.startsWith('/dataSources/');
}

function pruneOptionalNulls(node: unknown, path: string, adjustments: PageAdjustment[]): void {
  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index++) {
      pruneOptionalNulls(node[index], `${path}/${index}`, adjustments);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (shouldSkipNullPruning(path, key)) {
      continue;
    }
    const childPath = `${path}/${encodePointerSegment(key)}`;
    if (value === null) {
      delete node[key];
      adjustments.push({
        code: 'OPTIONAL_NULL_OMITTED',
        path: childPath,
        detail: `已移除可选配置属性 "${key}" 上的 null 占位值`,
      });
      continue;
    }
    pruneOptionalNulls(value, childPath, adjustments);
  }
}

function defaultTopLevelLayouts(doc: Record<string, unknown>, adjustments: PageAdjustment[]): void {
  if (!Array.isArray(doc.sections)) {
    return;
  }
  for (let si = 0; si < doc.sections.length; si++) {
    const section: unknown = doc.sections[si];
    if (!isRecord(section) || !Array.isArray(section.components)) {
      continue;
    }
    for (let ci = 0; ci < section.components.length; ci++) {
      const component: unknown = section.components[ci];
      if (!isRecord(component) || component.layout !== undefined) {
        continue;
      }
      component.layout = { span: 12 };
      adjustments.push({
        code: 'COMPONENT_LAYOUT_DEFAULTED',
        path: `/sections/${si}/components/${ci}/layout`,
        detail: '顶层组件缺少 layout，已自动补全为 { span: 12 }',
      });
    }
  }
}

function normalizeSingleComponent(
  component: Record<string, unknown>,
  path: string,
  adjustments: PageAdjustment[],
): void {
  if (!isRecord(component.props)) {
    return;
  }
  if (component.type === 'table' && isRecord(component.props.defaultSort)) {
    component.props.defaultSort = [component.props.defaultSort];
    adjustments.push({
      code: 'DEFAULT_SORT_WRAPPED',
      path: `${path}/props/defaultSort`,
      detail: '已将单个 defaultSort 对象包装为单元素数组',
    });
  }
  if (component.type === 'iocHeader' && component.props.back === 'none') {
    component.props.back = false;
    adjustments.push({
      code: 'IOC_HEADER_BACK_NORMALIZED',
      path: `${path}/props/back`,
      detail: '已将 iocHeader.props.back 的 "none" 归一为 false',
    });
  }
}

function normalizeComponentProps(
  doc: Record<string, unknown>,
  adjustments: PageAdjustment[],
): void {
  walkDocumentComponents(doc, (component, path): void => {
    normalizeSingleComponent(component, path, adjustments);
  });
  if (isRecord(doc.iocHeader) && doc.iocHeader.back === 'none') {
    doc.iocHeader.back = false;
    adjustments.push({
      code: 'IOC_HEADER_BACK_NORMALIZED',
      path: '/iocHeader/back',
      detail: '已将 iocHeader.back 的 "none" 归一为 false',
    });
  }
}

function collectComponentState(doc: Record<string, unknown>): {
  ids: Set<string>;
  hasHeaderComponent: boolean;
} {
  const ids = new Set<string>();
  let hasHeaderComponent = false;
  walkDocumentComponents(doc, (component): void => {
    if (typeof component.id === 'string') {
      ids.add(component.id);
    }
    if (component.type === 'iocHeader') {
      hasHeaderComponent = true;
    }
  });
  return { ids, hasHeaderComponent };
}

function pickHeaderId(existingIds: ReadonlySet<string>): string {
  if (!existingIds.has('ioc-header')) {
    return 'ioc-header';
  }
  let suffix = 1;
  while (existingIds.has(`ioc-header-${suffix}`)) {
    suffix += 1;
  }
  return `ioc-header-${suffix}`;
}

function canMigrateRootIocHeader(doc: Record<string, unknown>): boolean {
  if (!isRecord(doc.iocHeader)) {
    return false;
  }
  if (doc.dashboardToolbar !== undefined && doc.dashboardToolbar !== 'hidden') {
    return false;
  }
  if (!Array.isArray(doc.sections) || doc.sections.length === 0) {
    return false;
  }
  const firstSection: unknown = doc.sections[0];
  return isRecord(firstSection) && Array.isArray(firstSection.components);
}

function tryMigrateLegacyRootIocHeader(
  doc: Record<string, unknown>,
  adjustments: PageAdjustment[],
): Record<string, unknown> {
  if (!canMigrateRootIocHeader(doc)) {
    return doc;
  }
  const { ids, hasHeaderComponent } = collectComponentState(doc);
  if (hasHeaderComponent) {
    return doc;
  }
  const candidate = structuredClone(doc);
  const firstSection = (candidate.sections as Array<Record<string, unknown>>)[0];
  const components = firstSection.components as unknown[];
  components.unshift({
    id: pickHeaderId(ids),
    type: 'iocHeader',
    layout: { span: 12 },
    props: structuredClone(candidate.iocHeader),
  });
  delete candidate.iocHeader;
  if (candidate.dashboardToolbar === 'hidden') {
    delete candidate.dashboardToolbar;
  }
  if (!parsePage(candidate).ok) {
    return doc;
  }
  adjustments.push({
    code: 'LEGACY_DOCUMENT_NORMALIZED',
    path: '/iocHeader',
    detail: '已将旧根级 iocHeader 自动迁移为首 section 首组件',
  });
  return candidate;
}

function applyLegacyNormalization(
  doc: Record<string, unknown>,
  adjustments: PageAdjustment[],
): Record<string, unknown> {
  let current = doc;
  const normalized = normalizePageDocument(current);
  if (normalized.ok && canonicalizeJson(normalized.document) !== canonicalizeJson(current)) {
    current = normalized.document as unknown as Record<string, unknown>;
    adjustments.push({
      code: 'LEGACY_DOCUMENT_NORMALIZED',
      path: '/',
      detail: '已通过 normalizePageDocument 完成布局与版本正规化',
    });
  }
  return tryMigrateLegacyRootIocHeader(current, adjustments);
}

interface LintDiagnostic {
  [key: string]: unknown;
  fixOptions?: string[];
  relatedPaths?: string[];
  code: string;
  path: string;
  message: string;
}

export function formatLintDiagnostics(
  warnings: readonly TableLintFinding[],
): Array<Record<string, unknown>> {
  return warnings.map((warning): LintDiagnostic => ({
    code: warning.code,
    path: warning.path,
    message: warning.message,
    ...(warning.relatedPaths ? { relatedPaths: [...warning.relatedPaths] } : {}),
    ...(warning.fixOptions ? { fixOptions: [...warning.fixOptions] } : {}),
  }));
}

export function formatParseErrorDiagnostics(
  errors: readonly TypedError[],
): Array<Record<string, unknown>> {
  return enrichSemanticDiagnostics(errors).map((error: EnrichedTypedError): LintDiagnostic => ({
    code: error.code ?? error.type,
    path: error.path,
    message: error.message,
    ...(error.relatedPaths ? { relatedPaths: [...error.relatedPaths] } : {}),
    ...(error.fixOptions ? { fixOptions: [...error.fixOptions] } : {}),
    ...(error.invariantId ? { invariantId: error.invariantId } : {}),
  }));
}

const FIXED_TIME_KEYS = ['period', 'start', 'end', 'window', 'param'] as const;

function isPlainPeriodTimeBinding(binding: unknown): boolean {
  if (!isRecord(binding) || binding.target !== 'time') {
    return false;
  }
  return (
    binding.periodComparison === undefined &&
    binding.queryField === undefined &&
    binding.valueFormat === undefined &&
    binding.window === undefined
  );
}

function collectPeriodFilterIds(doc: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  if (Array.isArray(doc.filters)) {
    for (const item of doc.filters as readonly unknown[]) {
      if (!isRecord(item) || typeof item.id !== 'string') {
        continue;
      }
      if (item.type === 'timeRange' && item.display === 'period') {
        ids.add(item.id);
      }
    }
  }
  walkDocumentComponents(doc, (component): void => {
    if (component.type !== 'iocHeader' || !isRecord(component.props)) {
      return;
    }
    const controls = component.props.components;
    if (Array.isArray(controls) && controls.some((ctrl): boolean => isRecord(ctrl) && ctrl.type === 'periodFilter')) {
      ids.add('mtime');
    }
  });
  return ids;
}

function stripFixedTimeKeysFromDsl(
  dsl: unknown,
  path: string,
  adjustments: PageAdjustment[],
): void {
  if (!isRecord(dsl) || !isRecord(dsl.filter) || !isRecord(dsl.filter.time)) {
    return;
  }
  const timeObj = dsl.filter.time;
  const removed = FIXED_TIME_KEYS.filter((key): boolean => key in timeObj);
  if (removed.length === 0) {
    return;
  }
  for (const key of removed) {
    delete timeObj[key];
  }
  if (!('is_aggregate' in timeObj)) {
    timeObj.is_aggregate = 0;
  }
  adjustments.push({
    code: 'PERIOD_FILTER_FIXED_TIME_STRIPPED',
    path,
    detail: `绑定期间筛选器时已自动移除查询体 filter.time 中互斥的 ${removed.join('/')}，仅保留 is_aggregate`,
  });
}

function normalizeDimensionFilterDefaults(
  doc: Record<string, unknown>,
  adjustments: PageAdjustment[],
): void {
  if (!Array.isArray(doc.filters)) {
    return;
  }
  for (let i = 0; i < doc.filters.length; i++) {
    const item: unknown = doc.filters[i];
    if (!isRecord(item) || item.type !== 'dimension') {
      continue;
    }
    if (typeof item.default === 'string' && item.default.trim().length > 0) {
      item.default = [item.default];
      adjustments.push({
        code: 'DIMENSION_FILTER_DEFAULT_WRAPPED',
        path: `/filters/${i}/default`,
        detail: '维度筛选器 default 须为字符串数组，已自动包装为单元素数组',
      });
    }
  }
}

function normalizePeriodBoundQueryTimes(
  doc: Record<string, unknown>,
  adjustments: PageAdjustment[],
): void {
  const periodIds = collectPeriodFilterIds(doc);
  if (periodIds.size === 0 || !isRecord(doc.dataSources)) {
    return;
  }
  for (const [sourceId, entry] of Object.entries(doc.dataSources)) {
    if (!isRecord(entry) || !isRecord(entry.source) || entry.source.type !== 'query') {
      continue;
    }
    const query = entry.source.query;
    if (!isRecord(query) || !isRecord(query.filterBindings) || !isRecord(query.body)) {
      continue;
    }
    const hasPeriodBinding = Object.entries(query.filterBindings).some(
      ([filterId, binding]): boolean => periodIds.has(filterId) && isPlainPeriodTimeBinding(binding),
    );
    if (!hasPeriodBinding || !Array.isArray(query.body.dsl_list) || query.body.dsl_list.length === 0) {
      continue;
    }
    stripFixedTimeKeysFromDsl(
      query.body.dsl_list[0],
      `/dataSources/${encodePointerSegment(sourceId)}/source/query/body/dsl_list/0/filter/time`,
      adjustments,
    );
  }
}

function stripSourceInitialRows(doc: Record<string, unknown>, adjustments: PageAdjustment[]): void {
  if (!isRecord(doc.dataSources)) {
    return;
  }
  for (const [sourceId, entry] of Object.entries(doc.dataSources)) {
    if (!isRecord(entry) || !isRecord(entry.source) || !('initial' in entry.source)) {
      continue;
    }
    delete entry.source.initial;
    adjustments.push({
      code: 'DASHBOARD_INITIAL_OMITTED',
      path: `/dataSources/${encodePointerSegment(sourceId)}/source/initial`,
      detail: 'Dashboard 创作态已裁剪 source.initial，已自动省略初始静态数据，由运行时发起实时查询',
    });
  }
}

export function normalizeAuthoringPage(
  rawDocument: Record<string, unknown>,
  options?: { stripInitial?: boolean },
): PageNormalizeReceipt {
  let doc = structuredClone(rawDocument);
  const adjustments: PageAdjustment[] = [];
  if (options?.stripInitial === true) {
    stripSourceInitialRows(doc, adjustments);
  }
  pruneOptionalNulls(doc, '', adjustments);
  defaultTopLevelLayouts(doc, adjustments);
  normalizeDimensionFilterDefaults(doc, adjustments);
  normalizeComponentProps(doc, adjustments);
  normalizePeriodBoundQueryTimes(doc, adjustments);
  doc = applyLegacyNormalization(doc, adjustments);

  const parsed = parsePage(doc);
  const errors = parsed.ok ? [] : enrichSemanticDiagnostics(parsed.errors);
  const lint = lintPageTables(doc);
  let status: PageNormalizeReceipt['status'];
  if (errors.length > 0) {
    status = 'error';
  } else if (lint.ok) {
    status = 'ok';
  } else {
    status = 'partial';
  }
  const diagnostics =
    errors.length > 0 ? formatParseErrorDiagnostics(errors) : formatLintDiagnostics(lint.warnings);

  return {
    status,
    data: {
      ok: errors.length === 0 && lint.ok,
      schemaVersion:
        typeof doc.schemaVersion === 'string' ? doc.schemaVersion : versionPolicy.current,
      document: doc,
      adjustments,
      errors,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
      ...(lint.advisories?.length ? { advisories: lint.advisories } : {}),
    },
    diagnostics,
  };
}
