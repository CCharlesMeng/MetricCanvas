// Browser invariants for pagedUnion (composite key, generated UUID key) and data recovery diagnostics.
// Spec: docs/page-metadata/data-sources.md#paged-union & #table-result-recovery
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

const missingKeyDoc = readFileSync(
  new URL(
    '../../../../packages/page/fixtures/contract-valid/missing-organization-key.json',
    import.meta.url,
  ),
  'utf8',
);

test('pagedUnion composite key paginates, searches, sorts, exports and handles row failures', async ({
  page,
}): Promise<void> => {
  await page.route('**/favicon.ico', (route): Promise<void> => route.fulfill({ status: 204 }));
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on('pageerror', (error): number => pageErrors.push(error.message));
  page.on('console', (msg): void => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  const table = page.locator('[data-component="multi-source-composite-key/msck-opinions-table"]');
  await page.goto(
    '/pages/table-joins-union-and-recovery?section=multi-source-composite-key#multi-source-composite-key',
  );
  await expect(table.locator('.total')).toContainText('256', { timeout: 25_000 });
  await expect(table.getByRole('cell', { name: '审批人甲', exact: true })).toHaveCount(3);
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('button[aria-current="page"]')).toHaveText('2');

  await table.getByRole('searchbox', { name: '表格搜索' }).fill('审批人甲');
  await table.getByRole('searchbox', { name: '表格搜索' }).press('Enter');
  await expect(table.locator('.total')).toContainText('3');
  await expect(table.getByRole('cell', { name: '示例二处', exact: true })).toHaveCount(1);
  await table.locator('th').filter({ hasText: '决策总次数' }).click();
  await expect(table.locator('tbody tr')).toHaveCount(3);

  const downloadPending = page.waitForEvent('download');
  await table.getByRole('button', { name: '导出', exact: true }).click();
  const downloaded = await downloadPending;
  expect((await readFile((await downloaded.path()))).subarray(0, 2).toString()).toBe('PK');

  for (const failure of ['duplicate-composite', 'missing-composite-key']) {
    await page.goto(
      `/pages/table-joins-union-and-recovery?section=multi-source-composite-key&rowFailure=${failure}#multi-source-composite-key`,
    );
    await expect(table.locator('.total')).toContainText('255');
    await expect(table.getByText('部分数据异常，当前展示可用结果', { exact: true })).toHaveCount(0);
  }
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('pagedUnion generated UUID key retains duplicate/nullable tuples and restores ordering', async ({
  page,
}): Promise<void> => {
  await page.route('**/favicon.ico', (route): Promise<void> => route.fulfill({ status: 204 }));
  const consoleErrors: string[] = [];
  page.on('console', (msg): void => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  const table = page.locator('[data-component="multi-source-generated-key/msgk-opinions-table"]');
  await page.goto(
    '/pages/table-joins-union-and-recovery?section=multi-source-generated-key#multi-source-generated-key',
  );
  await expect(table.locator('.total')).toContainText('256', { timeout: 25_000 });
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('button[aria-current="page"]')).toHaveText('2');
  await table.getByRole('searchbox', { name: '表格搜索' }).fill('审批人甲');
  await table.getByRole('searchbox', { name: '表格搜索' }).press('Enter');
  await expect(table.locator('.total')).toContainText('3');

  for (const failure of ['missing-composite-key', 'duplicate-composite', 'order']) {
    await page.goto(
      `/pages/table-joins-union-and-recovery?section=multi-source-generated-key&rowFailure=${failure}#multi-source-generated-key`,
    );
    await expect(table.locator('.total')).toContainText('256');
    await expect(table.locator('tbody tr')).toHaveCount(20);
    await expect(table.getByText('部分数据异常，当前展示可用结果', { exact: true })).toHaveCount(0);
  }
  expect(consoleErrors).toEqual([]);
});

test('table data recovery and missing keys warn only in console without page banners', async ({
  page,
}): Promise<void> => {
  const warnings: string[] = [];
  await page.exposeFunction('__recordPagedUnionWarning', (text: string): void => {
    warnings.push(text);
  });
  await page.addInitScript((): void => {
    window.addEventListener('metriccanvas:debug-warning', (event): void => {
      const detail = (event as CustomEvent<{ message: string; details: unknown[] }>).detail;
      const parts = [detail.message, ...detail.details.map((item): string => String(item))];
      (
        window as typeof window & { __recordPagedUnionWarning?: (text: string) => void }
      ).__recordPagedUnionWarning?.(parts.join(' '));
    });
  });
  page.on('console', (msg): void => {
    if (msg.type() === 'warning') {
      warnings.push(msg.text());
    }
  });

  await page.goto(
    '/pages/table-joins-union-and-recovery?section=table-data-recovery#table-data-recovery',
  );
  const union = page.locator('[data-component="table-data-recovery/recov-opinions-table"]');
  const records = page.locator(
    '[data-component="table-data-recovery/recov-rejection-details-table"]',
  );
  await expect(union.locator('.total')).toContainText('6', { timeout: 25_000 });
  await expect(records.locator('.total')).toContainText('8');
  await expect(page.locator('.data-warning, .data-notice')).toHaveCount(0);
  await expect.poll((): string => warnings.join('\n')).toContain('TABLE_RESULT_RECOVERED');

  warnings.length = 0;
  await page.goto(
    '/pages/table-joins-union-and-recovery?section=table-data-recovery&recoveryState=ready#table-data-recovery',
  );
  await expect(union.locator('.total')).toContainText('8');
  expect(warnings.filter((message): boolean => message.includes('TABLE_RESULT_RECOVERED'))).toEqual([]);

  warnings.length = 0;
  await page.goto('/preview');
  await page.getByRole('textbox', { name: 'Page JSON 编辑器' }).fill(missingKeyDoc);
  await expect(page.locator('.table-widget').first()).toBeVisible();
  await expect.poll((): string => warnings.join('\n')).toContain('TABLE_DATA_WARNING');
  await expect(page.locator('.data-warning, .data-notice')).toHaveCount(0);
});
