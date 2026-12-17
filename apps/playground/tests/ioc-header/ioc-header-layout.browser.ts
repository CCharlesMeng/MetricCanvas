import { readFileSync } from 'node:fs';
import { expect, test, type Locator } from '@playwright/test';
import { requiredBox, requireFixture } from '../fixture-values';

interface HeaderGeometry {
  rightAligned: boolean;
  separateRow: boolean;
  sameRow: boolean;
  gap: number;
  headingGap: number;
  rowTitleGap: number;
}

for (const [pageId, expectedGap, query] of [
  ['charts-presentation-and-series', 0, '?section=page-header-section,vis-charts'],
  ['table-hierarchy-and-expansion', 0, ''],
  ['ioc-header-layout-and-selection', 0, ''],
] as const) {
  test(`${pageId} keeps one gap below the IOC header and the expected section spacing`, async ({
    page,
  }): Promise<void> => {
    await page.goto(`/pages/${pageId}${query}`);
    const leading = page.locator('[data-leading-header-section]');
    const header = leading.locator('[data-ioc-header]');
    const content = page.locator('[data-leading-header-section] + *');
    const firstBody = page
      .locator(
        '[data-leading-header-section] .ioc-header-cell + *, [data-leading-header-section] + *',
      )
      .first();
    await expect(header).toBeVisible();
    await expect(firstBody).toBeVisible();
    await expect
      .poll(async (): Promise<{ belowHeader: number; belowLeadingSection: number }> => {
        const headerBox = requiredBox(await header.boundingBox());
        const leadingBox = requiredBox(await leading.boundingBox());
        const firstBodyBox = requiredBox(await firstBody.boundingBox());
        const contentBox = requiredBox(await content.boundingBox());
        return {
          belowHeader: Math.round(firstBodyBox.y - headerBox.y - headerBox.height),
          belowLeadingSection: Math.round(contentBox.y - leadingBox.y - leadingBox.height),
        };
      })
      .toEqual({ belowHeader: 16, belowLeadingSection: expectedGap });
  });
}

async function expectNoHeaderScrollbars(header: Locator): Promise<void> {
  const scrollbars = await header.evaluate((node): string[] =>
    Array.from(node.querySelectorAll('*'))
      .concat(node)
      .filter((element): boolean => {
        if (element.closest('[popover], [role="dialog"]') || !element.getClientRects().length) {
          return false;
        }
        const style = getComputedStyle(element);
        const hiddenTagScrollbar =
          element.classList.contains('selection-tags') && style.scrollbarWidth === 'none';
        return (
          (!hiddenTagScrollbar &&
            /auto|scroll/.test(style.overflowX) &&
            element.scrollWidth > element.clientWidth + 1) ||
          (/auto|scroll/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1)
        );
      })
      .map((element): string => element.className),
  );
  expect(scrollbars).toEqual([]);
  expect(await header.evaluate((node): boolean => node.scrollWidth <= node.clientWidth + 1)).toBe(
    true,
  );
}

test('ordinary overflow header has no reserved title column and pins the same controls', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1360, height: 800 });
  await page.goto('/pages/ioc-header-layout-and-selection');
  const header = page.locator('[data-ioc-header]');
  await expect(header).toHaveCount(1);
  const gap = await header.evaluate((node): number => {
    const filter = node.querySelector('[data-ioc-filter]');
    const title = node.querySelector('h1');
    if (!filter || !title) {
      throw Error('缺少页头筛选器或标题');
    }
    return filter.getBoundingClientRect().left - title.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThanOrEqual(16);
  expect(gap).toBeLessThanOrEqual(48);
  await header.getByRole('button', { name: '月', exact: true }).click();
  await page.mouse.wheel(0, 700);
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await expect
    .poll(async (): Promise<number> => requiredBox(await header.boundingBox()).y)
    .toBeCloseTo(0, 0);
  await expect(header).toHaveCount(1);
  await expect(header.getByRole('combobox')).toHaveValue('2026-01');
  await expectNoHeaderScrollbars(header);
  await page.mouse.wheel(0, -2000);
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(0);
  await expect(header.getByRole('combobox')).toHaveValue('2026-01');
});

test('integrating application dropdown covers the pinned header and IOC filters still open', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const header = page.locator('[data-ioc-header]');
  await expect(header).toBeVisible();
  await page.evaluate((): void => window.scrollBy(0, 700));
  const frame = page.locator('[data-ioc-floating]');
  await expect(frame).toHaveCount(1);

  const hostDropdown = page.getByRole('button', { name: '集成应用下拉选项' });
  await frame.evaluate((node): void => {
    const dropdown = document.createElement('button');
    dropdown.textContent = '集成应用下拉选项';
    const { left, top, width, height } = node.getBoundingClientRect();
    dropdown.style.cssText = `position:fixed;left:${left}px;top:${top}px;width:${width}px;height:${height}px;z-index:4900`;
    dropdown.addEventListener('click', (): void => dropdown.remove());
    document.body.append(dropdown);
  });
  await hostDropdown.click({ timeout: 2000 });
  await expect(hostDropdown).toHaveCount(0);
  await expect(frame).not.toHaveAttribute('popover');

  await header.getByRole('button', { name: '团队', exact: true }).click();
  await expect(
    header.locator(':popover-open').getByRole('option', { name: '团队乙' }),
  ).toBeVisible();
  await header.getByRole('option', { name: '团队乙' }).click();
  await expect(header).toContainText('当前团队：B');
  await page.evaluate((): void => window.scrollTo(0, 0));
  await expect(frame).toHaveCount(0);
  await expect(header).toContainText('当前团队：B');
});

test('pinned header does not drift between a scroll event and the next animation frame', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1000, height: 500 });
  await page.goto('/pages/ioc-header-layout-and-selection');
  await expect(page.locator('[data-ioc-header]')).toBeVisible();
  await page.mouse.wheel(0, 400);
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await page.evaluate((): void => {
    const sampleOutput = document.createElement('output');
    sampleOutput.dataset.iocScrollSamples = '';
    sampleOutput.hidden = true;
    document.body.append(sampleOutput);
    window.addEventListener(
      'scroll',
      (): void => {
        const frame = document.querySelector('[data-ioc-floating]');
        if (frame) {
          sampleOutput.textContent += `${frame.getBoundingClientRect().top},`;
        }
      },
      true,
    );
  });
  await page.mouse.wheel(0, 100);
  await page.mouse.wheel(0, -50);
  await expect
    .poll(
      async (): Promise<number> =>
        requireFixture(await page.locator('[data-ioc-scroll-samples]').textContent(), '滚动采样')
          .length,
    )
    .toBeGreaterThan(0);
  const samples = requireFixture(
    await page.locator('[data-ioc-scroll-samples]').textContent(),
    '滚动采样',
  )
    .split(',')
    .filter(Boolean)
    .map(Number);
  expect(Math.max(...samples.map(Math.abs))).toBeLessThanOrEqual(1);
});

test('dedicated IOC header stays pinned as the scroll position changes before any event', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1100, height: 650 });
  await page.goto(
    '/pages/charts-presentation-and-series?section=page-header-section,axis-charts,vis-charts',
  );
  await expect(page.locator('[data-ioc-header]')).toBeVisible();
  await page.evaluate((): void => window.scrollTo(0, 400));
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);

  const samples = await page.evaluate(
    (): Array<{ scroll: number; header: number; height: number; body: number }> => {
      const header = document.querySelector('[data-ioc-header]');
      if (!header) {
        throw Error('缺少页头');
      }
      const body = document.querySelector('[data-leading-header-section] ~ .page-sections');
      if (!body) {
        throw Error('缺少正文');
      }
      const position = (): { scroll: number; header: number; height: number; body: number } => ({
        scroll: scrollY,
        header: header.getBoundingClientRect().top,
        height: header.getBoundingClientRect().height,
        body: body.getBoundingClientRect().top,
      });
      const initial = position();
      window.scrollBy(0, 60);
      const down = position();
      window.scrollBy(0, -25);
      return [initial, down, position()];
    },
  );

  expect(samples.map((sample): number => sample.scroll)).toEqual([400, 460, 435]);
  expect(samples.map((sample): number => sample.header)).toEqual([0, 0, 0]);
  expect(samples.map((sample): number => sample.height)).toEqual(Array(3).fill(samples[0].height));
  expect(samples.map((sample): number => sample.body + sample.scroll)).toEqual(
    Array(3).fill(samples[0].body + samples[0].scroll),
  );
});

test('compact header wraps every control without either scrollbar and still pins', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 390, height: 850 });
  await page.goto('/pages/ioc-header-layout-and-selection');
  const header = page.locator('[data-ioc-header]');
  const overflow = header.locator('[data-dashboard-filter-overflow] > summary');
  await overflow.click();
  await expect(header.getByRole('checkbox', { name: '仅看已签约项目' })).toBeVisible();
  await expectNoHeaderScrollbars(header);
  await overflow.click();
  await header.getByRole('checkbox', { name: '仅看本年新增' }).check();
  await page.mouse.wheel(0, 700);
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await expect
    .poll(async (): Promise<number> => requiredBox(await header.boundingBox()).y)
    .toBeCloseTo(0, 0);
  await expect(header.getByRole('checkbox', { name: '仅看本年新增' })).toBeChecked();
  await expectNoHeaderScrollbars(header);
  expect(
    await page.evaluate((): boolean => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
});

// @test-governance-allow-assertion-change: retire legacy /compat/ioc-header-dense-filter-demo UI test per Wave T3 plan §4 (unit-tested in packages/page)
test('business result packs primary filters after the title and right-aligns the discount row', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1920, height: 850 });
  await page.goto('/pages/business-result-metrics');
  const header = page.locator('[data-ioc-header]');
  const primary = header.locator('[data-dashboard-primary-filters]');
  const discount = header.getByRole('group', { name: '净商务折扣筛选项' });
  await expect(discount).toBeVisible();
  await expect(primary.locator('[data-ioc-filter]')).toHaveCount(4);
  await expect(discount.locator('[data-ioc-filter]')).toHaveCount(2);
  const fields = header.locator('[data-ioc-filter]').filter({
    has: page.locator('button[aria-haspopup], input[role="combobox"]'),
  });
  const inputs = fields.locator('button[aria-haspopup], input[role="combobox"]');
  await expect
    .poll(
      (): Promise<number[]> =>
        inputs.evaluateAll((nodes): number[] =>
          nodes.map((node): number => node.getBoundingClientRect().width),
        ),
    )
    .toEqual([160, 160, 160, 160, 160]);

  const businessType = discount.getByRole('button', { name: '业务类型', exact: true });
  const cloudService = discount.getByRole('button', { name: '云服务排除项', exact: true });
  const customer = primary.locator('[data-ioc-filter="customer-class"] button[aria-haspopup]');
  await expect
    .poll(async (): Promise<HeaderGeometry> => {
      const headingBox = requiredBox(
        await header.getByRole('heading', { name: '业务结果指标情况' }).boundingBox(),
      );
      const firstFilterBox = requiredBox(
        await primary.locator('[data-ioc-filter]').first().boundingBox(),
      );
      const customerBox = requiredBox(await customer.boundingBox());
      const typeBox = requiredBox(await businessType.boundingBox());
      const serviceBox = requiredBox(await cloudService.boundingBox());
      const titleBox = requiredBox(await discount.getByText('净商务折扣筛选项').boundingBox());
      return {
        rightAligned:
          Math.abs(customerBox.x + customerBox.width - serviceBox.x - serviceBox.width) < 1,
        separateRow: typeBox.y > customerBox.y + customerBox.height,
        sameRow: Math.abs(typeBox.y - serviceBox.y) < 1,
        gap: serviceBox.x - typeBox.x - typeBox.width,
        headingGap: Math.round(firstFilterBox.x - headingBox.x - headingBox.width),
        rowTitleGap: Math.round(typeBox.x - titleBox.x - titleBox.width),
      };
    })
    .toEqual({
      rightAligned: true,
      separateRow: true,
      sameRow: true,
      gap: 16,
      headingGap: 16,
      rowTitleGap: 16,
    });
  await expect(header.getByRole('button', { name: '展开筛选' })).toHaveCount(0);

  await page.setViewportSize({ width: 447, height: 850 });
  await expect(header.getByRole('button', { name: '展开筛选' })).toBeVisible();
  await expect(cloudService).toBeVisible();
  await header.getByRole('button', { name: '展开筛选' }).click();
  await expect(primary.locator('[data-ioc-filter][inert]')).toHaveCount(0);
  await businessType.click();
  const dropdown = header.getByRole('dialog', { name: '业务类型候选' });
  const search = dropdown.getByRole('textbox', { name: '搜索业务类型' });
  await search.fill('全部业务类型');
  await expect(dropdown).toHaveCSS('width', '160px');
  const box = requiredBox(await dropdown.boundingBox());
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(447);
  await search.press('Escape');
  await header.getByRole('button', { name: '收起筛选' }).click();
  await expect(cloudService).toBeVisible();
  await expectNoHeaderScrollbars(header);
});

test('explicit rows work with filterIds and retain applied values while hidden', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const header = page.locator('[data-ioc-header]');
  const rows = header.locator('[data-ioc-filter-row]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAccessibleName('记录范围');
  await expect(rows.nth(1)).toHaveAccessibleName('审核筛选');
  const recordFilters = rows.first().locator('[data-ioc-filter]');
  await expect(recordFilters.first()).toHaveAttribute('data-ioc-filter', 'include-archived');
  await expect(recordFilters.last()).toHaveAttribute('data-ioc-filter', 'include-pending');
  const overflow = header.locator('[data-dashboard-filter-overflow] > summary');
  const showAudit = header.getByRole('checkbox', { name: '显示审核筛选' });
  const audit = header.getByRole('checkbox', { name: '包含审核记录' });
  await audit.check();
  await overflow.click();
  await showAudit.uncheck();
  await overflow.click();
  await expect(rows).toHaveCount(1);
  await expect(audit).toHaveCount(0);
  await overflow.click();
  await showAudit.check();
  await overflow.click();
  await expect(rows).toHaveCount(2);
  await expect(audit).toBeChecked();
});

test('static export preserves explicit rows and their applied values', async ({
  page,
}): Promise<void> => {
  await page.goto('/preview?prototype=ioc-header-component');
  await page.getByLabel('验收模式').selectOption('export-filter-rows');
  const header = page.locator('[data-export-view] [data-ioc-header]');
  await expect(header.locator('[data-ioc-filter-row]')).toHaveCount(2);
  const audit = header
    .getByRole('group', { name: '审核筛选' })
    .getByRole('checkbox', { name: '包含审核记录' });
  await expect(audit).toBeChecked();
  await expect(audit).toBeDisabled();
});

test('nested header stays at the viewport top when the outer page also scrolls', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 600, height: 360 });
  await page.goto('/preview?prototype=ioc-header-component');
  await page.getByLabel('验收模式').selectOption('nested');
  await page.locator('[data-nested-scroll]').hover();
  await page.mouse.wheel(0, 650);
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await page.mouse.move(595, 250);
  await page.mouse.wheel(0, 500);
  await expect
    .poll(
      async (): Promise<number> =>
        requiredBox(await page.locator('[data-nested-scroll]').boundingBox()).y,
    )
    .toBeLessThan(0);
  await expect
    .poll(
      async (): Promise<number> =>
        requiredBox(await page.locator('[data-ioc-header]').boundingBox()).y,
    )
    .toBeCloseTo(0, 0);
  await expectNoHeaderScrollbars(page.locator('[data-ioc-header]'));
});

test('shadow-mounted header respects the mount scroll region below the public header', async ({
  page,
}): Promise<void> => {
  await page.goto('/preview?prototype=ioc-header-component');
  await page.getByLabel('验收模式').selectOption('mount-scroll');
  const region = page.locator('[data-mount-scroll]');
  const header = page.locator('[data-ioc-header]');
  await expect(header).toBeVisible();
  await region.evaluate((node): void => {
    node.scrollTop = 650;
  });
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await expect
    .poll(
      async (): Promise<number> =>
        requiredBox(await header.boundingBox()).y - requiredBox(await region.boundingBox()).y,
    )
    .toBeCloseTo(1, 0);
  expect(requiredBox(await header.boundingBox()).y).toBeGreaterThanOrEqual(
    requiredBox(await page.locator('[data-public-header]').boundingBox()).y + 88,
  );
  await expectNoHeaderScrollbars(header);
  await region.evaluate((node): void => {
    node.scrollTop = 0;
  });
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(0);
});

test('shadow-mounted header pins at the scaled scroll region edge without changing its size', async ({
  page,
}): Promise<void> => {
  await page.goto('/preview?prototype=ioc-header-component');
  await page.getByLabel('验收模式').selectOption('mount-scroll');
  const region = page.locator('[data-mount-scroll]');
  const header = page.locator('[data-ioc-header]');
  await expect(header).toBeVisible();
  await region.evaluate((node): void => {
    node.style.transform = 'scale(0.9, 0.75)';
    node.style.transformOrigin = 'top left';
    node.style.borderTopWidth = '12px';
  });
  const original = requiredBox(await header.boundingBox());
  const scrollportTop = requiredBox(await region.boundingBox()).y + (12 * 0.75);

  await region.evaluate((node): void => {
    node.scrollTop = 650;
  });
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(1);
  await expect
    .poll(async (): Promise<number> => requiredBox(await header.boundingBox()).y)
    .toBeCloseTo(scrollportTop, 0);
  const pinned = requiredBox(await header.boundingBox());
  expect(pinned.x).toBeCloseTo(original.x, 0);
  expect(pinned.width).toBeCloseTo(original.width, 0);
  expect(pinned.height).toBeCloseTo(original.height, 0);
  await region.evaluate((node): void => {
    node.scrollTop = 0;
  });
  await expect(page.locator('[data-ioc-floating]')).toHaveCount(0);
  await expect
    .poll(async (): Promise<number> => requiredBox(await header.boundingBox()).y)
    .toBeCloseTo(original.y, 0);
});

test('more filters stays inside the viewport when its trigger wraps onto another row', async ({
  page,
}): Promise<void> => {
  const document: {
    filters: Array<{ id: string }>;
    dataSources: Record<string, unknown>;
    sections: Array<{
      components: Array<{ props: Record<string, unknown> }>;
      visibleWhen?: unknown;
    }>;
    sectionGroups?: unknown;
    defaultSectionGroup?: unknown;
  } = JSON.parse(
    readFileSync(
      new URL(
        '../../../../pages/capabilities/ioc-header/ioc-header-layout-and-selection.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  document.filters = Array.from(
    { length: 6 },
    (_, index): { id: string; type: string; label: string; default: boolean } => ({
      id: `flag-${index}`,
      type: 'boolean',
      label: `条件${index + 1}`,
      default: false,
    }),
  );
  document.dataSources = {};
  document.sections[0].components[0].props.identity = { title: '溢出排版' };
  document.sections[0].components[0].props.filterIds = document.filters.map(
    (filter: { id: string }): string => filter.id,
  );
  delete document.sections[0].components[0].props.filterRows;
  delete document.sections[0].visibleWhen;
  document.sections = [document.sections[0]];
  document.sectionGroups = undefined;
  document.defaultSectionGroup = undefined;
  await page.setViewportSize({ width: 600, height: 850 });
  await page.goto('/preview');
  await page.getByRole('textbox', { name: 'Page JSON 编辑器' }).fill(JSON.stringify(document));
  const header = page.locator('[data-ioc-header]');
  await header.locator('[data-dashboard-filter-overflow] > summary').click();
  const panel = requiredBox(await header.locator('.overflow-panel').boundingBox());
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(600);
  await expectNoHeaderScrollbars(header);
});

test('IOC header section placement, sectionGroup switching, preview modes and selection tree linkage', async ({
  page,
}): Promise<void> => {
  await page.goto('/pages/ioc-header-layout-and-selection');
  const header = page.locator('[data-ioc-header]');
  await expect(header).toHaveCount(1);
  expect(
    await page
      .locator('[data-component="page-header-section/page-header"]')
      .evaluate((el): string => getComputedStyle(el).gridColumn),
  ).toBe('1 / -1');
  await page.getByRole('button', { name: '团队', exact: true }).click();
  await page.getByRole('option', { name: '团队乙', exact: true }).click();
  await expect(page.getByRole('heading', { name: '当前团队：B' })).toBeVisible();
  await page.getByRole('checkbox', { name: '显示首分区' }).uncheck();
  await expect(header).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get('team')).toBe('B');
  await page.getByRole('checkbox', { name: '显示首分区' }).check();
  await expect(header).toHaveCount(1);
  await page.getByRole('button', { name: '明细', exact: true }).click();
  await expect(header).not.toBeVisible();
  await page.getByRole('button', { name: '概览', exact: true }).click();
  await expect(header).toBeVisible();

  await page.goto('/pages/ioc-header-layout-and-selection#ioc-header-selection');
  const projectsTable = page.locator('[data-component="ioc-header-selection/projects-table"]');
  await expect(
    projectsTable.getByRole('cell', { name: '算力中心升级项目', exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '区域', exact: true }).click();
  await page.getByRole('button', { name: '展开中国地区部' }).click();
  await page.getByRole('button', { name: '北京代表处', exact: true }).click();
  await expect(
    projectsTable.getByRole('cell', { name: '云平台建设项目', exact: true }),
  ).toBeVisible();
  await expect
    .poll((): string[] => new URL(page.url()).searchParams.getAll('sel-region'))
    .toEqual(['CN-BJ']);
  const moreFilters = page.getByText('更多筛选', { exact: true });
  if (await moreFilters.isVisible()) {
    await moreFilters.click();
  }
  await page.getByRole('button', { name: '存量路径树', exact: true }).click();
  await page.getByRole('button', { name: '中国', exact: true }).click();
  await expect
    .poll((): string[] => new URL(page.url()).searchParams.getAll('legacy'))
    .toEqual(['CN/SZ', 'CN/BJ']);
  await page.getByRole('dialog').press('Escape');

  await page.goto('/preview?prototype=ioc-header-component');
  const mode = page.getByLabel('验收模式');
  await expect(page.locator('[data-custom-section-ids]')).toHaveAttribute(
    'data-custom-section-ids',
    'main,persistent',
  );
  await header.getByRole('button', { name: '返回验收入口' }).click();
  await expect(page.locator('output')).toContainText('1');
  for (const [value, count] of [
    ['legacy-root', 1],
    ['legacy-toolbar', 1],
    ['no-header', 0],
    ['export', 1],
    ['export-hidden', 0],
    ['export-groups', 1],
    ['export-legacy-root', 1],
    ['export-legacy-toolbar', 0],
  ] as const) {
    await mode.selectOption(value);
    await expect(header).toHaveCount(count);
  }
});
