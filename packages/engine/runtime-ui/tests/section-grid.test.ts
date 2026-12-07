import { describe, expect, it } from 'vitest';
import { sectionGridColumnCount, sectionGridTemplate } from '../src/section-grid';
import { resolveExpandedTableKey } from '../src/table-expand-layout';

describe('内容分区列轨', () => {
  it('缺省保持 12 条等权列', () => {
    expect(sectionGridColumnCount()).toBe(12);
    expect(sectionGridTemplate()).toBe('repeat(12, minmax(0, 1fr))');
  });

  it('把受控整数权重编译成运行时列轨', () => {
    expect(sectionGridColumnCount([29, 29, 22])).toBe(3);
    expect(sectionGridTemplate([29, 29, 22])).toBe(
      'minmax(0, 29fr) minmax(0, 29fr) minmax(0, 22fr)'
    );
  });
});

describe('表格同行放大状态保持', () => {
  it('原表格仍可见时保持原组件标识', () => {
    const expandable = new Set(['overview/office-table']);

    expect(resolveExpandedTableKey('overview/office-table', expandable, expandable)).toBe('overview/office-table');
  });

  it('原表格被唯一新出现的条件表格替换时承接放大状态', () => {
    expect(
      resolveExpandedTableKey(
        'overview/global-table',
        new Set(['overview/china-table']),
        new Set(['overview/global-table'])
      )
    ).toBe('overview/china-table');
  });

  it('原表格消失后不会把原本已存在的其他表格错误放大', () => {
    expect(
      resolveExpandedTableKey(
        'overview/table-a',
        new Set(['overview/table-b']),
        new Set(['overview/table-a', 'overview/table-b'])
      )
    ).toBeUndefined();
  });
});
