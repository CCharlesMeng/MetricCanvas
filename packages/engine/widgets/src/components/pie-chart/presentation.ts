import { resolveComponentValue, type ResolvedComponentValue } from '../../shared/component-value';
import {
  ownEntry,
  copyFieldFallback,
  type CategoryBreakdownProps,
  type ColorRule,
  type FieldValue,
  type PieChartProps,
  type ResolvedFieldDefinition,
  type Row,
  type ValueFormat,
} from '@metriccanvas/page/internal';
import {
  resolveField,
  slotRows,
  type MainDataSlots,
  type ResolvedField,
} from '../../shared/component-data';
import { categoryDomain } from '../../shared/charts/chart-palette';
import { formatRowFieldValue, rowFieldRawValue } from '../../shared/formatting/field-presentation';
import { finiteNumber, formatValue } from '../../shared/formatting/value-format';

/** One ordered projection for sectors, table rows and click identities. Never mutates the snapshot. */
export function pieRows(data: MainDataSlots, props: PieChartProps): Row[] {
  const value = resolveComponentValue(props, data, props.emptyBehavior);
  const rows = slotRows(data.main).filter((row): boolean => finiteNumber(value.read(row)) !== undefined);
  if (props.categoryOrder) {
    return categoryOrderedRows(rows, data, props.categoryField, props.categoryOrder);
  }
  if (!props.sort) {
    return rows;
  }
  const direction = props.sort === 'asc' ? 1 : -1;
  return rows.sort((a, b): number => direction * (Number(value.read(a)) - Number(value.read(b))));
}

function categoryOrderedRows(
  rows: Row[],
  data: MainDataSlots,
  categoryField: PieChartProps['categoryField'],
  categoryOrder: NonNullable<PieChartProps['categoryOrder']>,
): Row[] {
  const category = resolveField(categoryField, data);
  const order = new Map(
    categoryOrder.map((value, index): [string, number] => [JSON.stringify(value), index]),
  );
  const rank = (row: Row): number =>
    order.get(JSON.stringify(rowFieldRawValue(row, category.field))) ?? order.size;
  return rows.sort((a, b): number => rank(a) - rank(b));
}

/** Fixed category declarations also reserve colors for currently absent categories. */
export function pieCategoryDomain(data: MainDataSlots, props: PieChartProps): string[] {
  const category = resolveField(props.categoryField, data);
  const rows = slotRows(data.main);
  const configured = (props.categoryOrder ?? []).map((value): string =>
    formatValue(value, category.format, category.missingText, {
      displayDictionaries: data.main.displayDictionaries,
    }),
  );
  const fromRows = rows.map((row): string =>
    formatRowFieldValue(row, category, { displayDictionaries: data.main.displayDictionaries }),
  );
  return categoryDomain([...configured, ...fromRows]);
}

/** 占比标签和图例使用同一份有效数值合计，不依赖图表库预舍入的 percent。 */
export function pieValueTotal(rows: readonly Row[], value: ResolvedComponentValue): number {
  return rows.reduce((sum, row): number => sum + (finiteNumber(value.read(row)) ?? 0), 0);
}

interface OptionalPieValue {
  value?: FieldValue;
}

/** 百分数使用 0–100 刻度；零合计或非有限合计不产生有效占比。 */
export function piePercentage(value: OptionalPieValue['value'], total: number): number | null {
  const numeric = finiteNumber(value);
  if (numeric === undefined || !Number.isFinite(total) || total <= 0) {
    return null;
  }
  return (numeric / total) * 100;
}

type LegendColumn = NonNullable<PieChartProps['legend']>['columns'][number];
interface ProjectedColumn {
  label: string;
  definition: ResolvedFieldDefinition;
  sourceField?: string;
  missingText?: string;
  format?: ValueFormat;
  read: (row: Row) => FieldValue | undefined;
}

function projectedDefinition(
  resolved: ResolvedField,
  role: 'dimension' | 'measure',
): ResolvedFieldDefinition {
  if (resolved.definition?.role === 'detail') {
    throw new Error('饼图图例只能展示标量字段');
  }
  return {
    ...(resolved.definition ?? { type: role === 'dimension' ? 'string' : 'number', role }),
    defaultFormat: typeof resolved.format === 'string' ? resolved.format : undefined,
  };
}

function projectColumn(
  column: LegendColumn,
  data: MainDataSlots,
  value: ResolvedComponentValue,
  total: number,
): ProjectedColumn {
  if ('field' in column) {
    const resolved = resolveField(column.field, data);
    return {
      label: column.label,
      sourceField: resolved.field,
      missingText: resolved.missingText,
      format: resolved.format,
      definition: projectedDefinition(resolved, 'measure'),
      read: (row): FieldValue | undefined => ownEntry(row, resolved.field),
    };
  }
  return {
    label: column.label,
    definition: {
      type: 'number',
      role: 'measure',
      defaultFormat: column.format ?? 'percent-adaptive',
    },
    read: (row): number | null => piePercentage(value.read(row), total),
  };
}

function projectLegendRow(
  row: Row,
  categoryField: string,
  columns: readonly ProjectedColumn[],
): Row {
  const projected: Row = {
    __category: ownEntry(row, categoryField) ?? null,
    ...Object.fromEntries(
      columns.map((column, index): [string, FieldValue] => [`__value_${index}`, column.read(row) ?? null]),
    ),
  };
  copyFieldFallback(row, categoryField, projected, '__category');
  columns.forEach((column, index): void => {
    if (column.sourceField) {
      copyFieldFallback(row, column.sourceField, projected, `__value_${index}`);
    }
  });
  return projected;
}

interface LegendFieldColumn {
  label: string;
  field: { data: string; field: string; missingText?: string; format?: ValueFormat };
}

interface LegendColumnPresentation {
  unit: LegendColumn['unit'];
  align: LegendColumn['align'];
  colorRule?: ColorRule;
}

interface PieLegendData {
  data: MainDataSlots;
  props: CategoryBreakdownProps;
  columnPresentation?: LegendColumnPresentation[];
}

/** Reuse the existing borderless table, with private projection fields closed inside this view. */
export function pieLegendData(data: MainDataSlots, props: PieChartProps): PieLegendData {
  const category = resolveField(props.categoryField, data);
  const value = resolveComponentValue(props, data, props.emptyBehavior);
  const rows = pieRows(data, props);
  const total = pieValueTotal(rows, value);
  const columns = (props.legend?.columns ?? []).map((column): ProjectedColumn =>
    projectColumn(column, data, value, total),
  );
  const fields: Record<string, ResolvedFieldDefinition> = {
    __category: projectedDefinition(category, 'dimension'),
  };
  columns.forEach((column, index): void => {
    fields[`__value_${index}`] = column.definition;
  });
  const legendData: MainDataSlots = {
    main: {
      fields,
      displayDictionaries: data.main.displayDictionaries,
      snapshot: {
        ...data.main.snapshot,
        cellFallbacks: undefined,
        rows: rows.map((row): Row => projectLegendRow(row, category.field, columns)),
      },
    },
  };
  const legendProps: CategoryBreakdownProps = {
    categoryField: {
      data: 'main',
      field: '__category',
      missingText: category.missingText,
      format: category.format,
    },
    categoryLabel: props.legend?.categoryLabel ?? false,
    swatches: true,
    columns: columns.map((column, index): LegendFieldColumn => ({
      label: column.label,
      field: {
        data: 'main',
        field: `__value_${index}`,
        missingText: column.missingText,
        format:
          column.format ??
          (column.definition.role === 'detail' ? undefined : column.definition.defaultFormat),
      },
    })),
  };
  const columnPresentation = props.legend?.columns.map((column): LegendColumnPresentation => ({
    unit: column.unit,
    align: column.align,
    ...('field' in column && column.colorRule ? { colorRule: column.colorRule } : {}),
  }));
  return { data: legendData, props: legendProps, columnPresentation };
}
