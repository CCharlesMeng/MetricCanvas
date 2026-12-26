import { ownEntry } from '../own-entry';
import { headerDeclarations } from '../ioc/header-binding';
import { allowedFilterParts, declaredFilterSample } from '../filters/filter-condition-sample';
import { sourceFilterIds } from '../query/data-source-references';
import { expandedColumnFilterIds } from '../table/condition-scope';
import { visitTableColumns } from '../table/columns';
import {
  conditionDepth,
  conditionLeaves,
  conditionTestTypeError,
  type ConditionValue,
} from '../condition';
import type { Condition } from '../schema/condition';
import type { Page, Component } from '../page-types';
import { resolveDataSourceFields } from '../query/data-source';
import type { FieldDefinition } from '../fields/field';
import type { TypedError } from '../errors';

export interface PolicyNode {
  visibleWhen?: Condition;
  enabledWhen?: Condition;
}
interface PolicyEntry extends PolicyNode {
  navigate?: PolicyNode;
  openDetail?: PolicyNode;
}
export interface PolicySite {
  node: PolicyNode;
  path: string;
  fields?: Record<string, FieldDefinition>;
}
function addPolicySite(
  sites: PolicySite[],
  path: string,
  node?: PolicyNode,
  fields?: Record<string, FieldDefinition>,
): void {
  if (node) {
    sites.push({ node, path, fields });
  }
}

function addPolicyEntry(
  sites: PolicySite[],
  node: PolicyEntry,
  path: string,
  fields?: Record<string, FieldDefinition>,
): void {
  addPolicySite(sites, path, node, fields);
  if (node.navigate) {
    addPolicySite(sites, `${path}/navigate`, node.navigate, fields);
  }
  if (node.openDetail) {
    addPolicySite(sites, `${path}/openDetail`, node.openDetail, fields);
  }
}

function collectMetricCardChanges(
  sites: PolicySite[],
  node: Extract<Component, { type: 'metricCard' }>,
  path: string,
): void {
  for (const key of ['rows', 'secondaryRows'] as const) {
    node.props[key]?.forEach((row, rowIndex): void => {
      row.changes?.forEach((change, changeIndex): void => {
        addPolicySite(sites, `${path}/props/${key}/${rowIndex}/changes/${changeIndex}`, change);
      });
    });
  }
}

function collectComponentPolicyEntries(
  sites: PolicySite[],
  props: Component['props'],
  path: string,
  fields?: Record<string, FieldDefinition>,
): void {
  if ('actions' in props) {
    props.actions?.forEach((item, i): void =>
      addPolicyEntry(sites, item, `${path}/props/actions/${i}`, fields),
    );
  }
  if ('links' in props) {
    props.links?.forEach((item, i): void =>
      addPolicyEntry(sites, item, `${path}/props/links/${i}`, fields),
    );
  }
  if ('action' in props && props.action) {
    addPolicyEntry(sites, props.action, `${path}/props/action`);
  }
  if ('parts' in props) {
    props.parts?.forEach((item, i): void => {
      if (typeof item === 'object') {
        addPolicySite(sites, `${path}/props/parts/${i}`, item);
      }
    });
  }
}

function collectTablePolicies(
  sites: PolicySite[],
  node: Extract<Component, { type: 'table' }>,
  path: string,
  fields?: Record<string, FieldDefinition>,
): void {
  if (node.props.rowVisibleWhen) {
    addPolicySite(sites, `${path}/props/row`, { visibleWhen: node.props.rowVisibleWhen }, fields);
  }
  visitTableColumns(node.props.columns, `${path}/props/columns`, (col, p): void => {
    addPolicySite(sites, p, col);
    if (col.kind !== 'group') {
      for (const key of ['navigate', 'openDetail', 'selection'] as const) {
        addPolicySite(sites, `${p}/${key}`, col[key], fields);
      }
      for (const [id, target] of Object.entries(col.navigateBySource?.cases ?? {})) {
        addPolicySite(sites, `${p}/navigateBySource/cases/${id}`, target, fields);
      }
    }
  });
  for (const key of ['search', 'export'] as const) {
    addPolicySite(sites, `${path}/props/toolbar/${key}`, node.props.toolbar?.[key]);
  }
}

function collectComponentPolicies(
  page: Page,
  sites: PolicySite[],
  node: Component,
  path: string,
): void {
  addPolicySite(sites, path, node);
  if (node.type === 'barChart' || node.type === 'lineChart') {
    node.props.series.forEach((series, i): void =>
      addPolicySite(sites, `${path}/props/series/${i}`, series),
    );
  }
  if (node.type === 'metricCard') {
    collectMetricCardChanges(sites, node, path);
  }
  const source = node.data?.main ? page.dataSources[node.data.main] : undefined;
  const fields = source ? resolveDataSourceFields(source) : undefined;
  collectComponentPolicyEntries(sites, node.props, path, fields);
  if (node.type === 'tabContainer') {
    node.props.tabs.forEach((tab, i): void => {
      const p = `${path}/props/tabs/${i}`;
      addPolicySite(sites, p, tab);
      ('components' in tab ? tab.components : [tab.component]).forEach((child, j): void =>
        collectComponentPolicies(
          page,
          sites,
          child,
          `${p}/${'components' in tab ? `components/${j}` : 'component'}`,
        ),
      );
    });
  }
  if (node.type === 'compositeCard') {
    node.props.components.forEach((child, i): void =>
      collectComponentPolicies(page, sites, child, `${path}/props/components/${i}`),
    );
  }
  if (node.type === 'table') {
    collectTablePolicies(sites, node, path, fields);
  }
}

/** Closed traversal: never interpret query bodies, raw rows or opaque presentation extensions. */
export function presentationPolicies(page: Page): PolicySite[] {
  const sites: PolicySite[] = [];
  page.filters?.forEach((node, i): void => addPolicySite(sites, `/filters/${i}`, node));
  page.sectionGroups?.forEach((node, i): void => addPolicySite(sites, `/sectionGroups/${i}`, node));
  page.sections.forEach((section, i): void => {
    addPolicySite(sites, `/sections/${i}`, section);
    section.components.forEach((node, j): void =>
      collectComponentPolicies(page, sites, node, `/sections/${i}/components/${j}`),
    );
  });
  page.detailViews?.forEach((view, i): void =>
    view.components.forEach((node, j): void =>
      collectComponentPolicies(page, sites, node, `/detailViews/${i}/components/${j}`),
    ),
  );
  for (const header of headerDeclarations(page)) {
    const identity = header.props
      .identity as import('../schema/ioc-header').IocHeaderDeclaration['identity'];
    addPolicySite(sites, `${header.path}/identity/titleNavigate`, identity?.titleNavigate);
  }
  return sites;
}
function sampleForField(field: FieldDefinition): ConditionValue | undefined {
  if (field.type === 'string' || field.type === 'date') {
    return '';
  }
  if (field.type === 'number' || field.type === 'money') {
    return 0;
  }
  if (field.type === 'boolean') {
    return false;
  }
  return undefined;
}
function filterSample(
  page: Page,
  leaf: Extract<Condition, { filter: string }>,
): ConditionValue | undefined {
  const f = page.filters?.find((candidate): boolean => candidate.id === leaf.filter);
  if (!f) {
    return undefined;
  }
  return declaredFilterSample(f, leaf.part);
}
type PolicyFailFn = (path: string, message: string, details?: Partial<TypedError>) => void;

function failMissingPolicySample(
  page: Page,
  leaf: Exclude<
    ReturnType<typeof conditionLeaves>[number],
    { permission: string } | { fact: string }
  >,
  site: PolicySite,
  path: string,
  fail: PolicyFailFn,
): void {
  if ('filter' in leaf) {
    const f = page.filters?.find((candidate): boolean => candidate.id === leaf.filter);
    if (!f) {
      const ids = (page.filters ?? []).map((candidate): string => candidate.id);
      fail(path, `条件引用了不存在的来源：筛选器 "${leaf.filter}" 未在页面 filters 中声明`, {
        code: 'CONDITION_FILTER_NOT_FOUND',
        ...(ids.length > 0 ? { allowedValues: ids } : {}),
        hint: '请先在顶层 filters 中声明该筛选器，或改为已有筛选器 ID',
      });
      return;
    }
    const allowed = allowedFilterParts(f);
    if (f.type === 'dimension' && leaf.part === 'value') {
      fail(
        path,
        `维度筛选器 "${leaf.filter}" 不支持 part:"value"，请改用 part:"values" 并配合 containsAny/containsAll/isEmpty/isNotEmpty`,
        {
          code: 'CONDITION_INVALID_FILTER_PART',
          allowedValues: allowed,
          hint: `示例：{"filter":"${leaf.filter}","part":"values","op":"containsAny","values":["目标值"]}`,
        },
      );
      return;
    }
    fail(path, `筛选器 "${leaf.filter}"（type="${f.type}"）不支持 part:"${leaf.part}"`, {
      code: 'CONDITION_INVALID_FILTER_PART',
      allowedValues: allowed,
      hint: `该筛选器允许的 part：${allowed.join(' | ')}`,
    });
    return;
  }
  if (!site.fields) {
    fail(path, '当前位置缺少行上下文，不能使用 row 条件（仅表格行、列或行级动作支持 row）', {
      code: 'CONDITION_ROW_CONTEXT_MISSING',
    });
    return;
  }
  if (!Object.hasOwn(site.fields, leaf.row)) {
    fail(path, `行条件引用了不存在的字段 "${leaf.row}"（未在数据源 fields 中声明）`, {
      code: 'CONDITION_ROW_FIELD_NOT_FOUND',
      allowedValues: Object.keys(site.fields),
    });
    return;
  }
  fail(
    path,
    `行条件引用的字段 "${leaf.row}" 类型不支持条件比较（仅支持 string/date/number/money/boolean）`,
    {
      code: 'CONDITION_ROW_FIELD_UNSUPPORTED',
    },
  );
}

type FilterConditionLeaf = Extract<ReturnType<typeof conditionLeaves>[number], { filter: string }>;

function isFilterLevelWithValues(
  leaf: ReturnType<typeof conditionLeaves>[number],
): leaf is FilterConditionLeaf & ({ value: unknown } | { values: readonly unknown[] }) {
  if (!('filter' in leaf) || leaf.part !== 'level') {
    return false;
  }
  return 'value' in leaf || 'values' in leaf;
}

function checkPolicyLeaf(
  page: Page,
  leaf: ReturnType<typeof conditionLeaves>[number],
  site: PolicySite,
  path: string,
  fail: PolicyFailFn,
): void {
  if ('permission' in leaf || 'fact' in leaf) {
    return;
  }
  let sample: ReturnType<typeof filterSample>;
  if ('filter' in leaf) {
    sample = filterSample(page, leaf);
  } else {
    const field = ownEntry(site.fields, leaf.row);
    sample = field && sampleForField(field);
  }
  if (sample === undefined) {
    failMissingPolicySample(page, leaf, site, path, fail);
    return;
  }
  policyLeafTypeErrors(leaf, sample, path, fail);
  if (isFilterLevelWithValues(leaf)) {
    const f = page.filters?.find((candidate): boolean => candidate.id === leaf.filter);
    const values = 'values' in leaf ? leaf.values : [leaf.value];
    if (
      f?.type === 'dimension' &&
      values.some((value): boolean => !f.hierarchy?.some((level): boolean => level.id === value))
    ) {
      fail(path, '条件引用了未声明的层级');
    }
  }
}

function checkAllPolicyConditions(page: Page, policies: PolicySite[], fail: PolicyFailFn): void {
  for (const site of policies) {
    for (const key of ['visibleWhen', 'enabledWhen'] as const) {
      const condition = site.node[key];
      if (!condition) {
        continue;
      }
      const path = `${site.path}/${key}`;
      if (conditionDepth(condition) > 4 || conditionLeaves(condition).length > 64) {
        fail(path, '条件超过4层或64个叶子');
      }
      for (const leaf of conditionLeaves(condition)) {
        checkPolicyLeaf(page, leaf, site, path, fail);
      }
    }
  }
}

function checkPolicyText(c: Component, path: string, fail: PolicyFailFn): void {
  if (c.type !== 'text' || !c.props.parts) {
    return;
  }
  if (new Set(c.props.parts.map((part): string => part.id)).size !== c.props.parts.length) {
    fail(`${path}/props/parts`, '条件正文片段id必须唯一');
  }
  if (c.props.body !== undefined || c.props.bodyFormat !== undefined) {
    fail(`${path}/props/parts`, '条件正文片段与body/bodyFormat互斥');
  }
}

function checkPolicyTableRowKey(
  c: Extract<Component, { type: 'table' }>,
  path: string,
  fail: PolicyFailFn,
  source?: Page['dataSources'][string],
): void {
  if (!c.props.rowKey) {
    fail(`${path}/props/rowKey`, '条件行的选择、动作与详情需要稳定rowKey');
  }
  if (!c.props.rowKey || !source) {
    return;
  }
  const key = resolveDataSourceFields(source)[c.props.rowKey];
  if (!key || key.role !== 'dimension' || !['string', 'number'].includes(key.type)) {
    fail(`${path}/props/rowKey`, '条件行键必须引用已声明的string/number维度');
  }
}

function checkPolicyTable(
  page: Page,
  policies: PolicySite[],
  c: Component,
  path: string,
  fail: PolicyFailFn,
): void {
  if (c.type !== 'table') {
    return;
  }
  const source = page.dataSources[c.data.main];
  const nonCompleteRemote =
    source &&
    source.source.type !== 'inline' &&
    (source.source.type === 'pagedJoin' ||
      c.props.pagination?.mode === 'query' ||
      (source.source.type === 'query' && source.source.resultScope !== 'complete'));
  if (c.props.rowVisibleWhen && nonCompleteRemote) {
    fail(`${path}/props/rowVisibleWhen`, '行展示条件只支持完整本地结果；远程窗口请使用查询绑定');
  }
  const columnsText = JSON.stringify(c.props.columns);
  const interaction =
    !!c.props.actions?.length ||
    columnsText.includes('selection') ||
    columnsText.includes('openDetail') ||
    columnsText.includes('navigate');
  const conditionalRows =
    !!c.props.rowVisibleWhen ||
    policies.some(
      (site): boolean =>
        site.path.startsWith(`${path}/props/`) &&
        [site.node.visibleWhen, site.node.enabledWhen].some(
          (condition): boolean | undefined =>
            condition && conditionLeaves(condition).some((leaf): boolean => 'row' in leaf),
        ),
    );
  if (conditionalRows && interaction) {
    checkPolicyTableRowKey(c, path, fail, source);
  }
}

function checkPolicyButton(page: Page, c: Component, path: string, fail: PolicyFailFn): void {
  if (c.type !== 'button' || !('openDetail' in c.props.action)) {
    return;
  }
  if ('fields' in c.props.action.openDetail) {
    fail(`${path}/props/action`, '独立按钮没有行上下文，不能打开行字段详情');
    return;
  }
  const targetView =
    'view' in c.props.action.openDetail ? c.props.action.openDetail.view : undefined;
  if (!page.detailViews?.some((view): boolean => view.id === targetView)) {
    fail(`${path}/props/action/openDetail/view`, '详情视图不存在');
  }
}

function checkPolicyActions(
  page: Page,
  policies: PolicySite[],
  consumedFilters: ReadonlySet<string>,
  errors: TypedError[],
): void {
  for (const site of policies) {
    const action = site.node as PolicyNode & {
      writeFilter?: string;
      field?: unknown;
      level?: string;
    };
    const { writeFilter } = action;
    if (!writeFilter) {
      continue;
    }
    const target = page.filters?.find((f): boolean => f.id === writeFilter);
    if (target?.type !== 'dimension') {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${site.path}/writeFilter`,
        message: '动作必须写入已声明维度筛选器',
      });
    }
    if (
      target?.type === 'dimension' &&
      action.level &&
      !target.hierarchy?.some((level): boolean => level.id === action.level)
    ) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${site.path}/level`,
        message: '动作引用了未声明的层级',
      });
    }
    const hasSourceConsumer = Object.values(page.dataSources).some((source): boolean =>
      sourceFilterIds(source).includes(writeFilter),
    );
    if (!consumedFilters.has(writeFilter) && !hasSourceConsumer) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: site.path,
        message: '筛选写入必须有查询绑定或显隐消费方',
      });
    }
    if (action.field && !site.fields) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `${site.path}/field`,
        message: '当前动作没有行上下文',
      });
    }
  }
}

export function presentationPolicyErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const policies = presentationPolicies(page);
  const consumedFilters = new Set([
    ...expandedColumnFilterIds(page),
    ...policies.flatMap((site): string[] =>
      [site.node.visibleWhen, site.node.enabledWhen].flatMap((condition): string[] =>
        condition
          ? conditionLeaves(condition).flatMap((leaf): string[] =>
              'filter' in leaf ? [leaf.filter] : [],
            )
          : [],
      ),
    ),
  ]);
  const fail: PolicyFailFn = (path, message, details): number =>
    errors.push({ type: 'SCHEMA_ERROR', path, message, ...details });
  checkPolicyActions(page, policies, consumedFilters, errors);
  checkAllPolicyConditions(page, policies, fail);
  // Reuse the canonical component traversal, including snapshot/query details.
  walkPageComponents(page, (c, path): void => {
    checkPolicyText(c, path, fail);
    checkPolicyTable(page, policies, c, path, fail);
    checkPolicyButton(page, c, path, fail);
  });
  return errors;
}
function conditionLeafValues(leaf: ReturnType<typeof conditionLeaves>[number]): readonly unknown[] {
  if ('values' in leaf) {
    return leaf.values;
  }
  return 'value' in leaf ? [leaf.value] : [];
}

function invalidPeriodModeLiteral(leaf: ReturnType<typeof conditionLeaves>[number]): boolean {
  if (!('filter' in leaf) || leaf.part !== 'mode') {
    return false;
  }
  const values = conditionLeafValues(leaf);
  return values.some(
    (value): boolean => !['year', 'quarter', 'month', 'last12Months'].includes(String(value)),
  );
}
function policyLeafTypeErrors(
  leaf: ReturnType<typeof conditionLeaves>[number],
  sample: ConditionValue,
  path: string,
  fail: (path: string, message: string) => void,
): void {
  if ('permission' in leaf) {
    return;
  }
  if (conditionTestTypeError(leaf, sample)) {
    fail(path, '条件操作或字面量与来源类型不匹配');
  }
  if (invalidPeriodModeLiteral(leaf)) {
    fail(path, '条件引用了未知期间模式');
  }
}
import { walkPageComponents } from '../components/component-walk';

export function filterHasPresentationConsumer(page: Page, id: string): boolean {
  return (
    expandedColumnFilterIds(page).has(id) ||
    presentationPolicies(page).some((site): boolean =>
      [site.node.visibleWhen, site.node.enabledWhen].some(
        (condition): boolean | undefined =>
          condition &&
          conditionLeaves(condition).some(
            (leaf): boolean => 'filter' in leaf && leaf.filter === id,
          ),
      ),
    )
  );
}
export function filterHasObservableConsumer(page: Page, id: string): boolean {
  return (
    filterHasPresentationConsumer(page, id) ||
    Object.values(page.dataSources).some((source): boolean => sourceFilterIds(source).includes(id))
  );
}
