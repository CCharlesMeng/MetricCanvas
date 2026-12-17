/**
 * Shared pure-JS hard guards for DQE DSL silent-failure bugs (`FILTER_DIMS_INVALID`,
 * `FILTER_METRICS_INVALID`) and untrusted-dimension 0-request blocking
 * (`UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`).
 *
 * Used by `dataSource.build`, Dashboard/Report `page.validate`, and `page.lint`.
 */

import { isList } from './analysis-types';

type JsonObj = Record<string, unknown>;

// Both profile CLIs forward these closed error objects as JSON records.
export interface DqeGuardError {
  [key: string]: unknown;
  type: 'SEMANTIC_ERROR';
  code:
    | 'FILTER_DIMS_INVALID'
    | 'FILTER_METRICS_INVALID'
    | 'UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES'
    | 'GROUPED_QUERY_FIELDS_FORBIDDEN';
  path: string;
  message: string;
  fixOptions: string[];
}

const FORBIDDEN_DIM_KEYS = new Set([
  'name',
  'values',
  'value',
  'dim',
  'field',
  'field_name',
  'value_list',
]);

const FORBIDDEN_METRIC_KEYS = new Set(['name', 'values', 'value', 'metric', 'field']);

function isObj(value: unknown): value is JsonObj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isParamRef(value: unknown): boolean {
  return isObj(value) && typeof value.param === 'string' && value.param.trim().length > 0;
}

function checkDimEntry(entry: unknown, path: string, errors: DqeGuardError[]): void {
  if (!isObj(entry)) {
    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'FILTER_DIMS_INVALID',
      path,
      message:
        'DQE filter.dims[] 条目必须是对象，且必须使用 dim_name + dim_value_list（数组）；错误形态会被 DQE 服务端静默忽略导致拉回未过滤全量数据。',
      fixOptions: [
        '改用正确键名：{"dim_name": "国内或海外", "dim_value_list": ["国内"]}，若已用错键名查过 DQE 必须重新取数',
      ],
    });
    return;
  }
  const badKeys = Object.keys(entry).filter((k): boolean => FORBIDDEN_DIM_KEYS.has(k));
  const hasDimName = typeof entry.dim_name === 'string' && entry.dim_name.trim().length > 0;
  const valList = entry.dim_value_list;
  const validList = (Array.isArray(valList) && valList.length > 0) || isParamRef(valList);
  if (badKeys.length > 0 || !hasDimName || !validList) {
    const reasons: string[] = [];
    if (badKeys.length > 0) {
      reasons.push(`误用了非法键名 ${badKeys.join('/')}`);
    }
    if (!hasDimName) {
      reasons.push('缺少非空字符串 dim_name');
    }
    if (!validList) {
      reasons.push('dim_value_list 必须是非空数组或 { param } 引用（禁止标量）');
    }
    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'FILTER_DIMS_INVALID',
      path,
      message: `DQE filter.dims 静默失效错误：${reasons.join('；')}。DQE 会静默忽略错误键名并返回未过滤全量数据！`,
      fixOptions: [
        '修正为 {"dim_name": "<维度中文名>", "dim_value_list": ["<值1>"]}；若已用错误 DSL 调过 DQE，必须重新查询后再绑定',
      ],
    });
  }
}

function checkMetricEntry(entry: unknown, path: string, errors: DqeGuardError[]): void {
  if (!isObj(entry)) {
    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'FILTER_METRICS_INVALID',
      path,
      message:
        'DQE filter.metrics[] 条目必须是对象，且必须使用 metric_name + metric_value_list（数组）；错误形态会被 DQE 服务端静默忽略。',
      fixOptions: [
        '改用正确键名：{"metric_name": "框架执行率", "operator": ">", "metric_value_list": [0.25]}',
      ],
    });
    return;
  }
  const badKeys = Object.keys(entry).filter((k): boolean => FORBIDDEN_METRIC_KEYS.has(k));
  const hasName = typeof entry.metric_name === 'string' && entry.metric_name.trim().length > 0;
  const valList = entry.metric_value_list;
  const validList = Array.isArray(valList) && valList.length > 0;
  if (badKeys.length > 0 || !hasName || !validList) {
    const reasons: string[] = [];
    if (badKeys.length > 0) {
      reasons.push(`误用了非法键名 ${badKeys.join('/')}`);
    }
    if (!hasName) {
      reasons.push('缺少非空字符串 metric_name');
    }
    if (!validList) {
      reasons.push('metric_value_list 必须是非空数组（严禁传数字/字符串标量）');
    }
    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'FILTER_METRICS_INVALID',
      path,
      message: `DQE filter.metrics 静默失效错误：${reasons.join('；')}。DQE 会静默忽略标量或错键名并返回未过滤数据！`,
      fixOptions: [
        '修正为 {"metric_name": "<指标名>", "operator": ">", "metric_value_list": [0.25]}；若已用错误 DSL 调过 DQE，必须重新查询',
      ],
    });
  }
}

function checkObjectFieldEntry(entry: unknown, path: string, errors: DqeGuardError[]): void {
  if (!isObj(entry)) {
    return;
  }
  const hasName = typeof entry.field_name === 'string' && entry.field_name.trim().length > 0;
  const valList = entry.value_list;
  const validList = (Array.isArray(valList) && valList.length > 0) || isParamRef(valList);
  if (hasName && validList) {
    return;
  }
  errors.push({
    type: 'SEMANTIC_ERROR',
    code: 'FILTER_DIMS_INVALID',
    path,
    message:
      '对象查询 filter.fields[] 条目必须声明非空 field_name 且 value_list 为非空数组（或 { param } 引用）。',
    fixOptions: ['修正为 {"field_name": "<字段名>", "operator": "=", "value_list": ["<值>"]}'],
  });
}

export function collectDqeDslFilterErrors(dsl: unknown, basePath: string): DqeGuardError[] {
  if (!isObj(dsl) || !isObj(dsl.filter)) {
    return [];
  }
  const filter = dsl.filter;
  const errors: DqeGuardError[] = [];
  if (Array.isArray(filter.dims)) {
    filter.dims.forEach((entry: unknown, i): void => checkDimEntry(entry, `${basePath}/filter/dims/${i}`, errors));
  }
  if (Array.isArray(filter.metrics)) {
    filter.metrics.forEach((entry: unknown, i): void =>
      checkMetricEntry(entry, `${basePath}/filter/metrics/${i}`, errors),
    );
  }
  if (Array.isArray(filter.fields)) {
    filter.fields.forEach((entry: unknown, i): void =>
      checkObjectFieldEntry(entry, `${basePath}/filter/fields/${i}`, errors),
    );
  }
  return errors;
}

function collectQueryDsls(
  query: JsonObj,
  basePath: string,
  out: Array<{ dsl: unknown; path: string }>,
): void {
  const pushBody = (body: unknown, bodyPath: string): void => {
    if (!isObj(body) || !Array.isArray(body.dsl_list)) {
      return;
    }
    body.dsl_list.forEach((dsl: unknown, i): number => out.push({ dsl, path: `${bodyPath}/dsl_list/${i}` }));
  };
  pushBody(query.body, `${basePath}/body`);
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const modeObj = query[modeKey];
    if (!isObj(modeObj) || !isObj(modeObj.cases)) {
      continue;
    }
    for (const [caseName, caseVal] of Object.entries(modeObj.cases)) {
      if (isObj(caseVal)) {
        pushBody(caseVal.body, `${basePath}/${modeKey}/cases/${caseName}/body`);
      }
    }
  }
}

export function collectDocumentDqeFilterErrors(document: unknown): DqeGuardError[] {
  if (!isObj(document) || !isObj(document.dataSources)) {
    return [];
  }
  const errors: DqeGuardError[] = [];
  for (const [dsId, ds] of Object.entries(document.dataSources)) {
    if (!isObj(ds) || !isObj(ds.source) || !isObj(ds.source.query)) {
      continue;
    }
    const dsls: Array<{ dsl: unknown; path: string }> = [];
    collectQueryDsls(ds.source.query, `/dataSources/${dsId}/source/query`, dsls);
    for (const item of dsls) {
      errors.push(...collectDqeDslFilterErrors(item.dsl, item.path));
    }
  }
  return errors;
}

function collectFilterGroupTrustedIds(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (isList(node)) {
    for (const item of node) {
      collectFilterGroupTrustedIds(item, out);
    }
    return;
  }
  const obj = node as JsonObj;
  if (obj.type === 'filterGroup' && isObj(obj.props)) {
    const fid = typeof obj.props.filterId === 'string' ? obj.props.filterId : '';
    const hasOpts = Array.isArray(obj.props.options) && obj.props.options.length > 0;
    if (fid && hasOpts) {
      out.add(fid);
    }
  }
  for (const val of Object.values(obj)) {
    collectFilterGroupTrustedIds(val, out);
  }
}

function collectQueryFilterDeps(q: JsonObj, deps: Set<string>): void {
  if (isObj(q.filterBindings)) {
    for (const id of Object.keys(q.filterBindings)) {
      deps.add(id);
    }
  }
  for (const modeKey of ['queryModes', 'timeModes'] as const) {
    const m = q[modeKey];
    if (!isObj(m)) {
      continue;
    }
    if (typeof m.filterId === 'string') {
      deps.add(m.filterId);
    }
    if (!isObj(m.cases)) {
      continue;
    }
    for (const c of Object.values(m.cases)) {
      if (isObj(c) && isObj(c.filterBindings)) {
        for (const id of Object.keys(c.filterBindings)) {
          deps.add(id);
        }
      }
    }
  }
}

function collectVisibilityFilterDeps(node: unknown, deps: Set<string>): void {
  if (!node || typeof node !== 'object') {
    return;
  }
  if (isList(node)) {
    for (const item of node) {
      collectVisibilityFilterDeps(item, deps);
    }
    return;
  }
  const obj = node as JsonObj;
  if (typeof obj.filter === 'string') {
    deps.add(obj.filter);
  }
  for (const val of Object.values(obj)) {
    collectVisibilityFilterDeps(val, deps);
  }
}

function collectFilterDependencyIds(document: JsonObj): Set<string> {
  const deps = new Set<string>();
  const dsMap = isObj(document.dataSources) ? document.dataSources : {};
  for (const ds of Object.values(dsMap)) {
    if (isObj(ds) && isObj(ds.source) && isObj(ds.source.query)) {
      collectQueryFilterDeps(ds.source.query, deps);
    }
  }
  collectVisibilityFilterDeps(document.sections, deps);
  return deps;
}

export function collectUntrustedDimensionBlockingErrors(document: unknown): DqeGuardError[] {
  if (!isObj(document) || !Array.isArray(document.filters)) {
    return [];
  }
  const trustedByGroup = new Set<string>();
  collectFilterGroupTrustedIds(document.sections, trustedByGroup);
  const deps = collectFilterDependencyIds(document);
  const errors: DqeGuardError[] = [];

  document.filters.forEach((raw: unknown, idx): void => {
    if (!isObj(raw) || raw.type !== 'dimension') {
      return;
    }
    if (raw.visible === false) {
      return;
    }
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!id || !deps.has(id)) {
      return;
    }
    const isHierarchy = Array.isArray(raw.hierarchy) && raw.hierarchy.length >= 2;
    const hasOptions = Array.isArray(raw.options) && raw.options.length > 0;
    const hasCandidates = isObj(raw.candidates);
    if (isHierarchy || hasOptions) {
      return;
    }
    if (hasCandidates || trustedByGroup.has(id)) {
      return;
    }

    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES',
      path: `/filters/${idx}`,
      message: [
        `维度筛选器 "${id}"（dimension: "${String(raw.dimension ?? '')}"）既未声明 options / candidates，`,
        '也未被带 props.options 的 filterGroup 认领，但被查询或组件 visibleWhen 依赖。',
        '运行时可信候选门禁会将其标为 BLOCKED，导致所有依赖它的图表/查询彻底不发 DQE 请求（永久灰骨架）！',
      ].join(''),
      fixOptions: [
        `若 "${id}" 是图表卡内切换（如中国区/海外、商务/合同），请从 iocHeader.props.filterIds 移除，改在对应 compositeCard 内放 filterGroup 并显式声明 props.options`,
        `若 "${id}" 是页头动态维度筛选，请配置独立候选数据源 candidates: { dataSource, valueField, labelField }（或显式静态 options）`,
      ],
    });
  });
  return errors;
}

export function collectGroupedFieldsAuthoringErrors(document: unknown): DqeGuardError[] {
  if (!isObj(document) || !isObj(document.dataSources)) {
    return [];
  }
  const errors: DqeGuardError[] = [];
  for (const [dsId, ds] of Object.entries(document.dataSources)) {
    if (!isObj(ds) || !isObj(ds.fields)) {
      continue;
    }
    const fields = ds.fields;
    const dims = isObj(fields.dimensions) ? fields.dimensions : undefined;
    const meas = isObj(fields.measures) ? fields.measures : undefined;
    const isGrouped =
      ('dimensions' in fields && typeof dims?.type !== 'string') ||
      ('measures' in fields && typeof meas?.type !== 'string');
    if (!isGrouped) {
      continue;
    }
    const encodedId = dsId.replaceAll('~', '~0').replaceAll('/', '~1');
    errors.push({
      type: 'SEMANTIC_ERROR',
      code: 'GROUPED_QUERY_FIELDS_FORBIDDEN',
      path: `/dataSources/${encodedId}/fields`,
      message: `数据源 "${dsId}" 的 fields 误写成了 { dimensions, measures } 分组结构；创作态统一要求平铺字典结构 { "<fieldId>": { type, role, label, queryField } }。`,
      fixOptions: [
        [
          '将 fields 改为平铺结构，例如：{"rep-office": {"type":"string","role":"dimension","label":"代表处","queryField":"代表处"}, ',
          '"norm-rate": {"type":"number","role":"measure","label":"规范率","queryField":"商务申请规范率"}}',
        ].join(''),
      ],
    });
  }
  return errors;
}
