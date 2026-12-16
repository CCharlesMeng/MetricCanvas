import { iocHeaderDeclaration } from './header-binding';
import { iocHeaderFilterIds } from './ioc-header-controls';
import { finalizationName } from '../period/finalization-default';
import { IOC_KEY_OFFICE_FILTER_IDS } from '../filters/filter-overrides';
import type { Page } from '../page';
import type { BooleanFilterDeclaration } from '../filters/filter';

export const NATIVE_IOC_SCHEMA_MINOR = 120;

/** Finalization and authoring version boundaries remain tied to 6.120. */
export function supportsNativePreparation(page: Pick<Page, 'schemaVersion'>): boolean {
  if (typeof page.schemaVersion !== 'string') {
    return false;
  }
  const [major, minor] = page.schemaVersion.split('.').map(Number);
  return major === 6 && (minor ?? -1) >= NATIVE_IOC_SCHEMA_MINOR;
}
export function nativeIocFilters(
  page: Page,
  hasMembershipCandidates: boolean,
): BooleanFilterDeclaration[] {
  if (!hasMembershipCandidates && !supportsNativePreparation(page)) {
    return [];
  }
  const header = iocHeaderDeclaration(page);
  const headerIds = header ? iocHeaderFilterIds(header) : [];
  if (!Array.isArray(page.filters) || headerIds.length === 0) {
    return [];
  }
  return page.filters.filter(
    (filter): filter is BooleanFilterDeclaration =>
      filter?.type === 'boolean' &&
      IOC_KEY_OFFICE_FILTER_IDS.includes(filter.id) &&
      headerIds.includes(filter.id),
  );
}
export function nativePreparationPaths(document: unknown): string[] {
  const page = document as Page;
  if (!page || !supportsNativePreparation(page) || !Array.isArray(page.filters)) {
    return [];
  }
  const ids = new Set(nativeIocFilters(page, false).map((filter): string => filter.id));
  return page.filters.flatMap((filter, index): string[] =>
    filter && (ids.has(filter.id) || finalizationName(filter)) ? [`/filters/${index}`] : [],
  );
}
