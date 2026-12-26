import type { Page } from '../page';
import type { TypedError } from '../errors';
import { semanticSchemaError } from '../semantic-schema-error';
import { exhaustiveCases, numberRangeIssue, rangeInBaseUnits } from '../filters/amount-filter';
import {
  hasQueryFieldMapping,
  isDictionaryValueFormat,
  moneyFormatMatchesCurrency,
} from '../fields/field';

type FailFn = (path: string, message: string, code?: string) => void;
type PageFilterList = NonNullable<Page['filters']>;
type NumberRangeFilter = Extract<PageFilterList[number], { type: 'numberRange' }>;
interface PresetGroup {
  presets: NonNullable<NumberRangeFilter['presets']>;
  scale: number;
}
type QuerySource = Extract<Page['dataSources'][string]['source'], { type: 'query' }>;

function validateUnitPresets(filter: NumberRangeFilter, path: string, fail: FailFn): void {
  const units = Object.values(filter.units?.cases ?? {});
  const perUnit = units.some((unit): boolean => unit.presets !== undefined);
  if (perUnit && (filter.presets || units.some((unit): boolean => !unit.presets))) {
    fail(`${path}/units`, '按币种预设必须覆盖全部单位case，且不能与公共presets混用');
  }
  let groups: PresetGroup[];
  if (perUnit) {
    groups = units.map(
      (unit): PresetGroup => ({ presets: unit.presets ?? [], scale: unit.scale }),
    );
  } else {
    const scales = units.length > 0 ? units : [{ scale: 1 }];
    groups = scales.map(
      (unit): PresetGroup => ({
        presets: filter.presets ?? [],
        scale: unit.scale,
      }),
    );
  }
  for (const group of groups) {
    if (new Set(group.presets.map((p): string => p.id)).size !== group.presets.length) {
      fail(`${path}/presets`, '范围预设id必须唯一');
    }
    for (const preset of group.presets) {
      try {
        rangeInBaseUnits(filter, preset.range, group.scale);
      } catch {
        fail(`${path}/presets`, '预设换算溢出或不符合约束');
      }
    }
  }
}

function isInvalidDefaultNumberRange(filter: NumberRangeFilter): boolean {
  if (!filter.default) {
    return false;
  }
  if (!filter.constraints && !filter.units && !filter.presets) {
    return false;
  }
  return Boolean(numberRangeIssue(filter, filter.default));
}

function validateNumberRangeFilter(
  filter: NumberRangeFilter,
  index: number,
  filters: PageFilterList,
  fail: FailFn,
): void {
  const path = `/filters/${index}`;
  if (
    filter.constraints?.min !== undefined &&
    filter.constraints.max !== undefined &&
    filter.constraints.min > filter.constraints.max
  ) {
    fail(`${path}/constraints`, '范围约束上下限顺序不合法');
  }
  if (isInvalidDefaultNumberRange(filter)) {
    fail(`${path}/default`, '默认范围不符合约束');
  }
  if (filter.units) {
    if (!exhaustiveCases(filters, filter.units.filterId, filter.units.cases)) {
      fail(`${path}/units`, '金额单位必须穷尽required单选封闭枚举');
    }
    if (!filter.clearOnChangeOf?.includes(filter.units.filterId)) {
      fail(`${path}/clearOnChangeOf`, '币种变化必须在同一事务清除金额');
    }
  }
  validateUnitPresets(filter, path, fail);
}

interface RangeBindingSource {
  sourceId: string;
  source: Page['dataSources'][string];
}

function validateNumberRangeBinding(
  { sourceId, source }: RangeBindingSource,
  filterId: string,
  binding: Extract<
    NonNullable<QuerySource['query']['filterBindings']>[string],
    { target: 'numberRange' }
  >,
  filters: PageFilterList,
  fail: FailFn,
): void {
  const path = `/dataSources/${sourceId}/source/query/filterBindings/${filterId}`;
  const filter = filters.find((f): boolean => f.id === filterId);
  if (!!binding.metric === !!binding.metricByFilter) {
    fail(path, '范围绑定需要互斥metric或metricByFilter', 'NUMBER_RANGE_METRIC_BINDING_CONFLICT');
    return;
  }
  if (!binding.metricByFilter) {
    if (filter?.type === 'numberRange' && filter.units) {
      fail(path, '多币种金额必须显式选择对应metric');
    }
    return;
  }
  const selection = binding.metricByFilter;
  if (!exhaustiveCases(filters, selection.filterId, selection.cases)) {
    fail(path, 'metricByFilter必须穷尽required单选枚举');
  }
  if (filter?.type !== 'numberRange' || filter.units?.filterId !== selection.filterId) {
    fail(path, '动态金额metric必须与units使用同一币种');
    return;
  }
  for (const [value, metric] of Object.entries(selection.cases)) {
    const field = Object.values(source.fields).find(
      (candidate): boolean => hasQueryFieldMapping(candidate) && candidate.queryField === metric,
    );
    if (field?.type !== 'money' || field.currency !== filter.units.cases[value]?.currency) {
      fail(path, `金额case ${value}需要匹配币种的静态money查询字段`);
    }
  }
}

export function amountErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const filters = page.filters ?? [];
  const fail: FailFn = (path, message, code): number =>
    errors.push(semanticSchemaError(path, message, code));
  for (const [i, filter] of filters.entries()) {
    if (filter.type === 'numberRange') {
      validateNumberRangeFilter(filter, i, filters, fail);
    }
  }
  for (const [id, source] of Object.entries(page.dataSources)) {
    if (source.source.type !== 'query') {
      continue;
    }
    for (const [filterId, binding] of Object.entries(source.source.query.filterBindings ?? {})) {
      if (binding.target === 'numberRange') {
        validateNumberRangeBinding({ sourceId: id, source }, filterId, binding, filters, fail);
      }
    }
  }
  return errors;
}

function hasInvalidDictionaryDefaultFormat(
  field: Page['dataSources'][string]['fields'][string],
): boolean {
  if (field.role === 'detail' || !isDictionaryValueFormat(field.defaultFormat)) {
    return false;
  }
  return field.type !== 'string' && field.type !== 'number';
}

function moneyOperandFieldIds(
  op: NonNullable<Page['dataSources'][string]['compute']>[number],
): string[] {
  switch (op.op) {
    case 'sumFields':
      return op.fields;
    case 'selectField':
      return Object.values(op.cases);
    case 'delta':
      return [op.minuend, op.subtrahend];
    case 'ratio':
      return [op.numerator, op.denominator];
    case 'cagr':
      return [op.beginning, op.ending];
    default:
      return [];
  }
}

function validateSourceDefaultFormats(
  id: string,
  source: Page['dataSources'][string],
  errors: TypedError[],
): void {
  for (const [fieldId, field] of Object.entries(source.fields)) {
    if (
      field.type === 'money' &&
      !moneyFormatMatchesCurrency(field.defaultFormat, field.currency)
    ) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `/dataSources/${id}/fields/${fieldId}`,
        message: '金额格式必须匹配静态货币',
      });
    }
    if (hasInvalidDictionaryDefaultFormat(field)) {
      errors.push({
        type: 'SCHEMA_ERROR',
        path: `/dataSources/${id}/fields/${fieldId}/defaultFormat`,
        message: '展示字典格式只支持 string 或 number 字段',
      });
    }
  }
}

/** Currency equality used to be implicit when CNY was the only money type. */
export function moneyComputeErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  for (const [id, source] of Object.entries(page.dataSources)) {
    validateSourceDefaultFormats(id, source, errors);
    for (const [i, op] of (source.compute ?? []).entries()) {
      const ids = moneyOperandFieldIds(op);
      const money = ids
        .map((fieldId): (typeof source.fields)[string] => source.fields[fieldId])
        .filter(
          (field): field is Extract<typeof field, { type: 'money' }> => field?.type === 'money',
        );
      const output = 'output' in op ? source.fields[op.output] : undefined;
      if (output?.type === 'money') {
        money.push(output);
      }
      if (new Set(money.map((field): 'CNY' | 'USD' => field.currency)).size > 1) {
        errors.push({
          type: 'SCHEMA_ERROR',
          path: `/dataSources/${id}/compute/${i}`,
          message: '计算不能混合静态货币字段',
        });
      }
    }
  }
  return errors;
}
