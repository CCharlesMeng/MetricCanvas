import { escapePointer } from '../json-pointer';
import { walkComponents } from '../components/component-walk';
import type { TypedError } from '../errors';
import type { Page } from '../page';
import {
  dataSourceRowFilter,
  isQueryDataSource,
  type DataSource,
  type DataSourceRowFilterRule,
} from '../query/data-source';
import { schemaError } from './helpers';

export const BUILTIN_IOC_NAMED_SET_IDS = ['region-dept', 'rep-office'] as const;
export type BuiltinIocNamedSetId = (typeof BUILTIN_IOC_NAMED_SET_IDS)[number];

const BUILTIN_NAMED_SET_ALIASES: Readonly<Record<string, BuiltinIocNamedSetId>> = {
  department: 'region-dept',
  dept: 'region-dept',
  region: 'region-dept',
  regions: 'region-dept',
  'region-department': 'region-dept',
  'region-depts': 'region-dept',
  regiondept: 'region-dept',
  'region-dep': 'region-dept',
  'reg-dept': 'region-dept',
  'region-name': 'region-dept',
  'region-dept-name': 'region-dept',
  'region-dept-code': 'region-dept',
  office: 'rep-office',
  offices: 'rep-office',
  'rep-offices': 'rep-office',
  repoffice: 'rep-office',
  'rep-off': 'rep-office',
  'representative-office': 'rep-office',
  'rep-office-name': 'rep-office',
  'rep-office-code': 'rep-office',
};

export function isBuiltinIocNamedSetId(id: string): id is BuiltinIocNamedSetId {
  return id === 'region-dept' || id === 'rep-office';
}

function editDistanceAtMostTwo(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) {
    return 3;
  }
  const prev = Array.from({ length: b.length + 1 }, (_, index): number => index);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) {
        rowMin = curr[j];
      }
    }
    if (rowMin > 2) {
      return 3;
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

/** Detect non-canonical aliases or near-misspellings of built-in IOC named sets. */
export function suggestBuiltinNamedSetId(id: string): BuiltinIocNamedSetId | undefined {
  if (isBuiltinIocNamedSetId(id)) {
    return undefined;
  }
  if (Object.hasOwn(BUILTIN_NAMED_SET_ALIASES, id)) {
    return BUILTIN_NAMED_SET_ALIASES[id];
  }
  if (id.length < 5) {
    return undefined;
  }
  let best: BuiltinIocNamedSetId | undefined;
  let bestDistance = 3;
  for (const canonical of BUILTIN_IOC_NAMED_SET_IDS) {
    const distance = editDistanceAtMostTwo(id, canonical);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = canonical;
    }
  }
  return best;
}

function checkRule(
  dataSource: DataSource,
  rule: DataSourceRowFilterRule,
  rulePath: string,
  seen: Set<string>,
  errors: TypedError[],
): void {
  const fieldDef = 'fields' in dataSource ? dataSource.fields[rule.field] : undefined;
  if (!fieldDef) {
    errors.push(schemaError(`${rulePath}/field`, `rowFilter 引用了未声明字段:${rule.field}`));
  } else if (fieldDef.type !== 'string' && fieldDef.type !== 'number') {
    errors.push(
      schemaError(
        `${rulePath}/field`,
        `rowFilter 字段 ${rule.field} 必须为 string 或 number 标量类型`,
      ),
    );
  }
  const pairKey = `${rule.field}\0${rule.in}`;
  if (seen.has(pairKey)) {
    errors.push(schemaError(rulePath, `rowFilter 存在重复规则:${rule.field} in ${rule.in}`));
  }
  seen.add(pairKey);

  const suggestion = suggestBuiltinNamedSetId(rule.in);
  if (suggestion) {
    errors.push(
      schemaError(
        `${rulePath}/in`,
        `疑似拼写或非标准组织集合标识 "${rule.in}"，请改用标准内建标识 "${suggestion}"`,
      ),
    );
  }
}

function dataSourceRuleErrors(
  sourceId: string,
  dataSource: DataSource,
  errors: TypedError[],
): void {
  const rules = dataSourceRowFilter(dataSource);
  if (!rules) {
    return;
  }
  const basePath = `/dataSources/${escapePointer(sourceId)}/rowFilter`;
  if (isQueryDataSource(dataSource) && dataSource.source.resultScope !== 'complete') {
    errors.push(
      schemaError(
        basePath,
        '数据源 rowFilter 仅支持完整本地结果（inline 或 resultScope: "complete"）',
      ),
    );
  }
  const seen = new Set<string>();
  rules.forEach((rule, index): void => {
    checkRule(dataSource, rule, `${basePath}/${index}`, seen, errors);
  });
}

function tablePaginationConflictErrors(page: Page, errors: TypedError[]): void {
  page.sections.forEach((section, sectionIndex): void => {
    walkComponents(
      section.components,
      `/sections/${sectionIndex}/components`,
      (component, path): void => {
        if (component.type !== 'table' || component.props.pagination?.mode !== 'query') {
          return;
        }
        const source = page.dataSources[component.data.main];
        if (!dataSourceRowFilter(source)) {
          return;
        }
        errors.push(
          schemaError(
            `${path}/props/pagination`,
            '使用 rowFilter 的数据源仅支持本地或无分页表格，不能搭配 pagination.mode: "query"',
          ),
        );
      },
    );
  });
}

export function rowFilterErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  for (const [sourceId, dataSource] of Object.entries(page.dataSources)) {
    dataSourceRuleErrors(sourceId, dataSource, errors);
  }
  tablePaginationConflictErrors(page, errors);
  return errors;
}
