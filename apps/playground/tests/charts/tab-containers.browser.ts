// Browser invariants for multi-table Tab containers: unclipped sizing, independent pagination and filter growth.
// Spec: docs/page-metadata/components/tabs.md
import { expect, test, type Locator } from '@playwright/test';

interface PanelGeometry {
  overflowX: string;
  overflowY: string;
  height: number;
  scrollHeight: number;
  bottom: number;
  containerBottom: number;
  lastTableBottom: number;
}

interface VerticalBounds {
  top: number;
  bottom: number;
  height: number;
}
interface PanelBounds {
  upper: VerticalBounds;
  lower: VerticalBounds;
  upperHost: VerticalBounds;
  panel: VerticalBounds;
  container: VerticalBounds;
  section: VerticalBounds;
}

async function expectUnclippedMultiple(container: Locator): Promise<void> {
  const panel = container.locator('[data-tab-panel="multiple"]');
  await expect(panel.locator('.table-widget')).toHaveCount(2);
  const geometry = await panel.evaluate((el): PanelGeometry => {
    const style = getComputedStyle(el);
    const tabContainer = el.closest('.tab-container');
    if (!tabContainer) {
      throw Error('缺少页签容器');
    }
    const lastTable = Array.from(el.querySelectorAll('.table-widget')).at(-1);
    if (!lastTable) {
      throw Error('缺少末尾表格');
    }
    return {
      overflowX: style.overflowX,
      overflowY: style.overflowY,
      height: el.clientHeight,
      scrollHeight: el.scrollHeight,
      bottom: el.getBoundingClientRect().bottom,
      containerBottom: tabContainer.getBoundingClientRect().bottom,
      lastTableBottom: lastTable.getBoundingClientRect().bottom,
    };
  });
  expect(geometry.overflowX).toBe('visible');
  expect(geometry.overflowY).toBe('visible');
  expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.height + 1);
  expect(geometry.lastTableBottom).toBeLessThanOrEqual(geometry.bottom + 1);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.containerBottom + 1);
}

async function growthBoxes(container: Locator): Promise<PanelBounds> {
  return container.evaluate((el): PanelBounds => {
    const panel = el.querySelector('[data-tab-panel="multiple"]');
    if (!panel) {
      throw Error('缺少多表面板');
    }
    const [upper, lower] = panel.querySelectorAll('.table-widget');
    const rect = (node: Element | null): { top: number; bottom: number; height: number } => {
      if (!node) {
        throw Error('缺少布局测量节点');
      }
      const box = node.getBoundingClientRect();
      return {
        top: box.top + window.scrollY,
        bottom: box.bottom + window.scrollY,
        height: box.height,
      };
    };
    return {
      upper: rect(upper),
      lower: rect(lower),
      upperHost: rect(upper.parentElement),
      panel: rect(panel),
      container: rect(el),
      section: rect(el.closest('.page-section')),
    };
  });
}

async function expectNoGrowthOverlap(container: Locator): Promise<void> {
  await expect
    .poll(async (): Promise<number> => {
      const box = await growthBoxes(container);
      return Math.max(
        box.upper.bottom - box.lower.top,
        box.upper.bottom - box.upperHost.bottom,
        box.lower.bottom - box.panel.bottom,
        box.panel.bottom - box.container.bottom,
        box.container.bottom - box.section.bottom,
      );
    })
    .toBeLessThanOrEqual(1);
}

test('tab multiple tables keep unclipped heights, independent pagination and mobile horizontal scroll', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/layout-cards-tabs-and-i18n?section=tmt-default,tmt-compact,tmt-analysis-stack,tmt-grid#tmt-default',
  );
  const containers = page.locator('[data-section-id^="tmt-"] .tab-container');
  await expect(containers).toHaveCount(4);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (let index = 0; index < 4; index += 1) {
      const container = containers.nth(index);
      await expectUnclippedMultiple(container);
      const multiHeight = await container.evaluate(
        (el): number => el.getBoundingClientRect().height,
      );
      await container.getByRole('tab', { name: '单个表格', exact: true }).click();
      await expect(container.locator('[data-tab-panel="single"]')).toBeVisible();
      const singleHeight = await container.evaluate(
        (el): number => el.getBoundingClientRect().height,
      );
      expect(singleHeight).toBeLessThan(multiHeight);
      await container.getByRole('tab', { name: '多个表格', exact: true }).click();
      await expectUnclippedMultiple(container);
    }

    const firstTable = containers
      .first()
      .locator('[data-tab-panel="multiple"] .table-widget')
      .first();
    const secondTable = containers
      .first()
      .locator('[data-tab-panel="multiple"] .table-widget')
      .nth(1);
    await firstTable.getByRole('button', { name: '下一页', exact: true }).click();
    await expect(firstTable.locator('tbody tr').first()).toContainText('合成记录11');
    await expect(secondTable.locator('tbody tr').first()).toContainText('合成记录1');
    await containers.first().getByRole('tab', { name: '单个表格', exact: true }).click();
    await containers.first().getByRole('tab', { name: '多个表格', exact: true }).click();
    await expect(firstTable.locator('tbody tr').first()).toContainText('合成记录11');
    if (width === 390) {
      const scroll = firstTable.locator('.scroll');
      expect(await scroll.evaluate((el): number => el.scrollWidth)).toBeGreaterThan(
        await scroll.evaluate((el): number => el.clientWidth),
      );
      await scroll.evaluate((el): void => {
        el.scrollLeft = 200;
      });
      expect(await scroll.evaluate((el): number => el.scrollLeft)).toBeGreaterThan(0);
    }
    await firstTable.getByRole('button', { name: '上一页', exact: true }).click();
  }
});

test('tab container dynamically grows and shrinks on table search without overlapping siblings', async ({
  page,
}): Promise<void> => {
  await page.goto(
    '/pages/layout-cards-tabs-and-i18n?section=ttfg-default,ttfg-compact,ttfg-analysis-stack,ttfg-grid,report-compact#ttfg-default',
  );
  const containers = page.locator(
    '[data-section-id^="ttfg-"] .tab-container, [data-section-id="report-compact"] .tab-container',
  );
  await expect(containers).toHaveCount(5);

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    for (let index = 0; index < 5; index += 1) {
      const container = containers.nth(index);
      const upper = container.locator('[data-tab-panel="multiple"] .table-widget').first();
      const input = upper.getByRole('searchbox', { name: '表格搜索', exact: true });
      await input.fill('第一组');
      await input.press('Enter');
      await expect(upper.locator('tbody tr')).toHaveCount(10);
      await expectNoGrowthOverlap(container);
      const ten = await growthBoxes(container);

      await upper.getByRole('button', { name: '清空表格搜索', exact: true }).click();
      await expect(upper.locator('tbody tr')).toHaveCount(20);
      await expectNoGrowthOverlap(container);
      const twenty = await growthBoxes(container);
      expect(twenty.upper.height).toBeGreaterThan(ten.upper.height + 20);
      expect(twenty.lower.top).toBeGreaterThan(ten.lower.top + 20);

      await input.fill('不存在的记录');
      await input.press('Enter');
      await expect(upper.locator('.empty-row')).toHaveText('暂无数据');
      await expectNoGrowthOverlap(container);
      await upper.getByRole('button', { name: '清空表格搜索', exact: true }).click();
    }
  }
});
