import {
  IOC_GLOBAL_REGION_VALUE,
  isIocGlobalRegionValue,
  isIocRegionFilterId,
} from '@metriccanvas/page/internal';
import { dimensionOnlyCandidates } from '../candidates/membership-candidates';
import type {
  FilterCandidatesResult,
  DimensionValuesGateway,
  FilterCandidate,
  FilterCandidatesGateway,
} from '../ports';

/** Reuse the real dimension query; never fabricate cross-level parent relationships. */
export function dimensionFilterCandidates(
  fetch: DimensionValuesGateway['fetchDimensionValues'],
): FilterCandidatesGateway['fetchFilterCandidates'] {
  return dimensionOnlyCandidates(async (request, { signal }): Promise<FilterCandidatesResult> => {
    if (
      request.calendarWindow != null ||
      Object.keys(request.constraints.times).length > 0 ||
      Object.keys(request.constraints.booleans ?? {}).length > 0
    ) {
      return { kind: 'unavailable' };
    }
    signal.throwIfAborted();
    if (Object.values(request.constraints.dimensions).some((values): boolean => !values.length)) {
      return { kind: 'values', candidates: [] };
    }
    const result = await fetch(request.dimension, {
      signal,
      constraints: request.constraints.dimensions,
      ...(request.locale ? { locale: request.locale } : {}),
    });
    signal.throwIfAborted();
    if (result.kind !== 'values') {
      return result;
    }
    const candidates: FilterCandidate[] = result.candidates.map(
      (candidate): FilterCandidate => ({
        ...candidate,
        value:
          isIocRegionFilterId(request.filterId) && isIocGlobalRegionValue(candidate.label)
            ? IOC_GLOBAL_REGION_VALUE
            : candidate.value,
        ...(request.level ? { level: request.level } : {}),
        ...(request.level && candidate.parentValue
          ? { parent: { level: request.level, value: candidate.parentValue } }
          : {}),
      }),
    );
    return { kind: 'values', candidates };
  });
}
