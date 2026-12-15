import { expect, test } from '@playwright/test';

test('selected columns appear first; a failed supplement keeps them and prevents export', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/progressive-columns-review');
  const table = page.locator('.table-widget');
  await expect(table.getByRole('cell', { name: '测试项目1', exact: true })).toBeVisible();
  await expect(table).toHaveAttribute('aria-busy', 'true');
  // floor-allow: confirmed contract update — ready hyperlink columns remain clickable while other columns are still loading or failed
  await expect(table.locator('tbody')).not.toHaveAttribute('inert', '');
  await expect(table.locator('tbody tr').first().locator('.skeleton')).not.toHaveCount(0);
  await expect(table.locator('.loading-spinner')).toHaveCount(0);
  await expect(table.getByRole('button', { name: '导出', exact: true })).toBeDisabled();
  const firstLink = table.getByRole('link', { name: '测试项目1', exact: true });
  await expect(firstLink).toHaveAttribute('href', '/pages/project-detail?project-id=P000001');
  await firstLink.click();
  await expect(page.locator('[data-last-navigation]')).toHaveText(
    '/pages/project-detail?project-id=P000001',
  );
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await expect(table.getByRole('cell', { name: '进行中', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'false');

  await page.getByRole('checkbox', { name: '暂停选页请求' }).check();
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  await expect(table.getByRole('cell', { name: '测试项目1', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '返回选页结果', exact: true }).click();
  await expect(table.getByRole('cell', { name: '测试项目11', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: '进行中', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '补列失败', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await expect(table.getByRole('cell', { name: '测试项目11', exact: true })).toBeVisible();
  await expect(table.locator('tbody tr').first()).toContainText('—');
  await expect(table.getByRole('button', { name: '导出', exact: true })).toBeDisabled();
  const failedRowLink = table.getByRole('link', { name: '测试项目11', exact: true });
  await expect(failedRowLink).toHaveAttribute('href', '/pages/project-detail?project-id=P000011');
  await failedRowLink.click();
  await expect(page.locator('[data-last-navigation]')).toHaveText(
    '/pages/project-detail?project-id=P000011',
  );
  expect(errors).toEqual([]);
});

test('a supplement that owns sorting selects the page before any rows are displayed', async ({
  page,
}): Promise<void> => {
  await page.goto('/progressive-columns-review');
  const table = page.locator('.table-widget');
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await table
    .getByRole('columnheader', { name: '合同金额', exact: false })
    .getByRole('button', { name: '合同金额', exact: true })
    .click();
  await expect(table).toHaveAttribute('aria-busy', 'true');
  // Pending selection uses the same ten-row body skeleton as initial loading.
  await expect(table.locator('.skeleton-row')).toHaveCount(10);
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await expect(table).toHaveAttribute('aria-busy', 'false');
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await page.getByRole('checkbox', { name: '暂停选页请求' }).check();
  await table
    .getByRole('columnheader', { name: '合同金额', exact: false })
    .getByRole('button', { name: /合同金额/ })
    .click();
  await page.getByRole('button', { name: '返回下一批补列', exact: true }).click();
  await expect(table.getByRole('cell', { name: 'P000080', exact: true })).toBeVisible();
  await expect(table.getByRole('cell', { name: '测试项目1', exact: true })).toHaveCount(0);
  await expect(table).toHaveAttribute('aria-busy', 'true');
  await page.getByRole('button', { name: '返回选页结果', exact: true }).click();
  await page.getByRole('button', { name: '返回选页结果', exact: true }).click();
  await expect(table.getByRole('cell', { name: '测试项目80', exact: true })).toBeVisible();
  await expect(table).toHaveAttribute('aria-busy', 'false');
});
