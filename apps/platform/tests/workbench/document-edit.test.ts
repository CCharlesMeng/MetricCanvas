import { describe, expect, it } from 'vitest';
import iocHeaderPage from '../../../../packages/page/fixtures/contract-valid/ioc-header-section-placement.json';
import { supportedVersions, validate } from '@metriccanvas/page';
import documentFixture from './fixtures/document-edit.json';
import {
  type CanvasAuthoringDraft,
  changeComponentType,
  componentCandidatesFor,
  createCanvasAuthoringDraft,
  editComponent,
  editPageTitle,
  locatorOfComponent,
  readCanvasComponentProps,
  restoreCanvasAuthoringDraft,
  moveComponent,
  unitOfDataSource,
} from '../../src/lib/workbench/editing/document-edit';
import { requireFixtureValue } from '../support/require-fixture-value';

it('检查器按当前内容分区读取组件属性，不误取其他分区的同名组件', (): void => {
  const draft = authoringDraftOf(assembled());
  const props = { title: '所选组件' };
  draft.canvasDocument.sections = [
    { id: 'other', components: [{ id: 'same', props: { title: '其他组件' } }] },
    { id: 'focus', components: [{ id: 'same', props }, { id: 'invalid', props: [] }] },
  ];
  expect(readCanvasComponentProps(draft, { sectionId: 'focus', componentId: 'same' })).toBe(props);
  expect(readCanvasComponentProps(draft, { sectionId: 'focus', componentId: 'invalid' })).toBeNull();
  expect(readCanvasComponentProps(draft, { sectionId: 'empty', componentId: 'same' })).toBeNull();
});

function assembled(): Record<string, unknown> {
  return structuredClone(documentFixture);
}

function authoringDraftOf(document: Record<string, unknown>): CanvasAuthoringDraft {
  const result = createCanvasAuthoringDraft(document);
  if (!result.ok) {
    throw new Error(`测试草稿创建失败：${result.message}`);
  }
  return result.draft;
}

function componentAt(document: Record<string, unknown>, index: number): Record<string, unknown> {
  const sections = document.sections as Array<{
    id: string;
    components: Array<Record<string, unknown>>;
  }>;
  return sections[0].components[index];
}

describe('画布与配置面板的本地文档改写', (): void => {
  it('创作草稿允许最后一个组件跨分区后保留空内容分区，正式投影仍通过页面校验', (): void => {
    const document = assembled();
    const sections = document.sections as Array<{
      id: string;
      title?: string;
      container?: 'plain' | 'panel' | 'card';
      components: Array<Record<string, unknown>>;
    }>;
    const secondaryComponent = requireFixtureValue(sections[0].components.pop(), '次要组件');
    sections[0].title = '可暂时为空';
    sections[0].container = 'card';
    sections.push({ id: 'secondary', components: [secondaryComponent] });
    expect(validate(document)).toEqual([]);
    const original = structuredClone(document);

    const created = createCanvasAuthoringDraft(document);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      return;
    }
    const sourceComponent = sections[0].components[0];
    const moved = moveComponent(
      created.draft,
      { sectionId: 'main', componentId: sourceComponent.id as string },
      { sectionId: 'secondary', index: 0 },
    );

    expect(moved.ok).toBe(true);
    if (!moved.ok) {
      return;
    }
    const canvasSections = moved.draft.canvasDocument.sections as Array<{
      id: string;
      title?: string;
      container?: string;
      components: Array<Record<string, unknown>>;
    }>;
    expect(canvasSections[0]).toMatchObject({
      id: 'main',
      title: '可暂时为空',
      container: 'card',
      components: [],
    });
    expect(moved.draft.authoringSections[0]).toEqual({
      id: 'main',
      title: '可暂时为空',
      container: 'card',
      componentIds: [],
    });
    expect(
      (moved.draft.pageDocument.sections as Array<{ id: string }>).map(
        (section): string => section.id,
      ),
    ).toEqual(['secondary']);
    expect(validate(moved.draft.pageDocument)).toEqual([]);
    expect(document).toEqual(original);

    const movedBack = moveComponent(
      moved.draft,
      { sectionId: 'secondary', componentId: sourceComponent.id as string },
      { sectionId: 'main', index: 0 },
    );
    expect(movedBack.ok).toBe(true);
    if (!movedBack.ok) {
      return;
    }
    expect(
      (
        movedBack.draft.canvasDocument.sections as Array<{
          id: string;
          components: Array<{ id: string }>;
        }>
      ).map((section): { id: string; componentIds: string[] } => ({
        id: section.id,
        componentIds: section.components.map((component): string => component.id),
      })),
    ).toEqual([
      { id: 'main', componentIds: [sourceComponent.id] },
      { id: 'secondary', componentIds: [secondaryComponent.id] },
    ]);
    expect(validate(movedBack.draft.pageDocument)).toEqual([]);
  });

  it('由文档反推取数单元:字段契约、查询定义与内嵌初始行完整还原', (): void => {
    const document = assembled();
    const unit = unitOfDataSource(document, 'region-tokens');
    expect(unit).toMatchObject({
      dataSourceId: 'region-tokens',
      query: { language: 'dqe' },
      initial: { totalCount: 7 },
    });
    expect(Object.keys(requireFixtureValue(unit, '数据源单元').fields)).toEqual([
      'region',
      'tokens',
    ]);
  });

  it('组件候选由推荐唯一实现给出:硬闸拒绝的形态带原因', (): void => {
    const document = assembled();
    const candidates = componentCandidatesFor(document, 'region-tokens');
    const bar = candidates.find((candidate): boolean => candidate.type === 'barChart');
    const metricCard = candidates.find((candidate): boolean => candidate.type === 'metricCard');
    expect(bar?.ok).toBe(true);
    expect(metricCard?.ok).toBe(false);
    expect(metricCard?.reasons.length).toBeGreaterThan(0);
  });

  it('组件形态切换:type/props 由装配重建,id 与用户宽度保留,出口过 validate,输入不被修改', (): void => {
    const document = assembled();
    const original = structuredClone(document);
    const first = componentAt(document, 0);
    const locator = { sectionId: 'main', componentId: first.id as string };
    (first.layout as { span: number }).span = 5;

    const result = changeComponentType(authoringDraftOf(document), locator, 'table');
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const changed = componentAt(result.draft.canvasDocument, 0);
    expect(changed.type).toBe('table');
    expect(changed.id).toBe(first.id);
    expect((changed.layout as { span: number }).span).toBe(5);
    expect((changed.data as { main: string }).main).toBe('region-tokens');
    expect(validate(result.draft.pageDocument)).toEqual([]);
    // 纯函数:输入文档不被修改(span 是本测试自己改的)。
    expect(componentAt(document, 0).type as string).toBe(
      original.sections ? (componentAt(original as Record<string, unknown>, 0).type as string) : '',
    );
  });

  it('切换到硬闸拒绝的形态失败并给出原因,不产出文档', (): void => {
    const document = assembled();
    const first = componentAt(document, 0);
    const result = changeComponentType(
      authoringDraftOf(document),
      { sectionId: 'main', componentId: first.id as string },
      'metricCard',
    );
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.message.length).toBeGreaterThan(0);
  });

  it('组件重排:移动到目标插槽,出口过 validate', (): void => {
    const document = assembled();
    const [first, second] = [componentAt(document, 0), componentAt(document, 1)];
    const result = moveComponent(
      authoringDraftOf(document),
      { sectionId: 'main', componentId: second.id as string },
      { sectionId: 'main', index: 0 },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(componentAt(result.draft.canvasDocument, 0).id).toBe(second.id);
    expect(componentAt(result.draft.canvasDocument, 1).id).toBe(first.id);
    expect(validate(result.draft.pageDocument)).toEqual([]);
  });

  it('组件重排:支持同内容分区末位和跨内容分区首位,组件字段逐项保持', (): void => {
    const document = assembled();
    const first = componentAt(document, 0);
    const second = componentAt(document, 1);
    const originalFirst = structuredClone(first);
    const sections = document.sections as Array<{
      id: string;
      components: Array<Record<string, unknown>>;
    }>;
    sections[0].components.pop();
    sections.push({ id: 'secondary', components: [second] });
    expect(validate(document)).toEqual([]);

    const crossSection = moveComponent(
      authoringDraftOf(document),
      { sectionId: 'main', componentId: first.id as string },
      { sectionId: 'secondary', index: 0 },
    );
    expect(crossSection.ok).toBe(true);
    if (!crossSection.ok) {
      return;
    }
    const movedSections = crossSection.draft.canvasDocument.sections as Array<{
      id: string;
      components: Array<Record<string, unknown>>;
    }>;
    expect(movedSections[0].components).toEqual([]);
    expect(movedSections[1].components).toEqual([originalFirst, second]);
    expect(validate(crossSection.draft.pageDocument)).toEqual([]);

    const moveToEnd = moveComponent(
      authoringDraftOf(assembled()),
      { sectionId: 'main', componentId: first.id as string },
      { sectionId: 'main', index: 2 },
    );
    expect(moveToEnd.ok).toBe(true);
    if (!moveToEnd.ok) {
      return;
    }
    expect(componentAt(moveToEnd.draft.canvasDocument, 1).id).toBe(first.id);
  });

  it('组件重排:无效插槽失败，原插槽等价移动成功但文档内容不变', (): void => {
    const document = assembled();
    const original = structuredClone(document);
    const first = componentAt(document, 0);

    const draft = authoringDraftOf(document);
    const invalid = moveComponent(
      draft,
      { sectionId: 'main', componentId: first.id as string },
      { sectionId: 'main', index: 99 },
    );
    expect(invalid).toEqual({ ok: false, message: '目标插槽不在当前文档里' });
    expect(document).toEqual(original);

    const unchanged = moveComponent(
      draft,
      { sectionId: 'main', componentId: first.id as string },
      { sectionId: 'main', index: 1 },
    );
    expect(unchanged.ok).toBe(true);
    if (!unchanged.ok) {
      return;
    }
    expect(unchanged.draft).toBe(draft);
    expect(unchanged.draft.canvasDocument).toEqual({
      ...original,
      schemaVersion: '6.5',
      layout: 'report',
    });
  });

  it('标题与宽度编辑:宽度夹取 1–12,空标题移除 props.title', (): void => {
    const document = assembled();
    const first = componentAt(document, 0);
    const locator = { sectionId: 'main', componentId: first.id as string };

    const widened = editComponent(authoringDraftOf(document), locator, { span: 99 });
    expect(widened.ok).toBe(true);
    if (!widened.ok) {
      return;
    }
    expect((componentAt(widened.draft.canvasDocument, 0).layout as { span: number }).span).toBe(12);

    const cleared = editComponent(widened.draft, locator, { title: ' ' });
    expect(cleared.ok).toBe(true);
    if (!cleared.ok) {
      return;
    }
    expect(
      (componentAt(cleared.draft.canvasDocument, 0).props as Record<string, unknown>).title,
    ).toBeUndefined();
    expect(validate(cleared.draft.pageDocument)).toEqual([]);
  });

  it('自定义列轨分区按实际轨数夹取宽度，编辑结果保持可发布', (): void => {
    const document = assembled();
    document.schemaVersion = '6.5';
    const section = (document.sections as Array<Record<string, unknown>>)[0];
    section.columnTracks = [29, 29, 22];
    for (const component of section.components as Array<Record<string, unknown>>) {
      (component.layout as { span: number }).span = 1;
    }
    const first = componentAt(document, 0);
    const locator = { sectionId: 'main', componentId: first.id as string };

    const widened = editComponent(authoringDraftOf(document), locator, { span: 99 });
    expect(widened.ok).toBe(true);
    if (!widened.ok) {
      return;
    }
    expect((componentAt(widened.draft.canvasDocument, 0).layout as { span: number }).span).toBe(3);
    expect(validate(widened.draft.pageDocument)).toEqual([]);
  });

  it('组件 id 反查定位:存在返回分区+组件,不存在返回 null', (): void => {
    const document = assembled();
    const first = componentAt(document, 0);
    expect(locatorOfComponent(document, first.id as string)).toEqual({
      sectionId: 'main',
      componentId: first.id,
    });
    expect(locatorOfComponent(document, 'ghost')).toBeNull();
  });
});

describe('旧页面进入创作草稿的规范化', (): void => {
  it.each(['report', 'dashboard'])(
    '%s 文档两份投影只写6.1/layout，原始查询与初始行不变',
    (layoutForm): void => {
      const input: Record<string, unknown> = { ...assembled(), schemaVersion: '6.5', layoutForm };
      const original = structuredClone(input);
      const result = createCanvasAuthoringDraft(input);
      expect(result.ok).toBe(true);
      if (!result.ok) {
        return;
      }
      for (const document of [result.draft.canvasDocument, result.draft.pageDocument]) {
        expect(document).toMatchObject({ schemaVersion: '6.5', layout: layoutForm });
        expect(document).not.toHaveProperty('layoutForm');
        expect(document.dataSources).toEqual(input.dataSources);
        expect(document.sections).toEqual(input.sections);
      }
      expect(input).toEqual(original);
    },
  );
  it('双字段、跨主版本与含未知属性的未来次版本不能借草稿投影进入工作台', (): void => {
    for (const input of [
      { ...assembled(), schemaVersion: '6.5', layout: 'report', layoutForm: 'report' },
      { ...assembled(), schemaVersion: '7.0' },
      { ...assembled(), schemaVersion: '6.999', futureFeature: true },
    ]) {
      expect(createCanvasAuthoringDraft(input).ok).toBe(false);
    }
    const compatibleFuture = createCanvasAuthoringDraft({
      ...assembled(),
      schemaVersion: '6.999',
    });
    expect(compatibleFuture.ok).toBe(true);
    if (compatibleFuture.ok) {
      expect(compatibleFuture.draft.pageDocument.schemaVersion).toBe('6.999');
    }
  });
});

it('page title edits retain component titles, source bindings and unrelated metadata', (): void => {
  const original = assembled();
  original.meta = { title: '页面旧标题', description: '保留描述' };
  const draft = authoringDraftOf(original);
  const changed = editPageTitle(draft, '页面新标题');
  expect(changed.ok).toBe(true);
  if (!changed.ok) {
    return;
  }
  expect(changed.draft.pageDocument.meta).toMatchObject({
    title: '页面新标题',
    description: '保留描述',
  });
  expect(changed.draft.pageDocument.sections).toEqual(draft.pageDocument.sections);
  expect(changed.draft.pageDocument.dataSources).toEqual(draft.pageDocument.dataSources);
  expect(draft.pageDocument.meta).toMatchObject({ title: '页面旧标题' });
  const cleared = editPageTitle(changed.draft, '');
  expect(cleared.ok).toBe(true);
  if (cleared.ok) {
    expect(cleared.draft.pageDocument.meta).toEqual({ description: '保留描述' });
  }
});

it('edits IOC identity title through props and rejects a partial-width Header atomically', (): void => {
  const draft = authoringDraftOf(iocHeaderPage);
  const locator = { sectionId: 'main', componentId: 'page-header' };
  const changed = editComponent(draft, locator, { title: '页头新标题' });
  if (!changed.ok) {
    throw Error(changed.message);
  }
  expect(componentAt(changed.draft.pageDocument, 0)).toMatchObject({
    type: 'iocHeader',
    props: { identity: { title: '页头新标题' } },
  });
  expect(componentAt(changed.draft.pageDocument, 0).props).not.toHaveProperty('title');
  expect(editComponent(changed.draft, locator, { span: 6 })).toMatchObject({ ok: false });
  expect((componentAt(changed.draft.pageDocument, 0).layout as { span: number }).span).toBe(12);
});

it('preserves dynamic TextValue section titles (param ref, filter ref, and parts composition) across draft projection and restore', (): void => {
  const base = assembled();
  const cases = [
    {
      title: { param: 'region-name' },
      params: [{ id: 'region-name', type: 'string', required: true, default: '华东区' }],
      filters: undefined,
    },
    {
      title: { filter: 'region-filter' },
      params: undefined,
      filters: [{ id: 'region-filter', type: 'dimension', dimension: 'region', label: '区域' }],
    },
    {
      title: { parts: ['重点区域：', { param: 'region-name' }, ' / ', { filter: 'region-filter' }] },
      params: [{ id: 'region-name', type: 'string', required: true, default: '华东区' }],
      filters: [{ id: 'region-filter', type: 'dimension', dimension: 'region', label: '区域' }],
    },
  ] as const;

  for (const scenario of cases) {
    const doc = structuredClone(base);
    doc.schemaVersion = supportedVersions().at(-1);
    if (scenario.params) {
      doc.params = structuredClone(scenario.params);
    }
    if (scenario.filters) {
      doc.filters = structuredClone(scenario.filters);
    }
    (doc.sections as Array<Record<string, unknown>>)[0].title = structuredClone(scenario.title);

    const created = createCanvasAuthoringDraft(doc);
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw Error(created.message);
    }
    expect(created.draft.authoringSections[0].title).toEqual(scenario.title);
    expect((created.draft.pageDocument.sections as Array<Record<string, unknown>>)[0].title).toEqual(
      scenario.title,
    );

    // Editing another part of the page keeps the dynamic section.title intact and valid.
    const edited = editPageTitle(created.draft, '带动态分区标题的页面');
    expect(edited.ok).toBe(true);
    if (!edited.ok) {
      throw Error(edited.message);
    }
    expect(edited.draft.authoringSections[0].title).toEqual(scenario.title);

    // Persisted draft restores cleanly via canonicalizeJson parity check.
    const restored = restoreCanvasAuthoringDraft(structuredClone(edited.draft));
    expect(restored.ok).toBe(true);
    if (!restored.ok) {
      throw Error(restored.message);
    }
    expect(restored.draft.authoringSections[0].title).toEqual(scenario.title);
    expect(validate(restored.draft.pageDocument)).toEqual([]);
  }
});

describe('工作台组件形态转换意图保全（剥离新建推荐）', (): void => {
  function multiMeasureDocument(): Record<string, unknown> {
    return {
      schemaVersion: supportedVersions().at(-1),
      id: 'workbench-conversion-intent',
      layout: 'dashboard',
      filters: [{ id: 'region-filter', type: 'dimension', dimension: 'region', label: '大区' }],
      dataSources: {
        perf: {
          fields: {
            month: { queryField: '月份', type: 'date', role: 'dimension', label: '月份' },
            region: { queryField: '大区', type: 'string', role: 'dimension', label: '大区' },
            channel: { queryField: '渠道', type: 'string', role: 'dimension', label: '渠道' },
            actual: { queryField: '实际消耗', type: 'number', role: 'measure', label: '实际消耗', unit: '元' },
            budget: { queryField: '预算', type: 'number', role: 'measure', label: '预算', unit: '元' },
            rate: { queryField: '达成率', type: 'number', role: 'measure', label: '达成率', unit: '%' },
          },
          source: {
            type: 'query',
            initial: {
              capturedAt: '2026-08-13T00:00:00+08:00',
              rows: [
                { 月份: '2026-06-01', 大区: '华东', 渠道: '直客', 实际消耗: 120, 预算: 150, 达成率: 0.8 },
                { 月份: '2026-07-01', 大区: '华南', 渠道: '代理', 实际消耗: 90, 预算: 100, 达成率: 0.9 },
              ],
              totalCount: 2,
            },
            query: {
              language: 'dqe',
              body: {
                dsl_list: [
                  {
                    output_dims: ['月份', '大区', '渠道'],
                    output_metrics: ['实际消耗', '预算', '达成率'],
                    filter: { dims: [], metrics: [] },
                    order: {},
                  },
                ],
              },
              filterBindings: {
                'region-filter': { target: 'dimension', queryField: '大区' },
              },
            },
          },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'grouped-bar',
              type: 'barChart',
              layout: { span: 8 },
              data: { main: 'perf' },
              props: {
                title: '渠道消耗对比',
                categoryField: 'region',
                seriesField: 'channel',
                series: [
                  {
                    field: { field: 'actual', format: 'number' },
                    label: '实际消耗（用户命名）',
                  },
                ],
                actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
                rounded: true,
              },
            },
          ],
        },
      ],
    };
  }

  it('柱折往返互换保留已选度量子集、非首维度、分组维度 seriesField、自定义标签与 actions，绝不混入未选度量', (): void => {
    const draft = authoringDraftOf(multiMeasureDocument());
    const locator = { sectionId: 'main', componentId: 'grouped-bar' };

    const toLine = changeComponentType(draft, locator, 'lineChart');
    expect(toLine.ok).toBe(true);
    if (!toLine.ok) {
      throw Error(toLine.message);
    }
    const lineComp = componentAt(toLine.draft.pageDocument, 0);
    expect(lineComp).toEqual({
      id: 'grouped-bar',
      type: 'lineChart',
      layout: { span: 8 },
      data: { main: 'perf' },
      props: {
        title: '渠道消耗对比',
        xField: 'region',
        seriesField: 'channel',
        series: [
          {
            field: { field: 'actual', format: 'number' },
            label: '实际消耗（用户命名）',
          },
        ],
        actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
      },
    });

    const backToBar = changeComponentType(toLine.draft, locator, 'barChart');
    expect(backToBar.ok).toBe(true);
    if (!backToBar.ok) {
      throw Error(backToBar.message);
    }
    const barComp = componentAt(backToBar.draft.pageDocument, 0);
    expect(barComp.props).toEqual({
      title: '渠道消耗对比',
      categoryField: 'region',
      seriesField: 'channel',
      series: [
        {
          field: { field: 'actual', format: 'number' },
          label: '实际消耗（用户命名）',
        },
      ],
      actions: [{ on: 'click', writeFilter: 'region-filter', field: 'region' }],
    });
    expect(validate(backToBar.draft.pageDocument)).toEqual([]);
  });

  it('支持内联页面数据源形态切换，并在旧版本页面切换为 primaryDetail 指标卡时自动升级协议版本', (): void => {
    const inlineSingleRow: Record<string, unknown> = {
      schemaVersion: '6.5',
      id: 'inline-single-row',
      layout: 'dashboard',
      dataSources: {
        kpi: {
          fields: {
            actual: { type: 'number', role: 'measure', label: '实际消耗' },
            budget: { type: 'number', role: 'measure', label: '预算' },
          },
          source: { type: 'inline', rows: [{ actual: 100, budget: 120 }] },
        },
      },
      sections: [
        {
          id: 'main',
          components: [
            {
              id: 'kpi-gauge',
              type: 'gauge',
              layout: { span: 4 },
              data: { main: 'kpi' },
              props: { title: '核心消耗', valueField: 'actual', label: '实际（自定义）' },
            },
          ],
        },
      ],
    };
    const draft = authoringDraftOf(inlineSingleRow);
    const toMetric = changeComponentType(
      draft,
      { sectionId: 'main', componentId: 'kpi-gauge' },
      'metricCard',
    );
    expect(toMetric.ok).toBe(true);
    if (!toMetric.ok) {
      throw Error(toMetric.message);
    }
    const card = componentAt(toMetric.draft.pageDocument, 0);
    expect(card.type).toBe('metricCard');
    expect(card.props).toEqual({
      title: '核心消耗',
      variant: 'primaryDetail',
      rows: [{ label: '实际（自定义）', valueField: 'actual' }],
    });
    expect(validate(toMetric.draft.pageDocument)).toEqual([]);
  });
});
