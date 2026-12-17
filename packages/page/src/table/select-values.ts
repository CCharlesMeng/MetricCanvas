import type { Page, TableColumn, TableColumnNode } from '../page-types';
import type { TableQueryView } from './query-view';
import { resolveDataSourceFields } from '../query/data-source';
import { mainColumnField, tableColumnLeaves } from './columns';

/** Enum labels never imply unrestricted selection. Compare typed raw sets. */
export function normalizeTableSelectValues(
  column: TableColumn,
  values: ReadonlyArray<string | number>,
): ReadonlyArray<string | number> {
  if (
    column.filterable?.mode !== 'select' ||
    column.filterable.allBehavior !== 'unrestricted' ||
    !column.enumValues
  ) {
    return values;
  }
  return values.length === column.enumValues.length &&
    column.enumValues.every((option): boolean => values.includes(option.value))
    ? []
    : values;
}
/** New explicit selection policies validate restored/manual values before a session commits. */
export function normalizeTableSelectView(
  page: Page,
  sourceId: string,
  columns: readonly TableColumnNode[],
  view: TableQueryView,
): TableQueryView {
  const leaves = tableColumnLeaves(columns);
  const fields = resolveDataSourceFields(page.dataSources[sourceId]);
  const predicates = view.predicates.flatMap((predicate): TableQueryView['predicates'] => {
    const column = leaves.find(
      (candidate): boolean => mainColumnField(candidate.field) === predicate.field,
    );
    if (predicate.op !== 'in' || column?.filterable?.mode !== 'select') {
      return [predicate];
    }
    if (
      column.filterable.initialParam !== undefined ||
      column.filterable.allBehavior !== undefined
    ) {
      const type = fields[predicate.field]?.type;
      if (selectValueErrors(column, predicate.values, type).length > 0) {
        throw new Error(`表头筛选值不合法: ${predicate.field}`);
      }
    }
    const values = normalizeTableSelectValues(column, predicate.values);
    return values.length > 0 ? [{ ...predicate, values: [...values] }] : [];
  });
  return { ...view, predicates };
}
function isValidSelectValueType(value: string | number, type?: string): boolean {
  return type === 'number' || type === 'money'
    ? typeof value === 'number' && Number.isFinite(value)
    : typeof value === 'string';
}

function isInvalidSelectValue(
  column: TableColumn,
  values: ReadonlyArray<string | number>,
  value: string | number,
  index: number,
  type?: string,
): boolean {
  if (!isValidSelectValueType(value, type) || values.indexOf(value) !== index) {
    return true;
  }
  return Boolean(
    column.enumValues && !column.enumValues.some((option): boolean => option.value === value),
  );
}

export function selectValueErrors(
  column: TableColumn,
  values: ReadonlyArray<string | number>,
  type?: string,
): number[] {
  return values.flatMap((value, index): number[] =>
    isInvalidSelectValue(column, values, value, index, type) ? [index] : [],
  );
}
