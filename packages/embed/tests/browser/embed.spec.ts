import { expect, test, type Page } from '@playwright/test';
import type { RuntimeEvent } from '../../src';
// @test-governance-allow-assertion-change: Wave T3 orthogonalized embed.spec.ts to Embed boundary specs after consolidating page/widget specs into Playground.

type ReadyEvent = Extract<RuntimeEvent, { type: 'ready' }>;
type DataErrorEvent = Extract<RuntimeEvent, { type: 'data-error' }>;

interface SurfaceStyle {
  padding: string;
  background: string;
  borderRadius: string;
}

interface ShellSnapshot {
  runtimeClass: string | null;
  shell: { width: number; maxWidth: string; padding: string; background: string };
  section: SurfaceStyle;
  cell: SurfaceStyle;
}

interface CellStyle {
  tag: string;
  width: number;
  font: string;
  fontSize: string;
  color: string;
  padding: string;
}

async function runtimeShellSnapshot(page: Page): Promise<ShellSnapshot> {
  const host = page.locator('[data-metriccanvas-runtime]');
  const runtime = host.locator('.runtime-view');
  const shell = host.locator('.page-content');
  const section = host.locator('.page-section').first();
  const cell = host.locator('.cell').first();

  return {
    runtimeClass: await runtime.getAttribute('class'),
    shell: await shell.evaluate((element): ShellSnapshot['shell'] => {
      const style = getComputedStyle(element);
      return {
        width: element.getBoundingClientRect().width,
        maxWidth: style.maxWidth,
        padding: style.padding,
        background: style.backgroundColor,
      };
    }),
    section: await section.evaluate((element): SurfaceStyle => {
      const style = getComputedStyle(element);
      return {
        padding: style.padding,
        background: style.backgroundColor,
        borderRadius: style.borderRadius,
      };
    }),
    cell: await cell.evaluate((element): SurfaceStyle => {
      const style = getComputedStyle(element);
      return {
        padding: style.padding,
        background: style.backgroundColor,
        borderRadius: style.borderRadius,
      };
    }),
  };
}

test('经典脚本在 Shadow DOM 中渲染 inline 页面并隔离宿主样式', async ({ page }): Promise<void> => {
  await page.goto('/examples/inline.html');
  const host = page.locator('[data-metriccanvas-runtime]');
  const title = host.getByRole('heading', { name: '独立 HTML 经营概览' });

  await expect(title).toBeVisible();
  await expect(host.getByText('128,600')).toBeVisible();
  await expect(title).toHaveCSS('color', 'rgb(68, 85, 147)');
  await expect(title).toHaveCSS('font-size', '24px');
  await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(0);
});

test('独立 HTML 最终报告页加载真实页面并完成客户端渲染', async ({ page }): Promise<void> => {
  await page.goto('/examples/report.html');

  const host = page.locator('[data-metriccanvas-runtime]');
  await expect(host.getByRole('heading', { name: 'Tokens运营分析简报' })).toBeVisible();
  await expect(host.getByRole('heading', { name: '数据摘要', level: 2 })).toBeVisible();
  await expect(page.locator('body')).toHaveAttribute('data-report-ready', 'true');
  await expect(page.locator('#report-status')).toHaveAttribute('data-state', 'ready');
  await expect(page).toHaveTitle('Tokens运营分析简报 · MetricCanvas');
});

test('挂载接口支持更新、重复挂载复用和幂等销毁', async ({ page }): Promise<void> => {
  await page.goto('/examples/inline.html');
  await expect(page.locator('[data-metriccanvas-runtime]').getByRole('heading')).toContainText(
    '独立 HTML 经营概览',
  );

  const duplicateMount = await page.evaluate((): { sameHandle: boolean; sameHost: boolean } => {
    const host = document.querySelector('[data-metriccanvas-runtime]');
    const handle = MetricCanvas.mount('#dashboard', { document: window.pageDocument });
    return {
      sameHandle: handle === window.runtime,
      sameHost: host === document.querySelector('[data-metriccanvas-runtime]'),
    };
  });
  expect(duplicateMount).toEqual({ sameHandle: true, sameHost: true });
  await expect(page.locator('[data-metriccanvas-runtime]')).toHaveCount(1);

  await page.evaluate((): void => {
    window.runtime.update({
      document: {
        ...window.pageDocument,
        id: 'updated-example',
        sections: [
          {
            ...window.pageDocument.sections[0],
            components: [
              {
                id: 'header',
                type: 'reportHeader',
                layout: { span: 12 },
                props: { title: '更新后的页面' },
              },
            ],
          },
        ],
      },
    });
  });
  await expect(
    page.locator('[data-metriccanvas-runtime]').getByRole('heading', { name: '更新后的页面' }),
  ).toBeVisible();

  const destroyedUpdateError = await page.evaluate((): string => {
    window.runtime.destroy();
    window.runtime.destroy();
    try {
      window.runtime.update({ document: window.pageDocument });
      return '';
    } catch (error) {
      return error instanceof Error ? `${error.name}:${error.message}` : String(error);
    }
  });
  expect(destroyedUpdateError).toContain('MetricCanvasMountError');
  await expect(page.locator('[data-metriccanvas-runtime]')).toHaveCount(0);
});

test('页面 id 不影响统一运行时的 DOM 与计算样式', async ({ page }): Promise<void> => {
  await page.goto('/examples/inline.html');
  const before = await runtimeShellSnapshot(page);

  await page.evaluate((): void => {
    window.runtime.update({
      document: {
        ...window.pageDocument,
        id: 'customer-activity-risk-briefing',
      },
    });
  });
  await expect(page.locator('[data-metriccanvas-runtime] .runtime-view')).toBeVisible();

  expect(await runtimeShellSnapshot(page)).toEqual(before);
});

for (const width of [1280, 390]) {
  test(`宿主表格样式不能覆盖嵌入表头与单元格（${width}px）`, async ({ page }): Promise<void> => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/examples/query.html');
    const host = page.locator('[data-metriccanvas-runtime]');
    const table = host.getByRole('table');
    await expect(table.getByText('386,000', { exact: true })).toBeVisible();
    await page.evaluate(
      (): Promise<undefined> => document.fonts.ready.then((): undefined => undefined),
    );
    const cells = table.locator('thead th, tbody tr:first-child td');
    const measure = (): Promise<CellStyle[]> =>
      cells.evaluateAll((elements): CellStyle[] =>
        elements.map((element): CellStyle => {
          const style = getComputedStyle(element);
          return {
            tag: element.tagName,
            width: element.getBoundingClientRect().width,
            font: style.fontFamily,
            fontSize: style.fontSize,
            color: style.color,
            padding: style.padding,
          };
        }),
      );
    const before = await measure();
    expect(before.some((cell): boolean => cell.tag === 'TH' && cell.width > 0)).toBe(true);
    expect(before.some((cell): boolean => cell.tag === 'TD' && cell.width > 0)).toBe(true);
    await page.addStyleTag({
      content: `
      table { table-layout: fixed !important; width: 1800px !important; }
      th, td { width: 900px !important; padding: 60px !important; color: magenta !important;
        font: 64px monospace !important; }
    `,
    });
    expect(await measure()).toEqual(before);
    await host.getByRole('button', { name: '下一页' }).click();
    await expect(table.getByText('区域11', { exact: true })).toBeVisible();
    expect((await measure()).some((cell): boolean => cell.fontSize === '64px')).toBe(false);
  });
}

test('query 页面以内嵌初始行启动，翻页后通过数据网关查询', async ({ page }): Promise<void> => {
  await page.goto('/examples/query.html');
  const host = page.locator('[data-metriccanvas-runtime]');
  const table = host.getByRole('table');

  await expect(host.getByText('区域成交额')).toBeVisible();
  await expect(table.getByText('华东', { exact: true })).toBeVisible();
  await expect(table.getByText('386,000', { exact: true })).toBeVisible();
  await expect(host.getByText(/总条数：\s*25/u)).toBeVisible();
  expect(await page.evaluate((): number => window.queryCalls.length)).toBe(0);
  await host.getByRole('button', { name: '下一页' }).click();
  await expect(table.getByText('区域11', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      (): { offset: number; limit: number } | undefined => window.queryCalls[0]?.pagination,
    ),
  ).toEqual({
    offset: 10,
    limit: 10,
  });
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean =>
          window.queryEvents.some((event): event is ReadyEvent => event.type === 'ready'),
        ),
    )
    .toBe(true);
});

test('query 页面缺少接入依赖时给出配置错误而非页面错误', async ({ page }): Promise<void> => {
  await page.goto('/examples/query.html');
  await expect(page.locator('[data-metriccanvas-runtime]').getByRole('table')).toBeVisible();

  await page.evaluate((): void => {
    window.queryRuntime.destroy();
    window.queryEvents = [];
    window.missingRuntime = MetricCanvas.mount('#dashboard', {
      document: window.queryPageDocument,
      onEvent(event): void {
        window.queryEvents.push(event);
      },
    });
  });

  const host = page.locator('[data-metriccanvas-runtime]');
  await expect(host.getByText('统一运行时接入配置不完整')).toBeVisible();
  await expect(host.getByText('DATA_GATEWAY_REQUIRED')).toBeVisible();
  await expect
    .poll(
      (): Promise<boolean> =>
        page.evaluate((): boolean =>
          window.queryEvents.some(
            (event): boolean =>
              event.type === 'configuration-error' && event.code === 'DATA_GATEWAY_REQUIRED',
          ),
        ),
    )
    .toBe(true);
});

test('查询失败显示空表并打印诊断，仍上抛 data-error 嵌入事件', async ({ page }): Promise<void> => {
  await page.goto('/examples/query.html');
  await expect(page.locator('[data-metriccanvas-runtime]').getByRole('table')).toBeVisible();

  const cases = [
    {
      code: 'DQE_AUTH_REQUIRED',
      message: '需要登录后才能执行查询(401)',
      headline: '登录状态已失效，请重新登录后重试',
    },
    { code: 'DQE_QUERY_REJECTED', message: 'DQE 拒绝执行查询项:FAILED', headline: '查询失败' },
    {
      code: 'DQE_TIMEOUT',
      message: 'DQE 请求超过 30000ms 未返回',
      headline: '查询暂时不可用，请稍后重试',
    },
  ] as const;

  await page.evaluate((): void => {
    window.queryRuntime.destroy();
  });
  const errors: string[] = [];
  page.on('console', (message): void => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  for (const testCase of cases) {
    await page.evaluate(
      ({ code, message }): void => {
        window.failingRuntime?.destroy();
        const failingDocument = structuredClone(window.queryPageDocument);
        delete failingDocument.dataSources.sales.source.initial;
        window.queryEvents = [];
        window.failingRuntime = MetricCanvas.mount('#dashboard', {
          document: failingDocument,
          dataGateway: {
            async fetchData(): Promise<never> {
              throw Object.assign(new Error(message), { code });
            },
          },
          onEvent(event): void {
            window.queryEvents.push(event);
          },
        });
      },
      { code: testCase.code, message: testCase.message },
    );

    const host = page.locator('[data-metriccanvas-runtime]');
    await expect(host.getByRole('table')).toBeVisible();
    await expect(host.getByText(testCase.headline)).toHaveCount(0);
    await expect(host.getByText(testCase.message)).toHaveCount(0);
    await expect(host.getByText(testCase.code)).toHaveCount(0);
    await expect(host.getByRole('table').locator('tbody').getByText('华东')).toHaveCount(0);
    await expect
      .poll((): boolean =>
        errors.some(
          (message): boolean =>
            message.includes(testCase.code) && message.includes(testCase.message),
        ),
      )
      .toBe(true);
    await expect
      .poll(
        (): Promise<DataErrorEvent[]> =>
          page.evaluate((): DataErrorEvent[] =>
            window.queryEvents.filter(
              (event): event is DataErrorEvent => event.type === 'data-error',
            ),
          ),
      )
      .toEqual([
        {
          type: 'data-error',
          dataSourceId: 'sales',
          code: testCase.code,
          message: testCase.message,
        },
      ]);
  }
  await page.evaluate((): void => {
    window.failingRuntime.destroy();
  });
});

test('ESM 单文件产物可直接导入', async ({ page }): Promise<void> => {
  await page.goto('/examples/esm.html');
  await expect(
    page.locator('[data-metriccanvas-runtime]').getByRole('heading', { name: 'ESM 独立页面' }),
  ).toBeVisible();
});

test('AI 总结通过异步生成接口渲染完整 semantic HTML 且只发送声明字段', async ({
  page,
}): Promise<void> => {
  await page.goto('/examples/ai-summary.html');
  const host = page.locator('[data-metriccanvas-runtime]');
  await expect(host.getByRole('heading', { name: '风险总结' })).toBeVisible();
  await expect(host.getByText(/华东代表处有 3 个未考察客户/u)).toBeVisible();
  const request = await page.evaluate(
    (): Window['aiSummaryRequests'][number] => window.aiSummaryRequests[0],
  );
  expect(request.question).toContain('只使用输入数据总结');
  expect(request.contextInfo.dataSources[0].result).toMatchObject({
    status: 'ready',
    rows: [{ office: '华东', missing: 3 }],
  });
  expect(JSON.stringify(request)).not.toContain('不得外传');
});

test('独立读取两个嵌入实例的当前异常，销毁后立即失效', async ({ page }): Promise<void> => {
  await page.goto('/examples/query.html');
  await expect(page.getByRole('table')).toBeVisible();
  const result = await page.evaluate(async () => {
    const source = structuredClone(window.queryPageDocument);
    delete source.dataSources.sales.source.initial;
    const mounts = [];
    for (const fail of [true, false]) {
      const dataInspector = MetricCanvas.createDataInspector();
      const container = document.body.appendChild(document.createElement('div'));
      const events: string[] = [];
      const ready = new Promise<void>((resolve): void => {
        const release = dataInspector.subscribe((): void => {
          const status = dataInspector
            .read()
            ?.sources.find((item): boolean => item.id === 'sales')?.status;
          if (status === 'empty' || status === 'error') {
            release();
            resolve();
          }
        });
      });
      const handle = MetricCanvas.mount(container, {
        document: source,
        dataInspector,
        dataGateway: {
          async fetchData() {
            if (fail) {
              throw Object.assign(new Error('PRIVATE-MESSAGE'), { code: 'DQE_TIMEOUT' });
            }
            return { rows: [], totalCount: 0 };
          },
        },
        onEvent(event): void {
          if (event.type === 'data-error') {
            events.push(event.code);
          }
        },
      });
      mounts.push({ handle, dataInspector, ready, events });
    }
    await Promise.all(mounts.map((mount) => mount.ready));
    const [a, b] = mounts;
    const issues = a.dataInspector.currentIssues();
    const safe = !JSON.stringify(a.dataInspector.read()).includes('PRIVATE-MESSAGE');
    a.handle.destroy();
    const disconnected = a.dataInspector.read() === undefined;
    const other = b.dataInspector.currentIssues();
    b.handle.destroy();
    return { issues, safe, disconnected, other, events: a.events };
  });
  expect(result).toEqual({
    issues: [{ dataSourceId: 'sales', code: 'DQE_TIMEOUT', message: 'Query timed out' }],
    safe: true,
    disconnected: true,
    other: [],
    events: ['DQE_TIMEOUT'],
  });
});

test('运行时移除诊断授权会释放旧读取器，保持已有查询结果', async ({ page }): Promise<void> => {
  await page.goto('/examples/query.html');
  await expect(page.getByRole('table')).toBeVisible();
  const result = await page.evaluate(async () => {
    const source = structuredClone(window.queryPageDocument);
    delete source.dataSources.sales.source.initial;
    const dataInspector = MetricCanvas.createDataInspector();
    const container = document.body.appendChild(document.createElement('div'));
    let calls = 0;
    const input = {
      document: source,
      dataGateway: {
        async fetchData() {
          calls += 1;
          return { rows: [], totalCount: 0 };
        },
      },
    };
    const ready = new Promise<void>((resolve): void => {
      const stop = dataInspector.subscribe((): void => {
        if (
          dataInspector
            .read()
            ?.sources.some((item): boolean => item.id === 'sales' && item.status === 'empty')
        ) {
          stop();
          resolve();
        }
      });
    });
    const handle = MetricCanvas.mount(container, { ...input, dataInspector });
    await ready;
    handle.update(input);
    await new Promise(requestAnimationFrame);
    const released =
      dataInspector.read() === undefined && dataInspector.currentIssues() === undefined;
    handle.destroy();
    return { released, calls };
  });
  expect(result).toEqual({ released: true, calls: 1 });
});
