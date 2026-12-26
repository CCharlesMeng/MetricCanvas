import { expect, test, type Locator, type Page } from '@playwright/test';
import { validate } from '@metriccanvas/page';
import {
  ALL_KITCHEN_SINK_COMPONENT_TYPES,
  DASHBOARD_KITCHEN_SINK_COMPONENTS,
  REPORT_KITCHEN_SINK_COMPONENTS,
  dashboardKitchenSinkDoc,
  reportKitchenSinkDoc,
  type KitchenSinkComponentTarget,
} from './fixtures/inspector-kitchen-sink';
import {
  buildAssetRecord,
  createTestIdentity,
  injectRuntimeConfig,
  installAssetRoutes,
  installEmptyDqe,
  type AssetWriteEvent,
} from './workbench-test-harness';

interface BrowserErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
}

interface SavedComponentRecord {
  id?: string;
  type?: string;
  props?: Record<string, unknown>;
}

const CJK_RE = /[\u4e00-\u9fff]/;

function trackBrowserErrors(page: Page): BrowserErrorTracker {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error): void => {
    pageErrors.push(error.message);
  });
  return { consoleErrors, pageErrors };
}

function assertNoBrowserErrors(tracker: BrowserErrorTracker, context: string): void {
  expect(tracker.consoleErrors, `${context} 不应产生 Console error`).toEqual([]);
  expect(tracker.pageErrors, `${context} 不应产生 pageerror`).toEqual([]);
}

async function openWorkbench(
  page: Page,
  doc: Record<string, unknown>,
  prefix: string,
  options: {
    onWrite?: (event: AssetWriteEvent) => void;
    onDqeCall?: () => void;
  } = {},
): Promise<void> {
  const identity = createTestIdentity(prefix);
  const record = buildAssetRecord(doc, {
    resourceId: `res-${prefix}`,
    revisionNumber: 1,
    isDraft: true,
  });

  await injectRuntimeConfig(page, identity);
  if (options.onDqeCall) {
    await page.route('**/fixture-dqe**', async (route): Promise<void> => {
      options.onDqeCall?.();
      const payload = route.request().postDataJSON() as { dsl_list: unknown[] };
      const results = payload.dsl_list.map(
        (): { code: string; data: never[]; total_count: number } => ({
          code: 'SUCCESS',
          data: [],
          total_count: 0,
        }),
      );
      await route.fulfill({ json: { retCode: 'CBC.0000', retDesc: null, results } });
    });
  } else {
    await installEmptyDqe(page);
  }
  await installAssetRoutes(page, {
    records: [record],
    onWrite: options.onWrite,
  });

  await page.goto(
    `/create?page=${encodeURIComponent(record.page_id)}&resource=${record.page_metadata_id}`,
  );
  await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '展开配置栏', exact: true }).click();
}

async function returnToOutline(page: Page): Promise<void> {
  const backAll = page.getByRole('button', { name: '‹ 全部组件', exact: true });
  if (await backAll.isVisible()) {
    await backAll.click();
  }
}

async function selectOutlineComponent(page: Page, componentId: string): Promise<void> {
  await returnToOutline(page);
  const entry = page.locator(`[data-order-component="${componentId}"]`);
  await entry.scrollIntoViewIfNeeded();
  await entry.click();
}

async function assertInspectorNoOverflow(page: Page, context: string): Promise<void> {
  const metrics = await page
    .locator('.inspector .inspector-content')
    .evaluate((node): { scrollWidth: number; clientWidth: number } => ({
      scrollWidth: node.scrollWidth,
      clientWidth: node.clientWidth,
    }));
  expect(
    metrics.scrollWidth,
    `${context} 侧边检查器横向溢出（scrollWidth=${metrics.scrollWidth}, clientWidth=${metrics.clientWidth}）`,
  ).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function assertVisibleFieldLabelsAreChinese(page: Page, context: string): Promise<void> {
  const labels = await page.locator('.inspector .field-label').evaluateAll((nodes): string[] =>
    nodes
      .filter((node): boolean => {
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      })
      .map((node): string => node.textContent?.trim() ?? '')
      .filter(Boolean),
  );
  const leaked = labels.filter((text): boolean => !CJK_RE.test(text));
  expect(leaked, `${context} 检测到非中文协议键名标签泄漏`).toEqual([]);
}

async function assertBindingProbes(
  page: Page,
  target: KitchenSinkComponentTarget,
  context: string,
): Promise<number> {
  const bindings = await page
    .locator('.inspector [data-field-binding]')
    .evaluateAll((nodes): string[] =>
      nodes
        .filter((node): boolean => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        })
        .map((node): string => node.getAttribute('data-field-binding') ?? '')
        .filter(Boolean),
    );
  for (const binding of bindings) {
    expect(binding.startsWith(`${target.type}.`), `${context} 探针前缀异常：${binding}`).toBe(true);
  }
  return bindings.length;
}

async function auditComponentInspector(
  page: Page,
  target: KitchenSinkComponentTarget,
): Promise<void> {
  const label = `${target.type}(${target.id})`;
  await selectOutlineComponent(page, target.id);
  await expect(page.locator('.inspector [data-field-binding]').first()).toBeVisible();

  await assertInspectorNoOverflow(page, `${label} 样式分页`);
  await assertVisibleFieldLabelsAreChinese(page, `${label} 样式分页`);
  let totalBindings = await assertBindingProbes(page, target, `${label} 样式分页`);

  const secondaryTab = page.locator('.inspector [role="tablist"] [role="tab"]').nth(1);
  if (await secondaryTab.isVisible()) {
    await secondaryTab.click();
    await assertInspectorNoOverflow(page, `${label} 次级分页`);
    await assertVisibleFieldLabelsAreChinese(page, `${label} 次级分页`);
    totalBindings += await assertBindingProbes(page, target, `${label} 次级分页`);
  }
  expect(totalBindings, `${label} 至少存在 1 个可见 data-field-binding 探针`).toBeGreaterThan(0);
}

async function chooseCompiledSelectOption(
  page: Page,
  binding: Locator,
  optionLabel: string,
): Promise<void> {
  await expect(binding.getByRole('textbox')).toHaveCount(0);
  await binding.getByRole('button').click();
  await page.getByRole('option', { name: optionLabel, exact: true }).click();
}

function findSavedComponent(
  definition: Record<string, unknown>,
  componentId: string,
): SavedComponentRecord | undefined {
  const sections = (definition.sections ?? []) as Array<{ components?: SavedComponentRecord[] }>;
  return sections
    .flatMap((section): SavedComponentRecord[] => section.components ?? [])
    .find((component): boolean => component.id === componentId);
}

async function saveDraftAndReadLatest(
  page: Page,
  writes: AssetWriteEvent[],
): Promise<Record<string, unknown>> {
  const before = writes.length;
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect.poll((): number => writes.length).toBeGreaterThan(before);
  const definition = writes.at(-1)?.definition;
  expect(definition).toBeDefined();
  return definition as Record<string, unknown>;
}

test('all 20 component types render zero-error, zero-overflow, localized inspectors with DOM binding probes', async ({
  page,
}): Promise<void> => {
  expect(new Set(ALL_KITCHEN_SINK_COMPONENT_TYPES).size).toBe(20);
  expect(validate(dashboardKitchenSinkDoc)).toEqual([]);
  expect(validate(reportKitchenSinkDoc)).toEqual([]);

  const tracker = trackBrowserErrors(page);

  await openWorkbench(page, dashboardKitchenSinkDoc, 'ks-audit-dashboard');
  for (const target of DASHBOARD_KITCHEN_SINK_COMPONENTS) {
    await auditComponentInspector(page, target);
  }
  assertNoBrowserErrors(tracker, 'Dashboard 18 类组件体检');

  await openWorkbench(page, reportKitchenSinkDoc, 'ks-audit-report');
  for (const target of REPORT_KITCHEN_SINK_COMPONENTS) {
    await auditComponentInspector(page, target);
  }
  assertNoBrowserErrors(tracker, 'Report 2 类组件体检');
});

test('verifies 4 repaired semantic controls and zero extra DQE queries on pure visual toggle', async ({
  page,
}): Promise<void> => {
  const tracker = trackBrowserErrors(page);
  const writes: AssetWriteEvent[] = [];
  let dqeCalls = 0;

  await openWorkbench(page, dashboardKitchenSinkDoc, 'ks-repairs', {
    onWrite: (event): void => {
      writes.push(event);
    },
    onDqeCall: (): void => {
      dqeCalls += 1;
    },
  });
  await expect(page.locator('article[data-component-id="ks-bar-chart"]')).toBeVisible();

  // 1. keyValuePanel.columns
  await selectOutlineComponent(page, 'ks-key-value-panel');
  const columnsBinding = page.locator('[data-field-binding="keyValuePanel.columns"]');
  await expect(columnsBinding).toBeVisible();
  await chooseCompiledSelectOption(page, columnsBinding, '4 列');

  // 2. rankingCard.valueField（数据分页下拉选择度量字段）
  await selectOutlineComponent(page, 'ks-ranking-card');
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  const valueFieldBinding = page.locator('[data-field-binding="rankingCard.valueField"]');
  await expect(valueFieldBinding).toBeVisible();
  await chooseCompiledSelectOption(page, valueFieldBinding, '毛利额');

  // 3. filterGroup.filterId 与 tabContainer.defaultTab（下拉中文标签选择）
  await selectOutlineComponent(page, 'ks-filter-group');
  const filterIdBinding = page.locator('[data-field-binding="filterGroup.filterId"]');
  await expect(filterIdBinding.getByRole('button')).toContainText('渠道类型');
  await chooseCompiledSelectOption(page, filterIdBinding, '客户分层');

  await selectOutlineComponent(page, 'ks-tab-container');
  const defaultTabBinding = page.locator('[data-field-binding="tabContainer.defaultTab"]');
  await expect(defaultTabBinding.getByRole('button')).toContainText('经营总览');
  await chooseCompiledSelectOption(page, defaultTabBinding, '明细追踪');

  // 4. barChart.variant 渲染为 Switch，开关切换触发 0 次额外 DQE 请求
  await selectOutlineComponent(page, 'ks-bar-chart');
  const dqeBeforeToggle = dqeCalls;
  const variantSwitch = page.locator('[data-field-binding="barChart.variant"]').getByRole('switch');
  await expect(variantSwitch).toHaveAttribute('aria-checked', 'false');

  await variantSwitch.click();
  await expect(variantSwitch).toHaveAttribute('aria-checked', 'true');
  const savedOpened = await saveDraftAndReadLatest(page, writes);

  expect(findSavedComponent(savedOpened, 'ks-key-value-panel')?.props?.columns).toBe(4);
  expect(findSavedComponent(savedOpened, 'ks-ranking-card')?.props?.valueField).toBe('profit');
  expect(findSavedComponent(savedOpened, 'ks-filter-group')?.props?.filterId).toBe('f-segment');
  expect(findSavedComponent(savedOpened, 'ks-tab-container')?.props?.defaultTab).toBe('tab-detail');
  expect(findSavedComponent(savedOpened, 'ks-bar-chart')?.props?.variant).toBe('reportForecast');

  await variantSwitch.click();
  await expect(variantSwitch).toHaveAttribute('aria-checked', 'false');
  const savedClosed = await saveDraftAndReadLatest(page, writes);

  expect(findSavedComponent(savedClosed, 'ks-bar-chart')?.props?.variant).toBeUndefined();
  expect(dqeCalls, '纯展示开关 barChart.variant 不应触发额外 DQE 请求').toBe(dqeBeforeToggle);
  assertNoBrowserErrors(tracker, '4 处缺口实证与零打断热更新');
});

async function exerciseKeyValueCollectionEditor(page: Page): Promise<void> {
  await selectOutlineComponent(page, 'ks-key-value-panel');
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  const editor = page.locator('[data-field-binding="keyValuePanel.items"]');
  await expect(editor).toBeVisible();

  await editor.getByRole('button', { name: '下移 签约总额', exact: true }).click();
  const rows = editor
    .getByRole('listbox', { name: '键值对条目列表', exact: true })
    .getByRole('option');
  await expect(rows.first().locator('.row-title')).toHaveText('毛利总额');

  await rows.first().locator('.row-title').click();
  const labelInput = page.getByLabel('条目标签', { exact: true });
  await labelInput.fill('年度毛利额');
  await labelInput.press('Enter');
  await page.getByRole('button', { name: /返回键值对条目/ }).click();
  await expect(rows.first().locator('.row-title')).toHaveText('年度毛利额');
}

async function exerciseCategoryBreakdownCollectionEditor(page: Page): Promise<void> {
  await selectOutlineComponent(page, 'ks-category-breakdown');
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  const editor = page.locator('[data-field-binding="categoryBreakdown.columns"]');
  await expect(editor).toBeVisible();

  await editor.getByRole('button', { name: '下移 签约额', exact: true }).click();
  const rows = editor
    .getByRole('listbox', { name: '分类明细度量列列表', exact: true })
    .getByRole('option');
  await expect(rows.first().locator('.row-title')).toHaveText('毛利额');

  await rows.first().locator('.row-title').click();
  const colLabelInput = page.getByLabel('列标题', { exact: true });
  await colLabelInput.fill('净毛利额');
  await colLabelInput.press('Enter');
  await page.getByRole('button', { name: /返回度量列/ }).click();
  await expect(rows.first().locator('.row-title')).toHaveText('净毛利额');
}

async function exerciseBarSeriesCollectionEditor(page: Page): Promise<void> {
  await selectOutlineComponent(page, 'ks-bar-chart');
  await page.getByRole('tab', { name: '数据', exact: true }).click();
  const editor = page.locator('[data-field-binding="barChart.series"]');
  await expect(editor).toBeVisible();

  const deleteOriginal = editor.getByRole('button', { name: '删除 签约额', exact: true });
  await expect(deleteOriginal).toBeDisabled();

  await editor.getByRole('button', { name: '+ 参考线', exact: true }).click();
  await page.getByRole('button', { name: /返回系列列表/ }).click();

  const rows = editor
    .getByRole('listbox', { name: '图表系列列表', exact: true })
    .getByRole('option');
  await expect(rows).toHaveCount(2);
  await expect(deleteOriginal).toBeEnabled();

  await editor.getByRole('button', { name: '下移 签约额', exact: true }).click();
  await expect(rows.nth(1).locator('.row-title')).toHaveText('签约额');

  await rows
    .first()
    .getByRole('button', { name: /^删除 / })
    .click();
  await expect(rows).toHaveCount(1);
  await expect(deleteOriginal).toBeDisabled();

  await editor.getByRole('button', { name: '+ 参考线', exact: true }).click();
  await page.getByRole('button', { name: /返回系列列表/ }).click();
  await expect(rows).toHaveCount(2);
}

test('exercises unified CollectionEditor flows, WYSIWYG title updates, undo and draft save', async ({
  page,
}): Promise<void> => {
  const tracker = trackBrowserErrors(page);
  const writes: AssetWriteEvent[] = [];

  await openWorkbench(page, dashboardKitchenSinkDoc, 'ks-collection-undo', {
    onWrite: (event): void => {
      writes.push(event);
    },
  });

  await exerciseKeyValueCollectionEditor(page);
  await exerciseCategoryBreakdownCollectionEditor(page);
  await exerciseBarSeriesCollectionEditor(page);

  await selectOutlineComponent(page, 'ks-metric-card');
  const titleInput = page.getByLabel('组件标题', { exact: true });
  const cardCanvas = page.locator('article[data-component-id="ks-metric-card"]');
  await expect(titleInput).toHaveValue('核心经营指标卡');

  await titleInput.fill('季度冲刺指标卡');
  await titleInput.press('Enter');
  await expect(cardCanvas).toContainText('季度冲刺指标卡');

  await page.getByRole('button', { name: '撤销上一步', exact: true }).click();
  await expect(titleInput).toHaveValue('核心经营指标卡');
  await expect(cardCanvas).toContainText('核心经营指标卡');

  await titleInput.fill('最终确认指标卡');
  await titleInput.press('Enter');
  await expect(cardCanvas).toContainText('最终确认指标卡');

  const saved = await saveDraftAndReadLatest(page, writes);
  const savedKpi = findSavedComponent(saved, 'ks-metric-card');
  const savedKv = findSavedComponent(saved, 'ks-key-value-panel');
  const savedBreakdown = findSavedComponent(saved, 'ks-category-breakdown');
  const savedBar = findSavedComponent(saved, 'ks-bar-chart');

  expect(savedKpi?.props?.title).toBe('最终确认指标卡');
  expect((savedKv?.props?.items as Array<{ label: string }>)[0]?.label).toBe('年度毛利额');
  expect((savedBreakdown?.props?.columns as Array<{ label: string }>)[0]?.label).toBe('净毛利额');
  expect((savedBar?.props?.series as unknown[]).length).toBe(2);
  assertNoBrowserErrors(tracker, 'CollectionEditor 与撤销保存全链路');
});
