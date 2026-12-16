import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import {
  affectedSourceIds,
  conditionSourceIds,
} from '../../../packages/page/src/query/data-source-references';
import { isRecord, recordOf } from './analysis-types';
import type { DataSource, DataSources } from '../../../packages/page/src/query/data-source';
import type { PageInput, scanPageData } from './data-scan';

type Scan = ReturnType<typeof scanPageData>;
interface ComponentLocation {
  id: string;
  type: string;
  path: string;
}

function componentLocations(page: PageInput): ComponentLocation[] {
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

function graphQuery(query: unknown): boolean {
  const bindings = isRecord(query) ? query.resultBindings : undefined;
  return Boolean(query && (!bindings || Array.isArray(bindings)));
}

export function graphSource(definition: unknown): boolean {
  if (!isRecord(definition)) {
    return false;
  }
  const source = definition.source;
  if (!isRecord(source) || typeof source.type !== 'string') {
    return false;
  }
  if (definition.compute !== undefined && !Array.isArray(definition.compute)) {
    return false;
  }
  if (source.type === 'query') {
    return graphQuery(source.query);
  }
  if (source.type === 'pagedJoin' || source.type === 'pagedUnion') {
    return Boolean(
      source.members &&
        Object.values(source.members).every(
          (member: unknown): boolean =>
            !!member &&
            typeof member === 'object' &&
            'source' in member &&
            typeof member.source === 'string',
        ),
    );
  }
  return true;
}

interface DependencyGraph {
  affected: (ids: string[]) => Set<string>;
  conditions: (id: string) => Set<string>;
}

// The product traversal only reads compute, resultBindings and member references.
// Keep this pre-validation view local. No source can be read or executed through the graph.
export function dependencyGraph(page: PageInput): DependencyGraph {
  const sources: DataSources = Object.fromEntries(
    Object.entries(recordOf(page.dataSources)).filter(
      (entry): entry is [string, DataSource] => graphSource(entry[1]),
    ),
  );
  return {
    affected: (ids): Set<string> => affectedSourceIds(sources, ids),
    conditions: (id): Set<string> => conditionSourceIds({ dataSources: sources }, id),
  };
}

function sourceScope(page: PageInput, seeds: string[]): Set<string> {
  // Reuse product query-result, compute and paged member references. No row data is needed.
  const graph = dependencyGraph(page);
  const affected = graph.affected(seeds);
  const included = new Set<string>();
  for (const id of affected) {
    for (const dependency of graph.conditions(id)) {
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
  page: PageInput,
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
export function scopePageData(page: PageInput, scan: Scan, componentIds: string[]): ScopedPageData {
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
