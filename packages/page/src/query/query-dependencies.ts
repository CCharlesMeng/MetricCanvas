import { queryLeaves } from './query-selection';
import type { DataSource, DataSources } from './data-source';
import { computeDependencies } from '../compute';

export function queryResultDependencies(source: DataSource | undefined): string[] {
  return source?.source.type === 'query'
    ? [...new Set((source.source.query.resultBindings ?? []).map((binding): string => binding.source))]
    : [];
}

/** A declared selection is distinct from a complete business population. */
export function isBoundedResultSource(sources: DataSources, id: string): boolean {
  const source = sources[id];
  if (source?.source.type !== 'query') {
    return false;
  }
  return queryLeaves(source.source.query).every((query): boolean => {
    const order = query.body.dsl_list[0]?.order;
    return (
      typeof order === 'object' &&
      order !== null &&
      !Array.isArray(order) &&
      Number.isSafeInteger(order.limit) &&
      Number(order.limit) > 0 &&
      !('offset' in order) &&
      Object.values(sources).some((candidate): boolean => queryResultDependencies(candidate).includes(id))
    );
  });
}

/** Connected query/compute chains cannot reuse unproven initial snapshots. */
export function cascadeSourceIds(sources: DataSources): Set<string> {
  const ids = new Set<string>();
  for (const [id, source] of Object.entries(sources)) {
    const dependencies = queryResultDependencies(source);
    if (dependencies.length > 0) {
      ids.add(id);
      dependencies.forEach((value): Set<string> => ids.add(value));
    }
  }
  let changed = true;
  while (changed) {
    const size = ids.size;
    for (const [id, source] of Object.entries(sources)) {
      const dependencies = [
        ...queryResultDependencies(source),
        ...computeDependencies(source.compute ?? []),
      ];
      if (ids.has(id) || dependencies.some((dependency): boolean => ids.has(dependency))) {
        ids.add(id);
        dependencies.forEach((dependency): Set<string> => ids.add(dependency));
      }
    }
    changed = size !== ids.size;
  }
  return ids;
}
