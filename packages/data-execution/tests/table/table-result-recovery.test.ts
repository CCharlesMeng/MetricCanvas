import { describe, expect, it } from 'vitest';
import { parsePage } from '@metriccanvas/page';
import type { FieldValue, DataSnapshot, Page } from '@metriccanvas/page/internal';
import unionFixture from '../../../page/fixtures/contract-valid/paged-union-page.json';
import joinFixture from '../../../page/fixtures/contract-valid/paged-join-page.json';
import { createUnionPreview } from '../../../../apps/playground/fixtures/decision-opinion/union-gateway';
import { officeGateway } from '../fixtures/office-gateway';
import { createSourceProgram, defaultSourceView } from '../../src/runtime';
import type { DataGatewayResult, DataGateway } from '../../src/ports';

function parsed(value: unknown): Page {
  const result = parsePage(value);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return result.page;
}
async function read(
  page: Page,
  id: string,
  gateway: DataGateway,
  purpose: 'screen' | 'complete',
): Promise<DataSnapshot | undefined> {
  const program = createSourceProgram(page, { gateway });
  let result: DataSnapshot | undefined;
  try {
    for await (const update of program.read({
      roots: [id],
      conditions: new Map(),
      purpose,
      views: new Map([[id, { ...defaultSourceView(page, id), pageSize: 20 }]]),
    })) {
      result = update.snapshot;
    }
    return result;
  } finally {
    program.dispose();
  }
}

describe('composed table result recovery', (): void => {
  it('deduplicates across complete and screen batches before counting and paging', async (): Promise<void> => {
    const page = parsed(unionFixture);
    const base = createUnionPreview({ generatedCount: 1030 }).dataGateway;
    const program = createSourceProgram(page, {
      gateway: {
        async fetchData(query): Promise<DataGatewayResult> {
          const result = await base.fetchData(query);
          if ('commercial-localRowId' in query.fieldMappings) {
            const offset = query.pagination?.offset ?? 0;
            for (const [index, row] of result.rows.entries()) {
              if (offset + index === 0 || offset + index === 1000) {
                row['commercial-localRowId'] = 'SAME-IDENTITY';
              }
            }
          }
          return result;
        },
      },
    });
    let complete: DataSnapshot | undefined;
    let window: DataSnapshot | undefined;
    try {
      for await (const update of program.read({
        roots: ['opinions'],
        conditions: new Map(),
        purpose: 'complete',
      })) {
        complete = update.snapshot;
      }
      expect(complete).toMatchObject({
        status: 'ready',
        totalCount: 2067,
        warnings: expect.any(Array),
      });
      for await (const update of program.read({
        roots: ['opinions'],
        conditions: new Map(),
        views: new Map([
          ['opinions', { ...defaultSourceView(page, 'opinions'), pageIndex: 101, pageSize: 20 }],
        ]),
      })) {
        window = update.snapshot;
      }
      expect(window).toMatchObject({ status: 'ready', totalCount: 2067 });
      if (complete?.status === 'ready' && window?.status === 'ready') {
        expect(window.rows).toEqual(complete.rows.slice(2020, 2040));
      }
    } finally {
      program.dispose();
    }
  });
  it('does not persist a recovered initial and refreshes into a clean snapshot after data preparation', async (): Promise<void> => {
    const page = parsed(unionFixture);
    const normal = createUnionPreview({ generatedCount: 0 });
    const faulty = createUnionPreview({ generatedCount: 0, rowFailure: 'duplicate' });
    let healthy = false;
    const program = createSourceProgram(page, {
      gateway: {
        fetchData: (...args): Promise<DataGatewayResult> =>
          (healthy ? normal : faulty).dataGateway.fetchData(...args),
      },
    });
    const request = {
      roots: ['opinions'],
      conditions: new Map(),
      views: new Map([['opinions', defaultSourceView(page, 'opinions')]]),
    };
    try {
      for await (const update of program.read(request)) {
        expect(update.snapshot).toMatchObject({
          status: 'ready',
          totalCount: 7,
          warnings: expect.any(Array),
        });
        expect(update.initial).toBeUndefined();
      }
      healthy = true;
      for await (const update of program.read({ ...request, freshness: 'refresh' })) {
        expect(update.snapshot).toMatchObject({ status: 'ready', totalCount: 8 });
        expect('warnings' in update.snapshot && update.snapshot.warnings?.length).toBeFalsy();
        expect(update.initial).toBeDefined();
      }
    } finally {
      program.dispose();
    }
  });
  it('cancels recovery without publishing a successful partial result', async (): Promise<void> => {
    const page = parsed(unionFixture);
    const base = createUnionPreview({ generatedCount: 0, rowFailure: 'duplicate' }).dataGateway;
    const controller = new AbortController();
    const program = createSourceProgram(page, {
      gateway: {
        async fetchData(query, diagnostics, signal): Promise<DataGatewayResult> {
          if (query.resultPolicy === 'display') {
            controller.abort();
          }
          return base.fetchData(query, diagnostics, signal);
        },
      },
    });
    const pending = (async (): Promise<void> => {
      for await (const update of program.read({
        roots: ['opinions'],
        conditions: new Map(),
        signal: controller.signal,
      })) {
        expect(update.snapshot.status).not.toBe('ready');
      }
    })();
    try {
      await expect(pending).rejects.toBeDefined();
    } finally {
      program.dispose();
    }
  });
  for (const purpose of ['screen', 'complete'] as const) {
    it(`retains first duplicate union key and reports a warning for ${purpose}`, async (): Promise<void> => {
      const preview = createUnionPreview({ generatedCount: 0, rowFailure: 'duplicate' });
      const result = await read(parsed(unionFixture), 'opinions', preview.dataGateway, purpose);
      expect(result).toMatchObject({ status: 'ready', totalCount: 7, warnings: expect.any(Array) });
      if (result?.status === 'ready') {
        expect(new Set(result.rows.map((row): FieldValue => row.rowKey)).size).toBe(7);
      }
    });
    it(`fills missing cells and skips malformed union rows for ${purpose}`, async (): Promise<void> => {
      const base = createUnionPreview({ generatedCount: 0 }).dataGateway;
      const gateway: DataGateway = {
        async fetchData(query): Promise<DataGatewayResult> {
          const response = await base.fetchData(query);
          if ('contract-localRowId' in query.fieldMappings) {
            delete response.rows[0]['contract-approver'];
            response.rows[1] = null as never;
          }
          return response;
        },
      };
      const result = await read(parsed(unionFixture), 'opinions', gateway, purpose);
      expect(result).toMatchObject({ status: 'ready', totalCount: 7, warnings: expect.any(Array) });
      if (result?.status === 'ready') {
        expect(result.rows.some((row): boolean => row.approver === null)).toBe(true);
      }
    });
    it(`retains domain rows when join supplements contain duplicates or extra keys for ${purpose}`, async (): Promise<void> => {
      const base = officeGateway();
      const gateway: DataGateway = {
        async fetchData(query): Promise<DataGatewayResult> {
          const response = await base.fetchData(query);
          if ('bidding-amount' in query.fieldMappings) {
            response.rows.push(response.rows[0], {
              ...response.rows[0],
              'rep-office-code': 'OUTSIDE',
            });
            response.totalCount = response.rows.length;
          }
          return response;
        },
      };
      const result = await read(parsed(joinFixture), 'office-overview', gateway, purpose);
      expect(result).toMatchObject({ status: 'ready', totalCount: 8, warnings: expect.any(Array) });
    });
  }
});
