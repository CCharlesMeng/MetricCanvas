/**
 * 创作期确定性接数绑定算子（`page.bind`）：
 * 将 `results.normalize.v2` 产出的 `data.sources` 确定性绑定到页面文档中的模板数据源，
 * 在保留有效查询绑定与排序/分页声明的同时，对失效引用产出精准的 `BIND_ALIGNMENT_REQUIRED` 诊断。
 */
import { isRecord } from './analysis-types';
import type { TypedError } from '../../../packages/page/src/errors';
import {
  lintPageTables,
  type TableLintFinding,
} from '../../../packages/page/src/lint/table-linter';
import { pageSchema } from '../../../packages/page/src/schema';
import { parsePage } from '../../../packages/page/src/validate';
import {
  formatLintDiagnostics,
  formatParseErrorDiagnostics,
  type PageAdjustment,
} from './authoring-tolerance';
import { scanPageData } from './data-scan';

export interface PageBindInput {
  document: Record<string, unknown>;
  sources: Record<string, unknown>;
  sourceMap?: Record<string, string>;
  preserveBindings?: boolean;
  stripInitial?: boolean;
}

export interface PageBindReceipt {
  status: 'ok' | 'partial' | 'error';
  data: {
    ok: boolean;
    document: Record<string, unknown>;
    boundSources: string[];
    adjustments: PageAdjustment[];
    errors: TypedError[];
    warnings: TableLintFinding[];
    runtimePreconditions: TableLintFinding[];
  };
  diagnostics: Array<Record<string, unknown>>;
}

interface FieldSets {
  fieldKeys: Set<string>;
  queryFields: Set<string>;
  dimensionQueryFields: Set<string>;
  fieldCandidates: string[];
  queryFieldCandidates: string[];
  dimensionQueryFieldCandidates: string[];
}

interface PendingPreservation {
  templateId: string;
  oldSource: Record<string, unknown>;
  nextSource: Record<string, unknown>;
  fieldSets: FieldSets;
}

const GROUPED_FIELD_BUCKETS = ['dimensions', 'measures', 'details'] as const;

function encodePointerSegment(part: string | number): string {
  return String(part).replaceAll('~', '~0').replaceAll('/', '~1');
}

function isGroupedFields(fields: Record<string, unknown>): boolean {
  return GROUPED_FIELD_BUCKETS.some((bucket): boolean => isRecord(fields[bucket]));
}

function collectFlatEntries(
  bucket: Record<string, unknown>,
  fieldKeys: Set<string>,
  queryFields: Set<string>,
  dimensionQueryFields: Set<string>,
  bucketName?: string,
): void {
  for (const [key, def] of Object.entries(bucket)) {
    fieldKeys.add(key);
    const qf =
      isRecord(def) && typeof def.queryField === 'string' && def.queryField.length > 0
        ? def.queryField
        : key;
    queryFields.add(qf);
    const isDim =
      bucketName === 'dimensions' || (isRecord(def) && def.role === 'dimension');
    if (isDim) {
      dimensionQueryFields.add(qf);
    }
  }
}

function collectFieldSets(fields: unknown): FieldSets {
  const fieldKeys = new Set<string>();
  const queryFields = new Set<string>();
  const dimensionQueryFields = new Set<string>();
  if (isRecord(fields)) {
    if (isGroupedFields(fields)) {
      for (const bucket of GROUPED_FIELD_BUCKETS) {
        if (isRecord(fields[bucket])) {
          collectFlatEntries(fields[bucket], fieldKeys, queryFields, dimensionQueryFields, bucket);
        }
      }
    } else {
      collectFlatEntries(fields, fieldKeys, queryFields, dimensionQueryFields);
    }
  }
  return {
    fieldKeys,
    queryFields,
    dimensionQueryFields,
    fieldCandidates: [...fieldKeys].sort(),
    queryFieldCandidates: [...queryFields].sort(),
    dimensionQueryFieldCandidates: [...dimensionQueryFields].sort(),
  };
}

function makeAlignmentDiagnostic(
  path: string,
  sourceId: string,
  missing: string,
  candidates: readonly string[],
  detail: string,
): Record<string, unknown> {
  return {
    code: 'BIND_ALIGNMENT_REQUIRED',
    path,
    sourceId,
    missing,
    candidates: [...candidates],
    message: detail,
  };
}

function extractFilterBindingQueryFields(binding: Record<string, unknown>): string[] {
  const refs: string[] = [];
  if (typeof binding.queryField === 'string') {
    refs.push(binding.queryField);
  }
  if (isRecord(binding.levelQueryFields)) {
    for (const value of Object.values(binding.levelQueryFields)) {
      if (typeof value === 'string') {
        refs.push(value);
      }
    }
  }
  if (typeof binding.metric === 'string') {
    refs.push(binding.metric);
  }
  if (isRecord(binding.metricByFilter) && isRecord(binding.metricByFilter.cases)) {
    for (const value of Object.values(binding.metricByFilter.cases)) {
      if (typeof value === 'string') {
        refs.push(value);
      }
    }
  }
  return refs;
}

function isDimensionOrTimeBinding(binding: Record<string, unknown>): boolean {
  return binding.target === 'dimension' || binding.target === 'time';
}

function preserveFilterBindings(
  ctx: PendingPreservation,
  oldQuery: Record<string, unknown>,
  nextQuery: Record<string, unknown>,
  adjustments: PageAdjustment[],
  diagnostics: Array<Record<string, unknown>>,
): void {
  if (isRecord(nextQuery.filterBindings) && Object.keys(nextQuery.filterBindings).length > 0) {
    return;
  }
  if (!isRecord(oldQuery.filterBindings)) {
    return;
  }
  const encId = encodePointerSegment(ctx.templateId);
  const kept = new Map<string, unknown>();
  for (const [filterId, rawBinding] of Object.entries(oldQuery.filterBindings)) {
    if (!isRecord(rawBinding)) {
      continue;
    }
    const dimOrTime = isDimensionOrTimeBinding(rawBinding);
    if (dimOrTime && ctx.fieldSets.dimensionQueryFields.size === 0) {
      kept.set(filterId, structuredClone(rawBinding));
      continue;
    }
    const allowedFields = dimOrTime ? ctx.fieldSets.dimensionQueryFields : ctx.fieldSets.queryFields;
    const candidates = dimOrTime
      ? ctx.fieldSets.dimensionQueryFieldCandidates
      : ctx.fieldSets.queryFieldCandidates;
    const missing = extractFilterBindingQueryFields(rawBinding).filter(
      (qf): boolean => !allowedFields.has(qf),
    );
    if (missing.length === 0) {
      kept.set(filterId, structuredClone(rawBinding));
      continue;
    }
    const basePath = `/dataSources/${encId}/source/query/filterBindings/${encodePointerSegment(filterId)}`;
    for (const name of missing) {
      diagnostics.push(
        makeAlignmentDiagnostic(
          basePath,
          ctx.templateId,
          name,
          candidates,
          `filterBindings["${filterId}"] 引用的 queryField "${name}" 不存在于新数据源字段中，请重新对齐。`,
        ),
      );
    }
  }
  if (kept.size > 0) {
    nextQuery.filterBindings = Object.fromEntries(kept);
    adjustments.push({
      code: 'BINDING_PRESERVED',
      path: `/dataSources/${encId}/source/query/filterBindings`,
      detail: `已保留 ${kept.size} 条有效 filterBindings`,
    });
  }
}

function preserveParamBindings(
  ctx: PendingPreservation,
  oldQuery: Record<string, unknown>,
  nextQuery: Record<string, unknown>,
  adjustments: PageAdjustment[],
  diagnostics: Array<Record<string, unknown>>,
): void {
  if (isRecord(nextQuery.paramBindings) && Object.keys(nextQuery.paramBindings).length > 0) {
    return;
  }
  if (!isRecord(oldQuery.paramBindings)) {
    return;
  }
  const encId = encodePointerSegment(ctx.templateId);
  const kept = new Map<string, unknown>();
  for (const [paramId, rawBinding] of Object.entries(oldQuery.paramBindings)) {
    if (!isRecord(rawBinding)) {
      continue;
    }
    const dimOrTime = isDimensionOrTimeBinding(rawBinding);
    const qf = typeof rawBinding.queryField === 'string' ? rawBinding.queryField : null;
    if (
      qf === null ||
      (dimOrTime && ctx.fieldSets.dimensionQueryFields.size === 0) ||
      (dimOrTime ? ctx.fieldSets.dimensionQueryFields.has(qf) : ctx.fieldSets.queryFields.has(qf))
    ) {
      kept.set(paramId, structuredClone(rawBinding));
      continue;
    }
    diagnostics.push(
      makeAlignmentDiagnostic(
        `/dataSources/${encId}/source/query/paramBindings/${encodePointerSegment(paramId)}`,
        ctx.templateId,
        qf,
        dimOrTime ? ctx.fieldSets.dimensionQueryFieldCandidates : ctx.fieldSets.queryFieldCandidates,
        `paramBindings["${paramId}"] 引用的 queryField "${qf}" 不存在于新数据源字段中，请重新对齐。`,
      ),
    );
  }
  if (kept.size > 0) {
    nextQuery.paramBindings = Object.fromEntries(kept);
    adjustments.push({
      code: 'BINDING_PRESERVED',
      path: `/dataSources/${encId}/source/query/paramBindings`,
      detail: `已保留 ${kept.size} 条有效 paramBindings`,
    });
  }
}

function checkUpstreamResultField(
  binding: Record<string, unknown>,
  docDataSources: Record<string, unknown>,
): { valid: true } | { valid: false; missing: string; candidates: string[] } {
  const upstreamId = typeof binding.source === 'string' ? binding.source : '';
  const field = typeof binding.field === 'string' ? binding.field : '';
  const upstream = docDataSources[upstreamId];
  if (!isRecord(upstream) || !field) {
    return { valid: true };
  }
  const upstreamSets = collectFieldSets(upstream.fields);
  if (upstreamSets.fieldKeys.has(field)) {
    return { valid: true };
  }
  return { valid: false, missing: field, candidates: upstreamSets.fieldCandidates };
}

function preserveResultBindings(
  ctx: PendingPreservation,
  {
    oldQuery,
    nextQuery,
    docDataSources,
    adjustments,
    diagnostics,
  }: {
    oldQuery: Record<string, unknown>;
    nextQuery: Record<string, unknown>;
    docDataSources: Record<string, unknown>;
    adjustments: PageAdjustment[];
    diagnostics: Array<Record<string, unknown>>;
  },
): void {
  if (!Array.isArray(oldQuery.resultBindings)) {
    return;
  }
  const encId = encodePointerSegment(ctx.templateId);
  const kept: unknown[] = [];
  for (let index = 0; index < oldQuery.resultBindings.length; index++) {
    const rawBinding: unknown = oldQuery.resultBindings[index];
    if (!isRecord(rawBinding)) {
      continue;
    }
    const bindingPath = `/dataSources/${encId}/source/query/resultBindings/${index}`;
    const qf = typeof rawBinding.queryField === 'string' ? rawBinding.queryField : '';
    const qfMissing = qf.length > 0 && !ctx.fieldSets.queryFields.has(qf);
    const upstreamCheck = checkUpstreamResultField(rawBinding, docDataSources);
    if (!qfMissing && upstreamCheck.valid) {
      kept.push(structuredClone(rawBinding));
      continue;
    }
    if (qfMissing) {
      diagnostics.push(
        makeAlignmentDiagnostic(
          bindingPath,
          ctx.templateId,
          qf,
          ctx.fieldSets.queryFieldCandidates,
          `resultBindings[${index}] 引用的 queryField "${qf}" 不存在于新数据源字段中，请重新对齐。`,
        ),
      );
    }
    if (!upstreamCheck.valid) {
      diagnostics.push(
        makeAlignmentDiagnostic(
          `${bindingPath}/field`,
          String(rawBinding.source ?? ctx.templateId),
          upstreamCheck.missing,
          upstreamCheck.candidates,
          `resultBindings[${index}] 引用的上游字段 "${upstreamCheck.missing}" 不存在于数据源 "${String(rawBinding.source ?? '')}" 中，请重新对齐。`,
        ),
      );
    }
  }
  if (kept.length > 0) {
    nextQuery.resultBindings = kept;
    adjustments.push({
      code: 'BINDING_PRESERVED',
      path: `/dataSources/${encId}/source/query/resultBindings`,
      detail: `已保留 ${kept.length} 条有效 resultBindings`,
    });
  }
}

function collectOrderingMismatches(
  ordering: Record<string, unknown>,
  encId: string,
  ctx: PendingPreservation,
): Array<Record<string, unknown>> {
  const issues: Array<Record<string, unknown>> = [];
  if (Array.isArray(ordering.default)) {
    for (let i = 0; i < ordering.default.length; i++) {
      const item: unknown = ordering.default[i];
      if (!isRecord(item) || typeof item.field !== 'string') {
        continue;
      }
      if (!ctx.fieldSets.fieldKeys.has(item.field)) {
        issues.push(
          makeAlignmentDiagnostic(
            `/dataSources/${encId}/source/ordering/default/${i}/field`,
            ctx.templateId,
            item.field,
            ctx.fieldSets.fieldCandidates,
            `ordering.default[${i}] 引用的字段 "${item.field}" 不存在于新数据源字段中，请重新对齐。`,
          ),
        );
      }
    }
  }
  if (Array.isArray(ordering.sortableFields)) {
    for (let i = 0; i < ordering.sortableFields.length; i++) {
      const field: unknown = ordering.sortableFields[i];
      if (typeof field !== 'string' || ctx.fieldSets.fieldKeys.has(field)) {
        continue;
      }
      issues.push(
        makeAlignmentDiagnostic(
          `/dataSources/${encId}/source/ordering/sortableFields/${i}`,
          ctx.templateId,
          field,
          ctx.fieldSets.fieldCandidates,
          `ordering.sortableFields[${i}] 引用的字段 "${field}" 不存在于新数据源字段中，请重新对齐。`,
        ),
      );
    }
  }
  return issues;
}

function preserveOrdering(
  ctx: PendingPreservation,
  adjustments: PageAdjustment[],
  diagnostics: Array<Record<string, unknown>>,
): void {
  if (!isRecord(ctx.oldSource.ordering)) {
    return;
  }
  const encId = encodePointerSegment(ctx.templateId);
  const issues = collectOrderingMismatches(ctx.oldSource.ordering, encId, ctx);
  if (issues.length > 0) {
    diagnostics.push(...issues);
    return;
  }
  ctx.nextSource.ordering = structuredClone(ctx.oldSource.ordering);
  adjustments.push({
    code: 'BINDING_PRESERVED',
    path: `/dataSources/${encId}/source/ordering`,
    detail: '已保留有效的 ordering 排序配置',
  });
}

function preservePagination(
  ctx: PendingPreservation,
  adjustments: PageAdjustment[],
  diagnostics: Array<Record<string, unknown>>,
): void {
  if (!isRecord(ctx.oldSource.pagination)) {
    return;
  }
  const encId = encodePointerSegment(ctx.templateId);
  const pagination = ctx.oldSource.pagination;
  let fieldRef: string | null;
  if (typeof pagination.field === 'string') {
    fieldRef = pagination.field;
  } else if (typeof pagination.cursorField === 'string') {
    fieldRef = pagination.cursorField;
  } else {
    fieldRef = null;
  }
  if (fieldRef !== null && !ctx.fieldSets.fieldKeys.has(fieldRef)) {
    diagnostics.push(
      makeAlignmentDiagnostic(
        `/dataSources/${encId}/source/pagination`,
        ctx.templateId,
        fieldRef,
        ctx.fieldSets.fieldCandidates,
        `pagination 引用的字段 "${fieldRef}" 不存在于新数据源字段中，请重新对齐。`,
      ),
    );
    return;
  }
  const qfRef = typeof pagination.queryField === 'string' ? pagination.queryField : null;
  if (qfRef !== null && !ctx.fieldSets.queryFields.has(qfRef)) {
    diagnostics.push(
      makeAlignmentDiagnostic(
        `/dataSources/${encId}/source/pagination`,
        ctx.templateId,
        qfRef,
        ctx.fieldSets.queryFieldCandidates,
        `pagination 引用的 queryField "${qfRef}" 不存在于新数据源字段中，请重新对齐。`,
      ),
    );
    return;
  }
  ctx.nextSource.pagination = structuredClone(pagination);
  adjustments.push({
    code: 'BINDING_PRESERVED',
    path: `/dataSources/${encId}/source/pagination`,
    detail: '已保留有效的 pagination 分页配置',
  });
}

function preserveSourceCapabilities(
  ctx: PendingPreservation,
  docDataSources: Record<string, unknown>,
  adjustments: PageAdjustment[],
  diagnostics: Array<Record<string, unknown>>,
): void {
  const encId = encodePointerSegment(ctx.templateId);
  const oldQuery = isRecord(ctx.oldSource.query) ? ctx.oldSource.query : null;
  const nextQuery = isRecord(ctx.nextSource.query) ? ctx.nextSource.query : null;
  if (oldQuery && nextQuery) {
    preserveFilterBindings(ctx, oldQuery, nextQuery, adjustments, diagnostics);
    preserveParamBindings(ctx, oldQuery, nextQuery, adjustments, diagnostics);
    preserveResultBindings(ctx, {
      oldQuery,
      nextQuery,
      docDataSources,
      adjustments,
      diagnostics,
    });
  }
  preservePagination(ctx, adjustments, diagnostics);
  preserveOrdering(ctx, adjustments, diagnostics);
  if (ctx.oldSource.resultScope !== undefined && ctx.nextSource.resultScope === undefined) {
    ctx.nextSource.resultScope = ctx.oldSource.resultScope;
    adjustments.push({
      code: 'BINDING_PRESERVED',
      path: `/dataSources/${encId}/source/resultScope`,
      detail: `已保留 resultScope="${String(ctx.oldSource.resultScope)}"`,
    });
  }
}

function scanBoundComponentFields(
  doc: Record<string, unknown>,
  fieldSetsBySource: ReadonlyMap<string, FieldSets>,
  diagnostics: Array<Record<string, unknown>>,
): void {
  if (fieldSetsBySource.size === 0) {
    return;
  }
  const scan = scanPageData(doc, pageSchema as Record<string, unknown>);
  for (const item of scan.diagnostics) {
    if (item.type !== 'UNKNOWN_FIELD') {
      continue;
    }
    const sourceId = typeof item.source === 'string' ? item.source : '';
    const fieldSets = fieldSetsBySource.get(sourceId);
    if (!fieldSets) {
      continue;
    }
    const missingField = String(item.field ?? '');
    diagnostics.push(
      makeAlignmentDiagnostic(
        String(item.path ?? '/sections'),
        sourceId,
        missingField,
        fieldSets.fieldCandidates,
        `组件引用的字段 "${missingField}" 在已绑定的数据源 "${sourceId}" 中不存在，请从可用字段候选中重新对齐。`,
      ),
    );
  }
}

function buildReplacementSource(
  incomingSource: Record<string, unknown>,
  stripInitial: boolean,
  templateId: string,
  adjustments: PageAdjustment[],
): Record<string, unknown> {
  const cloned = structuredClone(incomingSource);
  const nextSource: Record<string, unknown> = {
    type: typeof cloned.type === 'string' ? cloned.type : 'query',
    query: isRecord(cloned.query) ? cloned.query : { language: 'dqe' },
  };
  if (cloned.initial !== undefined) {
    if (stripInitial) {
      adjustments.push({
        code: 'DASHBOARD_INITIAL_OMITTED',
        path: `/dataSources/${encodePointerSegment(templateId)}/source/initial`,
        detail:
          'Dashboard 创作态已裁剪 source.initial，已自动省略初始静态数据，由运行时发起实时查询',
      });
    } else {
      nextSource.initial = cloned.initial;
    }
  }
  if (cloned.resultScope !== undefined) {
    nextSource.resultScope = cloned.resultScope;
  }
  return nextSource;
}

function bindMatchedSources(
  docDataSources: Record<string, unknown>,
  {
    sources,
    sourceMap,
    stripInitial,
    adjustments,
    diagnostics,
  }: {
    sources: Record<string, unknown>;
    sourceMap: Record<string, string>;
    stripInitial: boolean;
    adjustments: PageAdjustment[];
    diagnostics: Array<Record<string, unknown>>;
  },
): {
  boundSources: string[];
  pending: PendingPreservation[];
  fieldSetsBySource: Map<string, FieldSets>;
} {
  const boundSources: string[] = [];
  const pending: PendingPreservation[] = [];
  const fieldSetsBySource = new Map<string, FieldSets>();
  const availableSourceKeys = Object.keys(sources).sort();

  for (const [templateId, oldEntry] of Object.entries(docDataSources)) {
    if (!isRecord(oldEntry)) {
      continue;
    }
    const hasExplicitMap = Object.hasOwn(sourceMap, templateId);
    const mappedKey = hasExplicitMap ? sourceMap[templateId] : templateId;
    const incoming = sources[mappedKey];
    if (!isRecord(incoming)) {
      if (hasExplicitMap) {
        diagnostics.push(
          makeAlignmentDiagnostic(
            `/sourceMap/${encodePointerSegment(templateId)}`,
            templateId,
            mappedKey,
            availableSourceKeys,
            `sourceMap 将 "${templateId}" 映射到 "${mappedKey}"，但 sources 中未找到该键。`,
          ),
        );
      }
      continue;
    }
    if (!isRecord(incoming.fields) || !isRecord(incoming.source)) {
      diagnostics.push({
        code: 'INVALID_REQUEST',
        path: `/sources/${encodePointerSegment(mappedKey)}`,
        message: `sources["${mappedKey}"] 必须包含 fields 与 source 对象`,
      });
      continue;
    }

    const nextFields = structuredClone(incoming.fields);
    const nextSource = buildReplacementSource(
      incoming.source,
      stripInitial,
      templateId,
      adjustments,
    );
    const oldSource = isRecord(oldEntry.source) ? structuredClone(oldEntry.source) : {};
    const fieldSets = collectFieldSets(nextFields);

    docDataSources[templateId] = {
      ...structuredClone(oldEntry),
      fields: nextFields,
      source: nextSource,
    };
    boundSources.push(templateId);
    fieldSetsBySource.set(templateId, fieldSets);
    pending.push({ templateId, oldSource, nextSource, fieldSets });
    adjustments.push({
      code: 'SOURCE_BOUND',
      path: `/dataSources/${encodePointerSegment(templateId)}`,
      detail: `已将模板数据源 "${templateId}" 绑定到 "${mappedKey}"`,
    });
  }
  return { boundSources, pending, fieldSetsBySource };
}

function checkUnmatchedSourceMapEntries(
  docDataSources: Record<string, unknown>,
  sourceMap: Record<string, string>,
  diagnostics: Array<Record<string, unknown>>,
): void {
  const templateIds = Object.keys(docDataSources).sort();
  for (const [templateId, mappedKey] of Object.entries(sourceMap)) {
    if (templateId in docDataSources) {
      continue;
    }
    diagnostics.push(
      makeAlignmentDiagnostic(
        `/sourceMap/${encodePointerSegment(templateId)}`,
        templateId,
        templateId,
        templateIds,
        `sourceMap 键 "${templateId}"（映射目标 "${mappedKey}"）不存在于模板 document.dataSources 中；方向须为 { "<模板既有ID>": "<传入sources键>" }`,
      ),
    );
  }
}

export function bindPageSources(input: PageBindInput): PageBindReceipt {
  const doc = structuredClone(input.document);
  const docDataSources = isRecord(doc.dataSources) ? doc.dataSources : {};
  const sourceMap = input.sourceMap ?? {};
  const preserveBindings = input.preserveBindings !== false;
  const stripInitial = input.stripInitial === true;
  const adjustments: PageAdjustment[] = [];
  const alignmentDiagnostics: Array<Record<string, unknown>> = [];

  checkUnmatchedSourceMapEntries(docDataSources, sourceMap, alignmentDiagnostics);

  const { boundSources, pending, fieldSetsBySource } = bindMatchedSources(docDataSources, {
    sources: input.sources,
    sourceMap,
    stripInitial,
    adjustments,
    diagnostics: alignmentDiagnostics,
  });

  if (preserveBindings) {
    for (const ctx of pending) {
      preserveSourceCapabilities(ctx, docDataSources, adjustments, alignmentDiagnostics);
    }
  }

  scanBoundComponentFields(doc, fieldSetsBySource, alignmentDiagnostics);

  const parsed = parsePage(doc);
  const errors = parsed.ok ? [] : parsed.errors;
  const lint = lintPageTables(doc);

  const diagnostics: Array<Record<string, unknown>> = [
    ...alignmentDiagnostics,
    ...formatParseErrorDiagnostics(errors),
    ...(errors.length === 0 ? formatLintDiagnostics(lint.warnings) : []),
  ];

  let status: PageBindReceipt['status'];
  if (errors.length > 0) {
    status = 'error';
  } else if (alignmentDiagnostics.length > 0 || !lint.ok) {
    status = 'partial';
  } else {
    status = 'ok';
  }

  return {
    status,
    data: {
      ok: errors.length === 0 && alignmentDiagnostics.length === 0 && lint.ok,
      document: doc,
      boundSources,
      adjustments,
      errors,
      warnings: lint.warnings,
      runtimePreconditions: lint.runtimePreconditions,
    },
    diagnostics,
  };
}
