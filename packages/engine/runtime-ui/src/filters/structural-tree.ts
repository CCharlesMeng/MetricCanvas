import type { UiTreeNode } from '@metriccanvas/ui';
import type { FilterCandidate } from '../../../runtime/src';

export function candidateTreeKey(level: string | undefined, value: string): string {
  return JSON.stringify([level ?? null, value]);
}

/** Parent links can point forward. Build every node before attaching any children. */
export function linkCandidateTree<T extends object>(
  candidates: readonly FilterCandidate[],
  create: (candidate: FilterCandidate, key: string) => T,
): { roots: T[]; nodes: ReadonlyMap<string, T> } {
  const nodes = new Map<string, T & { children: T[] }>();
  const ordered = candidates.map((candidate): T & { children: T[] } => {
    const key = candidateTreeKey(candidate.level, candidate.value);
    const node: T & { children: T[] } = { ...create(candidate, key), children: [] };
    nodes.set(key, node);
    return node;
  });
  const roots: T[] = [];
  for (const [index, node] of ordered.entries()) {
    const link = candidates[index].parent;
    const parent = link && nodes.get(candidateTreeKey(link.level, link.value));
    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }
  return { roots, nodes };
}

/** Explicit identities: never derive hierarchy from business codes or labels. */
export function structuralTree(
  candidates: readonly FilterCandidate[],
  level: string,
): UiTreeNode[] {
  return linkCandidateTree<UiTreeNode>(
    candidates,
    (candidate, key): { key: string; label: string; disabled: boolean | undefined; value?: string } => ({
      key,
      label: candidate.label,
      disabled: candidate.disabled,
      ...(candidate.level === level ? { value: candidate.value } : {}),
    }),
  ).roots;
}
