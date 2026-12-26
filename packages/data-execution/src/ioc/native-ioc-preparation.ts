import {
  conditionSourceIds,
  type EffectiveQuery,
  IOC_KEY_OFFICE_DIMENSION,
  IOC_REGION_FILTER_ID,
  nativeIocBindingTargets,
  nativeIocRuntimePage,
  type Page,
  type QueryDataSource,
  queryLeaves,
  selectQuery,
} from '@metriccanvas/page/internal';
import { createCandidateRequestPool } from '../candidates/candidate-session';
import type { FilterValues } from '../query/filter-values';
import { supportsMembershipCandidates } from '../candidates/membership-candidates';
import type {
  FilterCandidatesResult,
  FilterCandidate,
  FilterCandidatesRequest,
  RuntimeDataGateway,
} from '../ports';

interface MembershipBinding {
  target: 'boolean';
  queryField: string;
  whenTrue: string[];
}
function unavailable(): Error {
  return Object.assign(new Error('当前授权重点国代完整名单尚未就绪'), { code: 'DQE_CONFIG_ERROR' });
}
function validMember(candidate: FilterCandidate): boolean {
  return (
    !!candidate &&
    typeof candidate.value === 'string' &&
    candidate.value.length > 0 &&
    typeof candidate.label === 'string' &&
    candidate.parent === undefined &&
    candidate.level === undefined &&
    (candidate.disabled === undefined || typeof candidate.disabled === 'boolean')
  );
}
function memberNames(candidates: FilterCandidate[]): string[] {
  if (!Array.isArray(candidates) || candidates.length > 10000) {
    throw unavailable();
  }
  const seen = new Set<string>();
  const names: string[] = [];
  for (const candidate of candidates) {
    if (!validMember(candidate) || seen.has(candidate.value)) {
      throw unavailable();
    }
    seen.add(candidate.value);
    if (!candidate.disabled) {
      names.push(candidate.value);
    }
  }
  return names;
}
function executionCopy(
  page: Page,
  targets: Map<string, string[]>,
): { page: Page; bindings: Map<string, MembershipBinding[]> } {
  if (!targets.size) {
    return { page, bindings: new Map<string, MembershipBinding[]>() };
  }
  const dataSources = { ...page.dataSources };
  const bindings = new Map<string, MembershipBinding[]>();
  for (const [sourceId, ids] of targets) {
    const source = structuredClone(dataSources[sourceId]) as QueryDataSource;
    dataSources[sourceId] = source;
    for (const leaf of queryLeaves(source.source.query)) {
      for (const id of ids) {
        if (
          !leaf.filterBindings?.[IOC_REGION_FILTER_ID] ||
          Object.hasOwn(leaf.filterBindings, id)
        ) {
          continue;
        }
        const binding: MembershipBinding = {
          target: 'boolean',
          queryField: '代表处',
          whenTrue: [],
        };
        leaf.filterBindings[id] = binding;
        bindings.set(id, [...(bindings.get(id) ?? []), binding]);
      }
    }
  }
  return { page: { ...page, dataSources }, bindings };
}
interface NativeIocPreparation {
  page: Page;
  active: (sourceId: string, values: FilterValues) => boolean;
  waiting: (sourceId: string, values: FilterValues) => boolean;
  captured: (
    sourceId: string,
    values: FilterValues,
    query?: EffectiveQuery,
  ) => EffectiveQuery | undefined;
  retry: (sourceId: string, values: FilterValues) => void;
  ensure: (
    sourceId: string,
    values: FilterValues,
    signal: AbortSignal,
  ) => Promise<void> | undefined;
  reset: () => void;
  dispose: () => void;
}

interface NativeIocState {
  gateway: RuntimeDataGateway;
  hasMembershipCandidates: boolean;
  input: Page;
  targets: Map<string, string[]>;
  copy: { page: Page; bindings: Map<string, MembershipBinding[]> };
  ready: Set<string>;
  failures: Map<string, unknown>;
  membershipReads: ReturnType<typeof createCandidateRequestPool>;
}

function activeTargetsForSource(
  state: NativeIocState,
  sourceId: string,
  values: FilterValues,
): string[] {
  const ids = state.targets.get(sourceId) ?? [];
  const source = state.copy.page.dataSources[sourceId];
  if (source?.source.type !== 'query') {
    return [];
  }
  try {
    const query = selectQuery(source.source.query, values);
    return ids.filter((id): boolean | undefined =>
      state.copy.bindings.get(id)?.includes(query.filterBindings?.[id] as MembershipBinding),
    );
  } catch {
    return ids;
  }
}

function selectedMembershipIds(
  state: NativeIocState,
  sourceId: string,
  values: FilterValues,
): string[] {
  const ids = new Set(
    [...conditionSourceIds(state.input, sourceId)].flatMap((id): string[] =>
      activeTargetsForSource(state, id, values),
    ),
  );
  return [...ids].filter((id): boolean => {
    const value = values.get(id);
    return value?.type === 'boolean' && value.value;
  });
}

async function fetchMembershipCandidates(
  state: NativeIocState,
  request: FilterCandidatesRequest,
  signal: AbortSignal,
): Promise<Extract<FilterCandidatesResult, { kind: 'values' }>> {
  try {
    if (!state.hasMembershipCandidates || !state.gateway.fetchFilterCandidates) {
      throw unavailable();
    }
    const result = await state.gateway.fetchFilterCandidates(request, { signal });
    signal.throwIfAborted();
    if (result.kind !== 'values') {
      throw unavailable();
    }
    const names = memberNames(result.candidates);
    for (const binding of state.copy.bindings.get(request.filterId) ?? []) {
      binding.whenTrue = [...names];
    }
    state.ready.add(request.filterId);
    return result;
  } catch (cause) {
    if (!signal.aborted) {
      state.failures.set(request.filterId, cause);
    }
    throw cause;
  }
}

async function loadMembership(
  state: NativeIocState,
  id: string,
  signal: AbortSignal,
): Promise<void> {
  if (state.ready.has(id)) {
    return;
  }
  if (state.failures.has(id)) {
    throw state.failures.get(id);
  }
  const request = {
    filterId: id,
    dimension: IOC_KEY_OFFICE_DIMENSION,
    constraints: { dimensions: {}, times: {}, booleans: { [id]: true } },
  };
  await state.membershipReads.read(
    request,
    '',
    signal,
    (shared): ReturnType<typeof fetchMembershipCandidates> =>
      fetchMembershipCandidates(state, request, shared),
  );
}

/** The candidate session owns one execution copy; pending bindings never escape through snapshots. */
export function createNativeIocPreparation(
  page: Page,
  gateway: RuntimeDataGateway,
): NativeIocPreparation {
  const hasMembershipCandidates = supportsMembershipCandidates(gateway);
  const input = nativeIocRuntimePage(page, hasMembershipCandidates);
  const targets = nativeIocBindingTargets(input, hasMembershipCandidates);
  const copy = executionCopy(input, targets);
  const state: NativeIocState = {
    gateway,
    hasMembershipCandidates,
    input,
    targets,
    copy,
    ready: new Set<string>(),
    failures: new Map<string, unknown>(),
    membershipReads: createCandidateRequestPool(),
  };
  return {
    page: copy.page,
    active: (sourceId: string, values: FilterValues): boolean =>
      selectedMembershipIds(state, sourceId, values).length > 0,
    waiting: (sourceId: string, values: FilterValues): boolean =>
      selectedMembershipIds(state, sourceId, values).some((id): boolean => !state.ready.has(id)),
    captured: (
      sourceId: string,
      values: FilterValues,
      query?: EffectiveQuery,
    ): EffectiveQuery | undefined =>
      selectedMembershipIds(state, sourceId, values).length > 0 ? undefined : query,
    retry(sourceId: string, values: FilterValues): void {
      for (const id of selectedMembershipIds(state, sourceId, values)) {
        state.failures.delete(id);
      }
    },
    ensure(sourceId: string, values: FilterValues, signal: AbortSignal): Promise<void> | undefined {
      const ids = selectedMembershipIds(state, sourceId, values);
      if (ids.length === 0) {
        return undefined;
      }
      return Promise.all(ids.map((id): Promise<void> => loadMembership(state, id, signal))).then(
        (): void => {
          signal.throwIfAborted();
        },
      );
    },
    reset(): void {
      state.membershipReads.dispose();
      state.membershipReads = createCandidateRequestPool();
      state.ready.clear();
      state.failures.clear();
      for (const bindings of state.copy.bindings.values()) {
        for (const binding of bindings) {
          binding.whenTrue = [];
        }
      }
    },
    dispose(): void {
      state.membershipReads.dispose();
    },
  };
}
