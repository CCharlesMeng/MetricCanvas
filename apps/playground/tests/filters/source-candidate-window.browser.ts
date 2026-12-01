import { expect, test, type Locator, type Page } from '@playwright/test';

type WindowRequest = { kind:'page'|'selection'; offset:number; limit:number; dataSourceIds?: string[] };

async function observeWindows(page:Page, targetSource?: string) {
  await page.addInitScript(() => {
    const requests:WindowRequest[] = [];
    Object.assign(window, {candidateWindows:requests});
    window.addEventListener('metriccanvas:source-candidate-window', event => requests.push((event as CustomEvent<WindowRequest>).detail));
  });
  return () => page.evaluate((sourceId) => (window as unknown as {candidateWindows:WindowRequest[]}).candidateWindows
    .filter(request => request.kind === 'page' && (!sourceId || request.dataSourceIds?.includes(sourceId))).map(({offset,limit}) => [offset,limit]), targetSource);
}

async function openMenu(page:Page, state='ready') {
  const requestWindows = await observeWindows(page, 'fscp-service-options');
  await page.goto(`/pages/filters-controls-exclusions-and-visibility?state=${state}#fscp-filters-chart`);
  const group = page.locator('[data-filter-group="fscp-service"]');
  const trigger = group.getByRole('button',{name:'云服务排除项',exact:true});
  await expect(trigger).toBeVisible();
  expect(await requestWindows()).toEqual([]);
  await trigger.click();
  const menu = group.getByRole('dialog',{name:'云服务排除项候选'});
  return {group, menu, list:menu.getByRole('listbox'), requestWindows};
}

async function scrollToEnd(list:Locator) {
  await list.evaluate(element => { element.scrollTop = element.scrollHeight; });
}

test('preloads the first 20 exclusions while closed and loads one more batch on scroll', async ({page}) => {
  const requestWindows = await observeWindows(page, 'fced-service-options');
  await page.goto('/pages/filters-controls-exclusions-and-visibility#fced-filters-chart');
  const group = page.locator('[data-filter-group="fced-service"]');
  const trigger = group.getByRole('button',{name:'云服务排除项',exact:true});
  const dialog = group.getByRole('dialog',{name:'云服务排除项候选'});
  await expect(trigger).toHaveAttribute('aria-expanded','false');
  await expect.poll(requestWindows).toEqual([[0,20]]);
  await trigger.press('ArrowDown');
  await expect(dialog.getByRole('option',{name:'甲云服务25',exact:true})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,20]]);
  await scrollToEnd(dialog.getByRole('listbox'));
  await expect(dialog.getByRole('option',{name:'甲云服务05',exact:true})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,20],[20,20]]);
  await page.keyboard.press('Escape');
  await switchScope(page, 'fced-service-scope', '乙');
  await expect(trigger).toHaveAttribute('aria-expanded','false');
  await expect.poll(requestWindows).toEqual([[0,20],[20,20],[0,20]]);
  await trigger.press('ArrowDown');
  await expect(dialog.getByRole('option',{name:'乙云服务12',exact:true})).toBeVisible();
  await expect(dialog.getByRole('option',{name:'甲云服务25',exact:true})).toHaveCount(0);
});

test('debounces remote candidates, waits for IME and discards a search when the menu closes', async ({page}) => {
  const {menu,list,requestWindows} = await openMenu(page);
  await expect(list.getByRole('option',{name:'甲云服务10',exact:true})).toBeVisible();
  await page.clock.install();
  const search = menu.getByRole('textbox');
  await search.fill('2');
  await search.dispatchEvent('compositionstart');
  await search.fill('甲云服');
  await page.clock.runFor(400);
  expect(await requestWindows()).toEqual([[0,10]]);
  await search.dispatchEvent('compositionend');
  await search.fill('25');
  await expect(list.getByRole('option',{name:'甲云服务25',exact:true})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,10],[0,10]]);

  await search.fill('26');
  await search.press('Escape');
  await expect(menu).toBeHidden();
  await page.clock.runFor(400);
  expect(await requestWindows()).toEqual([[0,10],[0,10]]);
});

test('requests one candidate window, loads more on scroll and keeps exclusions across search',async({page})=>{
  const {group,menu,list,requestWindows} = await openMenu(page);
  await expect(list.getByRole('option',{name:'甲云服务10',exact:true})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,10]]);
  await expect(list.getByRole('option',{name:'全选'})).toHaveCount(0);
  await scrollToEnd(list);
  const choice = list.getByRole('option',{name:'甲云服务12',exact:true});
  await expect(choice).toBeVisible();
  expect(await requestWindows()).toEqual([[0,10],[10,10]]);
  await choice.click();
  await expect(group.getByRole('button',{name:'移除云服务排除项：甲云服务12'})).toBeVisible();
  await menu.getByRole('textbox').fill('25');
  await expect(list.getByRole('option',{name:'甲云服务25',exact:true})).toBeVisible();
  await expect(list.getByRole('option')).toHaveCount(1);
  expect(await requestWindows()).toEqual([[0,10],[10,10],[0,10]]);
  await expect(group.getByRole('button',{name:'移除云服务排除项：甲云服务12'})).toBeVisible();
  await menu.getByRole('textbox').fill('');
  await expect(list.getByRole('option',{name:'甲云服务10',exact:true})).toBeVisible();
  await scrollToEnd(list);
  await expect(list.getByRole('option',{name:'甲云服务20',exact:true})).toBeVisible();
  await scrollToEnd(list);
  await expect(list.getByRole('option',{name:'全选'})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,10],[10,10],[0,10],[20,10]]);
  await menu.getByRole('textbox').press('Escape');
  await switchScope(page, 'fscp-service-scope', '乙');
  await expect(group.getByRole('button',{name:'移除云服务排除项：甲云服务12'})).toHaveCount(0);
  await group.getByRole('button',{name:'云服务排除项',exact:true}).click();
  await expect(list.getByRole('option',{name:'乙云服务01',exact:true})).toBeVisible();
  await expect(list.getByRole('option',{name:'甲云服务01',exact:true})).toHaveCount(0);
});

test('retries the failed window without discarding visible choices',async({page})=>{
  const {menu,list,requestWindows} = await openMenu(page, 'page-failure');
  await expect(list.getByRole('option',{name:'甲云服务10',exact:true})).toBeVisible();
  await scrollToEnd(list);
  await expect(menu.getByRole('alert')).toHaveText('后续候选项加载失败');
  await expect(list.getByRole('option',{name:'甲云服务01',exact:true})).toBeVisible();
  await menu.getByRole('button',{name:'重试'}).click();
  await expect(list.getByRole('option',{name:'甲云服务20',exact:true})).toBeVisible();
  expect(await requestWindows()).toEqual([[0,10],[10,10],[10,10]]);
});

test('shows an empty candidate window and does not request a continuation',async({page})=>{
  const {menu,requestWindows} = await openMenu(page, 'empty');
  await expect(menu.getByRole('status')).toHaveText('无候选项');
  expect(await requestWindows()).toEqual([[0,10]]);
});

async function switchScope(page:Page, scopeId:string, label:string) {
  const scope = page.locator(`[data-filter-id="${scopeId}"]`);
  await scope.getByRole('button',{name:'范围',exact:true}).click();
  await scope.getByRole('option',{name:label,exact:true}).click();
}

test('6.124 continues from an unrestricted exclusion and waits after clearing a real choice', async ({page}) => {
  await page.goto('/pages/filters-controls-exclusions-and-visibility#fscp-filters-chart');
  const group = page.locator('[data-filter-group="fscp-service"]');
  const chart = page.locator('[data-section-id="fscp-filters-chart"] article .widget-content').filter({has:page.locator('.echart')});
  await expect(chart).toHaveAttribute('aria-busy','false');

  await switchScope(page, 'fscp-service-scope', '乙');
  await expect(chart).toHaveAttribute('aria-busy','false');
  await expect(group.locator('[data-filter-confirmation]')).toHaveCount(0);

  await group.getByRole('button',{name:'云服务排除项',exact:true}).click();
  await group.getByRole('option',{name:'乙云服务01',exact:true}).click();
  await page.keyboard.press('Escape');
  await expect(chart).toHaveAttribute('aria-busy','false');

  await switchScope(page, 'fscp-service-scope', '甲');
  await expect(group.locator('[data-filter-confirmation]').getByRole('status')).toHaveText('筛选范围已变更，请重新选择');
  await expect(chart).toHaveAttribute('inert','');
  await group.getByRole('button',{name:'确认不限',exact:true}).click();
  await expect(chart).toHaveAttribute('aria-busy','false');
  await expect(chart).not.toHaveAttribute('inert','');
});

test('6.123 still requires confirmation for an empty exclusion', async ({page}) => {
  await page.route('**/filters-controls-exclusions-and-visibility.json*', async route => {
    const response = await route.fetch();
    const original = await response.text();
    const historical = original.replaceAll('6.143','6.123');
    expect(historical).not.toBe(original);
    await route.fulfill({response,body:historical});
  });
  await page.goto('/pages/filters-controls-exclusions-and-visibility#fscp-filters-chart');
  const group = page.locator('[data-filter-group="fscp-service"]');
  await expect(group.getByRole('button',{name:'云服务排除项',exact:true})).toBeVisible();
  await switchScope(page, 'fscp-service-scope', '乙');
  await expect(group.getByRole('button',{name:'确认不限',exact:true})).toBeEnabled();
  await group.getByRole('button',{name:'确认不限',exact:true}).click();
  await expect(group.locator('[data-filter-confirmation]')).toHaveCount(0);
});
