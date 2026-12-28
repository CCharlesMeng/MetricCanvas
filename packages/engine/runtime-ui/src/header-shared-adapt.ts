import type { Page } from '@metriccanvas/page';
import {
  type AppliedPeriodSelection,
  detectCurrencyToken,
  type DimensionFilterDeclaration,
  type FilterDeclaration,
  IOC_REGION_FILTER_ID,
  iocHeaderDeclaration,
  iocOfficeNavigation,
  isCurrencyTokenOptionSet,
  isIocGlobalRegionValue,
  isIocRegionFilterId,
  type NumberRangeFilterDeclaration,
  type PeriodMode,
  resolvePeriodSelection,
  type TimePointFilterDeclaration,
  type TimeRangeFilterDeclaration,
  validateCalendarTimeRange,
} from '@metriccanvas/page/internal';
import {
  type createFilterState,
  type DimensionValuesSnapshot,
  type DimensionValuesSnapshots,
  type DisplaySnapshot,
  type FilterValue,
  type FilterValues,
  initialFilterValues,
} from '../../runtime/src';
import {
  duplicateHeaderDimensions,
  type HeaderSharedSlotValue,
  type HeaderSharedState,
  headerFilterIdSet,
  headerSlotKey,
} from './header-shared-state';

type RegionCandidate = Extract<DimensionValuesSnapshot, { status: 'ready' }>['candidates'][number];

function matchedOfficeParentDept(
  candidate: RegionCandidate,
  officeValue: string,
): string | undefined {
  if (candidate.disabled || candidate.level !== 'office' || candidate.value !== officeValue) {
    return undefined;
  }
  const parentValue = candidate.parent?.value;
  if (!parentValue) {
    return undefined;
  }
  return parentValue;
}

export interface AdaptHeaderOptions {
  clock: Date;
  localOptions?: ReadonlyMap<string, readonly string[]>;
  finalizationDates?: ReadonlyMap<string, string>;
}

export interface AdaptedHeaderFilters {
  values: Map<string, FilterValue>;
  seededIds: Set<string>;
}

const pad2 = (n: number): string => String(n).padStart(2, '0');

function monthLastDay(year: number, month: number): number {
  if (month !== 2) {
    return [4, 6, 9, 11].includes(month) ? 30 : 31;
  }
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
}

function localTodayDate(clock: Date): string {
  return `${clock.getFullYear()}-${pad2(clock.getMonth() + 1)}-${pad2(clock.getDate())}`;
}

function localTodayMonth(clock: Date): string {
  return `${clock.getFullYear()}-${pad2(clock.getMonth() + 1)}`;
}

function expandToDateStart(raw: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  if (/^\d{4}-\d{2}$/.test(raw)) {
    return `${raw}-01`;
  }
  return undefined;
}

function expandToDateEnd(raw: string): string | undefined {
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    return raw.slice(0, 10);
  }
  const match = /^(?<year>\d{4})-(?<month>\d{2})$/.exec(raw);
  if (!match?.groups) {
    return undefined;
  }
  const year = Number(match.groups.year);
  const month = Number(match.groups.month);
  if (month < 1 || month > 12) {
    return undefined;
  }
  return `${match.groups.year}-${match.groups.month}-${pad2(monthLastDay(year, month))}`;
}

function extractMonth(raw: string): string | undefined {
  return /^\d{4}-\d{2}/.test(raw) ? raw.slice(0, 7) : undefined;
}

function resolveFinalizationCap(
  declaration: TimeRangeFilterDeclaration | TimePointFilterDeclaration,
  finalizationDates?: ReadonlyMap<string, string>,
): string | undefined {
  const def = declaration.default;
  if (!def || typeof def !== 'object' || !('finalizationName' in def)) {
    return undefined;
  }
  const name = def.finalizationName;
  if (typeof name === 'string') {
    return finalizationDates?.get(name);
  }
  if (Array.isArray(name)) {
    const dates = name
      .map((item): string | undefined => finalizationDates?.get(item))
      .filter((item): item is string => typeof item === 'string');
    return dates.sort().at(-1);
  }
  return undefined;
}

function clampDateUpper(value: string, upper?: string): string {
  if (!upper) {
    return value;
  }
  return value > upper ? upper : value;
}

function allowedPeriodModes(declaration: TimeRangeFilterDeclaration): readonly PeriodMode[] {
  if (declaration.periodModes?.length) {
    return declaration.periodModes;
  }
  return ['year', 'quarter', 'month', 'last12Months'];
}

function derivePeriodSelection(
  slot: Extract<HeaderSharedSlotValue, { kind: 'time' }>,
  allowed: readonly PeriodMode[],
): AppliedPeriodSelection | undefined {
  if (slot.selection != null && allowed.includes(slot.selection.mode)) {
    return slot.selection;
  }
  const month = extractMonth(slot.to) ?? extractMonth(slot.from);
  if (!month) {
    return undefined;
  }
  const year = month.slice(0, 4);
  const monthNumber = Number(month.slice(5, 7));
  if (allowed.includes('month')) {
    return { mode: 'month', value: month };
  }
  if (allowed.includes('quarter')) {
    return { mode: 'quarter', value: `${year}-Q${Math.ceil(monthNumber / 3)}` };
  }
  if (allowed.includes('year')) {
    return { mode: 'year', value: year };
  }
  if (allowed.includes('last12Months')) {
    return { mode: 'last12Months', anchor: month };
  }
  return undefined;
}

function isWithinTimeRangeBounds(
  from: string,
  to: string,
  declaration: TimeRangeFilterDeclaration,
  precision: 'month' | 'date' | 'datetime',
  clock: Date,
): boolean {
  if (validateCalendarTimeRange({ from, to }, precision).length > 0) {
    return false;
  }
  if (declaration.min && from < declaration.min) {
    return false;
  }
  if (declaration.max && to > declaration.max) {
    return false;
  }
  if (declaration.disableFuture) {
    const cap = precision === 'month' ? localTodayMonth(clock) : localTodayDate(clock);
    if (to.slice(0, cap.length) > cap) {
      return false;
    }
  }
  return true;
}

function adaptPeriodTimeRange(
  slot: Extract<HeaderSharedSlotValue, { kind: 'time' }>,
  declaration: TimeRangeFilterDeclaration,
  options: AdaptHeaderOptions,
): FilterValue | undefined {
  const selection = derivePeriodSelection(slot, allowedPeriodModes(declaration));
  if (!selection) {
    return undefined;
  }
  const precision = declaration.precision === 'month' ? 'month' : 'date';
  try {
    const resolved = resolvePeriodSelection(selection, options.clock, precision);
    if (
      !isWithinTimeRangeBounds(resolved.from, resolved.to, declaration, precision, options.clock)
    ) {
      return undefined;
    }
    return {
      type: 'timeRange',
      from: resolved.from,
      to: resolved.to,
      selection: resolved.selection,
    };
  } catch {
    return undefined;
  }
}

function adaptCalendarTimeRange(
  slot: Extract<HeaderSharedSlotValue, { kind: 'time' }>,
  declaration: TimeRangeFilterDeclaration,
  options: AdaptHeaderOptions,
): FilterValue | undefined {
  const precision = declaration.precision ?? 'date';
  if (precision === 'datetime') {
    return undefined;
  }
  let from: string | undefined;
  let to: string | undefined;
  if (precision === 'month') {
    from = extractMonth(slot.from);
    to = extractMonth(slot.to);
  } else {
    from = expandToDateStart(slot.from);
    to = expandToDateEnd(slot.to);
    const finCap = resolveFinalizationCap(declaration, options.finalizationDates);
    const upperCap =
      finCap ?? (declaration.disableFuture ? localTodayDate(options.clock) : undefined);
    if (to) {
      to = clampDateUpper(to, upperCap);
    }
    if (to && declaration.max) {
      to = clampDateUpper(to, declaration.max);
    }
    if (from && to && from > to) {
      from = to;
    }
  }
  if (!from || !to) {
    return undefined;
  }
  if (!isWithinTimeRangeBounds(from, to, declaration, precision, options.clock)) {
    return undefined;
  }
  return { type: 'timeRange', from, to };
}

function resolveClampedDatePoint(
  slot: Extract<HeaderSharedSlotValue, { kind: 'time' }>,
  declaration: TimePointFilterDeclaration,
  options: AdaptHeaderOptions,
): string | undefined {
  let value = expandToDateEnd(slot.to) ?? expandToDateEnd(slot.from);
  if (!value) {
    return undefined;
  }
  const finCap = resolveFinalizationCap(declaration, options.finalizationDates);
  value = clampDateUpper(value, finCap);
  if (declaration.disableFuture !== false) {
    value = clampDateUpper(value, localTodayDate(options.clock));
  }
  return clampDateUpper(value, declaration.max);
}

function isWithinTimePointBounds(
  value: string,
  declaration: TimePointFilterDeclaration,
  clock: Date,
): boolean {
  if (validateCalendarTimeRange({ from: value, to: value }, declaration.granularity).length > 0) {
    return false;
  }
  if (declaration.min && value < declaration.min) {
    return false;
  }
  if (declaration.max && value > declaration.max) {
    return false;
  }
  if (declaration.disableFuture === false) {
    return true;
  }
  const cap = declaration.granularity === 'month' ? localTodayMonth(clock) : localTodayDate(clock);
  return value <= cap;
}

function adaptTimePoint(
  slot: Extract<HeaderSharedSlotValue, { kind: 'time' }>,
  declaration: TimePointFilterDeclaration,
  options: AdaptHeaderOptions,
): FilterValue | undefined {
  const value =
    declaration.granularity === 'month'
      ? (extractMonth(slot.to) ?? extractMonth(slot.from))
      : resolveClampedDatePoint(slot, declaration, options);
  if (!value || !isWithinTimePointBounds(value, declaration, options.clock)) {
    return undefined;
  }
  return { type: 'timePoint', granularity: declaration.granularity, value };
}

function adaptRegionSlot(
  slot: Extract<HeaderSharedSlotValue, { kind: 'region' }>,
  declaration: DimensionFilterDeclaration,
  avoidsOfficeRedirect: boolean,
): FilterValue | undefined {
  const hierarchy = declaration.hierarchy;
  if (!hierarchy?.length) {
    return undefined;
  }
  const preferDept = avoidsOfficeRedirect && slot.level === 'office';
  let direct: (typeof hierarchy)[number] | undefined;
  if (!preferDept) {
    direct = slot.level ? hierarchy.find((item): boolean => item.id === slot.level) : hierarchy[0];
  }
  if (direct) {
    return {
      type: 'dimension',
      dimension: direct.dimension,
      level: direct.id,
      values: [slot.value],
    };
  }
  if (slot.level === 'office' && slot.parentDept) {
    const dept = hierarchy.find(
      (item): boolean => item.id === 'region-dept' || item.id === 'department',
    );
    if (dept) {
      return {
        type: 'dimension',
        dimension: dept.dimension,
        level: dept.id,
        values: [slot.parentDept],
      };
    }
  }
  return undefined;
}

function mapCurrencyValueToOptions(
  values: readonly string[],
  options?: DimensionFilterDeclaration['options'],
): string[] {
  if (!options || !isCurrencyTokenOptionSet(options)) {
    return [];
  }
  const byCode = new Map<string, string>();
  for (const option of options) {
    const code = detectCurrencyToken(option);
    if (code && !byCode.has(code)) {
      byCode.set(code, option.value);
    }
  }
  const mapped: string[] = [];
  for (const value of values) {
    const code = detectCurrencyToken({ value, label: value });
    const target = code ? byCode.get(code) : undefined;
    if (target) {
      mapped.push(target);
    }
  }
  return mapped;
}

function adaptDimensionSlot(
  slot: Extract<HeaderSharedSlotValue, { kind: 'dimension' }>,
  declaration: DimensionFilterDeclaration,
  localOptions?: ReadonlyMap<string, readonly string[]>,
): FilterValue | undefined {
  const staticAllowed =
    localOptions?.get(declaration.id) ?? declaration.options?.map((option): string => option.value);
  let filtered = staticAllowed
    ? slot.values.filter((value): boolean => staticAllowed.includes(value))
    : [...slot.values];
  if (filtered.length === 0 && declaration.options) {
    filtered = mapCurrencyValueToOptions(slot.values, declaration.options);
  }
  if (filtered.length === 0) {
    return undefined;
  }
  const mode = declaration.selection?.mode ?? 'multiple';
  if (mode === 'single' && filtered.length > 1) {
    return undefined;
  }
  if (declaration.hierarchy?.length) {
    const level =
      (slot.level
        ? declaration.hierarchy.find((item): boolean => item.id === slot.level)
        : undefined) ??
      declaration.hierarchy.find((item): boolean => item.id === declaration.defaultLevel) ??
      declaration.hierarchy[0];
    return {
      type: 'dimension',
      dimension: level.dimension,
      level: level.id,
      values: mode === 'single' ? [filtered[0]] : filtered,
    };
  }
  return {
    type: 'dimension',
    dimension: declaration.dimension,
    values: mode === 'single' ? [filtered[0]] : filtered,
  };
}

interface NumberConstraintInput {
  value?: number;
  min?: number;
  max?: number;
}

function numberWithinConstraints({ value, min, max }: NumberConstraintInput): boolean {
  if (value === undefined) {
    return true;
  }
  if (min !== undefined && value < min) {
    return false;
  }
  if (max !== undefined && value > max) {
    return false;
  }
  return true;
}

function adaptNumberRangeSlot(
  slot: Extract<HeaderSharedSlotValue, { kind: 'numberRange' }>,
  declaration: NumberRangeFilterDeclaration,
): FilterValue | undefined {
  const { from, to } = slot;
  if (from === undefined && to === undefined) {
    return undefined;
  }
  if (from !== undefined && to !== undefined && from > to) {
    return undefined;
  }
  const min = declaration.constraints?.min;
  const max = declaration.constraints?.max;
  if (
    !numberWithinConstraints({ value: from, min, max }) ||
    !numberWithinConstraints({ value: to, min, max })
  ) {
    return undefined;
  }
  return {
    type: 'numberRange',
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
  };
}

function adaptTimeRangeDeclaration(
  slot: HeaderSharedSlotValue,
  declaration: TimeRangeFilterDeclaration,
  options: AdaptHeaderOptions,
): FilterValue | undefined {
  if (slot.kind !== 'time' || declaration.display === 'modes') {
    return undefined;
  }
  return declaration.display === 'period'
    ? adaptPeriodTimeRange(slot, declaration, options)
    : adaptCalendarTimeRange(slot, declaration, options);
}

function adaptDimensionDeclaration(
  slot: HeaderSharedSlotValue,
  declaration: DimensionFilterDeclaration,
  options: AdaptHeaderOptions,
  avoidsOfficeRedirect: boolean,
): FilterValue | undefined {
  if (slot.kind === 'region') {
    return adaptRegionSlot(slot, declaration, avoidsOfficeRedirect);
  }
  if (slot.kind === 'dimension') {
    return adaptDimensionSlot(slot, declaration, options.localOptions);
  }
  return undefined;
}

export function adaptSharedSlotToFilter(
  slot: HeaderSharedSlotValue,
  declaration: FilterDeclaration,
  options: AdaptHeaderOptions,
  avoidsOfficeRedirect = false,
): FilterValue | undefined {
  switch (declaration.type) {
    case 'dimension':
      return adaptDimensionDeclaration(slot, declaration, options, avoidsOfficeRedirect);
    case 'boolean':
      return slot.kind === 'boolean' ? { type: 'boolean', value: slot.value } : undefined;
    case 'timeRange':
      return adaptTimeRangeDeclaration(slot, declaration, options);
    case 'timePoint':
      return slot.kind === 'time' ? adaptTimePoint(slot, declaration, options) : undefined;
    case 'numberRange':
      return slot.kind === 'numberRange' ? adaptNumberRangeSlot(slot, declaration) : undefined;
    case 'search':
      return slot.kind === 'search' ? { type: 'search', query: slot.query } : undefined;
    default: {
      const unreachable: never = declaration;
      throw new Error(`Unsupported filter declaration: ${JSON.stringify(unreachable)}`);
    }
  }
}

/**
 * Adapt shared cross-page header state into initial filter values for a newly entered page.
 * Explicit URL filters, pending region deep-links, and rolling URL inputs are excluded so
 * explicit URL inputs always take precedence.
 */
export function adaptSharedHeaderFilters(
  store: HeaderSharedState,
  page: Page,
  declarations: readonly FilterDeclaration[],
  excludedIds: ReadonlySet<string>,
  options: AdaptHeaderOptions,
): AdaptedHeaderFilters {
  const values = new Map<string, FilterValue>();
  const seededIds = new Set<string>();
  if (store.disposed || store.size === 0) {
    return { values, seededIds };
  }
  const headerIds = headerFilterIdSet(page);
  if (headerIds.size === 0) {
    return { values, seededIds };
  }
  const duplicates = duplicateHeaderDimensions(page, declarations);
  const avoidsOfficeRedirect = Boolean(iocOfficeNavigation(iocHeaderDeclaration(page)));
  for (const declaration of declarations) {
    if (!headerIds.has(declaration.id) || excludedIds.has(declaration.id)) {
      continue;
    }
    const slot = store.get(headerSlotKey(declaration, duplicates));
    if (!slot) {
      continue;
    }
    const adapted = adaptSharedSlotToFilter(slot, declaration, options, avoidsOfficeRedirect);
    if (!adapted) {
      continue;
    }
    values.set(declaration.id, adapted);
    seededIds.add(declaration.id);
  }
  return { values, seededIds };
}

/** Look up the authorized parent region-dept value for a selected office from loaded region candidates. */
export function resolveRegionOfficeParentDept(
  snapshots: DimensionValuesSnapshots,
  officeValue: string,
): string | undefined {
  if (!officeValue) {
    return undefined;
  }
  for (const snapshot of snapshots.values()) {
    if (snapshot.status !== 'ready') {
      continue;
    }
    for (const candidate of snapshot.candidates) {
      const parentDept = matchedOfficeParentDept(candidate, officeValue);
      if (parentDept) {
        return parentDept;
      }
    }
  }
  return undefined;
}

/** Backfill parentDept on a URL-entered office slot once authorized region candidates arrive. */
export function enrichSharedRegionParentDept(
  currentValues: FilterValues,
  snapshots: DimensionValuesSnapshots,
  store?: HeaderSharedState,
): void {
  if (!store || store.disposed) {
    return;
  }
  const slot = store.get('ioc:region');
  if (slot?.kind !== 'region' || slot.level !== 'office' || slot.parentDept) {
    return;
  }
  const current = currentValues.get(IOC_REGION_FILTER_ID);
  if (
    current?.type !== 'dimension' ||
    current.level !== 'office' ||
    current.values[0] !== slot.value
  ) {
    return;
  }
  const parentDept = resolveRegionOfficeParentDept(snapshots, slot.value);
  if (parentDept) {
    store.set('ioc:region', { ...slot, parentDept });
  }
}

export interface ReconcileSharedCandidatesInput {
  declarations: readonly FilterDeclaration[];
  seededIds: Set<string>;
  currentValues: FilterValues;
  localOptions?: ReadonlyMap<string, readonly string[]>;
  resolveCandidates: (declaration: DimensionFilterDeclaration) => DimensionValuesSnapshot;
  state: ReturnType<typeof createFilterState>;
  sharedState?: HeaderSharedState;
  displaySnapshot?: DisplaySnapshot;
  finalizationDates?: ReadonlyMap<string, string>;
}

function defaultFallbackForDeclaration(
  declaration: FilterDeclaration,
  state: ReturnType<typeof createFilterState>,
  displaySnapshot?: DisplaySnapshot,
  finalizationDates?: ReadonlyMap<string, string>,
): FilterValue | undefined {
  try {
    return initialFilterValues(
      [declaration],
      state.clock(),
      displaySnapshot,
      state.revision,
      finalizationDates,
    ).get(declaration.id);
  } catch {
    return undefined;
  }
}

function resolveRegionCandidateFallback(
  declaration: DimensionFilterDeclaration,
  snapshot: DimensionValuesSnapshot,
  sharedState?: HeaderSharedState,
): FilterValue | undefined {
  if (snapshot.status !== 'ready' || !declaration.hierarchy?.length) {
    return undefined;
  }
  const available = snapshot.candidates.filter((candidate): boolean => !candidate.disabled);
  if (available.length === 0) {
    return undefined;
  }
  const slot = sharedState?.get('ioc:region');
  if (slot?.kind === 'region' && slot.parentDept) {
    const deptNode = available.find(
      (candidate): boolean =>
        (candidate.level === 'region-dept' || candidate.level === 'department') &&
        candidate.value === slot.parentDept,
    );
    const deptLevel = declaration.hierarchy.find(
      (candidateLevel): boolean => candidateLevel.id === deptNode?.level,
    );
    if (deptNode != null && deptLevel != null) {
      return {
        type: 'dimension',
        dimension: deptLevel.dimension,
        level: deptLevel.id,
        values: [deptNode.value],
      };
    }
  }
  const node =
    available.find((candidate): boolean => isIocGlobalRegionValue(candidate.value)) ?? available[0];
  const level = declaration.hierarchy.find((item): boolean => item.id === node?.level);
  if (!node || !level) {
    return undefined;
  }
  return {
    type: 'dimension',
    dimension: level.dimension,
    level: level.id,
    values: [node.value],
  };
}

function resolveDimensionCandidateFallback(
  declaration: DimensionFilterDeclaration,
  snapshot: DimensionValuesSnapshot,
  input: ReconcileSharedCandidatesInput,
  selected?: FilterValue,
): FilterValue | undefined {
  if (isIocRegionFilterId(declaration.id) && declaration.hierarchy?.length) {
    return resolveRegionCandidateFallback(declaration, snapshot, input.sharedState);
  }
  if (snapshot.status === 'ready' && selected?.type === 'dimension') {
    const allowed = new Set(
      snapshot.candidates
        .filter(
          (candidate): boolean =>
            !candidate.disabled && (!declaration.hierarchy || candidate.level === selected.level),
        )
        .map((candidate): string => candidate.value),
    );
    const kept = selected.values.filter((value): boolean => allowed.has(value));
    const single = (declaration.selection?.mode ?? 'multiple') === 'single';
    if (kept.length > 0 && (!single || kept.length === 1)) {
      return { ...selected, values: kept };
    }
  }
  return defaultFallbackForDeclaration(
    declaration,
    input.state,
    input.displaySnapshot,
    input.finalizationDates,
  );
}

/**
 * Safely fall back shared-seeded filters that are rejected by target page remote candidates
 * so cross-page sharing never blocks or deadlocks the destination page.
 */
export function reconcileSharedHeaderCandidates(input: ReconcileSharedCandidatesInput): void {
  const { declarations, seededIds, currentValues, localOptions, state } = input;
  if (seededIds.size === 0) {
    return;
  }
  const confirmation = state.confirmation();
  const blocked = state.blocked();
  const nextValues = new Map(currentValues);
  let changed = false;

  for (const id of Array.from(seededIds)) {
    const declaration = declarations.find((item): boolean => item.id === id);
    if (!declaration) {
      seededIds.delete(id);
      continue;
    }
    const isRemoteDimension =
      declaration.type === 'dimension' && !declaration.options && !localOptions?.has(id);
    if (!isRemoteDimension) {
      if (!confirmation.has(id)) {
        continue;
      }
      seededIds.delete(id);
      const nonRemoteFallback = defaultFallbackForDeclaration(
        declaration,
        state,
        input.displaySnapshot,
        input.finalizationDates,
      );
      if (nonRemoteFallback) {
        nextValues.set(id, nonRemoteFallback);
      } else {
        nextValues.delete(id);
      }
      changed = true;
      continue;
    }
    const snapshot = input.resolveCandidates(declaration);
    if (snapshot.status !== 'ready' && snapshot.status !== 'empty') {
      continue;
    }
    seededIds.delete(id);
    if (!confirmation.has(id) && !blocked.has(id)) {
      continue;
    }
    const fallback = resolveDimensionCandidateFallback(
      declaration,
      snapshot,
      input,
      currentValues.get(id),
    );
    if (fallback) {
      nextValues.set(id, fallback);
    } else {
      nextValues.delete(id);
    }
    changed = true;
  }

  if (changed) {
    state.commit({ type: 'initialize', values: nextValues });
  }
}
