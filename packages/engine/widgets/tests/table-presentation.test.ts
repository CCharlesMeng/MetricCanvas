import { describe, expect, it } from 'vitest';
import type { Row } from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../src/shared/component-data';
import { mergeSpans, tableRowTier } from '../src/components/table/model/presentation';
import { alignedCellText, type AlignedTableRow } from '../src/components/table/model/rows';

const rows = (values: Row[]): AlignedTableRow[] =>
  values.map((main): { main: Row; bySlot: { main: Row } } => ({ main, bySlot: { main } }));

describe('行类别档位', (): void => {
  it('识别闭集内的小计与合计', (): void => {
    const [subtotal, total] = rows([{ kind: 'subtotal' }, { kind: 'total' }]);
    expect(tableRowTier(subtotal, 'kind')).toBe('subtotal');
    expect(tableRowTier(total, 'kind')).toBe('total');
  });

  it('未声明行类别字段、空值与闭集外取值一律按明细处理', (): void => {
    const [none, unknown] = rows([{ kind: null }, { kind: 'grandTotal' }]);
    expect(tableRowTier(none, undefined)).toBe('detail');
    expect(tableRowTier(none, 'kind')).toBe('detail');
    expect(tableRowTier(unknown, 'kind')).toBe('detail');
    expect(tableRowTier(unknown, 'missing-field')).toBe('detail');
  });
});

describe('相邻同值合并', (): void => {
  it('组内首行取组大小，其余取 0', (): void => {
    expect(
      mergeSpans(rows([{ type: 'A' }, { type: 'A' }, { type: 'A合计' }, { type: 'B' }]), 'type'),
    ).toEqual([2, 0, 1, 1]);
  });

  it('只合并相邻：同值被打断后重新起一组', (): void => {
    expect(mergeSpans(rows([{ type: 'A' }, { type: 'B' }, { type: 'A' }]), 'type')).toEqual([
      1, 1, 1,
    ]);
  });

  it('空值不参与合并：两行都没有取值推不出它们同组', (): void => {
    expect(mergeSpans(rows([{ type: null }, { type: null }, { type: 'A' }]), 'type')).toEqual([
      1, 1, 1,
    ]);
  });

  it('未声明合并字段时每行各自成列', (): void => {
    expect(mergeSpans(rows([{ type: 'A' }, { type: 'A' }]), undefined)).toEqual([1, 1]);
  });

  it('空行集与单行', (): void => {
    expect(mergeSpans([], 'type')).toEqual([]);
    expect(mergeSpans(rows([{ type: 'A' }]), 'type')).toEqual([1]);
  });

  it('rowSpan 之和等于行数：不会漏渲染也不会多渲染单元格', (): void => {
    const spans = mergeSpans(
      rows([{ type: 'A' }, { type: 'A' }, { type: 'A' }, { type: 'B' }, { type: 'B' }]),
      'type',
    );
    expect(spans.reduce((sum, span): number => sum + span, 0)).toBe(5);
  });
});

describe('表格默认两位小数与金额多语言自适应', (): void => {
  const sampleRows: Row[] = [
    { decimal: 12345.6789, integer: 50, code: '001234', cny: 125000000, usd: 125000000 },
  ];
  const data: NamedDataSlots = {
    main: {
      fields: {
        decimal: { type: 'number', role: 'measure', label: '未配格式小数' },
        integer: { type: 'number', role: 'measure', label: '整数' },
        code: { type: 'string', role: 'dimension', label: '编号' },
        cny: { type: 'money', role: 'measure', currency: 'CNY', label: '人民币金额' },
        usd: { type: 'money', role: 'measure', currency: 'USD', label: '美元金额' },
      },
      snapshot: {
        status: 'ready',
        rows: sampleRows,
      },
    },
  };
  const [row] = rows(sampleRows);

  it('未声明格式的数字默认最多保留两位小数并去尾零，显式 number 保留原精度', (): void => {
    expect(alignedCellText('decimal', data, row)).toBe('12,345.68');
    expect(alignedCellText({ data: 'main', field: 'decimal', format: 'number' }, data, row)).toBe(
      '12,345.6789',
    );
    expect(alignedCellText('integer', data, row)).toBe('50');
    expect(alignedCellText('code', data, row)).toBe('001234');
  });

  it('金额字段按 locale 自动切换中英文数量级单位', (): void => {
    expect(alignedCellText('cny', data, row, { locale: 'zh-CN' })).toBe('1.25亿');
    expect(alignedCellText('cny', data, row, { locale: 'en-US' })).toBe('¥125M');
    expect(alignedCellText('usd', data, row, { locale: 'zh-CN' })).toBe('125M');
    expect(alignedCellText('usd', data, row, { locale: 'en-US' })).toBe('$125M');
  });
});
