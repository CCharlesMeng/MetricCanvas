import type { JsonObject } from '../../packages/page/src/query';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { requiredFixture } from '../fixtures/required-fixture';
import {
  scanPageData,
  markdownBlocks,
  findBlocks,
  draftAnalysis,
  checkAnalysis,
  hashBytes,
} from '../../tools/scripts/local-authoring/local-authoring-data-analysis';
import { scopePageData } from '../../tools/scripts/local-authoring/local-authoring-data-scope';
import {
  knowledgeSelection,
  topicClosure,
  validateSemanticHeadings,
} from '../../tools/scripts/local-authoring/local-authoring-knowledge';
import {
  decodeKnowledge,
  encodeKnowledge,
} from '../../tools/scripts/local-authoring/local-authoring-knowledge-core';
import { queryKnowledge } from '../../tools/scripts/local-authoring/local-authoring-query';
import { parsePage } from '../../packages/page/src/validate';

type PieField = string | { data: string; field: string };
interface DraftEntry {
  matching: string;
  metricName?: string;
  reason?: string;
  missing: string[];
  evidence: Array<{ from: number; to: number; quote: string }>;
}

interface SeriesComponent {
  id: string;
  type: string;
  props: {
    title?: string | object;
    variant?: string;
    identity?: object;
    categoryField?: PieField;
    valueField?: PieField;
    columns?: Array<{ field: PieField } | { kind: 'group'; children: object[] }>;
  };
}
interface SeriesInput {
  sections: Array<{ id: string; components: SeriesComponent[] }>;
}

describe('local-authoring-tools', (): void => {
  const source = 'metriccanvas-authoring/skill/metriccanvas-local-authoring';
  const model = decodeKnowledge(
    readFileSync(`${source}/references/authoring-knowledge/model.json`, 'utf8'),
  );
  type DemoPage =
    typeof import('../../tools/fixtures/local-authoring-data/frozen-pages/local-authoring-knowledge-demo.json');
  type DemoSource = DemoPage['dataSources']['business-summary'];
  type DemoComponent = DemoPage['sections'][number]['components'][number];
  interface TabFixture {
    id: string;
    type: 'tabContainer';
    layout: { span: number };
    props: {
      tabs: Array<{ id: string; label: string; component: DemoComponent | TabFixture | undefined }>;
    };
  }
  interface SummaryFixture {
    id: string;
    type: 'aiSummary';
    layout: { span: number };
    props: { promptTemplate: string; relatedDataSources: string[] };
  }
  interface MutableCard {
    id: string;
    type: string;
    layout: { span: number };
    data: { main: string; compare?: string };
    props: {
      rows: Array<{
        valueField:
          | { data: string; field: string; format: string }
          | {
              byFilter: {
                filterId: string;
                cases: Record<string, string | { data: string; field: string }>;
              };
            };
      }>;
    };
    visibleWhen?: { filter: string; part: string; op: string; value: string };
  }
  interface AnalysisPage {
    id: string;
    dataSources: Record<
      string,
      Omit<DemoSource, 'fields'> & {
        fields: Pick<DemoSource['fields'], 'amount'> & Partial<DemoSource['fields']>;
      }
    >;
    sections: Array<{ components: DemoComponent[] }>;
  }

  const page: AnalysisPage = JSON.parse(
    readFileSync(
      'tools/fixtures/local-authoring-data/frozen-pages/local-authoring-knowledge-demo.json',
      'utf8',
    ),
  );
  const md = readFileSync('tools/fixtures/local-authoring-data/metrics.md', 'utf8');
  const pageText = JSON.stringify(page);
  const isolated = mkdtempSync(path.join(tmpdir(), 'local-authoring-tools-'));
  const run = (script: string, args: string[]): SpawnSyncReturns<string> => {
    let cmd: string;
    if (script === 'analyze-data') {
      cmd = 'analyze';
    } else if (script === 'read-knowledge') {
      cmd = 'knowledge';
    } else {
      cmd = script;
    }
    return spawnSync(
      process.execPath,
      [path.join(isolated, 'skill/scripts/cli.mjs'), cmd, ...args],
      { cwd: tmpdir(), encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } },
    );
  };
  beforeAll((): void => cpSync(source, path.join(isolated, 'skill'), { recursive: true }));
  afterAll((): void => rmSync(isolated, { recursive: true, force: true }));

  type ScopedComponent = {
    id: string;
    type: string;
    visibleWhen?: { filter: string; op: string; value: string };
    props: Record<string, unknown>;
  };
  type ScopedSection = { id: string; components: ScopedComponent[] };
  type ScopedPage = {
    sections: ScopedSection[];
    detailViews?: ScopedSection[];
    filters?: Array<{ id: string; type: string; dimension: string }>;
    params?: Array<{ id: string; value: number }>;
    dataSources: Record<
      string,
      {
        fields: Record<string, object>;
        compute?: Array<{ op: string; source: string }>;
        source: {
          type: string;
          rows?: object[];
          query?: object;
          members?: Record<string, { source: string }>;
        };
      }
    >;
  };

  const scopedPage = (): ScopedPage =>
    JSON.parse(
      readFileSync(
        'tools/fixtures/local-authoring-data/frozen-pages/local-authoring-scoped-data-demo.json',
        'utf8',
      ),
    );
  const scopedScan = (
    document: Parameters<typeof scanPageData>[0],
    ids: string[],
  ): ReturnType<typeof scopePageData> =>
    scopePageData(document, scanPageData(document, model.schema), ids);

  describe('局部读取保持共享消费者与完整验收边界', (): void => {
    it('只读相关源及两表用数，剔除独立内容与所有数据行', (): void => {
      const document = scopedPage();
      const before = JSON.stringify(document);
      const scan = scopedScan(document, ['region-table']);
      expect(Object.keys(scan.sources)).toEqual(['voice-closure']);
      expect(scan.selectedComponents.map((c): string => c.id)).toEqual(['region-table']);
      expect(scan.consumers.map((c): string => c.id)).toEqual(['region-table', 'review-table']);
      expect(scan.uses.filter((use): boolean => use.field === 'rate').map((use): string => use.componentId)).toEqual(
        ['region-table', 'review-table'],
      );
      expect(JSON.stringify(scan)).not.toContain('东区');
      expect(JSON.stringify(scan)).not.toContain('999');
      expect(JSON.stringify(document)).toBe(before);
    });
    it('重复选择去重，容器选中其子项，保留祖先条件与全页诊断', (): void => {
      const document = scopedPage();
      const children = document.sections[0].components;
      document.sections[0].components = [
        {
          id: 'group',
          type: 'compositeCard',
          visibleWhen: { filter: 'region', op: 'eq', value: 'east' },
          props: { components: children },
        },
      ];
      document.sections[1].components[0].type = 'unknown';
      document.filters = [{ id: 'region', type: 'select', dimension: 'region' }];
      document.params = [{ id: 'year', value: 2026 }];
      const scan = scopedScan(document, ['group', 'group']);
      expect(scan.selectedComponents.map((c): string => c.id)).toEqual([
        'group',
        'region-table',
        'review-table',
      ]);
      expect(scan.scope.requestedComponents).toEqual(['group']);
      expect(scan.filters).toEqual(document.filters);
      expect(scan.params).toEqual(document.params);
      expect(scan.diagnostics.some((d): boolean => d.type === 'UNKNOWN_COMPONENT')).toBe(true);
      expect(
        scopedScan(document, ['region-table']).uses.some(
          (use): boolean => use.componentId === 'group' && use.kind === 'filter-reference',
        ),
      ).toBe(true);
    });
    it('沿查询结果、计算和组合源引用展开，循环终止并保留缺失源诊断', (): void => {
      const document = scopedPage();
      document.dataSources['voice-closure'].compute = [{ op: 'joinAggregate', source: 'upstream' }];
      document.dataSources.upstream = {
        source: { type: 'inline', rows: [{ hidden: 'secret' }] },
        fields: {},
      };
      document.dataSources.dependent = {
        fields: {},
        source: {
          type: 'query',
          query: { resultBindings: [{ source: 'voice-closure' }], initial: [{ hidden: 'secret' }] },
        },
      };
      document.dataSources.combined = {
        fields: {},
        source: {
          type: 'pagedJoin',
          members: { a: { source: 'dependent' }, b: { source: 'missing' } },
        },
      };
      document.dataSources.upstream.compute = [{ op: 'joinAggregate', source: 'voice-closure' }];
      const scan = scopedScan(document, ['region-table']);
      expect(scan.scope.sourceIds).toEqual(
        expect.arrayContaining(['voice-closure', 'upstream', 'dependent', 'combined', 'missing']),
      );
      expect(Object.keys(scan.sources)).not.toContain('independent-summary');
      expect(scan.diagnostics).toContainEqual({ type: 'UNKNOWN_SOURCE', source: 'missing' });
      expect(JSON.stringify(scan)).not.toContain('secret');
    });
    it('静态组件不拉入无关源，详情视图中的共享消费者仍被找到', (): void => {
      const document = scopedPage();
      document.sections.push({
        id: 'notes',
        components: [{ id: 'note', type: 'text', props: { content: '说明' } }],
      });
      document.detailViews = [
        {
          id: 'detail',
          components: [{ ...document.sections[0].components[1], id: 'detail-table' }],
        },
      ];
      expect(Object.keys(scopedScan(document, ['note']).sources)).toEqual([]);
      expect(scopedScan(document, ['region-table']).consumers.map((c): string => c.id)).toContain(
        'detail-table',
      );
      expect(scopedScan(document, ['detail-table']).selectedComponents[0].path).toBe(
        '/detailViews/0/components/0',
      );
    });
    it('未知或重复组件身份明确失败，不能返回假成功的空范围', (): void => {
      const document = scopedPage();
      expect((): ReturnType<typeof scopedScan> => scopedScan(document, ['missing'])).toThrow(
        'expected one component, found 0',
      );
      document.sections[0].components[1].id = 'region-table';
      expect((): ReturnType<typeof scopedScan> => scopedScan(document, ['region-table'])).toThrow(
        'expected one component, found 2',
      );
    });
    it('新增共享消费者携带其比较槽、祖先条件和其他引用的完整上下文', (): void => {
      const document = scopedPage();
      const shared = {
        id: 'shared-card',
        type: 'metricCard',
        data: { main: 'voice-closure', compare: 'independent-summary' },
        props: {
          rows: [
            { label: '闭环率', valueField: 'rate' },
            { label: '比较', valueField: { data: 'compare', field: 'count' } },
          ],
        },
      };
      document.sections.push({
        id: 'shared',
        components: [
          {
            id: 'shared-parent',
            type: 'compositeCard',
            visibleWhen: { filter: 'region', op: 'eq', value: 'east' },
            props: { components: [shared] },
          },
        ],
      });
      const scan = scopedScan(document, ['region-table']);
      expect(Object.keys(scan.sources)).toEqual(['voice-closure', 'independent-summary']);
      expect(
        scan.uses.some(
          (use): boolean =>
            use.componentId === 'shared-card' && use.slot === 'compare' && use.field === 'count',
        ),
      ).toBe(true);
      expect(
        scan.uses.some(
          (use): boolean => use.componentId === 'shared-parent' && use.kind === 'filter-reference',
        ),
      ).toBe(true);
      expect(scan.consumers.map((c): string => c.id)).toContain('other-card');
    });
    it('仓外支持多组件扫描，报告命令拒绝范围参数，原文件保持不变', (): void => {
      const file = path.join(isolated, 'scope.json');
      const content = JSON.stringify(scopedPage());
      writeFileSync(file, content);
      const result = run('analyze-data', [
        'scan',
        '--page',
        file,
        '--component',
        'region-table',
        '--component',
        'review-table',
      ]);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).selectedComponents.map((c: { id: string }): string => c.id)).toEqual(
        ['region-table', 'review-table'],
      );
      for (const command of ['draft', 'check', 'prepare']) {
        const rejected = run('analyze-data', [
          command,
          '--page',
          file,
          '--component',
          'region-table',
        ]);
        expect(rejected.status).toBe(2);
        expect(rejected.stderr).toContain('full-page coverage');
      }
      expect(readFileSync(file, 'utf8')).toBe(content);
      // Four isolated CLI launches retain their individual 10s process deadlines.
    }, 40_000);
  });

  describe('按需协议知识', (): void => {
    it('压缩知识使用与平台无关的 gzip 头，并兼容已有平台编码', (): void => {
      const content = encodeKnowledge(model);
      const envelope: { data: string } = JSON.parse(content);
      const compressed = Buffer.from(envelope.data, 'base64');
      expect(compressed[9]).toBe(255); // RFC 1952 OS=unknown; Darwin=19 and Unix=3 must not leak into artifact hashes.
      expect(compressed.readUInt32LE(4)).toBe(0);
      for (const os of [3, 19, 255]) {
        const legacy = Buffer.from(compressed);
        legacy[9] = os;
        const decoded = decodeKnowledge(
          JSON.stringify({ ...envelope, data: legacy.toString('base64') }),
        );
        expect(decoded).toEqual(model);
        expect(encodeKnowledge(decoded)).toBe(content);
      }
    });
    it('压缩知识可无损还原，损坏的编码明确失败', (): void => {
      expect(decodeKnowledge(encodeKnowledge(model))).toEqual(model);
      expect((): ReturnType<typeof decodeKnowledge> => decodeKnowledge('{"encoding":"unknown","data":""}')).toThrow(
        'Invalid knowledge encoding',
      );
      expect((): ReturnType<typeof decodeKnowledge> => decodeKnowledge('{"encoding":"gzip-base64","data":"broken"}')).toThrow();
    });
    it('知识文件按字节限制输入', (): void => {
      const padded = encodeKnowledge(model).padEnd(2_000_001, ' ');
      expect((): typeof model => decodeKnowledge(padded)).toThrow('Knowledge envelope too large');
    });
    it('知识文件解压时限制 JSON 字节数', (): void => {
      const data = gzipSync('{}'.padEnd(8_000_001, ' ')).toString('base64');
      const envelope = JSON.stringify({ encoding: 'gzip-base64', data });
      expect((): typeof model => decodeKnowledge(envelope)).toThrow(
        expect.objectContaining({ code: 'ERR_BUFFER_TOO_LARGE' }),
      );
    });
    it('新增或重命名语义章节要求显式复核路由，而不是悄悄漏读', (): void => {
      expect((): void => validateSemanticHeadings('x.md', ['# X', '## New\nrule'], [])).toThrow(
        'page/reference/x.md',
      );
      expect((): void => validateSemanticHeadings('x.md', ['# X', '## New\nrule'], ['Old'])).toThrow(
        'semantic headings changed',
      );
      expect((): void =>
        validateSemanticHeadings('x.md', ['# X', '## New\nrule'], ['New']),
      ).not.toThrow();
    });
    it('接口帮助无需加载全部知识或阅读压缩脚本', (): void => {
      expect(JSON.parse(run('read-knowledge', ['--help']).stdout).commands.length).toBeGreaterThan(
        0,
      );
      expect(JSON.parse(run('analyze-data', ['--help']).stdout).sideEffects).toContain(
        'never writes',
      );
    });
    it('窄属性保留父约束、语义与未展开引用，避免整册加载', (): void => {
      const result = knowledgeSelection(model, ['table.width']) as {
        nodes: Array<{ pointer: string; facts: Record<string, unknown> }>;
        semantics: Array<{ blocks: string[] }>;
        scope: string;
      };
      const width = result.nodes.find((node): boolean => node.pointer.endsWith('/properties/width'));
      if (!width) {
        throw Error('Expected a width schema node');
      }
      expect(width.facts.minimum).toBe(1);
      expect(result.nodes.some((n): boolean => n.pointer.endsWith('/properties/pagination'))).toBe(false);
      expect(result.semantics[0].blocks.join('\n')).toContain('columns');
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(16384);
      expect(result.scope).toContain('partial');
    });
    it('多主题去重，循环和未知主题明确失败', (): void => {
      expect(topicClosure(model, ['table.width', 'table.width'])).toEqual(['table.width']);
      expect((): string[] => topicClosure(model, ['missing'])).toThrow('Unknown topic');
      const changed = structuredClone(model);
      changed.topics['table.width'].dependencies = ['table.width'];
      expect((): string[] => topicClosure(changed, ['table.width'])).toThrow('Cyclic');
    });
    it('旧主题保持完整，新定点接口遵守小读预算，全部模块可发现语义', (): void => {
      const map: typeof import('../../docs/page-metadata/reference-map.json') = JSON.parse(
        readFileSync('docs/page-metadata/reference-map.json', 'utf8'),
      );
      for (const [id, topic] of Object.entries(map.authoringTopics) as Array<
        [string, { roots: string[] }]
      >) {
        expect((knowledgeSelection(model, [id]) as { topics: string[] }).topics).toContain(id);
        for (const pointer of topic.roots) {
          const selected = queryKnowledge(
            model,
            'show',
            { id: `schema:${pointer}`, select: 'shape' },
            (): never => {
              throw new Error('Schema query must not load examples');
            },
          );
          expect(Buffer.byteLength(JSON.stringify(selected)) + 1, id).toBeLessThanOrEqual(2048);
        }
      }
      for (const [id, module] of Object.entries(model.modules)) {
        const sections = new Set(
          Object.values(model.topics)
            .filter((t): boolean => t.module === id)
            .flatMap((t): number[] => t.sections),
        );
        expect(sections.size, id).toBe(module.semantics.length);
      }
    });
    it('仓外脚本可查阅，混装哈希失败且不输出全量知识', (): void => {
      const result = run('read-knowledge', ['show', '--topic', 'table.width']);
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).topics).toEqual(['table.width']);
      expect(run('read-knowledge', ['show', '--topic', 'unknown']).status).toBe(1);
      const file = path.join(isolated, 'skill/references/authoring-knowledge/model.json');
      const original = readFileSync(file);
      writeFileSync(file, Buffer.concat([original, Buffer.from(' ')]));
      try {
        expect(run('read-knowledge', ['show', '--topic', 'table.width']).status).toBe(2);
      } finally {
        writeFileSync(file, original);
      }
    });
  });

  describe('页面用数和指标材料', (): void => {
    it('嵌套图例与表格同名时仍识别真实组件及其字段', (): void => {
      const fixture: SeriesInput = JSON.parse(
        readFileSync('pages/capabilities/chart/charts-presentation-and-series.json', 'utf8'),
      );
      const section = requiredFixture(
        fixture.sections.find((s: { id: string }): boolean => s.id === 'left'),
        'left section',
      );
      const component = requiredFixture(
        section.components.find((c: { id: string }): boolean => c.id === 'left-pie'),
        'left pie',
      );
      const category = requiredFixture(component.props.categoryField, 'pie category');
      const value = requiredFixture(component.props.valueField, 'pie value');
      component.type = 'table';
      component.props = { columns: [{ field: category }, { field: value }] };
      fixture.sections = [{ id: 'table', components: [component] }];
      const scan = scanPageData(fixture, model.schema);
      expect(scan.diagnostics).toEqual([]);
      expect(scan.uses.filter((use): boolean => use.kind === 'field').map((use): string | undefined => use.field)).toEqual([
        category,
        value,
      ]);
    });

    it('合流后的独立筛选按钮组可查阅，卡内与正文绑定均被发现', (): void => {
      const result = knowledgeSelection(model, ['filterGroup.core']) as {
        semantics: Array<{ blocks: string[] }>;
      };
      expect(result.semantics[0].blocks.join('\n')).toContain('旧图表 `props.filter` 已移除');
      const fixture: typeof import('../../pages/capabilities/filters/filters-controls-exclusions-and-visibility.json') =
        JSON.parse(
          readFileSync(
            'pages/capabilities/filters/filters-controls-exclusions-and-visibility.json',
            'utf8',
          ),
        );
      const scan = scanPageData(fixture, model.schema);
      expect(scan.diagnostics).toEqual([]);
      const filterIds = scan.uses
        .filter((use): boolean => use.componentType === 'filterGroup')
        .map((use): string | undefined => use.declaration?.filterId);
      expect(filterIds).toContain('fgs-channel');
      expect(filterIds).toContain('card-region');
    });
    it('递归覆盖容器，保留字段标签，不把初始行或演示行传给模型', (): void => {
      const scan = scanPageData(page, model.schema);
      expect(scan.uses.filter((use): string | undefined => use.field).map((use): string | undefined => use.field)).toContain('amount');
      expect(
        scan.uses.find((use): boolean => use.field === 'amount' && use.componentId === 'amount-card')?.label,
      ).toBe('签约金额');
      expect(scan.diagnostics).toEqual([]);
      expect(JSON.stringify(scan)).not.toContain('华东示范区');
      const nested: { sections: Array<{ components: Array<DemoComponent | TabFixture> }> } =
        structuredClone(page);
      const table = nested.sections[0].components.pop();
      nested.sections[0].components.push({
        id: 'tabs',
        type: 'tabContainer',
        layout: { span: 12 },
        props: { tabs: [{ id: 'one', label: '明细', component: table }] },
      });
      expect(
        scanPageData(nested, model.schema).uses.some((use): boolean =>
          use.path.includes('/tabs/0/component/'),
        ),
      ).toBe(true);
    });
    it('多槽、筛选分支、行条件、动态文字及关联数据保留各自来源', (): void => {
      const document: Omit<AnalysisPage, 'sections'> & {
        sections: Array<{ components: Array<DemoComponent | SummaryFixture> }>;
      } = structuredClone(page);
      const card = document.sections[0].components[0] as MutableCard;
      card.data.compare = 'other';
      document.dataSources.other = structuredClone(document.dataSources['business-summary']);
      card.props.rows[0].valueField = {
        byFilter: {
          filterId: 'currency',
          cases: { CNY: 'amount', USD: { data: 'compare', field: 'amount' } },
        },
      };
      card.visibleWhen = { filter: 'region', part: 'value', op: 'eq', value: 'CN' };
      document.sections[0].components.push({
        id: 'ai',
        type: 'aiSummary',
        layout: { span: 12 },
        props: { promptTemplate: 'summary', relatedDataSources: ['other'] },
      });
      const scan = scanPageData(document, model.schema);
      expect(
        scan.uses.some(
          (use): boolean => use.slot === 'compare' && use.source === 'other' && use.field === 'amount',
        ),
      ).toBe(true);
      expect(scan.uses.some((use): boolean => use.kind === 'related-data' && use.source === 'other')).toBe(
        true,
      );
      expect(scan.uses.some((use): boolean => use.kind === 'filter-reference')).toBe(true);
    });
    it('未知组件与损坏引用给出诊断，不静默忽略', (): void => {
      const changed = structuredClone(page);
      changed.sections[0].components[0].type = 'unknown';
      expect(scanPageData(changed, model.schema).diagnostics[0].type).toBe('UNKNOWN_COMPONENT');
      changed.sections[0].components[0].type = 'metricCard';
      changed.sections[0].components[0].data.main = 'missing';
      expect(
        scanPageData(changed, model.schema).diagnostics.some((d): boolean => d.type === 'UNKNOWN_FIELD'),
      ).toBe(true);
    });
    it('MD 分块保留行号，代码块中的标题不是新章节；检索不把同名候选消歧', (): void => {
      const blocks = markdownBlocks(md);
      for (const block of blocks) {
        expect(
          md
            .split('\n')
            .slice(block.from - 1, block.to)
            .join('\n'),
        ).toBe(block.text);
      }
      expect(findBlocks(blocks, ['签约金额'], 30).blocks.length).toBeGreaterThan(1);
      expect(markdownBlocks('# A\n```\n# code\n```\n## B').some((b): boolean => b.heading === 'code')).toBe(
        false,
      );
      expect(findBlocks(blocks, ['签约金额'], 1).omittedMatches).toBeGreaterThan(0);
    });
    it('草稿覆盖全部字段位置、去重共性问题；同名命中仍未匹配/未执行', (): void => {
      const draft = draftAnalysis(page, model.schema, hashBytes(pageText), md);
      expect(
        draft.entries.every(
          (e: { matching: string; execution: string }): boolean =>
            e.matching === 'unresolved' && e.execution === 'not-run',
        ),
      ).toBe(true);
      expect(draft.gaps.length).toBeLessThan(draft.entries.length);
      expect(checkAnalysis(draft, draft, md)).toEqual([]);
    });
    it.each(['stale', 'missing-use', 'quote', 'range', 'attest', 'gap', 'duplicate', 'identity'])(
      '拒绝错误报告：%s',
      (mode): void => {
        const draft = draftAnalysis(page, model.schema, hashBytes(pageText), md);
        const report = structuredClone(draft);
        if (mode === 'stale') {
          report.mdSha256 = 'old';
        }
        if (mode === 'missing-use') {
          report.entries.pop();
        }
        if (mode === 'quote') {
          report.entries[0].evidence = [{ from: 1, to: 2, quote: '不存在的原文' }];
        }
        if (mode === 'range') {
          report.entries[0].evidence = [{ from: 0, to: 9999, quote: 'fake' }];
        }
        if (mode === 'attest') {
          report.entries[0].execution = 'verified';
        }
        if (mode === 'gap') {
          report.gaps = [];
        }
        if (mode === 'duplicate') {
          report.entries.push(report.entries[0]);
        }
        if (mode === 'identity') {
          report.entries[0].use.source = 'other';
        }
        expect(checkAnalysis(report, draft, md).length).toBeGreaterThan(0);
      },
    );
    it('有据匹配可形成静态查询候选，仍不冒充执行；无据 queryField 被拒绝', (): void => {
      const single = structuredClone(page);
      single.sections[0].components = single.sections[0].components.slice(0, 1);
      const data = single.dataSources['business-summary'];
      data.fields = { amount: data.fields.amount };
      const file = path.join(isolated, 'single.json');
      const doc = path.join(isolated, 'candidate.md');
      const reportFile = path.join(isolated, 'matched.json');
      const proposals = path.join(isolated, 'query.json');
      const content = JSON.stringify(single);
      writeFileSync(file, content);
      writeFileSync(doc, md);
      const report = draftAnalysis(single, model.schema, hashBytes(content), md);
      for (const entry of report.entries as DraftEntry[]) {
        entry.matching = 'matched';
        entry.metricName = '当期签约金额';
        entry.reason = '本夹具指定当期口径，引用已声明的 DQE 标识';
        entry.missing = [];
        entry.evidence = [{ from: 3, to: 10, quote: 'DQE 指标：contract_amount' }];
      }
      report.gaps = [];
      writeFileSync(reportFile, JSON.stringify(report));
      const definition = {
        fields: { amount: { ...data.fields.amount, queryField: 'contract_amount' } },
        source: {
          type: 'query',
          query: {
            language: 'dqe',
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['contract_amount'],
                  filter: { dims: [], metrics: [] },
                },
              ],
            },
          },
        },
      };
      writeFileSync(proposals, JSON.stringify({ 'business-summary': definition }));
      const args = [
        'prepare',
        '--page',
        file,
        '--md',
        doc,
        '--report',
        reportFile,
        '--proposals',
        proposals,
      ];
      const result = run('analyze-data', args);
      expect(result.status, result.stdout + result.stderr).toBe(0);
      expect(JSON.parse(result.stdout).execution).toBe('not-run');
      definition.fields.amount.queryField = 'invented';
      writeFileSync(proposals, JSON.stringify({ 'business-summary': definition }));
      expect(run('analyze-data', args).status).toBe(1);
      expect(readFileSync(file, 'utf8')).toBe(content);
    });
    it('仓外 draft/check/prepare 不修改页面；未解决匹配阻止候选', (): void => {
      const file = path.join(isolated, `${page.id}.json`);
      const doc = path.join(isolated, 'metrics.md');
      const reportFile = path.join(isolated, 'report.json');
      const proposals = path.join(isolated, 'proposals.json');
      writeFileSync(file, pageText);
      writeFileSync(doc, md);
      const args = ['--page', file, '--md', doc];
      const result = run('analyze-data', ['draft', ...args]);
      expect(result.status, result.stderr).toBe(0);
      writeFileSync(reportFile, result.stdout);
      expect(run('analyze-data', ['check', ...args, '--report', reportFile]).status).toBe(0);
      writeFileSync(
        proposals,
        JSON.stringify({ 'business-summary': page.dataSources['business-summary'] }),
      );
      const candidate = run('analyze-data', [
        'prepare',
        ...args,
        '--report',
        reportFile,
        '--proposals',
        proposals,
      ]);
      expect(candidate.status, candidate.stderr).toBe(1);
      expect(JSON.parse(candidate.stdout).pageUnchanged).toBe(true);
      expect(readFileSync(file, 'utf8')).toBe(pageText);
    });
  });
});

describe('local-authoring-row-expansion', (): void => {
  const schema: { definitions: Record<string, JsonObject> } = JSON.parse(
    readFileSync(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/schema.json',
      'utf8',
    ),
  );
  type ExpansionPage = MutableCustomerPage & {
    dataSources: {
      customers: {
        fields: { orders: { items: { fields: Record<string, Record<string, unknown>> } } };
      };
    };
    sections: Array<{
      components: Array<{
        props: {
          rowExpansion: {
            data: { type: string; bindings?: Record<string, { source: string; id: string }> };
            table: { columns: object[] };
          };
        };
      }>;
    }>;
  };
  type PrepareResult = {
    status: number | null;
    receipt: {
      errors: string[];
      execution: string;
      dataSources: { customers: MutableCustomerSource };
    };
  };

  const fixture = (kind: string): ExpansionPage =>
    JSON.parse(
      readFileSync(
        `tools/fixtures/local-authoring-data/frozen-pages/table-row-expansion-${kind}.json`,
        'utf8',
      ),
    );
  const expansionPath = '/sections/0/components/0/props/rowExpansion';
  const isolated = mkdtempSync(path.join(tmpdir(), 'local-authoring-row-expansion-'));
  beforeAll((): void =>
    cpSync(
      'metriccanvas-authoring/skill/metriccanvas-local-authoring',
      path.join(isolated, 'skill'),
      { recursive: true },
    ),
  );
  afterAll((): void => rmSync(isolated, { recursive: true, force: true }));
  const aliases: Record<string, string> = {
    'customer-id': 'customer_id',
    'customer-name': 'customer_name',
    amount: 'parent_total',
    orders: 'orders',
    'order-id': 'order_id',
    product: 'product',
  };
  const mappingText = [
    'customer_id',
    'customer_name',
    'parent_total',
    'orders',
    'nested_total',
    'order_id',
    'product',
  ].join('\n');

  type MutableCustomerSource = {
    fields: Record<
      string,
      Record<string, unknown> & { items?: { fields: Record<string, Record<string, unknown>> } }
    >;
    source: {
      type: string;
      resultScope?: string;
      query: {
        language: string;
        body: {
          dsl_list: Array<{ output_dims: string[]; output_metrics: string[]; filter: unknown }>;
        };
      };
    };
  };
  type MutableCustomerPage = {
    id: string;
    dataSources: { customers: MutableCustomerSource };
    sections: Array<{ components: Array<{ props: Record<string, unknown> }> }>;
  };
  type AnalysisEntry = {
    use: { field: string; recordListField?: string; path: string };
    fieldContract: unknown;
    missing: string[];
  };

  function matchedReport(page: MutableCustomerPage): ReturnType<typeof draftAnalysis> {
    const report = draftAnalysis(page, schema, hashBytes(JSON.stringify(page)), mappingText);
    for (const entry of report.entries as AnalysisEntry[]) {
      const alias =
        entry.use.recordListField && entry.use.field === 'amount'
          ? 'nested_total'
          : aliases[entry.use.field];
      const line = mappingText.split('\n').indexOf(alias) + 1;
      Object.assign(entry, {
        matching: 'matched',
        metricName: entry.use.field,
        reason: '引用该字段上下文的显式映射',
        evidence: [{ from: line, to: line, quote: alias }],
        missing: [],
      });
    }
    report.gaps = [];
    expect(checkAnalysis(report, report, mappingText)).toEqual([]);
    return report;
  }

  function queryCandidate(page: MutableCustomerPage): MutableCustomerSource {
    const candidate = structuredClone(page.dataSources.customers);
    for (const id of Object.keys(candidate.fields)) {
      candidate.fields[id].queryField = aliases[id];
    }
    for (const id of Object.keys(requiredFixture(candidate.fields.orders.items, 'items').fields)) {
      requiredFixture(candidate.fields.orders.items, 'items').fields[id].queryField =
        id === 'amount' ? 'nested_total' : aliases[id];
    }
    candidate.source = {
      type: 'query',
      resultScope: 'complete',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: ['customer_id', 'customer_name', 'orders'],
              output_metrics: ['parent_total'],
              filter: { dims: [], metrics: [] },
            },
          ],
        },
      },
    };
    return candidate;
  }

  function runPrepare(page: MutableCustomerPage, definition: ReturnType<typeof queryCandidate>): PrepareResult {
    const directory = mkdtempSync(path.join(isolated, 'case-'));
    const pageFile = path.join(directory, `${page.id}.json`);
    const mdFile = path.join(directory, 'metrics.md');
    const reportFile = path.join(directory, 'report.json');
    const proposalsFile = path.join(directory, 'proposals.json');
    const content = JSON.stringify(page);
    writeFileSync(pageFile, content);
    writeFileSync(mdFile, mappingText);
    writeFileSync(reportFile, JSON.stringify(matchedReport(page)));
    writeFileSync(proposalsFile, JSON.stringify({ customers: definition }));
    expect(parsePage({ ...page, dataSources: { customers: definition } }).ok).toBe(true);
    const result = spawnSync(
      process.execPath,
      [
        path.join(isolated, 'skill/scripts/cli.mjs'),
        'analyze',
        'prepare',
        '--page',
        pageFile,
        '--md',
        mdFile,
        '--report',
        reportFile,
        '--proposals',
        proposalsFile,
      ],
      { cwd: directory, encoding: 'utf8', timeout: 10_000, env: { PATH: process.env.PATH } },
    );
    expect(result.error, result.stderr).toBeUndefined();
    expect(readFileSync(pageFile, 'utf8')).toBe(content);
    return { status: result.status, receipt: JSON.parse(result.stdout) };
  }

  describe('行展开用数保留父行与子表的独立字段上下文', (): void => {
    it('真实查询示例保留模板源、父行绑定和子表字段，局部读取能找到模板源', (): void => {
      const page = fixture('query');
      const before = JSON.stringify(page);
      expect(parsePage(page).ok).toBe(true);
      const scan = scanPageData(page, schema);
      expect(scan.diagnostics).toEqual([]);
      expect(
        scan.uses.filter((use): boolean => use.kind === 'row-expansion-source').map((use): string | undefined => use.source),
      ).toEqual(['orders-default', 'orders-optional']);
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/data/bindings/customer-default`,
          kind: 'row-input',
          source: 'customers',
          field: 'customer-id',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/table/rowKey`,
          source: 'orders-default',
          field: 'order-id',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/table/columns/1/field`,
          source: 'orders-default',
          field: 'product',
        }),
      );
      expect(scan.uses.some((use): boolean => use.source === 'row')).toBe(false);
      const scoped = scopePageData(page, scan, ['customers-default']);
      expect(scoped.sources).toHaveProperty('orders-default');
      expect(scoped.diagnostics).toEqual([]);
      expect(JSON.stringify(scan)).not.toContain('北辰科技');
      expect(JSON.stringify(page)).toBe(before);
    });

    it('真实 recordList 示例按项契约解析分组列、行键和搜索，不输出嵌套数据行', (): void => {
      const page = fixture('inline');
      const table = page.sections[1].components[0].props.rowExpansion.table;
      table.columns = [{ kind: 'group', id: 'details', title: '明细', children: table.columns }];
      expect(parsePage(page).ok).toBe(true);
      const before = JSON.stringify(page);
      const scan = scanPageData(page, schema);
      expect(scan.diagnostics).toEqual([]);
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/data/field`,
          source: 'customers',
          field: 'orders',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/table/rowKey`,
          source: 'customers',
          recordListField: 'orders',
          field: 'order-id',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: '/sections/1/components/0/props/rowExpansion/table/columns/0/children/1/field',
          source: 'customers',
          recordListField: 'orders',
          field: 'product',
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: '/sections/1/components/0/props/rowExpansion/table/toolbar/search/fields/1',
          source: 'customers',
          recordListField: 'orders',
          field: 'product',
        }),
      );
      expect(Object.keys(scan.sources)).toEqual(['customers']);
      expect(JSON.stringify(scan)).not.toContain('C01-001');
      expect(JSON.stringify(page)).toBe(before);
    });

    it('报告区分父子同名字段契约和缺口，检查拒绝篡改 recordList 上下文', (): void => {
      const page = fixture('inline');
      const fields = page.dataSources.customers.fields;
      fields.amount.label = '父行金额';
      fields.orders.items.fields.amount.label = '订单金额';
      const md = '# 金额\n父行金额与订单金额使用各自粒度。';
      const report = draftAnalysis(page, schema, hashBytes(JSON.stringify(page)), md);
      const entries = report.entries as AnalysisEntry[];
      const parent = requiredFixture(entries.find(
        (entry): boolean => entry.use.field === 'amount' && !entry.use.recordListField,
      ), 'entries entry');
      const child = requiredFixture(entries.find(
        (entry): boolean => entry.use.field === 'amount' && entry.use.recordListField === 'orders',
      ), 'entries entry');
      expect(parent.fieldContract).toEqual(fields.amount);
      expect(child.fieldContract).toEqual(fields.orders.items.fields.amount);
      expect(parent.missing).toEqual(['customers:amount']);
      expect(child.missing).toEqual(['customers:orders:amount']);
      expect(checkAnalysis(report, report, md)).toEqual([]);
      const changed = structuredClone(report);
      requiredFixture((changed.entries as AnalysisEntry[]).find(
        (entry): boolean => entry.use.recordListField === 'orders',
      ), 'local-authoring-tools input').use.recordListField = 'other';
      expect(checkAnalysis(changed, report, md)).toContainEqual(
        expect.stringContaining('changed use identity recordListField'),
      );
    });

    it('子表未知字段不会退回同名父字段，仍给出可定位的错误', (): void => {
      const page = fixture('inline');
      page.dataSources.customers.fields.product = { type: 'string', role: 'dimension' };
      delete page.dataSources.customers.fields.orders.items.fields.product;
      const scan = scanPageData(page, schema);
      expect(scan.diagnostics).toContainEqual({
        path: `${expansionPath}/table/columns/1/field`,
        type: 'UNKNOWN_FIELD',
        source: 'customers',
        field: 'product',
      });
      const report = draftAnalysis(page, schema, hashBytes(JSON.stringify(page)), '');
      expect(
        requiredFixture((report.entries as AnalysisEntry[]).find(
          (entry): boolean => entry.use.path === `${expansionPath}/table/columns/1/field`,
        ), 'local-authoring-tools input').fieldContract,
      ).toBeNull();
    });

    it('查询展开的筛选和参数输入保留引用，不把来源类别当页面数据源', (): void => {
      const page = fixture('query');
      const input = page.sections[0].components[0].props.rowExpansion.data;
      if (!input.bindings) {
        throw new Error('Missing query expansion bindings');
      }
      input.bindings.region = { source: 'filter', id: 'region' };
      input.bindings.year = { source: 'param', id: 'year' };
      const scan = scanPageData(page, schema);
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/data/bindings/region`,
          kind: 'filter-reference',
          declaration: { filterId: 'region' },
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/data/bindings/year`,
          kind: 'param-reference',
          declaration: { paramId: 'year' },
        }),
      );
      expect(scan.uses).toContainEqual(
        expect.objectContaining({
          path: `${expansionPath}/data/filters/0`,
          kind: 'filter-reference',
          declaration: { filterId: 'customer-default' },
        }),
      );
      expect(scan.uses.some((use): boolean => ['row', 'filter', 'param'].includes(use.source ?? ''))).toBe(
        false,
      );
    });

    it('损坏或无法识别的展开上下文给出诊断，不按父表字段静默解释', (): void => {
      const page = fixture('query');
      page.sections[0].components[0].props.rowExpansion.data = { type: 'unknown' };
      const scan = scanPageData(page, schema);
      expect(scan.diagnostics).toContainEqual({
        path: `${expansionPath}/data`,
        type: 'INVALID_ROW_EXPANSION_CONTEXT',
      });
      expect(scan.uses.some((use): boolean => use.path.startsWith(`${expansionPath}/table`))).toBe(false);
      const missingSchema = structuredClone(schema);
      delete missingSchema.definitions.rowExpansionTable;
      expect(scanPageData(fixture('query'), missingSchema).diagnostics).toContainEqual({
        path: expansionPath,
        type: 'UNSUPPORTED_ROW_EXPANSION_CONTEXT',
      });
    });

    it.each([
      ['correct', 0, undefined],
      ['parent-from-child', 1, 'customers/amount: queryField requires cited document evidence'],
      [
        'child-from-parent',
        1,
        'customers/orders/items/amount: queryField requires cited document evidence',
      ],
      [
        'uncited-child',
        1,
        'customers/orders/items/amount: queryField requires cited document evidence',
      ],
    ] as const)('仓外 prepare 按字段上下文核验证据：%s', (mode, status, error): void => {
      const page = fixture('inline');
      const candidate = queryCandidate(page);
      if (mode === 'parent-from-child') {
        candidate.fields.amount.queryField = 'nested_total';
        candidate.source.query.body.dsl_list[0].output_metrics = ['nested_total'];
      }
      if (mode === 'child-from-parent') {
        requiredFixture(candidate.fields.orders.items, 'items').fields.amount.queryField = 'parent_total';
      }
      if (mode === 'uncited-child') {
        requiredFixture(candidate.fields.orders.items, 'items').fields.amount.queryField = 'uncited';
      }
      const result = runPrepare(page, candidate);
      expect(result.status).toBe(status);
      expect(result.receipt.errors).toEqual(error ? [error] : []);
      expect(result.receipt.execution).toBe('not-run');
      if (status) {
        expect(result.receipt.dataSources).toBeUndefined();
      } else {
        expect(result.receipt.dataSources.customers).toEqual(candidate);
      }
    });

    it('真实兼容分组字段页面不误报未知字段，保留 queryField 和原用数路径', (): void => {
      const page: typeof import('../../pages/business/report/customer/customer-activity-risk-briefing.json') =
        JSON.parse(
          readFileSync(
            'pages/business/report/customer/customer-activity-risk-briefing.json',
            'utf8',
          ),
        );
      const before = JSON.stringify(page);
      const scan = scanPageData(page, schema);
      expect(parsePage(page).ok).toBe(true);
      expect(scan.diagnostics).toEqual([]);
      expect(scan.sources['overview-na'].fields['na-customer-count']).toMatchObject({
        queryField: 'NA客户数',
        role: 'measure',
      });
      for (const use of scan.uses.filter((use): string | undefined => use.field)) {
        const value = use.path
          .slice(1)
          .split('/')
          .reduce(
            (node: unknown, key: string): unknown =>
              (node as Record<string, unknown>)[key.replaceAll('~1', '/').replaceAll('~0', '~')],
            page as unknown,
          );
        expect(value).toBeDefined();
      }
      expect(JSON.stringify(page)).toBe(before);
    });

    it('仓外 prepare 接受产品兼容的分组字段声明，并保留原候选写法', (): void => {
      const page: MutableCustomerPage = fixture('inline');
      const candidate = queryCandidate(page);
      for (const section of page.sections) {
        for (const component of section.components) {
          delete component.props.rowExpansion;
        }
      }
      candidate.fields = {
        dimensions: {
          'customer-id': { type: 'string', queryField: 'customer_id' },
          'customer-name': { type: 'string', queryField: 'customer_name' },
        },
        measures: { amount: { type: 'number', unit: '元', queryField: 'parent_total' } },
      };
      candidate.source.query.body.dsl_list[0].output_dims = ['customer_id', 'customer_name'];
      page.dataSources.customers = structuredClone(candidate);
      const result = runPrepare(page, candidate);
      expect(result.status).toBe(0);
      expect(result.receipt.errors).toEqual([]);
      expect(result.receipt.dataSources.customers.fields).toEqual(candidate.fields);
    });
  });
});
