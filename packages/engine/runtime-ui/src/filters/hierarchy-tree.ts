import { validFilterCandidates } from '@metriccanvas/data-execution/runtime';
import {
  canonicalizeJson,
  engineUiMessages,
  formatUiMessage,
  type FilterHierarchyLevel,
} from '@metriccanvas/page/internal';
import type { UiTreeOption } from '@metriccanvas/ui';
import type { DimensionValuesSnapshot, FilterCandidate } from '../../../runtime/src';
import { candidateTreeKey, linkCandidateTree } from './structural-tree';

/** Explicit pickers remain opt-in; a single hierarchy chooses its level in the tree. */
export function usesHierarchyTree(display: string, mode?: string, picker?: string): boolean {
  return (display === 'tree' || display === 'select') && mode === 'single' && picker === undefined;
}

export function hierarchyNodeKey(level: string, value: string): string {
  return candidateTreeKey(level, value);
}

function invalidTree(): DimensionValuesSnapshot {
  return {
    status: 'error',
    error: { code: 'DQE_ROW_CONTRACT_ERROR', message: '候选层级无效或回执不一致' },
  };
}

/** Wait for every level; do not turn failed or conflicting receipts into a selectable partial tree. */
export function hierarchyTreeSnapshot(
  levels: readonly FilterHierarchyLevel[],
  receipts: Readonly<Record<string, DimensionValuesSnapshot>>,
  structural = true,
): DimensionValuesSnapshot {
  if (!structural) {
    receipts = legacyHierarchyReceipts(levels, receipts);
  }
  const batches = levels.map((level): DimensionValuesSnapshot => receipts[level.id] ?? ({ status: 'loading' } as const));
  const pending = batches.find(
    (batch): batch is Exclude<DimensionValuesSnapshot, { status: 'ready' | 'empty' }> =>
      batch.status !== 'ready' && batch.status !== 'empty',
  );
  if (pending) {
    return pending;
  }
  const candidates = new Map<string, FilterCandidate>();
  for (const batch of batches) {
    if (batch.status !== 'ready') {
      continue;
    }
    for (const candidate of batch.candidates) {
      const key = candidateTreeKey(candidate.level, candidate.value);
      const previous = candidates.get(key);
      if (previous != null && canonicalizeJson(previous) !== canonicalizeJson(candidate)) {
        return invalidTree();
      }
      candidates.set(key, candidate);
    }
  }
  const nodes = [...candidates.values()];
  if (
    !validFilterCandidates(
      nodes,
      levels.map((level): string => level.id),
    )
  ) {
    return invalidTree();
  }
  if (
    levels.some(
      (level, index): boolean =>
        batches[index].status === 'empty' && nodes.some((node): boolean => node.level === level.id),
    )
  ) {
    return invalidTree();
  }
  return nodes.length > 0 ? { status: 'ready', candidates: nodes } : { status: 'empty' };
}

type LeveledCandidate = FilterCandidate & { level: string };
type LegacyReceiptEntry =
  | [string, Exclude<DimensionValuesSnapshot, { status: 'ready' }>]
  | [string, { status: 'ready'; candidates: LeveledCandidate[] }];

/** Legacy receipts are scoped to a declared level; do not invent cross-level parent relations. */
function legacyHierarchyReceipts(
  levels: readonly FilterHierarchyLevel[],
  receipts: Readonly<Record<string, DimensionValuesSnapshot>>,
): Record<string, DimensionValuesSnapshot> {
  return Object.fromEntries(
    levels.map((level): LegacyReceiptEntry => {
      const snapshot = receipts[level.id];
      if (snapshot?.status !== 'ready') {
        return [level.id, snapshot ?? { status: 'loading' }];
      }
      return [
        level.id,
        {
          status: 'ready',
          candidates: snapshot.candidates.map((candidate): LeveledCandidate => ({
            ...candidate,
            level: level.id,
            ...(candidate.parentValue
              ? { parent: { level: level.id, value: candidate.parentValue } }
              : {}),
          })),
        },
      ];
    }),
  );
}

/** UI identities include level; raw business values never change or acquire an encoded prefix. */
export function hierarchyTreeOptions(
  snapshot: DimensionValuesSnapshot,
  level: string,
  values: readonly string[],
  groupLevels?: readonly FilterHierarchyLevel[],
): UiTreeOption[] {
  const candidates = snapshot.status === 'ready' ? snapshot.candidates : [];
  const { roots, nodes } = linkCandidateTree<UiTreeOption>(
    candidates,
    (candidate, key): { value: string; label: string; disabled: boolean | undefined } => ({
      value: key,
      label: candidate.label,
      disabled: candidate.disabled,
    }),
  );
  for (const value of values) {
    const key = hierarchyNodeKey(level, value);
    if (!nodes.has(key)) {
      roots.push({ value: key, label: value, disabled: true });
    }
  }
  return groupLevels ? groupedHierarchyOptions(roots, groupLevels) : roots;
}

function groupedHierarchyOptions(
  roots: UiTreeOption[],
  levels: readonly FilterHierarchyLevel[],
): UiTreeOption[] {
  return levels
    .map((level): { value: string; label: string; selectable: boolean; children: UiTreeOption[] } => ({
      value: JSON.stringify(['level', level.id, null]),
      label: level.label ?? level.id,
      selectable: false,
      children: roots.filter((node): boolean => JSON.parse(node.value)[0] === level.id),
    }))
    .filter((group): boolean => group.children.length > 0);
}

export function hierarchyTreeSelection(
  snapshot: DimensionValuesSnapshot,
  keys: readonly string[],
  currentLevel: string,
): { level: string; values: string[] } | undefined {
  if (!keys.length) {
    return { level: currentLevel, values: [] };
  }
  if (keys.length !== 1 || snapshot.status !== 'ready') {
    return undefined;
  }
  const selected = snapshot.candidates.find(
    (candidate): boolean => candidateTreeKey(candidate.level, candidate.value) === keys[0],
  );
  if (!selected?.level || selected.disabled) {
    return undefined;
  }
  return { level: selected.level, values: [selected.value] };
}

export function hierarchyTreeStatus(
  snapshot: DimensionValuesSnapshot,
  locale?: string,
): string | undefined {
  if (snapshot.status === 'ready') {
    return undefined;
  }
  const ui = engineUiMessages(locale);
  if (snapshot.status === 'error') {
    return formatUiMessage(ui.candidatesLoadFailedWithCode, snapshot.error.code);
  }
  const labels = {
    idle: undefined,
    loading: undefined,
    empty: ui.candidatesEmpty,
    unavailable: ui.candidatesUnavailable,
    denied: ui.candidatesDenied,
    unconfigured: ui.candidatesUnconfigured,
  };
  return labels[snapshot.status];
}
