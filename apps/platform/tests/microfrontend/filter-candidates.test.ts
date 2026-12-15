import type { FilterCandidatesGateway } from '@metriccanvas/engine';
import { expect, it, vi } from 'vitest';
import { createPlatformSession } from '../../src/lib/integration/session';
import { platformFilterCandidates } from '../../src/lib/integration/filter-candidates';
import { requireFixtureValue } from '../support/require-fixture-value';
const config = {
  operatorId: 'a',
  workspaceId: 'w',
  dqeEndpoint: 'https://example.com/dqe',
  pageMetadataBaseUrl: 'https://example.com/pages',
  authToken: 'token',
};
const request = {
  filterId: 'model',
  dimension: 'model',
  constraints: { dimensions: {}, times: {} },
};
it('rejects malformed ports and forwards the canonical request', async (): Promise<void> => {
  const session = createPlatformSession({
    readConfig: (): {
      operatorId: string;
      workspaceId: string;
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
    } => config,
  });
  expect((): FilterCandidatesGateway | undefined =>
    platformFilterCandidates({}, session),
  ).toThrow();
  const fetchFilterCandidates = vi.fn(
    async (): Promise<{ kind: 'unconfigured' }> => ({ kind: 'unconfigured' as const }),
  );
  await requireFixtureValue(
    platformFilterCandidates({ fetchFilterCandidates }, session),
    '维度候选网关',
  ).fetchFilterCandidates(request, { signal: new AbortController().signal });
  expect(fetchFilterCandidates.mock.calls).toHaveLength(1);
  session.destroy();
});
it('cancels and rejects a late receipt after identity invalidation', async (): Promise<void> => {
  let current = config;
  const session = createPlatformSession({
    readConfig: (): {
      operatorId: string;
      workspaceId: string;
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
    } => current,
  });
  let release!: (value: { kind: 'unconfigured' }) => void;
  let signal: AbortSignal | undefined;
  const pending = requireFixtureValue(
    platformFilterCandidates(
      {
        fetchFilterCandidates: (
          _request: unknown,
          options: { signal: AbortSignal },
        ): Promise<unknown> => {
          signal = options.signal;
          return new Promise((resolve): ((value: unknown) => void) => (release = resolve));
        },
      },
      session,
    ),
    '维度候选网关',
  ).fetchFilterCandidates(request, { signal: new AbortController().signal });
  current = { ...config, operatorId: 'b' };
  session.readConfig();
  expect(signal?.aborted).toBe(true);
  release({ kind: 'unconfigured' });
  await expect(pending).rejects.toThrow('失效');
  session.destroy();
});
