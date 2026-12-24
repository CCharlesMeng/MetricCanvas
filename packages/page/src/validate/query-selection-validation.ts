import { escapePointer } from '../json-pointer';
import type { TimeMode } from '../filters/filter-types';
import { isObjectDqeItem, objectOutputFields } from '../query/dqe-object';
import { fieldSelectionIds } from '../fields/field-selection';
import { enumSelector } from '../filters/amount-filter';
import { filterGroupOptions } from '../filters/filter-group';
import { querySelection, querySelectors } from '../query/query-selection';
import type { DqeQueryDefinition, DqeQueryCase } from '../query';
import type { Page } from '../page';
import type { TypedError } from '../errors';
import { hasQueryFieldMapping } from '../fields/field';
import { computeOutputFields } from '../compute';
import type { QueryDataSource } from '../query/data-source';

function issue(path: string, message: string): TypedError {
  return { type: 'SCHEMA_ERROR', path, message };
}
function selectorOptions(page: Page, id: string): string[] | undefined {
  const group = filterGroupOptions(page).get(id);
  if (group) {
    return [...group];
  }
  return enumSelector(page.filters ?? [], id)
    ?.options?.filter((option): boolean => !option.disabled)
    .map((option): string => option.value);
}
function projection(leaf: DqeQueryCase, flat = false): string {
  const item = leaf.body.dsl_list[0];
  if (isObjectDqeItem(item)) {
    return JSON.stringify(objectOutputFields(item).sort());
  }
  const groups = [captions(item.output_dims), captions(item.output_metrics)];
  return JSON.stringify(flat ? groups.flat().sort() : groups);
}
function captions(value: unknown): unknown[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item: unknown): unknown => (typeof item === 'string' ? item : alias(item))).sort();
}
function alias(value: unknown): unknown {
  return value && typeof value === 'object' && 'alias' in value ? value.alias : null;
}
type QueryModes = NonNullable<DqeQueryDefinition['queryModes']>;
type TimeModes = NonNullable<DqeQueryDefinition['timeModes']>;
function caseErrors(selection: QueryModes, path: string): TypedError[] {
  const errors: TypedError[] = [];
  if (
    !Object.values(selection.cases).some(
      (leaf): Record<string, string> | undefined => leaf.fieldMappings,
    )
  ) {
    const outputs = Object.values(selection.cases).map((leaf): string =>
      projection(leaf, hasObjectCase(selection)),
    );
    if (new Set(outputs).size > 1) {
      errors.push(
        issue(
          path,
          '查询模式case必须输出相同字段/类型/货币映射；不同原始字段名须声明case.fieldMappings',
        ),
      );
    }
  }
  for (const [key, leaf] of Object.entries(selection.cases)) {
    const location = `${path}/cases/${escapePointer(key)}`;
    if (Object.hasOwn(leaf.filterBindings, selection.filterId)) {
      errors.push(issue(location, '查询模式选择器不能同时作为该case的DQE谓词'));
    }
  }
  return errors;
}
function modeErrors(page: Page, selection: QueryModes, path: string): TypedError[] {
  const errors: TypedError[] = [];
  const options = selectorOptions(page, selection.filterId);
  if (!options) {
    errors.push(issue(path, 'queryModes必须引用固定单选filterGroup或required单选封闭枚举'));
  }
  if (
    options &&
    (options.length !== Object.keys(selection.cases).length ||
      options.some((key): boolean => !Object.hasOwn(selection.cases, key)))
  ) {
    errors.push(issue(path, '查询case必须穷尽声明模式'));
  }
  return [...errors, ...caseErrors(selection, path)];
}
function mappingErrors(source: QueryDataSource, selection: QueryModes, path: string, conflicts: TypedError[]): TypedError[] {
  if (
    !Object.values(selection.cases).some(
      (leaf): Record<string, string> | undefined => leaf.fieldMappings,
    )
  ) {
    return [];
  }
  const errors: TypedError[] = [];
  const produced = new Set(computeOutputFields(source.compute ?? []));
  // A complete branch replaces root mappings, so this conflict does not prevent projection.
  if (Object.values(source.fields).some(hasQueryFieldMapping)) {
    conflicts.push(
      issue(
        path,
        'queryModes的queryField映射只在各case.fieldMappings声明，根fields保留结果字段契约',
      ),
    );
  }
  if (source.source.initial) {
    errors.push(issue(path, 'queryModes不接受缺少分支证明的initial'));
  }
  for (const [key, leaf] of Object.entries(selection.cases)) {
    const location = `${path}/queryModes/cases/${escapePointer(key)}/fieldMappings`;
    if (!leaf.fieldMappings) {
      errors.push(issue(location, '每个case须显式声明完整fieldMappings'));
      continue;
    }
    for (const id of Object.keys(leaf.fieldMappings)) {
      if (!Object.hasOwn(source.fields, id) || produced.has(id)) {
        errors.push(issue(location, `fieldMappings必须引用已声明的外部结果字段:${id}`));
      }
    }
    for (const id of Object.keys(source.fields)) {
      if (!produced.has(id) && !Object.hasOwn(leaf.fieldMappings, id)) {
        errors.push(issue(location, `fieldMappings缺少页面字段:${id}`));
      }
    }
  }
  return errors;
}
function shapeErrors(page: Page, query: DqeQueryDefinition, path: string): TypedError[] {
  const errors: TypedError[] = [];
  if ([query.body, query.timeModes, query.queryModes].filter(Boolean).length !== 1) {
    errors.push(issue(path, '查询必须互斥声明普通body、timeModes或queryModes'));
  }
  if (hasRootBindings(query)) {
    errors.push(issue(path, '模式查询与普通body/filterBindings/paramBindings互斥'));
  }
  if (!query.timeModes && boundTimeModes(page, query)) {
    errors.push(issue(path, '模式筛选必须使用显式timeModes完整查询'));
  }
  return errors;
}
function hasRootBindings(query: DqeQueryDefinition): boolean {
  return !!querySelection(query) && !!(query.body || query.filterBindings || query.paramBindings);
}
function boundTimeModes(page: Page, query: DqeQueryDefinition): boolean {
  // timeModes cannot be nested inside a dimension-selected branch in the first release.
  const leaves = query.queryModes ? Object.values(query.queryModes.cases) : [query];
  return leaves.some((leaf): boolean =>
    Object.keys(leaf.filterBindings ?? {}).some((id): boolean | undefined =>
      page.filters?.some(
        (f): boolean => f.id === id && f.type === 'timeRange' && f.display === 'modes',
      ),
    ),
  );
}
export function queryBudgetErrors(page: Page): TypedError[] {
  const selectors = new Map(
    [...querySelectors(page)].map(([id, values]): [string, number] => [id, values.length]),
  );
  if (!selectors.size) {
    return [];
  }
  for (const id of fieldSelectionIds(page)) {
    const options = selectorOptions(page, id);
    if (options) {
      selectors.set(id, options.length);
    }
  }
  return [...selectors.values()].reduce((total, size): number => total * size, 1) > 4096
    ? [issue('/dataSources', '查询模式组合超过4096')]
    : [];
}
export function querySelectionErrors(page: Page, conflicts: TypedError[]): TypedError[] {
  const errors: TypedError[] = [];
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type !== 'query' || !source.source.query.queryModes) {
      continue;
    }
    const query = source.source.query;
    const path = `/dataSources/${escapePointer(id)}/source/query`;
    errors.push(...shapeErrors(page, query, path));
    const selection = source.source.query.queryModes;
    errors.push(...mappingErrors(source as QueryDataSource, selection, path, conflicts));
    errors.push(...modeErrors(page, selection, `${path}/queryModes`));
  }
  return errors;
}

/** Keep existing timeModes error paths, messages and ordering while sharing selection. */
export function timeQueryErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type !== 'query' || source.source.query.queryModes) {
      continue;
    }
    const query = source.source.query;
    const path = `/dataSources/${id}/source/query`;
    if (!!query.body === !!query.timeModes) {
      errors.push(issue(path, '查询必须互斥声明普通body或timeModes'));
    }
    if (!query.timeModes && boundTimeModes(page, query)) {
      errors.push(issue(path, '模式筛选必须使用显式timeModes完整查询'));
    }
    if (query.timeModes) {
      errors.push(...timeModeErrors(page, query, query.timeModes, path));
    }
  }
  return errors;
}
function timeModeErrors(
  page: Page,
  query: DqeQueryDefinition,
  selection: TimeModes,
  path: string,
): TypedError[] {
  const errors: TypedError[] = [];
  if (query.body || query.filterBindings || query.paramBindings) {
    errors.push(issue(path, '模式查询与普通body/filterBindings/paramBindings互斥'));
  }
  const filter = page.filters?.find((item): boolean => item.id === selection.filterId);
  if (filter?.type !== 'timeRange' || filter.display !== 'modes') {
    return [...errors, issue(path, 'timeModes必须引用模式范围筛选')];
  }
  const modes = filter.modes?.map((item): TimeMode => item.id) ?? [];
  if (
    modes.length !== Object.keys(selection.cases).length ||
    modes.some((mode): boolean => !Object.hasOwn(selection.cases, mode))
  ) {
    errors.push(issue(path, '查询case必须穷尽声明模式'));
  }
  let previous: string | undefined;
  for (const [mode, leaf] of Object.entries(selection.cases)) {
    if (leaf.filterBindings[filter.id]?.target !== 'time') {
      errors.push(issue(path, '每个case须显式绑定模式时间范围'));
    }
    const outputs = projection(leaf, hasObjectCase(selection));
    if (previous !== undefined && outputs !== previous) {
      errors.push(issue(path, '模式case必须输出相同字段/类型/货币映射'));
    }
    previous = outputs;
    if (!timePeriodMatches(mode, leaf)) {
      errors.push(issue(path, '静态查询period必须匹配显式模式'));
    }
  }
  return errors;
}
function expectedTimePeriod(mode: string): string {
  if (mode === 'month') {
    return 'month';
  }
  return mode === 'isoWeek' ? 'week' : 'day';
}

function timePeriodMatches(mode: string, leaf: DqeQueryCase): boolean {
  const item = leaf.body.dsl_list[0];
  if (
    Object.values(leaf.filterBindings).some(
      (binding): boolean =>
        binding.target === 'time' && !!binding.queryField && !!binding.valueFormat,
    )
  ) {
    return true;
  }
  if (isObjectDqeItem(item)) {
    return false;
  }
  const filter = item.filter;
  if (!filter || typeof filter !== 'object' || Array.isArray(filter)) {
    return false;
  }
  const time = filter.time;
  if (!time || typeof time !== 'object' || Array.isArray(time)) {
    return false;
  }
  const expected = expectedTimePeriod(mode);
  return time.period === expected;
}

function hasObjectCase(selection: QueryModes | TimeModes): boolean {
  return Object.values(selection.cases).some((leaf): boolean =>
    isObjectDqeItem(leaf.body.dsl_list[0]),
  );
}
