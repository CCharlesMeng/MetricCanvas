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
  tabChildren,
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
  tabTarget?: { componentId: string; tabId: string };
  ambiguous: boolean;
}

interface ComponentMatch {
  tabTarget?: { componentId: string; tabId: string };
}

function findComponentMatch(component: Component, targetId: string): ComponentMatch | undefined {
  if (component.id === targetId) {
    return {};
  }
  if (component.type === 'compositeCard') {
    for (const child of component.props.components) {
      const match = findComponentMatch(child, targetId);
      if (match) {
        return match;
      }
    }
    return undefined;
  }
  if (component.type === 'tabContainer') {
    for (const tab of component.props.tabs) {
      const children = tabChildren(tab);
      if (!Array.isArray(children)) {
        continue;
      }
      for (const child of children) {
        const match = child && findComponentMatch(child, targetId);
        if (match) {
          return { tabTarget: match.tabTarget ?? { componentId: component.id, tabId: tab.id } };
        }
      }
    }
  }
  return undefined;
}

export function resolveMetricScrollTarget(
  page: Page,
  targetId: string,
): MetricScrollTarget | undefined {
  const hasSection = page.sections.some((section): boolean => section.id === targetId);
  for (const section of page.sections) {
    for (const component of section.components) {
      const match = findComponentMatch(component, targetId);
      if (match) {
        return {
          kind: 'component',
          sectionId: section.id,
          hostComponentId: component.id,
          componentId: targetId,
          ...(match.tabTarget ? { tabTarget: match.tabTarget } : {}),
          ambiguous: hasSection,
        };
      }
    }
  }
  if (hasSection) {
    return { kind: 'section', sectionId: targetId, ambiguous: false };
  }
  return undefined;
}

export interface FilterTablePresentationGate {
  component: (id: string) => { enabled: boolean };
}

export interface FilterTableProjector {
  project: (table: TableComponent) => TableComponent;
}

function hasSelectFilterColumn(columns: readonly TableColumn[], field: string): boolean {
  const column = columns.find((col): boolean =>
    fieldBindingLeaves(col.field).some(
      (leaf): boolean => fieldSlot(leaf) === 'main' && fieldName(leaf) === field,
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
  if (presentation?.component(componentId).enabled === false) {
    return undefined;
  }
  const target = flattenPageComponents(page).find(
    (component): component is TableComponent =>
      component.id === componentId && component.type === 'table',
  );
  if (!target) {
    return undefined;
  }
  const projected = projector.project(target);
  return hasSelectFilterColumn(tableColumnLeaves(projected.props.columns), field)
    ? target
    : undefined;
}
