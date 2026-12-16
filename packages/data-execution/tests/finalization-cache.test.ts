import { afterEach, expect, it, vi } from 'vitest';
import {
  identifyFinalizationCache,
  invalidateFinalizationCache,
} from '../src/finalization/finalization-cache';
import { deferred, fixtureValue } from './fixtures/required';
import type { FilterDeclaration } from '@metriccanvas/page/internal';
import {
  resolveFinalizationDates,
  type FinalizationSourceDefinition,
} from '../src/finalization/finalization';
import type { RuntimeDataGateway, DataGatewayResult } from '../src/ports';
import { createAuthRequiredGateway } from '../../engine/runtime-ui/src/auth-required';

const source: FinalizationSourceDefinition = {
  body: { dsl_list: [{ output_dims: ['名称', '日期'], filter: {} }] },
  nameField: '名称',
  dateField: '日期',
};
const result: DataGatewayResult = {
  rows: [
    { name: '经营数据', date: '2026-04-18' },
    { name: '合同数据', date: '2026-03-18' },
  ],
  totalCount: 2,
};
const now = new Date(2026, 10, 14, 12);
function page(
  id = 'first',
  name = '经营数据',
  schemaVersion = '6.120',
): { id: string; schemaVersion: string; filters: FilterDeclaration[] } {
  const filters: FilterDeclaration[] = [
    { id: 'mtime', type: 'timePoint', granularity: 'date', default: { finalizationName: name } },
  ];
  return { id, schemaVersion, filters };
}
function gateway(): RuntimeDataGateway {
  return {
    finalizationSource: structuredClone(source),
    fetchData: vi.fn(async (): Promise<DataGatewayResult> => structuredClone(result)),
  };
}
afterEach((): void => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('shares completed results across page names until the local day changes', async (): Promise<void> => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  const base = gateway();
  expect((await resolveFinalizationDates(page(), base, now)).get('经营数据')).toBe('2026-04-18');
  expect(
    (await resolveFinalizationDates(page('second', '合同数据'), base, now)).get('合同数据'),
  ).toBe('2026-03-18');
  expect(base.fetchData).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date(2026, 10, 14, 23, 59));
  await resolveFinalizationDates(page(), base, now);
  expect(base.fetchData).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date(2026, 10, 15));
  await resolveFinalizationDates(page(), base, now);
  expect(base.fetchData).toHaveBeenCalledTimes(2);
});
it('does not merge simultaneous page misses; cancelling one page leaves the other independent', async (): Promise<void> => {
  const first = deferred<DataGatewayResult>();
  const second = deferred<DataGatewayResult>();
  const base = gateway();
  const controller = new AbortController();
  base.fetchData = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  const abandoned = resolveFinalizationDates(page(), base, now, controller.signal);
  const live = resolveFinalizationDates(page('second'), base, now);
  expect(base.fetchData).toHaveBeenCalledTimes(2);
  const rejection = expect(abandoned).rejects.toThrow('page disposed');
  controller.abort(new Error('page disposed'));
  await rejection;
  second.resolve(result);
  expect((await live).get('经营数据')).toBe('2026-04-18');
  first.resolve({ rows: [{ name: '经营数据', date: '2026-01-01' }], totalCount: 1 });
  await Promise.resolve();
  expect((await resolveFinalizationDates(page('third'), base, now)).get('经营数据')).toBe(
    '2026-04-18',
  );
  expect(base.fetchData).toHaveBeenCalledTimes(2);
});
it('does not cache failed lookups or the current-date fallback', async (): Promise<void> => {
  const base = gateway();
  base.fetchData = vi.fn().mockRejectedValueOnce(new Error('transport')).mockResolvedValue(result);
  expect((await resolveFinalizationDates(page(), base, now)).get('经营数据')).toBe('2026-11-14');
  expect((await resolveFinalizationDates(page(), base, now)).get('经营数据')).toBe('2026-04-18');
  expect(base.fetchData).toHaveBeenCalledTimes(2);
});
it('does not cache partial or malformed tables, or a missing business name', async (): Promise<void> => {
  for (const response of [
    { rows: result.rows, totalCount: 3 },
    { rows: [...result.rows, { name: '其他数据', date: 'invalid' }], totalCount: 3 },
    { rows: [], totalCount: 0 },
  ]) {
    const malformedGateway = gateway();
    malformedGateway.fetchData = vi.fn().mockResolvedValue(response);
    await resolveFinalizationDates(page(), malformedGateway, now);
    await resolveFinalizationDates(page(), malformedGateway, now);
    expect(malformedGateway.fetchData).toHaveBeenCalledTimes(2);
  }
  const base = gateway();
  await resolveFinalizationDates(page(), base, now);
  await resolveFinalizationDates(page('missing', '未提供的定稿名称'), base, now);
  expect(base.fetchData).toHaveBeenCalledTimes(2);
});
it('separates gateway sessions and reloads after source configuration changes', async (): Promise<void> => {
  const first = gateway();
  const second = gateway();
  await resolveFinalizationDates(page(), first, now);
  await resolveFinalizationDates(page(), second, now);
  expect(first.fetchData).toHaveBeenCalledTimes(1);
  expect(second.fetchData).toHaveBeenCalledTimes(1);
  fixtureValue(first.finalizationSource).nameField = '新的名称字段';
  await resolveFinalizationDates(page(), first, now);
  expect(first.fetchData).toHaveBeenCalledTimes(2);
});
it('reuses the one session cache through new page wrappers and invalidates it on authentication failure', async (): Promise<void> => {
  const base = gateway();
  const first = createAuthRequiredGateway(base, (): void => {});
  await resolveFinalizationDates(page(), first.gateway, now);
  first.dispose();
  const second = createAuthRequiredGateway(base, (): void => {});
  await resolveFinalizationDates(page('second'), second.gateway, now);
  expect(base.fetchData).toHaveBeenCalledTimes(1);
  vi.mocked(base.fetchData).mockRejectedValueOnce(
    Object.assign(new Error('authentication'), { detail: { status: 419 } }),
  );
  await expect(
    second.gateway.fetchData({
      language: 'dqe',
      body: source.body,
      fieldMappings: {},
      filterValues: [],
    }),
  ).rejects.toHaveProperty('detail.status', 419);
  await resolveFinalizationDates(page('third'), second.gateway, now);
  expect(base.fetchData).toHaveBeenCalledTimes(3);
  second.dispose();
});
it('discards an in-flight cache write after session invalidation', async (): Promise<void> => {
  const receipt = deferred<DataGatewayResult>();
  const base = gateway();
  const session = createAuthRequiredGateway(base, (): void => {});
  base.fetchData = vi
    .fn()
    .mockReturnValueOnce(receipt.promise)
    .mockRejectedValueOnce(Object.assign(new Error('authentication'), { detail: { status: 419 } }))
    .mockResolvedValue(result);
  const pending = resolveFinalizationDates(page(), session.gateway, now);
  await Promise.resolve();
  await expect(
    session.gateway.fetchData({
      language: 'dqe',
      body: source.body,
      fieldMappings: {},
      filterValues: [],
    }),
  ).rejects.toHaveProperty('detail.status', 419);
  receipt.resolve(result);
  await pending;
  await resolveFinalizationDates(page('second'), session.gateway, now);
  expect(base.fetchData).toHaveBeenCalledTimes(3);
  session.dispose();
});
it('keeps older pages on their original uncached path', async (): Promise<void> => {
  const base = gateway();
  await resolveFinalizationDates(page('first', '经营数据', '6.119'), base, now);
  await resolveFinalizationDates(page('second', '经营数据', '6.119'), base, now);
  expect(base.fetchData).toHaveBeenCalledTimes(2);
});

function installBrowserCache(): Map<string, string> {
  const records = new Map<string, string>();
  const localStorage = {
    getItem: (key: string): string | null => records.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      records.set(key, value);
    },
    removeItem: (key: string): void => {
      records.delete(key);
    },
  };
  vi.stubGlobal('window', { localStorage });
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return records;
}

function identifiedGateway(identity = 'synthetic-identity'): RuntimeDataGateway {
  const base = gateway();
  identifyFinalizationCache(base, (): string[] => [identity]);
  return base;
}

it('shares stored dates only for the same identity and day and removes invalidated records', async (): Promise<void> => {
  const records = installBrowserCache();
  const original = identifiedGateway();
  await resolveFinalizationDates(page(), original, now);
  expect(records.size).toBe(1);
  expect([...records.keys()][0]).not.toContain('synthetic-identity');
  const same = identifiedGateway();
  expect((await resolveFinalizationDates(page(), same, now)).get('经营数据')).toBe('2026-04-18');
  expect(same.fetchData).not.toHaveBeenCalled();

  const other = identifiedGateway('other');
  await resolveFinalizationDates(page(), other, now);
  expect(other.fetchData).toHaveBeenCalledTimes(1);
  expect(records.size).toBe(2);
  invalidateFinalizationCache(same);
  expect(records.size).toBe(1);
  await resolveFinalizationDates(page(), original, now);
  expect(original.fetchData).toHaveBeenCalledTimes(2);

  vi.setSystemTime(new Date(2026, 10, 15));
  await resolveFinalizationDates(page(), other, now);
  expect(other.fetchData).toHaveBeenCalledTimes(2);
});

it.each([
  { dates: null },
  { dates: [] },
  { dates: [null] },
  { dates: [['经营数据']] },
  { dates: [[42, '2026-04-01']] },
  { dates: [['  ', '2026-04-01']] },
  { dates: [['经营数据', '2026-02-31']] },
  {
    dates: [
      ['经营数据', '2026-04-01'],
      ['经营数据', '2026-04-02'],
    ],
  },
])(
  'reloads malformed stored dates without publishing a partial record %#',
  async ({ dates }): Promise<void> => {
    const records = installBrowserCache();
    const base = identifiedGateway();
    await resolveFinalizationDates(page(), base, now);
    const [key] = records.keys();
    records.set(key, JSON.stringify({ day: '2026-11-14', dates }));
    expect((await resolveFinalizationDates(page(), base, now)).get('经营数据')).toBe('2026-04-18');
    expect(base.fetchData).toHaveBeenCalledTimes(2);
  },
);

it('uses the in-memory cache when the browser denies persistent storage', async (): Promise<void> => {
  vi.stubGlobal('window', {
    get localStorage(): never {
      throw new Error('storage denied');
    },
  });
  const base = identifiedGateway();
  await resolveFinalizationDates(page(), base, now);
  expect((await resolveFinalizationDates(page(), base, now)).get('经营数据')).toBe('2026-04-18');
  expect(base.fetchData).toHaveBeenCalledTimes(1);
});
