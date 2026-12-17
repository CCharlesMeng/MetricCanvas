import {
  type DimensionFilterDeclaration,
  type FilterDeclaration,
  type NumberRangeValue,
  type TimeRangeValue,
  validateCalendarTimeRange,
} from '@metriccanvas/page/internal';
import type {
  PageState,
  PresentationResult,
  RuntimeFilterState,
  SurfaceLifecycleSnapshot,
} from './types';

function filtersWritable(pageState: PageState): boolean {
  return pageState.phase === 'ready' && pageState.capabilities.filters;
}

export function writeDimensionFilter(
  pageState: PageState,
  filterState: RuntimeFilterState | null,
  declaration: DimensionFilterDeclaration,
  values: string[],
  level?: string,
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  const dimension =
    declaration.hierarchy && level
      ? (declaration.hierarchy.find((item): boolean => item.id === level)?.dimension ??
        declaration.dimension)
      : declaration.dimension;
  const keepValue =
    values.length || declaration.treeSelection === 'level' || (declaration.hierarchy && level);
  if (!keepValue) {
    filterState?.write(declaration.id, null);
    return;
  }
  filterState?.write(declaration.id, {
    type: 'dimension',
    dimension,
    values,
    ...(level ? { level } : {}),
  });
}

export function writeTimeRangeFilter(
  pageState: PageState,
  declarations: readonly FilterDeclaration[],
  filterState: RuntimeFilterState | null,
  filterId: string,
  range: TimeRangeValue | null,
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  const declaration = declarations.find((filter): boolean => filter.id === filterId);
  if (declaration?.type !== 'timeRange') {
    return;
  }
  if (!range && declaration.required) {
    return;
  }
  const precision = range?.mode === 'month' ? 'month' : (declaration.precision ?? 'date');
  if (range != null && validateCalendarTimeRange(range, precision).length > 0) {
    return;
  }
  filterState?.write(filterId, range ? { type: 'timeRange', ...range } : null);
}

export function writeTimePointFilter(
  pageState: PageState,
  declarations: readonly FilterDeclaration[],
  filterState: RuntimeFilterState | null,
  {
    filterId,
    granularity,
    value,
  }: { filterId: string; granularity: 'month' | 'date'; value: string | null },
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  const declaration = declarations.find((filter): boolean => filter.id === filterId);
  if (!value && declaration?.type === 'timePoint' && declaration.required) {
    return;
  }
  filterState?.write(filterId, value ? { type: 'timePoint', granularity, value } : null);
}

export function writeBooleanFilter(
  pageState: PageState,
  declarations: readonly FilterDeclaration[],
  {
    presentation,
    filterState,
    filterId,
    checked,
  }: {
    presentation: PresentationResult | null;
    filterState: RuntimeFilterState | null;
    filterId: string;
    checked: boolean;
  },
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  const declaration = declarations.find((item): boolean => item.id === filterId);
  if (declaration?.type !== 'boolean' || !presentation?.gate(declaration).enabled) {
    return;
  }
  filterState?.write(filterId, { type: 'boolean', value: checked });
}

export function writeNumberRangeFilter(
  pageState: PageState,
  filterState: RuntimeFilterState | null,
  filterId: string,
  range: NumberRangeValue | null,
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  filterState?.write(filterId, range ? { type: 'numberRange', ...range } : null);
}

export function writeSearchFilter(
  pageState: PageState,
  filterState: RuntimeFilterState | null,
  filterId: string,
  query: string,
): void {
  if (!filtersWritable(pageState)) {
    return;
  }
  filterState?.write(filterId, query.trim() === '' ? null : { type: 'search', query });
}

export interface FilterWriterAdapters {
  writeDimension: (declaration: DimensionFilterDeclaration, values: string[], level?: string) => void;
  writeTimeRange: (filterId: string, range: TimeRangeValue | null) => void;
  writeTimePoint: (filterId: string, granularity: 'month' | 'date', value: string | null) => void;
  writeBoolean: (filterId: string, checked: boolean) => void;
  writeNumberRange: (filterId: string, range: NumberRangeValue | null) => void;
  writeSearch: (filterId: string, query: string) => void;
}

export function createFilterWriters(read: {
  getState: () => Pick<SurfaceLifecycleSnapshot, 'pageState' | 'declarations'>;
  getFilterState: () => RuntimeFilterState | null;
  getPresentation: () => PresentationResult | null;
}): FilterWriterAdapters {
  return {
    writeDimension: (declaration, values, level): void =>
      writeDimensionFilter(read.getState().pageState, read.getFilterState(), declaration, values, level),
    writeTimeRange: (filterId, range): void => {
      const state = read.getState();
      writeTimeRangeFilter(state.pageState, state.declarations, read.getFilterState(), filterId, range);
    },
    writeTimePoint: (filterId, granularity, value): void => {
      const state = read.getState();
      writeTimePointFilter(state.pageState, state.declarations, read.getFilterState(), {
        filterId,
        granularity,
        value,
      });
    },
    writeBoolean: (filterId, checked): void => {
      const state = read.getState();
      writeBooleanFilter(state.pageState, state.declarations, {
        presentation: read.getPresentation(),
        filterState: read.getFilterState(),
        filterId,
        checked,
      });
    },
    writeNumberRange: (filterId, range): void =>
      writeNumberRangeFilter(read.getState().pageState, read.getFilterState(), filterId, range),
    writeSearch: (filterId, query): void =>
      writeSearchFilter(read.getState().pageState, read.getFilterState(), filterId, query),
  };
}
