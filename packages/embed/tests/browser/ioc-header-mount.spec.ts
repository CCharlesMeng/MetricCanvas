import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { requiredFixture } from '../../../../tests/fixtures/required-fixture';
import type FullFixture from '../../../../pages/capabilities/ioc-header/ioc-header-layout-and-selection.json';

const full: typeof FullFixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/ioc-header/ioc-header-layout-and-selection.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const stickyDocument = {
  schemaVersion: full.schemaVersion,
  id: 'ioc-header-flow-sticky-mount',
  layout: full.layout,
  filters: structuredClone(full.filters.filter((filter: { id: string }): boolean => filter.id === 'period')),
  dataSources: {},
  sections: [
    {
      id: 'page-header-section',
      container: 'plain',
      components: [
        {
          ...structuredClone(full.sections[0].components[0]),
          props: {
            identity: { title: '吸顶挂载验收' },
            filterIds: ['period'],
            presentation: { layout: 'inline', density: 'normal', collapse: 'overflow' },
          },
        },
      ],
    },
    structuredClone(full.sections[2]),
  ],
};

for (const shadowContainer of [false, true]) {
  test(`IOC header pins below the public header (outer shadow: ${shadowContainer})`, async ({
    page,
  }): Promise<void> => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.goto('/examples/inline.html');
    await expect(page.locator('[data-metriccanvas-runtime]')).toHaveCount(1);
    await page.evaluate(
      ({ pageDocument, useShadowContainer }): void => {
        window.runtime.destroy();
        const publicHeader = document.createElement('header');
        publicHeader.dataset.publicHeader = '';
        publicHeader.textContent = '公共页头';
        publicHeader.style.cssText =
          'position:fixed;inset:0 0 auto;height:88px;background:white;z-index:100';
        document.body.prepend(publicHeader);
        const target = document.querySelector<HTMLElement>('#dashboard');
        if (!target) {
          throw new Error('Missing target in ioc-header-mount fixture');
        }
        target.style.cssText =
          'position:fixed;inset:88px 24px 0;overflow:auto;border:2px solid black';
        if (useShadowContainer) {
          const shell = document.createElement('div');
          document.body.append(shell);
          shell.attachShadow({ mode: 'open' }).append(target);
        }
        window.runtime = MetricCanvas.mount(target, { document: pageDocument });
      },
      { pageDocument: stickyDocument, useShadowContainer: shadowContainer },
    );
    const header = page.locator('[data-ioc-header]');
    const headerTop = async (): Promise<number> =>
      requiredFixture(await header.boundingBox(), 'header bounding box').y;
    await expect(header).toBeVisible();
    await header.getByRole('button', { name: '月', exact: true }).click();
    await page.locator('#dashboard').evaluate((node): void => {
      node.scrollTop = 650;
    });
    await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
    await expect.poll(headerTop).toBeCloseTo(90, 0);
    await expect(header.getByRole('combobox')).toHaveValue('2026-01');
    await page.locator('#dashboard').evaluate((node): void => {
      node.style.top = '120px';
    });
    await expect.poll(headerTop).toBeCloseTo(122, 0);
    await page.locator('#dashboard').evaluate((node): void => {
      node.style.top = '-50px';
    });
    await expect.poll(headerTop).toBeCloseTo(0, 0);
    await page.locator('#dashboard').evaluate((node): void => {
      node.style.top = '120px';
    });
    await expect.poll(headerTop).toBeCloseTo(122, 0);
    await page.locator('#dashboard').evaluate((node): void => {
      node.scrollTop = 0;
    });
    await expect(page.locator('[data-ioc-floating]')).toHaveCount(0);
    await expect(header.getByRole('combobox')).toHaveValue('2026-01');
  });
}
