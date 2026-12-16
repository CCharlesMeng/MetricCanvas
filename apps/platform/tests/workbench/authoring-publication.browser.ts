import { expect, test } from '@playwright/test';

test('publication review verifies diffs, previews parameterized candidate and confirms immutable publish across failure modes', async ({
  page,
}): Promise<void> => {
  await page.goto('/publication');
  const review = page.getByRole('region', { name: '发布候选评审', exact: true });
  await expect(review).toBeVisible();

  await review.getByRole('button', { name: '准备参数候选', exact: true }).click();
  await expect(page.getByTestId('publication-status')).toContainText('请核对候选差异');
  await expect(review.getByLabel('候选差异', { exact: true })).toBeVisible();

  await review.getByRole('button', { name: '预览当前候选', exact: true }).click();
  await expect(review.getByLabel('候选执行预览', { exact: true })).toBeVisible();

  await review.getByRole('checkbox', { name: /我已核对当前候选/ }).check();
  await review.getByRole('button', { name: '人工确认并发布', exact: true }).click();
  await expect(page.getByTestId('publication-status')).toContainText('已发布不可变模板');

  await page.reload();
  await review.getByRole('button', { name: '准备参数候选', exact: true }).click();
  await review.getByRole('button', { name: '预览当前候选', exact: true }).click();
  await review.getByRole('checkbox', { name: /我已核对当前候选/ }).check();
  await page.getByLabel('发布验收场景', { exact: true }).selectOption('lost-ack');
  await review.getByRole('button', { name: '人工确认并发布', exact: true }).click();
  await expect(review.getByRole('button', { name: '查询原发布操作', exact: true })).toBeVisible();
  await review.getByRole('button', { name: '查询原发布操作', exact: true }).click();
  await expect(page.getByTestId('publication-status')).toContainText('已发布不可变模板');

  await page.reload();
  await page.getByLabel('发布验收场景', { exact: true }).selectOption('blocking');
  await review.getByRole('button', { name: '准备参数候选', exact: true }).click();
  await expect(review.getByRole('alert').first()).toContainText('阻断');

  await page.reload();
  await page.getByLabel('发布验收场景', { exact: true }).selectOption('success');
  await review.getByRole('button', { name: '准备参数候选', exact: true }).click();
  await page.getByRole('button', { name: '模拟草稿已修改', exact: true }).click();
  await expect(page.getByTestId('publication-status')).toContainText(/变化|失效|重新准备/);
});

test('inline parameter template workflow extracts, validates overrides, previews and saves', async ({
  page,
}): Promise<void> => {
  await page.route('**/inline-publication-dqe', async (route): Promise<void> => {
    const payload = route.request().postDataJSON() as {
      dsl_list?: Array<{ output_dims?: string[]; output_metrics?: string[] }>;
    };
    const results = (payload.dsl_list ?? []).map(
      (item): { code: string; data: Record<string, unknown>[]; total_count: number } => {
        const row: Record<string, unknown> = {};
        for (const dim of item.output_dims ?? []) {
          row[dim] = dim === '月份' ? '2026-07' : `${dim}-样本`;
        }
        for (const metric of item.output_metrics ?? []) {
          row[metric] = 120;
        }
        return { code: 'SUCCESS', data: [row], total_count: 1 };
      },
    );
    await route.fulfill({ json: { retCode: 'CBC.0000', retDesc: null, results } });
  });
  await page.route('**/inline-publication-save', async (route): Promise<void> => {
    await route.fulfill({ json: { status: 'confirmed' } });
  });
  await page.goto('/publication?inline=1');
  const panel = page.getByRole('region', { name: '页面参数模板评审', exact: true });
  await expect(panel).toBeVisible();

  await panel.getByRole('button', { name: '提取参数候选', exact: true }).click();
  await expect(panel.getByLabel('模板预览输入', { exact: true })).toBeVisible();

  await panel.getByRole('button', { name: '预览参数模板', exact: true }).click();
  const confirm = panel.getByRole('checkbox', { name: /已核对本次参数/ });
  await expect(confirm).toBeEnabled();
  await confirm.check();

  const saveBtn = panel.getByRole('button', { name: '确认保存模板', exact: true });
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();
  await expect(panel.getByRole('status').first()).toContainText('提供方已确认保存');

  await page.reload();
  await panel.getByRole('button', { name: '提取参数候选', exact: true }).click();
  await page.getByRole('button', { name: '改变参数来源', exact: true }).click();
  await expect(panel.getByRole('status').first()).toContainText('来源修订或身份已改变');
  await expect(panel.getByRole('button', { name: '提取参数候选', exact: true })).toBeVisible();
});
