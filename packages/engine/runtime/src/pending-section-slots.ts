import {
  type Component,
  type Condition,
  type ConditionContext,
  type ConditionValue,
  conditionLeaves,
  evaluateCondition,
  isChartComponent,
  type PageSection,
  type PeriodMode,
} from '@metriccanvas/page/internal';

type ConditionLeaf = ReturnType<typeof conditionLeaves>[number];
type FactLeaf = Extract<ConditionLeaf, { fact: string }>;
type ScalarLiteral = string | number | boolean;

export interface PendingSectionSlot {
  readonly id: string;
  readonly beforeComponentId?: string;
  readonly span: number;
  readonly chart: boolean;
}

interface PendingCandidate {
  readonly component: Component;
  readonly condition: Condition;
}

type PendingKey =
  | { readonly kind: 'permission'; readonly id: string }
  | { readonly kind: 'periodMode'; readonly id: string }
  | { readonly kind: 'fact'; readonly id: string; readonly tests: FactLeaf[] };

type WitnessEntry = readonly [PendingKey, ConditionValue];
type ExtendedWorld = [...WitnessEntry[], [PendingKey, ConditionValue]];

const ALL_PERIOD_MODES: readonly PeriodMode[] = ['year', 'quarter', 'month', 'last12Months'];
const MAX_PENDING_KEYS = 3;
const MAX_WITNESS_WORLDS = 32;

/**
 * Three-valued Kleene evaluation on conditions already known to have zero leaf errors.
 * Prunes branches like `all([false, pending]) -> deny` before witness enumeration.
 */
function kleeneStatus(
  condition: Condition,
  context: ConditionContext,
): 'allow' | 'deny' | 'pending' {
  if ('not' in condition) {
    const inner = kleeneStatus(condition.not, context);
    if (inner === 'allow') {
      return 'deny';
    }
    return inner === 'deny' ? 'allow' : 'pending';
  }
  if ('all' in condition) {
    const states = condition.all.map((item): 'pending' | 'allow' | 'deny' => kleeneStatus(item, context));
    if (states.includes('deny')) {
      return 'deny';
    }
    return states.includes('pending') ? 'pending' : 'allow';
  }
  if ('any' in condition) {
    const states = condition.any.map((item): 'pending' | 'allow' | 'deny' => kleeneStatus(item, context));
    if (states.includes('allow')) {
      return 'allow';
    }
    return states.includes('pending') ? 'pending' : 'deny';
  }
  return evaluateCondition(condition, context).status as 'allow' | 'deny' | 'pending';
}

function collectPendingKeys(
  candidates: readonly PendingCandidate[],
  context: ConditionContext,
): PendingKey[] | null {
  const map = new Map<string, PendingKey>();
  for (const candidate of candidates) {
    for (const leaf of conditionLeaves(candidate.condition)) {
      if (evaluateCondition(leaf, context).status !== 'pending') {
        continue;
      }
      registerPendingLeaf(map, leaf);
      if (map.size > MAX_PENDING_KEYS) {
        return null;
      }
    }
  }
  return [...map.values()];
}

function registerPendingLeaf(map: Map<string, PendingKey>, leaf: ConditionLeaf): void {
  if ('permission' in leaf) {
    const key = `permission:${leaf.permission}`;
    if (!map.has(key)) {
      map.set(key, { kind: 'permission', id: leaf.permission });
    }
    return;
  }
  if ('fact' in leaf) {
    const key = `fact:${leaf.fact}`;
    const existing = map.get(key);
    if (existing?.kind === 'fact') {
      existing.tests.push(leaf);
    } else {
      map.set(key, { kind: 'fact', id: leaf.fact, tests: [leaf] });
    }
    return;
  }
  const filterId = (leaf as Extract<Condition, { filter: string }>).filter;
  const periodKey = `periodMode:${filterId}`;
  if (!map.has(periodKey)) {
    map.set(periodKey, { kind: 'periodMode', id: filterId });
  }
}

function freshString(existing: readonly string[]): string {
  let index = 0;
  while (existing.includes(`__mc_witness_${index}__`)) {
    index++;
  }
  return `__mc_witness_${index}__`;
}

function scalarLiterals(tests: readonly FactLeaf[]): ScalarLiteral[] {
  const result: ScalarLiteral[] = [];
  for (const test of tests) {
    if ('value' in test) {
      result.push(test.value);
      continue;
    }
    if ('values' in test) {
      result.push(...test.values);
    }
  }
  return result;
}

function numberWitnesses(literals: readonly number[]): number[] {
  const sorted = [...new Set(literals)].sort((a, b): number => a - b);
  const result: number[] = [sorted[0] - 1];
  for (let i = 0; i < sorted.length; i++) {
    const current = sorted[i];
    result.push(current);
    if (i + 1 < sorted.length) {
      result.push((current + sorted[i + 1]) / 2);
    }
  }
  result.push(sorted[sorted.length - 1] + 1);
  return result;
}

function factWitnessDomain(tests: readonly FactLeaf[]): ConditionValue[] {
  const literals = scalarLiterals(tests);
  if (literals.length > 1 && literals.some((item): boolean => typeof item !== typeof literals[0])) {
    return [];
  }
  const hasArrayOp = tests.some((test): boolean => test.op === 'containsAny' || test.op === 'containsAll');
  if (hasArrayOp) {
    const strs = [...new Set(literals.map(String))];
    return [[], ...strs.map((s): string[] => [s]), strs, [freshString(strs)]];
  }
  const hasIsNull = tests.some((test): boolean => test.op === 'isNull');
  const hasEmptyOp = tests.some((test): boolean => test.op === 'isEmpty' || test.op === 'isNotEmpty');
  let base: ConditionValue[];
  if (typeof literals[0] === 'boolean') {
    base = [true, false];
  } else if (typeof literals[0] === 'number') {
    base = numberWitnesses(literals as number[]);
  } else {
    const strs = [...new Set(literals as string[])];
    const fresh = freshString(strs);
    base = hasEmptyOp || strs.length > 0 ? [...new Set(['', ...strs, fresh])] : [fresh];
  }
  return hasIsNull || (!hasEmptyOp && literals.length === 0) ? [null, ...base] : base;
}

function keyWitnessDomain(key: PendingKey, context: ConditionContext): readonly ConditionValue[] {
  if (key.kind === 'permission') {
    return [true, false];
  }
  if (key.kind === 'periodMode') {
    const declaration = context.declarations.find((item): boolean => item.id === key.id);
    const modes = declaration?.type === 'timeRange' ? declaration.periodModes : undefined;
    return modes != null && modes.length > 0 ? modes : ALL_PERIOD_MODES;
  }
  return factWitnessDomain(key.tests);
}

function buildWitnessWorlds(
  keys: readonly PendingKey[],
  context: ConditionContext,
): WitnessEntry[][] | null {
  let worlds: WitnessEntry[][] = [[]];
  for (const key of keys) {
    const domain = keyWitnessDomain(key, context);
    if (domain.length === 0 || worlds.length * domain.length > MAX_WITNESS_WORLDS) {
      return null;
    }
    worlds = worlds.flatMap((world): ExtendedWorld[] =>
      domain.map((value): ExtendedWorld => [...world, [key, value] as const]),
    );
  }
  return worlds;
}

function contextWithWitness(
  base: ConditionContext,
  world: readonly WitnessEntry[],
): ConditionContext {
  const permissions = { ...base.displaySnapshot?.permissions };
  const values = { ...base.displaySnapshot?.values };
  const periodModes = new Map(base.periodModes);
  for (const [key, value] of world) {
    if (key.kind === 'permission') {
      permissions[key.id] = { status: 'ready', value: value as boolean };
    } else if (key.kind === 'fact') {
      values[key.id] = { status: 'ready', value };
    } else {
      periodModes.set(key.id, value as PeriodMode);
    }
  }
  return {
    ...base,
    periodModes,
    displaySnapshot: {
      permissionRevision: base.displaySnapshot?.permissionRevision ?? 'pending-witness',
      permissions,
      values,
    },
  };
}

function evaluateWorldSlots(
  candidates: readonly PendingCandidate[],
  worldContext: ConditionContext,
): Array<{ span: number; chart: boolean }> | null {
  const slots: Array<{ span: number; chart: boolean }> = [];
  for (const candidate of candidates) {
    const status = evaluateCondition(candidate.condition, worldContext).status;
    if (status === 'error') {
      return null;
    }
    if (status === 'allow') {
      slots.push({
        span: candidate.component.layout.span,
        chart: isChartComponent(candidate.component),
      });
    }
  }
  return slots.length > 0 ? slots : null;
}

function sameSlotSequence(
  left: ReadonlyArray<{ span: number; chart: boolean }>,
  right: ReadonlyArray<{ span: number; chart: boolean }>,
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (item, index): boolean => item.span === right[index].span && item.chart === right[index].chart,
    )
  );
}

function resolveGapSlots(
  sectionId: string,
  candidates: readonly PendingCandidate[],
  context: ConditionContext,
  beforeComponentId?: string,
): PendingSectionSlot[] {
  const keys = collectPendingKeys(candidates, context);
  if (!keys) {
    return [];
  }
  const worlds = buildWitnessWorlds(keys, context);
  if (!worlds) {
    return [];
  }
  let baseline: Array<{ span: number; chart: boolean }> | null = null;
  for (const world of worlds) {
    const slots = evaluateWorldSlots(candidates, contextWithWitness(context, world));
    if (!slots) {
      return [];
    }
    if (!baseline) {
      baseline = slots;
      continue;
    }
    if (!sameSlotSequence(baseline, slots)) {
      return [];
    }
  }
  if (!baseline) {
    return [];
  }
  const anchor = beforeComponentId ?? 'end';
  return baseline.map((slot, index): PendingSectionSlot => ({
    id: `${sectionId}:pending:${anchor}:${index}`,
    ...(beforeComponentId ? { beforeComponentId } : {}),
    span: slot.span,
    chart: slot.chart,
  }));
}

/**
 * Reserves grid tracks for contiguous pending component partitions whose total
 * slot geometry is invariant across every ready valuation of their pending inputs.
 * Single optional permission/fact blocks have a zero-span valuation and stay fail-closed.
 */
export function resolvePendingSectionSlots(
  section: PageSection,
  eligibleIds: ReadonlySet<string>,
  pendingIds: ReadonlySet<string>,
  context: ConditionContext,
): PendingSectionSlot[] {
  if (pendingIds.size === 0) {
    return [];
  }
  const resolved: PendingSectionSlot[] = [];
  let gapCandidates: PendingCandidate[] = [];
  for (const child of section.components) {
    if (eligibleIds.has(child.id)) {
      if (gapCandidates.length > 0) {
        resolved.push(...resolveGapSlots(section.id, gapCandidates, context, child.id));
        gapCandidates = [];
      }
      continue;
    }
    if (!pendingIds.has(child.id) || child.layout.layer === 'backdrop' || !child.visibleWhen) {
      continue;
    }
    if (kleeneStatus(child.visibleWhen, context) !== 'deny') {
      gapCandidates.push({ component: child, condition: child.visibleWhen });
    }
  }
  if (gapCandidates.length > 0) {
    resolved.push(...resolveGapSlots(section.id, gapCandidates, context));
  }
  return resolved;
}
