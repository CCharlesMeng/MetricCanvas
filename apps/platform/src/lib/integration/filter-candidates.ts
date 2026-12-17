import { withAbortSignals } from '@metriccanvas/engine';
import type { FilterCandidatesGateway } from '@metriccanvas/engine';
import type { createPlatformSession } from './session';

function isFilterCandidatesGateway(value: unknown): value is FilterCandidatesGateway {
  if (!value || typeof value !== 'object') {
    return false;
  }
  return 'fetchFilterCandidates' in value && typeof value.fetchFilterCandidates === 'function';
}

/** Trusted Adapter stays outside Page JSON; every receipt shares platform session lifetime. */
export function platformFilterCandidates(
  input: unknown,
  session: ReturnType<typeof createPlatformSession>,
): FilterCandidatesGateway | undefined {
  if (input === undefined) {
    return undefined;
  }
  if (!isFilterCandidatesGateway(input)) {
    throw Error('filterCandidates必须实现fetchFilterCandidates');
  }
  const gateway = input;
  return {
    async fetchFilterCandidates(
      request,
      { signal },
    ): ReturnType<FilterCandidatesGateway['fetchFilterCandidates']> {
      if (!session.readConfig()) {
        throw Error('平台会话不可用');
      }
      return withAbortSignals(
        [signal, session.signal],
        async (combined): ReturnType<FilterCandidatesGateway['fetchFilterCandidates']> => {
          combined.throwIfAborted();
          const result = await gateway.fetchFilterCandidates(request, { signal: combined });
          if (!session.readConfig()) {
            throw Error('平台会话已失效');
          }
          combined.throwIfAborted();
          return result;
        },
      );
    },
  };
}
