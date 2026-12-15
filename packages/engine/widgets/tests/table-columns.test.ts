import type { FieldBinding, TableColumnNode } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import {
  buildTableColumnLayout,
  type TableHeaderCell,
  shouldWrapTableHeaders,
} from '../src/components/table/header/columns';

type HeaderSpan = Pick<TableHeaderCell, 'kind' | 'title' | 'colspan' | 'rowspan'>;

describe('buildTableColumnLayout', (): void => {
  it('兼容存量 flat columns,生成单行表头与同序叶子', (): void => {
    const columns: TableColumnNode[] = [
      { field: 'region', title: '区域', fixed: 'left' },
      { field: 'gmv', title: '成交额', align: 'right' },
    ];

    const layout = buildTableColumnLayout(columns);

    expect(layout.leaves.map((column): FieldBinding => column.field)).toEqual(['region', 'gmv']);
    expect(
      layout.headerRows.map((row): HeaderSpan[] =>
        row.map(({ kind, title, colspan, rowspan }): HeaderSpan => ({ kind, title, colspan, rowspan })),
      ),
    ).toEqual([
      [
        { kind: 'field', title: '区域', colspan: 1, rowspan: 1 },
        { kind: 'field', title: '成交额', colspan: 1, rowspan: 1 },
      ],
    ]);
  });

  it('递归列组生成 colspan,较浅叶子用 rowspan 补齐', (): void => {
    const columns: TableColumnNode[] = [
      { field: 'region', title: '区域' },
      {
        kind: 'group',
        id: 'tokens',
        title: 'Tokens',
        children: [
          { field: 'today', title: '当日' },
          {
            kind: 'group',
            id: 'change',
            title: '变化',
            children: [
              { field: 'day-change', title: '较昨日' },
              { field: 'month-change', title: '月环比' },
            ],
          },
        ],
      },
    ];

    const layout = buildTableColumnLayout(columns);

    expect(layout.leaves.map((column): FieldBinding => column.field)).toEqual([
      'region',
      'today',
      'day-change',
      'month-change',
    ]);
    expect(
      layout.headerRows.map((row): HeaderSpan[] =>
        row.map(({ kind, title, colspan, rowspan }): HeaderSpan => ({ kind, title, colspan, rowspan })),
      ),
    ).toEqual([
      [
        { kind: 'field', title: '区域', colspan: 1, rowspan: 3 },
        { kind: 'group', title: 'Tokens', colspan: 3, rowspan: 1 },
      ],
      [
        { kind: 'field', title: '当日', colspan: 1, rowspan: 2 },
        { kind: 'group', title: '变化', colspan: 2, rowspan: 1 },
      ],
      [
        { kind: 'field', title: '较昨日', colspan: 1, rowspan: 1 },
        { kind: 'field', title: '月环比', colspan: 1, rowspan: 1 },
      ],
    ]);
  });

  it('忽略空列组,不生成 colspan=0 的表头', (): void => {
    const layout = buildTableColumnLayout([
      { kind: 'group', id: 'empty', title: '空组', children: [] },
      { field: 'name' },
    ]);

    expect(layout.leaves.map((column): FieldBinding => column.field)).toEqual(['name']);
    expect(layout.headerRows).toHaveLength(1);
    expect(layout.headerRows[0]).toHaveLength(1);
  });

  it('列标题缺省时继承数据源字段标签', (): void => {
    const layout = buildTableColumnLayout([{ field: 'tokens_consumed' }], {
      tokens_consumed: {
        type: 'number',
        role: 'measure',
        label: 'Tokens消耗量',
        defaultFormat: 'compact-yi-1',
      },
    });

    expect(layout.headerRows[0][0].title).toBe('Tokens消耗量');
  });
});

describe('shouldWrapTableHeaders', (): void => {
  it('container 表格允许完整表头换行，不受列数限制；content 保留原行为', (): void => {
    expect(shouldWrapTableHeaders('container', 8)).toBe(true);
    expect(shouldWrapTableHeaders('container', 5)).toBe(true);
    expect(shouldWrapTableHeaders('container', 0)).toBe(false);
    expect(shouldWrapTableHeaders('content', 8)).toBe(false);
    expect(shouldWrapTableHeaders(undefined, 8)).toBe(false);
  });
});
