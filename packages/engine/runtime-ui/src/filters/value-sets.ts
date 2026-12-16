import type { ValueSets } from '@metriccanvas/data-execution/runtime';
import {
  dataSourceRowFilter,
  findIocRegionFilter,
  IOC_REGION_LEVELS,
  isBuiltinIocNamedSetId,
  isIocGlobalRegionValue,
  type DataSource,
  type Page,
} from '@metriccanvas/page/internal';
import type { DimensionValuesSnapshot } from '../../../runtime/src';

function collectEnabledLevelValues(
  candidates: Extract<DimensionValuesSnapshot, { status: 'ready' }>['candidates'],
  level: string,
  excludeGlobal: boolean,
): string[] {
  const seen = new Set<string>();
  const values: string[] = [];
  for (const candidate of candidates) {
    if (candidate.level !== level || candidate.disabled) {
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

/** Derive built-in region/office allow-lists from the enabled IOC region candidate tree. */
export function deriveRegionValueSets(
  regionCandidates: DimensionValuesSnapshot | undefined,
): ValueSets | undefined {
  if (regionCandidates?.status !== 'ready') {
    return undefined;
  }
  const regionDepts = collectEnabledLevelValues(
    regionCandidates.candidates,
    IOC_REGION_LEVELS.regionDept,
    true,
  );
  const offices = collectEnabledLevelValues(
    regionCandidates.candidates,
    IOC_REGION_LEVELS.office,
    false,
  );
  const derived: Record<string, readonly string[]> = {};
  if (regionDepts.length > 0) {
    derived['region-dept'] = regionDepts;
  }
  if (offices.length > 0) {
    derived['rep-office'] = offices;
  }
  return Object.keys(derived).length > 0 ? derived : undefined;
}

/** Host-supplied valueSets always win; built-in IOC region candidate tree fills missing region sets. */
export function mergeValueSets(
  hostValueSets: ValueSets | undefined,
  regionCandidates: DimensionValuesSnapshot | undefined,
): ValueSets | undefined {
  const derived = deriveRegionValueSets(regionCandidates);
  if (!derived) {
    return hostValueSets;
  }
  if (!hostValueSets) {
    return derived;
  }
  return { ...derived, ...hostValueSets };
}

/** Wait for the IOC region candidate tree before first paint when a rowFilter rule relies on it. */
export function dataSourceValueSetsPending(
  page: Page,
  source: DataSource | undefined,
  hostValueSets: ValueSets | undefined,
  regionCandidates: DimensionValuesSnapshot | undefined,
): boolean {
  const rules = dataSourceRowFilter(source);
  if (!rules) {
    return false;
  }
  const needsRegionTree = rules.some(
    (rule): boolean =>
      isBuiltinIocNamedSetId(rule.in) && !(hostValueSets && Object.hasOwn(hostValueSets, rule.in)),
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
