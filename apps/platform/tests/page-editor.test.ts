import type { AuthoringComponentLocator } from '@metriccanvas/metric-canvas/types';
import { describe, expect, it } from 'vitest';
import type { Page } from '@metriccanvas/page';
import {
  commitPageEdit,
  createPageEditorHistory,
  editComponent,
  listEditableComponents,
  moveComponent,
  redoPageEdit,
  undoPageEdit,
} from './support/legacy-page-editor';

const document: Page = {
  schemaVersion: '6.5',
  id: 'sales-overview',
  dataSources: {
    summary: {
      fields: { gmv: { type: 'number', role: 'measure' } },
      source: { type: 'inline', rows: [{ gmv: 128600 }] },
    },
  },
  sections: [
    {
      id: 'overview',
      title: '经营概览',
      components: [
        {
          id: 'header',
          type: 'reportHeader',
          layout: { span: 12 },
          props: { title: '销售概览', subtitle: '原始说明' },
        },
        {
          id: 'gmv',
          type: 'metricCard',
          layout: { span: 3 },
          data: { main: 'summary' },
          props: { title: '成交总额', rows: [{ label: '成交总额', valueField: 'gmv' }] },
        },
      ],
    },
  ],
};

describe('历史页面编辑模型', (): void => {
  it('列出可选择组件并按组件类型暴露可编辑内容', (): void => {
    expect(listEditableComponents(document)).toEqual([
      expect.objectContaining({
        locator: { sectionId: 'overview', componentId: 'header' },
        typeLabel: '报告页头',
        title: '销售概览',
        detail: '原始说明',
        detailLabel: '副标题',
        span: 12,
        columnCount: 12,
      }),
      expect.objectContaining({
        locator: { sectionId: 'overview', componentId: 'gmv' },
        typeLabel: '指标卡',
        title: '成交总额',
        detailLabel: null,
        span: 3,
        columnCount: 12,
      }),
    ]);
  });

  it('在不改变基线文档的前提下修改内容和布局', (): void => {
    const edited = editComponent(
      document,
      { sectionId: 'overview', componentId: 'header' },
      { title: '区域经营概览', detail: '更新至今日', span: 10 },
    );

    expect(document.sections[0]?.components[0]).toMatchObject({
      layout: { span: 12 },
      props: { title: '销售概览', subtitle: '原始说明' },
    });
    expect(edited.sections[0]?.components[0]).toMatchObject({
      layout: { span: 10 },
      props: { title: '区域经营概览', subtitle: '更新至今日' },
    });
  });

  it('调整同一内容分区中的组件顺序', (): void => {
    const moved = moveComponent(document, { sectionId: 'overview', componentId: 'gmv' }, -1);
    expect(moved.sections[0]?.components.map((component): string => component.id)).toEqual([
      'gmv',
      'header',
    ]);
  });

  it('工作副本支持撤销、重做，提交新操作后清空重做栈', (): void => {
    const initial = createPageEditorHistory(document);
    const firstDocument = editComponent(
      initial.current,
      { sectionId: 'overview', componentId: 'gmv' },
      { span: 6 },
    );
    const first = commitPageEdit(initial, firstDocument);
    const undone = undoPageEdit(first);
    const redone = redoPageEdit(undone);
    const alternate = commitPageEdit(
      undone,
      editComponent(
        undone.current,
        { sectionId: 'overview', componentId: 'gmv' },
        { title: 'GMV' },
      ),
    );

    expect(undone.current.sections[0]?.components[1]?.layout.span).toBe(3);
    expect(redone.current.sections[0]?.components[1]?.layout.span).toBe(6);
    expect(alternate.future).toEqual([]);
  });

  it('组合卡只作为顶层原子编辑，修改标题与跨度不破坏子组件 JSON', (): void => {
    const compositeDocument: Page = {
      ...document,
      schemaVersion: '6.5',
      sections: [
        {
          id: 'overview',
          components: [
            {
              id: 'summary-card',
              type: 'compositeCard',
              layout: { span: 4 },
              props: {
                title: '机会点概况',
                components: [
                  {
                    id: 'summary-metrics',
                    type: 'metricCard',
                    layout: { span: 12 },
                    data: { main: 'summary' },
                    props: { rows: [{ label: '成交总额', valueField: 'gmv' }] },
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const beforeChildren = JSON.stringify(
      (
        compositeDocument.sections[0].components[0] as Extract<
          Page['sections'][number]['components'][number],
          { type: 'compositeCard' }
        >
      ).props.components,
    );

    expect(
      listEditableComponents(compositeDocument).map(
        (item): AuthoringComponentLocator => item.locator,
      ),
    ).toEqual([{ sectionId: 'overview', componentId: 'summary-card' }]);
    const edited = editComponent(
      compositeDocument,
      { sectionId: 'overview', componentId: 'summary-card' },
      { title: '机会点总览', span: 6 },
    );
    const card = edited.sections[0].components[0];
    if (card?.type !== 'compositeCard') {
      throw new Error('组合卡丢失');
    }
    expect(card.layout.span).toBe(6);
    expect(card.props.title).toBe('机会点总览');
    expect(JSON.stringify(card.props.components)).toBe(beforeChildren);
  });

  it('自定义列轨分区按实际轨数展示并夹取组件跨度', (): void => {
    const weighted: Page = {
      ...document,
      schemaVersion: '6.5',
      sections: [
        {
          id: 'overview',
          columnTracks: [29, 29, 22],
          components: [
            {
              id: 'gmv',
              type: 'metricCard',
              layout: { span: 1 },
              data: { main: 'summary' },
              props: { rows: [{ label: '成交总额', valueField: 'gmv' }] },
            },
          ],
        },
      ],
    };

    expect(listEditableComponents(weighted)[0]).toMatchObject({ span: 1, columnCount: 3 });
    const edited = editComponent(
      weighted,
      { sectionId: 'overview', componentId: 'gmv' },
      { span: 99 },
    );
    expect(edited.sections[0]?.components[0]?.layout.span).toBe(3);
  });
});

describe('历史页面编辑模型的无效操作和可选文本', (): void => {
  it('空栈和等值提交保留同一份历史', (): void => {
    const initial = createPageEditorHistory(document);
    expect(undoPageEdit(initial)).toBe(initial);
    expect(redoPageEdit(initial)).toBe(initial);
    expect(commitPageEdit(initial, structuredClone(document))).toBe(initial);
  });

  it.each([
    { sectionId: 'removed', componentId: 'header' },
    { sectionId: 'overview', componentId: 'removed' },
  ])('过期定位符 $sectionId/$componentId 不会改动相邻组件', (locator): void => {
    expect(editComponent(document, locator, { title: '变更' })).toBe(document);
    expect(moveComponent(document, locator, 1)).toBe(document);
  });

  it('首尾组件不能移到所在分区之外', (): void => {
    const [first, last] = listEditableComponents(document);
    expect(moveComponent(document, first.locator, -1)).toBe(document);
    expect(moveComponent(document, last.locator, 1)).toBe(document);
  });

  it('可选正文和副标题清空后不留空属性，不为指标卡添加正文', (): void => {
    const local = structuredClone(document);
    local.sections[0].components.push({
      id: 'note',
      type: 'text',
      layout: { span: 12 },
      props: { body: '说明' },
    });
    const [header, metric, note] = listEditableComponents(local);
    expect(note).toMatchObject({ title: '', detail: '说明', detailLabel: '正文' });
    const edited = editComponent(local, note.locator, { detail: '', span: 18, title: '注释' });
    expect(edited.sections[0].components.at(-1)?.props).toEqual({ title: '注释' });
    expect(listEditableComponents(edited).at(-1)).toMatchObject({ detail: '', span: 12 });
    const cleared = editComponent(edited, header.locator, { detail: '' });
    expect(cleared.sections[0].components[0].props).toEqual({ title: '销售概览' });
    expect(listEditableComponents(cleared)[0].detail).toBe('');
    expect(editComponent(local, metric.locator, { detail: '说明' })).toEqual(local);
  });
});
