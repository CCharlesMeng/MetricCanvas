import { describe, expect, it } from 'vitest';
import {
  initialTableSort,
  shouldApplyTableHeaderFilter,
  shouldShowTablePaginationControls,
  type TableSortRule,
} from '../src/components/table/model/view-state';

describe('initialTableSort', (): void => {
  it('复制本地表格排序状态，不污染调用方输入', (): void => {
    const orderBy: TableSortRule[] = [
      { field: 'hidden_metric', direction: 'desc' },
      { field: 'visible_dimension', direction: 'asc' },
    ];

    const sort = initialTableSort(orderBy);

    expect(sort).toEqual(orderBy);
    expect(sort).not.toBe(orderBy);
  });
});

describe('table header date range draft', (): void => {
  it('只有完整范围或清空可写入查询通道', (): void => {
    expect(
      shouldApplyTableHeaderFilter({
        mode: 'dateRange',
        from: '2026-07-01',
        to: '',
      }),
    ).toBe(false);
    expect(
      shouldApplyTableHeaderFilter({
        mode: 'dateRange',
        from: '2026-07-01',
        to: '2026-07-20',
      }),
    ).toBe(true);
    expect(shouldApplyTableHeaderFilter(null)).toBe(true);
  });
});

describe('table pagination controls', (): void => {
  it('仅在数据超过一页时显示页码和前后页控件', (): void => {
    expect(shouldShowTablePaginationControls(0, 10)).toBe(false);
    expect(shouldShowTablePaginationControls(10, 10)).toBe(false);
    expect(shouldShowTablePaginationControls(11, 10)).toBe(true);
  });
});
