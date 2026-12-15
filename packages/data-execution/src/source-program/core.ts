import type {
  DataSnapshot,
  EffectiveQuery,
  Page,
  TableQueryView,
  TabSelections,
} from '@metriccanvas/page/internal';
import { withAbortSignals } from '../abort-signals';
import { clearRecordJoinCache } from '../paged-join/records-reader';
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

/** All execution policies are owned here; adapters own publication and lifecycle. */
export function createCoreSourceProgram(_page: Page, config: CoreSourceProgramConfig) {
  const state = initializeProgramState(config);
  const ownsCandidateSession = config.ownsCandidateSession === true;
  const program = {
    prepareView(
      id: string,
      conditions: FilterValues,
      view: TableQueryView,
      field?: string,
      previous?: TableQueryView,
    ): TableQueryView {
      return prepareProgramView(state, {
        id,
        conditions,
        view,
        field,
        previous,
      });
    },
    async readColumnCandidates(request: ColumnCandidatesRead) {
      const { signal: permissionSignal } = captureCurrentCandidates(state);
      return withAbortSignals([request.signal, permissionSignal], async (signal) => {
        const preparation = state.native.ensure(request.sourceId, request.conditions, signal);
        if (preparation) {
          await preparation;
        }
        return createColumnCandidatesReader(
          state.page,
          state.runner,
          (value) => program.read(value),
          state.compiled.limits,
          { ...state.config, slotSearch: state.slotSearch },
        )({ ...request, signal });
      });
    },
    preparing(sourceId: string, conditions: FilterValues): boolean {
      return state.native.waiting(sourceId, conditions);
    },
    prepareInputs(sourceId: string, conditions: FilterValues): Promise<void> {
      return (
        state.native.ensure(sourceId, conditions, captureCurrentCandidates(state).signal) ??
        Promise.resolve()
      );
    },
    retryPreparation(sourceId: string, conditions: FilterValues): void {
      state.native.retry(sourceId, conditions);
    },
    initialSnapshots(
      request: Pick<SourceRead, 'roots' | 'conditions' | 'views' | 'pinnedViews' | 'selections'>,
    ): Map<string, DataSnapshot> {
      return programInitialSnapshots(state, request);
    },
    captureQueries(
      conditions: FilterValues,
      views: ReadonlyMap<string, TableQueryView>,
      raw: ReadonlyMap<string, DataSnapshot>,
      selections?: TabSelections,
      pinnedViews?: ReadonlyMap<string, TableQueryView>,
    ): ReadonlyMap<string, EffectiveQuery> {
      return programCaptureQueries(state, {
        conditions,
        views,
        raw,
        selections,
        pinnedViews,
      });
    },
    read(input: SourceRead): AsyncGenerator<SourceUpdate> {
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

export type SourceProgram = ReturnType<typeof createCoreSourceProgram>;
