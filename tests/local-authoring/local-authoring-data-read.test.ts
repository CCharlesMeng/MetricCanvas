import { readFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { assert, describe, expect, it, afterAll, beforeAll } from 'vitest';
import { parsePage } from '../../packages/page/src/validate';
import joinedTable from '../../packages/page/fixtures/contract-valid/table-paged-fallback-page.json';
import unionTable from '../../packages/page/fixtures/contract-valid/paged-union-branches.json';
import { requiredFixture } from '../fixtures/required-fixture';
import {
  readLocalPage,
  validateDataReadCommand,
} from '../../tools/scripts/local-authoring/local-authoring-data-read';
import { hashBytes } from '../../tools/scripts/local-authoring/local-authoring-data-analysis';
import { pointerValue } from '../../metriccanvas-authoring/core/page/data-read-location';
import { scanPageData } from '../../metriccanvas-authoring/core/page/data-scan';
import { scopePageData } from '../../metriccanvas-authoring/core/page/data-scope';

type QuerySource =
  | { source: 'row'; field: string }
  | { source: 'filter'; id: string; part?: string }
  | { source: 'param'; id: string };
interface NavigationTable {
  data: { main: string };
  props: { columns: { 4: { navigate: { query: Record<string, QuerySource> } } } };
}
interface NavigationInput {
  [key: string]: unknown;
  dataSources: Record<string, { source: object }>;
  sections: { 7: { components: object[] & { 1: NavigationTable } } };
}

interface ReadItem extends Record<string, unknown> {
  kind?: string;
  id?: string;
  text?: string;
  values: Record<string, unknown>;
}
interface ReadResponse extends Record<string, unknown> {
  items: ReadItem[];
  next: string;
  complete: boolean;
}

describe('local-authoring-data-read', (): void => {
  type Json = Record<string, unknown>;
  const schema: typeof import('../../metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/schema.json') =
    JSON.parse(
      readFileSync(
        'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/schema.json',
        'utf8',
      ),
    );
  const tableAt = '/sections/0/components/0';
  interface SourceFixture {
    fields: Record<string, Record<string, unknown>>;
    source?: {
      type: string;
      rows?: Json[];
      query?: Json;
      initial?: Json[] | { capturedAt: string; rows: Json[] };
    };
  }
  interface PageFixture extends Json {
    dataSources: Record<string, SourceFixture>;
    sections: Array<{
      components: Array<{ id: string; type: string; data?: unknown; props: Json }>;
    }>;
  }
  function page(payload = 200_000): PageFixture {
    return {
      schemaVersion: '6.107',
      id: 'test',
      layout: 'dashboard',
      filters: [{ id: 'irrelevant', label: 'PRIVATE_FILTER' }],
      params: [{ id: 'irrelevant', value: 'PRIVATE_PARAM' }],
      dataSources: {
        main: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            amount: {
              type: 'number',
              role: 'measure',
              unit: '元',
              defaultFormat: 'number-2',
              nullable: true,
            },
          },
          source: {
            type: 'inline',
            rows: [
              { id: 'A', amount: null },
              { id: 'B', amount: 12.56 },
            ],
          },
        },
        unrelated: {
          fields: { text: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ text: 'PRIVATE_PAYLOAD'.repeat(payload) }] },
        },
      },
      sections: [
        {
          components: [
            {
              id: 'same',
              type: 'table',
              data: { main: 'main' },
              props: {
                columns: [
                  { field: 'id' },
                  { field: { data: 'main', field: 'amount' }, title: '金额' },
                ],
              },
            },
            {
              id: 'other',
              type: 'metricCard',
              data: { main: 'main' },
              props: { rows: [{ label: '金额', valueField: 'amount' }] },
            },
          ],
        },
      ],
    };
  }
  function read(document: Json, args: Record<string, string[]>): ReadResponse {
    return readLocalPage(
      document,
      schema,
      { '--at': [tableAt], ...args },
      hashBytes(JSON.stringify(document)),
      hashBytes(JSON.stringify(schema)),
    ) as ReadResponse;
  }
  function facet(
    document: Json,
    select: string,
    extra: Record<string, string[]> = {},
  ): ReadResponse {
    return read(document, { '--select': [select], ...extra });
  }
  function withoutIdentity(value: Json): Json {
    const { pageSha256: _page, next: _cursor, ...facts } = value;
    return facts;
  }

  describe('已有scan的有预算局部读取', (): void => {
    it.each(['config', 'bindings', 'fields', 'consumers'])(
      '%s无关载荷增长不改变事实、预算或输入',
      (select): void => {
        const small = page(1);
        const large = page();
        const before = JSON.stringify(large);
        const result = facet(large, select);
        expect(withoutIdentity(result)).toEqual(withoutIdentity(facet(small, select)));
        expect(Buffer.byteLength(JSON.stringify(result)) + 1).toBeLessThanOrEqual(2048);
        expect(JSON.stringify(result)).not.toMatch(/PRIVATE_PAYLOAD|PRIVATE_FILTER|PRIVATE_PARAM/);
        expect(JSON.stringify(large)).toBe(before);
      },
    );
    it('字段契约按白名单读取，实际槽和共享消费者独立返回', (): void => {
      const document = page();
      expect(facet(document, 'fields', { '--field': ['amount'] }).items).toEqual([
        expect.objectContaining({
          source: 'main',
          field: 'amount',
          contract: {
            type: 'number',
            role: 'measure',
            unit: '元',
            defaultFormat: 'number-2',
            nullable: true,
          },
        }),
      ]);
      expect(facet(document, 'bindings').items).toContainEqual(
        expect.objectContaining({
          source: 'main',
          slot: 'main',
          field: 'amount',
          at: `${tableAt}/props/columns/1/field`,
        }),
      );
      expect(facet(document, 'consumers').items).toEqual([
        { componentId: 'same', type: 'table', at: tableAt },
        { componentId: 'other', type: 'metricCard', at: '/sections/0/components/1' },
      ]);
    });
    it('重名id不能猜，实际路径和子配置不受重排影响', (): void => {
      const document = page();
      document.sections[0].components[1].id = 'same';
      expect((): ReturnType<typeof readLocalPage> =>
        readLocalPage(
          document,
          schema,
          { '--component': ['same'], '--select': ['fields'] },
          'p',
          's',
        ),
      ).toThrow('ambiguous');
      expect(
        facet(document, 'fields', { '--at': [`${tableAt}/props/columns/1`], '--field': ['amount'] })
          .items,
      ).toHaveLength(1);
      document.sections.unshift({
        components: [{ id: 'notes', type: 'text', props: { body: 'unrelated' } }],
      });
      expect(
        read(document, {
          '--at': ['/sections/1/components/0'],
          '--select': ['fields'],
          '--field': ['amount'],
        }).items,
      ).toHaveLength(1);
    });
    it.each([
      '/dataSources/main/source/rows',
      '/sections/0/components/00',
      '/sections/0/components/0/props/missing',
      '/sections/0/components/0/props/~2',
    ])('拒绝非组件或不合法位置%s', (at): void => {
      expect((): ReadResponse => facet(page(), 'config', { '--at': [at] })).toThrow(TypeError);
    });
    it('未知字段/来源、跨组件范围或错参数不静默回退', (): void => {
      expect((): ReadResponse => facet(page(), 'fields', { '--field': ['missing'] })).toThrow(
        'Unknown selected field',
      );
      expect((): ReadResponse => facet(page(), 'fields', { '--source': ['unrelated'] })).toThrow('outside');
      expect((): ReadResponse => facet(page(), 'bindings', { '--field': ['missing'] })).toThrow(
        'Unknown selected field',
      );
      expect((): ReadResponse => facet(page(), 'bogus')).toThrow('Unknown');
      expect((): ReadResponse => facet(page(), 'consumers', { '--field': ['amount'] })).toThrow('--field');
    });
    it('配置收窄后可读，长标量和大字段契约可完整分页重建', (): void => {
      const document = page();
      document.sections[0].components[0].props.caption = '长文😀'.repeat(800);
      const directory = facet(document, 'config');
      expect(directory.status).toBe('needs-expand');
      const args = { '--at': [`${tableAt}/props/caption`], '--select': ['config'] };
      const parts: Json[] = [];
      let cursor: string | undefined;
      do {
        const result = read(document, { ...args, ...(cursor ? { '--cursor': [cursor] } : {}) });
        parts.push(...result.items);
        cursor = result.next;
      } while (cursor);
      expect(parts.map((part): unknown => part.text).join('')).toBe(
        document.sections[0].components[0].props.caption,
      );
      document.dataSources.main.fields.amount.label = '字段长标签'.repeat(300);
      const contracts: Json[] = [];
      cursor = undefined;
      do {
        const result = facet(document, 'fields', {
          '--field': ['amount'],
          ...(cursor ? { '--cursor': [cursor] } : {}),
        });
        expect(Buffer.byteLength(JSON.stringify(result)) + 1).toBeLessThanOrEqual(2048);
        contracts.push(...result.items);
        cursor = result.next;
      } while (cursor);
      expect(JSON.parse(contracts.map((part): unknown => part.text).join(''))).toEqual(
        document.dataSources.main.fields.amount,
      );
    });
    it('超预算列目录包含有限身份，不必逐列读取正文才能定位', (): void => {
      const document = page();
      document.sections[0].components[0].props.columns = Array.from(
        { length: 30 },
        (
          _,
          index,
        ): { title: string; field: { data: string; field: string }; description: string } => ({
          title: `列${index}`,
          field: { data: 'main', field: 'amount' },
          description: 'PRIVATE_COLUMN_BODY'.repeat(200),
        }),
      );
      const result = facet(document, 'config', { '--at': [`${tableAt}/props/columns`] });
      expect(result.status).toBe('needs-expand');
      expect(result.items[0]).toMatchObject({
        at: `${tableAt}/props/columns/0`,
        title: '列0',
        field: 'amount',
      });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_COLUMN_BODY');
    });
    it('分页绑定文档、schema、字段选择及方面', (): void => {
      const document = page();
      const first = facet(document, 'fields', { '--limit': ['1'] });
      expect(first.next).toEqual(expect.any(String));
      expect(facet(document, 'fields', { '--limit': ['1'], '--cursor': [first.next] }).offset).toBe(
        1,
      );
      const unrelatedRows = document.dataSources.unrelated.source?.rows;
      if (!unrelatedRows) {
        throw Error('Expected unrelated inline rows');
      }
      unrelatedRows.push({ text: 'changed' });
      expect((): ReadResponse =>
        facet(document, 'fields', { '--limit': ['1'], '--cursor': [first.next] }),
      ).toThrow('Stale');
      expect((): ReadResponse =>
        facet(page(), 'bindings', { '--limit': ['1'], '--cursor': [first.next] }),
      ).toThrow('Stale');
      expect((): ReturnType<typeof readLocalPage> =>
        readLocalPage(
          page(),
          schema,
          { '--at': [tableAt], '--select': ['fields'], '--limit': ['1'], '--cursor': [first.next] },
          hashBytes(JSON.stringify(page())),
          'changed-schema',
        ),
      ).toThrow('Stale');
    });
    it('样本必须显式声明范围、数量，保留空值且不执行查询', (): void => {
      const document = page();
      expect((): ReadResponse => facet(document, 'samples')).toThrow('requires explicit');
      const samples = facet(document, 'samples', {
        '--source': ['main'],
        '--field': ['amount'],
        '--limit': ['2'],
      });
      expect(samples).toMatchObject({
        origin: 'declared-inline',
        execution: 'not-run',
        items: [
          { index: 0, values: { amount: null } },
          { index: 1, values: { amount: 12.56 } },
        ],
      });
      document.dataSources.main.source = { type: 'query', query: { body: 'PRIVATE_QUERY' } };
      expect(
        facet(document, 'samples', {
          '--source': ['main'],
          '--field': ['amount'],
          '--limit': ['2'],
        }),
      ).toMatchObject({ status: 'not-available', execution: 'not-run' });
      document.dataSources.main.source.initial = [{ amount: 1 }];
      expect(
        facet(document, 'samples', {
          '--source': ['main'],
          '--field': ['amount'],
          '--limit': ['1'],
        }),
      ).toMatchObject({ origin: 'source-initial', execution: 'not-run' });
    });
    function queryExample(grouped: boolean): {
      document: Json;
      initial: { rows: Json[]; totalCount: number };
      region: Json;
      amount: Json;
    } {
      const region = { type: 'string', queryField: 'area_name' };
      const amount = { type: 'number', queryField: 'metric_value', nullable: true };
      const initial = {
        capturedAt: '2026-12-15T00:00:00Z',
        totalCount: 2,
        rows: [
          { area_name: 'PRIVATE_NORTH', metric_value: 0 },
          { area_name: 'PRIVATE_SOUTH', metric_value: null },
        ],
      };
      const document = {
        schemaVersion: '6.5',
        id: 'sample-query',
        layout: 'report',
        dataSources: {
          main: {
            fields: grouped
              ? { dimensions: { region }, measures: { amount } }
              : {
                  region: { ...region, role: 'dimension' },
                  amount: { ...amount, role: 'measure' },
                },
            source: {
              type: 'query',
              query: {
                language: 'dqe',
                body: {
                  dsl_list: [
                    {
                      output_dims: ['area_name'],
                      output_metrics: ['metric_value'],
                      order: { offset: 0, limit: 20 },
                    },
                  ],
                },
              },
              initial,
            },
          },
        },
        sections: [
          {
            id: 'main',
            components: [
              {
                id: 'sample-table',
                type: 'table',
                layout: { span: 12 },
                data: { main: 'main' },
                props: {
                  columns: [{ field: 'region' }, { field: 'amount' }],
                  pagination: { mode: 'query' },
                },
              },
            ],
          },
        ],
      };
      return { document, initial, region, amount };
    }
    it.each([false, true])('字段位置能回读原始维度和度量，分组字段为 %s', (grouped): void => {
      const { document, region, amount } = queryExample(grouped);
      expect(parsePage(document).ok).toBe(true);
      const result = facet(document, 'fields', {
        '--source': ['main'],
        '--field': ['region', 'amount'],
      });
      expect(result.items.map((item): unknown => item.field).sort()).toEqual(['amount', 'region']);
      for (const item of result.items) {
        if (typeof item.at !== 'string') {
          throw new Error('Missing field location');
        }
        const declared = pointerValue(document, item.at);
        expect(declared).toMatchObject(item.field === 'region' ? region : amount);
      }
    });
    it.each([false, true])(
      '显式读取查询初始行时按真实字段映射投影零值和空值，分组字段为 %s',
      (grouped): void => {
        const { document, initial } = queryExample(grouped);
        const before = JSON.stringify(document);
        expect(parsePage(document).ok).toBe(true);
        const options = { '--source': ['main'], '--field': ['amount'], '--limit': ['2'] };
        const result = facet(document, 'samples', options);
        expect(result).toMatchObject({ origin: 'source-initial', execution: 'not-run', complete: true });
        expect(result.items).toEqual([
          { index: 0, values: { amount: 0 } },
          { index: 1, values: { amount: null } },
        ]);
        expect(JSON.stringify(result)).not.toMatch(/PRIVATE_|metric_value|area_name|dsl_list/);
        expect(facet(document, 'samples', { ...options, '--limit': ['1'] }).items).toEqual([
          { index: 0, values: { amount: 0 } },
        ]);
        expect(JSON.stringify(document)).toBe(before);
        initial.rows = [];
        initial.totalCount = 0;
        expect(facet(document, 'samples', options)).toMatchObject({
          items: [],
          origin: 'source-initial',
          execution: 'not-run',
        });
      },
    );
    it('组合初始行仅按已投影字段读取，空的组合初始页仍有明确来源', (): void => {
      const result = facet(joinedTable, 'samples', {
        '--at': ['/sections/0/components/1'],
        '--source': ['office-overview'],
        '--field': ['rank', 'rep-office-name'],
        '--limit': ['1'],
      });
      expect(result.items).toEqual([{ index: 0, values: { rank: 1, 'rep-office-name': null } }]);
      expect(
        facet(unionTable, 'samples', {
          '--source': ['opinions'],
          '--field': ['approver'],
          '--limit': ['1'],
        }),
      ).toMatchObject({ origin: 'source-initial', execution: 'not-run', items: [] });
    });
    it('初始行映射失败不回退到同名原始列', (): void => {
      const document = page(1);
      const main = document.dataSources.main;
      main.fields.id.queryField = 'missing_dimension';
      main.fields.amount.queryField = 'metric_value';
      main.source = {
        type: 'query',
        query: { body: 'PRIVATE_QUERY' },
        initial: {
          capturedAt: '2026-12-15T00:00:00Z',
          rows: [{ id: 'PRIVATE_UNMAPPED', amount: 999, metric_value: 1 }],
        },
      };
      const result = facet(document, 'samples', {
        '--source': ['main'],
        '--field': ['id'],
        '--limit': ['1'],
      });
      expect(result).toMatchObject({ status: 'not-available', complete: false, execution: 'not-run' });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_');
    });
    it('长样本只回可见元信息，不打印嵌套记录或长字符串', (): void => {
      const document = page();
      const source = document.dataSources.main.source;
      if (!source) {
        throw Error('Expected an inline source');
      }
      source.rows = [{ id: 'PRIVATE_LONG'.repeat(20_000), amount: { body: 'PRIVATE_NESTED' } }];
      const result = facet(document, 'samples', {
        '--source': ['main'],
        '--field': ['id', 'amount'],
        '--limit': ['1'],
      });
      expect(result.complete).toBe(false);
      expect(result.items[0].values.id).toMatchObject({ status: 'omitted', type: 'string' });
      expect(result.items[0].values.amount).toMatchObject({ status: 'omitted', type: 'object' });
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE_LONG|PRIVATE_NESTED/);
    });
    it('危险契约键不进入字段事实，配置不能读取rows或query正文', (): void => {
      const document = page();
      Object.assign(document.dataSources.main.fields.amount, {
        rows: ['PRIVATE_FIELD'],
        query: { body: 'PRIVATE_QUERY' },
      });
      expect(JSON.stringify(facet(document, 'fields'))).not.toMatch(/PRIVATE_FIELD|PRIVATE_QUERY/);
      document.sections[0].components[0].props.source = {
        rows: [{ text: 'PRIVATE_CONFIG' }],
        query: { body: 'PRIVATE_QUERY' },
      };
      expect(JSON.stringify(facet(document, 'config'))).not.toMatch(/PRIVATE_CONFIG|PRIVATE_QUERY/);
      expect(
        JSON.stringify(facet(document, 'config', { '--at': [`${tableAt}/props/source/query`] })),
      ).not.toContain('PRIVATE_QUERY');
      expect((): ReadResponse => facet(document, 'config', { '--at': [`${tableAt}/props/source/rows`] })).toThrow(
        'payload',
      );
    });
    it('同名rows/initial/body按实际位置区分，保留指标卡配置与导航参数', (): void => {
      const document = page();
      const cardAt = '/sections/0/components/1';
      const rows = document.sections[0].components[1].props.rows;
      expect(
        read(document, { '--at': [`${cardAt}/props/rows`], '--select': ['config'] }).value,
      ).toEqual(rows);
      document.sections[0].components[1].props.initial = '合法初始配置';
      expect(
        read(document, { '--at': [`${cardAt}/props/initial`], '--select': ['config'] }).value,
      ).toBe('合法初始配置');
      document.sections[0].components[0].props.navigate = {
        query: { body: { source: 'row', field: 'id' } },
      };
      expect(
        facet(document, 'config', { '--at': [`${tableAt}/props/navigate/query/body`] }).value,
      ).toEqual({ source: 'row', field: 'id' });
      document.sections[0].components[0].props.source = {
        type: 'inline',
        rows: [{ secret: 'PRIVATE_EMBEDDED' }],
        initial: [{ secret: 'PRIVATE_INITIAL' }],
      };
      expect(
        JSON.stringify(facet(document, 'config', { '--at': [`${tableAt}/props/source`] })),
      ).not.toMatch(/PRIVATE_EMBEDDED|PRIVATE_INITIAL/);
    });
    it('异常字符串data槽不按字符猜来源，原始扫描诊断不进入局部输出', (): void => {
      const document = page();
      document.sections[0].components[0].data = 'main';
      document.dataSources.m = {
        fields: { confidential: { type: 'string', role: 'dimension' } },
        source: { type: 'inline', rows: [{ confidential: 'PRIVATE_CHAR_SOURCE' }] },
      };
      const result = facet(document, 'fields');
      expect(result.items).toEqual([]);
      expect(facet(document, 'bindings').items).not.toContainEqual(
        expect.objectContaining({ source: 'm' }),
      );
      expect(result).toMatchObject({ status: 'unresolved', complete: false });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_PAYLOAD');
      document.sections[0].components[0].data = { main: ['unrelated'] };
      expect(facet(document, 'fields').items).toEqual([]);
    });
    it('每个方面提供有界页面身份，绑定首页先显示相关来源类型', (): void => {
      const document = page();
      const result = facet(document, 'bindings');
      expect(result.page).toEqual({ id: 'test', schemaVersion: '6.107', layout: 'dashboard' });
      expect(result.items[0]).toEqual({ kind: 'source', id: 'main', type: 'inline' });
      document.dataSources.main.source = { type: 'query', query: { body: 'PRIVATE_QUERY_BODY' } };
      const query = facet(document, 'bindings');
      expect(query.items[0]).toEqual({ kind: 'source', id: 'main', type: 'query' });
      expect(JSON.stringify(query)).not.toContain('PRIVATE_QUERY_BODY');
      document.id = 'PRIVATE_PAGE_ID'.repeat(100_000);
      document.meta = { body: 'PRIVATE_META' };
      const bounded = facet(document, 'fields');
      expect(bounded.page).toEqual({
        schemaVersion: '6.107',
        layout: 'dashboard',
        status: 'partial',
      });
      expect(Buffer.byteLength(JSON.stringify(bounded)) + 1).toBeLessThanOrEqual(2048);
      expect(JSON.stringify(bounded)).not.toMatch(/PRIVATE_PAGE_ID|PRIVATE_META/);
    });
    it('缺失或无类型来源明确标为unknown与未完整，不猜inline', (): void => {
      const document = page();
      delete document.dataSources.main;
      const missing = facet(document, 'bindings');
      expect(missing.items[0]).toEqual({
        kind: 'source',
        id: 'main',
        type: 'unknown',
        status: 'unknown',
      });
      expect(missing).toMatchObject({ status: 'unresolved', complete: false });
      document.dataSources.main = { fields: { amount: { type: 'number', role: 'measure' } } };
      const untyped = facet(document, 'bindings');
      expect(untyped.items[0]).toMatchObject({ type: 'unknown', status: 'unknown' });
      expect(untyped.complete).toBe(false);
    });
    it('字符同名来源不能使异常data成为共享消费者，非法图形状明确未解决', (): void => {
      const document = page();
      document.dataSources.m = structuredClone(document.dataSources.main);
      document.sections[0].components[0].data = { main: 'm' };
      document.sections[0].components.push(
        {
          id: 'fake-string',
          type: 'table',
          data: 'main',
          props: { columns: [{ field: 'amount' }] },
        },
        {
          id: 'fake-array',
          type: 'table',
          data: { main: ['m'] },
          props: { columns: [{ field: 'amount' }] },
        },
      );
      expect(facet(document, 'consumers').items).toEqual([
        { componentId: 'same', type: 'table', at: tableAt },
      ]);
      document.dataSources.m.source = {
        type: 'query',
        query: { resultBindings: { source: 'unrelated' } },
      };
      const partial = facet(document, 'bindings');
      expect(partial.items[0]).toMatchObject({ kind: 'source', id: 'm', type: 'query' });
      expect(partial).toMatchObject({ status: 'unresolved', complete: false });
      expect(partial.unresolved).toContainEqual({ type: 'UNRESOLVED_SOURCE_GRAPH', source: 'm' });
      expect(JSON.stringify(partial)).not.toContain('PRIVATE_PAYLOAD');
    });
    it('真实多来源导航按Schema识别行绑定，不把row判别值当来源', (): void => {
      const document: typeof import('../../pages/capabilities/navigation/navigation-source-capabilities.json') =
        JSON.parse(
          readFileSync('pages/capabilities/navigation/navigation-source-capabilities.json', 'utf8'),
        );
      const scan = scanPageData(document, schema);
      const navPath = '/sections/7/components/1/props/columns/4/navigate/query/project-name';
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: navPath,
          kind: 'row-input',
          bindingRole: 'navigation',
          slot: 'main',
          source: 'stages',
          field: 'project-name',
        }),
      );
      expect(scan.uses).not.toContainEqual(
        expect.objectContaining({ kind: 'source-field', source: 'row' }),
      );
      expect(
        scan.diagnostics.filter((diagnostic): boolean =>
          ['UNKNOWN_FIELD', 'UNKNOWN_SOURCE'].includes(diagnostic.type),
        ),
      ).toEqual([]);
      const result = read(document, {
        '--at': ['/sections/7/components/1'],
        '--select': ['bindings'],
      });
      expect(
        result.items.filter((item: Json): boolean => item.kind === 'source').map((item: Json): unknown => item.id),
      ).toEqual(['stages', 'basic', 'headcount']);
      expect(result.status).not.toBe('unresolved');
    });
    it('真实名为row的数据源仍保留，导航filter/param只产生其实际角色', (): void => {
      const document: NavigationInput = JSON.parse(
        readFileSync('pages/capabilities/navigation/navigation-source-capabilities.json', 'utf8'),
      );
      document.dataSources.row = document.dataSources.stages;
      delete document.dataSources.stages;
      const table = document.sections[7].components[1];
      table.data.main = 'row';
      table.props.columns[4].navigate.query = {
        project: { source: 'row', field: 'project-name' },
        scope: { source: 'filter', id: 'region', part: 'value' },
        office: { source: 'param', id: 'office' },
      };
      document.sections[7].components.push({
        id: 'summary',
        type: 'aiSummary',
        layout: { span: 12 },
        props: { relatedDataSources: ['row'] },
      });
      const scan = scanPageData(document, schema);
      const nav = '/sections/7/components/1/props/columns/4/navigate/query';
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          source: 'row',
          field: 'project-name',
          path: `${nav}/project`,
          bindingRole: 'navigation',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          componentId: 'summary',
          source: 'row',
          kind: 'related-data',
          field: 'project-name',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${nav}/scope`,
          kind: 'filter-reference',
          declaration: { filterId: 'region' },
          bindingRole: 'navigation',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${nav}/office`,
          kind: 'param-reference',
          declaration: { paramId: 'office' },
          bindingRole: 'navigation',
        }),
      );
      expect(
        scan.uses
          .filter((use): boolean => [`${nav}/scope`, `${nav}/office`].includes(use.path))
          .every((use): boolean => use.field === undefined && use.source === undefined),
      ).toBe(true);
      expect(scan.diagnostics.filter((diagnostic): boolean => diagnostic.type === 'UNKNOWN_FIELD')).toEqual(
        [],
      );
      const bindings = read(document, {
        '--at': ['/sections/7/components/1'],
        '--select': ['bindings'],
      });
      expect(
        bindings.items.filter((item: Json): boolean => item.kind === 'source').map((item: Json): unknown => item.id),
      ).toContain('row');
    });
    it('直接读取局部页面也必须给出唯一的读取范围', (): void => {
      const document = page();
      expect((): ReadResponse => read(document, {})).toThrow('require --select');
      expect((): ReadResponse => read(document, { '--select': ['fields', 'samples'] })).toThrow(
        'Exactly one nonempty --select',
      );
    });
    it('旧scan与完整报告命令保持原范围，新选项仅scan可用', (): void => {
      const document = page();
      const scan = scanPageData(document, schema);
      const scoped = scopePageData(document, scan, ['same']);
      assert.isDefined(scoped.sources.main.fields);
      expect(scoped.sources.main.fields.amount.defaultFormat).toBe('number-2');
      expect(scoped.filters).toEqual(document.filters);
      expect((): void =>
        validateDataReadCommand('draft', { '--at': [tableAt], '--select': ['fields'] }),
      ).toThrow('scan-only');
      expect((): void => validateDataReadCommand('scan', { '--at': [tableAt] })).toThrow(
        'require --select',
      );
      expect((): ReadResponse => facet(document, 'fields', { '--limit': ['0'] })).toThrow('limit');
    });
  });
});

describe('local-authoring-data-read-cli', (): void => {
  type Json = Record<string, unknown>;
  const install = mkdtempSync(path.join(tmpdir(), 'authoring-local-read-installed-'));
  const skill = path.join(install, 'skill');
  const firstAt = '/sections/0/components/0/props/tabs/0/component';
  const secondAt = '/sections/0/components/0/props/tabs/1/components/0';

  function table(): {
    id: string;
    type: string;
    layout: { span: number };
    data: Record<string, string>;
    props: Json & { columns: Json[] };
  } {
    return {
      id: 'shared-id',
      type: 'table',
      layout: { span: 12 },
      data: { main: 'records', remote: 'remote' },
      props: {
        title: 'Records',
        columns: [{ field: 'id' }, { field: 'amount' }, { field: 'rate' }, { field: 'note' }],
      },
    };
  }
  function document(payload = 0): {
    schemaVersion: string;
    id?: string;
    layout: string;
    filters: Json[];
    params: Json;
    dataSources: {
      records: { fields: Json; source: { type: string; rows: Json[] } };
      remote?: Json;
      audit: Json;
    };
    sections: Array<{
      id: string;
      components: [
        {
          id: string;
          type: string;
          props: {
            tabs: [
              { label: string; component: ReturnType<typeof table> },
              { label: string; components: Array<ReturnType<typeof table>> },
            ];
          };
        },
        Json,
      ];
    }>;
  } {
    return {
      schemaVersion: '6.107',
      id: 'sample',
      layout: 'dashboard',
      dataSources: {
        records: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            amount: { type: 'number', role: 'measure', nullable: true, defaultFormat: 'number-2' },
            rate: { type: 'number', role: 'measure', defaultFormat: 'percent-2' },
            note: { type: 'string', role: 'dimension' },
          },
          source: {
            type: 'inline',
            rows: [
              { id: 'a', amount: 12.56, rate: 50, note: 'first' },
              { id: 'b', amount: null, rate: 0, note: 'second' },
            ],
          },
        },
        remote: {
          fields: { id: { type: 'string', role: 'dimension' } },
          source: { type: 'query', query: { body: 'PRIVATE_QUERY_BODY', language: 'dqe' } },
        },
        audit: {
          fields: { payload: { type: 'string', role: 'dimension' } },
          source: { type: 'inline', rows: [{ payload: `PRIVATE_AUDIT_${'x'.repeat(payload)}` }] },
        },
      },
      filters: [{ id: 'global-filter', type: 'text', label: 'PRIVATE_GLOBAL_FILTER' }],
      params: { secret: { type: 'string', default: 'PRIVATE_GLOBAL_PARAM' } },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'tabs',
              type: 'tabContainer',
              props: {
                tabs: [
                  { label: 'First', component: table() },
                  { label: 'Second', components: [table()] },
                ],
              },
            },
            {
              id: 'summary',
              type: 'metricCard',
              data: { main: 'records' },
              props: { rows: [{ label: 'Amount', valueField: 'amount' }] },
            },
          ],
        },
      ],
    };
  }
  function target(value: Json): string {
    const file = path.join(install, 'sample.json');
    writeFileSync(file, JSON.stringify(value));
    return file;
  }
  function execute(script: string, args: string[]): SpawnSyncReturns<string> {
    let command: string;
    if (script === 'analyze-data') {
      command = 'analyze';
    } else if (script === 'read-knowledge') {
      command = 'knowledge';
    } else {
      command = script;
    }
    return spawnSync(process.execPath, [path.join(skill, 'scripts/cli.mjs'), command, ...args], {
      cwd: install,
      encoding: 'utf8',
      timeout: 15_000,
      env: { PATH: process.env.PATH },
    });
  }
  function read(file: string, at: string, select: string, extra: string[] = []): ReadResponse {
    const result = execute('analyze-data', [
      'scan',
      '--page',
      file,
      '--at',
      at,
      '--select',
      select,
      ...extra,
    ]);
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    expect(Buffer.byteLength(result.stdout)).toBeLessThanOrEqual(2048);
    expect(result.stdout).not.toMatch(
      /PRIVATE_AUDIT_|PRIVATE_QUERY_BODY|PRIVATE_GLOBAL_FILTER|PRIVATE_GLOBAL_PARAM/u,
    );
    return JSON.parse(result.stdout);
  }
  function factView(value: Json): Json {
    const { pageSha256: _page, schemaSha256: _schema, next: _next, ...facts } = value;
    return facts;
  }
  function allPages(file: string, select: string, extra: string[] = []): ReadResponse[] {
    const result: ReadResponse[] = [];
    let cursor: string | undefined;
    do {
      const page = read(file, firstAt, select, [...extra, ...(cursor ? ['--cursor', cursor] : [])]);
      result.push(page);
      cursor = page.next;
      expect(result.length).toBeLessThan(100);
    } while (cursor);
    expect(requiredFixture(result.at(-1), 'at result').complete).toBe(true);
    return result;
  }
  function reject(file: string, args: string[]): void {
    const result = execute('analyze-data', ['scan', '--page', file, ...args]);
    expect(result.status).not.toBe(0);
    expect(result.stdout + result.stderr).not.toMatch(/PRIVATE_AUDIT_|PRIVATE_QUERY_BODY/u);
    expect(Buffer.byteLength(result.stdout + result.stderr)).toBeLessThanOrEqual(2048);
  }

  beforeAll((): void =>
    cpSync('metriccanvas-authoring/skill/metriccanvas-local-authoring', skill, { recursive: true }),
  );
  afterAll((): void => rmSync(install, { recursive: true, force: true }));

  describe('独立安装的目标事实局部读取', (): void => {
    it('从安全目录发现scan，重复业务id用返回的第二个实际路径读取', (): void => {
      const file = target(document(220_000));
      const found = execute('read-knowledge', [
        'find',
        '--kind',
        'component',
        '--document',
        file,
        '--query',
        'shared-id',
      ]);
      expect(found.status, found.stderr).toBe(0);
      const directory: { read: { facets: string[] }; items: Array<{ documentAt: string }> } =
        JSON.parse(found.stdout);
      expect(directory.read).toMatchObject({
        script: 'cli.mjs',
        command: 'scan',
        positionFlag: '--at',
      });
      expect(directory.read.facets).toContain('fields');
      const second = directory.items.find((item: Json): boolean => item.documentAt === secondAt);
      expect(second).toBeDefined();
      expect(
        read(file, requiredFixture(second, 'second result').documentAt, 'config'),
      ).toMatchObject({
        componentAt: secondAt,
        page: { id: 'sample', schemaVersion: '6.107', layout: 'dashboard' },
        value: { id: 'shared-id' },
      });
      reject(file, ['--component', 'shared-id', '--select', 'config']);
    });

    it.each(['fields', 'bindings'])(
      '%s默认事实不随无关载荷增长，不带全局状态或数据体',
      (select): void => {
        const small = target(document());
        const first = allPages(small, select);
        const big = target(document(240_000));
        const second = allPages(big, select);
        expect(second.map(factView)).toEqual(first.map(factView));
        expect(Buffer.byteLength(JSON.stringify(second))).toBe(
          Buffer.byteLength(JSON.stringify(first)),
        );
        expect(first[0].pageSha256).not.toBe(second[0].pageSha256);
      },
    );

    it('bindings先给出真实source目录；缺失来源明确unknown且不伪造完整', (): void => {
      const page = document();
      const file = target(page);
      const known = read(file, firstAt, 'bindings', ['--limit', '2']);
      expect(known.items).toEqual([
        { kind: 'source', id: 'records', type: 'inline' },
        { kind: 'source', id: 'remote', type: 'query' },
      ]);
      expect(known.complete).toBe(false);
      expect(known.next).toEqual(expect.any(String));
      delete page.dataSources.remote;
      const missing = read(target(page), firstAt, 'bindings', ['--limit', '2']);
      expect(missing).toMatchObject({ status: 'unresolved', complete: false });
      expect(missing.items).toContainEqual({
        kind: 'source',
        id: 'remote',
        type: 'unknown',
        status: 'unknown',
      });
      expect(missing.unresolved).toContainEqual({ type: 'UNKNOWN_SOURCE', source: 'remote' });
    });

    it('页面身份缺失时仅标partial，不为读取根属性启动自由投影', (): void => {
      const page = document();
      delete page.id;
      const result = read(target(page), `${firstAt}/props/columns/1`, 'config');
      expect(result.page).toEqual({
        schemaVersion: '6.107',
        layout: 'dashboard',
        status: 'partial',
      });
      expect(result.value).toEqual({ field: 'amount' });
    });

    it('字段白名单保留实际defaultFormat与nullable，而不扩大到其他字段', (): void => {
      const pages = allPages(target(document(220_000)), 'fields', [
        '--source',
        'records',
        '--field',
        'amount',
      ]);
      const fields = pages.flatMap((page): ReadItem[] => page.items);
      expect(fields).toEqual([
        {
          source: 'records',
          field: 'amount',
          at: '/dataSources/records/fields/amount',
          contract: { type: 'number', role: 'measure', nullable: true, defaultFormat: 'number-2' },
        },
      ]);
      reject(target(document()), ['--at', firstAt, '--select', 'fields', '--field', 'invented']);
    });

    it('共享消费者仅返回真实组件身份及位置，不读取props全文', (): void => {
      const result = allPages(target(document()), 'consumers').flatMap((page): ReadItem[] => page.items);
      expect(result).toContainEqual({
        componentId: 'summary',
        type: 'metricCard',
        at: '/sections/0/components/1',
      });
      expect(result).toContainEqual({ componentId: 'shared-id', type: 'table', at: secondAt });
      expect(result).not.toContainEqual(expect.objectContaining({ props: expect.anything() }));
    });

    it('大配置先返回目录，显式收窄后读字段绑定，输入全程不变', (): void => {
      const page = document(220_000);
      page.sections[0].components[0].props.tabs[0].component.props.description = 'long'.repeat(
        10_000,
      );
      const file = target(page);
      const original = readFileSync(file);
      const directory = read(file, `${firstAt}/props`, 'config');
      expect(directory).toMatchObject({ status: 'needs-expand', complete: false });
      expect(directory.items).toContainEqual(
        expect.objectContaining({ at: `${firstAt}/props/columns`, type: 'array' }),
      );
      expect(read(file, `${firstAt}/props/columns/1`, 'config').value).toEqual({ field: 'amount' });
      expect(readFileSync(file)).toEqual(original);
    });

    it('配置中的数据体显式排除，直接请求query body或source树被拒绝', (): void => {
      const page = document();
      page.sections[0].components[0].props.tabs[0].component.props.debug = {
        inline: { source: { type: 'inline', rows: ['PRIVATE_QUERY_BODY'] } },
        remote: { source: { type: 'query', query: { body: 'PRIVATE_QUERY_BODY' } } },
      };
      const file = target(page);
      const config = read(file, `${firstAt}/props/debug`, 'config');
      expect(config.complete).toBe(false);
      expect(config.excludedPositions).toEqual([
        `${firstAt}/props/debug/inline/source/rows`,
        `${firstAt}/props/debug/remote/source/query/body`,
      ]);
      reject(file, [
        '--at',
        `${firstAt}/props/debug/remote/source/query/body`,
        '--select',
        'config',
      ]);
      reject(file, ['--at', '/dataSources/remote/source/query/body', '--select', 'config']);
    });

    it('合法指标卡rows与导航body参数保留，不按同名key误删配置', (): void => {
      const page = document();
      page.sections[0].components[0].props.tabs[0].component.props.columns[1].navigate = {
        href: '/target',
        query: { body: { source: 'row', field: 'note' } },
      };
      const file = target(page);
      expect(read(file, '/sections/0/components/1/props/rows', 'config').value).toEqual([
        { label: 'Amount', valueField: 'amount' },
      ]);
      expect(read(file, `${firstAt}/props/columns/1/navigate/query/body`, 'config').value).toEqual({
        source: 'row',
        field: 'note',
      });
    });

    it.each([
      { args: ['--source', 'records'] },
      { args: ['--field', 'amount', '--limit', '1'] },
      { args: ['--source', 'records', '--field', 'amount'] },
    ])('样本缺少显式范围时拒绝：$args', ({ args }): void => {
      reject(target(document()), ['--at', firstAt, '--select', 'samples', ...args]);
    });

    it('显式样本保留null/零，标注声明来源且不执行远程查询', (): void => {
      const result = read(target(document()), firstAt, 'samples', [
        '--source',
        'records',
        '--field',
        'amount',
        '--field',
        'rate',
        '--limit',
        '2',
      ]);
      expect(result).toMatchObject({
        origin: 'declared-inline',
        execution: 'not-run',
        rowLimit: 2,
      });
      expect(result.items.map((item: Json): unknown => item.values)).toEqual([
        { amount: 12.56, rate: 50 },
        { amount: null, rate: 0 },
      ]);
      const remote = read(target(document()), firstAt, 'samples', [
        '--source',
        'remote',
        '--field',
        'id',
        '--limit',
        '1',
      ]);
      expect(remote).toMatchObject({
        status: 'not-available',
        complete: false,
        execution: 'not-run',
      });
    });

    it('长样本只返回类型和大小，范围外来源不得读取', (): void => {
      const page = document();
      page.dataSources.records.source.rows[0].note = `PRIVATE_SAMPLE_LONG_${'x'.repeat(20_000)}`;
      const result = read(target(page), firstAt, 'samples', [
        '--source',
        'records',
        '--field',
        'note',
        '--limit',
        '1',
      ]);
      expect(result.items[0].values.note).toMatchObject({ status: 'omitted', type: 'string' });
      expect(JSON.stringify(result)).not.toContain('PRIVATE_SAMPLE_LONG_');
      expect(result.complete).toBe(false);
      reject(target(page), [
        '--at',
        firstAt,
        '--select',
        'samples',
        '--source',
        'audit',
        '--field',
        'payload',
        '--limit',
        '1',
      ]);
    });

    it('游标续读覆盖全部字段，参数或页面改变后明确拒绝旧游标', (): void => {
      const file = target(document());
      const first = read(file, firstAt, 'fields', ['--limit', '1']);
      expect(first.next).toEqual(expect.any(String));
      const pages = allPages(file, 'fields', ['--limit', '1']);
      expect(
        pages.flatMap((page): ReadItem[] => page.items).map((item): string => `${item.source}:${item.field}`),
      ).toEqual(['records:id', 'records:amount', 'records:rate', 'records:note', 'remote:id']);
      reject(file, [
        '--at',
        firstAt,
        '--select',
        'fields',
        '--source',
        'records',
        '--limit',
        '1',
        '--cursor',
        first.next,
      ]);
      target(document(10));
      reject(file, ['--at', firstAt, '--select', 'fields', '--limit', '1', '--cursor', first.next]);
    }, 15_000);

    it('旧scan仍含共享闭包，draft拒绝局部选项而保持全页范围', (): void => {
      const page = document();
      const file = target(page);
      const legacy = execute('analyze-data', ['scan', '--page', file, '--component', 'summary']);
      expect(legacy.status, legacy.stderr).toBe(0);
      expect(JSON.parse(legacy.stdout).consumers).toContainEqual(
        expect.objectContaining({ id: 'shared-id', path: firstAt }),
      );
      const md = path.join(install, 'metrics.md');
      writeFileSync(md, '# Amount\n\n金额。');
      const draft = execute('analyze-data', ['draft', '--page', file, '--md', md]);
      expect(draft.status, draft.stderr).toBe(0);
      expect(JSON.parse(draft.stdout).entries.length).toBeGreaterThan(5);
      const rejected = execute('analyze-data', [
        'draft',
        '--page',
        file,
        '--md',
        md,
        '--at',
        firstAt,
        '--select',
        'fields',
      ]);
      expect(rejected.status).not.toBe(0);
    });
  });
});
