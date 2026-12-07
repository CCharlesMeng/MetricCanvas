import {
  type Component,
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

export interface MetricScrollTarget {
  kind: 'component' | 'section';
  sectionId: string;
  hostComponentId?: string;
  componentId?: string;
  ambiguous: boolean;
}

function componentContainsId(component: Component, targetId: string): boolean {
  if (component.id === targetId) return true;
  if (component.type === 'compositeCard') {
    return component.props.components.some((child) => componentContainsId(child, targetId));
  }
  if (component.type === 'tabContainer') {
    return component.props.tabs.some((tab) => {
      const children =
        'components' in tab && Array.isArray(tab.components)
          ? tab.components
          : 'component' in tab && tab.component
            ? [tab.component]
            : [];
      return children.some((child) => componentContainsId(child, targetId));
    });
  }
  return false;
}

export function resolveMetricScrollTarget(
  page: Page,
  targetId: string,
): MetricScrollTarget | undefined {
  const hasSection = page.sections.some((section) => section.id === targetId);
  for (const section of page.sections) {
    const host = section.components.find((component) => componentContainsId(component, targetId));
    if (host) {
      return {
        kind: 'component',
        sectionId: section.id,
        hostComponentId: host.id,
        componentId: targetId,
        ambiguous: hasSection,
      };
    }
  }
  if (hasSection) {
    return { kind: 'section', sectionId: targetId, ambiguous: false };
  }
  return undefined;
}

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
