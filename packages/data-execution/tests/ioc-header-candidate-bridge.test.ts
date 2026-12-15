import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { officePage } from './fixtures/ioc-page';
import { type DqeFilterBinding, iocHeaderDeclaration } from '@metriccanvas/page/internal';
import { fixtureDocument, fixtureValue } from './fixtures/required';
import { parsePage } from '@metriccanvas/page';
import { queryLeaves, type QueryDataSource, type DataSnapshot } from '@metriccanvas/page/internal';
import { pageFilesById } from '../../../tools/scripts/page-files.mjs';
import { prepareIocHeaderFilters } from '../../embed/examples/ioc-header-candidate-bridge';
import { createKeyOfficePriorityGateway } from '../../../apps/playground/fixtures/key-office-filter/gateway';
import { composeEffectiveQuery, executeQuery } from '../src/query/effective-query';
import type { RuntimeDataGateway } from '../src/ports';
import type { FilterValue } from '../src/query/filter-values';
import { createDqeGateway } from '../src/dqe/dqe';
import { createQueryRunner } from '../src/query-runner';
import { createSourceProgram } from '../src/source-program/session';

const options = (): { signal: AbortSignal } => ({ signal: new AbortController().signal });
describe.each(['key-office', 'key-national-only', 'key-rep-only'])(
  'IOC upstream-format-independent candidate bridge: %s',
  (filterId): void => {
    const raw = officePage(filterId);
    it('never reuses old Region initial rows or seeded export snapshots when membership is active', async (): Promise<void> => {
      const input = structuredClone(raw);
      input.filters[1].default = true;
      input.dataSources.offices.source.initial = {
        capturedAt: '2026-11-04T00:00:00Z',
        rows: [{ 代表处: '南京代表处', 金额: 999, 客户级别: '卓越' }],
        totalCount: 1,
      };
      const gateway = createKeyOfficePriorityGateway();
      const prepared = await prepareIocHeaderFilters(input, gateway, options());
      const parsed = parsePage(prepared);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const page = parsed.page;
      const conditions = new Map<string, FilterValue>([
        [filterId, { type: 'boolean', value: true }],
      ]);
      const program = createSourceProgram(page, { gateway });
      expect(program.initialSnapshots({ roots: ['offices'], conditions }).get('offices')).toEqual({
        status: 'loading',
      });
      const seeds = new Map<string, DataSnapshot>([
        [
          'offices',
          {
            status: 'ready',
            rows: [{ office: '南京代表处', amount: 999, customer: '卓越' }],
            totalCount: 1,
          },
        ],
      ]);
      for (const purpose of ['screen', 'complete'] as const) {
        for await (const update of program.read({
          roots: ['offices'],
          conditions,
          seeds,
          purpose,
          useInitial: true,
        })) {
          expect(update.snapshot).toMatchObject({
            status: 'ready',
            rows: [{ office: '上海代表处' }, { office: '深圳代表处' }],
          });
        }
      }
      program.dispose();
    });
    it('requests the complete authorized office membership without Region and binds Chinese names', async (): Promise<void> => {
      const original = structuredClone(raw);
      const requests: unknown[] = [];
      const gateway = createKeyOfficePriorityGateway((kind, request): void => {
        if (kind === 'candidates') {
          requests.push(request);
        }
      });
      const page = await prepareIocHeaderFilters(raw, gateway, options());
      expect(requests).toEqual([
        {
          filterId,
          dimension: 'rep-office-name',
          constraints: { dimensions: {}, times: {}, booleans: { [filterId]: true } },
        },
      ]);
      const source = page.dataSources.offices as QueryDataSource;
      expect(fixtureValue(source.source.query.filterBindings)[filterId]).toEqual({
        target: 'boolean',
        queryField: '代表处',
        whenTrue: ['上海代表处', '深圳代表处'],
      });
      expect(raw).toEqual(original);
      expect(parsePage(page).ok).toBe(true);
    });
    it('accepts the current first-section IOC header envelope', async (): Promise<void> => {
      const document = structuredClone(raw);
      expect(document.sections[0].components[0].type).toBe('iocHeader');
      const page = await prepareIocHeaderFilters(
        document,
        createKeyOfficePriorityGateway(),
        options(),
      );
      expect(parsePage(page).ok).toBe(true);
      expect(
        fixtureValue((page.dataSources.offices as QueryDataSource).source.query.filterBindings)[
          filterId
        ],
      ).toMatchObject({ queryField: '代表处', whenTrue: ['上海代表处', '深圳代表处'] });
    });
    it('keeps the legacy root header readable while intersecting its explicit Region override', async (): Promise<void> => {
      const document = structuredClone(raw);
      const header = document.sections[0].components.shift();
      if (header?.type !== 'iocHeader') {
        throw Error('缺少 IOC 页头');
      }
      document.iocHeader = header.props;
      document.schemaVersion = '6.84';
      document.filters[1].overridesFilters = ['region'];
      const gateway = createKeyOfficePriorityGateway();
      const prepared = await prepareIocHeaderFilters(document, gateway, options());
      const parsed = parsePage(prepared);
      if (!parsed.ok) {
        throw Error(JSON.stringify(parsed.errors));
      }
      const page = parsed.page;
      const conditions = new Map<string, FilterValue>([
        [filterId, { type: 'boolean', value: true }],
        [
          'region',
          { type: 'dimension', dimension: 'demo_office', level: 'office', values: ['南京代表处'] },
        ],
      ]);
      const query = composeEffectiveQuery(
        { page, filters: page.filters, dataSource: page.dataSources.offices as QueryDataSource },
        conditions,
        0,
        [],
        {},
      );
      expect(await executeQuery(query, gateway, {})).toEqual({ status: 'empty', totalCount: 0 });
    });
    it.each(['denied', 'unavailable', 'unconfigured'] as const)(
      'blocks %s membership before page initialization',
      async (kind): Promise<void> => {
        const gateway: RuntimeDataGateway = {
          async fetchData(): Promise<{ rows: never[] }> {
            return { rows: [] };
          },
          async fetchFilterCandidates(): Promise<{
            kind: 'unavailable' | 'denied' | 'unconfigured';
          }> {
            return { kind };
          },
        };
        await expect(prepareIocHeaderFilters(raw, gateway, options())).rejects.toMatchObject({
          code: 'DQE_CONFIG_ERROR',
        });
      },
    );
    it('does not query a broad result when an authorized complete membership is empty', async (): Promise<void> => {
      let executions = 0;
      const gateway: RuntimeDataGateway = {
        async fetchData(): Promise<{ rows: never[] }> {
          executions++;
          return { rows: [] };
        },
        async fetchFilterCandidates(): Promise<{ kind: 'values'; candidates: never[] }> {
          return { kind: 'values', candidates: [] };
        },
      };
      const page = await prepareIocHeaderFilters(raw, gateway, options());
      expect(parsePage(page).ok).toBe(true);
      const input = new Map<string, FilterValue>([[filterId, { type: 'boolean', value: true }]]);
      const query = composeEffectiveQuery(
        { filters: page.filters, dataSource: page.dataSources.offices as QueryDataSource },
        input,
        0,
        [],
        {},
      );
      expect(await executeQuery(query, gateway, {})).toEqual({ status: 'empty', totalCount: 0 });
      expect(executions).toBe(0);
      const dqe = createDqeGateway({
        fetchImpl: async (): Promise<never> => {
          executions++;
          throw Error('Empty membership must not call HTTP');
        },
      });
      expect(await dqe.fetchData(query)).toEqual({ rows: [], totalCount: 0 });
      const runner = createQueryRunner({ gateway });
      expect(
        await runner.runCandidates(
          {
            query,
            field: 'office',
            queryField: '代表处',
            search: '',
            offset: 0,
            limit: 20,
          },
          {},
          'empty',
        ),
      ).toEqual({ kind: 'values', candidates: [], totalCount: 0 });
      runner.dispose();
      expect(executions).toBe(0);
      const older = structuredClone(page);
      older.schemaVersion = '6.80';
      const olderKey = older.filters?.find((filter): boolean => filter.id === filterId);
      if (olderKey?.type === 'boolean') {
        delete olderKey.overridesFilters;
      }
      expect(parsePage(older).ok).toBe(false);
    });
    it('rejects malformed or partial structural membership and never accepts a late cancelled receipt', async (): Promise<void> => {
      const controller = new AbortController();
      const gateway: RuntimeDataGateway = {
        async fetchData(): Promise<{ rows: never[] }> {
          return { rows: [] };
        },
        async fetchFilterCandidates(): Promise<{
          kind: 'values';
          candidates: Array<{ value: string; label: string }>;
        }> {
          controller.abort();
          return { kind: 'values', candidates: [{ value: '上海代表处', label: '上海代表处' }] };
        },
      };
      await expect(
        prepareIocHeaderFilters(raw, gateway, { signal: controller.signal }),
      ).rejects.toMatchObject({ name: 'AbortError' });
      gateway.fetchFilterCandidates = async (): Promise<{
        kind: 'values';
        candidates: Array<{
          value: string;
          label: string;
          parent: { level: string; value: string };
        }>;
      }> => ({
        kind: 'values',
        candidates: [
          {
            value: '上海代表处',
            label: '上海代表处',
            parent: { level: 'region-dept', value: '不存在的父节点' },
          },
        ],
      });
      await expect(prepareIocHeaderFilters(raw, gateway, options())).rejects.toMatchObject({
        code: 'DQE_CONFIG_ERROR',
      });
    });
    it('wires every IOC header query while preserving the four approval documents and their other conditions', async (): Promise<void> => {
      let count = 0;
      let customerQueries = 0;
      for (const [id, file] of pageFilesById('pages')) {
        if (!file.includes('/business/dashboard/ioc/')) {
          continue;
        }
        const document = fixtureDocument(readFileSync(file, 'utf8'));
        const parsed = parsePage(document);
        if (!parsed.ok) {
          throw Error(JSON.stringify(parsed.errors));
        }
        if (!iocHeaderDeclaration(parsed.page)) {
          continue;
        }
        const page = await prepareIocHeaderFilters(
          document,
          createKeyOfficePriorityGateway(),
          options(),
        );
        expect(parsePage(page).ok, id).toBe(true);
        count++;
        for (const [sourceId, source] of Object.entries(page.dataSources)) {
          if (source.source.type !== 'query') {
            continue;
          }
          const original = document.dataSources[sourceId].source;
          if (original.type !== 'query') {
            throw Error('缺少原查询');
          }
          const originalLeaves = queryLeaves(original.query);
          for (const [index, leaf] of queryLeaves(source.source.query).entries()) {
            expect(Object.keys(leaf.filterBindings ?? {})).toEqual(
              expect.arrayContaining(Object.keys(originalLeaves[index].filterBindings ?? {})),
            );
            if (leaf.filterBindings?.region) {
              expect(leaf.filterBindings.region).toMatchObject({
                target: 'dimension',
                levelQueryFields: { 'region-dept': '地区部', office: '代表处' },
              });
            }
            const customerIds = ['customer-category', 'na-type'].filter(
              (customerId): DqeFilterBinding | undefined => leaf.filterBindings?.[customerId],
            );
            for (const customerId of customerIds) {
              expect(fixtureValue(leaf.filterBindings)[customerId]).toEqual(
                originalLeaves[index].filterBindings?.[customerId],
              );
              customerQueries++;
            }
            const filter = page.filters?.find((f): boolean =>
              ['key-office', 'key-national-only', 'key-rep-only'].includes(f.id),
            );
            if (filter && leaf.filterBindings?.[filter.id]) {
              expect(leaf.filterBindings[filter.id]).toEqual({
                target: 'boolean',
                queryField: '代表处',
                whenTrue: ['上海代表处', '深圳代表处'],
              });
            }
          }
        }
      }
      expect(count).toBeGreaterThanOrEqual(8);
      expect(customerQueries).toBeGreaterThanOrEqual(20);
    });
  },
);
