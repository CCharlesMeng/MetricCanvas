import { expect, test } from '@playwright/test';

test('same field names across table slots retain independent rendered columns', async ({
  page,
}, info): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.goto('/pages/authoring-capabilities#relay-multislot-presentation');
  const table = page.locator(
    '.runtime-view [data-component="relay-multislot-presentation/comparison"] table',
  );
  await expect(table.locator('tbody > tr')).toHaveCount(2);
  await expect(table.locator('thead th')).toHaveCount(3);
  await expect(table.locator('colgroup col')).toHaveCount(3);
  expect(
    await table
      .locator('thead th')
      .evaluateAll(
        (cells): Array<string | null> =>
          cells.map((cell): string | null => cell.getAttribute('data-column-index')),
      ),
  ).toEqual(['0', '1', '2']);
  await expect(table.locator('thead th.last-column')).toHaveCount(1);
  await expect(table.locator('thead th').nth(2)).toHaveClass(/last-column/);
  const rows = table.locator('tbody > tr');
  await expect(rows.nth(0).locator('td')).toHaveText(['a', '2百万', '—']);
  await expect(rows.nth(1).locator('td')).toHaveText(['b', '3百万', '1百万']);
  expect(
    await rows
      .nth(1)
      .locator('td')
      .evaluateAll(
        (cells): Array<string | null> =>
          cells.map((cell): string | null => cell.getAttribute('data-column-index')),
      ),
  ).toEqual(['0', '1', '2']);
  await page.screenshot({ path: info.outputPath('same-field-slots.png'), fullPage: true });
  expect(errors).toEqual([]);
});
