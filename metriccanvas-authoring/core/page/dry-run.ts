/**
 * Pure offline pre-flight check operator (`page.dry-run`) for both Dashboard and Report profiles.
 * Applies optional RFC 6902 JSON Patch in memory without mutating input, runs unified
 * profile validation + static cross-node lint + optional `sampleRowsBySource` map region check,
 * and returns structured diagnostics with `scope`, `relatedPaths`, `fixOptions`, `invariantId`,
 * and `autoFixable`.
 */
import { canonicalizeJson, versionPolicy } from '../../../packages/page/src/index';
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import { BUILTIN_MAP_REGION_SETS } from '../../../packages/page/src/lint/map-region-names';
import {
  lintPageTables,
  type TableLintFinding,
} from '../../../packages/page/src/lint/table-linter';
import { unescapePointer } from '../../../packages/page/src/json-pointer';
import { isRecord } from './analysis-types';
import { normalizeAuthoringPage, type PageAdjustment } from './authoring-tolerance';
import { lintPageIntent, type PageIntentCheck } from './intent-lint';

export interface DryRunFinding {
  severity: 'error' | 'warning' | 'advisory' | 'precondition';
  code: string;
  scope: 'single-node' | 'cross-node' | 'runtime-precondition';
  path: string;
  message: string;
  relatedPaths?: string[];
  fixOptions?: string[];
  invariantId?: string;
  autoFixable: boolean;
}

export interface MapCoverageSummary {
  componentId: string;
  map: 'china' | 'world';
  sourceId: string;
  matched: number;
  total: number;
  unresolvedSample: string[];
}

export interface DryRunValidateResult {
  errors: Array<Record<string, unknown>>;
}

export interface DryRunReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

interface JsonPatchOp {
  op: string;
  path: string;
  from?: string;
  value?: unknown;
}

const FORBIDDEN_SEGMENTS = new Set(['__proto__', 'constructor', 'prototype']);

const AUTO_FIXABLE_CODES = new Set([
  'PERIOD_POLICY_TIME_CONFLICT',
  'PERIOD_TIME_FIXED_CONFLICT',
  'FILTER_DEFAULT_MUST_BE_ARRAY',
  'UNKNOWN_FIELD',
]);

// Tuple: [invariantId, isCrossNode (1 | 0)]
const CODE_META: Readonly<Record<string, readonly [string, 0 | 1]>> = {
  PERIOD_POLICY_TIME_CONFLICT: ['mtime-binding-vs-dsl-time', 1],
  PERIOD_POLICY_TIME_REQUIRED: ['mtime-binding-vs-dsl-time', 1],
  PERIOD_TIME_FIXED_CONFLICT: ['mtime-binding-vs-dsl-time', 1],
  PERIOD_TIME_PRECISION_MISMATCH: ['mtime-binding-vs-dsl-time', 1],
  QUERY_MODES_MUTUAL_EXCLUSION: ['query-modes-vs-body', 1],
  QUERY_MODES_SELECTOR_INVALID: ['query-modes-vs-body', 1],
  QUERY_MODES_CASES_INCOMPLETE: ['query-modes-vs-body', 1],
  QUERY_MODES_FIELD_MAPPING_MISMATCH: ['query-modes-vs-body', 1],
  IOC_HEADER_BUILTIN_FILTER_DUPLICATE: ['ioc-header-builtin-no-duplicate', 1],
  IOC_HEADER_FILTER_GROUP_DUPLICATE: ['filter-group-vs-ioc-header', 1],
  IOC_HEADER_FILTER_NO_CONSUMER: ['ioc-header-filter-consumer-closure', 1],
  IOC_HEADER_FILTER_NOT_DECLARED: ['ioc-header-filter-consumer-closure', 0],
  IOC_HEADER_DIMENSION_NO_CANDIDATES: ['untrusted-dimension-filter-blocks-queries', 1],
  FILTER_GROUP_UNDECLARED_FILTER: ['filter-group-vs-ioc-header', 0],
  FILTER_GROUP_NO_QUERY_CONSUMER: ['filter-group-vs-ioc-header', 1],
  CURRENCY_FILTER_DROPDOWN_FORBIDDEN: ['currency-filter-tabs-required', 1],
  HIERARCHY_FILTER_MISSING_LEVEL_BINDING: ['hierarchy-filter-level-query-fields', 1],
  MAP_NAME_MAP_UNKNOWN_TARGET: ['map-chart-region-namespace-alignment', 1],
  MAP_HIERARCHY_FILTER_MISMATCH: ['map-chart-region-namespace-alignment', 1],
  MAP_REGION_UNRESOLVED: ['map-chart-region-namespace-alignment', 1],
  METRIC_SECONDARY_ROW_CHANGE_FIELD: ['metric-card-variant-rows', 0],
  METRIC_BARE_CHANGE_CARD: ['metric-card-variant-rows', 0],
  TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION: ['table-remote-pagination-no-default-sort', 1],
  TABLE_SORTABLE_NOT_IN_ORDERING: ['table-remote-pagination-no-default-sort', 1],
  TABLE_SORTABLE_NON_PAGE_SELECTING_MEMBER: ['table-remote-pagination-no-default-sort', 1],
  PLAIN_SECTION_BARE_CHART: ['plain-section-no-bare-chart', 1],
  UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES: ['untrusted-dimension-filter-blocks-queries', 1],
  FILTER_DIMS_INVALID: ['dqe-filter-dims-metrics-keys', 0],
  FILTER_METRICS_INVALID: ['dqe-filter-dims-metrics-keys', 0],
  GROUPED_QUERY_FIELDS_FORBIDDEN: ['flat-query-fields-dict', 0],
};

function parsePointerSegments(pointer: string): string[] | null {
  if (pointer === '') {
    return [];
  }
  if (!pointer.startsWith('/')) {
    return null;
  }
  const segments = pointer.slice(1).split('/').map(unescapePointer);
  return segments.some((seg): boolean => FORBIDDEN_SEGMENTS.has(seg)) ? null : segments;
}

function parseArrayIndex(segment: string, length: number, allowEnd: boolean): number | null {
  if (segment === '-') {
    return allowEnd ? length : null;
  }
  if (!/^(?:0|[1-9]\d*)$/.test(segment)) {
    return null;
  }
  const idx = Number.parseInt(segment, 10);
  return idx <= (allowEnd ? length : length - 1) ? idx : null;
}

function resolveContainer(
  root: unknown,
  segments: readonly string[],
): { parent: Record<string, unknown> | unknown[]; key: string } | null {
  if (segments.length === 0) {
    return null;
  }
  let cursor: unknown = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    if (Array.isArray(cursor)) {
      const idx = parseArrayIndex(seg, cursor.length, false);
      if (idx === null) {
        return null;
      }
      cursor = cursor[idx];
      continue;
    }
    if (!isRecord(cursor) || !Object.hasOwn(cursor, seg)) {
      return null;
    }
    cursor = cursor[seg];
  }
  if (!Array.isArray(cursor) && !isRecord(cursor)) {
    return null;
  }
  return { parent: cursor, key: segments[segments.length - 1] };
}

function readPointerValue(
  root: unknown,
  segments: readonly string[],
): { found: boolean; value?: unknown } {
  if (segments.length === 0) {
    return { found: true, value: root };
  }
  const target = resolveContainer(root, segments);
  if (!target) {
    return { found: false };
  }
  if (Array.isArray(target.parent)) {
    const idx = parseArrayIndex(target.key, target.parent.length, false);
    return idx === null ? { found: false } : { found: true, value: target.parent[idx] };
  }
  return Object.hasOwn(target.parent, target.key)
    ? { found: true, value: target.parent[target.key] }
    : { found: false };
}

function applyAdd(
  root: unknown,
  segments: readonly string[],
  value: unknown,
): { ok: true; next: unknown } | { ok: false; message: string } {
  if (segments.length === 0) {
    return { ok: true, next: structuredClone(value) };
  }
  const target = resolveContainer(root, segments);
  if (!target) {
    return { ok: false, message: 'Patch 目标父路径不存在' };
  }
  if (Array.isArray(target.parent)) {
    const idx = parseArrayIndex(target.key, target.parent.length, true);
    if (idx === null) {
      return { ok: false, message: `非法数组索引 "${target.key}"` };
    }
    target.parent.splice(idx, 0, structuredClone(value));
    return { ok: true, next: root };
  }
  target.parent[target.key] = structuredClone(value);
  return { ok: true, next: root };
}

function applyRemove(
  root: unknown,
  segments: readonly string[],
): { ok: true; next: unknown; removed: unknown } | { ok: false; message: string } {
  const target = resolveContainer(root, segments);
  if (!target) {
    return { ok: false, message: 'Patch remove 目标路径不存在' };
  }
  if (Array.isArray(target.parent)) {
    const idx = parseArrayIndex(target.key, target.parent.length, false);
    if (idx === null) {
      return { ok: false, message: `数组索引越界 "${target.key}"` };
    }
    const [removed] = target.parent.splice(idx, 1);
    return { ok: true, next: root, removed };
  }
  if (!Object.hasOwn(target.parent, target.key)) {
    return { ok: false, message: `属性 "${target.key}" 不存在` };
  }
  const removed = target.parent[target.key];
  delete target.parent[target.key];
  return { ok: true, next: root, removed };
}

function applyReplace(
  root: unknown,
  segments: readonly string[],
  value: unknown,
): { ok: true; next: unknown } | { ok: false; message: string } {
  if (segments.length === 0) {
    return { ok: true, next: structuredClone(value) };
  }
  const target = resolveContainer(root, segments);
  if (!target) {
    return { ok: false, message: 'Patch replace 目标路径不存在' };
  }
  if (Array.isArray(target.parent)) {
    const idx = parseArrayIndex(target.key, target.parent.length, false);
    if (idx === null) {
      return { ok: false, message: `数组索引越界 "${target.key}"` };
    }
    target.parent[idx] = structuredClone(value);
    return { ok: true, next: root };
  }
  if (!Object.hasOwn(target.parent, target.key)) {
    return { ok: false, message: `属性 "${target.key}" 不存在` };
  }
  target.parent[target.key] = structuredClone(value);
  return { ok: true, next: root };
}

function applySinglePatchOp(
  root: unknown,
  op: JsonPatchOp,
): { ok: true; next: unknown } | { ok: false; message: string } {
  const segments = parsePointerSegments(op.path);
  if (!segments) {
    return { ok: false, message: `非法 JSON Pointer 路径 "${op.path}"` };
  }
  if (op.op === 'add') {
    return applyAdd(root, segments, op.value);
  }
  if (op.op === 'remove') {
    return applyRemove(root, segments);
  }
  if (op.op === 'replace') {
    return applyReplace(root, segments, op.value);
  }
  if (op.op === 'test') {
    const current = readPointerValue(root, segments);
    return current.found && canonicalizeJson(current.value) === canonicalizeJson(op.value)
      ? { ok: true, next: root }
      : { ok: false, message: 'Patch test 断言与当前文档值不匹配' };
  }
  if (op.op === 'copy' || op.op === 'move') {
    if (typeof op.from !== 'string') {
      return { ok: false, message: `Patch ${op.op} 缺少 from 路径` };
    }
    const fromSegments = parsePointerSegments(op.from);
    if (!fromSegments) {
      return { ok: false, message: `非法 from 路径 "${op.from}"` };
    }
    if (op.op === 'copy') {
      const read = readPointerValue(root, fromSegments);
      return read.found
        ? applyAdd(root, segments, read.value)
        : { ok: false, message: 'copy from 路径不存在' };
    }
    const removed = applyRemove(root, fromSegments);
    return removed.ok ? applyAdd(removed.next, segments, removed.removed) : removed;
  }
  return { ok: false, message: `不支持的 RFC 6902 操作 "${op.op}"` };
}

function applyJsonPatch(
  document: unknown,
  rawPatch: readonly unknown[],
):
  | { ok: true; document: Record<string, unknown> }
  | { ok: false; opIndex: number; path: string; message: string } {
  let current: unknown = structuredClone(document);
  for (let i = 0; i < rawPatch.length; i++) {
    const op = rawPatch[i];
    if (!isRecord(op) || typeof op.op !== 'string' || typeof op.path !== 'string') {
      return {
        ok: false,
        opIndex: i,
        path: `/patch/${i}`,
        message: 'Patch 条目必须包含字符串 op 与 path',
      };
    }
    const applied = applySinglePatchOp(current, op as unknown as JsonPatchOp);
    if (!applied.ok) {
      return { ok: false, opIndex: i, path: op.path, message: applied.message };
    }
    current = applied.next;
  }
  if (!isRecord(current)) {
    return {
      ok: false,
      opIndex: rawPatch.length - 1,
      path: '/',
      message: 'Patch 后的文档根节点必须为 JSON 对象',
    };
  }
  return { ok: true, document: current };
}

function bindingFieldId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (isRecord(value) && typeof value.field === 'string' && value.field.length > 0) {
    return value.field;
  }
  return undefined;
}

function resolveRowKeyForField(
  doc: Record<string, unknown>,
  sourceId: string,
  fieldId: string,
): string {
  const dataSources = isRecord(doc.dataSources) ? doc.dataSources : {};
  const ds = isRecord(dataSources[sourceId]) ? dataSources[sourceId] : undefined;
  const fields = ds && isRecord(ds.fields) ? ds.fields : undefined;
  const fieldDef = fields && isRecord(fields[fieldId]) ? fields[fieldId] : undefined;
  return typeof fieldDef?.queryField === 'string' && fieldDef.queryField.length > 0
    ? fieldDef.queryField
    : fieldId;
}

function scanMapRowMatches(
  rows: readonly unknown[],
  queryKey: string,
  nameFieldId: string,
  nameMap: Record<string, unknown>,
  regionSet: ReadonlySet<string>,
): { matched: number; total: number; unresolved: string[] } {
  const unresolved: string[] = [];
  const unresolvedSeen = new Set<string>();
  let total = 0;
  let matched = 0;
  for (const row of rows) {
    if (!isRecord(row)) {
      continue;
    }
    const rawVal = row[queryKey] ?? row[nameFieldId];
    if (typeof rawVal !== 'string' || !rawVal.trim()) {
      continue;
    }
    total += 1;
    const mapped = typeof nameMap[rawVal] === 'string' ? nameMap[rawVal] : rawVal;
    if (regionSet.has(mapped)) {
      matched += 1;
      continue;
    }
    if (!unresolvedSeen.has(rawVal)) {
      unresolvedSeen.add(rawVal);
      if (unresolved.length < 10) {
        unresolved.push(rawVal);
      }
    }
  }
  return { matched, total, unresolved };
}

function buildMapUnresolvedFinding(coverage: MapCoverageSummary, compPath: string): DryRunFinding {
  const isZeroMatch = coverage.matched === 0 && coverage.total > 0;
  return {
    severity: 'warning',
    code: 'MAP_REGION_UNRESOLVED',
    scope: 'cross-node',
    path: `${compPath}/props/nameField`,
    relatedPaths: [`/dataSources/${coverage.sourceId}`, `${compPath}/props/nameMap`],
    message: `mapChart "${coverage.componentId}"（底图 "${coverage.map}"）样本行命中 ${coverage.matched}/${coverage.total}，存在未命中底图名空间的取值：${coverage.unresolvedSample.join('、')}`,
    fixOptions: isZeroMatch
      ? [
          '样本行 0 命中底图，极可能存在粒度错配（如地区部/大区/代表处喂入 world/china 底图）；请改用 barChart / rankingCard / table 呈现',
          `若确属别名差异，先读 content.read(topic="protocols", key="map-regions") 核对 "${coverage.map}" 标准名并补齐 props.nameMap`,
        ]
      : [
          `通过 content.read(topic="protocols", key="map-regions") 核对 "${coverage.map}" 标准名，在 ${compPath}/props/nameMap 补齐未命中别名`,
        ],
    invariantId: 'map-chart-region-namespace-alignment',
    autoFixable: false,
  };
}

function extractMapTarget(
  component: Record<string, unknown>,
  sampleRowsBySource: Record<string, unknown>,
): {
  mapKind: 'china' | 'world';
  sourceId: string;
  nameFieldId: string;
  nameMap: Record<string, unknown>;
  rows: readonly unknown[];
} | null {
  const props = isRecord(component.props) ? component.props : undefined;
  const data = isRecord(component.data) ? component.data : undefined;
  const mapKind = props?.map;
  const sourceId = data?.main;
  if ((mapKind !== 'china' && mapKind !== 'world') || typeof sourceId !== 'string') {
    return null;
  }
  const rows = sampleRowsBySource[sourceId];
  const nameFieldId = bindingFieldId(props?.nameField);
  if (!Array.isArray(rows) || rows.length === 0 || !nameFieldId) {
    return null;
  }
  return {
    mapKind,
    sourceId,
    nameFieldId,
    nameMap: isRecord(props?.nameMap) ? props.nameMap : {},
    rows,
  };
}

function evaluateMapComponentRows(
  component: Record<string, unknown>,
  compPath: string,
  doc: Record<string, unknown>,
  sampleRowsBySource: Record<string, unknown>,
): { coverage?: MapCoverageSummary; finding?: DryRunFinding } {
  const target = extractMapTarget(component, sampleRowsBySource);
  if (!target) {
    return {};
  }
  const queryKey = resolveRowKeyForField(doc, target.sourceId, target.nameFieldId);
  const { matched, total, unresolved } = scanMapRowMatches(
    target.rows,
    queryKey,
    target.nameFieldId,
    target.nameMap,
    BUILTIN_MAP_REGION_SETS[target.mapKind],
  );
  const componentId = typeof component.id === 'string' ? component.id : compPath;
  const coverage: MapCoverageSummary = {
    componentId,
    map: target.mapKind,
    sourceId: target.sourceId,
    matched,
    total,
    unresolvedSample: unresolved,
  };
  return unresolved.length === 0
    ? { coverage }
    : { coverage, finding: buildMapUnresolvedFinding(coverage, compPath) };
}

function collectMapSampleChecks(
  doc: Record<string, unknown>,
  sampleRowsBySource: unknown,
): { mapCoverage: MapCoverageSummary[]; findings: DryRunFinding[] } {
  if (!isRecord(sampleRowsBySource)) {
    return { mapCoverage: [], findings: [] };
  }
  const mapCoverage: MapCoverageSummary[] = [];
  const findings: DryRunFinding[] = [];
  walkDocumentComponents(doc, (component, compPath): void => {
    if (component.type !== 'mapChart') {
      return;
    }
    const evaluated = evaluateMapComponentRows(component, compPath, doc, sampleRowsBySource);
    if (evaluated.coverage) {
      mapCoverage.push(evaluated.coverage);
    }
    if (evaluated.finding) {
      findings.push(evaluated.finding);
    }
  });
  return { mapCoverage, findings };
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const items = value.filter((v: unknown): v is string => typeof v === 'string');
  return items.length > 0 ? items : undefined;
}

function isAutoFixableError(code: string, path: string): boolean {
  if (code === 'UNKNOWN_FIELD') {
    return path.endsWith('/source/initial');
  }
  return AUTO_FIXABLE_CODES.has(code);
}

function normalizeValidationFinding(raw: Record<string, unknown>): DryRunFinding {
  const code = typeof raw.code === 'string' ? raw.code : String(raw.type ?? 'SCHEMA_ERROR');
  const path = typeof raw.path === 'string' ? raw.path : '/';
  const relatedPaths = toStringArray(raw.relatedPaths);
  const fixOptions =
    toStringArray(raw.fixOptions) ?? (typeof raw.hint === 'string' ? [raw.hint] : undefined);
  const meta = CODE_META[code];
  const invariantId = typeof raw.invariantId === 'string' ? raw.invariantId : meta?.[0];
  const scope: DryRunFinding['scope'] =
    (relatedPaths && relatedPaths.length > 0) || meta?.[1] === 1 ? 'cross-node' : 'single-node';
  return {
    severity: 'error',
    code,
    scope,
    path,
    message: typeof raw.message === 'string' ? raw.message : 'Schema validation failed',
    ...(relatedPaths ? { relatedPaths } : {}),
    ...(fixOptions ? { fixOptions } : {}),
    ...(invariantId ? { invariantId } : {}),
    autoFixable: isAutoFixableError(code, path),
  };
}

function normalizeLintFinding(item: TableLintFinding): DryRunFinding {
  let severity: DryRunFinding['severity'];
  if (item.severity === 'precondition') {
    severity = 'precondition';
  } else if (item.severity === 'advisory') {
    severity = 'advisory';
  } else {
    severity = 'warning';
  }
  const meta = CODE_META[item.code];
  let scope: DryRunFinding['scope'];
  if (severity === 'precondition') {
    scope = 'runtime-precondition';
  } else if ((item.relatedPaths && item.relatedPaths.length > 0) || meta?.[1] === 1) {
    scope = 'cross-node';
  } else {
    scope = 'single-node';
  }
  const invariantId = meta?.[0];
  return {
    severity,
    code: item.code,
    scope,
    path: item.path,
    message: item.message,
    ...(item.relatedPaths ? { relatedPaths: [...item.relatedPaths] } : {}),
    ...(item.fixOptions ? { fixOptions: [...item.fixOptions] } : {}),
    ...(invariantId ? { invariantId } : {}),
    autoFixable: false,
  };
}

export { DRY_RUN_OPERATION } from './dry-run-contract';

type DryRunCandidateResult =
  | { ok: true; candidate: Record<string, unknown>; patchApplied: boolean }
  | { ok: false; receipt: DryRunReceipt };

function prepareDryRunCandidate(input: Record<string, unknown>): DryRunCandidateResult {
  if (!isRecord(input.document)) {
    return {
      ok: false,
      receipt: {
        status: 'error',
        data: {},
        diagnostics: [
          {
            code: 'INVALID_REQUEST',
            path: '/document',
            message: 'Expected a page document object',
          },
        ],
      },
    };
  }
  const candidate: Record<string, unknown> = structuredClone(input.document);
  if (input.patch === undefined) {
    return { ok: true, candidate, patchApplied: false };
  }
  if (!Array.isArray(input.patch)) {
    return {
      ok: false,
      receipt: {
        status: 'error',
        data: {},
        diagnostics: [
          {
            code: 'INVALID_REQUEST',
            path: '/patch',
            message: 'patch must be an array of RFC 6902 operations',
          },
        ],
      },
    };
  }
  const patched = applyJsonPatch(candidate, input.patch);
  if (!patched.ok) {
    const diag = {
      code: 'PATCH_APPLY_FAILED',
      opIndex: patched.opIndex,
      path: patched.path,
      message: patched.message,
    };
    return {
      ok: false,
      receipt: {
        status: 'error',
        data: {
          ok: false,
          patchApplied: false,
          schemaVersion: versionPolicy.current,
          summary: {
            ok: false,
            errorCount: 1,
            warningCount: 0,
            preconditionCount: 0,
            autoFixableCount: 0,
            crossNodeCount: 0,
            patchApplied: false,
          },
          findings: [
            {
              severity: 'error',
              code: 'PATCH_APPLY_FAILED',
              scope: 'single-node',
              path: patched.path,
              message: patched.message,
              autoFixable: false,
            },
          ],
        },
        diagnostics: [diag],
      },
    };
  }
  return { ok: true, candidate: patched.document, patchApplied: true };
}

function resolveDryRunStatus(errorCount: number, warningCount: number): DryRunReceipt['status'] {
  if (errorCount > 0) {
    return 'error';
  }
  if (warningCount > 0) {
    return 'partial';
  }
  return 'ok';
}

function buildDryRunDiagnostics(
  findings: readonly DryRunFinding[],
): Array<Record<string, unknown>> {
  return findings
    .filter((f): boolean => f.severity !== 'precondition')
    .map(
      (f): Record<string, unknown> => ({
        severity: f.severity,
        code: f.code,
        scope: f.scope,
        path: f.path,
        message: f.message,
        ...(f.relatedPaths ? { relatedPaths: f.relatedPaths } : {}),
        ...(f.fixOptions ? { fixOptions: f.fixOptions } : {}),
        ...(f.invariantId ? { invariantId: f.invariantId } : {}),
        autoFixable: f.autoFixable,
      }),
    );
}

export function runPageDryRun(
  input: Record<string, unknown>,
  options: {
    profile: 'dashboard' | 'report';
    validateDocument: (
      doc: Record<string, unknown>,
      baseInput: Record<string, unknown>,
    ) => DryRunValidateResult;
  },
): DryRunReceipt {
  const prepared = prepareDryRunCandidate(input);
  if (!prepared.ok) {
    return prepared.receipt;
  }
  const { candidate, patchApplied } = prepared;
  const val = options.validateDocument(candidate, input);
  const lint = lintPageTables(candidate);
  const intentWarnings = isRecord(input.intentCheck)
    ? lintPageIntent(candidate, input.intentCheck as unknown as PageIntentCheck)
    : [];
  const mapCheck = collectMapSampleChecks(candidate, input.sampleRowsBySource);
  const findings: DryRunFinding[] = [
    ...val.errors.map(normalizeValidationFinding),
    ...lint.warnings.map(normalizeLintFinding),
    ...intentWarnings.map(normalizeLintFinding),
    ...(lint.advisories ?? []).map(normalizeLintFinding),
    ...mapCheck.findings,
    ...lint.runtimePreconditions.map(normalizeLintFinding),
  ];

  const errorCount = findings.filter((f): boolean => f.severity === 'error').length;
  const warningCount = findings.filter((f): boolean => f.severity === 'warning').length;
  const preconditionCount = findings.filter((f): boolean => f.severity === 'precondition').length;
  const autoFixableCount = findings.filter((f): boolean => f.autoFixable).length;
  const crossNodeCount = findings.filter((f): boolean => f.scope === 'cross-node').length;
  const ok = errorCount === 0 && warningCount === 0;

  let normalizedAdjustments: PageAdjustment[] | undefined;
  if (input.includeNormalizedPreview === true) {
    const norm = normalizeAuthoringPage(candidate, {
      stripInitial: options.profile === 'dashboard',
    });
    normalizedAdjustments = norm.data.adjustments;
  }

  return {
    status: resolveDryRunStatus(errorCount, warningCount),
    data: {
      ok,
      patchApplied,
      schemaVersion: versionPolicy.current,
      summary: {
        ok,
        errorCount,
        warningCount,
        preconditionCount,
        autoFixableCount,
        crossNodeCount,
        patchApplied,
      },
      findings,
      ...(patchApplied || input.returnDocument === true ? { document: candidate } : {}),
      ...(mapCheck.mapCoverage.length > 0 ? { mapCoverage: mapCheck.mapCoverage } : {}),
      ...(normalizedAdjustments ? { normalizedAdjustments } : {}),
    },
    diagnostics: buildDryRunDiagnostics(findings),
  };
}

const cleanDryRunDoc = (layout: 'dashboard' | 'report'): Record<string, unknown> => ({
  schemaVersion: versionPolicy.current,
  id: `dry-run-${layout}-self-test`,
  layout,
  dataSources: {},
  sections: [
    {
      id: 's1',
      components: [{ id: 't1', type: 'text', props: { body: 'ok' }, layout: { span: 12 } }],
    },
  ],
});

export function dryRunSelfTests(profile: 'dashboard' | 'report'): Array<{
  operation: string;
  input: Record<string, unknown>;
  expectedStatus: 'ok' | 'partial' | 'error';
  expectedDiagnostic?: string;
}> {
  return [
    {
      operation: 'page.dry-run',
      input: {
        document: cleanDryRunDoc(profile),
        patch: [{ op: 'replace', path: '/sections/0/components/0/props/body', value: 'patched' }],
        expectedLayout: profile,
      },
      expectedStatus: 'ok',
    },
    {
      operation: 'page.dry-run',
      input: {
        document: cleanDryRunDoc(profile),
        patch: [{ op: 'replace', path: '/sections/99/id', value: 'missing' }],
      },
      expectedStatus: 'error',
      expectedDiagnostic: 'PATCH_APPLY_FAILED',
    },
  ];
}
