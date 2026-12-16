import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import { withOperationMapRegion } from '../src/ioc/operation-map-region';
import { createSourceProgram } from '../src/source-program/session';
import { initialFilterValues } from '../src/query/filter-values';
import type { RuntimeDataGateway, FilterCandidatesRequest } from '../src/ports';
import { candidateReader, fixtureValue } from './fixtures/required';

interface RegionList {
  kind: 'values';
  candidates: Array<
    | { level: string; value: string; label: string; parent?: undefined }
    | { level: string; value: string; label: string; parent: { level: string; value: string } }
  >;
}

const request: FilterCandidatesRequest = {
  filterId: 'region',
  dimension: 'rep-office-code',
  level: 'office',
  constraints: { dimensions: {}, times: {} },
};
const nodes = [
  { level: 'geo', value: 'WORLD', label: '全球' },
  {
    level: 'region-dept',
    value: '华东地区部',
    label: '华东地区部',
    parent: { level: 'geo', value: 'WORLD' },
  },
  {
    level: 'office',
    value: '上海代表处',
    label: '上海代表处',
    parent: { level: 'region-dept', value: '华东地区部' },
  },
];
const base: RuntimeDataGateway = {
  async fetchData(): Promise<{ rows: never[] }> {
    return { rows: [] };
  },
};
describe('application-installed Operation Map Region', (): void => {
  it('routes standard Region, normalizes global parent references and leaves input untouched', async (): Promise<void> => {
    const received: FilterCandidatesRequest[] = [];
    const gateway = withOperationMapRegion(base, {
      async fetchRegionCandidates(r): Promise<RegionList> {
        received.push(r);
        return { kind: 'values', candidates: nodes };
      },
    });
    const result = await candidateReader(gateway)(request, {
      signal: new AbortController().signal,
    });
    expect(received).toEqual([request]);
    expect(result).toMatchObject({
      kind: 'values',
      candidates: [{ value: '全球' }, { parent: { value: '全球' } }, { value: '上海代表处' }],
    });
    expect(nodes[0].value).toBe('WORLD');
  });
  it('delegates other candidates and preserves query capability', async (): Promise<void> => {
    const calls: string[] = [];
    const source: RuntimeDataGateway = {
      ...base,
      async fetchFilterCandidates(r): Promise<{ kind: 'denied' }> {
        calls.push(r.filterId);
        return { kind: 'denied' };
      },
    };
    const gateway = withOperationMapRegion(source, {
      async fetchRegionCandidates(): Promise<never> {
        throw Error('unexpected Region request');
      },
    });
    expect(gateway.fetchData).toBe(source.fetchData);
    expect(
      await candidateReader(gateway)(
        { ...request, filterId: 'customer' },
        { signal: new AbortController().signal },
      ),
    ).toEqual({ kind: 'denied' });
    expect(calls).toEqual(['customer']);
  });
  it.each(['denied', 'unconfigured', 'unavailable'] as const)(
    'preserves %s without fallback',
    async (kind): Promise<void> => {
      const gateway = withOperationMapRegion(base, {
        async fetchRegionCandidates(): Promise<{
          kind: 'unavailable' | 'denied' | 'unconfigured';
        }> {
          return { kind };
        },
      });
      expect(
        await candidateReader(gateway)(request, { signal: new AbortController().signal }),
      ).toEqual({ kind });
    },
  );
  it('rejects an aborted request before and after awaiting the host', async (): Promise<void> => {
    const controller = new AbortController();
    let calls = 0;
    const gateway = withOperationMapRegion(base, {
      async fetchRegionCandidates(): Promise<{ kind: 'values'; candidates: never[] }> {
        calls++;
        controller.abort();
        return { kind: 'values', candidates: [] };
      },
    });
    await expect(
      candidateReader(gateway)(request, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
    await expect(
      candidateReader(gateway)(request, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls).toBe(1);
  });
  it('feeds implicit Region through the real source program and existing Chinese binding', async (): Promise<void> => {
    const source: unknown = JSON.parse(
      readFileSync('packages/page/fixtures/contract-valid/ioc-header-controls.json', 'utf8'),
    );
    const parsed = parsePage(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    const queries: unknown[] = [];
    const gateway = withOperationMapRegion(
      {
        async fetchData(
          query,
        ): Promise<{ rows: Array<{ region: string; amount: number }>; totalCount: number }> {
          queries.push(query.filterValues);
          return { rows: [{ region: '上海代表处', amount: 100 }], totalCount: 1 };
        },
      },
      {
        async fetchRegionCandidates(): Promise<RegionList> {
          return { kind: 'values', candidates: nodes };
        },
      },
    );
    const filters = initialFilterValues(
      fixtureValue(parsed.page.filters),
      new Date('2026-11-05T00:00:00Z'),
    );
    filters.set('region', {
      type: 'dimension',
      dimension: 'rep-office-code',
      level: 'office',
      values: ['上海代表处'],
    });
    const program = createSourceProgram(parsed.page, { gateway });
    const updates = [];
    for await (const update of program.read({
      roots: ['scope'],
      conditions: filters,
      purpose: 'screen',
    })) {
      updates.push(update);
    }
    expect(updates.at(-1)?.snapshot).toMatchObject({
      status: 'ready',
      rows: [{ region: '上海代表处', amount: 100 }],
    });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toContainEqual({
      target: 'dimension',
      queryField: '代表处',
      values: ['上海代表处'],
    });
    program.dispose();
  });
});
