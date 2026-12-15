import { expect, it } from 'vitest';
import type { Page } from '@metriccanvas/page/internal';
import { parsePage } from '@metriccanvas/page';
import type { FieldValue, DataSnapshot } from '@metriccanvas/page/internal';
import document from '../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import {
  createSourceProgram,
  defaultSourceView,
  initialFilterValues,
  type ScreenProgress,
} from '../../src/runtime';
import { createPagedJoinPreview } from '../../../../apps/playground/fixtures/query-join-gateway';
import type { DataGateway } from '../../src';
import { createRejectionPreview } from '../../../../apps/playground/fixtures/rejection-details/gateway';
import { fixtureValue } from '../fixtures/required';
import type { DataGatewayResult } from '../../src/ports';

const turn = (): Promise<unknown> =>
  new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 0));
function fixture(): Page {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  return parsed.page;
}

it('publishes selected rows and each validated batch without completing the execution receipt', async (): Promise<void> => {
  const page = fixture();
  const source = page.dataSources['pjod-projects'].source;
  if (source.type !== 'pagedJoin' || !('batchSize' in source.pagination)) {
    throw Error('query page');
  }
  source.pagination.batchSize = 5;
  source.projection['contract-amount'].onMissing = 'zero';
  page.dataSources['pjod-projects'].fields['completion'] = {
    type: 'number',
    role: 'measure',
    nullable: true,
  };
  page.dataSources['pjod-projects'].compute = [
    {
      op: 'ratio',
      numerator: 'approval-count',
      denominator: 'contract-amount',
      output: 'completion',
      onZeroDenominator: 'zero',
    },
  ];
  let release: () => void = (): void => {};
  const held = new Promise<void>((resolve): void => {
    release = resolve;
  });
  const preview = createPagedJoinPreview();
  let batches = 0;
  const gateway: DataGateway = {
    async fetchData(query): Promise<DataGatewayResult> {
      if ('project-status' in query.fieldMappings) {
        batches++;
        if (batches === 2) {
          await held;
        }
      }
      return preview.dataGateway.fetchData(query);
    },
  };
  const program = createSourceProgram(page, { gateway });
  const progress: ScreenProgress[] = [];
  let finished = false;
  const task = (async (): Promise<DataSnapshot | undefined> => {
    let latest: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: ['pjod-projects'],
      conditions: initialFilterValues(page.filters ?? []),
      onProgress(_id, value): void {
        progress.push(value);
      },
    })) {
      if (update.sourceId === 'pjod-projects') {
        latest = update.snapshot;
      }
    }
    finished = true;
    return latest;
  })();
  await turn();
  expect(finished).toBe(false);
  expect(progress[0].snapshot.rows[0]['project-name']).toBe('测试项目1');
  expect(progress[0].snapshot.rows[0]['contract-amount']).toBeNull();
  expect(progress[0].snapshot.rows[0]['completion']).toBeNull();
  expect(fixtureValue(progress.at(-1)).snapshot.rows[0]['contract-amount']).toBe(1000);
  expect(fixtureValue(progress.at(-1)).snapshot.rows[5]['contract-amount']).toBeNull();
  release();
  const result = await task;
  expect(result?.status).toBe('ready');
  program.dispose();
});

it('keeps selected columns when a supplement fails; execution and complete reads still fail', async (): Promise<void> => {
  const page = fixture();
  const preview = createPagedJoinPreview(80, 'failure');
  const program = createSourceProgram(page, { gateway: preview.dataGateway });
  const progress: ScreenProgress[] = [];
  let result: DataSnapshot | undefined;
  const request = { roots: ['pjod-projects'], conditions: initialFilterValues(page.filters ?? []) };
  for await (const update of program.read({
    ...request,
    onProgress(_id, value): void {
      progress.push(value);
    },
  })) {
    if (update.sourceId === 'pjod-projects') {
      result = update.snapshot;
    }
  }
  expect(result?.status).toBe('error');
  expect(progress.at(-1)?.snapshot.rows[0]['project-name']).toBe('测试项目1');
  expect(progress.at(-1)?.snapshot.rows[0]['contract-amount']).toBeNull();
  await expect(
    (async (): Promise<void> => {
      for await (const _ of program.read({
        ...request,
        purpose: 'complete',
        onProgress(): never {
          throw Error('export must not publish display progress');
        },
      })) {
        void _;
      }
    })(),
  ).rejects.toThrow();
  program.dispose();
});

it('a supplemental sort selects the correct rows before publishing any display progress', async (): Promise<void> => {
  const page = fixture();
  const preview = createPagedJoinPreview();
  const progress: ScreenProgress[] = [];
  const program = createSourceProgram(page, { gateway: preview.dataGateway });
  const view = {
    ...defaultSourceView(page, 'pjod-projects'),
    sort: [{ field: 'contract-amount', direction: 'desc' as const }],
  };
  for await (const _ of program.read({
    roots: ['pjod-projects'],
    conditions: initialFilterValues(page.filters ?? []),
    views: new Map([['pjod-projects', view]]),
    onProgress(_id, value): void {
      progress.push(value);
    },
  })) {
    void _;
  }
  expect(progress[0].snapshot.rows[0]['project-id']).toBe('P000080');
  expect(progress[0].snapshot.rows[0]['contract-amount']).toBe(80000);
  expect(progress[0].snapshot.rows[0]['project-name']).toBeNull();
  expect(progress.at(-1)?.snapshot.rows.map((row): FieldValue => row['project-id'])).toEqual(
    progress[0].snapshot.rows.map((row): FieldValue => row['project-id']),
  );
  program.dispose();
});

it('a failed member does not hide another member that finishes later', async (): Promise<void> => {
  const page = fixture();
  const source = page.dataSources['pjod-projects'].source;
  if (source.type !== 'pagedJoin') {
    throw Error('join');
  }
  page.dataSources.third = structuredClone(page.dataSources['pjod-project-information']);
  const query = page.dataSources.third.source;
  if (query.type !== 'query') {
    throw Error('query');
  }
  fixtureValue(query.query.body).dsl_list[0].schema_id = 'THIRD_SYNTHETIC_MEMBER';
  source.members.c = { ...source.members.b, source: 'third' };
  source.projection.extra = { member: 'c', field: 'contract-amount' };
  page.dataSources['pjod-projects'].fields.extra = {
    type: 'number',
    role: 'measure',
    nullable: true,
  };
  let release: () => void = (): void => {};
  const held = new Promise<void>((resolve): void => {
    release = resolve;
  });
  const preview = createPagedJoinPreview();
  const gateway: DataGateway = {
    async fetchData(request, context): Promise<DataGatewayResult> {
      if (context?.dataSourceIds?.includes('pjod-project-information')) {
        throw Object.assign(new Error('synthetic failure'), { code: 'DQE_FORBIDDEN' });
      }
      if (context?.dataSourceIds?.includes('third')) {
        await held;
      }
      return preview.dataGateway.fetchData(request);
    },
  };
  const program = createSourceProgram(page, { gateway });
  const progress: ScreenProgress[] = [];
  const task = (async (): Promise<DataSnapshot | undefined> => {
    let latest: DataSnapshot | undefined;
    for await (const update of program.read({
      roots: ['pjod-projects'],
      conditions: initialFilterValues(page.filters ?? []),
      onProgress(_id, value): void {
        progress.push(value);
      },
    })) {
      if (update.sourceId === 'pjod-projects') {
        latest = update.snapshot;
      }
    }
    return latest;
  })();
  await turn();
  release();
  const result = await task;
  expect(result?.status).toBe('error');
  expect(progress.at(-1)?.snapshot.rows[0]).toMatchObject({
    'project-name': '测试项目1',
    'contract-amount': null,
    extra: 1000,
  });
  program.dispose();
});

it('record pages keep separate row identities when selected records share the same supplemental key', async (): Promise<void> => {
  const parsed = parsePage(document);
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const preview = createRejectionPreview({ rows: 30 });
  const program = createSourceProgram(parsed.page, { gateway: preview.dataGateway });
  const progress: ScreenProgress[] = [];
  for await (const _ of program.read({
    roots: ['rjod-rejection-overview'],
    conditions: initialFilterValues(parsed.page.filters ?? []),
    onProgress(_id, value): void {
      progress.push(value);
    },
  })) {
    void _;
  }
  const rows = progress[0].snapshot.rows;
  expect(rows).toHaveLength(10);
  expect(new Set(rows.map((row): FieldValue => row['record-id'])).size).toBe(10);
  expect(rows[0]['biz-owner-name']).toBeNull();
  expect(
    progress.at(-1)?.snapshot.rows.every((row): boolean => row['biz-owner-name'] !== null),
  ).toBe(true);
  program.dispose();
});
