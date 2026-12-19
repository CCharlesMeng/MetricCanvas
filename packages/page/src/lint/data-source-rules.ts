/**
 * DataSource-level page lint rules: initial row scalar checks, rowFilter named sets,
 * and hierarchy filter binding completeness.
 */
import type { QueryScalarFieldDefinition } from '../fields/field';
import { normalizeQueryRows } from '../query/query-rows';
import { queryScalarFieldZ } from '../schema/primitives';
import {
  isBuiltinIocNamedSetId,
  suggestBuiltinNamedSetId,
} from '../validate/row-filter-validation';
import {
  asString,
  expandQueryFieldsForLint,
  isRecord,
  type JsonObject,
  type PageLintIndex,
  type TableLintFinding,
} from './page-lint-index';

function pushScalarMismatchWarning(
  sourceId: string,
  item: { fieldId: string; queryField: string; count: number; expectedType?: string },
  warnings: TableLintFinding[],
): void {
  const fix =
    item.expectedType === 'date'
      ? `若字段 "${item.fieldId}" 为月/季/年粒度（如 "2026-04"），请将 /dataSources/${sourceId}/fields/${item.fieldId}/type 改为 "string"（仅完整 YYYY-MM-DD 日期使用 "date"）`
      : `修正 /dataSources/${sourceId}/fields/${item.fieldId}/type 以匹配真实返回标量类型`;
  warnings.push({
    severity: 'warning',
    code: 'INITIAL_ROW_SCALAR_TYPE_MISMATCH',
    path: `/dataSources/${sourceId}/source/initial/rows`,
    relatedPaths: [`/dataSources/${sourceId}/fields/${item.fieldId}`],
    message: `查询数据源 "${sourceId}" 的初始行字段 "${item.queryField}"（映射为 "${item.fieldId}"）有 ${item.count} 行值与声明类型 "${item.expectedType ?? 'unknown'}" 不匹配，将被统一运行时降级。`,
    fixOptions: [
      fix,
      `或修正 /dataSources/${sourceId}/source/initial/rows 中 "${item.queryField}" 的值格式`,
    ],
  });
}

function scalarMapping([id, field]: [string, unknown]): [string, QueryScalarFieldDefinition][] {
  const parsed = queryScalarFieldZ.safeParse(field);
  return parsed.success ? [[id, parsed.data]] : [];
}

function lintSingleQuerySourceInitialRows(
  sourceId: string,
  ds: unknown,
  warnings: TableLintFinding[],
): void {
  if (!isRecord(ds) || !isRecord(ds.source) || ds.source.type !== 'query') {
    return;
  }
  const initial = isRecord(ds.source.initial) ? ds.source.initial : undefined;
  if (!initial || !Array.isArray(initial.rows) || initial.rows.length === 0) {
    return;
  }
  // Only scalar mappings can emit SCALAR_TYPE_MISMATCH. Other declarations may still be incomplete.
  const declarations = Object.entries(expandQueryFieldsForLint(ds.fields));
  const fields = Object.fromEntries(declarations.flatMap(scalarMapping));
  if (Object.keys(fields).length === 0) {
    return;
  }
  const normalized = normalizeQueryRows(initial.rows, fields);
  if (!normalized.ok || !normalized.warnings?.length) {
    return;
  }
  for (const item of normalized.warnings) {
    if (item.code === 'SCALAR_TYPE_MISMATCH') {
      pushScalarMismatchWarning(sourceId, item, warnings);
    }
  }
}

function lintInitialRowScalarTypes(dataSources: JsonObject, warnings: TableLintFinding[]): void {
  for (const [sourceId, ds] of Object.entries(dataSources)) {
    lintSingleQuerySourceInitialRows(sourceId, ds, warnings);
  }
}

function lintRowFilterNamedSetRef(
  refId: string,
  refPath: string,
  relatedPath: string,
  hasIocRegion: boolean,
  warnings: TableLintFinding[],
): void {
  const suggestion = suggestBuiltinNamedSetId(refId);
  if (suggestion) {
    warnings.push({
      severity: 'warning',
      code: 'DATASOURCE_ROW_FILTER_TYPO_SET_ID',
      path: refPath,
      relatedPaths: [relatedPath],
      message: `rowFilter 引用的标识 "${refId}" 疑似拼写错误或非标准组织集合名，请改用标准内建标识 "${suggestion}"。`,
      fixOptions: [`将 ${refPath} 修正为 "${suggestion}"`],
    });
    return;
  }
  if (!isBuiltinIocNamedSetId(refId)) {
    warnings.push({
      severity: 'warning',
      code: 'DATASOURCE_ROW_FILTER_CUSTOM_NAMED_SET',
      path: refPath,
      relatedPaths: [relatedPath],
      message: `rowFilter 引用了自定义命名标识 "${refId}"；请确认集成应用已在 mount/update 中注入同名 valueSets，若意在对齐 IOC 页头组织树请使用 "region-dept" 或 "rep-office"。`,
      fixOptions: [
        `若需自动桥接 IOC 页头组织树，将 ${refPath} 改为 "region-dept" 或 "rep-office"`,
        `若为业务自定义集合，确认集成应用已注入 valueSets["${refId}"]`,
      ],
    });
    return;
  }
  if (!hasIocRegion) {
    warnings.push({
      severity: 'warning',
      code: 'DATASOURCE_ROW_FILTER_MISSING_IOC_REGION',
      path: refPath,
      relatedPaths: ['/filters', relatedPath],
      message: `rowFilter 引用了内建组织标识 "${refId}"，但当前页面未声明 IOC region 页头筛选；引擎无法自动桥接页头候选树，运行时仅在集成应用显式注入 valueSets["${refId}"] 时生效。`,
      fixOptions: [
        '在首分区 iocHeader 中接入 regionFilter（或声明层级 filters.region）以启用自动桥接',
        `或确认集成应用在 mount/update 中显式传入 valueSets["${refId}"]`,
      ],
    });
  }
}

function lintDataSourceRowFilters(
  dataSources: JsonObject,
  hasIocRegion: boolean,
  warnings: TableLintFinding[],
): void {
  for (const [sourceId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !Array.isArray(ds.rowFilter)) {
      continue;
    }
    ds.rowFilter.forEach((rule: unknown, index): void => {
      if (!isRecord(rule)) {
        return;
      }
      const setId = asString(rule.in);
      if (!setId) {
        return;
      }
      lintRowFilterNamedSetRef(
        setId,
        `/dataSources/${sourceId}/rowFilter/${index}/in`,
        `/dataSources/${sourceId}`,
        hasIocRegion,
        warnings,
      );
    });
  }
}

function checkBindingMapForHierarchy(
  bindings: JsonObject,
  basePath: string,
  dsId: string,
  filterMap: Map<string, JsonObject>,
  warnings: TableLintFinding[],
): void {
  for (const [filterId, binding] of Object.entries(bindings)) {
    const filterDef = filterMap.get(filterId);
    const isHierarchy =
      asString(filterDef?.type) === 'dimension' &&
      Array.isArray(filterDef?.hierarchy) &&
      filterDef.hierarchy.length >= 2;
    if (!isHierarchy || !isRecord(binding) || asString(binding.target) !== 'dimension') {
      continue;
    }
    if (!isRecord(binding.levelQueryFields)) {
      warnings.push({
        severity: 'warning',
        code: 'HIERARCHY_FILTER_MISSING_LEVEL_BINDING',
        path: `${basePath}/${filterId}`,
        relatedPaths: ['/filters'],
        message: `数据源 "${dsId}" 绑定了层级筛选器 "${filterId}"，但未声明 levelQueryFields，切层级时无法按层级切换 DQE 维度字段。`,
        fixOptions: [
          `在 filterBindings.${filterId} 中使用 levelQueryFields: { "<levelId>": "<DQE维度字段>" } 逐级映射`,
        ],
      });
    }
  }
}

function lintHierarchyFilterBindings(
  filterMap: Map<string, JsonObject>,
  dataSources: JsonObject,
  warnings: TableLintFinding[],
): void {
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || !isRecord(ds.source.query)) {
      continue;
    }
    const query = ds.source.query;
    const base = `/dataSources/${dsId}/source/query`;
    if (isRecord(query.filterBindings)) {
      checkBindingMapForHierarchy(
        query.filterBindings,
        `${base}/filterBindings`,
        dsId,
        filterMap,
        warnings,
      );
    }
    for (const modeKey of ['queryModes', 'timeModes'] as const) {
      const modeObj = query[modeKey];
      if (!isRecord(modeObj) || !isRecord(modeObj.cases)) {
        continue;
      }
      for (const [caseName, caseDef] of Object.entries(modeObj.cases)) {
        if (isRecord(caseDef) && isRecord(caseDef.filterBindings)) {
          checkBindingMapForHierarchy(
            caseDef.filterBindings,
            `${base}/${modeKey}/cases/${caseName}/filterBindings`,
            dsId,
            filterMap,
            warnings,
          );
        }
      }
    }
  }
}

function isNonEmptyArray(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0;
}

function lintDqeBodyProjection(
  dsId: string,
  body: unknown,
  basePath: string,
  warnings: TableLintFinding[],
): void {
  if (!isRecord(body) || !Array.isArray(body.dsl_list)) {
    return;
  }
  for (let i = 0; i < body.dsl_list.length; i++) {
    const item = body.dsl_list[i];
    if (!isRecord(item)) {
      continue;
    }
    if (item.query_type === 'object' || isNonEmptyArray(item.output_fields)) {
      continue;
    }
    if (isNonEmptyArray(item.output_dims) || isNonEmptyArray(item.output_metrics)) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'DQE_EMPTY_OUTPUT_PROJECTION',
      path: `${basePath}/dsl_list/${i}`,
      relatedPaths: [`/dataSources/${dsId}`],
      message: `DQE 查询数据源 "${dsId}" 的 dsl_list[${i}] 未声明任何 output_dims 或 output_metrics，疑似残留空骨架查询。`,
      fixOptions: [
        `在 ${basePath}/dsl_list/${i} 中补齐真实 output_dims / output_metrics`,
        `若数据源 "${dsId}" 为未清理的模板残留，请删除该数据源及其引用组件`,
      ],
    });
  }
}

function lintEmptyDqeOutputProjection(dataSources: JsonObject, warnings: TableLintFinding[]): void {
  for (const [dsId, ds] of Object.entries(dataSources)) {
    if (!isRecord(ds) || !isRecord(ds.source) || ds.source.type !== 'query') {
      continue;
    }
    const query = ds.source.query;
    if (!isRecord(query) || asString(query.language) !== 'dqe') {
      continue;
    }
    const base = `/dataSources/${dsId}/source/query`;
    lintDqeBodyProjection(dsId, query.body, `${base}/body`, warnings);
    for (const modeKey of ['queryModes', 'timeModes'] as const) {
      const modeObj = query[modeKey];
      if (!isRecord(modeObj) || !isRecord(modeObj.cases)) {
        continue;
      }
      for (const [caseName, caseDef] of Object.entries(modeObj.cases)) {
        if (isRecord(caseDef)) {
          lintDqeBodyProjection(
            dsId,
            caseDef.body,
            `${base}/${modeKey}/cases/${caseName}/body`,
            warnings,
          );
        }
      }
    }
  }
}

export function lintDataSourceRules(index: PageLintIndex, warnings: TableLintFinding[]): void {
  lintInitialRowScalarTypes(index.dataSources, warnings);
  lintDataSourceRowFilters(index.dataSources, index.hasIocRegion, warnings);
  lintHierarchyFilterBindings(index.filterMap, index.dataSources, warnings);
  lintEmptyDqeOutputProjection(index.dataSources, warnings);
}
