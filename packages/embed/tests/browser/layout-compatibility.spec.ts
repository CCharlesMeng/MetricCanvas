import { expect, test } from '@playwright/test';

interface ComponentSize {
  id: string | null;
  width: number;
}

interface LayoutSnapshot {
  text: string;
  width: number;
  components: ComponentSize[];
}

for (const mode of ['classic', 'esm'] as const) {
  for (const layout of ['report', 'dashboard'] as const) {
    test(`${mode} 新旧 ${layout} 文档渲染等价且非法文档失败关闭`, async ({ page }): Promise<void> => {
      await page.goto('/examples/inline.html');
      await page.evaluate(
        async ({ runtimeMode, pageLayout }): Promise<void> => {
          window.runtime.destroy();
          const url = '/dist/metriccanvas-runtime.es.js';
          const mount: typeof MetricCanvas.mount =
            runtimeMode === 'classic' ? MetricCanvas.mount : (await import(url)).mount;
          delete window.pageDocument.layout;
          window.runtime = mount('#dashboard', {
            document: { ...window.pageDocument, schemaVersion: '6.5', layoutForm: pageLayout },
          });
        },
        { runtimeMode: mode, pageLayout: layout },
      );
      const surface = page.locator('[data-page-layout-form]');
      await expect(surface).toHaveAttribute('data-page-layout-form', layout);
      await expect(surface.getByText('128,600')).toBeVisible();
      const before = await surface.evaluate(
        (el): LayoutSnapshot => ({
          text: el.textContent,
          width: el.getBoundingClientRect().width,
          components: [...el.querySelectorAll('[data-component-id]')].map(
            (c): ComponentSize => ({
              id: c.getAttribute('data-component-id'),
              width: c.getBoundingClientRect().width,
            }),
          ),
        }),
      );
      await page.evaluate(
        (pageLayout): void =>
          window.runtime.update({
            document: { ...window.pageDocument, schemaVersion: '6.5', layout: pageLayout },
          }),
        layout,
      );
      await expect(surface).toHaveAttribute('data-page-layout-form', layout);
      const after = await surface.evaluate(
        (el): LayoutSnapshot => ({
          text: el.textContent,
          width: el.getBoundingClientRect().width,
          components: [...el.querySelectorAll('[data-component-id]')].map(
            (c): ComponentSize => ({
              id: c.getAttribute('data-component-id'),
              width: c.getBoundingClientRect().width,
            }),
          ),
        }),
      );
      expect(after).toEqual(before);
      for (const layoutForm of ['report', 'dashboard']) {
        await page.evaluate(
          ({ pageLayout, conflictLayoutForm }): void =>
            window.runtime.update({
              document: {
                ...window.pageDocument,
                schemaVersion: '6.5',
                layout: pageLayout,
                layoutForm: conflictLayoutForm,
              },
            }),
          { pageLayout: layout, conflictLayoutForm: layoutForm },
        );
        // 校验错误列表位于默认折叠的技术诊断详情内，断言前先展开。
        const diagnostics = page.locator('details.diagnostic-details');
        if (!(await diagnostics.evaluate((el): boolean => (el as HTMLDetailsElement).open))) {
          await diagnostics.getByText('展开技术诊断详情', { exact: false }).click();
        }
        await expect(
          page.getByText('layout 与 layoutForm 不得同时声明；仅保留一个布局真源', { exact: false }),
        ).toBeVisible();
        await expect(surface).toHaveCount(0);
      }
    });
  }
}
