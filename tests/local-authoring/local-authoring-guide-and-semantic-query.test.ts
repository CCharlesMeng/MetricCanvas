import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { requiredFixture } from '../fixtures/required-fixture';
import {
  buildExampleGuides,
  exampleGuideText,
  declaredExampleGuidePages,
} from '../../tools/scripts/local-authoring/local-authoring-example-guides';
import {
  buildExampleIndex,
  findExamples,
  showExample,
} from '../../tools/scripts/local-authoring/local-authoring-example-query';
import {
  findGuides,
  showGuide,
} from '../../tools/scripts/local-authoring/local-authoring-guide-query';
import {
  FIND_BYTES,
  SHOW_BYTES,
  jsonBytes,
  queryPage,
} from '../../tools/scripts/local-authoring/local-authoring-query-budget';
import {
  type KnowledgeQuery,
  type QueryKnowledge,
  type QueryResult,
  type KnowledgeExample,
} from '../../tools/scripts/local-authoring/local-authoring-query-types';
import {
  findSemantic,
  showSemantic,
} from '../../tools/scripts/local-authoring/local-authoring-semantic-query';
import { queryKnowledge } from '../../tools/scripts/local-authoring/local-authoring-query';

describe('local-authoring-guide-query', (): void => {
  interface GuideFixture {
    model: QueryKnowledge;
    guide: NonNullable<KnowledgeExample['guides']>[number];
    index: ReturnType<typeof buildExampleGuides>;
    read: () => string;
    reads: () => number;
  }

  function fixture(repeats = 1): GuideFixture {
    const content = JSON.stringify({
      schemaVersion: '6.107',
      id: 'sample',
      layout: 'dashboard',
      meta: { title: '示例' },
      dataSources: {
        records: { fields: {}, source: { type: 'inline', rows: [{ private: 'PRIVATE_ROW' }] } },
      },
      sections: [
        {
          id: 'main',
          components: [
            { id: 'table', type: 'table', props: {} },
            { id: 'pie', type: 'pieChart', props: {} },
          ],
        },
      ],
    });
    const prose = '先选择类别，再切换 Tab 和翻页，最后导出；未知业务编码另验。中文🙂"\\\n\t'.repeat(
      repeats,
    );
    const readme = `## 分类显示

<!-- example-guide: task=labels; page=sample; components=table; verified=structure,sim -->

入口 /pages/sample

复用用途：将原始编码显示成业务标签。

参考对象：table 的字段及数据槽。

移植边界：保留分页及筛选关系，不复制合成数据。

可观察预期与环境：${prose}
`;
    const examples = buildExampleIndex(new Map([['examples/sample.json', content]]));
    const index = buildExampleGuides(
      new Map([['pages/demo/README.md', readme]]),
      new Map([['examples/sample.json', content]]),
    );
    examples[0].guides = index.byPageId.get('sample');
    const model: QueryKnowledge = {
      schemaVersion: '6.107',
      schema: {},
      topics: {},
      modules: {},
      nodes: [],
      examples,
    };
    const guide = requiredFixture(examples[0].guides, 'guides')[0];
    let reads = 0;
    const read = (): string => {
      reads++;
      return requiredFixture(index.references.get(guide.content.file), 'references entry');
    };
    return {
      model,
      guide,
      index,
      read,
      reads: (): number => reads,
    };
  }

  function pagedText(model: QueryKnowledge, id: string, read: () => string): string {
    const windows: Array<{ text: string; start: number; end: number; length: number }> = [];
    let cursor: string | undefined;
    do {
      const options: KnowledgeQuery = { id, select: 'expectations', limit: 2, cursor };
      const page = queryPage(showGuide(model, options, read), options, 'show');
      expect(jsonBytes(page)).toBeLessThanOrEqual(SHOW_BYTES);
      expect(page.status).toBe('provided');
      windows.push(...(page.items as typeof windows));
      cursor = typeof page.next === 'string' ? page.next : undefined;
      expect(page.complete).toBe(cursor === undefined);
    } while (cursor);
    const text = windows.map((window): string => window.text).join('');
    windows.forEach((window, index): void => {
      expect(window.text).toBe(text.slice(window.start, window.end));
      expect(window.length).toBe(text.length);
      if (index > 0) {
        expect(window.start).toBe(windows[index - 1].end);
      }
    });
    return text;
  }

  describe('渐进任务指南查询', (): void => {
    it('按任务关键词及焦点组件类型发现，不读正文、不泄露业务行', (): void => {
      const { model, read, reads } = fixture();
      const found = findGuides(model, { kind: 'guide', owner: 'table', query: '业务标签 分页' });
      expect(found.items).toHaveLength(1);
      expect(findGuides(model, { owner: 'pieChart' }).items).toEqual([]);
      expect(findGuides(model, { query: '不存在' }).items).toEqual([]);
      expect(JSON.stringify(found)).not.toMatch(/PRIVATE_ROW|切换 Tab/);
      expect(
        jsonBytes(queryPage(found, { kind: 'guide', owner: 'table' }, 'find')),
      ).toBeLessThanOrEqual(FIND_BYTES);
      expect(showGuide(model, { id: 'guide:sample:labels' }, read)).toMatchObject({
        available: ['purpose', 'references', 'boundary', 'expectations'],
        fields: { purpose: 'provided' },
        lifecycle: 'candidate',
        verified: ['structure', 'sim'],
        verification: { basis: 'author-declared', current: 'not-assessed' },
      });
      expect(reads()).toBe(0);
    });

    it('完整原文经预算与游标多页无损返回，作者声明不变成本轮验收', (): void => {
      const { model, guide, read, index } = fixture(500);
      const expected = exampleGuideText(
        guide,
        'expectations',
        requiredFixture(index.references.get(guide.content.file), 'references entry'),
      );
      expect(pagedText(model, guide.id, read)).toBe(expected);
      const result = showGuide(model, { id: guide.id, select: 'expectations' }, read);
      expect(result.verification).toEqual({ basis: 'author-declared', current: 'not-assessed' });
      expect(result.verified).toEqual(['structure', 'sim']);
      const changed = (): string => 'changed';
      expect((): QueryResult => showGuide(model, { id: guide.id, select: 'purpose' }, changed)).toThrow(
        'content mismatch',
      );
    });

    it('未维护的角色明确 not-provided，不调用加载器也不宣称规则完整', (): void => {
      const { model, guide, read, reads } = fixture();
      guide.fields.boundary = { status: 'not-provided', summary: '', passages: [] };
      const result = queryPage(
        showGuide(model, { id: guide.id, select: 'boundary' }, read),
        { id: guide.id, select: 'boundary' },
        'show',
      );
      expect(result).toMatchObject({ status: 'not-provided', complete: false, items: [] });
      expect(reads()).toBe(0);
      expect(String(result.scope)).toContain('protocol rules');
    });

    it('示例发现能命中指南用途和边界，短卡与指南目录不带长正文', (): void => {
      const { model, guide } = fixture(500);
      const result = findExamples(model, { owner: 'table', query: '业务标签 分页' });
      expect(result.items).toEqual([
        expect.objectContaining({ id: 'example:sample', guideCount: 1 }),
      ]);
      const unread = (): never => {
        throw new Error('Page should stay local');
      };
      const directory = showExample(model, { id: 'example:sample', select: 'guides' }, unread);
      expect(directory.items).toEqual([
        expect.objectContaining({ id: guide.id, lifecycle: 'candidate' }),
      ]);
      for (const select of ['applicability', 'expectations']) {
        const response = showExample(model, { id: 'example:sample', select }, unread);
        expect(response.items).toEqual([
          expect.objectContaining({
            id: guide.id,
            verified: ['structure', 'sim'],
            verification: { basis: 'author-declared', current: 'not-assessed' },
          }),
        ]);
        expect(JSON.stringify(response)).not.toContain('最后导出');
        expect(
          jsonBytes(queryPage(response, { id: 'example:sample', select }, 'show')),
        ).toBeLessThanOrEqual(SHOW_BYTES);
      }
    });

    it('没有指南的示例保持旧适用性与预期响应', (): void => {
      const { model } = fixture();
      delete requiredFixture(model.examples, 'examples')[0].guides;
      const unread = (): never => {
        throw new Error('Page should stay local');
      };
      expect(showExample(model, { id: 'example:sample', select: 'applicability' }, unread)).toEqual(
        {
          id: 'example:sample',
          layout: 'dashboard',
          sourceTypes: ['inline'],
          authorConditions: 'not-provided',
          required: ['Verify target field types, query scope and interaction prerequisites'],
          source: 'references/page-metadata/examples/sample.json',
        },
      );
      expect(showExample(model, { id: 'example:sample', select: 'expectations' }, unread)).toEqual({
        id: 'example:sample',
        status: 'not-provided',
        source: 'references/page-metadata/examples/sample.json',
        verification: {
          schema: 'not-run-by-reader',
          browser: 'not-provided',
          export: 'not-provided',
          realData: 'not-provided',
        },
      });
      expect(findGuides(model, {}).items).toEqual([]);
    });

    it.each([
      { select: 'unknown' },
      { at: '/sections/0' },
      { owner: 'table' },
      { query: 'business' },
      { branch: 'x' },
      { kind: 'example' },
    ] satisfies KnowledgeQuery[])('拒绝不受支持的指南 show 参数 %s', (options): void => {
      const { model, guide, read } = fixture();
      expect((): QueryResult => showGuide(model, { id: guide.id, ...options }, read)).toThrow(/guide/i);
    });

    it('未知指南和 find 的 facet 参数不会静默降级', (): void => {
      const { model, read } = fixture();
      expect((): QueryResult => showGuide(model, { id: 'guide:missing' }, read)).toThrow('Unknown guide');
      expect((): QueryResult => findGuides(model, { select: 'purpose' })).toThrow('Unsupported guide find');
      expect((): QueryResult => findGuides(model, { kind: 'example' })).toThrow('require kind guide');
      expect((): QueryResult => findGuides(model, { id: 'guide:sample:labels' })).toThrow(
        'Unsupported guide find',
      );
    });

    it('多个指南卡经 find 预算可继续分页，不用裁剪正文或遗漏指南', (): void => {
      const { model, guide } = fixture();
      requiredFixture(model.examples, 'examples')[0].guides = Array.from(
        { length: 30 },
        (_, index): typeof guide => ({
          ...guide,
          id: `guide:sample:task-${index}`,
        }),
      );
      const response: QueryResult = findGuides(model, {});
      const ids: string[] = [];
      let cursor: string | undefined;
      do {
        const page = queryPage(response, { kind: 'guide', cursor }, 'find');
        expect(jsonBytes(page)).toBeLessThanOrEqual(FIND_BYTES);
        ids.push(...(page.items as Array<{ id: string }>).map((item): string => item.id));
        cursor = typeof page.next === 'string' ? page.next : undefined;
      } while (cursor);
      expect(new Set(ids).size).toBe(30);
    });
  });
});

describe('local-authoring-example-query', (): void => {
  interface ExamplePage {
    schemaVersion: string;
    id: string;
    layout: string;
    meta: { title: string };
    dataSources: {
      records: {
        fields: { createdAt: { type: string; role: string } };
        source: { type: string; rows: Array<{ createdAt: string; privatePayload: string }> };
      };
      unrelated: {
        fields: Record<string, never>;
        source: { type: string; query: { body: { dsl_list: Array<{ hidden: string }> } } };
      };
    };
    sections: Array<{
      id: string;
      components: Array<{
        id: string;
        type: string;
        props: {
          tabs: Array<{
            id: string;
            label: string;
            component: {
              id: string;
              type: string;
              data: { main: string };
              props: {
                columns: Array<{
                  title: string;
                  field: { data: string; field: string; format: { type: string; pattern: string } };
                }>;
              };
            };
          }>;
        };
      }>;
    }>;
  }
  interface ExampleFixture {
    page: ExamplePage;
    content: string;
    model: QueryKnowledge;
    read: (options: KnowledgeQuery) => QueryResult;
  }

  function examplePage(payloadSize = 0): ExamplePage {
    return {
      schemaVersion: '6.107',
      id: 'time-example',
      layout: 'dashboard',
      meta: { title: '时间格式 UTC+8' },
      dataSources: {
        records: {
          fields: { createdAt: { type: 'string', role: 'dimension' } },
          source: {
            type: 'inline',
            rows: [
              {
                createdAt: '2026-11-09T18:30:00Z',
                privatePayload: 'PRIVATE_ROW_'.repeat(payloadSize),
              },
            ],
          },
        },
        unrelated: {
          fields: {},
          source: { type: 'query', query: { body: { dsl_list: [{ hidden: 'UNRELATED_QUERY' }] } } },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'tabs',
              type: 'tabContainer',
              props: {
                tabs: [
                  {
                    id: 'records',
                    label: '记录',
                    component: {
                      id: 'record-table',
                      type: 'table',
                      data: { main: 'records' },
                      props: {
                        columns: [
                          {
                            title: '时间',
                            field: {
                              data: 'main',
                              field: 'createdAt',
                              format: { type: 'time', pattern: 'YYYY-MM-DD HH:mm:ss' },
                            },
                          },
                        ],
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
  }

  const tableAt = '/sections/0/components/0/props/tabs/0/component';
  const columnAt = `${tableAt}/props/columns/0`;
  function fixture(payloadSize = 0): ExampleFixture {
    const page = examplePage(payloadSize);
    const content = JSON.stringify(page);
    const examples = buildExampleIndex(
      new Map([
        ['examples/time-example.json', content],
        ['README.md', '# ignored'],
      ]),
    );
    const model: QueryKnowledge = {
      schemaVersion: '6.107',
      schema: {},
      topics: {},
      modules: {},
      nodes: [],
      examples,
    };
    const read = (options: KnowledgeQuery): QueryResult =>
      showExample(model, { id: 'example:time-example', ...options }, (): typeof page => page);
    return { page, content, model, read };
  }

  interface TextWindow {
    text: string;
    start: number;
    end: number;
    length: number;
  }
  function readTextPages(
    read: (options: KnowledgeQuery) => Record<string, unknown>,
    options: KnowledgeQuery,
  ): TextWindow[] {
    let cursor: string | undefined;
    const windows: TextWindow[] = [];
    do {
      const result = queryPage(read(options), { ...options, cursor }, 'show');
      expect(jsonBytes(result)).toBeLessThanOrEqual(SHOW_BYTES);
      expect(Array.isArray(result.items)).toBe(true);
      windows.push(...(result.items as TextWindow[]));
      cursor = typeof result.next === 'string' ? result.next : undefined;
      expect(result.complete).toBe(cursor === undefined);
    } while (cursor !== undefined);
    return windows;
  }

  describe('可复用示例渐进查询', (): void => {
    it.each([10_000, 20_000])('索引大示例时仅保留目录，支持按组件与用途发现 %s', (payloadSize): void => {
      const { model, content } = fixture(payloadSize);
      expect(Buffer.byteLength(content)).toBeGreaterThan(100_000);
      expect(JSON.stringify(model.examples)).not.toContain('PRIVATE_ROW_');
      expect(model.examples?.[0]?.objects).toEqual([
        { id: 'tabs', type: 'tabContainer', path: '/sections/0/components/0' },
        { id: 'record-table', type: 'table', path: tableAt },
      ]);
      const found = findExamples(model, { owner: 'table', query: '时间格式 UTC+8' });
      expect(found.items).toHaveLength(1);
      expect(found.items).toEqual([expect.objectContaining({ sourceTypes: ['inline', 'query'] })]);
      expect(JSON.stringify(found)).not.toContain('UNRELATED_QUERY');
      expect(findExamples(model, { owner: 'pieChart' }).items).toEqual([]);
    });

    it('目录后读取准确片段及字段契约，不读取无关行或查询', (): void => {
      const { page, read } = fixture(20_000);
      const before = JSON.stringify(page);
      expect(read({ select: 'snippet' }).status).toBe('needs-context');
      expect(read({ select: 'outline' })).toMatchObject({
        page: { schemaVersion: '6.107', id: 'time-example', layout: 'dashboard' },
      });
      expect(read({ select: 'outline' }).items).toHaveLength(2);
      const snippet = read({ select: 'snippet', at: columnAt });
      expect(snippet).toMatchObject({
        complete: true,
        value: { title: '时间', field: { field: 'createdAt', format: { type: 'time' } } },
      });
      const dependencies = read({ select: 'dependencies', at: columnAt });
      expect(dependencies.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'field',
            role: 'understanding',
            field: 'createdAt',
            source: 'records',
            contract: { type: 'string', role: 'dimension' },
          }),
          expect.objectContaining({
            kind: 'source',
            role: 'runtime',
            id: 'records',
            type: 'inline',
          }),
        ]),
      );
      expect(JSON.stringify(dependencies)).not.toMatch(/PRIVATE_ROW_|UNRELATED_QUERY/);
      expect(JSON.stringify(page)).toBe(before);
    });

    it('运行依赖包含实际查询绑定、上游源、参数及缺失引用', (): void => {
      const { page, read } = fixture();
      Reflect.set(page.dataSources, 'records', {
        fields: {},
        source: {
          type: 'query',
          query: {
            body: { dsl_list: [{ secret: 'QUERY_BODY' }] },
            filterBindings: { period: { target: 'time' } },
            paramBindings: { office: { target: 'dimension', queryField: '代表处' } },
            resultBindings: [
              {
                source: 'missing-source',
                field: 'id',
                target: 'dimension',
                queryField: '业务编号',
              },
            ],
          },
        },
      });
      Object.assign(page, { filters: [{ id: 'period', type: 'timeRange' }] });
      const result = read({ select: 'dependencies', at: columnAt });
      expect(result.items).toEqual(
        expect.arrayContaining([
          { kind: 'filter', role: 'runtime', id: 'period', at: '/filters/0' },
          {
            kind: 'param',
            role: 'runtime',
            id: 'office',
            at: '/dataSources/records/source/query/paramBindings/office',
          },
          { kind: 'source', role: 'runtime', id: 'missing-source', missing: true },
          expect.objectContaining({ kind: 'field', field: 'createdAt', missing: true }),
        ]),
      );
      expect(JSON.stringify(result)).not.toContain('QUERY_BODY');
    });

    it('源、行和查询不会因普通片段读取自动返回，显式数据读取可定位单元格', (): void => {
      const { read } = fixture(20_000);
      expect(read({ select: 'snippet', at: '/dataSources/records' }).status).toBe('needs-expand');
      expect(read({ select: 'snippet', at: '/dataSources/records/source/rows' })).toMatchObject({
        status: 'needs-selection',
        required: ['data'],
      });
      expect(read({ select: 'snippet', at: '/dataSources/unrelated/source/query' })).toMatchObject({
        status: 'needs-selection',
        required: ['query'],
      });
      expect(
        read({ select: 'data', at: '/dataSources/records/source/rows/0/createdAt' }).value,
      ).toBe('2026-11-09T18:30:00Z');
      expect((): QueryResult => read({ select: 'query', at: columnAt })).toThrow('requires a query position');
    });

    it('小文件中读取 source 及其父层也不会绕过查询和数据保护', (): void => {
      const { page, read } = fixture();
      Reflect.set(page.dataSources, 'fields', page.dataSources.unrelated);
      const positions = [
        '/dataSources',
        '/dataSources/records',
        '/dataSources/records/source',
        '/dataSources/unrelated',
        '/dataSources/unrelated/source',
        '/dataSources/fields/source',
      ];
      for (const at of positions) {
        const result = read({ select: 'snippet', at });
        expect(result.status).toBe('needs-expand');
        expect(JSON.stringify(result)).not.toMatch(
          /privatePayload|UNRELATED_QUERY|createdAt.*2026/,
        );
      }
      expect(
        read({ select: 'snippet', at: '/dataSources/unrelated/source/query/body' }),
      ).toMatchObject({ status: 'needs-selection', required: ['query'] });
    });

    it('真实时间格式示例的 source.type 标量可继续读取，源对象仍受保护', (): void => {
      const content = readFileSync(
        'packages/page/fixtures/contract-valid/table-time-format.json',
        'utf8',
      );
      const page: typeof import('../../packages/page/fixtures/contract-valid/table-time-format.json') =
        JSON.parse(content);
      const examples = buildExampleIndex(new Map([['examples/table-time-format.json', content]]));
      const model: QueryKnowledge = {
        schemaVersion: page.schemaVersion,
        schema: {},
        topics: {},
        modules: {},
        nodes: [],
        examples,
      };
      const read = (at: string): QueryResult =>
        showExample(
          model,
          { id: 'example:table-time-format', select: 'snippet', at },
          (): typeof import('../../packages/page/fixtures/contract-valid/table-time-format.json') =>
            page,
        );
      expect(read('/dataSources/records/source/type')).toMatchObject({
        complete: true,
        value: 'inline',
      });
      expect(read('/dataSources/records/source')).toMatchObject({ status: 'needs-expand' });
      expect(read('/dataSources/records/source/rows')).toMatchObject({
        status: 'needs-selection',
        required: ['data'],
      });
    });

    it.each(['snippet', 'data', 'query'])(
      '长 %s 标量经预算分页无损重建，编码和源偏移保持准确',
      (select): void => {
        const { page, read } = fixture();
        const text = '中文🙂"\\\n\t'.repeat(1000);
        Reflect.set(page.meta, 'description', text);
        Reflect.set(page.dataSources.records.source.rows[0], 'privatePayload', text);
        Reflect.set(page.dataSources.unrelated.source.query.body.dsl_list[0], 'sql', text);
        const paths: Record<string, string> = {
          snippet: '/meta/description',
          data: '/dataSources/records/source/rows/0/privatePayload',
          query: '/dataSources/unrelated/source/query/body/dsl_list/0/sql',
        };
        const at = requiredFixture(paths[select], 'selected example path');
        const windows = readTextPages(read, { select, at, limit: 2 });
        expect(windows.length).toBeGreaterThan(1);
        expect(windows.map((window): string => window.text).join('')).toBe(text);
        expect(windows[0].start).toBe(0);
        expect(requiredFixture(windows.at(-1), 'at result').end).toBe(text.length);
        windows.forEach((window, index): void => {
          expect(window.length).toBe(text.length);
          expect(window.text).toBe(text.slice(window.start, window.end));
          if (index > 0) {
            expect(window.start).toBe(windows[index - 1].end);
          }
        });
        if (select !== 'snippet') {
          expect(read({ select: 'snippet', at })).toMatchObject({
            status: 'needs-selection',
            required: [select],
          });
        }
      },
    );

    it('按实际数据位置判断 payload，同名 rows 配置与 fields 名称不串层', (): void => {
      const { page, read } = fixture();
      Reflect.set(page.dataSources.records.fields, 'rows', { type: 'string', role: 'dimension' });
      Reflect.set(page.sections[0].components[0].props, 'rows', [
        { label: '呈现配置', valueField: 'createdAt' },
      ]);
      expect(read({ select: 'snippet', at: '/dataSources/records/fields/rows' })).toMatchObject({
        complete: true,
        value: { type: 'string' },
      });
      expect(read({ select: 'snippet', at: '/sections/0/components/0/props/rows' })).toMatchObject({
        complete: true,
        value: [{ label: '呈现配置' }],
      });
      expect((): QueryResult => read({ select: 'data', at: '/sections/0/components/0/props/rows' })).toThrow(
        'requires a data position',
      );
    });

    it('容器内的字段按各自数据槽解析，保留祖先条件入口', (): void => {
      const { page, read } = fixture();
      Reflect.set(page.sections[0].components[0], 'visibleWhen', {
        filter: 'enabled',
        op: 'eq',
        value: true,
      });
      const nested = read({ select: 'dependencies', at: '/sections/0/components/0' });
      expect(nested.items).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'field',
            field: 'createdAt',
            source: 'records',
            contract: { type: 'string', role: 'dimension' },
          }),
        ]),
      );
      const column = read({ select: 'dependencies', at: columnAt });
      expect(column.items).toEqual(
        expect.arrayContaining([
          { kind: 'condition', role: 'runtime', at: '/sections/0/components/0/visibleWhen' },
        ]),
      );
      expect(JSON.stringify(nested)).not.toContain('"missing":true');
    });

    it('包含 section、选中组件自身及父容器条件，循环依赖终止并报告缺失源', (): void => {
      const { page, read } = fixture();
      Reflect.set(page.sections[0], 'visibleWhen', {
        filter: 'section-visible',
        op: 'eq',
        value: true,
      });
      Reflect.set(page.sections[0].components[0], 'visibleWhen', {
        filter: 'tab-visible',
        op: 'eq',
        value: true,
      });
      Reflect.set(page.dataSources, 'records', {
        fields: { createdAt: { type: 'string', role: 'dimension' } },
        source: {
          type: 'query',
          query: {
            resultBindings: [
              { source: 'upstream', field: 'id' },
              { source: 'missing-source', field: 'id' },
            ],
          },
        },
      });
      Reflect.set(page.dataSources, 'upstream', {
        fields: {},
        source: { type: 'query', query: { resultBindings: [{ source: 'records', field: 'id' }] } },
      });
      const result = read({ select: 'dependencies', at: '/sections/0/components/0' });
      expect(result.items).toEqual(
        expect.arrayContaining([
          { kind: 'condition', role: 'runtime', at: '/sections/0/visibleWhen' },
          { kind: 'condition', role: 'runtime', at: '/sections/0/components/0/visibleWhen' },
          expect.objectContaining({ kind: 'source', id: 'upstream' }),
          { kind: 'source', role: 'runtime', id: 'missing-source', missing: true },
        ]),
      );
      expect(
        (result.items as unknown[]).filter((item): boolean =>
          JSON.stringify(item).includes('"kind":"source"'),
        ),
      ).toHaveLength(3);
    });

    it('动态键不能读取原型，未知参数和不适用的 branch 明确拒绝', (): void => {
      const { page, read, model } = fixture();
      Reflect.set(page.sections[0].components[0].props.tabs[0].component, 'data', {
        main: 'constructor',
      });
      const dependencies = read({ select: 'dependencies', at: columnAt });
      expect(dependencies.items).toEqual(
        expect.arrayContaining([
          { kind: 'source', role: 'runtime', id: 'constructor', missing: true },
          expect.objectContaining({ kind: 'field', field: 'createdAt', missing: true }),
        ]),
      );
      for (const at of [
        '/constructor',
        '/__proto__',
        '/dataSources/constructor',
        '/dataSources/__proto__',
      ]) {
        expect((): QueryResult => read({ select: 'snippet', at })).toThrow('Unknown example position');
      }
      expect((): QueryResult => read({ branch: 'time' })).toThrow('Unsupported example show option: branch');
      expect((): QueryResult => read({ owner: 'table' })).toThrow('Unsupported example show option: owner');
      const loadPage = (): typeof page => page;
      expect((): QueryResult =>
        showExample(
          model,
          Object.assign({ id: 'example:time-example' }, { unknown: 'x' }),
          loadPage,
        ),
      ).toThrow('Unsupported example show option: unknown');
      expect((): QueryResult => findExamples(model, { select: 'snippet' })).toThrow(
        'Unsupported example find option: select',
      );
    });

    it('过大对象返回子目录，未知位置与身份错误明确失败', (): void => {
      const { page, read, model } = fixture();
      Object.assign(page.sections[0].components[0], { note: 'LONG_CONFIG'.repeat(500) });
      const result = read({ select: 'snippet', at: '/sections/0/components/0' });
      expect(result.status).toBe('needs-expand');
      expect(result.items).toEqual(
        expect.arrayContaining([expect.objectContaining({ at: '/sections/0/components/0/props' })]),
      );
      expect(JSON.stringify(result)).not.toContain('LONG_CONFIG');
      expect((): QueryResult => read({ select: 'snippet', at: '/sections/9' })).toThrow(
        'Unknown example position',
      );
      expect((): QueryResult => read({ select: 'snippet', at: '/constructor' })).toThrow(
        'Unknown example position',
      );
      const loadPage = (): typeof page => page;
      const wrongPage = (): typeof page => ({ ...page, id: 'wrong' });
      expect((): QueryResult => showExample(model, { id: 'example:missing' }, loadPage)).toThrow(
        'Unknown example',
      );
      expect((): QueryResult =>
        showExample(model, { id: 'example:time-example', select: 'outline' }, wrongPage),
      ).toThrow('identity mismatch');
    });

    it('卡片不加载全文，未提供作者条件或行为证据时不伪造验收状态', (): void => {
      const { model, read } = fixture();
      expect(
        showExample(model, { id: 'example:time-example' }, (): never => {
          throw Error('must not load');
        }),
      ).toMatchObject({ kind: 'example' });
      expect(read({ select: 'applicability' })).toMatchObject({ authorConditions: 'not-provided' });
      expect(read({ select: 'expectations' })).toMatchObject({
        status: 'not-provided',
        verification: { browser: 'not-provided', realData: 'not-provided' },
      });
    });

    it('依赖目录读完即complete，但空目录也不宣称依赖已解决或可移植', (): void => {
      const { page, read } = fixture();
      const regular = read({ select: 'dependencies', at: columnAt });
      expect(regular).toMatchObject({ complete: true, dependenciesResolved: 'not-assessed' });
      Reflect.deleteProperty(page.sections[0].components[0].props.tabs[0].component, 'data');
      const empty = read({ select: 'dependencies', at: tableAt });
      expect(empty).toMatchObject({
        complete: true,
        dependenciesResolved: 'not-assessed',
        transplantReady: 'not-assessed',
        items: [],
      });
      expect(empty.next).toBeUndefined();
    });

    it('片段和依赖携带实际组件owner的已登记规则，不拼入其他模块或宣称满足约束', (): void => {
      const { model, read } = fixture();
      model.schema.definitions = {
        unrelatedLegend: { properties: { type: { const: 'table' } } },
        customTable: { properties: { type: { const: 'table' } } },
        otherWidget: { properties: { type: { const: 'pieChart' } } },
        section: {
          properties: {
            components: {
              items: {
                oneOf: [
                  { $ref: '#/definitions/customTable' },
                  { $ref: '#/definitions/otherWidget' },
                ],
              },
            },
          },
        },
      };
      model.ruleBindings = [
        {
          id: 'local-inputs',
          description: '保留此对象的输入关系',
          owners: ['customTable'],
          valid: [],
          invalid: [],
        },
        {
          id: 'other-inputs',
          description: '无关对象的约束',
          owners: ['otherWidget'],
          valid: [],
          invalid: [],
        },
      ];
      for (const select of ['snippet', 'dependencies']) {
        expect(read({ select, at: columnAt })).toMatchObject({
          contextRules: [{ id: 'rule:local-inputs', description: '保留此对象的输入关系' }],
          transplantReady: 'not-assessed',
        });
        expect(JSON.stringify(read({ select, at: columnAt }))).not.toContain('other-inputs');
      }
      expect(
        read({ select: 'snippet', at: '/dataSources/records/source/type' }),
      ).not.toHaveProperty('contextRules');
    });

    it('旧知识包未登记规则时保持兼容，返回空上下文规则而非补造规则', (): void => {
      const { read } = fixture();
      expect(read({ select: 'snippet', at: columnAt })).toMatchObject({
        contextRules: [],
        transplantReady: 'not-assessed',
      });
    });

    it('只索引完整页面，目录顺序确定，JSON Pointer 对转义键可精确读取', (): void => {
      const { page } = fixture();
      const reference = new Map([
        ['examples/fragment.json', '{"type":"table"}'],
        ['examples/z.json', JSON.stringify(page)],
        ['examples/a.json', JSON.stringify(page)],
      ]);
      expect(buildExampleIndex(reference).map((example): string => example.id)).toEqual([
        'example:a',
        'example:z',
      ]);
      Object.assign(page, { meta: { 'a/b~c': 'escaped' } });
      const entry = buildExampleIndex(new Map([['examples/escaped.json', JSON.stringify(page)]]));
      const model: QueryKnowledge = {
        schemaVersion: '6.107',
        schema: {},
        topics: {},
        modules: {},
        nodes: [],
        examples: entry,
      };
      expect(
        showExample(
          model,
          { id: 'example:escaped', select: 'snippet', at: '/meta/a~1b~0c' },
          (): typeof page => page,
        ).value,
      ).toBe('escaped');
    });
  });
});

describe('local-authoring-semantic-query', (): void => {
  const timeFile = 'references/page-metadata/examples/time.json';
  function example(id: string, file: string): KnowledgeExample {
    return {
      id,
      file,
      pageId: id.slice(8),
      title: id,
      layout: 'dashboard',
      bytes: 20,
      sha256: 'test',
      objects: [],
      sourceTypes: [],
    };
  }
  function model(): QueryKnowledge {
    return {
      schemaVersion: '6.107',
      schema: {},
      topics: {},
      nodes: [],
      examples: [
        example('example:time', timeFile),
        example('example:time-alias', timeFile),
        example('example:enum', 'references/page-metadata/examples/enum.json'),
        example('example:unlinked', 'references/page-metadata/examples/unlinked.json'),
      ],
      modules: {
        // Source order deliberately puts incidental body matches before the actual title.
        enums: {
          file: 'enums.md',
          title: '枚举',
          rules: [],
          examples: ['references/page-metadata/examples/enum.json'],
          semantics: ['## 前端枚举\n\n时间为业务枚举标签之一。'],
        },
        formats: {
          file: 'formats.md',
          title: '字段格式',
          rules: [],
          examples: [timeFile],
          semantics: [
            '## 字段展示\n\n时间可以使用显式格式。',
            '## 时间格式与固定 UTC+8\n\n保持原始输入。',
            '## 时间精度\n\n定义秒与毫秒。',
          ],
        },
        unrelated: {
          file: 'unrelated.md',
          title: '其他上下文',
          rules: [],
          examples: ['elsewhere/time.json'],
          semantics: ['## 时间格式与固定 UTC+8\n\n同名段落属于另一个模块。'],
        },
      },
    };
  }
  function unusedLoader(): never {
    throw new Error('Semantic queries must not load example data');
  }
  function query(document: QueryKnowledge, options: KnowledgeQuery): QueryResult {
    return queryKnowledge(document, 'find', { kind: 'semantic', ...options }, unusedLoader);
  }

  describe('示例关联范围内发现语义', (): void => {
    it('只用模块登记的完整文件路径精确关联，排除同名段落和相同 basename', (): void => {
      const result = findSemantic(model(), { example: 'example:time', query: '时间' });
      expect(result).toMatchObject({ kind: 'semantic', example: 'example:time' });
      expect(result.scope).toContain('module-level');
      expect((result.items as Array<{ owner: string }>).map((item): string => item.owner)).toEqual([
        'formats',
        'formats',
        'formats',
      ]);
      expect(JSON.stringify(result)).not.toMatch(/unrelated|enums|same basename/u);
      expect(
        findSemantic(model(), { example: 'example:time', owner: 'enums', query: '时间' }).items,
      ).toEqual([]);
    });

    it('标题命中优先于更早登记的正文偶然命中，空查询保持确定顺序', (): void => {
      const result = findSemantic(model(), { query: '时间' });
      const items = result.items as Array<{ title: string; owner: string }>;
      expect(items[0].title).toBe('时间格式与固定 UTC+8');
      expect(items.findIndex((item): boolean => item.owner === 'enums')).toBeGreaterThan(
        items.findIndex((item): boolean => item.title === '时间精度'),
      );
      expect(
        (findSemantic(model(), {}).items as Array<{ id: string }>).map((item): string => item.id),
      ).toEqual([
        'semantic:enums:0',
        'semantic:formats:0',
        'semantic:formats:1',
        'semantic:formats:2',
        'semantic:unrelated:0',
      ]);
    });

    it('语义匹配仍在关联范围内按 query 筛选，不把模块关系说成段落关系', (): void => {
      const result = findSemantic(model(), { example: 'example:time', query: '毫秒' });
      expect(result.items).toEqual([
        expect.objectContaining({ id: 'semantic:formats:2', title: '时间精度' }),
      ]);
      expect(findSemantic(model(), { example: 'example:time', query: '枚举标签' }).items).toEqual(
        [],
      );
    });

    it('缺少登记关联不回退全局或按示例 id 猜模块，未知 id 明确报错', (): void => {
      const result = findSemantic(model(), { example: 'example:unlinked', query: '时间' });
      expect(result.items).toEqual([]);
      expect(result.scope).toContain('registered examples');
      expect((): QueryResult => findSemantic(model(), { example: 'example:missing', query: '时间' })).toThrow(
        'Unknown example',
      );
    });

    it('新参数只允许无目标文档的 semantic find', (): void => {
      const document = model();
      for (const kind of ['schema', 'example', 'guide', 'rule', 'component'] as const) {
        expect((): QueryResult =>
          queryKnowledge(document, 'find', { kind, example: 'example:time' }, unusedLoader),
        ).toThrow('only accepted');
      }
      expect((): QueryResult =>
        queryKnowledge(document, 'find', { example: 'example:time' }, unusedLoader),
      ).toThrow('only accepted');
      expect((): QueryResult =>
        queryKnowledge(
          document,
          'show',
          { id: 'semantic:formats:1', example: 'example:time' },
          unusedLoader,
        ),
      ).toThrow('only accepted');
      expect((): QueryResult =>
        queryKnowledge(
          document,
          'find',
          { kind: 'semantic', example: 'example:time' },
          unusedLoader,
          { document: {} },
        ),
      ).toThrow('only accepted');
      expect((): QueryResult =>
        showSemantic(document, { id: 'semantic:formats:1', example: 'example:time' }),
      ).toThrow('accepts');
    });

    it('游标绑定 example 与 query，即使两个示例登记的是同一个文件也不可互换', (): void => {
      const document = model();
      const options = { example: 'example:time', query: '时间', limit: 1 };
      const first = query(document, options);
      expect(first.total).toBe(3);
      expect(first.next).toEqual(expect.any(String));
      expect(query(document, { ...options, cursor: String(first.next) }).offset).toBe(1);
      expect((): QueryResult =>
        query(document, { ...options, example: 'example:time-alias', cursor: String(first.next) }),
      ).toThrow('Stale');
      expect((): QueryResult =>
        query(document, { ...options, query: '毫秒', cursor: String(first.next) }),
      ).toThrow('Stale');
    });
  });
});

describe('local-authoring-example-guides', (): void => {
  function page(id: string, components = ['table']): string {
    return JSON.stringify({
      id,
      sections: [
        {
          id: 'main',
          components: components.map(
            (componentId): { id: string; type: string; props: Record<string, never> } => ({
              id: componentId,
              type: 'table',
              props: {},
            }),
          ),
        },
      ],
    });
  }

  function scenario(id: string, task = 'task'): string {
    return `## ${id}

<!-- example-guide: task=${task}; page=${id}; components=table -->

入口 /pages/${id}

复用用途：格式显示。

参考对象：组件 table。

移植边界：保留查询与筛选。

可观察预期与环境：点击筛选，再导出。

第二步切换 Tab，状态保持。
`;
  }

  function build(text: string, ids = ['first', 'second']): ReturnType<typeof buildExampleGuides> {
    return buildExampleGuides(
      new Map([['pages/demo/README.md', text]]),
      new Map(ids.map((id): [string, string] => [`examples/${id}.json`, page(id)])),
    );
  }

  describe('README example guides', (): void => {
    it('预读发现仅返回显式页面身份并去重，沿用生成的语法与重复关联检查', (): void => {
      const text = [
        '## 旧页\n/pages/unrelated\n',
        scenario('first'),
        scenario('second'),
        scenario('first', 'other'),
      ].join('');
      const readmes = new Map([['pages/demo/README.md', text]]);
      expect(declaredExampleGuidePages(readmes)).toEqual(['first', 'second']);
      expect((): string[] =>
        declaredExampleGuidePages(
          new Map([['README.md', scenario('first').replace('components=table', 'unknown=value')]]),
        ),
      ).toThrow('Unknown or duplicate');
      expect((): string[] =>
        declaredExampleGuidePages(
          new Map([['README.md', scenario('first').replace('components=table', 'page=first')]]),
        ),
      ).toThrow('Unknown or duplicate');
      expect((): string[] =>
        declaredExampleGuidePages(new Map([['README.md', scenario('first') + scenario('first')]])),
      ).toThrow('Duplicate example-guide association');
    });

    it('只提取显式关联，默认候选且不从校验通过推断验证层级', (): void => {
      const index = build(`## 历史\n/pages/first 校验通过、浏览器成功。\n${scenario('first')}`);
      const guide = requiredFixture(index.byPageId.get('first'), 'first')[0];
      expect(index.byPageId.size).toBe(1);
      expect(guide).toMatchObject({
        id: 'guide:first:task',
        route: '/pages/first',
        lifecycle: 'candidate',
        verified: [],
        verification: { basis: 'author-declared', current: 'not-assessed' },
      });
      expect(guide.fields.purpose).toMatchObject({ status: 'provided', summary: '格式显示。' });
      const content = requiredFixture(index.references.get(guide.content.file), 'references entry');
      expect(exampleGuideText(guide, 'expectations', content)).toBe(
        '可观察预期与环境：点击筛选，再导出。\n\n第二步切换 Tab，状态保持。',
      );
      expect(content).not.toContain('浏览器成功');
      expect((): string => exampleGuideText(guide, 'expectations', `${content}changed`)).toThrow(
        'content mismatch',
      );
    });

    it('同一大 README 局部编辑只改变对应页，不把其他章节灌入索引', (): void => {
      const before = build(scenario('first') + scenario('second'));
      const after = build(
        scenario('first').replace('格式显示。', '时间显示。') + scenario('second'),
      );
      expect(after.byPageId.get('second')).toEqual(before.byPageId.get('second'));
      const guide = requiredFixture(before.byPageId.get('second'), 'second')[0];
      expect(after.references.get(guide.content.file)).toBe(
        before.references.get(guide.content.file),
      );
      expect(requiredFixture(after.byPageId.get('first'), 'first')[0].content.sha256).not.toBe(
        requiredFixture(before.byPageId.get('first'), 'first')[0].content.sha256,
      );
      expect(JSON.stringify(before.byPageId.get('second'))).not.toContain('first');
    });

    it('允许同页多个稳定任务与同节多页，各自身份唯一', (): void => {
      const shared = scenario('first').replace(
        '入口 /pages/first',
        '<!-- example-guide: task=shared; page=second; components=table -->\n\n入口 /pages/first 和 /pages/second',
      );
      const index = build(shared + scenario('first', 'other'));
      expect(requiredFixture(index.byPageId.get('first'), 'first').map((guide): string => guide.task)).toEqual(['task', 'other']);
      expect(requiredFixture(index.byPageId.get('second'), 'second')[0].id).toBe('guide:second:shared');
      expect(index.references.size).toBe(3);
    });

    it('缺项保留 not-provided，显式验证仅记录作者声明', (): void => {
      const text =
        '## 缺项\n<!-- example-guide: task=one; page=first; verified=structure,sim -->\n/pages/first\n\n复用用途：用途。\n';
      const guide = requiredFixture(build(text).byPageId.get('first'), 'first')[0];
      expect(guide.fields.references).toEqual({
        status: 'not-provided',
        summary: '',
        passages: [],
      });
      expect(guide.verified).toEqual(['structure', 'sim']);
      expect(guide.verification.current).toBe('not-assessed');
    });

    it('代码围栏及行内标记样例不成为声明，围栏内标题不切断场景', (): void => {
      const sample =
        '## 写法示例\n```md\n<!-- example-guide: task=sample; page=missing -->\n### 示例标题\n~~~\n```\n\n行内 `<!-- example-guide: task=inline; page=missing -->`。\n';
      const index = build(sample + scenario('first'));
      expect([...index.byPageId.keys()]).toEqual(['first']);
      expect(requiredFixture(index.byPageId.get('first'), 'first')[0].task).toBe('task');
    });

    it('作者声明关联实际页面内容，页面变化也不冒充本轮验收', (): void => {
      const text = scenario('first');
      const before = requiredFixture(build(text).byPageId.get('first'), 'first')[0];
      const changed = page('first').replace('"props":{}', '"props":{"title":"changed"}');
      const after = requiredFixture(buildExampleGuides(
        new Map([['pages/demo/README.md', text]]),
        new Map([['examples/first.json', changed]]),
      ).byPageId.get('first'), 'first')[0];
      expect(after.source.pageSha256).not.toBe(before.source.pageSha256);
      expect(after.content).toEqual(before.content);
      expect(after.verification.current).toBe('not-assessed');
    });

    it('推荐要求完整角色、焦点与明确层级，且不隐含真实服务', (): void => {
      const complete = scenario('first').replace(
        'components=table',
        'components=table; lifecycle=recommended; verified=structure',
      );
      expect(requiredFixture(build(complete).byPageId.get('first'), 'first')[0].verified).toEqual(['structure']);
      expect((): ReturnType<typeof build> => build(complete.replace('移植边界：', '边界：'))).toThrow(
        'Incomplete recommended',
      );
      expect((): ReturnType<typeof build> => build(complete.replace('; verified=structure', ''))).toThrow(
        'Incomplete recommended',
      );
    });

    it('分发局部副本把仓内链接与 localhost 入口保留为文字来源', (): void => {
      const input = scenario('first').replace(
        '格式显示。',
        '[页面](first.json)、[入口](http://localhost:5173/pages/first)。',
      );
      const index = build(input);
      const guide = requiredFixture(index.byPageId.get('first'), 'first')[0];
      const content = requiredFixture(index.references.get(guide.content.file), 'references entry');
      expect(content).toContain('页面（原入口：`first.json`）');
      expect(content).toContain('`http://localhost:5173/pages/first`');
      expect(content).not.toMatch(/\]\(/);
    });

    it.each([
      ['page=first', 'page=missing', 'Unknown example-guide page'],
      ['components=table', 'components=missing', 'Unknown example-guide component'],
      ['components=table', 'components=table,table', 'Invalid example-guide list'],
      ['components=table', 'lifecycle=unknown', 'Unknown example-guide lifecycle'],
      ['components=table', 'verified=validated', 'Unknown example-guide verified'],
      ['components=table', 'unrecognized=table', 'Unknown or duplicate'],
      ['components=table', 'page=first', 'Unknown or duplicate'],
      ['task=task', 'task=../bad', 'Invalid example-guide task'],
      ['/pages/first', '/pages/second', 'Missing example-guide route'],
      ['example-guide:', 'example-guide ', 'Malformed example-guide marker'],
    ])('错误声明 %s → %s 阻断生成', (from, to, error): void => {
      expect((): ReturnType<typeof build> => build(scenario('first').replace(from, to))).toThrow(error);
    });

    it('重复关联、页面身份、歧义组件或缺标题均阻断生成', (): void => {
      expect((): ReturnType<typeof build> => build(scenario('first') + scenario('first'))).toThrow(
        'Duplicate example-guide association',
      );
      const readmes = new Map([['README.md', scenario('first')]]);
      expect((): ReturnType<typeof buildExampleGuides> =>
        buildExampleGuides(
          readmes,
          new Map([
            ['a.json', page('first')],
            ['b.json', page('first')],
          ]),
        ),
      ).toThrow('Duplicate example-guide page');
      expect((): ReturnType<typeof buildExampleGuides> =>
        buildExampleGuides(readmes, new Map([['a.json', page('first', ['table', 'table'])]])),
      ).toThrow('Ambiguous example-guide component');
      expect((): ReturnType<typeof build> => build(scenario('first').replace('## first\n', ''))).toThrow(
        'requires a Markdown heading',
      );
    });

    it('消费真实时间格式与枚举维护样板，保留操作、依赖与未验边界', (): void => {
      const pages = new Map([
        [
          'examples/table-presentation-and-columns.json',
          readFileSync('pages/capabilities/table/table-presentation-and-columns.json', 'utf8'),
        ],
        [
          'examples/table-search-and-filters.json',
          readFileSync('pages/capabilities/table/table-search-and-filters.json', 'utf8'),
        ],
      ]);
      const readme = 'pages/capabilities/table/README.md';
      const index = buildExampleGuides(new Map([[readme, readFileSync(readme, 'utf8')]]), pages);
      expect([...index.byPageId.keys()].sort()).toEqual([
        'table-presentation-and-columns',
        'table-search-and-filters',
      ]);
      const searchGuides = requiredFixture(index.byPageId.get('table-search-and-filters'), 'table-search-and-filters');
      const presGuides = requiredFixture(index.byPageId.get('table-presentation-and-columns'), 'table-presentation-and-columns');
      const enums = requiredFixture(searchGuides.find((item): boolean => item.task === 'column-enums'), 'searchGuides entry');
      const placeholder = requiredFixture(searchGuides.find((item): boolean => item.task === 'placeholder-last'), 'searchGuides entry');
      const time = requiredFixture(presGuides.find((item): boolean => item.task === 'time-format'), 'presGuides entry');
      const limit = requiredFixture(presGuides.find((item): boolean => item.task === 'absolute-display-limit'), 'presGuides entry');
      expect(time.components).toEqual(['times']);
      expect(enums.components).toEqual(['business-types']);
      expect(Object.values(time.fields).every((field): boolean => field.status === 'provided')).toBe(true);
      expect(time.fields.boundary.summary).toContain('保留查询、筛选、分页与导出关系');
      expect(enums.fields.expectations.summary).toContain('真实查询的下推行为另');
      expect(time.verified).toEqual([]);
      expect(index.references.get(time.content.file)).not.toContain('无行键子表');
      expect(placeholder.components).toEqual(['thpl-static-true', 'thpl-dynamic-true']);
      expect(placeholder.fields.expectations.summary).toContain('`--` 均在最后');
      expect(limit.components).toEqual(['limit-table', 'compact-limit-table']);
      expect(limit.fields.expectations.summary).toContain('650 显示绿色 `↑ > 500`');
    });
  });
});
