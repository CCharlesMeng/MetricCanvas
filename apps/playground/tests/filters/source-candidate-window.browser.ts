import { expect, test, type Locator, type Page } from '@playwright/test';

interface WindowRequest {
  kind: 'page' | 'selection';
  offset: number;
  limit: number;
  dataSourceIds?: string[];
}

async function observeWindows(
  page: Page,
  targetSource?: string,
): Promise<() => Promise<number[][]>> {
  await page.addInitScript((): void => {
    const requests: WindowRequest[] = [];
    Object.assign(window, { candidateWindows: requests });
    window.addEventListener('metriccanvas:source-candidate-window', (event): number =>
      requests.push((event as CustomEvent<WindowRequest>).detail),
    );
  });
  return (): Promise<number[][]> =>
    page.evaluate(
      (sourceId): number[][] =>
        (window as unknown as { candidateWindows: WindowRequest[] }).candidateWindows
          .filter(
            (request): boolean | undefined =>
              request.kind === 'page' && (!sourceId || request.dataSourceIds?.includes(sourceId)),
          )
          .map(({ offset, limit }): number[] => [offset, limit]),
      targetSource,
    );
}

async function openMenu(
  page: Page,
  state = 'ready',
): Promise<{
  group: Locator;
  menu: Locator;
  list: Locator;
  requestWindows: () => Promise<number[][]>;
}> {
  const requestWindows = await observeWindows(page, 'fscp-service-options');
  await page.goto(
    `/pages/filters-controls-exclusions-and-visibility?state=${state}#fscp-filters-chart`,
  );
  const group = page.locator('[data-filter-group="fscp-service"]');
  const trigger = group.getByRole('button', { name: '云服务排除项', exact: true });
  await expect(trigger).toBeVisible();
  expect(await requestWindows()).toEqual([]);
  await trigger.click();
  const menu = group.getByRole('dialog', { name: '云服务排除项候选' });
  return { group, menu, list: menu.getByRole('listbox'), requestWindows };
}

async function scrollToEnd(list: Locator): Promise<void> {
  await list.evaluate((element): void => {
    element.scrollTop = element.scrollHeight;
  });
}

test('preloads the first 20 exclusions while closed and loads one more batch on scroll', async ({
  page,
}): Promise<void> => {
  const requestWindows = await observeWindows(page, 'fced-service-options');
  await page.goto('/pages/filters-controls-exclusions-and-visibility#fced-filters-chart');
  const group = page.locator('[data-filter-group="fced-service"]');
  const trigger = group.getByRole('button', { name: '云服务排除项', exact: true });
  const dialog = group.getByRole('dialog', { name: '云服务排除项候选' });
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(requestWindows).toEqual([[0, 20]]);
  await trigger.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: '甲云服务25', exact: true })).toBeVisible();
  expect(await requestWindows()).toEqual([[0, 20]]);
  await scrollToEnd(dialog.getByRole('listbox'));
  await expect(dialog.getByRole('option', { name: '甲云服务05', exact: true })).toBeVisible();
  expect(await requestWindows()).toEqual([
    [0, 20],
    [20, 20],
  ]);
  await page.keyboard.press('Escape');
  await switchScope(page, 'fced-service-scope', '乙');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect.poll(requestWindows).toEqual([
    [0, 20],
    [20, 20],
    [0, 20],
  ]);
  await trigger.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: '乙云服务12', exact: true })).toBeVisible();
  await expect(dialog.getByRole('option', { name: '甲云服务25', exact: true })).toHaveCount(0);
});

test('debounces remote candidates, waits for IME and discards a search when the menu closes', async ({
  page,
}): Promise<void> => {
  const { menu, list, requestWindows } = await openMenu(page);
  await expect(list.getByRole('option', { name: '甲云服务10', exact: true })).toBeVisible();
  await page.clock.install();
  const search = menu.getByRole('textbox');
  await search.fill('2');
  await search.dispatchEvent('compositionstart');
  await search.fill('甲云服');
  await page.clock.runFor(400);
  expect(await requestWindows()).toEqual([[0, 10]]);
  await search.dispatchEvent('compositionend');
  await search.fill('25');
  await expect(list.getByRole('option', { name: '甲云服务25', exact: true })).toBeVisible();
  expect(await requestWindows()).toEqual([
    [0, 10],
    [0, 10],
  ]);

  await search.fill('26');
  await search.press('Escape');
  await expect(menu).toBeHidden();
  await page.clock.runFor(400);
  expect(await requestWindows()).toEqual([
    [0, 10],
    [0, 10],
  ]);
});

test('requests one candidate window, loads more on scroll and keeps exclusions across search', async ({
  page,
}): Promise<void> => {
  const { group, menu, list, requestWindows } = await openMenu(page);
  await expect(list.getByRole('option', { name: '甲云服务10', exact: true })).toBeVisible();
  expect(await requestWindows()).toEqual([[0, 10]]);
  await expect(list.getByRole('option', { name: '全选' })).toHaveCount(0);
  await scrollToEnd(list);
  const choice = list.getByRole('option', { name: '甲云服务12', exact: true });
  await expect(choice).toBeVisible();
  expect(await requestWindows()).toEqual([
    [0, 10],
    [10, 10],
  ]);
  await choice.click();
  await expect(group.getByRole('button', { name: '移除云服务排除项：甲云服务12' })).toBeVisible();
  await menu.getByRole('textbox').fill('25');
  await expect(list.getByRole('option', { name: '甲云服务25', exact: true })).toBeVisible();
  await expect(list.getByRole('option')).toHaveCount(1);
  expect(await requestWindows()).toEqual([
    [0, 10],
    [10, 10],
    [0, 10],
  ]);
  await expect(group.getByRole('button', { name: '移除云服务排除项：甲云服务12' })).toBeVisible();
  await menu.getByRole('textbox').fill('');
  await expect(list.getByRole('option', { name: '甲云服务10', exact: true })).toBeVisible();
  await scrollToEnd(list);
  await expect(list.getByRole('option', { name: '甲云服务20', exact: true })).toBeVisible();
  await scrollToEnd(list);
  await expect(list.getByRole('option', { name: '全选' })).toBeVisible();
  expect(await requestWindows()).toEqual([
    [0, 10],
    [10, 10],
    [0, 10],
    [20, 10],
  ]);
  await menu.getByRole('textbox').press('Escape');
  await switchScope(page, 'fscp-service-scope', '乙');
  // @test-governance-allow-assertion-change: 6.143 independent exclusion filters preserve exclusions across scope changes without confirmation (pre-6.125 confirmation unit-tested in business-filter-coordinator.test.ts & exclusion-filters.test.ts)
  await expect(group.getByRole('button', { name: '移除云服务排除项：甲云服务12' })).toHaveCount(1);
  await group.getByRole('button', { name: '云服务排除项', exact: true }).click();
  await expect(list.getByRole('option', { name: '乙云服务01', exact: true })).toBeVisible();
  await expect(list.getByRole('option', { name: '甲云服务01', exact: true })).toHaveCount(0);
});

test('retries the failed window without discarding visible choices', async ({
  page,
}): Promise<void> => {
  const { menu, list, requestWindows } = await openMenu(page, 'page-failure');
  await expect(list.getByRole('option', { name: '甲云服务10', exact: true })).toBeVisible();
  await scrollToEnd(list);
  await expect(menu.getByRole('alert')).toHaveText('后续候选项加载失败');
  await expect(list.getByRole('option', { name: '甲云服务01', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: '重试' }).click();
  await expect(list.getByRole('option', { name: '甲云服务20', exact: true })).toBeVisible();
  expect(await requestWindows()).toEqual([
    [0, 10],
    [10, 10],
    [10, 10],
  ]);
});

test('shows an empty candidate window and does not request a continuation', async ({
  page,
}): Promise<void> => {
  const { menu, requestWindows } = await openMenu(page, 'empty');
  await expect(menu.getByRole('status')).toHaveText('无候选项');
  expect(await requestWindows()).toEqual([[0, 10]]);
});

async function switchScope(page: Page, scopeId: string, label: string): Promise<void> {
  const scope = page.locator(`[data-filter-id="${scopeId}"]`);
  await scope.getByRole('button', { name: '范围', exact: true }).click();
  await scope.getByRole('option', { name: label, exact: true }).click();
}

// @test-governance-allow-assertion-change: retire obsolete pre-6.125 (6.123/6.124) UI confirmation specs per Wave T3 plan §4 (covered by packages/engine/runtime/tests/business-filter-coordinator.test.ts & packages/page/tests/exclusion-filters.test.ts)
