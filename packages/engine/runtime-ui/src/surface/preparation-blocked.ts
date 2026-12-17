import {
  conditionSourceIds,
  flattenPageComponents,
  filterDependencies,
  sourceFilterIds,
  type FilterDeclaration,
  type Page,
} from '@metriccanvas/page/internal';
import type { FilterValues, SourceProgram } from '@metriccanvas/data-execution/runtime';
import type { RetainedScreenData } from '../component-dispatch/retained-screen-data';

/** Broader display receipts are invalid as soon as a new scope starts waiting. */
export function discardPreparingData(
  page: Page,
  pending: readonly string[],
  values: FilterValues,
  program?: SourceProgram,
  retained?: RetainedScreenData,
): void {
  if (!retained) {
    return;
  }
  function waiting(sourceId: string): boolean {
    return (
      !!program?.preparing(sourceId, values) ||
      [...conditionSourceIds(page, sourceId)].some((id): boolean =>
        sourceFilterIds(page.dataSources[id]).some((filter): boolean => pending.includes(filter)),
      )
    );
  }
  for (const component of flattenPageComponents(page)) {
    if (Object.values(component.data ?? {}).some(waiting)) {
      retained.forget(component.id);
    }
  }
}

export function preparationBlocksPage(page: Page, pending: readonly string[]): boolean {
  return Object.values(page.dataSources).some((source): boolean =>
    sourceFilterIds(source).some((filter): boolean => pending.includes(filter)),
  );
}
export function preparationBlocksFilter(
  filter: FilterDeclaration,
  filters: readonly FilterDeclaration[],
  pending: readonly string[],
): boolean {
  let level = filterDependencies(filter);
  if (pending.length === 0 || level.length === 0) {
    return false;
  }
  const waiting = new Set(pending);
  const byId = new Map<string, FilterDeclaration>();
  for (const declaration of filters) {
    if (!byId.has(declaration.id)) {
      byId.set(declaration.id, declaration);
    }
  }
  const seen = new Set<string>();
  while (level.length > 0) {
    if (level.some((id): boolean => waiting.has(id))) {
      return true;
    }
    level = level.flatMap((id): string[] => {
      if (seen.has(id)) {
        return [];
      }
      seen.add(id);
      const parent = byId.get(id);
      return parent === undefined ? [] : filterDependencies(parent);
    });
  }
  return false;
}
