import {
  fieldBindingLeaves,
  fieldName,
  fieldSlot,
  flattenPageComponents,
  type MetricCardRow,
  type Page,
  type TableColumn,
  type TableComponent,
  tableColumnLeaves,
} from '@metriccanvas/page/internal';

export type MetricRowAction = NonNullable<MetricCardRow['action']>;
export type MetricRowActionHandler = (sourceId: string, action: MetricRowAction) => void;
export const METRIC_ROW_ACTION_CONTEXT = Symbol('metriccanvas.metricRowAction');

export interface FilterTablePresentationGate {
  component(id: string): { enabled: boolean };
}

export interface FilterTableProjector {
  project(table: TableComponent): TableComponent;
}

function hasSelectFilterColumn(columns: readonly TableColumn[], field: string): boolean {
  const column = columns.find((col) =>
    fieldBindingLeaves(col.field).some(
      (leaf) => fieldSlot(leaf) === 'main' && fieldName(leaf) === field,
    ),
  );
  return column?.filterable?.mode === 'select';
}

export function resolveFilterTableTarget(
  page: Page,
  presentation: FilterTablePresentationGate | null,
  projector: FilterTableProjector,
  componentId: string,
  field: string,
): TableComponent | undefined {
  if (presentation?.component(componentId).enabled === false) return undefined;
  const target = flattenPageComponents(page).find(
    (component): component is TableComponent =>
      component.id === componentId && component.type === 'table',
  );
  if (!target) return undefined;
  const projected = projector.project(target);
  return hasSelectFilterColumn(tableColumnLeaves(projected.props.columns), field)
    ? target
    : undefined;
}
