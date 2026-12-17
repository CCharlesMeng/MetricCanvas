import type {
  DataSnapshot,
  EffectiveQuery,
  TableQueryView,
  TabSelections,
} from '@metriccanvas/page/internal';
import { withAbortSignals } from '../abort-signals';
import { clearRecordJoinCache } from '../paged-join/records-reader';
import type { ColumnCandidatesPage } from '../ports';
import type { FilterValues } from '../query/filter-values';
import { type ColumnCandidatesRead, createColumnCandidatesReader } from './column-candidates';
import { initializeProgramState, prepareProgramView } from './program-state';
import { readSourceProgram } from './snapshot-read/read';
import { defaultSourceView } from './snapshot-read/read-policy';
import {
  captureCurrentCandidates,
  programCaptureQueries,
  programInitialSnapshots,
} from './snapshot-read/snapshot-capture';
import type {
  CoreSourceProgramConfig,
  ProgramState,
  SourceProgramConfig,
  SourceRead,
  SourceUpdate,
} from './types';

export {
  type CoreSourceProgramConfig,
  defaultSourceView,
  type ProgramState,
  type SourceProgramConfig,
  type SourceRead,
  type SourceUpdate,
};

export interface SourceProgram {
  prepareView: (
    id: string,
    conditions: FilterValues,
    view: TableQueryView,
    field?: string,
    previous?: TableQueryView,
  ) => TableQueryView;
  readColumnCandidates: (request: ColumnCandidatesRead) => Promise<ColumnCandidatesPage>;
  preparing: (sourceId: string, conditions: FilterValues) => boolean;
  prepareInputs: (sourceId: string, conditions: FilterValues) => Promise<void>;
  retryPreparation: (sourceId: string, conditions: FilterValues) => void;
  initialSnapshots: (
    request: Pick<SourceRead, 'roots' | 'conditions' | 'views' | 'pinnedViews' | 'selections'>,
  ) => Map<string, DataSnapshot>;
  captureQueries: (
    conditions: FilterValues,
    views: ReadonlyMap<string, TableQueryView>,
    raw: ReadonlyMap<string, DataSnapshot>,
    selections?: TabSelections,
    pinnedViews?: ReadonlyMap<string, TableQueryView>,
  ) => ReadonlyMap<string, EffectiveQuery>;
  read: (input: SourceRead) => AsyncGenerator<SourceUpdate>;
  dispose: () => void;
}

/** All execution policies are owned here; adapters own publication and lifecycle. */
export function createCoreSourceProgram(config: CoreSourceProgramConfig): SourceProgram {
  const state = initializeProgramState(config);
  const ownsCandidateSession = config.ownsCandidateSession === true;
  const program: SourceProgram = {
    prepareView(id, conditions, view, field, previous): TableQueryView {
      return prepareProgramView(state, {
        id,
        conditions,
        view,
        field,
        previous,
      });
    },
    async readColumnCandidates(request): Promise<ColumnCandidatesPage> {
      const { signal: permissionSignal } = captureCurrentCandidates(state);
      return withAbortSignals(
        [request.signal, permissionSignal],
        async (signal): Promise<ColumnCandidatesPage> => {
          const preparation = state.native.ensure(request.sourceId, request.conditions, signal);
          if (preparation) {
            await preparation;
          }
          return createColumnCandidatesReader(
            state.page,
            state.runner,
            (value): ReturnType<typeof program.read> => program.read(value),
            state.compiled.limits,
            { ...state.config, slotSearch: state.slotSearch },
          )({ ...request, signal });
        },
      );
    },
    preparing(sourceId, conditions): boolean {
      return state.native.waiting(sourceId, conditions);
    },
    prepareInputs(sourceId, conditions): Promise<void> {
      return (
        state.native.ensure(sourceId, conditions, captureCurrentCandidates(state).signal) ??
        Promise.resolve()
      );
    },
    retryPreparation(sourceId, conditions): void {
      state.native.retry(sourceId, conditions);
    },
    initialSnapshots(request): Map<string, DataSnapshot> {
      return programInitialSnapshots(state, request);
    },
    captureQueries(
      conditions,
      views,
      raw,
      selections,
      pinnedViews,
    ): ReadonlyMap<string, EffectiveQuery> {
      return programCaptureQueries(state, {
        conditions,
        views,
        raw,
        selections,
        pinnedViews,
      });
    },
    read(input): AsyncGenerator<SourceUpdate> {
      return readSourceProgram(state, input);
    },
    dispose(): void {
      if (ownsCandidateSession) {
        state.candidateSession.dispose();
      }
      state.union.clear();
      state.slotSearch.clear();
      clearRecordJoinCache(state.runner);
      state.runner.dispose();
    },
  };
  return program;
}
