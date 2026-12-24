import { fieldSelectionIds, projectFieldSelections } from '../fields/field-selection';
import { querySelectors, selectionAssignments, projectQueries } from './query-selection';
import type { Page } from '../page';

/** Query and field selections sharing a filter must use the same value in validation. */
export function* pageSelectionVariants(page: Page): Generator<Page> {
  for (const variant of validationVariants(page)) {
    yield variant.page;
  }
}

interface ValidationVariant {
  page: Page;
  mappingCases: ReadonlyMap<string, string>;
}

/** Retain the actual case keys for JSON Pointer diagnostics across projections. */
export function* validationVariants(page: Page): Generator<ValidationVariant> {
  const selectors = querySelectors(page);
  for (const id of fieldSelectionIds(page)) {
    if (selectors.has(id)) {
      continue;
    }
    const filter = page.filters?.find((candidate): boolean => candidate.id === id);
    if (filter?.type !== 'dimension' || !filter.options) {
      throw new Error('字段选择控制器不存在');
    }
    selectors.set(
      id,
      filter.options
        .filter((option): boolean => !option.disabled)
        .map((option): { type: string; values: string[] } => ({ type: 'dimension', values: [option.value] })),
    );
  }
  if (!selectors.size) {
    yield { page, mappingCases: new Map() };
    return;
  }
  for (const values of selectionAssignments(selectors)) {
    const mappingCases = new Map<string, string>();
    for (const [id, { source }] of Object.entries(page.dataSources)) {
      const modes = source.type === 'query' ? source.query.queryModes : undefined;
      const key = modes && values.get(modes.filterId)?.values?.[0];
      if (modes && key !== undefined && modes.cases[key]?.fieldMappings) {
        mappingCases.set(id, key);
      }
    }
    yield { page: projectQueries(projectFieldSelections(page, values), values), mappingCases };
  }
}
