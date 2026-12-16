import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from '@playwright/test';
import { requiredFixture } from '../../../../tests/fixtures/required-fixture';
test('collect frozen OS Theme facts', async ({ page }): Promise<void> => {
  const path = requiredFixture(process.env.SDD_RESTORE_COLLECTOR, 'SDD_RESTORE_COLLECTOR');
  const collector = readFileSync(path, 'utf8');
  const repo = resolve('../..');
  const dir = resolve(repo, 'docs/plan/platform-ui-management/ui-components/evidence');
  const contract: unknown = JSON.parse(readFileSync(resolve(dir, 'restore-contract.json'), 'utf8'));
  const adapter: unknown = JSON.parse(readFileSync(resolve(dir, 'restore-adapter.json'), 'utf8'));
  await page.goto('/tests/browser/index.html');
  await page.getByRole('button', { name: '选择', exact: true }).click();
  await page.evaluate(
    (input): void => {
      (window as Window & { __SDD_RESTORE_INPUT__?: typeof input }).__SDD_RESTORE_INPUT__ = input;
    },
    { contract, adapter },
  );
  writeFileSync(
    resolve(dir, 'render-desktop.json'),
    JSON.stringify(await page.evaluate(collector), null, 2),
  );
  await page.screenshot({ path: resolve(dir, 'ui-desktop.png'), fullPage: true });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 390, height: 700 });
  await page.evaluate(
    (input): void => {
      (window as Window & { __SDD_RESTORE_INPUT__?: typeof input }).__SDD_RESTORE_INPUT__ = input;
    },
    { contract, adapter },
  );
  writeFileSync(
    resolve(dir, 'render-narrow.json'),
    JSON.stringify(await page.evaluate(collector), null, 2),
  );
  await page.screenshot({ path: resolve(dir, 'ui-narrow.png'), fullPage: true });
});
