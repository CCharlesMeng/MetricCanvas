import { test, expect } from '@playwright/test';
import { requiredFixture } from '../../../../tests/fixtures/required-fixture';
for (const shadow of [false, true]) {
  test.describe(`root ${shadow}`, (): void => {
    test.beforeEach(async ({ page }): Promise<void> => {
      await page.goto('/tests/browser/index.html' + (shadow ? '?shadow' : ''));
    });
    test(`select arrow stays at the right and vertically centered; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const trigger = page.getByRole('button', { name: '选择', exact: true });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 900 });
        const alignment = await trigger.evaluate((el): { right: number; vertical: number } => {
          const outer = el.getBoundingClientRect();
          const icon = el.closest('.mc-selection')?.querySelector('.selection-arrow svg');
          if (!icon) {
            throw new Error('Missing selection arrow');
          }
          const arrow = icon.getBoundingClientRect();
          return {
            right: outer.right - arrow.right,
            vertical: Math.abs(outer.y + (outer.height / 2) - arrow.y - (arrow.height / 2)),
          };
        });
        expect(alignment.right).toBeGreaterThanOrEqual(10);
        expect(alignment.right).toBeLessThanOrEqual(16);
        expect(alignment.vertical).toBeLessThanOrEqual(1);
      }
    });
    test(`controlled forms commit the last input without blur; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.getByRole('textbox', { name: '标题', exact: true }).fill('未失焦');
      await page.getByRole('textbox', { name: '说明' }).fill('最后输入');
      await page.getByRole('button', { name: '保存输入' }).click();
      await expect(page.getByLabel('保存结果')).toHaveText('未失焦:最后输入');
      await page.getByLabel('禁用控件').check();
      await expect(page.getByRole('button', { name: '保存输入' })).toBeDisabled();
      await expect(page.getByRole('textbox', { name: '标题', exact: true })).toBeDisabled();
    });
    test(`select and menu keyboard, disabled item and original root; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const select = page.getByRole('button', { name: '选择', exact: true });
      await select.focus();
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('listbox')).toBeVisible();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
      await expect(page.locator('[data-choice]')).toHaveText('b:a');
      await expect(select).toBeFocused();
      await select.click();
      await expect(page.getByRole('option', { name: '禁用选项' })).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(select).toBeFocused();
      await page.getByRole('button', { name: '更多', exact: true }).click();
      await page.getByRole('menuitem', { name: '选项二' }).click();
      await expect(page.getByLabel('菜单结果')).toHaveText('b');
      const roots = await page
        .getByRole('listbox', { includeHidden: true })
        .evaluate((el): { shadow: boolean; body: boolean } => ({
          shadow: el.getRootNode() instanceof ShadowRoot,
          body: el.parentElement === document.body,
        }));
      expect(roots).toEqual({ shadow, body: false });
    });
    test(`controlled grid does not sort or slice rows; shadow=${shadow}`, async ({ page }): Promise<void> => {
      await page.getByRole('button', { name: '名称', exact: true }).click();
      await expect(page.getByLabel('排序结果')).toHaveText('{"key":"name","direction":"asc"}');
      await page.getByRole('button', { name: '下一页' }).click();
      await expect(page.getByLabel('当前页')).toHaveText('2');
      await expect(page.getByRole('row')).toHaveCount(3);
      await expect(page.getByRole('cell').first()).toHaveText('第一行');
    });
    test(`styles follow the mount root and keyboard focus is visible; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const tab = page.getByRole('tab', { name: '选项一' });
      await tab.focus();
      await expect(tab).toHaveCSS('outline-style', 'solid');
      await expect(page.getByRole('tab', { name: '禁用选项' })).toHaveCSS(
        'color',
        'rgb(194, 194, 194)',
      );
      await expect(page.getByRole('button', { name: '保存输入' })).toHaveCSS('height', '32px');
    });
    test(`dialog Escape restores focus; shadow=${shadow}`, async ({ page }): Promise<void> => {
      const trigger = page.getByRole('button', { name: '打开对话框' });
      await trigger.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).not.toBeVisible();
      await expect(trigger).toBeFocused();
    });
    test(`dialog mouse close remains inside the desktop dialog; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const trigger = page.getByRole('button', { name: '打开对话框' });
      await trigger.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      const close = dialog.getByRole('button', { name: '关闭对话框' });
      const outer = requiredFixture(await dialog.boundingBox(), 'outer bounding box');
      const inner = requiredFixture(await close.boundingBox(), 'inner bounding box');
      expect(outer).not.toBeNull();
      expect(inner).not.toBeNull();
      expect(inner.x).toBeGreaterThanOrEqual(outer.x);
      expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      expect(inner.y).toBeGreaterThanOrEqual(outer.y);
      await close.click();
      await expect(dialog).not.toBeVisible();
      await expect(trigger).toBeFocused();
    });
    test(`dialog disposal returns focus after Escape and mouse close; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const trigger = page.getByRole('button', { name: '打开设置' });
      const settings = page.getByRole('dialog', { name: '设置', exact: true });
      await trigger.click();
      await expect(settings.getByRole('button', { name: '关闭对话框' })).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(settings).toBeHidden();
      await expect(trigger).toBeFocused();
      await trigger.click();
      await settings.getByRole('button', { name: '关闭设置' }).click();
      await expect(settings).toBeHidden();
      await expect(trigger).toBeFocused();
    });
    test(`dialog cancellation returns focus one level at a time; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const trigger = page.getByRole('button', { name: '打开设置' });
      await trigger.click();
      const confirm = page.getByRole('button', { name: '二次确认' });
      await confirm.click();
      const modal = page.getByRole('dialog', { name: '二次确认' });
      await modal.getByRole('button', { name: '取消' }).click();
      await expect(modal).toBeHidden();
      await expect(confirm).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    });
    test(`dialog disposal preserves focus assigned by the caller; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.getByRole('button', { name: '打开设置' }).click();
      await page.getByRole('button', { name: '转到后续操作' }).click();
      await expect(page.getByRole('dialog')).toBeHidden();
      await expect(page.getByRole('button', { name: '后续操作', exact: true })).toBeFocused();
    });
    test(`year and quarter select and preserve keyboard semantics; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.getByLabel('日期形态').selectOption('year');
      const input = page.locator('[data-date] input');
      await input.click();
      await page.getByRole('button', { name: '2024', exact: true }).click();
      await expect(input).toHaveValue('2024 年');
      await page.getByLabel('日期形态').selectOption('quarter');
      await input.fill('2026-Q4');
      await input.press('Enter');
      await expect(input).toHaveValue('2026 年 Q4');
      await input.click();
      await page.getByRole('button', { name: '2026-Q4', exact: true }).press('ArrowLeft');
      await page.keyboard.press('Enter');
      await expect(input).toHaveValue('2026 年 Q3');
      await input.click();
      await page.getByRole('button', { name: '2026 年', exact: true }).click();
      await page.getByRole('button', { name: '2025', exact: true }).click();
      await expect(page.getByRole('button', { name: '2025-Q1', exact: true })).toBeVisible();
    });
    for (const mode of ['date', 'month', 'daterange', 'monthrange']) {
      test(`date ${mode} valid manual input, narrow panel and no page errors; shadow=${shadow}`, async ({
        page,
      }): Promise<void> => {
        const errors: string[] = [];
        page.on('pageerror', (e): number => errors.push(e.message));
        await page.setViewportSize({ width: 390, height: 700 });
        await page.getByLabel('日期形态').selectOption(mode);
        const inputs = page.locator('[data-date] input');
        const from = mode.startsWith('month') ? '2026-02' : '2026-02-28';
        await inputs.first().fill(from);
        if (mode.endsWith('range')) {
          await inputs.nth(1).fill(mode.startsWith('month') ? '2026-03' : '2026-03-01');
        }
        await inputs.last().press('Enter');
        await expect(page.getByLabel('日期结果')).toContainText(from);
        expect(errors).toEqual([]);
      });
    }
    test(`short viewport popovers stay visible and release focus; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.setViewportSize({ width: 390, height: 360 });
      const trigger = page.getByRole('button', { name: '选择', exact: true });
      await trigger.click();
      await expect
        .poll(async (): Promise<boolean> => {
          const r = await page.getByRole('listbox').boundingBox();
          return !!r && r.x >= 7 && r.x + r.width <= 383 && r.y >= 7 && r.y + r.height <= 353;
        })
        .toBe(true);
      const bounds = requiredFixture(await page.getByRole('listbox').boundingBox(), 'bounds bounding box');
      expect(bounds).not.toBeNull();
      expect(bounds.x).toBeGreaterThanOrEqual(7);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(383);
      expect(bounds.y).toBeGreaterThanOrEqual(7);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(353);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    });
    test(`scrolled host keeps the select popover in viewport; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      await page.setViewportSize({ width: 390, height: 360 });
      await page.locator('main').evaluate((el): void => {
        el.style.paddingTop = '120px';
      });
      const trigger = page.getByRole('button', { name: '选择', exact: true });
      await trigger.click();
      await expect.poll((): Promise<number> => page.evaluate((): number => window.scrollY)).toBeGreaterThan(0);
      const popup = page.getByRole('dialog', { name: '选择候选' });
      await expect(popup).toHaveCSS('position', 'fixed');
      await expect
        .poll(async (): Promise<boolean> => {
          const r = await popup.boundingBox();
          return !!r && r.x >= 7 && r.x + r.width <= 383 && r.y >= 7 && r.y + r.height <= 353;
        })
        .toBe(true);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    });
    test(`alert, checkbox, switch, collapse and drawer work across mount roots; shadow=${shadow}`, async ({
      page,
    }): Promise<void> => {
      const alert = page.getByTestId('harness-alert');
      await expect(alert).toBeVisible();
      await alert.getByRole('button', { name: '关闭告警' }).click();
      await expect(alert).not.toBeVisible();
      await expect(page.getByLabel('告警关闭')).toHaveText('true');
      const checkbox = page.getByLabel('勾选复选');
      await expect(page.locator('[data-checkbox-tag="demo"]')).toBeVisible();
      await checkbox.click();
      await expect(page.getByLabel('复选结果')).toHaveText('true');
      const toggle = page.getByRole('switch', { name: '启用开关' });
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'true');
      await expect(page.getByLabel('开关结果')).toHaveText('true');
      const panelB = page.getByRole('button', { name: '面板二' });
      await expect(panelB).toHaveAttribute('aria-expanded', 'false');
      await panelB.click();
      await expect(panelB).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('面板二正文')).toBeVisible();
      const drawerTrigger = page.getByRole('button', { name: '打开抽屉' });
      await drawerTrigger.click();
      const drawer = page.getByRole('dialog', { name: '抽屉标题' });
      await expect(drawer).toBeVisible();
      await expect(drawer.getByText('抽屉正文')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(drawer).not.toBeVisible();
      await expect(drawerTrigger).toBeFocused();
    });
  });
}
