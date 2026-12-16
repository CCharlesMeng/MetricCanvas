import { readFileSync } from 'node:fs';
import type { MetricCardComponent } from '@metriccanvas/page/internal';
import { expect, it } from 'vitest';
import { parsePage } from '../../../../page/src/validate';
import { metricConnectionItems } from '../../src/section-layout/metric-connections';
import { requiredFixture } from '../../../runtime/tests/required-fixture';
type CompactCard = Omit<MetricCardComponent, 'layout'> & { layout: { span: number } };

function cards(): MetricCardComponent[] {
  const parsed = parsePage(
    JSON.parse(readFileSync('pages/capabilities/layout/layout-cards-tabs-and-i18n.json', 'utf8')),
  );
  if (!parsed.ok) {
    throw new Error(JSON.stringify(parsed.errors));
  }
  return requiredFixture(
    parsed.page.sections.find((section): boolean => section.id === 'equation'),
    'equation',
  ).components.filter(
    (component): component is MetricCardComponent => component.type === 'metricCard',
  );
}
it('四卡连接保持原组件身份、索引与整行十二列', (): void => {
  const source = cards();
  const items = metricConnectionItems(source);
  expect(items).toHaveLength(1);
  expect(items[0].span).toBe(12);
  expect(items[0].members.map((member): number => member.index)).toEqual([0, 1, 2, 3]);
  expect(items[0].members[2].component).toBe(source[2]);
});
it('隐藏只检查原相邻端点，不把第三张卡的符号连到第一张卡', (): void => {
  const source = cards();
  const items = metricConnectionItems(source, new Set([source[0].id, source[2].id, source[3].id]));
  expect(items.map((item): number[] => item.members.map((member): number => member.index))).toEqual(
    [[0], [2, 3]],
  );
});
it('无连接声明的组件保持原来的单元格和跨度', (): void => {
  const source = cards().map((component): CompactCard => ({ ...component, layout: { span: 3 } }));
  expect(
    metricConnectionItems(source).map((item): { span: number; count: number } => ({
      span: item.span,
      count: item.members.length,
    })),
  ).toEqual(
    Array.from({ length: 4 }, (): { span: number; count: number } => ({ span: 3, count: 1 })),
  );
});
