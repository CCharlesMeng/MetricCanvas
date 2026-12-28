import {
  filterURLKeys,
  readLevelURLSelection,
  type FilterDeclaration,
} from '@metriccanvas/page/internal';

/** Host example: one active page, explicit shared-key to public-filter bindings. */
export type SharedFilterBindings = Readonly<Record<string, string>>;
interface Entry {
  signature: string;
  parts: Record<string, string[]>;
}
export type SharedFilterSnapshot = Record<string, Entry>;

function signature(filter: FilterDeclaration): string {
  if (filter.type === 'dimension') {
    return JSON.stringify([filter.type, filter.dimension, filter.hierarchy]);
  }
  if (filter.type === 'timePoint') {
    return JSON.stringify([filter.type, filter.granularity]);
  }
  return filter.type;
}
function keys(filter: FilterDeclaration): Record<string, string> {
  const params = filter.urlParams === false ? undefined : filter.urlParams;
  return filter.type === 'dimension'
    ? { value: params?.value ?? filter.id, level: params?.level ?? `${filter.id}.level` }
    : { value: params?.value ?? filter.id };
}
interface PublicBinding {
  shared: string;
  filter: FilterDeclaration;
}
function publicBindings(
  filters: readonly FilterDeclaration[],
  bindings: SharedFilterBindings,
): PublicBinding[] {
  return Object.entries(bindings).flatMap(([shared, id]): PublicBinding[] => {
    const filter = filters.find((item): boolean => item.id === id);
    if (
      !filter ||
      filter.urlParams === false ||
      !['boolean', 'dimension', 'timePoint'].includes(filter.type)
    ) {
      return [];
    }
    return [{ shared, filter }];
  });
}
type SharedFilterInputs =
  readonly FilterDeclaration[] | { filters: readonly FilterDeclaration[]; iocRegion?: true };
function pageInputs(input: SharedFilterInputs): {
  filters: readonly FilterDeclaration[];
  iocRegion?: true;
} {
  return 'filters' in input ? input : { filters: input };
}
interface SharedFilterBridge {
  snapshot: () => SharedFilterSnapshot;
  initialSearch: (
    input: SharedFilterInputs,
    search: string,
    bindings: SharedFilterBindings,
  ) => string;
  recordSearch: (input: SharedFilterInputs, search: string, bindings: SharedFilterBindings) => void;
}

/** Input must be public declarations from projectNavigationInputs, never detail-private filters. */
export function createSharedFilterBridge(initial: SharedFilterSnapshot = {}): SharedFilterBridge {
  const entries: SharedFilterSnapshot = structuredClone(initial);
  return {
    snapshot: (): SharedFilterSnapshot => structuredClone(entries),
    initialSearch(
      input: SharedFilterInputs,
      search: string,
      bindings: SharedFilterBindings,
    ): string {
      const { filters, iocRegion } = pageInputs(input);
      const query = new URLSearchParams(search);
      for (const { shared, filter } of publicBindings(filters, bindings)) {
        const target = keys(filter);
        const entry = entries[shared];
        if (
          !entry ||
          entry.signature !== signature(filter) ||
          Object.values(filterURLKeys(filter, iocRegion)).some((key): boolean => query.has(key))
        ) {
          continue;
        }
        for (const [part, values] of Object.entries(entry.parts)) {
          if (target[part]) {
            for (const value of values) {
              query.append(target[part], value);
            }
          }
        }
      }
      return query.toString();
    },
    recordSearch(input: SharedFilterInputs, search: string, bindings: SharedFilterBindings): void {
      const { filters, iocRegion } = pageInputs(input);
      const query = new URLSearchParams(search);
      for (const { shared, filter } of publicBindings(filters, bindings)) {
        const selected = readLevelURLSelection(filterURLKeys(filter, iocRegion), query);
        const parts = selected
          ? { value: [selected.value], level: [selected.level] }
          : Object.fromEntries(
              Object.entries(keys(filter)).map(([part, key]): [string, string[]] => [
                part,
                query.getAll(key),
              ]),
            );
        entries[shared] = { signature: signature(filter), parts };
      }
    },
  };
}
