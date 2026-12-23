import type { Page } from '@metriccanvas/page';
import {
  type AppliedPeriodSelection,
  type FilterDeclaration,
  IOC_KEY_OFFICE_FILTER_IDS,
  iocHeaderDeclaration,
  iocHeaderFilterIds,
  isCurrencyTokenOptionSet,
  isIocRegionFilterId,
  type TimeMode,
} from '@metriccanvas/page/internal';
import type { FilterValue, FilterValues } from '../../runtime/src';

export interface HeaderSharedStateOptions {
  /** Maximum retained semantic slots before LRU eviction (default 64, min 1). */
  maxEntries?: number;
  /** Optional lazy expiration in milliseconds; purged on read/write without timers. */
  ttlMs?: number;
  /** Optional clock in milliseconds for deterministic tests (default Date.now). */
  now?: () => number;
}

export type HeaderSharedSlotValue =
  | { kind: 'region'; value: string; level?: string; parentDept?: string }
  | { kind: 'boolean'; value: boolean }
  | {
      kind: 'time';
      from: string;
      to: string;
      selection?: AppliedPeriodSelection;
      mode?: TimeMode;
      granularity?: 'month' | 'date';
    }
  | { kind: 'dimension'; values: readonly string[]; level?: string }
  | { kind: 'numberRange'; from?: number; to?: number }
  | { kind: 'search'; query: string };

export interface HeaderSharedState {
  readonly size: number;
  readonly disposed: boolean;
  get: (slotKey: string) => HeaderSharedSlotValue | undefined;
  set: (slotKey: string, value: HeaderSharedSlotValue) => void;
  delete: (slotKey: string) => boolean;
  clear: () => void;
  dispose: () => void;
  snapshot: () => ReadonlyMap<string, HeaderSharedSlotValue>;
}

interface StoredSlot {
  value: HeaderSharedSlotValue;
  updatedAt: number;
}

const DEFAULT_MAX_ENTRIES = 64;

function cloneSelection(
  selection?: AppliedPeriodSelection,
): AppliedPeriodSelection | undefined {
  if (!selection) {
    return undefined;
  }
  return { ...selection };
}

function cloneSlotValue(value: HeaderSharedSlotValue): HeaderSharedSlotValue {
  switch (value.kind) {
    case 'region':
      return {
        kind: 'region',
        value: value.value,
        ...(value.level !== undefined ? { level: value.level } : {}),
        ...(value.parentDept !== undefined ? { parentDept: value.parentDept } : {}),
      };
    case 'boolean':
      return { kind: 'boolean', value: value.value };
    case 'time':
      return {
        kind: 'time',
        from: value.from,
        to: value.to,
        ...(value.selection ? { selection: cloneSelection(value.selection) } : {}),
        ...(value.mode !== undefined ? { mode: value.mode } : {}),
        ...(value.granularity !== undefined ? { granularity: value.granularity } : {}),
      };
    case 'dimension':
      return {
        kind: 'dimension',
        values: [...value.values],
        ...(value.level !== undefined ? { level: value.level } : {}),
      };
    case 'numberRange':
      return {
        kind: 'numberRange',
        ...(value.from !== undefined ? { from: value.from } : {}),
        ...(value.to !== undefined ? { to: value.to } : {}),
      };
    case 'search':
      return { kind: 'search', query: value.query };
    default: {
      const unreachable: never = value;
      throw new Error(`Unsupported shared header slot: ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * Create a bounded, zero-timer, JSON-safe in-memory store for cross-page IOC header filter sharing.
 * Hosts may hold one instance across SPA route transitions and call `clear()` on logout/role switch
 * or `dispose()` on teardown.
 */
export function createHeaderSharedState(options: HeaderSharedStateOptions = {}): HeaderSharedState {
  const maxEntries = Math.max(1, Math.floor(options.maxEntries ?? DEFAULT_MAX_ENTRIES));
  const ttlMs =
    typeof options.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : undefined;
  const clock = options.now ?? Date.now;
  const entries = new Map<string, StoredSlot>();
  let disposed = false;

  function purgeExpired(): void {
    if (ttlMs === undefined || entries.size === 0) {
      return;
    }
    const cutoff = clock() - ttlMs;
    for (const [key, entry] of entries) {
      if (entry.updatedAt <= cutoff) {
        entries.delete(key);
      }
    }
  }

  return {
    get size(): number {
      if (disposed) {
        return 0;
      }
      purgeExpired();
      return entries.size;
    },
    get disposed(): boolean {
      return disposed;
    },
    get(slotKey: string): HeaderSharedSlotValue | undefined {
      if (disposed) {
        return undefined;
      }
      purgeExpired();
      const entry = entries.get(slotKey);
      if (!entry) {
        return undefined;
      }
      entries.delete(slotKey);
      entries.set(slotKey, entry);
      return cloneSlotValue(entry.value);
    },
    set(slotKey: string, value: HeaderSharedSlotValue): void {
      if (disposed || !slotKey) {
        return;
      }
      purgeExpired();
      entries.delete(slotKey);
      entries.set(slotKey, { value: cloneSlotValue(value), updatedAt: clock() });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) {
          break;
        }
        entries.delete(oldest);
      }
    },
    delete(slotKey: string): boolean {
      if (disposed) {
        return false;
      }
      return entries.delete(slotKey);
    },
    clear(): void {
      entries.clear();
    },
    dispose(): void {
      disposed = true;
      entries.clear();
    },
    snapshot(): ReadonlyMap<string, HeaderSharedSlotValue> {
      if (disposed) {
        return new Map();
      }
      purgeExpired();
      const result = new Map<string, HeaderSharedSlotValue>();
      for (const [key, entry] of entries) {
        result.set(key, cloneSlotValue(entry.value));
      }
      return result;
    },
  };
}

/** Collect all filter IDs claimed by the page's IOC header. */
export function headerFilterIdSet(page: Page): Set<string> {
  const header = iocHeaderDeclaration(page);
  if (!header) {
    return new Set();
  }
  const ids = new Set<string>(iocHeaderFilterIds(header));
  for (const row of header.filterRows ?? []) {
    for (const id of row.filterIds) {
      ids.add(id);
    }
  }
  return ids;
}

/** Map a header filter declaration to its cross-page semantic slot key. */
export function headerSlotKey(
  declaration: FilterDeclaration,
  duplicateDimensions?: ReadonlySet<string>,
): string {
  if (
    declaration.type === 'dimension' &&
    isIocRegionFilterId(declaration.id) &&
    declaration.hierarchy
  ) {
    return 'ioc:region';
  }
  if (declaration.type === 'boolean' && IOC_KEY_OFFICE_FILTER_IDS.includes(declaration.id)) {
    return 'ioc:key-office';
  }
  if (declaration.type === 'timeRange' || declaration.type === 'timePoint') {
    return 'ioc:period';
  }
  if (
    declaration.type === 'dimension' &&
    declaration.options &&
    isCurrencyTokenOptionSet(declaration.options)
  ) {
    return 'ioc:currency';
  }
  if (declaration.type === 'dimension') {
    return duplicateDimensions?.has(declaration.dimension)
      ? `dim:${declaration.dimension}:${declaration.id}`
      : `dim:${declaration.dimension}`;
  }
  return `filter:${declaration.type}:${declaration.id}`;
}

export function duplicateHeaderDimensions(
  page: Page,
  declarations: readonly FilterDeclaration[],
): Set<string> {
  const headerIds = headerFilterIdSet(page);
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const declaration of declarations) {
    if (!headerIds.has(declaration.id) || declaration.type !== 'dimension') {
      continue;
    }
    if (isIocRegionFilterId(declaration.id) && declaration.hierarchy) {
      continue;
    }
    if (declaration.options && isCurrencyTokenOptionSet(declaration.options)) {
      continue;
    }
    if (seen.has(declaration.dimension)) {
      duplicates.add(declaration.dimension);
    } else {
      seen.add(declaration.dimension);
    }
  }
  return duplicates;
}

function serializeDimensionToSlot(
  declaration: FilterDeclaration,
  value: Extract<FilterValue, { type: 'dimension' }>,
  parentDept?: string,
): HeaderSharedSlotValue | undefined {
  if (
    declaration.type === 'dimension' &&
    isIocRegionFilterId(declaration.id) &&
    declaration.hierarchy
  ) {
    const selected = value.values[0];
    if (!selected) {
      return undefined;
    }
    return {
      kind: 'region',
      value: selected,
      ...(value.level !== undefined ? { level: value.level } : {}),
      ...(parentDept ? { parentDept } : {}),
    };
  }
  if (!value.values.length) {
    return undefined;
  }
  return {
    kind: 'dimension',
    values: [...value.values],
    ...(value.level !== undefined ? { level: value.level } : {}),
  };
}

function serializeTimeRangeToSlot(
  value: Extract<FilterValue, { type: 'timeRange' }>,
): HeaderSharedSlotValue {
  return {
    kind: 'time',
    from: value.from,
    to: value.to,
    ...(value.selection ? { selection: cloneSelection(value.selection) } : {}),
    ...(value.mode !== undefined ? { mode: value.mode } : {}),
  };
}

function serializeNumberRangeToSlot(
  value: Extract<FilterValue, { type: 'numberRange' }>,
): HeaderSharedSlotValue | undefined {
  if (value.from === undefined && value.to === undefined) {
    return undefined;
  }
  return {
    kind: 'numberRange',
    ...(value.from !== undefined ? { from: value.from } : {}),
    ...(value.to !== undefined ? { to: value.to } : {}),
  };
}

export function serializeFilterValueToSlot(
  declaration: FilterDeclaration,
  value?: FilterValue,
  parentDept?: string,
): HeaderSharedSlotValue | undefined {
  if (!value) {
    return undefined;
  }
  switch (value.type) {
    case 'dimension':
      return serializeDimensionToSlot(declaration, value, parentDept);
    case 'boolean':
      return { kind: 'boolean', value: value.value };
    case 'timeRange':
      return serializeTimeRangeToSlot(value);
    case 'timePoint':
      return { kind: 'time', from: value.value, to: value.value, granularity: value.granularity };
    case 'numberRange':
      return serializeNumberRangeToSlot(value);
    case 'search':
      return value.query.trim() ? { kind: 'search', query: value.query } : undefined;
    default: {
      const unreachable: never = value;
      throw new Error(`Unsupported filter value: ${JSON.stringify(unreachable)}`);
    }
  }
}

/** Record explicit user or URL changes for header filters into the shared state store. */
export function recordHeaderFilterValues(
  store: HeaderSharedState,
  page: Page,
  {
    declarations,
    values,
    changedIds,
    resolveRegionParentDept,
  }: {
    declarations: readonly FilterDeclaration[];
    values: FilterValues;
    changedIds: ReadonlySet<string>;
    resolveRegionParentDept?: (officeValue: string) => string | undefined;
  },
): void {
  if (store.disposed || changedIds.size === 0) {
    return;
  }
  const headerIds = headerFilterIdSet(page);
  if (headerIds.size === 0) {
    return;
  }
  const duplicates = duplicateHeaderDimensions(page, declarations);
  for (const declaration of declarations) {
    if (!changedIds.has(declaration.id) || !headerIds.has(declaration.id)) {
      continue;
    }
    const key = headerSlotKey(declaration, duplicates);
    const rawValue = values.get(declaration.id);
    const parentDept =
      key === 'ioc:region' && rawValue?.type === 'dimension' && rawValue.level === 'office'
        ? resolveRegionParentDept?.(rawValue.values[0] ?? '')
        : undefined;
    const slot = serializeFilterValueToSlot(declaration, rawValue, parentDept);
    if (slot) {
      store.set(key, slot);
    } else {
      store.delete(key);
    }
  }
}

/** Clear shared slots for header filters explicitly removed on a same-page URL navigation (e.g. browser back). */
export function clearRemovedSamePageHeaderSlots(
  store: HeaderSharedState,
  page: Page,
  declarations: readonly FilterDeclaration[],
  previousFilterIds: ReadonlySet<string>,
  currentExplicitIds: ReadonlySet<string>,
): void {
  if (store.disposed || previousFilterIds.size === 0) {
    return;
  }
  const headerIds = headerFilterIdSet(page);
  if (headerIds.size === 0) {
    return;
  }
  const duplicates = duplicateHeaderDimensions(page, declarations);
  for (const declaration of declarations) {
    if (!headerIds.has(declaration.id)) {
      continue;
    }
    if (previousFilterIds.has(declaration.id) && !currentExplicitIds.has(declaration.id)) {
      store.delete(headerSlotKey(declaration, duplicates));
    }
  }
}
