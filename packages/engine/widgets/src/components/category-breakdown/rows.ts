import { hasRatioSuffix } from '../../shared/formatting/display-unit';
import type { DisplayDictionaries } from '../../shared/formatting/display-dictionary';
import { formatRowFieldValue } from '../../shared/formatting/field-presentation';
import {
  ownEntry,
  rowCellFallback,
  type CategoryBreakdownProps,
  type ColorRule,
  type Row,
} from '@metriccanvas/page/internal';
import type { MainDataSlots, ResolvedField } from '../../shared/component-data';
import { fieldLabel, resolveField, slotRows } from '../../shared/component-data';
import { hasDisplayValue } from '../../shared/formatting/value-format';
import { valueColor, type ValueColor } from '../../shared/formatting/value-color';
import {
  categoricalColor,
  categoryDomain,
  type ColorList,
} from '../../shared/charts/chart-palette';

export interface CategoryBreakdownRow {
  /** 类别列的展示文本;同时是取色的定位量。 */
  category: string;
  /** 类别色点;未开启色点、色板缺席或类别不在域内均缺席。 */
  swatch?: string;
  /** 逐列的展示文本,顺序与 `columns` 一致。 */
  values: string[];
  valueColors?: ValueColor[];
}

export interface CategoryBreakdownView {
  /**
   * 类别列列头。缺席即这一列不要列头(`categoryLabel: false`);
   * 声明了文本就用文本,没声明则取字段自己的 label。
   */
  categoryLabel?: string;
  /** 度量列列头。 */
  columns: string[];
  rows: CategoryBreakdownRow[];
}

/** Private composition options; these do not extend the standalone categoryBreakdown protocol. */
export interface CategoryColumnPresentation {
  unit?: string;
  align?: 'left' | 'center' | 'right';
  colorRule?: ColorRule;
}

interface ResolvedColumn {
  label: string;
  unit: string | undefined;
  colorRule: ColorRule | undefined;
  resolved: ResolvedField;
}

function columnValue(
  row: Row,
  resolved: ResolvedField,
  unit?: string,
  displayDictionaries?: DisplayDictionaries,
): string {
  const value = ownEntry(row, resolved.field);
  if (value == null && rowCellFallback(row, resolved.field) !== undefined) {
    return formatRowFieldValue(row, resolved, { displayDictionaries });
  }
  const text = formatRowFieldValue(row, resolved, { displayUnit: unit, displayDictionaries });
  return unit && hasDisplayValue(value) && !hasRatioSuffix(text, unit) ? `${text} ${unit}` : text;
}

/**
 * 主数据槽 → 分类明细的行列投影。行序即数据槽行序,本函数不排序也不截断。
 *
 * **色点按类别取值取色,不按行序取色**(ADR-0053):类别域按类别在数据里
 * 首次出现的顺序定,与并排饼图算的是同一个域(`pieOption` 用同一对
 * `categoryDomain` / `categoricalColor`),所以同一个类别在两处取到同一个颜色。
 * 换成「第 n 行取第 n 个色」两边也能各自自洽,但数据顺序一变就静默错位。
 */
export function categoryBreakdownView(
  data: MainDataSlots,
  props: CategoryBreakdownProps,
  palette?: ColorList,
  swatchDomain?: readonly string[],
  columnPresentation?: readonly CategoryColumnPresentation[],
): CategoryBreakdownView {
  const category = resolveField(props.categoryField, data);
  const columns = props.columns.map((column, index): ResolvedColumn => ({
    label: column.label,
    unit: columnPresentation?.[index]?.unit,
    colorRule: columnPresentation?.[index]?.colorRule,
    resolved: resolveField(column.field, data),
  }));
  const hasColorRules = columns.some((column): boolean => column.colorRule !== undefined);
  const rows = slotRows(data.main);
  const dictionaries = data.main.displayDictionaries;
  const categories = rows.map((row): string =>
    formatRowFieldValue(row, category, { displayDictionaries: dictionaries }),
  );
  const domain = swatchDomain ?? categoryDomain(categories);
  const categoryLabel =
    props.categoryLabel === false
      ? undefined
      : (props.categoryLabel ?? fieldLabel(props.categoryField, data));

  return {
    ...(categoryLabel === undefined ? {} : { categoryLabel }),
    columns: columns.map((column): string => column.label),
    rows: rows.map((row, index): CategoryBreakdownRow => {
      const name = categories[index] ?? '';
      const swatch = props.swatches === true ? categoricalColor(palette, name, domain) : undefined;
      return {
        category: name,
        ...(swatch ? { swatch } : {}),
        values: columns.map((column): string =>
          columnValue(row, column.resolved, column.unit, dictionaries),
        ),
        ...(hasColorRules
          ? {
              valueColors: columns.map(
                ({ colorRule, resolved }): ValueColor =>
                  colorRule && valueColor(ownEntry(row, resolved.field), colorRule, resolved.format),
              ),
            }
          : {}),
      };
    }),
  };
}
