// Browser invariants for Playground automatic business-route preview, middle-click tabs, zero external requests and /navigation-target fallback.
// Spec: apps/playground/README.md#业务路由自动预览
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const sourceDoc = readFileSync(
  new URL(
    '../../../../pages/capabilities/navigation/navigation-source-capabilities.json',
    import.meta.url,
  ),
  'utf8',
);

async function expectTargetProject(tab: Page, id: string): Promise<void> {
  await expect(
    tab.locator('[data-section-id="summary"]').getByText(id, { exact: true }),
  ).toBeVisible();
  expect(new URL(tab.url()).pathname).toBe('/pages/navigation-target-capabilities');
  expect(new URL(tab.url()).searchParams.get('project-id')).toBe(id);
}

test('business route links open target pages locally with zero external requests and preserve /navigation-target details', async ({
  page,
  context,
}): Promise<void> => {
  const errors: string[] = [];
  const remoteRequests: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  context.on(
    'page',
    (tab): Page => tab.on('pageerror', (error): number => errors.push(error.message)),
  );
  context.on('request', (request): void => {
    if (new URL(request.url()).hostname === 'business.example') {
      remoteRequests.push(request.url());
    }
  });

  const openSource = async (): Promise<void> => {
    await page.goto('/pages/navigation-source-capabilities#playground-route-source');
    await expect(page.getByRole('link', { name: /^打开本地目标页/ })).toHaveAttribute(
      'href',
      '/pages/navigation-target-capabilities?prt-region=north&prt-region=south&project-id=P001#summary',
    );
  };

  await openSource();
  const link = page.getByRole('link', { name: /^打开本地目标页/ });
  const popupPromise = context.waitForEvent('page');
  await link.click({ button: 'middle' });
  const popup = await popupPromise;
  await expectTargetProject(popup, 'P001');
  await popup.close();

  await link.click();
  await expectTargetProject(page, 'P001');
  expect(new URL(page.url()).searchParams.getAll('prt-region')).toEqual(['north', 'south']);
  expect(new URL(page.url()).hash).toBe('#summary');
  await page.reload();
  await expectTargetProject(page, 'P001');
  await page.locator('[data-dashboard-back]').click();
  await expect(page).toHaveURL(
    /\/pages\/navigation-source-capabilities(?:#playground-route-source)?$/,
  );

  const guarded = page.getByRole('link', { name: /^校验目标输入后打开/ });
  await expect(guarded).toHaveAttribute(
    'href',
    '/pages/navigation-target-capabilities?project-id=P001',
  );
  await guarded.click();
  await expectTargetProject(page, 'P001');

  await openSource();
  await page.getByRole('link', { name: /^绝对业务地址预览/ }).click();
  await expectTargetProject(page, 'P002');

  await openSource();
  await page.getByRole('link', { name: /^查看未收录目标/ }).click();
  await expect(
    page.getByRole('heading', { name: '本地未收录该目标页', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-target-href]')).toContainText(
    '/operation-map/playground-route-unavailable?project-id=P003&region=north&region=south#summary',
  );
  await expect(page.locator('dd')).toHaveText(['P003', 'north', 'south']);
  await page.reload();
  await expect(page.locator('[data-target-href]')).toContainText('project-id=P003');

  await page.goto('/preview');
  await page.getByRole('textbox', { name: 'Page JSON 编辑器', exact: true }).fill(sourceDoc);
  await expect(page.getByRole('link', { name: /^校验目标输入后打开/ })).toHaveAttribute(
    'href',
    '/pages/navigation-target-capabilities?project-id=P001',
  );
  await page.getByRole('link', { name: /^校验目标输入后打开/ }).click();
  await expectTargetProject(page, 'P001');

  expect(remoteRequests).toEqual([]);
  expect(errors).toEqual([]);
});
