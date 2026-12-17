import { escapePointer } from '../json-pointer';
import type { ComputeOperator } from '../compute';
import type { DataSource } from '../query/data-source';
import type { TypedError } from '../errors';
import type { FieldDefinition } from '../fields/field';
import { schemaError, typedError } from './helpers';

interface ComputeContext {
  fields: Record<string, FieldDefinition>;
  produced: Set<string>;
  rowKindFields: Set<string>;
  errors: TypedError[];
}

type ComputeOperatorValidator<Op extends ComputeOperator['op']> = (
  ctx: ComputeContext,
  operator: Extract<ComputeOperator, { op: Op }>,
  path: string,
) => void;

function checkDeclared(
  ctx: ComputeContext,
  fieldId: string,
  path: string,
  expectedRole?: FieldDefinition['role'],
): FieldDefinition | undefined {
  const field = ctx.fields[fieldId];
  if (!field) {
    ctx.errors.push(schemaError(path, `算子引用了未声明的字段:${fieldId}`));
    return undefined;
  }
  if (expectedRole !== undefined && field.role !== expectedRole) {
    ctx.errors.push(
      schemaError(path, `字段 ${fieldId} 的 role 为 ${field.role}，此处要求 ${expectedRole}`),
    );
  }
  return field;
}

function checkNumericInput(ctx: ComputeContext, fieldId: string, path: string): void {
  const field = checkDeclared(ctx, fieldId, path, 'measure');
  if (field && field.type !== 'number' && field.type !== 'money') {
    ctx.errors.push(schemaError(path, `字段 ${fieldId} 的类型 ${field.type} 不能参与数值算子`));
  }
}

function checkOutput(
  ctx: ComputeContext,
  fieldId: string,
  path: string,
  expectedRole: FieldDefinition['role'],
): void {
  if (ctx.produced.has(fieldId)) {
    ctx.errors.push(schemaError(path, `算子产出字段重复:${fieldId}`));
  }
  ctx.produced.add(fieldId);
  const field = checkDeclared(ctx, fieldId, path, expectedRole);
  if (field && 'queryField' in field) {
    ctx.errors.push(
      schemaError(path, `算子产出字段 ${fieldId} 不来自外部响应，不得声明 queryField`),
    );
  }
}

function checkCollapsibleMeasures(ctx: ComputeContext, measures: string[], path: string): void {
  measures.forEach((fieldId, index): void => {
    const measurePath = `${path}/${index}`;
    const field = checkDeclared(ctx, fieldId, measurePath, 'measure');
    if (field && field.role === 'measure' && field.collapsible !== true) {
      ctx.errors.push(
        schemaError(measurePath, `折叠算子只能作用于显式声明 collapsible 的度量字段:${fieldId}`),
      );
    }
  });
}

function checkRowKind(ctx: ComputeContext, mark: { field: string }, path: string): void {
  ctx.rowKindFields.add(mark.field);
  const field = checkDeclared(ctx, mark.field, `${path}/field`, 'dimension');
  if (field && field.type !== 'string') {
    ctx.errors.push(schemaError(`${path}/field`, `行类别字段 ${mark.field} 必须是 string 类型`));
  }
  if (field && field.nullable === false) {
    ctx.errors.push(
      schemaError(`${path}/field`, `行类别字段 ${mark.field} 在明细行上没有取值，必须允许为空`),
    );
  }
}

function fieldUnit(field: FieldDefinition): unknown {
  return 'unit' in field ? field.unit : undefined;
}

function fieldCurrency(field: FieldDefinition): unknown {
  return 'currency' in field ? field.currency : undefined;
}

function hasIncompatibleSumField(field?: FieldDefinition, target?: FieldDefinition): boolean {
  if (!field || !target) {
    return false;
  }
  return field.type !== target.type || fieldUnit(field) !== fieldUnit(target);
}

function isIncompatibleSelectField(
  field?: FieldDefinition,
  target?: FieldDefinition,
): boolean {
  if (!field || !target) {
    return false;
  }
  if (field.role === 'detail' || field.type !== target.type) {
    return true;
  }
  return field.role !== target.role || fieldUnit(field) !== fieldUnit(target);
}

function isIncompatibleCagrEndpoints(
  beginning?: FieldDefinition,
  ending?: FieldDefinition,
): boolean {
  if (!beginning || !ending) {
    return false;
  }
  return beginning.type !== ending.type || fieldUnit(beginning) !== fieldUnit(ending);
}

function isIncompatiblePivotColumn(
  hasPerColumnValueField: boolean,
  input?: FieldDefinition,
  target?: FieldDefinition,
): boolean {
  if (!hasPerColumnValueField || !input || !target) {
    return false;
  }
  if (input.type !== target.type || !['number', 'money'].includes(input.type)) {
    return true;
  }
  if (fieldUnit(input) !== fieldUnit(target) || fieldCurrency(input) !== fieldCurrency(target)) {
    return true;
  }
  return target.nullable === false;
}

function computeTargetRows(
  dataSource: DataSource,
  sourcePath: string,
): { rows: readonly Record<string, unknown>[]; path: string } | undefined {
  if (dataSource.source.type === 'inline') {
    return { rows: dataSource.source.rows, path: `${sourcePath}/source/rows` };
  }
  return dataSource.source.initial
    ? { rows: dataSource.source.initial.rows, path: `${sourcePath}/source/initial/rows` }
    : undefined;
}

const computeOperatorValidators: {
  [Op in ComputeOperator['op']]: ComputeOperatorValidator<Op>;
} = {
  distinct(ctx, operator, path): void {
    const seen = new Set<string>();
    operator.keys.forEach((key, index): void => {
      const keyPath = `${path}/keys/${index}`;
      if (seen.has(key)) {
        ctx.errors.push(schemaError(keyPath, `去重键字段重复:${key}`));
      }
      seen.add(key);
      const field = checkDeclared(ctx, key, keyPath);
      if (
        field &&
        (field.role === 'detail' ||
          !['string', 'number', 'boolean', 'date', 'datetime'].includes(field.type))
      ) {
        ctx.errors.push(schemaError(keyPath, `去重键必须引用非 detail 的标量字段:${key}`));
      }
    });
  },
  unionKeys(ctx, operator, path): void {
    operator.keys.forEach((key, index): void =>
      checkOutput(ctx, key, `${path}/keys/${index}`, 'dimension'),
    );
  },
  timeFill(ctx, operator, path): void {
    checkDeclared(ctx, operator.timeField, `${path}/timeField`, 'dimension');
    if (!['string', 'date'].includes(ctx.fields[operator.timeField]?.type)) {
      ctx.errors.push(schemaError(`${path}/timeField`, '补齐时间字段必须为 string 或 date'));
    }
    for (const field of operator.groupBy ?? []) {
      checkDeclared(ctx, field, `${path}/groupBy`, 'dimension');
    }
    if (operator.groupBy?.includes(operator.timeField)) {
      ctx.errors.push(schemaError(`${path}/groupBy`, '时间字段不能同时作为分组键'));
    }
    for (const field of operator.measures) {
      checkNumericInput(ctx, field, `${path}/measures`);
      if (ctx.fields[field]?.nullable === false) {
        ctx.errors.push(schemaError(`${path}/measures`, '补齐度量必须允许为空'));
      }
    }
  },
  selectField(ctx, operator, path): void {
    const first = ctx.fields[Object.values(operator.cases)[0]];
    const target = ctx.fields[operator.output];
    checkOutput(ctx, operator.output, `${path}/output`, first?.role ?? 'measure');
    for (const fieldId of Object.values(operator.cases)) {
      const field = checkDeclared(ctx, fieldId, `${path}/cases`);
      if (isIncompatibleSelectField(field, target)) {
        ctx.errors.push(schemaError(path, '模式候选字段与产出必须为相同类型、角色和单位的标量'));
      }
    }
    if (target?.nullable === false) {
      ctx.errors.push(schemaError(`${path}/output`, '模式字段缺失时产出 null，字段必须允许为空'));
    }
    if (!Object.hasOwn(operator.cases, operator.defaultMode)) {
      ctx.errors.push(schemaError(`${path}/defaultMode`, '默认模式必须在 cases 内'));
    }
  },
  sumFields(ctx, operator, path): void {
    operator.fields.forEach((field, fieldIndex): void =>
      checkNumericInput(ctx, field, `${path}/fields/${fieldIndex}`),
    );
    checkOutput(ctx, operator.output, `${path}/output`, 'measure');
    const target = ctx.fields[operator.output];
    if (target?.nullable === false) {
      ctx.errors.push(schemaError(`${path}/output`, '字段合计的缺失产出必须允许为空'));
    }
    for (const fieldId of operator.fields) {
      const field = ctx.fields[fieldId];
      if (hasIncompatibleSumField(field, target)) {
        ctx.errors.push(schemaError(path, '字段合计必须保持相同类型和单位'));
      }
    }
  },
  cagr(ctx, operator, path): void {
    for (const key of ['beginning', 'ending', 'periods'] as const) {
      checkNumericInput(ctx, operator[key], `${path}/${key}`);
    }
    checkOutput(ctx, operator.output, `${path}/output`, 'measure');
    if (ctx.fields[operator.output]?.nullable === false) {
      ctx.errors.push(schemaError(`${path}/output`, 'CAGR 的无效输入产出必须允许为空'));
    }
    const beginning = ctx.fields[operator.beginning];
    const ending = ctx.fields[operator.ending];
    if (isIncompatibleCagrEndpoints(beginning, ending)) {
      ctx.errors.push(schemaError(path, 'CAGR 的期初与期末字段必须保持相同类型和单位'));
    }
    if (
      ctx.fields[operator.periods]?.type !== 'number' ||
      ctx.fields[operator.output]?.type !== 'number'
    ) {
      ctx.errors.push(schemaError(path, 'CAGR 的期数和产出必须为 number'));
    }
  },
  joinAggregate(ctx, operator, path): void {
    operator.values.forEach((value, valueIndex): void =>
      checkOutput(ctx, value.output, `${path}/values/${valueIndex}/output`, 'measure'),
    );
  },
  ratio(ctx, operator, path): void {
    checkNumericInput(ctx, operator.numerator, `${path}/numerator`);
    checkNumericInput(ctx, operator.denominator, `${path}/denominator`);
    checkOutput(ctx, operator.output, `${path}/output`, 'measure');
  },
  delta(ctx, operator, path): void {
    checkNumericInput(ctx, operator.minuend, `${path}/minuend`);
    checkNumericInput(ctx, operator.subtrahend, `${path}/subtrahend`);
    checkOutput(ctx, operator.output, `${path}/output`, 'measure');
  },
  groupSubtotal(ctx, operator, path): void {
    checkDeclared(ctx, operator.groupBy, `${path}/groupBy`, 'dimension');
    checkCollapsibleMeasures(ctx, operator.measures, `${path}/measures`);
    checkRowKind(ctx, operator.rowKind, `${path}/rowKind`);
  },
  grandTotal(ctx, operator, path): void {
    checkCollapsibleMeasures(ctx, operator.measures, `${path}/measures`);
    checkRowKind(ctx, operator.rowKind, `${path}/rowKind`);
    checkDeclared(ctx, operator.label.field, `${path}/label/field`, 'dimension');
  },
  pivot: checkPivotOperator,
};

function checkPivotOperator(
  ctx: ComputeContext,
  operator: Extract<ComputeOperator, { op: 'pivot' }>,
  path: string,
): void {
  checkDeclared(ctx, operator.categoryField, `${path}/categoryField`, 'dimension');
  checkDeclared(ctx, operator.valueField, `${path}/valueField`, 'measure');
  (operator.keyFields ?? []).forEach((fieldId, keyIndex): FieldDefinition | undefined =>
    checkDeclared(ctx, fieldId, `${path}/keyFields/${keyIndex}`, 'dimension'),
  );
  const categories = new Set<string>();
  const hasPerColumnValueField = operator.columns.some((c): boolean => c.valueField !== undefined);
  operator.columns.forEach((column, columnIndex): void => {
    checkPivotColumn(
      ctx,
      { defaultValueField: operator.valueField, hasPerColumnValueField },
      column,
      `${path}/columns/${columnIndex}`,
      categories,
    );
  });
}

interface PivotValueFields {
  defaultValueField: string;
  hasPerColumnValueField: boolean;
}

function checkPivotColumn(
  ctx: ComputeContext,
  { defaultValueField, hasPerColumnValueField }: PivotValueFields,
  column: Extract<ComputeOperator, { op: 'pivot' }>['columns'][number],
  columnPath: string,
  categories: Set<string>,
): void {
  checkOutput(ctx, column.output, `${columnPath}/output`, 'measure');
  const valueField = column.valueField ?? defaultValueField;
  const input = checkDeclared(ctx, valueField, `${columnPath}/valueField`, 'measure');
  const target = ctx.fields[column.output];
  if (isIncompatiblePivotColumn(hasPerColumnValueField, input, target)) {
    ctx.errors.push(
      schemaError(columnPath, '透视产出与输入必须保持数值类型、单位、币种并允许为空'),
    );
  }
  column.categories.forEach((category, categoryIndex): void => {
    const key = JSON.stringify([valueField, category]);
    if (categories.has(key)) {
      ctx.errors.push(
        schemaError(
          `${columnPath}/categories/${categoryIndex}`,
          `类别取值已映射到其它目标列:${category}`,
        ),
      );
    }
    categories.add(key);
  });
}

function validateComputeOperator(
  ctx: ComputeContext,
  operator: ComputeOperator,
  path: string,
): void {
  const validator = computeOperatorValidators[operator.op] as ComputeOperatorValidator<
    ComputeOperator['op']
  >;
  validator(ctx, operator, path);
}

/**
 * 受控计算阶段的判定(ADR-0046):算子输入字段存在且角色相容、产出字段已在
 * 结果字段契约中声明且不来自外部响应、折叠类算子的可折叠声明齐全、
 * 产出字段之间不重名。算子按声明顺序作用,后一个算子可以消费前一个的产出。
 */
export function computeErrors(dataSource: DataSource, sourcePath: string): TypedError[] {
  const operators = dataSource.compute ?? [];
  if (operators.length === 0) {
    return [];
  }

  const ctx: ComputeContext = {
    fields: dataSource.fields as Record<string, FieldDefinition>,
    produced: new Set<string>(),
    rowKindFields: new Set<string>(),
    errors: [],
  };

  operators.forEach((operator, index): void => {
    validateComputeOperator(ctx, operator, `${sourcePath}/compute/${index}`);
  });

  // 行类别字段由多个折叠算子共同写入,不算重复产出;这里补回它的产出身份。
  for (const fieldId of ctx.rowKindFields) {
    ctx.produced.add(fieldId);
  }

  checkComputeOutputsAbsentInRows(dataSource, sourcePath, ctx.produced, ctx.errors);
  return ctx.errors;
}

function checkComputeOutputsAbsentInRows(
  dataSource: DataSource,
  sourcePath: string,
  produced: ReadonlySet<string>,
  errors: TypedError[],
): void {
  const rows = computeTargetRows(dataSource, sourcePath);
  if (!rows) {
    return;
  }
  rows.rows.forEach((row, rowIndex): void => {
    for (const fieldId of Object.keys(row)) {
      if (!produced.has(fieldId)) {
        continue;
      }
      errors.push(
        typedError(
          'FIELD_CONTRACT_ERROR',
          `${rows.path}/${rowIndex}/${escapePointer(fieldId)}`,
          `算子产出字段 ${fieldId} 不得出现在数据行中，它由计算阶段产出`,
        ),
      );
    }
  });
}
