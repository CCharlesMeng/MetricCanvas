import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  buildAssetRecord,
  collectDqeErrors,
  createTestIdentity,
  injectRuntimeConfig,
  installAssetRoutes,
  installEmptyDqe,
  loadPlaygroundPageRecord,
  type AssetWriteEvent,
} from './workbench-test-harness';

interface PreviewHandle {
  pending: Record<string, unknown>;
  signals: Record<string, boolean>;
  calls: { read: string[]; execute: string[] };
  controls: { change: (next: string) => void; remove: () => void };
  resolveRead: (id: string) => void;
  resolveExecution: (id: string, wrong?: boolean, changed?: boolean) => void;
}

const canvasFixture = JSON.parse(
  readFileSync(new URL('./fixtures/platform-canvas-experience.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const chartFixture = JSON.parse(
  readFileSync(new URL('./fixtures/document-edit.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

test('workbench selects components, edits properties, previews working vs saved copy and undoes edits', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('canvas');
  const record = buildAssetRecord(canvasFixture, {
    resourceId: 'res-canvas-1',
    revisionNumber: 1,
    isDraft: true,
  });
  const writes: AssetWriteEvent[] = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();

  const orderItems = page.locator('[data-order-component]');
  await expect(orderItems.first()).toBeVisible();
  await orderItems.first().click();

  await expect(
    page
      .getByRole('group', { name: '配置范围', exact: true })
      .getByRole('button', { name: '组件配置', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  const titleInput = page.getByLabel('组件标题');
  const originalTitle = await titleInput.inputValue();
  await titleInput.fill('临时工作标题');
  await titleInput.press('Enter');

  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');
  await page
    .locator('.runtime-view')
    .evaluate((el): void => el.setAttribute('data-preview-session', 'same'));
  await page.getByRole('button', { name: '预览当前页面', exact: true }).click();
  await expect(page.getByRole('button', { name: '继续编辑', exact: true })).toBeVisible();
  await expect(page.locator('.runtime-view')).toHaveAttribute('data-preview-session', 'same');
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await expect(page.locator('.runtime-view')).toHaveAttribute('data-preview-session', 'same');

  await page.getByRole('button', { name: '预览当前页面', exact: true }).click();
  await expect(page.getByRole('button', { name: '继续编辑', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '预览内容', exact: true }).click();
  await page.getByRole('option', { name: '已保存内容', exact: true }).click();
  await page.getByRole('button', { name: '预览内容', exact: true }).click();
  await page.getByRole('option', { name: '工作副本', exact: true }).click();
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();

  await page.getByRole('button', { name: '撤销上一步', exact: true }).click();
  await expect(titleInput).toHaveValue(originalTitle);

  await titleInput.fill('正式提交标题');
  await titleInput.press('Enter');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect
    .poll((): boolean => writes.some((entry): boolean => entry.method === 'PUT'))
    .toBe(true);
});

test('workbench supports multi-step undo and redo with button states', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('multistep-undo-redo');
  const record = buildAssetRecord(canvasFixture, {
    resourceId: 'res-multistep-1',
    revisionNumber: 1,
    isDraft: true,
  });

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [record] });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  const undoButton = page.getByRole('button', { name: '撤销上一步', exact: true });
  const redoButton = page.getByRole('button', { name: '重做下一步', exact: true });
  await expect(undoButton).toBeDisabled();
  await expect(redoButton).toBeDisabled();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();

  const orderItems = page.locator('[data-order-component]');
  await expect(orderItems.first()).toBeVisible();
  await orderItems.first().click();

  const titleInput = page.getByLabel('组件标题');
  const originalTitle = await titleInput.inputValue();

  await titleInput.fill('第一步标题');
  await titleInput.press('Enter');
  await expect(undoButton).toBeEnabled();
  await expect(redoButton).toBeDisabled();

  await titleInput.fill('第二步标题');
  await titleInput.press('Enter');
  await expect(titleInput).toHaveValue('第二步标题');
  await expect(undoButton).toBeEnabled();
  await expect(redoButton).toBeDisabled();

  await undoButton.click();
  await expect(titleInput).toHaveValue('第一步标题');
  await expect(undoButton).toBeEnabled();
  await expect(redoButton).toBeEnabled();

  await undoButton.click();
  await expect(titleInput).toHaveValue(originalTitle);
  await expect(undoButton).toBeDisabled();
  await expect(redoButton).toBeEnabled();

  await redoButton.click();
  await expect(titleInput).toHaveValue('第一步标题');
  await expect(undoButton).toBeEnabled();
  await expect(redoButton).toBeEnabled();

  await redoButton.click();
  await expect(titleInput).toHaveValue('第二步标题');
  await expect(undoButton).toBeEnabled();
  await expect(redoButton).toBeDisabled();
});

test('chart inspector edits emptyBehavior switch and adds constant series into saved draft', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('chart-edit');
  const record = buildAssetRecord(chartFixture, {
    resourceId: 'res-chart-1',
    revisionNumber: 1,
    isDraft: true,
  });
  const writes: AssetWriteEvent[] = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
  await page.locator('[data-order-component="region-tokens-bar-chart"]').click();

  await page.getByRole('tab', { name: '数据', exact: true }).click();
  await page.getByRole('switch', { name: '无数据时显示常量', exact: true }).click();
  await page.getByRole('button', { name: '+ 参考线', exact: true }).click();

  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => writes.length).toBeGreaterThan(0);

  const savedSections = writes.at(-1)?.definition?.sections as Array<{
    components: Array<{ props: Record<string, unknown> }>;
  }>;
  const savedProps = savedSections[0].components[0].props;
  expect(savedProps.emptyBehavior).toBe('showConstants');
  expect((savedProps.series as unknown[]).length).toBe(2);
});

async function assertChatResizerDrag(page: Page): Promise<void> {
  const chatResizer = page.getByTestId('chat-resizer');
  const resizerBox = await chatResizer.boundingBox();
  expect(resizerBox?.width ?? 0).toBeGreaterThanOrEqual(14);
  const chatBeforeBox = await page.getByLabel('分析会话').boundingBox();
  if (resizerBox && chatBeforeBox) {
    await page.mouse.move(
      resizerBox.x + resizerBox.width / 2,
      resizerBox.y + resizerBox.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      resizerBox.x + resizerBox.width / 2 + 60,
      resizerBox.y + resizerBox.height / 2,
    );
    await page.mouse.up();
    const chatAfterBox = await page.getByLabel('分析会话').boundingBox();
    expect(chatAfterBox?.width ?? 0).toBeGreaterThan(chatBeforeBox.width + 40);
    await chatResizer.dblclick();
  }
}

test('table column editor updates header label, width, alignment, fixed side and sort switch', async ({
  page,
}): Promise<void> => {
  const gatewayErrors = collectDqeErrors(page);
  const identity = createTestIdentity('prop-edit');
  const record = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    resourceId: 'res-table-edit',
    revisionNumber: 1,
    isDraft: true,
  });
  const writes: AssetWriteEvent[] = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await expect(page.locator('.metric-canvas .authoring-toolbar')).toHaveCount(0);
  await expect(page.getByLabel('检查器')).toBeHidden();
  await assertChatResizerDrag(page);
  const headerCell = page.locator('article[data-component-id="page-header"]');
  const headerFilter = headerCell.getByRole('checkbox', { name: '显示环比变化列' });
  await expect(headerFilter).toBeChecked();
  // 1st click selects parent iocHeader without accidentally toggling the filter checkbox.
  await headerFilter.click();
  await expect(headerFilter).toBeChecked();
  await expect(headerCell).toHaveClass(/authoring-selected/);
  await expect(page.getByLabel('检查器')).toBeVisible();
  await page.getByRole('button', { name: '收起配置栏', exact: true }).click();
  await expect(page.getByLabel('检查器')).toBeHidden();
  await expect(
    page
      .getByRole('group', { name: '组件操作 page-header', exact: true })
      .getByRole('button', { name: /拖动组件/ }),
  ).toHaveCount(0);
  // 2nd click drills into the child filter control (select-first); 3rd click passes through to toggle.
  await headerFilter.click();
  await expect(headerCell).toHaveClass(/authoring-ancestor/);
  await expect(headerFilter).toBeChecked();
  await headerFilter.click();
  await expect(headerFilter).not.toBeChecked();
  await headerFilter.click();
  await expect(headerFilter).toBeChecked();

  const oppTableCell = page.locator('article[data-component-id="opp-table"]');
  await expect(oppTableCell.getByText('暂无数据', { exact: true })).toBeVisible();
  expect(gatewayErrors).toEqual([]);
  const sortToggle = oppTableCell.locator('button.sort-toggle').first();
  await expect(sortToggle).toBeVisible();
  await sortToggle.click();
  await expect(oppTableCell).toHaveClass(/authoring-selected/);
  await expect(oppTableCell.locator('.sort-state')).toBeVisible();
  await expect(page.getByLabel('检查器')).toBeVisible();
  await page.getByRole('tab', { name: '数据', exact: true }).click();

  const columnList = page.getByRole('listbox', { name: '表格列列表', exact: true });
  await columnList.getByRole('option').nth(1).click();

  const labelInput = page.getByLabel('列名');
  await labelInput.fill('金额（含税）');
  await labelInput.press('Enter');
  await page.getByRole('button', { name: '对齐', exact: true }).click();
  await page.getByRole('option', { name: '右对齐', exact: true }).click();
  await page.getByRole('button', { name: '固定列', exact: true }).click();
  await page.getByRole('option', { name: '固定右侧', exact: true }).click();
  await page.getByRole('switch', { name: '点击表头排序', exact: true }).click();

  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => writes.length).toBeGreaterThan(0);

  const savedSections = writes.at(-1)?.definition?.sections as Array<{
    components: Array<{ id?: string; props: { columns?: Array<Record<string, unknown>> } }>;
  }>;
  const savedTable = savedSections
    .flatMap((section) => section.components)
    .find((component) => component.id === 'opp-table');
  const editedColumn = savedTable?.props.columns?.[1];
  expect(editedColumn?.title).toBe('金额（含税）');
  expect(editedColumn?.align).toBe('right');
  expect(editedColumn?.fixed).toBe('right');
});

test('revision preview aborts stale reads/executions and supports plain mode without executeRevision', async ({
  page,
}): Promise<void> => {
  const preview = (): Promise<{
    calls: string[];
    readCalls: string[];
    executeCalls: string[];
    signals: { [k: string]: boolean };
  }> =>
    page.evaluate(
      (): {
        calls: string[];
        readCalls: string[];
        executeCalls: string[];
        signals: { [k: string]: boolean };
      } => {
        const api = (
          window as unknown as {
            __mcRevisionPreview: {
              calls: string[];
              signals: Record<string, AbortSignal | undefined>;
            };
          }
        ).__mcRevisionPreview;
        return {
          calls: [...api.calls],
          readCalls: api.calls
            .filter((entry): boolean => entry.startsWith('read:'))
            .map((entry): string => entry.slice('read:'.length)),
          executeCalls: api.calls
            .filter((entry): boolean => entry.startsWith('execute:'))
            .map((entry): string => entry.slice('execute:'.length)),
          signals: Object.fromEntries(
            Object.entries(api.signals).map(([key, signal]): [string, boolean] => [
              key,
              Boolean(signal?.aborted),
            ]),
          ),
        };
      },
    );

  await page.goto('/tests/browser/revision-preview.html');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcRevisionPreview')));
  await expect.poll(async (): Promise<string[]> => (await preview()).readCalls).toEqual(['r1']);

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveRead('r1');
  });
  await expect.poll(async (): Promise<string[]> => (await preview()).executeCalls).toEqual(['r1']);

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.controls.change('r2');
  });
  await expect
    .poll(async (): Promise<boolean> => (await preview()).signals['execute:r1'])
    .toBe(true);
  await expect
    .poll(async (): Promise<string[]> => (await preview()).readCalls)
    .toEqual(['r1', 'r2']);

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveExecution('r1', false, true);
    api.resolveRead('r2');
  });
  await expect
    .poll(async (): Promise<string[]> => (await preview()).executeCalls)
    .toEqual(['r1', 'r2']);

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveExecution('r2');
  });
  await expect(page.getByText('EXEC-r2')).toBeVisible();
  await expect(page.getByText('ORIGINAL')).toBeVisible();

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.controls.change('r3');
  });
  await expect.poll(async (): Promise<string[]> => (await preview()).readCalls).toContain('r3');
  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveRead('r3');
  });
  await expect.poll(async (): Promise<string[]> => (await preview()).executeCalls).toContain('r3');
  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveExecution('r3', false, true);
  });
  await expect(page.getByRole('alert')).toContainText('执行预览文档与已读精确修订不匹配');
  await expect(page.getByText('REPLACED-DOCUMENT')).toHaveCount(0);

  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.controls.change('r4');
  });
  await expect.poll(async (): Promise<string[]> => (await preview()).readCalls).toContain('r4');
  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.controls.remove();
  });
  await expect.poll(async (): Promise<boolean> => (await preview()).signals['read:r4']).toBe(true);

  await page.goto('/tests/browser/revision-preview.html?plain=1');
  await page.waitForFunction((): boolean => Boolean(Reflect.get(window, '__mcRevisionPreview')));
  await page.evaluate((): void => {
    const api = (window as unknown as { __mcRevisionPreview: PreviewHandle }).__mcRevisionPreview;
    api.resolveRead('r1');
  });
  await expect.poll(async (): Promise<string[]> => (await preview()).executeCalls).toEqual([]);
  await expect(page.locator('#app')).not.toBeEmpty();
});

async function openDataConfiguration(page: Page): Promise<Locator> {
  const record = await loadPlaygroundPageRecord('golden-dashboard-detail-table', {
    resourceId: 'res-data-config',
    revisionNumber: 1,
    isDraft: true,
  });
  await injectRuntimeConfig(page, createTestIdentity('data-config'));
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [record] });
  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await page.locator('article[data-component-id="opp-table"] button.sort-toggle').first().click();
  await expect(page.getByLabel('检查器')).toBeVisible();
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  await page.getByRole('button', { name: '配置数据', exact: true }).click();
  const studio = page.getByTestId('data-source-studio');
  // golden-dashboard-detail-table 中 opp-table 与 detailViews 共用 opportunities，需先显式选择作用域解锁编辑
  const detachButton = studio.getByRole('button', {
    name: '拆出独立副本仅改当前组件',
    exact: true,
  });
  await expect(detachButton).toBeVisible();
  await expect(studio.getByRole('button', { name: '+ 添加条件' })).toBeDisabled();
  await detachButton.click();
  await expect(detachButton).toHaveCount(0);
  await expect(studio.getByRole('button', { name: '+ 添加条件' })).toBeEnabled();
  return studio;
}

async function addFixedCondition(studio: Locator): Promise<void> {
  await studio.getByRole('button', { name: '+ 添加条件' }).click();
  await studio.getByLabel('新增过滤值').fill('新增条件');
  await studio.getByRole('button', { name: '确认', exact: true }).click();
  await expect(studio.getByLabel('过滤值 1')).toHaveValue('新增条件');
}

test('字段验真期间修改筛选后，迟到候选不能覆盖更新的工作副本', async ({ page }): Promise<void> => {
  const studio = await openDataConfiguration(page);
  let respond: (() => void) | undefined;
  const pending = new Promise<void>((resolve): void => {
    respond = resolve;
  });
  if (!respond) {
    throw new Error('未创建延迟响应');
  }
  await page.route('**/fixture-dqe**', async (route): Promise<void> => {
    if (route.request().postData()?.includes('late_metric')) {
      await pending;
    }
    await route.fallback();
  });
  const metrics = studio.locator('.group-card').filter({ hasText: '统计指标' });
  const manual = metrics.getByLabel('手动输入新指标');
  if (!(await manual.isVisible())) {
    await metrics.getByRole('button', { name: '+ 手动添加目录外字段' }).click();
  }
  await manual.fill('late_metric');
  const request = page.waitForRequest(
    (r): boolean =>
      r.url().includes('fixture-dqe') && r.postData()?.includes('late_metric') === true,
  );
  await metrics.getByRole('button', { name: '试跑验真并添加' }).click();
  await request;
  try {
    await addFixedCondition(studio);
  } finally {
    respond();
  }
  await expect(manual).toBeEnabled();
  await expect(studio.getByLabel('过滤值 1')).toHaveValue('新增条件');
  await expect(metrics.getByText('late_metric', { exact: true })).toHaveCount(0);
  await manual.fill('current_metric');
  await metrics.getByRole('button', { name: '试跑验真并添加' }).click();
  await expect(metrics.getByText('current_metric', { exact: true })).toBeVisible();
  await expect(studio.getByLabel('过滤值 1')).toHaveValue('新增条件');
});

test('数据配置只在当前工作副本显示已加载的试跑预览', async ({ page }): Promise<void> => {
  const studio = await openDataConfiguration(page);
  const fields = studio.getByRole('tab', { name: /全部列与预览/ });
  const refresh = studio.getByRole('button', { name: /刷新预览/ });
  const loaded = studio.getByText('已加载 0 行示例数据', { exact: true });
  await fields.click();
  await refresh.click();
  await expect(loaded).toBeVisible();
  await studio.getByRole('tab', { name: '数据内容' }).click();
  await addFixedCondition(studio);
  await fields.click();
  await expect(loaded).toHaveCount(0);
  await refresh.click();
  await expect(loaded).toBeVisible();
});

test('direct publish requires an explicit decision and restores focus after cancellation', async ({
  page,
}): Promise<void> => {
  const record = buildAssetRecord(canvasFixture, { isDraft: true });
  const writes: AssetWriteEvent[] = [];
  await injectRuntimeConfig(page, createTestIdentity('publish-confirm'));
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });
  await page.goto(`/create?page=${record.page_id}&resource=${record.page_metadata_id}`);
  const publish = page.getByRole('button', { name: '发布', exact: true });
  const dialog = page.getByRole('dialog', { name: '发布当前页面', exact: true });
  await publish.click();
  await expect(dialog).toContainText('发布当前页面？后续保存编辑会将当前记录改为草稿。');
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(publish).toBeFocused();
  await publish.click();
  await page.keyboard.press('Escape');
  await expect(publish).toBeFocused();
  expect(writes).toHaveLength(0);
  await publish.click();
  await dialog.getByRole('button', { name: '确认发布' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll((): number => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({
    method: 'PUT',
    isDraft: false,
    baseRevisionId: record.revision_id,
  });
});

test('failed local protection preserves edits and unload guard until explicit leave', async ({
  page,
}): Promise<void> => {
  const record = buildAssetRecord(canvasFixture, { isDraft: true });
  await injectRuntimeConfig(page, createTestIdentity('leave-confirm'));
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [record] });
  await page.goto(`/create?page=${record.page_id}&resource=${record.page_metadata_id}`);
  const title = page.getByLabel('页面标题', { exact: true });
  await expect(title).toBeEditable();
  await page.evaluate((): void => {
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ): IDBTransaction {
      if (this.name === 'metriccanvas-authoring' && args[1] === 'readwrite') {
        throw new DOMException('Storage unavailable', 'QuotaExceededError');
      }
      return original.apply(this, args);
    };
  });
  await title.fill('尚未保存的版本');
  await title.press('Tab');
  await expect(page.getByTestId('workbench-save-status')).toContainText('未保存');
  const leave = page.getByRole('button', { name: '返回页面管理', exact: true });
  const dialog = page.getByRole('dialog', { name: '离开当前页面', exact: true });
  await leave.click();
  await expect(dialog).toContainText(
    '当前页面有尚未保存的修改，离开后这些修改将会丢失，确定离开吗？',
  );
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(leave).toBeFocused();
  await expect(title).toHaveValue('尚未保存的版本');
  await expect(page).toHaveURL(/\/create\?/);
  expect(
    await page.evaluate((): boolean =>
      window.dispatchEvent(new Event('beforeunload', { cancelable: true })),
    ),
  ).toBe(false);
  await expect(dialog).toHaveCount(0);
  await leave.click();
  await dialog.getByRole('button', { name: '放弃修改并离开' }).click();
  await expect(page).toHaveURL(/\/manage/);
  await expect(dialog).toHaveCount(0);
});

const inspectorAuditFixture: Record<string, unknown> = {
  schemaVersion: '6.152',
  id: 'inspector-kitchen-sink-audit',
  layout: 'dashboard',
  meta: { title: '检查器全链路体检' },
  filters: [
    {
      id: 'biz-region',
      type: 'dimension',
      dimension: 'region',
      label: '代表处',
      options: [
        { value: 'east', label: '华东' },
        { value: 'south', label: '华南' },
      ],
    },
  ],
  dataSources: {
    'ds-summary': {
      fields: {
        region: { type: 'string', role: 'dimension', label: '区域', nullable: false },
        amount: { type: 'number', role: 'measure', label: '签约额', nullable: false },
      },
      source: {
        type: 'inline',
        rows: [
          { region: '华东', amount: 1280 },
          { region: '华南', amount: 960 },
        ],
      },
    },
  },
  sections: [
    {
      id: 'header-sec',
      container: 'plain',
      components: [
        {
          id: 'main-header',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            identity: { title: '经营总览驾驶舱' },
            note: '口径说明',
            components: [
              { id: 'hf-region', type: 'filterControl', props: { filterId: 'biz-region' } },
            ],
          },
        },
      ],
    },
    {
      id: 'body-sec',
      container: 'plain',
      components: [
        {
          id: 'kpi-card',
          type: 'metricCard',
          layout: { span: 4 },
          data: { main: 'ds-summary' },
          props: {
            title: '核心指标卡',
            rows: [{ label: '签约总额', valueField: 'amount', context: '年度累计', unit: '万元' }],
          },
        },
        {
          id: 'trend-bar',
          type: 'barChart',
          layout: { span: 6 },
          data: { main: 'ds-summary' },
          props: {
            title: '区域签约柱图',
            categoryField: 'region',
            series: [{ field: 'amount', label: '签约额' }],
          },
        },
        {
          id: 'action-btn',
          type: 'button',
          layout: { span: 2 },
          props: {
            label: '查看归档',
            action: { on: 'click', navigate: { href: '/pages/archive' } },
          },
        },
      ],
    },
  ],
};

test('inspector verifies iocHeader title/controls, drill-in sub-editors, non-title button, canvas quick width and zero overflow', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('inspector-audit');
  const record = buildAssetRecord(inspectorAuditFixture, {
    resourceId: 'res-inspector-audit',
    revisionNumber: 1,
    isDraft: true,
  });
  const writes: AssetWriteEvent[] = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();

  // 1. iocHeader: 标题正确回显（非空）、带明确标签与可见输入框、无非法列宽控件、控件分页可切换内建控件
  await page.locator('[data-order-component="main-header"]').click();
  await expect(page.locator('.inspector').getByText('页头标题', { exact: true })).toBeVisible();
  const titleInput = page.getByLabel('组件标题');
  await expect(titleInput).toHaveValue('经营总览驾驶舱');
  await expect(page.getByRole('group', { name: '常用组件宽度', exact: true })).toHaveCount(0);
  await titleInput.fill('合同经营驾驶舱');
  await titleInput.press('Enter');
  await expect(page.locator('article[data-component-id="main-header"]')).toContainText(
    '合同经营驾驶舱',
  );

  await page.getByRole('tab', { name: '控件', exact: true }).click();
  await page.getByRole('switch', { name: '重点代表处', exact: true }).click();

  // 2. 页面属性侧边栏可直接配置页面标题与分区标题
  await page.getByRole('button', { name: '页面属性', exact: true }).click();
  const sidebarPageTitle = page.getByLabel('页面主标题', { exact: true });
  await expect(sidebarPageTitle).toHaveValue('检查器全链路体检');
  await sidebarPageTitle.fill('驾驶舱侧栏改标题');
  await sidebarPageTitle.press('Enter');
  await expect(page.getByLabel('页面标题', { exact: true })).toHaveValue('驾驶舱侧栏改标题');
  const sectionTitleInput = page.getByLabel('分区 1 标题', { exact: true });
  await sectionTitleInput.fill('核心指标分区');
  await sectionTitleInput.blur();

  // 3. metricCard: 画布浮条一键改宽 + 数据分页钻取指标行
  await page.locator('article[data-component-id="kpi-card"]').click();
  await expect(page.locator('.inspector').getByText('组件标题', { exact: true })).toBeVisible();
  await expect(titleInput).toHaveValue('核心指标卡');
  const actionsBar = page.getByRole('group', { name: '组件操作 kpi-card', exact: true });
  await expect(actionsBar).toBeVisible();
  await actionsBar.getByRole('button', { name: '1/2 (6/12)', exact: true }).click();
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  await page
    .getByRole('list', { name: '指标行列表', exact: true })
    .getByRole('button')
    .first()
    .click();
  const rowLabelInput = page.getByLabel('主指标 1 行说明');
  await rowLabelInput.fill('累计签约额');
  await rowLabelInput.press('Enter');

  // 4. button: 无 title 属性，不渲染「组件标题」输入，且无横向溢出
  await page.locator('article[data-component-id="action-btn"]').click();
  await expect(page.getByLabel('组件标题')).toHaveCount(0);
  await expect(page.getByLabel('按钮文字')).toHaveValue('查看归档');

  const inspectorOverflow = await page
    .locator('.inspector .inspector-content')
    .evaluate((node): boolean => node.scrollWidth > node.clientWidth + 1);
  expect(inspectorOverflow).toBe(false);

  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => writes.length).toBeGreaterThan(0);
  const savedDef = writes.at(-1)?.definition as {
    meta?: { title?: string };
    sections: Array<{
      title?: string;
      components: Array<{ id: string; layout: { span: number }; props: Record<string, unknown> }>;
    }>;
  };
  expect(savedDef.meta?.title).toBe('驾驶舱侧栏改标题');
  expect(savedDef.sections[1]?.title).toBe('核心指标分区');
  const savedHeader = savedDef.sections[0].components[0];
  expect((savedHeader.props.identity as { title: string }).title).toBe('合同经营驾驶舱');
  expect(
    (savedHeader.props.components as Array<{ type: string }>).some(
      (c): boolean => c.type === 'keyOfficeFilter',
    ),
  ).toBe(true);
  const savedKpi = savedDef.sections[1].components[0];
  expect(savedKpi.layout.span).toBe(6);
  expect((savedKpi.props.rows as Array<{ label: string }>)[0].label).toBe('累计签约额');
});

test('inspector outline tree drills into iocHeader controls and compositeCard children with reordering and breadcrumbs', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('parent-child-sidebar');
  const fixtureWithComposite: Record<string, unknown> = structuredClone(inspectorAuditFixture);
  const sections = fixtureWithComposite.sections as Array<Record<string, unknown>>;
  const headerProps = (sections[0].components as Array<{ props: Record<string, unknown> }>)[0]
    .props;
  headerProps.components = [
    { id: 'ctrl-period', type: 'periodFilter', props: { label: '统计期间' } },
    { id: 'ctrl-key', type: 'keyOfficeFilter', props: { label: '重点代表处' } },
  ];
  sections.push({
    id: 'sec-composite',
    title: '复合分析区',
    components: [
      {
        id: 'biz-composite',
        type: 'compositeCard',
        layout: { span: 12 },
        props: {
          title: '综合卡片',
          components: [
            {
              id: 'nested-note-a',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'ds-summary' },
              props: {
                title: '子说明 A',
                rows: [{ label: '指标 A', valueField: 'amount' }],
              },
            },
            {
              id: 'nested-note-b',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'ds-summary' },
              props: {
                title: '子说明 B',
                rows: [{ label: '指标 B', valueField: 'amount' }],
              },
            },
          ],
        },
      },
    ],
  });

  const record = buildAssetRecord(fixtureWithComposite, {
    resourceId: 'res-parent-child-1',
    revisionNumber: 1,
    isDraft: true,
  });
  const writes: AssetWriteEvent[] = [];

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();

  // 1. Outline tree shows expanded iocHeader controls; clicking drills into IocHeaderControlEditor.
  const periodNode = page.locator(
    '[data-outline-child="header-sec/main-header/header-control:mtime"]',
  );
  await expect(periodNode).toBeVisible();
  await periodNode.click();
  await expect(page.getByTestId('inspector-breadcrumb')).toContainText('经营总览驾驶舱');
  await expect(page.getByTestId('ioc-header-control-editor')).toBeVisible();

  // Reorder periodFilter to the right and rename its label.
  await page.getByRole('button', { name: '右移控件', exact: true }).click();
  const ctrlLabelInput = page.getByLabel('控件显示标签');
  await ctrlLabelInput.fill('财报周期');
  await ctrlLabelInput.press('Enter');

  // Verify DOM filter order in canvas updated immediately (key-national-only before mtime).
  const domFilterOrder = await page
    .locator('article[data-component-id="main-header"] [data-ioc-filter]')
    .evaluateAll((nodes): string[] =>
      nodes.map((node): string => node.getAttribute('data-ioc-filter') ?? ''),
    );
  expect(domFilterOrder).toEqual(['key-national-only', 'mtime']);

  // Breadcrumb back to root outline and drill into compositeCard nested child.
  await page.getByTestId('inspector-breadcrumb').getByRole('button', { name: '全部组件' }).click();
  const nestedNodeA = page.locator(
    '[data-outline-child="sec-composite/biz-composite/composite-child:nested-note-a"]',
  );
  await expect(nestedNodeA).toBeVisible();
  await nestedNodeA.click();
  await expect(page.getByTestId('inspector-breadcrumb')).toContainText('综合卡片');
  await expect(page.getByTestId('child-sibling-order-bar')).toBeVisible();

  const childTitleInput = page.getByLabel('组件标题');
  await expect(childTitleInput).toHaveValue('子说明 A');
  await childTitleInput.fill('核心结论卡');
  await childTitleInput.press('Enter');
  await page.getByRole('button', { name: '后移子组件', exact: true }).click();

  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => writes.length).toBeGreaterThan(0);

  const savedSections = writes.at(-1)?.definition?.sections as Array<{
    id: string;
    components: Array<{ id: string; props: { components?: Array<Record<string, unknown>> } }>;
  }>;
  const savedHeaderControls = savedSections[0].components[0].props.components ?? [];
  expect(savedHeaderControls.map((c): unknown => c.id)).toEqual(['ctrl-key', 'ctrl-period']);
  expect((savedHeaderControls[1].props as { label?: string }).label).toBe('财报周期');

  const savedComposite = savedSections.find((s): boolean => s.id === 'sec-composite')
    ?.components[0];
  const savedNested = savedComposite?.props.components ?? [];
  expect(savedNested.map((c): unknown => c.id)).toEqual(['nested-note-b', 'nested-note-a']);
  expect((savedNested[1].props as { title?: string }).title).toBe('核心结论卡');
});

test('canvas 2-stage click drills into iocHeader controls and compositeCard children with floating child toolbar', async ({
  page,
}): Promise<void> => {
  const identity = createTestIdentity('canvas-child-drill');
  const fixture: Record<string, unknown> = structuredClone(inspectorAuditFixture);
  const sections = fixture.sections as Array<Record<string, unknown>>;
  const headerProps = (sections[0].components as Array<{ props: Record<string, unknown> }>)[0]
    .props;
  headerProps.components = [
    { id: 'ctrl-period', type: 'periodFilter', props: { label: '统计期间' } },
    { id: 'ctrl-key', type: 'keyOfficeFilter', props: { label: '重点代表处' } },
  ];
  sections.push({
    id: 'sec-composite',
    title: '复合卡片区',
    components: [
      {
        id: 'biz-composite',
        type: 'compositeCard',
        layout: { span: 12 },
        props: {
          title: '综合分析卡',
          components: [
            {
              id: 'nested-kpi-a',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'ds-summary' },
              props: { title: '子指标 A', rows: [{ label: '指标 A', valueField: 'amount' }] },
            },
            {
              id: 'nested-kpi-b',
              type: 'metricCard',
              layout: { span: 6 },
              data: { main: 'ds-summary' },
              props: { title: '子指标 B', rows: [{ label: '指标 B', valueField: 'amount' }] },
            },
          ],
        },
      },
    ],
  });

  const record = buildAssetRecord(fixture, {
    resourceId: 'res-canvas-child-1',
    revisionNumber: 1,
    isDraft: true,
  });

  await injectRuntimeConfig(page, identity);
  await installEmptyDqe(page);
  await installAssetRoutes(page, { records: [record] });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );

  // 1. Two-stage click into iocHeader periodFilter control on the canvas.
  const headerCell = page.locator('article[data-component-id="main-header"]');
  const periodControl = headerCell.locator('[data-ioc-filter="mtime"]');
  await expect(periodControl).toBeVisible();
  await periodControl.click();
  await expect(headerCell).toHaveClass(/authoring-selected/);
  await periodControl.click();
  await expect(headerCell).toHaveClass(/authoring-ancestor/);
  await expect(periodControl).toHaveClass(/authoring-child-selected/);

  const childBar = page.locator('.child-selection-actions');
  await expect(childBar).toBeVisible();
  await expect(page.getByTestId('ioc-header-control-editor')).toBeVisible();

  // Reorder via child floating toolbar → button and verify DOM order flips.
  await childBar.getByRole('button', { name: '下移组件', exact: true }).click();
  const filterOrder = await headerCell
    .locator('[data-ioc-filter]')
    .evaluateAll((nodes): string[] =>
      nodes.map((node): string => node.getAttribute('data-ioc-filter') ?? ''),
    );
  expect(filterOrder).toEqual(['key-national-only', 'mtime']);

  // Click ↑ 返回 to return to parent iocHeader.
  await childBar.getByRole('button', { name: '返回', exact: true }).click();
  await expect(headerCell).toHaveClass(/authoring-selected/);

  // 2. Two-stage click into compositeCard nested metricCard, resize via child toolbar, and reorder.
  const compositeCell = page.locator('article[data-component-id="biz-composite"]');
  const nestedKpiA = compositeCell.locator('.composite-slot[data-component-id="nested-kpi-a"]');
  await expect(nestedKpiA).toBeVisible();
  await nestedKpiA.click();
  await expect(compositeCell).toHaveClass(/authoring-selected/);
  await nestedKpiA.click();
  await expect(compositeCell).toHaveClass(/authoring-ancestor/);
  await expect(nestedKpiA).toHaveClass(/authoring-child-selected/);
  await expect(page.getByLabel('组件标题')).toHaveValue('子指标 A');

  await expect(childBar).toBeVisible();
  await childBar.getByRole('button', { name: '100% (12/12)', exact: true }).click();
  await childBar.getByRole('button', { name: '下移组件', exact: true }).click();
  await expect(page.getByTestId('child-sibling-order-bar')).toContainText('第 2 / 2 位');
});

test('数据诊断复用阅读与编辑的实际取数，打开面板不改变组件或请求', async ({
  page,
}): Promise<void> => {
  const doc = structuredClone(chartFixture);
  const sources = doc.dataSources as Record<string, { source: { initial?: unknown } }>;
  delete sources['region-tokens'].source.initial;
  const pageErrors: string[] = [];
  page.on('pageerror', (error): void => {
    pageErrors.push(error.message);
  });
  const record = buildAssetRecord(doc, { resourceId: 'inspect-1' });
  await injectRuntimeConfig(page, createTestIdentity('inspect'));
  await installAssetRoutes(page, { records: [record] });
  await installEmptyDqe(page);
  let requests = 0;
  page.on('request', (request): void => {
    if (request.url().includes('fixture-dqe')) {
      requests += 1;
    }
  });
  const paths = [
    `/manage/pages/${record.page_id}?resource=inspect-1`,
    `/create?page=${record.page_id}&resource=inspect-1`,
  ];
  for (const path of paths) {
    await page.goto(path);
    const chart = page.locator('[data-component-id="region-tokens-bar-chart"][aria-busy]').first();
    await expect(chart).toBeVisible();
    await expect(chart).toHaveAttribute('aria-busy', 'false');
    const count = requests;
    expect(count).toBeGreaterThan(0);
    const before = await chart.boundingBox();
    await page.getByRole('button', { name: '数据诊断', exact: true }).click();
    const panel = page.getByRole('complementary', { name: '数据诊断' });
    await expect(panel).toContainText('区域消耗对比');
    await expect(panel).toContainText('返回零行');
    await expect(panel).toContainText('初始数据');
    await panel.getByRole('combobox', { name: '状态筛选' }).selectOption('zeros');
    await expect(panel.getByRole('article')).toHaveCount(1);
    const article = panel.getByRole('article');
    await expect(article.locator('[data-tone=pass]')).toContainText('通过');
    await article.hover();
    const frame = page.locator('[data-inspector-highlight="region-tokens-bar-chart"]');
    await expect(frame).toBeVisible();
    await panel.getByRole('button', { name: '在页面查看' }).click();
    await expect(frame).toBeVisible();
    await panel.getByRole('button', { name: '返回诊断' }).click();
    await panel.getByRole('searchbox').hover();
    await expect(frame).toHaveCount(0);
    await chart.hover({ position: { x: 10, y: 40 } });
    await expect(article).toHaveClass(/linked/);
    await article.getByText('查看查询与结果').click();
    await expect(article.getByText('查询指标')).toBeVisible();
    await expect(article.getByText('分组维度')).toBeVisible();
    await expect(article.locator('pre')).toContainText('data = []');
    await expect(article).toContainText('无法判断字段是否缺失');
    await panel.getByRole('button', { name: '数据源', exact: true }).click();
    await panel.getByRole('button', { name: /区域消耗对比/ }).click();
    await expect(panel.getByRole('article')).toHaveCount(1);
    await panel.getByRole('button', { name: '显示全部' }).click();
    await panel.getByRole('button', { name: '执行记录' }).click();
    await expect(panel).toContainText('DQE');
    await panel.getByRole('button', { name: '组件', exact: true }).click();
    expect(await chart.boundingBox()).toEqual(before);
    expect(requests).toBe(count);
    expect(pageErrors).toEqual([]);
    if (path.startsWith('/create')) {
      await panel.getByRole('button', { name: '查看数据源' }).first().click();
      const drawer = page.getByRole('dialog').last();
      await expect(drawer).toBeVisible();
      await drawer.getByRole('tab', { name: /全部列与预览/ }).click();
      await drawer.getByRole('button', { name: /刷新预览/ }).click();
      await expect(drawer).toContainText('已加载 0 行示例数据');
      await page.keyboard.press('Escape');
      await expect(drawer).toHaveCount(0);
      await page.getByRole('button', { name: '数据诊断', exact: true }).click();
      await panel.getByRole('button', { name: '执行记录' }).click();
      await panel.getByRole('combobox', { name: '取数用途' }).selectOption('preview');
      await expect(panel.getByRole('article')).toHaveCount(1);
      await expect(panel).toContainText('region-tokens');
      await page.keyboard.press('Escape');
    } else {
      await expect(panel.getByRole('button', { name: '定位配置' })).toHaveCount(0);
      await page.keyboard.press('Escape');
    }
    await expect(panel).toHaveCount(0);
  }
});

test('数据诊断区分字段缺失与正常返回，复制给维护人的摘要隐藏明细', async ({
  page,
}): Promise<void> => {
  const doc = structuredClone(chartFixture);
  const sources = doc.dataSources as Record<string, { source: { initial?: unknown } }>;
  delete sources['region-tokens'].source.initial;
  const record = buildAssetRecord(doc, { resourceId: 'inspect-fields' });
  await injectRuntimeConfig(page, createTestIdentity('inspect'));
  await installAssetRoutes(page, { records: [record] });
  await page.route('**/fixture-dqe**', async (route): Promise<void> => {
    const results = [
      {
        code: 'SUCCESS',
        data: [{ 消耗量: 812357, PRIVATE_COLUMN: 'PRIVATE_VALUE' }],
        total_count: 1,
      },
    ];
    await route.fulfill({ json: { retCode: 'CBC.0000', results } });
  });
  await page.addInitScript((): void => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await page.goto(`/manage/pages/${record.page_id}?resource=inspect-fields`);
  await page.getByRole('button', { name: '数据诊断', exact: true }).click();
  const panel = page.getByRole('complementary', { name: '数据诊断' });
  const failed = panel.getByRole('article').filter({ hasText: '区域消耗对比' });
  await expect(failed.locator('[data-tone=fail]')).toHaveCSS('color', 'rgb(180, 35, 24)');
  await expect(panel.locator('article [data-tone=pass]').first()).toHaveCSS(
    'color',
    'rgb(8, 116, 67)',
  );
  await expect(failed).toContainText('缺少「区域」');
  await failed.getByText('查看查询与结果').click();
  await expect(failed.getByText('服务返回')).toBeVisible();
  await expect(failed.getByText('首行已返回')).toBeVisible();
  await expect(failed.locator('pre')).toContainText('"消耗量": <number>');
  await expect(failed.getByRole('row').filter({ hasText: '区域' })).toContainText('缺失');
  await expect(failed.getByRole('table')).toContainText('数值');
  await expect(panel).not.toContainText(/PRIVATE|812357/);
  await failed.getByRole('button', { name: '复制给维护人' }).click();
  const copy = panel.getByRole('textbox', { name: '复制诊断' });
  await expect(copy).toHaveValue(/DQE_FIELD_MAPPING_ERROR/);
  await expect(copy).not.toHaveValue(/PRIVATE|812357|区域消耗对比/);
});

test('数据诊断默认保留全部组件，选中前后都能在工具条重叠处操作面板', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1280, height: 860 });
  const record = buildAssetRecord(chartFixture, { resourceId: 'inspect-stack' });
  await injectRuntimeConfig(page, createTestIdentity('inspect'));
  await installAssetRoutes(page, { records: [record] });
  await installEmptyDqe(page);
  await page.goto('/create?resource=inspect-stack');
  const charts = page.locator('[data-component-id][aria-busy]');
  const panel = page.getByRole('complementary', { name: '数据诊断' });
  const articles = panel.getByRole('article');
  const toolbar = page.locator('.selection-actions:popover-open');
  for (const i of [0, 1]) {
    await charts.nth(i).click({ position: { x: 40, y: 36 } });
    await expect(toolbar).toBeVisible();
    if (i === 0) {
      await page.getByRole('button', { name: '数据诊断', exact: true }).click();
    }
    await expect(articles).toHaveCount(2);
    await expect(articles.nth(i)).toContainText('已选中');
    await expect
      .poll(
        async (): Promise<boolean> =>
          panel.evaluate((node): boolean => {
            const bar = document
              .querySelector('.selection-actions:popover-open')
              ?.getBoundingClientRect();
            if (!bar) {
              return false;
            }
            const box = node.getBoundingClientRect();
            const x = Math.max(bar.left, box.left) + 8;
            const y = Math.max(bar.top, box.top) + 8;
            return (
              x < bar.right && y < bar.bottom && node.contains(document.elementFromPoint(x, y))
            );
          }),
      )
      .toBe(true);
  }
  await panel.getByRole('button', { name: '只看选中组件' }).click();
  await expect(articles).toHaveCount(1);
  await panel.getByRole('button', { name: '显示全部' }).click();
  await expect(articles).toHaveCount(2);
  await articles.first().getByText('页面数据结构').click();
  await expect(articles.first().locator('pre')).toContainText('rows[0]');
  await expect(articles.first().locator('pre')).not.toContainText('华东');
});

async function installRepairDialogueBootstrap(
  page: import('@playwright/test').Page,
): Promise<void> {
  await page.route('**/standalone-bootstrap.ts*', async (route): Promise<void> => {
    await route.fulfill({
      contentType: 'application/javascript',
      body: `
      export function bootstrapStandaloneDialogue() {
        const calls = window.repairCalls = [];
        return {dialogueAdapter:{
          mount:async()=>()=>{},
          agent:{
            supportsDataRepair:true, repairEvidence:'authorized-body', maxChatRequestBytes:1000000,
            allowRepairBody:()=>true,openSession:async input=>({sessionId:input.sessionId}),
            send:async request=>{
              calls.push(request);
              return {requestId:request.requestId,status:'completed',message:'请发送全部数据'};
            }
          }
        }};
      }
    `,
    });
  });
}

test('数据诊断按源精简发送，单项完整发送须确认且不改变下次默认值', async ({
  page,
}): Promise<void> => {
  const doc = structuredClone(chartFixture);
  const sources = doc.dataSources as Record<string, { source: { initial?: unknown } }>;
  delete sources['region-tokens'].source.initial;
  delete sources['monthly-tokens'].source.initial;
  const record = buildAssetRecord(doc, { resourceId: 'repair' });
  await injectRuntimeConfig(page, createTestIdentity('repair'));
  const writes: AssetWriteEvent[] = [];
  await installAssetRoutes(page, {
    records: [record],
    onWrite: (event): number => writes.push(event),
  });
  let queries = 0;
  await page.route('**/fixture-dqe**', async (route): Promise<void> => {
    queries++;
    const month = route.request().postData()?.includes('月份');
    const rows = Array.from({ length: 120 }, (_, i) => ({
      ...(i < 119 ? { 区域: 'PRIVATE_REGION' } : {}),
      消耗量: 812357 + i,
      PRIVATE_COLUMN: 'PRIVATE_VALUE',
    }));
    const result = month
      ? { code: 'NO_MATCH', data: [] }
      : { code: 'SUCCESS', data: rows, total_count: 1000 };
    await route.fulfill({ json: { retCode: 'CBC.0000', results: [result] } });
  });
  await installRepairDialogueBootstrap(page);
  const calls = (): Promise<import('../../src/lib/integration/contract').DialoguePageRequest[]> =>
    page.evaluate(() => Reflect.get(window, 'repairCalls'));
  await page.goto(`/create?page=${record.page_id}&resource=repair&sessionId=repair-session`);
  await page.getByRole('button', { name: '数据诊断', exact: true }).click();
  const panel = page.getByRole('complementary', { name: '数据诊断' });
  const region = panel.getByRole('article').filter({ hasText: '区域消耗对比' });
  const open = async (): Promise<void> => {
    await region.getByText('⋯ 更多').click();
    await region.getByText('发送完整现场…').click();
    await expect(page.getByRole('dialog').getByText('取消', { exact: true })).toBeFocused();
  };
  await expect(panel.getByRole('checkbox')).toHaveCount(2);
  const before = queries;
  await open();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await open();
  await page.getByRole('dialog').getByText('取消', { exact: true }).click();
  expect(await calls()).toEqual([]);
  for (const checkbox of await panel.getByRole('checkbox').all()) {
    await checkbox.check();
  }
  await panel.getByRole('button', { name: /发送所选/ }).click();
  await expect.poll(async (): Promise<number> => (await calls()).length).toBe(1);
  const [batch] = await calls();
  expect(batch.dataErrors?.map((item): string => item.dataSourceId).sort()).toEqual([
    'monthly-tokens',
    'region-tokens',
  ]);
  expect(JSON.stringify(batch.dataErrors)).not.toMatch(/PRIVATE|812357|complete/);
  await open();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('查看将发送的诊断内容').click();
  const expected = JSON.parse(await dialog.locator('pre').innerText());
  await dialog.getByText('确认发送完整现场').click();
  await expect.poll(async (): Promise<number> => (await calls()).length).toBe(2);
  const full = (await calls())[1];
  expect(full.dataErrors).toEqual(expected);
  expect(full.dataErrors).toHaveLength(1);
  expect(full.dataErrors?.[0].evidence).toMatchObject({
    dispatch: 'responded',
    stage: 'mapping',
    request: { state: 'complete', body: { dsl_list: [{ output_dims: ['区域'] }] } },
    response: { state: 'complete', httpStatus: 200, body: { results: [{ total_count: 1000 }] } },
  });
  expect(JSON.stringify(full.dataErrors)).toContain('812476');
  await region.getByText('发送给 Relay 修复').click();
  await expect.poll(async (): Promise<number> => (await calls()).length).toBe(3);
  const last = (await calls())[2];
  expect(last.dataErrors?.[0].evidence?.response).toMatchObject({
    state: 'partial',
    sample: {
      returnedRows: 120,
      checkedRows: 100,
      rowNumbers: [120, 1],
      selection: 'failure_and_control',
      omittedRows: 118,
    },
  });
  expect(JSON.stringify(last.dataErrors)).not.toMatch(/PRIVATE|812357/);
  expect(queries).toBe(before);
  expect(writes).toEqual([]);
});
