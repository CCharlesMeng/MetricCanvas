import {
  chartPresentation,
  metricCardPresentation,
  tableColumnPresentation,
} from '@metriccanvas/data-execution/runtime';
import {
  type Component,
  type ConditionContext,
  type ConditionResult,
  evaluateCondition,
  type Page,
  type PageSection,
  type PolicyNode,
  type Row,
  type TabContentComponent,
  type TabItem,
  type TableComponent,
  tabChildren,
} from '@metriccanvas/page/internal';
import { type PendingSectionSlot, resolvePendingSectionSlots } from './pending-section-slots';

export type { PendingSectionSlot };
export interface PresentationGate {
  eligible: boolean;
  enabled: boolean;
  reason?: string;
}
const allowed: PresentationGate = { eligible: true, enabled: true };
export function policyGate(
  node: PolicyNode,
  context: ConditionContext,
  parent: PresentationGate = allowed,
): PresentationGate {
  if (!parent.eligible) {
    return parent;
  }
  const visible = evaluateCondition(node.visibleWhen, context);
  const enabled = evaluateCondition(node.enabledWhen, context);
  return {
    eligible: visible.status === 'allow',
    enabled: parent.enabled && visible.status === 'allow' && enabled.status === 'allow',
    reason: reason(visible) ?? reason(enabled),
  };
}
function interactionGate(
  node: PolicyNode,
  context: ConditionContext,
  parent?: PresentationGate,
): PresentationGate {
  const own = policyGate(node, context, parent);
  const action = node as PolicyNode & { navigate?: PolicyNode; openDetail?: PolicyNode };
  const nested = action.navigate ?? action.openDetail;
  return nested ? policyGate(nested, context, own) : own;
}
function reason(result: ConditionResult): string | undefined {
  return result.reason ?? (result.status === 'deny' ? 'CONDITION_FALSE' : undefined);
}
function projectTable(
  page: Page,
  node: TableComponent,
  context: ConditionContext,
  gate: PresentationGate,
): TableComponent {
  const projected = tableColumnPresentation(page, node, context).component;
  const toolbar = projected.props.toolbar;
  if (!toolbar) {
    return projected;
  }
  return {
    ...projected,
    props: {
      ...projected.props,
      toolbar: {
        ...(toolbar.search != null && policyGate(toolbar.search, context, gate).eligible
          ? { search: toolbar.search }
          : {}),
        ...(toolbar.export != null && policyGate(toolbar.export, context, gate).eligible
          ? { export: toolbar.export }
          : {}),
      },
    },
  };
}

export interface Presentation {
  sections: PageSection[];
  pendingSlots: Map<string, readonly PendingSectionSlot[]>;
  filters: NonNullable<Page['filters']>;
  groups: Map<string, PresentationGate>;
  components: Map<string, PresentationGate>;
  sectionGates: Map<string, PresentationGate>;
  context: ConditionContext;
  gate: (node: PolicyNode, row?: Row, parent?: PresentationGate) => PresentationGate;
  component: (id: string) => PresentationGate;
  rows: (table: TableComponent, rows: readonly Row[]) => Row[];
}

function shouldDetachMetricConnection(
  projected: Component,
  section: PageSection,
  index: number,
  components: ReadonlyMap<string, PresentationGate>,
): projected is Extract<Component, { type: 'metricCard' }> {
  if (projected.type !== 'metricCard' || projected.layout.before == null) {
    return false;
  }
  return index > 0 && !components.get(section.components[index - 1].id)?.eligible;
}

function projectPresentationComponent(
  page: Page,
  node: Component,
  context: ConditionContext,
  parent: PresentationGate,
  components: Map<string, PresentationGate>,
): Component | undefined {
  const own = policyGate(node, context, parent);
  let gate = node.type === 'button' ? interactionGate(node.props.action, context, own) : own;
  if (node.type === 'filterGroup') {
    const filter = page.filters?.find((item): boolean => item.id === node.props.filterId);
    gate =
      !filter || filter.visible === false
        ? { eligible: false, enabled: false }
        : policyGate(filter, context, own);
  }
  components.set(node.id, gate);
  if (!gate.eligible) {
    return undefined;
  }
  if (node.type === 'barChart' || node.type === 'lineChart') {
    return chartPresentation(page, node, context);
  }
  if (node.type === 'metricCard') {
    return metricCardPresentation(node, context);
  }
  if (node.type === 'tabContainer') {
    return {
      ...node,
      props: {
        ...node.props,
        tabs: node.props.tabs.flatMap((tab): TabItem[] => {
          const tabGate = policyGate(tab, context, gate);
          if (!tabGate.eligible) {
            return [];
          }
          const projected = tabChildren(tab).flatMap(
            (child): Component | never[] =>
              projectPresentationComponent(page, child, context, tabGate, components) ?? [],
          ) as TabContentComponent[];
          // Empty content is permitted in the render projection; the declared tab remains available.
          return [{ ...tab, components: projected } as TabItem];
        }),
      },
    };
  }
  if (node.type === 'compositeCard') {
    return {
      ...node,
      props: {
        ...node.props,
        components: node.props.components.flatMap(
          (child): Component | never[] =>
            projectPresentationComponent(page, child, context, gate, components) ?? [],
        ) as typeof node.props.components,
      },
    };
  }
  if (node.type === 'table') {
    return projectTable(page, node, context, gate);
  }
  if (node.type === 'text' && node.props.parts != null) {
    return {
      ...node,
      props: {
        ...node.props,
        body: node.props.parts
          .filter((part): boolean => policyGate(part, context, gate).eligible)
          .map((part): string => part.text)
          .join(''),
      },
    };
  }
  return node;
}

function projectPresentationSection(
  page: Page,
  section: PageSection,
  context: ConditionContext,
  groups: ReadonlyMap<string, PresentationGate>,
  components: Map<string, PresentationGate>,
  sections: Map<string, PresentationGate>,
  pendingSlots: Map<string, readonly PendingSectionSlot[]>,
): PageSection[] {
  const group = page.sectionGroups?.find((item): boolean => item.sectionIds.includes(section.id));
  const gate = policyGate(section, context, group ? groups.get(group.id) : allowed);
  sections.set(section.id, gate);
  if (!gate.eligible) {
    return [];
  }
  const eligibleIds = new Set<string>();
  const pendingIds = new Set<string>();
  const children = section.components.flatMap((child, index): Component[] => {
    const projected = projectPresentationComponent(page, child, context, gate, components);
    if (!projected) {
      if (components.get(child.id)?.reason === 'CONDITION_INPUT_PENDING') {
        pendingIds.add(child.id);
      }
      return [];
    }
    eligibleIds.add(child.id);
    // A connection belongs to the original adjacent pair; hiding an endpoint breaks it.
    if (shouldDetachMetricConnection(projected, section, index, components)) {
      const { before, ...layout } = projected.layout;
      return [{ ...projected, layout }];
    }
    return [projected];
  });
  const sectionPending = resolvePendingSectionSlots(section, eligibleIds, pendingIds, context);
  if (sectionPending.length > 0) {
    pendingSlots.set(section.id, sectionPending);
  }
  return [{ ...section, components: children }];
}

function evaluatePresentation(
  page: Page,
  input: Omit<ConditionContext, 'declarations' | 'periodModes'>,
  periodModes?: NonNullable<ConditionContext['periodModes']>,
): Presentation {
  const context: ConditionContext = {
    ...input,
    declarations: page.filters ?? [],
    ...(periodModes ? { periodModes } : {}),
  };
  const components = new Map<string, PresentationGate>();
  const sections = new Map<string, PresentationGate>();
  const pendingSlots = new Map<string, readonly PendingSectionSlot[]>();
  const groups = new Map(
    (page.sectionGroups ?? []).map((group): [string, PresentationGate] => [
      group.id,
      policyGate(group, context),
    ]),
  );
  const renderSections = page.sections.flatMap((section): PageSection[] =>
    projectPresentationSection(page, section, context, groups, components, sections, pendingSlots),
  );
  const filters = (page.filters ?? []).filter(
    (filter): boolean => filter.visible !== false && policyGate(filter, context).eligible,
  );
  return {
    sections: renderSections,
    pendingSlots,
    filters,
    groups,
    components,
    sectionGates: sections,
    context,
    gate(node: PolicyNode, row?: Row, parent?: PresentationGate): PresentationGate {
      return interactionGate(node, { ...context, row }, parent);
    },
    component(id: string): PresentationGate {
      return components.get(id) ?? { eligible: false, enabled: false };
    },
    rows(table: TableComponent, rows: readonly Row[]): Row[] {
      return projectPresentationRows(table, rows, context);
    },
  };
}

/** Pure presentation projection. Original Page and source graph remain immutable. */
export function compilePresentation(page: Page): {
  evaluate: (
    input: Omit<ConditionContext, 'declarations' | 'periodModes'>,
    periodModes?: NonNullable<ConditionContext['periodModes']>,
  ) => Presentation;
} {
  return {
    evaluate: (input, periodModes): Presentation => evaluatePresentation(page, input, periodModes),
  };
}
/** Keep exact current rows; stale callbacks may only rebind through an unambiguous key. */
export function resolvePresentationRow(
  table: TableComponent,
  rows: readonly Row[],
  clicked: Row,
): Row | undefined {
  const field = table.props.rowKey;
  if (!field) {
    return rows.includes(clicked) ? clicked : undefined;
  }
  const key = clicked[field];
  if (typeof key !== 'string' && (typeof key !== 'number' || !Number.isFinite(key))) {
    return undefined;
  }
  if (rows.includes(clicked)) {
    return clicked;
  }
  const matches = rows.filter((row): boolean => row[field] === key);
  return matches.length === 1 ? matches[0] : undefined;
}
export function projectPresentationRows(
  table: TableComponent,
  rows: readonly Row[],
  context: ConditionContext,
): Row[] {
  if (!table.props.rowVisibleWhen) {
    return [...rows];
  }
  return rows.filter(
    (row): boolean =>
      evaluateCondition(table.props.rowVisibleWhen, { ...context, row }).status === 'allow',
  );
}
