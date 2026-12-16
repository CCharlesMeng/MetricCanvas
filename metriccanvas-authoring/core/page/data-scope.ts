import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import {
  affectedSourceIds,
  conditionSourceIds,
} from '../../../packages/page/src/query/data-source-references';
import type { DataSources } from '../../../packages/page/src/query/data-source';
import type { scanPageData } from './data-scan';

type Json = Record<string, unknown>;
type Scan = ReturnType<typeof scanPageData>;
interface ComponentLocation {
  id: string;
  type: string;
  path: string;
}

function componentLocations(page: Json): ComponentLocation[] {
  const locations: ComponentLocation[] = [];
  walkDocumentComponents(page, (component, path): void => {
    locations.push({ id: String(component.id ?? ''), type: String(component.type ?? ''), path });
  });
  return locations;
}

function requestedLocations(locations: ComponentLocation[], ids: string[]): ComponentLocation[] {
  return [...new Set(ids)].map((id): ComponentLocation => {
    const matches = locations.filter((component): boolean => component.id === id);
    if (matches.length !== 1) {
      throw new TypeError(
        `--component ${id}: expected one component, found ${matches.length}; use the component directory and an exact --at reading facet`,
      );
    }
    return matches[0];
  });
}

function within(path: string, parent: string): boolean {
  return path === parent || path.startsWith(`${parent}/`);
}

function sourceScope(page: Json, seeds: string[]): Set<string> {
  // Reuse product query-result, compute and paged member references. No row data is needed.
  const sources = (page.dataSources ?? {}) as DataSources;
  const affected = affectedSourceIds(sources, seeds);
  const included = new Set<string>();
  for (const id of affected) {
    for (const dependency of conditionSourceIds({ dataSources: sources }, id)) {
      included.add(dependency);
    }
  }
  return included;
}

function addAncestors(locations: ComponentLocation[], ids: Set<string>): void {
  const consumers = locations.filter((component): boolean => ids.has(component.id));
  for (const location of locations) {
    if (consumers.some((child): boolean => within(child.path, location.path))) {
      ids.add(location.id);
    }
  }
}

function readingClosure(
  page: Json,
  scan: Scan,
  locations: ComponentLocation[],
  selected: ComponentLocation[],
): { ids: Set<string>; sources: Set<string> } {
  const ids = new Set(selected.map((component): string => component.id));
  let sources = new Set<string>();
  let previousSize = -1;
  while (previousSize !== ids.size + sources.size) {
    previousSize = ids.size + sources.size;
    addAncestors(locations, ids);
    const uses = scan.uses.filter(
      (use): boolean =>
        use.componentType === 'page' || ids.has(use.componentId) || sources.has(use.source ?? ''),
    );
    uses.forEach((use): Set<string> => ids.add(use.componentId));
    sources = sourceScope(page, [
      ...sources,
      ...uses.flatMap((use): string[] => (typeof use.source === 'string' ? [use.source] : [])),
    ]);
  }
  return { ids, sources };
}

interface ScopedPageData extends Scan {
  selectedComponents: ComponentLocation[];
  consumers: ComponentLocation[];
  scope: {
    requestedComponents: string[];
    sourceIds: string[];
    totalComponents: number;
    totalSources: number;
    totalUses: number;
    note: string;
  };
}

/** A smaller reading view, never a smaller validation or matching-coverage boundary. */
export function scopePageData(page: Json, scan: Scan, componentIds: string[]): ScopedPageData {
  const locations = componentLocations(page);
  const requested = requestedLocations(locations, componentIds);
  const selected = locations.filter((component): boolean =>
    requested.some((root): boolean => within(component.path, root.path)),
  );
  const { ids: consumerIds, sources: sourceIds } = readingClosure(page, scan, locations, selected);
  const uses = scan.uses.filter((use): boolean => consumerIds.has(use.componentId));
  const missingSources = [...sourceIds].filter((id): boolean => !Object.hasOwn(scan.sources, id));
  return {
    ...scan,
    uses,
    sources: Object.fromEntries(Object.entries(scan.sources).filter(([id]): boolean => sourceIds.has(id))),
    diagnostics: [
      ...scan.diagnostics,
      ...missingSources.map((source): { type: string; source: string } => ({ type: 'UNKNOWN_SOURCE', source })),
    ],
    selectedComponents: selected,
    consumers: locations.filter((component): boolean => consumerIds.has(component.id)),
    scope: {
      requestedComponents: [...new Set(componentIds)],
      sourceIds: [...sourceIds],
      totalComponents: locations.length,
      totalSources: Object.keys(scan.sources).length,
      totalUses: scan.uses.length,
      note: 'Reading scope only; global filters, params and diagnostics retained. Validate the complete page.',
    },
  };
}
