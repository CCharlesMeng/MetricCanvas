import {
  type createSourceCandidateSession,
  filterCandidatesRequest,
  sourceCandidateWindow,
  withSourceCandidateSelection,
} from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import {
  candidateDependencies,
  type DimensionFilterDeclaration,
  type FilterDeclaration,
  filterURLKeys,
  IOC_REGION_FILTER_ID,
  isIocRegionFilterId,
  usesIocRegion,
} from '@metriccanvas/page/internal';
import type {
  createDimensionValuesLoader,
  DimensionValuesSnapshot,
  DimensionValuesSnapshots,
  DisplaySnapshot,
  FilterValues,
  FilterCandidatesResult,
  RuntimeDataGateway,
} from '../../../runtime/src';
import { candidateScopeKey } from '../../../runtime/src/internal';
import type { CandidatePageReader } from '../filters/candidate-paging';
import { cascadeConstraints, cascadeContext } from '../filters/cascade';
import { hierarchyTreeSnapshot } from '../filters/hierarchy-tree';
import { preparationBlocksFilter } from './preparation-blocked';
import { warnRuntimeFallback } from '../runtime-errors';
import type { RuntimeFilterState, SurfaceLifecycleSnapshot } from './types';

export interface CandidateTimeContext {
  displayInputs: DisplaySnapshot | undefined;
  filterRevision: number;
  now: Date;
}

export interface FilterCandidateContext extends CandidateTimeContext {
  page: Page | undefined;
}

export function sourceFilterCandidates(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  filterValues: FilterValues,
  dimensionCandidates: DimensionValuesSnapshots,
  candidateContext: FilterCandidateContext,
): DimensionValuesSnapshot {
  const context = cascadeContext(declaration, declarations, filterValues, candidateContext);
  const levels = declaration.hierarchy;
  if (levels) {
    const receipts = Object.fromEntries(
      levels.map(({ id, dimension }): [string, DimensionValuesSnapshot] => [
        id,
        dimensionCandidates.get(candidateScopeKey(declaration.id, dimension, id, context)) ?? {
          status: 'loading' as const,
        },
      ]),
    );
    return hierarchyTreeSnapshot(levels, receipts);
  }
  return (
    dimensionCandidates.get(
      candidateScopeKey(declaration.id, declaration.dimension, undefined, context),
    ) ?? { status: 'loading' as const }
  );
}

export function candidatePreloadScopeReady(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  filterValues: FilterValues,
  declarationPage: Page | undefined,
  initialSearch: string | undefined,
): boolean {
  const dependencies = candidateDependencies(declaration);
  return declarations.every((filter): boolean => {
    if (!dependencies.includes(filter.id)) {
      return true;
    }
    if (filterValues.has(filter.id)) {
      return true;
    }
    if (isIocRegionFilterId(filter.id)) {
      const key = filterURLKeys(filter, !!declarationPage && usesIocRegion(declarationPage)).value;
      return key !== undefined && new URLSearchParams(initialSearch).get(key) === '';
    }
    if (filter.type === 'timePoint' || filter.type === 'timeRange') {
      return false;
    }
    return true;
  });
}

export interface PaginationReaderInput {
  declaration: DimensionFilterDeclaration;
  declarations: readonly FilterDeclaration[];
  filterValues: FilterValues;
  candidateContext: FilterCandidateContext;
  activeGateway: RuntimeDataGateway;
  initializing: boolean;
  preparingFilters: readonly string[];
  session: number;
  declarationPage: Page | undefined;
  initialSearch: string | undefined;
}

export function sourceFilterPagination(
  input: PaginationReaderInput,
): CandidatePageReader | undefined {
  const { declaration, declarations, filterValues, candidateContext, activeGateway } = input;
  const window = candidateContext.page && sourceCandidateWindow(candidateContext.page, declaration);
  if (!window) {
    return undefined;
  }
  const request = filterCandidatesRequest(
    declaration,
    declarations,
    filterValues,
    undefined,
    candidateContext,
  );
  const waiting =
    input.initializing ||
    preparationBlocksFilter(declaration, declarations, input.preparingFilters);
  const preload =
    !!declaration.defaultWhen &&
    !waiting &&
    !!activeGateway.fetchFilterCandidates &&
    candidatePreloadScopeReady(
      declaration,
      declarations,
      filterValues,
      input.declarationPage,
      input.initialSearch,
    );
  const key = JSON.stringify([
    input.session,
    window.limit,
    waiting,
    candidateContext.displayInputs?.permissionRevision,
    cascadeContext(declaration, declarations, filterValues, candidateContext),
  ]);
  return {
    key,
    filterId: declaration.id,
    sourceId: window.sourceId,
    limit: window.limit,
    preload,
    waiting,
    read: (offset, search, signal): Promise<FilterCandidatesResult> => {
      if (!activeGateway.fetchFilterCandidates) {
        return Promise.resolve({ kind: 'unavailable' });
      }
      return activeGateway.fetchFilterCandidates(
        { ...request, sourceRead: { kind: 'page', offset, search } },
        { signal },
      );
    },
  };
}

export function needsDimensionCandidates(
  declaration: DimensionFilterDeclaration,
  declarations: readonly FilterDeclaration[],
  preparingFilters: readonly string[],
  page: Page | undefined,
): boolean {
  if (declaration.options || preparationBlocksFilter(declaration, declarations, preparingFilters)) {
    return false;
  }
  // Paged exclusions have display labels and require no selection membership receipt.
  return !(declaration.defaultWhen && page && sourceCandidateWindow(page, declaration));
}

export interface LoadDimensionCandidatesInput {
  loader: ReturnType<typeof createDimensionValuesLoader>;
  declaration: DimensionFilterDeclaration;
  declarations: readonly FilterDeclaration[];
  preparingFilters: readonly string[];
  values: FilterValues;
  candidateContext: FilterCandidateContext;
  candidateSession: ReturnType<typeof createSourceCandidateSession> | undefined;
  force?: boolean;
}

export function loadDimensionCandidates(input: LoadDimensionCandidatesInput): void {
  const {
    loader,
    declaration,
    declarations,
    preparingFilters,
    values,
    candidateContext,
    candidateSession,
    force = false,
  } = input;
  if (
    !needsDimensionCandidates(declaration, declarations, preparingFilters, candidateContext.page)
  ) {
    return;
  }
  const context = cascadeContext(declaration, declarations, values, candidateContext);
  const levels = declaration.hierarchy?.map((level): string => level.id) ?? [undefined];
  const usesFilterLoader = Boolean(
    declaration.candidates ||
      declaration.candidateContext ||
      declaration.treeSelection === 'level' ||
      declaration.candidateWindow,
  );
  if (usesFilterLoader) {
    const read = {
      loader,
      declaration,
      declarations,
      values,
      candidateContext,
      candidateSession,
      force,
    };
    for (const level of levels) {
      loadFilterLevelCandidates(read, level, context);
    }
    return;
  }
  for (const level of levels) {
    const dimension =
      declaration.hierarchy?.find((item): boolean => item.id === level)?.dimension ??
      declaration.dimension;
    const scope = { filterId: declaration.id, level, context };
    const constraints = cascadeConstraints(
      declaration,
      declarations,
      values,
      candidateContext.page,
    );
    if (force) {
      loader.reload(dimension, constraints, scope);
    } else {
      loader.load(dimension, constraints, scope);
    }
  }
}

function loadFilterLevelCandidates(
  input: Required<Omit<LoadDimensionCandidatesInput, 'preparingFilters'>>,
  level: string | undefined,
  context: string,
): void {
  const { loader, declaration, declarations, values, candidateContext, candidateSession, force } = input;
  let request: ReturnType<typeof filterCandidatesRequest>;
  try {
    request = withSourceCandidateSelection(
      candidateContext.page,
      declaration,
      values,
      filterCandidatesRequest(declaration, declarations, values, level, candidateContext),
    );
  } catch (cause) {
    warnRuntimeFallback('FILTER_CANDIDATES', '构造筛选候选请求失败，标记候选不可用', {
      filterId: declaration.id,
      level,
      cause,
    });
    const dimension =
      declaration.hierarchy?.find((item): boolean => item.id === level)?.dimension ?? declaration.dimension;
    loader.unavailable(dimension, { filterId: declaration.id, level, context });
    return;
  }
  if (force) {
    candidateSession?.invalidate(request);
  }
  const levelIds =
    declaration.treeSelection === 'level'
      ? declaration.hierarchy?.map((item): string => item.id)
      : undefined;
  loader.loadFilter(request, context, levelIds, force);
}

export function publishCandidateReceipts(
  input: Pick<LoadSessionCandidatesInput, 'declarations' | 'localOptions' | 'values' | 'candidateContext'>,
  next: DimensionValuesSnapshots,
  state: RuntimeFilterState,
): void {
  const { declarations, localOptions, values: filterValues, candidateContext } = input;
  for (const declaration of declarations) {
    if (
      declaration.type !== 'dimension' ||
      localOptions.has(declaration.id) ||
      declaration.options
    ) {
      continue;
    }
    const value = filterValues.get(declaration.id);
    const level =
      value?.type === 'dimension'
        ? value.level
        : (declaration.defaultLevel ?? declaration.hierarchy?.[0]?.id);
    const dimension =
      declaration.hierarchy?.find((item): boolean => item.id === level)?.dimension ?? declaration.dimension;
    const context = cascadeContext(declaration, declarations, filterValues, candidateContext);
    const receipt = next.get(candidateScopeKey(declaration.id, dimension, level, context));
    if (!receipt || receipt.status === 'idle') {
      continue;
    }
    const allowed =
      receipt.status === 'ready'
        ? receipt.candidates
            .filter(
              (item): boolean =>
                !item.disabled && (declaration.treeSelection !== 'level' || item.level === level),
            )
            .map((item): string => item.value)
        : undefined;
    const status = receipt.status === 'ready' && !allowed?.length ? 'empty' : receipt.status;
    state.candidate(declaration.id, status, allowed);
  }
}

export interface LoadSessionCandidatesInput {
  loader: ReturnType<typeof createDimensionValuesLoader>;
  declarations: readonly FilterDeclaration[];
  preparingFilters: readonly string[];
  values: FilterValues;
  localOptions: ReadonlyMap<string, readonly string[]>;
  waitingForRegionDefault: boolean;
  candidateContext: FilterCandidateContext;
  candidateSession: ReturnType<typeof createSourceCandidateSession> | undefined;
}

export function loadSessionCandidates(input: LoadSessionCandidatesInput): void {
  const { loader, declarations, preparingFilters, values, localOptions, waitingForRegionDefault } =
    input;
  for (const declaration of declarations) {
    if (
      declaration.type !== 'dimension' ||
      localOptions.has(declaration.id) ||
      declaration.options
    ) {
      continue;
    }
    if (
      declaration.candidates &&
      waitingForRegionDefault &&
      preparationBlocksFilter(declaration, declarations, [IOC_REGION_FILTER_ID])
    ) {
      continue;
    }
    loadDimensionCandidates({
      loader,
      declaration,
      declarations,
      preparingFilters,
      values,
      candidateContext: input.candidateContext,
      candidateSession: input.candidateSession,
      force: false,
    });
  }
}

export function readFilterCandidateContext(
  state: Pick<SurfaceLifecycleSnapshot, 'filterRevision' | 'candidateClock' | 'pageState'>,
  displaySnapshot: DisplaySnapshot | undefined,
): FilterCandidateContext {
  return {
    displayInputs: displaySnapshot,
    filterRevision: state.filterRevision,
    now: state.candidateClock,
    page: state.pageState.phase === 'ready' ? state.pageState.page : undefined,
  };
}

export interface CandidateReaderAdapters {
  sourceFilterCandidatesFor: (
    declaration: DimensionFilterDeclaration,
  ) => ReturnType<typeof sourceFilterCandidates>;
  sourceFilterPaginationFor: (
    declaration: DimensionFilterDeclaration,
  ) => ReturnType<typeof sourceFilterPagination>;
}

export function createCandidateReaders(read: {
  getState: () => SurfaceLifecycleSnapshot;
  getCandidateContext: () => FilterCandidateContext;
  getActiveGateway: () => RuntimeDataGateway;
  getSession: () => number;
  getDeclarationPage: () => Page | undefined;
  getInitialSearch: () => string | undefined;
}): CandidateReaderAdapters {
  return {
    sourceFilterCandidatesFor: (declaration): ReturnType<typeof sourceFilterCandidates> => {
      const state = read.getState();
      return sourceFilterCandidates(
        declaration,
        state.declarations,
        state.filterValues,
        state.dimensionCandidates,
        read.getCandidateContext(),
      );
    },
    sourceFilterPaginationFor: (declaration): ReturnType<typeof sourceFilterPagination> => {
      const state = read.getState();
      return sourceFilterPagination({
        declaration,
        declarations: state.declarations,
        filterValues: state.filterValues,
        candidateContext: read.getCandidateContext(),
        activeGateway: read.getActiveGateway(),
        initializing: state.initializing,
        preparingFilters: state.preparingFilters,
        session: read.getSession(),
        declarationPage: read.getDeclarationPage(),
        initialSearch: read.getInitialSearch(),
      });
    },
  };
}

export interface ReloadSessionCandidatesInput {
  state: SurfaceLifecycleSnapshot;
  displaySnapshot: DisplaySnapshot | undefined;
  candidateSession: ReturnType<typeof createSourceCandidateSession> | undefined;
  loader: ReturnType<typeof createDimensionValuesLoader> | null | undefined;
  filterId?: string;
  onlyCandidateWindow?: boolean;
  force: boolean;
}

export function reloadSessionDimensionCandidates(input: ReloadSessionCandidatesInput): void {
  const { loader, state, displaySnapshot, candidateSession, filterId, onlyCandidateWindow, force } =
    input;
  if (!loader) {
    return;
  }
  const candidateContext = readFilterCandidateContext(state, displaySnapshot);
  for (const declaration of state.declarations) {
    if (declaration.type !== 'dimension') {
      continue;
    }
    if (filterId !== undefined && declaration.id !== filterId) {
      continue;
    }
    if (onlyCandidateWindow && !declaration.candidateWindow) {
      continue;
    }
    loadDimensionCandidates({
      loader,
      declaration,
      declarations: state.declarations,
      preparingFilters: state.preparingFilters,
      values: state.filterValues,
      candidateContext,
      candidateSession,
      force,
    });
  }
}
