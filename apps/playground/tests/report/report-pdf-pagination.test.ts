import { describe, expect, it } from 'vitest';
import { planPdfPages } from '../../../../packages/engine/runtime-ui/src/report-export/report-pdf-pagination';
import { requireFixture } from '../fixture-values';

describe('report PDF continuous pagination', (): void => {
  it('covers a long report exactly once without inserted gaps or repeated content', (): void => {
    const height = 180024;
    const pages = planPdfPages(height, 1046);
    expect(pages[0].top).toBe(0);
    expect(requireFixture(pages.at(-1), '最后一页').bottom).toBe(height);
    pages.forEach((page, index): void => {
      expect(page.bottom - page.top).toBeLessThanOrEqual(1046);
      expect(page.headerHeight).toBe(0);
      if (index) {
        expect(page.top).toBe(pages[index - 1].bottom);
      }
    });
    expect(pages.reduce((sum, page): number => sum + page.bottom - page.top, 0)).toBe(height);
  });
  it('retains the final fractional pixel and avoids extra pages at exact boundaries', (): void => {
    expect(planPdfPages(200.25, 100).at(-1)).toEqual({ top: 200, bottom: 200.25, headerHeight: 0 });
    expect(planPdfPages(200, 100)).toHaveLength(2);
  });
  it.each([
    [0, 100],
    [100, 0],
    [100, 0.1],
    [NaN, 100],
    [100, Infinity],
  ])('rejects invalid dimensions %s / %s', (height, pageHeight): void => {
    expect((): ReturnType<typeof planPdfPages> => planPdfPages(height, pageHeight)).toThrow(
      '尺寸无效',
    );
  });
});
