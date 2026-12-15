import { expect, it, vi } from 'vitest';
import { createDqeGateway } from '../../src/dqe/dqe';
import type { FilterCandidatesRequest } from '../../src/ports';
const request: FilterCandidatesRequest = {
  filterId: 'region',
  dimension: 'region-dept-code',
  level: 'region-dept',
  constraints: { dimensions: {}, times: {} },
};
it('loads real HTTP candidates with declared levels and forwards the same endpoint, auth and predicates', async (): Promise<void> => {
  const fetchImpl = vi.fn(
    async (): Promise<Response> =>
      Response.json({
        retCode: 'CBC.0000',
        results: [
          {
            code: 'SUCCESS',
            data: [{ 'region-dept-code': 'REAL-DEPT', 'region-dept-code__label': '真实地区部' }],
            total_count: 1,
          },
        ],
      }),
  );
  const gateway = createDqeGateway({
    endpoint: 'https://intranet.invalid/execute',
    headers: { 'x-integration-test': 'candidate' },
    credentials: 'include',
    fetchImpl,
  });
  const controller = new AbortController();
  expect(await gateway.fetchFilterCandidates(request, { signal: controller.signal })).toEqual({
    kind: 'values',
    candidates: [{ value: 'REAL-DEPT', label: '真实地区部', level: 'region-dept' }],
  });
  expect(fetchImpl.mock.calls[0]).toMatchObject([
    'https://intranet.invalid/execute',
    {
      headers: expect.objectContaining({ 'x-integration-test': 'candidate' }),
      credentials: 'include',
    },
  ]);
});
it('does not drop unsupported time/boolean dependencies or broaden an empty dimension intersection', async (): Promise<void> => {
  const fetchImpl = vi.fn(async (): Promise<never> => {
    throw Error('must not send');
  });
  const gateway = createDqeGateway({ fetchImpl });
  const signal = new AbortController().signal;
  expect(
    await gateway.fetchFilterCandidates(
      {
        ...request,
        constraints: { dimensions: {}, times: { month: { from: '2026-10', to: '2026-10' } } },
      },
      { signal },
    ),
  ).toEqual({ kind: 'unavailable' });
  expect(
    await gateway.fetchFilterCandidates(
      { ...request, constraints: { dimensions: {}, times: {}, booleans: { key: false } } },
      { signal },
    ),
  ).toEqual({ kind: 'unavailable' });
  expect(
    await gateway.fetchFilterCandidates(
      { ...request, constraints: { dimensions: { parent: [] }, times: {} } },
      { signal },
    ),
  ).toEqual({ kind: 'values', candidates: [] });
  const controller = new AbortController();
  controller.abort();
  await expect(
    gateway.fetchFilterCandidates(request, { signal: controller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('forwards opt-in localeHeader on DQE data and candidate requests without adding headers by default', async (): Promise<void> => {
  const fetchImpl = vi.fn<typeof fetch>(
    async (): Promise<Response> =>
      Response.json({
        retCode: 'CBC.0000',
        results: [
          {
            code: 'SUCCESS',
            data: [{ 'region-dept-code': 'R1', 'region-dept-code__label': 'East' }],
            total_count: 1,
          },
        ],
      }),
  );
  const defaultGateway = createDqeGateway({
    endpoint: 'https://intranet.invalid/execute',
    fetchImpl,
  });
  await defaultGateway.fetchFilterCandidates(
    { ...request, locale: 'en-US' },
    { signal: new AbortController().signal },
  );
  const defaultHeaders = (fetchImpl.mock.calls[0]?.[1]?.headers ?? {}) as Record<string, string>;
  expect(defaultHeaders).not.toHaveProperty('lang');
  expect(defaultHeaders).not.toHaveProperty('Accept-Language');

  const stringHeaderGateway = createDqeGateway({
    endpoint: 'https://intranet.invalid/execute',
    localeHeader: 'lang',
    fetchImpl,
  });
  await stringHeaderGateway.fetchFilterCandidates(
    { ...request, locale: 'en-US' },
    { signal: new AbortController().signal },
  );
  expect(fetchImpl.mock.calls[1]?.[1]?.headers).toMatchObject({ lang: 'en-US' });

  const fnHeaderGateway = createDqeGateway({
    endpoint: 'https://intranet.invalid/execute',
    localeHeader: (locale): { 'x-lang': string } => ({
      'x-lang': locale === 'en-US' ? 'en' : 'zh',
    }),
    fetchImpl,
  });
  await fnHeaderGateway.fetchDimensionValues('region-dept-code', {
    signal: new AbortController().signal,
    locale: 'en-US',
  });
  expect(fetchImpl.mock.calls[2]?.[1]?.headers).toMatchObject({ 'x-lang': 'en' });
});
