import { escapePointer } from '../json-pointer';
import { computeOutputFields, type ComputeOperator } from '../compute';
import { isInlineDataSource, type DataSource, type QueryDataSource } from '../query/data-source';
import { isObjectDqeItem, objectOutputFields } from '../query/dqe-object';
import type { TypedError } from '../errors';
import {
  hasQueryFieldMapping,
  type FieldDefinition,
  type FieldValue,
  type QueryDataSourceFieldDefinition,
  type QueryFieldDefinition,
  type QueryRecordListFieldDefinition,
} from '../fields/field';
import type { DimensionFilterDeclaration, FilterDeclaration } from '../filters/filter';
import { isLevelDimensionBinding, type DqeDimensionFilterBinding } from '../query';
import { isNumericMeasure } from '../query/query-output-measures';
import {
  queryResultFieldContract,
  validateContractRows,
  type RowContractIssue,
} from '../query/result-field-contract';
import { ordinaryQuery, querySelection, selectQuerySource } from '../query/query-selection';
import { objectQueryErrors } from './validate-object-query';
import { dqeMetricNames, schemaError, stringArray, typedError } from './helpers';

export function inlineRowErrors(dataSource: DataSource, sourcePath: string): TypedError[] {
  if (!isInlineDataSource(dataSource)) {
    return [];
  }
  return rowContractErrors(
    dataSource.source.rows,
    inputFields(dataSource),
    `${sourcePath}/source/rows`,
  );
}

/**
 * 算子的输入字段契约:结果字段契约减去算子产出字段。数据行是算子的输入,
 * 产出字段既不该在行里出现,也不该被要求出现。
 */
function inputFields<Field extends FieldDefinition>(dataSource: {
  fields: Record<string, Field>;
  compute?: ComputeOperator[];
}): Record<string, Field> {
  const produced = new Set(computeOutputFields(dataSource.compute ?? []));
  if (produced.size === 0) {
    return dataSource.fields;
  }
  return Object.fromEntries(
    Object.entries(dataSource.fields).filter(([fieldId]): boolean => !produced.has(fieldId)),
  ) as Record<string, Field>;
}

function rowContractErrors(
  rows: ReadonlyArray<Record<string, FieldValue>>,
  fields: Record<string, FieldDefinition>,
  rowsPath: string,
): TypedError[] {
  const result = validateContractRows(rows, fields);
  if (result.ok) {
    return [];
  }
  return result.issues.map((issue): TypedError => rowContractError(issue, rowsPath));
}

/** 共享校验的结构化问题 → 指向页面文档数据行的字段契约错误。 */
function rowContractError(issue: RowContractIssue, rowsPath: string): TypedError {
  const fail = (path: string, message: string): TypedError =>
    typedError('FIELD_CONTRACT_ERROR', path, message);
  switch (issue.code) {
    case 'ROWS_NOT_ARRAY':
      return fail(rowsPath, '数据行必须是数组');
    case 'ROW_NOT_OBJECT':
      return fail(`${rowsPath}/${issue.rowIndex}`, '数据行必须是对象');
    default:
      break;
  }
  const fieldPath = `${rowsPath}/${issue.rowIndex}/${escapePointer(issue.fieldId)}`;
  switch (issue.code) {
    case 'UNDECLARED_FIELD':
      return fail(fieldPath, `行包含未声明字段:${issue.fieldId}`);
    case 'MISSING_FIELD':
      return fail(fieldPath, `行缺少字段:${issue.fieldId}`);
    case 'NULL_NOT_ALLOWED':
      return fail(fieldPath, `字段 ${issue.fieldId} 声明 nullable=false,不允许为 null`);
    case 'TYPE_MISMATCH':
      return fail(fieldPath, `字段 ${issue.fieldId} 的值不符合类型 ${issue.expectedType}`);
    case 'DETAIL_LIST_TOO_LARGE':
      return fail(
        fieldPath,
        `嵌套明细字段 ${issue.fieldId} 最多允许 ${issue.maximum} 项，实际 ${issue.actualLength} 项`,
      );
    case 'SEMANTIC_HTML_TOO_LARGE':
      return fail(
        fieldPath,
        `语义 HTML 字段 ${issue.fieldId} 最多允许 ${issue.maximum} 字符，实际 ${issue.actualLength} 字符`,
      );
    case 'DETAIL_ITEM_NOT_OBJECT':
      return fail(
        `${fieldPath}/${issue.itemIndex}`,
        `嵌套明细字段 ${issue.fieldId} 的第 ${issue.itemIndex + 1} 项必须是对象`,
      );
    case 'DETAIL_UNDECLARED_FIELD':
      return fail(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(issue.itemFieldId)}`,
        `嵌套明细项包含未声明字段:${issue.itemFieldId}`,
      );
    case 'DETAIL_MISSING_FIELD':
      return fail(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(issue.itemFieldId)}`,
        `嵌套明细项缺少字段:${issue.itemFieldId}`,
      );
    case 'DETAIL_NULL_NOT_ALLOWED':
      return fail(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(issue.itemFieldId)}`,
        `嵌套明细项字段 ${issue.itemFieldId} 声明 nullable=false,不允许为 null`,
      );
    case 'DETAIL_TYPE_MISMATCH':
      return fail(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(issue.itemFieldId)}`,
        `嵌套明细项字段 ${issue.itemFieldId} 的值不符合类型 ${issue.expectedType}`,
      );
    default: {
      const exhaustive: never = issue;
      throw new Error(`未处理的行契约问题: ${String(exhaustive)}`);
    }
  }
}

function queryTimePeriod(filter: unknown): string | undefined {
  const time =
    typeof filter === 'object' && filter !== null && 'time' in filter ? filter.time : undefined;
  if (typeof time !== 'object' || time === null || !('period' in time)) {
    return undefined;
  }
  return typeof time.period === 'string' ? time.period : undefined;
}

interface QueryMappingContext {
  mappingPath?: string;
  sourcePath: string;
  dimensions: string[];
  metrics: string[];
  outputs: ReadonlySet<string>;
  produced: ReadonlySet<string>;
  mapped: Map<string, string>;
  errors: TypedError[];
}

export function queryContractErrors(
  dataSource: QueryDataSource,
  sourcePath: string,
  filtersById: ReadonlyMap<string, FilterDeclaration>,
): TypedError[] {
  const query = dataSource.source.query;
  const selection = querySelection(query);
  if (!selection) {
    return query.body ? leafContractErrors(dataSource, sourcePath, filtersById) : [];
  }
  const errors: TypedError[] = [];
  const mapped = query.queryModes && Object.values(query.queryModes.cases).some((leaf): boolean => !!leaf.fieldMappings);
  for (const key of Object.keys(selection.cases)) {
    const mappings = query.queryModes?.cases[key]?.fieldMappings;
    if (mapped && !mappings) {
      // mappingErrors already reports the absent map. Root fields cannot stand in for it.
      continue;
    }
    const choice = query.queryModes
      ? { type: 'dimension', values: [key] }
      : { type: 'timeRange', mode: key };
    const projected = selectQuerySource(dataSource, new Map([[selection.filterId, choice]]));
    const mapping = mappings
      ? { path: `${sourcePath}/source/query/queryModes/cases/${escapePointer(key)}/fieldMappings`, mappings }
      : undefined;
    errors.push(...leafContractErrors(projected, sourcePath, filtersById, mapping));
  }
  return errors;
}

function leafContractErrors(
  dataSource: QueryDataSource,
  sourcePath: string,
  filtersById: ReadonlyMap<string, FilterDeclaration>,
  mapping?: { path: string; mappings: Record<string, string> },
): TypedError[] {
  const errors: TypedError[] = [];
  const query = dataSource.source.query;
  const item = ordinaryQuery(query).body.dsl_list[0];
  const rawDimensions = stringArray(item.output_dims);
  const period = queryTimePeriod(item.filter);
  const fields = Object.entries(dataSource.fields).filter(
    ([id]): boolean => !mapping || Object.hasOwn(mapping.mappings, id),
  );
  const mappedNames = new Set(
    fields.map(([, field]): QueryDataSourceFieldDefinition => field)
      .filter(hasQueryFieldMapping)
      .map((field): string => field.queryField),
  );
  // DQE keeps the base caption in output_dims, then returns a selected time
  // level under caption(period). Existing base-caption pages remain valid.
  const dimensions = rawDimensions.map((name): string => {
    const level = period && `${name}(${period})`;
    return level && mappedNames.has(level) ? level : name;
  });
  const metrics = dqeMetricNames(item.output_metrics);
  if (Array.isArray(item.output_metrics) && metrics.length !== item.output_metrics.length) {
    errors.push(
      schemaError(
        `${sourcePath}/source/query/body/dsl_list/0/output_metrics`,
        '普通DQE指标须为名称字符串；公式列须显式声明formula和alias，不支持name/alias重命名',
      ),
    );
  }
  const outputs = new Set(
    isObjectDqeItem(item) ? objectOutputFields(item) : [...dimensions, ...metrics],
  );
  errors.push(...objectQueryErrors(query, `${sourcePath}/source/query`));

  if (dataSource.source.initial) {
    checkQueryInitialSnapshot(dataSource, sourcePath, errors);
  }

  const ctx: QueryMappingContext = {
    mappingPath: mapping?.path,
    sourcePath,
    dimensions,
    metrics,
    outputs,
    produced: new Set(computeOutputFields(dataSource.compute ?? [])),
    mapped: new Map<string, string>(),
    errors,
  };
  for (const [fieldId, definition] of fields) {
    checkMappedField(ctx, fieldId, definition);
  }
  // A missing key already has a precise error. Its intended output cannot be inferred.
  const incomplete = mapping && Object.keys(dataSource.fields).some(
    (id): boolean => !ctx.produced.has(id) && !Object.hasOwn(mapping.mappings, id),
  );
  for (const output of outputs) {
    if (!incomplete && !ctx.mapped.has(output)) {
      errors.push(
        typedError(
          'QUERY_MAPPING_ERROR',
          mapping?.path ?? `${sourcePath}/fields`,
          `DQE 输出字段 ${output} 缺少显式 queryField 映射`,
        ),
      );
    }
  }
  for (const [filterId, binding] of Object.entries(query.filterBindings ?? {})) {
    checkFilterBinding(sourcePath, filterId, binding, filtersById, errors);
  }
  return errors;
}

function checkQueryInitialSnapshot(
  dataSource: QueryDataSource,
  sourcePath: string,
  errors: TypedError[],
): void {
  const initial = dataSource.source.initial;
  if (!initial) {
    return;
  }
  if (Number.isNaN(Date.parse(initial.capturedAt))) {
    errors.push(
      schemaError(
        `${sourcePath}/source/initial/capturedAt`,
        'capturedAt 必须是有效的 RFC 3339 日期时间',
      ),
    );
  }
  errors.push(
    ...rowContractErrors(
      initial.rows,
      Object.fromEntries(
        Object.entries(inputFields(dataSource)).map(
          ([id, field]): [string, QueryDataSourceFieldDefinition] => [
            id,
            queryResultFieldContract(field),
          ],
        ),
      ),
      `${sourcePath}/source/initial/rows`,
    ),
  );
}

function checkMappedField(
  ctx: QueryMappingContext,
  fieldId: string,
  definition: FieldDefinition,
): void {
  if (!hasQueryFieldMapping(definition)) {
    // 没有 queryField 的字段只能是计算阶段产出;否则它永远拿不到值。
    if (!ctx.produced.has(fieldId)) {
      ctx.errors.push(
        typedError(
          'QUERY_MAPPING_ERROR',
          `${ctx.sourcePath}/fields/${escapePointer(fieldId)}`,
          `页面字段 ${fieldId} 既没有 queryField 映射，也不是计算阶段产出字段`,
        ),
      );
    }
    return;
  }
  const path = ctx.mappingPath
    ? `${ctx.mappingPath}/${escapePointer(fieldId)}`
    : `${ctx.sourcePath}/fields/${escapePointer(fieldId)}/queryField`;
  const previous = ctx.mapped.get(definition.queryField);
  if (previous !== undefined) {
    ctx.errors.push(
      typedError(
        'QUERY_MAPPING_ERROR',
        path,
        `queryField ${definition.queryField} 已映射到页面字段 ${previous}`,
      ),
    );
  } else {
    ctx.mapped.set(definition.queryField, fieldId);
  }
  checkMappedFieldOutputRole(ctx, fieldId, definition, path);
}

function checkMappedFieldOutputRole(
  ctx: QueryMappingContext,
  fieldId: string,
  definition: QueryFieldDefinition,
  path: string,
): void {
  if (!ctx.outputs.has(definition.queryField)) {
    ctx.errors.push(
      typedError(
        'QUERY_MAPPING_ERROR',
        path,
        `queryField ${definition.queryField} 不在 DQE 输出字段中`,
      ),
    );
    return;
  }
  if (definition.role === 'detail') {
    if (definition.type === 'recordList') {
      checkItemMappings(ctx.sourcePath, definition, fieldId, ctx.errors);
    }
    return;
  }
  if (
    ctx.dimensions.includes(definition.queryField) &&
    definition.role !== 'dimension' &&
    !isNumericMeasure(definition)
  ) {
    ctx.errors.push(
      typedError(
        'QUERY_MAPPING_ERROR',
        `${ctx.sourcePath}/fields/${escapePointer(fieldId)}/role`,
        `DQE 维度 ${definition.queryField} 的 role 必须为 dimension`,
      ),
    );
    return;
  }
  if (ctx.metrics.includes(definition.queryField) && definition.role !== 'measure') {
    ctx.errors.push(
      typedError(
        'QUERY_MAPPING_ERROR',
        `${ctx.sourcePath}/fields/${escapePointer(fieldId)}/role`,
        `DQE 度量 ${definition.queryField} 的 role 必须为 measure`,
      ),
    );
  }
}

function checkItemMappings(
  sourcePath: string,
  definition: QueryRecordListFieldDefinition,
  fieldId: string,
  errors: TypedError[],
): void {
  const itemMappings = new Map<string, string>();
  for (const [itemFieldId, itemDefinition] of Object.entries(definition.items.fields)) {
    const itemPath =
      `${sourcePath}/fields/${escapePointer(fieldId)}/items/fields/` +
      `${escapePointer(itemFieldId)}/queryField`;
    const previousItem = itemMappings.get(itemDefinition.queryField);
    if (previousItem !== undefined) {
      errors.push(
        typedError(
          'QUERY_MAPPING_ERROR',
          itemPath,
          `嵌套明细 queryField ${itemDefinition.queryField} 已映射到页面字段 ${previousItem}`,
        ),
      );
    } else {
      itemMappings.set(itemDefinition.queryField, itemFieldId);
    }
  }
}

function isScalarFilterBindingTarget(
  target: string,
): target is 'timePoint' | 'boolean' | 'numberRange' {
  return target === 'timePoint' || target === 'boolean' || target === 'numberRange';
}

function checkFilterBinding(
  sourcePath: string,
  filterId: string,
  binding: NonNullable<QueryDataSource['source']['query']['filterBindings']>[string],
  filtersById: ReadonlyMap<string, FilterDeclaration>,
  errors: TypedError[],
): void {
  const filter = filtersById.get(filterId);
  const path = `${sourcePath}/source/query/filterBindings/${escapePointer(filterId)}`;
  if (filter === undefined) {
    errors.push(typedError('FILTER_BINDING_ERROR', path, `筛选绑定引用了未知筛选器:${filterId}`));
    return;
  }
  if (binding.target === 'time') {
    if (binding.window ? filter.type !== 'timePoint' : filter.type !== 'timeRange') {
      errors.push(
        typedError(
          'FILTER_BINDING_ERROR',
          path,
          binding.window
            ? `time 窗口目标必须绑定 timePoint 筛选器:${filterId}`
            : `time 目标必须绑定 timeRange 筛选器:${filterId}`,
        ),
      );
    }
    return;
  }
  if (binding.target === 'dimension') {
    if (filter.type !== 'dimension') {
      errors.push(
        typedError('FILTER_BINDING_ERROR', path, `dimension 目标必须绑定维度筛选器:${filterId}`),
      );
      return;
    }
    errors.push(...levelBindingErrors(binding, filter, path));
    return;
  }
  if (isScalarFilterBindingTarget(binding.target) && filter.type !== binding.target) {
    // 目标名即筛选器类型:绑错类型的筛选器,取值形状对不上谓词形状。
    errors.push(
      typedError(
        'FILTER_BINDING_ERROR',
        path,
        `${binding.target} 目标必须绑定 ${binding.target} 筛选器:${filterId}`,
      ),
    );
  }
}

/**
 * 层级维度绑定的逐级完备判定(ADR-0084)。
 *
 * 层级筛选器的取值在每一层属于不同维度,恒定 `queryField` 会把下层取值
 * 下推到上层字段,产出静默错数据,因此层级筛选器一律要求 `levelQueryFields`;
 * 反过来扁平筛选器没有层级可选,`levelQueryFields` 无从取值。两者各自越界都
 * 在这里拒绝,并要求层级绑定逐级写全——少一级就是那一层悄悄不筛。
 *
 * 收紧恒定 `queryField` 按 ADR-0051 的零使用例外在 6.8 行使,判据二的证明是
 * `packages/page/tests/filters.test.ts`。
 */
function levelBindingErrors(
  binding: DqeDimensionFilterBinding,
  filter: DimensionFilterDeclaration,
  path: string,
): TypedError[] {
  const levels = filter.hierarchy ?? [];
  if (!isLevelDimensionBinding(binding)) {
    return levels.length === 0
      ? []
      : [
          typedError(
            'FILTER_BINDING_ERROR',
            `${path}/queryField`,
            `层级维度筛选器必须用 levelQueryFields 逐级声明谓词字段:${filter.id}`,
          ),
        ];
  }
  if (levels.length === 0) {
    return [
      typedError(
        'FILTER_BINDING_ERROR',
        `${path}/levelQueryFields`,
        `levelQueryFields 只能绑定层级维度筛选器:${filter.id}`,
      ),
    ];
  }
  const errors: TypedError[] = [];
  const declared = new Set(levels.map((level): string => level.id));
  for (const level of levels) {
    if (binding.levelQueryFields[level.id] === undefined) {
      errors.push(
        typedError(
          'FILTER_BINDING_ERROR',
          `${path}/levelQueryFields`,
          `层级 ${level.id} 缺少谓词字段;层级绑定必须逐级声明`,
        ),
      );
    }
  }
  for (const levelId of Object.keys(binding.levelQueryFields)) {
    if (!declared.has(levelId)) {
      errors.push(
        typedError(
          'FILTER_BINDING_ERROR',
          `${path}/levelQueryFields/${escapePointer(levelId)}`,
          `筛选器 ${filter.id} 未声明层级:${levelId}`,
        ),
      );
    }
  }
  return errors;
}
