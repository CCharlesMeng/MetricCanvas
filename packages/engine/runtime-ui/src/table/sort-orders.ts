import type { SortOrders } from '@metriccanvas/data-execution/runtime';
import {
  findIocRegionFilter,
  hasOrderedDefaultSort,
  IOC_REGION_LEVELS,
  isIocGlobalRegionValue,
  type Page,
  type TableComponent,
  type TableDefaultSortRule,
} from '@metriccanvas/page/internal';
import type { DimensionValuesSnapshot } from '../../../runtime/src';

const IOC_REGION_SORT_ORDER_LEVELS = {
  'region-dept': IOC_REGION_LEVELS.regionDept,
  'rep-office': IOC_REGION_LEVELS.office,
} as const;

type BuiltinRegionOrderId = keyof typeof IOC_REGION_SORT_ORDER_LEVELS;

function isBuiltinRegionOrderId(order: string): order is BuiltinRegionOrderId {
  return Object.hasOwn(IOC_REGION_SORT_ORDER_LEVELS, order);
}

function collectLevelValues(
  candidates: Extract<DimensionValuesSnapshot, { status: 'ready' }>['candidates'],
  level: string,
  excludeGlobal: boolean,
): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const candidate of candidates) {
    if (candidate.level !== level) {
      continue;
    }
    if (excludeGlobal && isIocGlobalRegionValue(candidate.value)) {
      continue;
    }
    if (seen.has(candidate.value)) {
      continue;
    }
    seen.add(candidate.value);
    values.push(candidate.value);
  }
  return values;
}

/** Derive built-in region/office orders from the OM-ordered IOC region candidate tree. */
export function deriveRegionSortOrders(
  regionCandidates: DimensionValuesSnapshot | undefined,
): SortOrders | undefined {
  if (regionCandidates?.status !== 'ready') {
    return undefined;
  }
  const regionDepts = collectLevelValues(
    regionCandidates.candidates,
    IOC_REGION_LEVELS.regionDept,
    true,
  );
  const offices = collectLevelValues(regionCandidates.candidates, IOC_REGION_LEVELS.office, false);
  const derived: Record<string, readonly string[]> = {};
  if (regionDepts.length > 0) {
    derived['region-dept'] = regionDepts;
  }
  if (offices.length > 0) {
    derived['rep-office'] = offices;
  }
  return Object.keys(derived).length > 0 ? derived : undefined;
}

/** Host-supplied sortOrders always win; built-in region candidate tree fills missing region orders. */
export function mergeTableSortOrders(
  hostSortOrders: SortOrders | undefined,
  regionCandidates: DimensionValuesSnapshot | undefined,
): SortOrders | undefined {
  const derived = deriveRegionSortOrders(regionCandidates);
  if (!derived) {
    return hostSortOrders;
  }
  if (!hostSortOrders) {
    return derived;
  }
  return { ...derived, ...hostSortOrders };
}

/** Baseline sort rules apply whenever user sort is empty on tables using ordered defaultSort. */
export function tableBaselineSort(
  table: TableComponent,
  visibleFields?: ReadonlySet<string>,
): readonly TableDefaultSortRule[] | undefined {
  const rules = table.props.defaultSort;
  if (!rules || !hasOrderedDefaultSort(rules)) {
    return undefined;
  }
  if (!visibleFields) {
    return rules;
  }
  const active = rules.filter((rule): boolean => visibleFields.has(rule.field));
  return active.length > 0 ? active : undefined;
}

/** Wait for the IOC region candidate tree before first paint when an ordered rule relies on it. */
export function tableSortOrdersPending(
  page: Page,
  table: TableComponent,
  hostSortOrders: SortOrders | undefined,
  regionCandidates: DimensionValuesSnapshot | undefined,
): boolean {
  const rules = table.props.defaultSort;
  if (!rules || !hasOrderedDefaultSort(rules)) {
    return false;
  }
  const needsRegionTree = rules.some(
    (rule): boolean =>
      'order' in rule &&
      isBuiltinRegionOrderId(rule.order) &&
      !(hostSortOrders && Object.hasOwn(hostSortOrders, rule.order)),
  );
  if (!needsRegionTree) {
    return false;
  }
  if (!findIocRegionFilter(page)?.hierarchy) {
    return false;
  }
  return (
    regionCandidates === undefined ||
    regionCandidates.status === 'loading' ||
    regionCandidates.status === 'idle'
  );
}
