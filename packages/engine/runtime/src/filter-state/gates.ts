import type { FilterValue, FilterValues } from '@metriccanvas/data-execution/runtime';
import {
  type FilterDeclaration,
  filterDependencies,
  filterExecutionDependencies,
  overriddenFilterIds,
  supportsUnrestrictedFilterClear,
  timeAvailabilityIssue,
} from '@metriccanvas/page/internal';
import type { CandidateStatus, FilterStoreContext } from './types';

export function resolveUnrestrictedFilterClear(editing: {
  unrestrictedFilterClear?: boolean;
  schemaVersion?: string;
}): boolean {
  return editing.unrestrictedFilterClear ?? supportsUnrestrictedFilterClear(editing.schemaVersion);
}

export function reconcilesByIntersection(declaration: FilterDeclaration, parent: string): boolean {
  return (
    declaration.type === 'dimension' &&
    declaration.candidateContext?.reconcile === 'intersection' &&
    !declaration.clearOnChangeOf?.includes(parent)
  );
}

export function needsClearConfirmation(
  ctx: FilterStoreContext,
  declaration: FilterDeclaration,
): boolean {
  if (
    !ctx.skipUnrestrictedClearConfirmation ||
    ctx.current.has(declaration.id) ||
    ctx.dimensionOptions.has(declaration.id)
  ) {
    return true;
  }
  if (declaration.type === 'numberRange') {
    return false;
  }
  return (
    declaration.type !== 'dimension' || !!declaration.selection?.required || !!declaration.hierarchy
  );
}

function indexDependents(
  declarations: readonly FilterDeclaration[],
  dependencies: typeof filterDependencies,
): Map<string, FilterDeclaration[]> {
  const children = new Map<string, FilterDeclaration[]>();
  for (const declaration of declarations) {
    for (const parent of new Set(dependencies(declaration))) {
      const siblings = children.get(parent) ?? [];
      siblings.push(declaration);
      children.set(parent, siblings);
    }
  }
  return children;
}

export function invalidateDependents(
  ctx: FilterStoreContext,
  changed: readonly string[],
  normalized: Map<string, FilterValue | null>,
  trusted: boolean,
): void {
  if (changed.length === 0) {
    return;
  }

  function invalidate(parent: string, declaration: FilterDeclaration): void {
    ctx.receipts.delete(declaration.id);
    if (ctx.exclusions.has(declaration.id)) {
      return;
    }
    if (reconcilesByIntersection(declaration, parent)) {
      if (!normalized.has(declaration.id)) {
        ctx.intersections.add(declaration.id);
      }
      return;
    }
    const interruptedIntersection = ctx.intersections.delete(declaration.id);
    if (trusted || normalized.has(declaration.id)) {
      return;
    }
    normalized.set(declaration.id, null);
    if (interruptedIntersection || needsClearConfirmation(ctx, declaration)) {
      ctx.confirmation.add(declaration.id);
    }
  }

  const children = indexDependents(ctx.declarations, filterDependencies);
  const visited = new Set<string>();
  let level = changed;
  while (level.length > 0) {
    const next: string[] = [];
    for (const parent of level) {
      for (const declaration of children.get(parent) ?? []) {
        // A shared child propagates once, but each incoming edge can change its reconciliation.
        if (!visited.has(declaration.id)) {
          visited.add(declaration.id);
          next.push(declaration.id);
        }
        invalidate(parent, declaration);
      }
    }
    level = next;
  }
}

function isMissingRequiredTimeFilter(
  declaration: FilterDeclaration,
  current: FilterValues,
): boolean {
  if (declaration.type !== 'timeRange' && declaration.type !== 'timePoint') {
    return false;
  }
  return declaration.required === true && !current.has(declaration.id);
}

export function computeBlockedFilters(ctx: FilterStoreContext): Set<string> {
  const result = new Set([...ctx.confirmation, ...ctx.preparation]);
  for (const declaration of ctx.declarations) {
    if (
      timeAvailabilityIssue(
        declaration,
        ctx.current.get(declaration.id),
        ctx.editing.displayInputs?.(),
        ctx.revision,
      ) ||
      isMissingRequiredTimeFilter(declaration, ctx.current)
    ) {
      result.add(declaration.id);
    }
  }
  blockDimensions(ctx, result);
  return propagateBlockedFilters(
    result,
    ctx.declarations,
    overriddenFilterIds(ctx.declarations, ctx.current),
  );
}

export function propagateBlockedFilters(
  blocked: ReadonlySet<string>,
  declarations: readonly FilterDeclaration[],
  overridden: ReadonlySet<string>,
): Set<string> {
  const result = new Set([...blocked].filter((id): boolean => !overridden.has(id)));
  if (result.size === 0) {
    return result;
  }
  const children = indexDependents(declarations, filterExecutionDependencies);
  let level = [...result];
  while (level.length > 0) {
    const next: string[] = [];
    for (const parent of level) {
      for (const { id } of children.get(parent) ?? []) {
        if (overridden.has(id) || result.has(id)) {
          continue;
        }
        result.add(id);
        next.push(id);
      }
    }
    level = next;
  }
  return result;
}

/** An unset optional selection does not require confirmation; a lost selection does. */
export function reconcileCandidateReceipt(
  ctx: FilterStoreContext,
  filterId: string,
  values?: readonly string[],
): Map<string, FilterValue> | null {
  const selected = ctx.current.get(filterId);
  if (selected?.type !== 'dimension' || !selected.values.length) {
    return null;
  }
  const kept = selected.values.filter((value): boolean | undefined => values?.includes(value));
  if (kept.length > 0) {
    ctx.confirmation.delete(filterId);
  } else {
    ctx.confirmation.add(filterId);
  }
  if (kept.length === selected.values.length) {
    return null;
  }
  const normalized = new Map<string, FilterValue | null>([
    [filterId, kept.length > 0 ? { ...selected, values: kept } : null],
  ]);
  invalidateDependents(ctx, [filterId], normalized, false);
  const next = new Map(ctx.current);
  for (const [id, value] of normalized) {
    if (value) {
      next.set(id, value);
    } else {
      next.delete(id);
    }
  }
  ctx.revision++;
  return next;
}

export function applyCandidateReceipt(
  ctx: FilterStoreContext,
  filterId: string,
  status: CandidateStatus,
  values?: readonly string[],
): Map<string, FilterValue> | null {
  const previous = blockedSignature(computeBlockedFilters(ctx));
  ctx.receipts.set(filterId, { status, values });
  if (status === 'ready' && ctx.intersections.delete(filterId)) {
    const reconciled = reconcileCandidateReceipt(ctx, filterId, values);
    if (reconciled) {
      return reconciled;
    }
  }
  if (blockedSignature(computeBlockedFilters(ctx)) !== previous) {
    return new Map(ctx.current);
  }
  return null;
}

function blockedSignature(blocked: ReadonlySet<string>): string {
  return [...blocked].sort().join('\0');
}

function blockDimensions(ctx: FilterStoreContext, result: Set<string>): void {
  for (const declaration of ctx.declarations) {
    const selected = ctx.current.get(declaration.id);
    if (declaration.type !== 'dimension') {
      continue;
    }
    if (
      declaration.selection?.required === true &&
      (selected?.type !== 'dimension' || selected.values.length === 0)
    ) {
      result.add(declaration.id);
    }
    if (ctx.intersections.has(declaration.id)) {
      result.add(declaration.id);
    }
    blockCandidate(ctx, declaration, result, selected);
  }
}

function blockCandidate(
  ctx: FilterStoreContext,
  declaration: Extract<FilterDeclaration, { type: 'dimension' }>,
  result: Set<string>,
  selected?: FilterValue,
): void {
  if (ctx.exclusions.has(declaration.id)) {
    return;
  }
  if (!ctx.editing.candidates || ctx.dimensionOptions.has(declaration.id) || declaration.options != null) {
    return;
  }
  const receipt = ctx.receipts.get(declaration.id);
  if (requiresCandidateReceipt(declaration) && receipt?.status !== 'ready') {
    result.add(declaration.id);
  }
  if (selected?.type !== 'dimension' || !selected.values.length) {
    return;
  }
  if (
    !receipt ||
    receipt.status !== 'ready' ||
    selected.values.some((value): boolean => !receipt.values?.includes(value))
  ) {
    result.add(declaration.id);
  }
}

function requiresCandidateReceipt(
  declaration: Extract<FilterDeclaration, { type: 'dimension' }>,
): boolean {
  return (
    declaration.candidates != null ||
    declaration.candidateContext != null ||
    declaration.candidateWindow != null
  );
}
