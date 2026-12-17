import {
  ownEntry,
  type Condition,
  conditionLeaves,
  type NavigationTarget,
  type PolicyNode,
  type Row,
  type TableColumn,
  type TableProps,
  tableColumnNavigation,
} from '@metriccanvas/page/internal';

export interface TableActionGate {
  eligible: boolean;
  enabled: boolean;
}

export interface TableProgressContext {
  /** Whether the row is still incomplete (progressive loading or partial supplement failure). */
  incomplete: boolean;
  /** Whether the table is actively fetching pending fields (vs finished with a partial error). */
  loading: boolean;
  /** Fields in `main` that have not arrived yet on at least one displayed row. */
  pendingFields?: readonly string[];
}

function isRowFieldPending(row: Row, field: string, pending: ReadonlySet<string>): boolean {
  return ownEntry(row, field) == null && pending.has(field);
}

function conditionDependsOnPendingRowField(
  row: Row,
  pending: ReadonlySet<string>,
  condition?: Condition,
): boolean {
  if (!condition || !pending.size) {
    return false;
  }
  return conditionLeaves(condition).some(
    (leaf): boolean => 'row' in leaf && isRowFieldPending(row, leaf.row, pending),
  );
}

function targetDependsOnPendingRowQuery(
  target: NavigationTarget,
  row: Row,
  pending: ReadonlySet<string>,
): boolean {
  if (!pending.size) {
    return false;
  }
  return Object.values(target.query ?? {}).some(
    (binding): boolean => binding.source === 'row' && isRowFieldPending(row, binding.field, pending),
  );
}

interface OptionalNavigationTarget {
  target?: NavigationTarget;
}

/**
 * Applies progressive-row interaction gating to a single table cell action.
 *
 * - Hyperlink navigation (`navigate` / `navigateBySource` / component-level `actions[].navigate`)
 *   remains usable as soon as the cell value and its own required row fields/conditions are ready,
 *   even while unrelated columns are still loading or failed.
 * - Non-navigation actions (`selection`, `openDetail`) stay disabled until the row is complete.
 */
export function gateTableProgressAction(
  gate: TableActionGate,
  row: Row,
  target: OptionalNavigationTarget['target'],
  progress: TableProgressContext,
  policyNodes: ReadonlyArray<PolicyNode | undefined> = target ? [target] : [],
): TableActionGate {
  if (!progress.incomplete) {
    return gate;
  }
  if (!target) {
    return { eligible: gate.eligible, enabled: false };
  }
  const pending = new Set(progress.pendingFields ?? []);
  if (!pending.size) {
    return gate;
  }
  if (
    policyNodes.some((node): boolean => conditionDependsOnPendingRowField(row, pending, node?.visibleWhen))
  ) {
    return { eligible: false, enabled: false };
  }
  if (
    policyNodes.some((node): boolean => conditionDependsOnPendingRowField(row, pending, node?.enabledWhen))
  ) {
    return { eligible: gate.eligible, enabled: false };
  }
  if (progress.loading && targetDependsOnPendingRowQuery(target, row, pending)) {
    return { eligible: gate.eligible, enabled: false };
  }
  return gate;
}

function hasColumnInteraction(column: TableColumn, columnTarget?: NavigationTarget): boolean {
  if (columnTarget != null || column.navigateBySource != null) {
    return true;
  }
  return column.selection != null || column.openDetail != null;
}

/** Applies progressive-row gating for a table cell across column-level and component-level navigation actions. */
export function gateTableCellProgress(
  gate: TableActionGate,
  column: TableColumn,
  actions: TableProps['actions'],
  row: Row,
  progress: TableProgressContext,
): TableActionGate {
  if (!progress.incomplete) {
    return gate;
  }
  const columnTarget = tableColumnNavigation(column, row);
  if (hasColumnInteraction(column, columnTarget)) {
    return gateTableProgressAction(gate, row, columnTarget, progress, [columnTarget]);
  }
  const navActions = (actions ?? []).filter(
    (
      candidate,
    ): candidate is Extract<
      NonNullable<TableProps['actions']>[number],
      { navigate: NavigationTarget }
    > => 'navigate' in candidate,
  );
  if (!navActions.length) {
    return { eligible: gate.eligible, enabled: false };
  }
  const gates = navActions.map((action): TableActionGate =>
    gateTableProgressAction(gate, row, action.navigate, progress, [action, action.navigate]),
  );
  return {
    eligible: gates.some((item): boolean => item.eligible),
    enabled: gates.some((item): boolean => item.enabled),
  };
}
