import { readFileSync } from 'node:fs';
import type { DqeReceipt } from '../fixture-values';
import type { ChartHost } from '../echart-helper';
import { expect, test } from '@playwright/test';

interface Field {
  type: string;
  queryField?: string;
}

interface Query {
  output_fields?: string[];
  output_dims?: string[];
  output_metrics?: string[];
}

const business: { dataSources: Record<string, { fields: Record<string, Field> }> } = JSON.parse(
  readFileSync(new URL('../../../../pages/partner-health.json', import.meta.url), 'utf8'),
);
const fieldTypes = new Map<string, string>(
  Object.values(business.dataSources).flatMap((value): [string, string][] =>
    Object.values(value.fields)
      .filter((field): string | undefined => field.queryField)
      .map((field): [string, string] => [field.queryField, field.type] as [string, string]),
  ),
);

function simulatedResult(query: Query): DqeReceipt<Record<string, string | number>> {
  const fields: string[] = query.output_fields ?? [
    ...(query.output_dims ?? []),
    ...(query.output_metrics ?? []),
  ];
  const indices = [8, 2, 12, 4, 10, 6, 1, 9, 3, 11, 5, 7];
  const data = indices.map((index): { [k: string]: string | number } =>
    Object.fromEntries(
      fields.map((field): [string, string | number] => {
        if (field === '国内或海外') {
          return [field, '国内'];
        }
        if (field === '地区部' || field === '代表处') {
          return [field, `合成${field}${String(index).padStart(2, '0')}`];
        }
        return [field, fieldTypes.get(field) === 'number' ? index : `合成${field}`];
      }),
    ),
  );
  return { code: 'SUCCESS', data, total_count: data.length };
}

test('the exact partner-health page sorts both computed tables locally and titles the clicked row', async ({
  page,
}): Promise<void> => {
  test.setTimeout(60000);
  let requests = 0;
  await page.route('**/dsl/execute', async (route): Promise<void> => {
    requests++;
    const body: { dsl_list: Query[] } = route.request().postDataJSON();
    await route.fulfill({
      json: { retCode: 'CBC.0000', results: body.dsl_list.map(simulatedResult) },
    });
  });
  await page.goto('/pages/partner-health');
  for (const [grain, label] of [
    ['region', '地区部'],
    ['representative', '代表处'],
  ]) {
    if (grain === 'representative') {
      await page.getByRole('tab', { name: label, exact: true }).last().click();
    }
    const table = page.getByRole('table').first();
    await expect(table.locator('tbody tr').first()).toContainText(`合成${label}12`, {
      timeout: 25000,
    });
    const before = requests;
    const sort = table.getByRole('button', { name: /^伙伴健康度得分/ });
    await sort.click();
    await expect(table.locator('tbody tr').first()).toContainText(`合成${label}08`);
    await sort.click();
    await expect(table.locator('tbody tr').first()).toContainText(`合成${label}01`);
    await sort.click();
    await expect(table.locator('tbody tr').first()).toContainText(`合成${label}12`);
    expect(requests).toBe(before);
    await table
      .locator('tbody tr')
      .first()
      .getByRole('button', { name: '12', exact: true })
      .first()
      .click();
    await expect(page.getByRole('dialog').locator('[data-detail-title]')).toHaveText(
      grain === 'region'
        ? `合成${label}12 · 伙伴声音闭环率(5%) · 当前值 12 · 明细`
        : `合成${label}12`,
    );
    await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click();
  }
});

test('computed health scores sort before local pagination, compose row titles and paint totals', async ({
  page,
}, info): Promise<void> => {
  const calls: string[] = [];
  const errors: string[] = [];
  page.on('request', (request): void => {
    if (!request.url().includes('/dsl/execute')) {
      return;
    }
    const items = (request.postDataJSON()?.dsl_list ?? []) as Array<{
      output_dims?: string[];
      output_metrics?: string[];
    }>;
    if (
      items.some((item): boolean =>
        [...(item.output_dims ?? []), ...(item.output_metrics ?? [])].some(
          (field): boolean => field.includes('伙伴') || field === '地区部' || field === '代表处',
        ),
      )
    ) {
      calls.push(request.url());
    }
  });
  page.on('pageerror', (error): number => errors.push(error.message));
  await page.addInitScript((): void => {
    const paints: string[] = [];
    Object.assign(window, { healthTotalPaints: paints });
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (...args): void {
      paints.push(args[0]);
      return fillText.apply(this, args);
    };
  });
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(
    '/pages/table-joins-union-and-recovery?section=partner-health-interactions#partner-health-interactions',
  );
  const table = page.locator('[data-component="partner-health-interactions/region-table"]');
  await table.scrollIntoViewIfNeeded();
  await expect(table.getByRole('cell', { name: '合成地区部08', exact: true })).toBeVisible({
    timeout: 15_000,
  });
  const beforeSort = calls.length;
  const sort = table.getByRole('button', { name: /^伙伴健康度得分/ });
  await sort.click();
  await expect(table.locator('tbody tr').first()).toContainText('合成地区部01');
  await table.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(table.locator('tbody tr').first()).toContainText('合成地区部11');
  await sort.click();
  await expect(table.locator('tbody tr').first()).toContainText('合成地区部12');
  await table.locator('tbody tr').first().getByRole('button').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.locator('[data-detail-title]')).toHaveText(
    '合成地区部12 · 伙伴声音闭环率(5%) · 当前值 12 · 明细',
  );
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect
    .poll(
      (): Promise<unknown> =>
        page.evaluate((): unknown => Reflect.get(window, 'healthTotalPaints')),
    )
    .toEqual(expect.arrayContaining(['36', '29', '39']));
  await page.screenshot({
    path: info.outputPath('partner-health-interactions.png'),
    fullPage: true,
  });
  expect(calls.slice(beforeSort)).toEqual([]);
  expect(errors).toEqual([]);
});

test('legend filters move the stack totals without changing their values', async ({
  page,
}): Promise<void> => {
  const chartSelector =
    '[data-component="partner-health-interactions/regional-chart"] [_echarts_instance_]';
  await page.setViewportSize({ width: 1440, height: 1100 });
  await page.goto(
    '/pages/table-joins-union-and-recovery?section=partner-health-interactions#partner-health-interactions',
  );
  await page.locator(chartSelector).scrollIntoViewIfNeeded();
  await expect(page.locator(chartSelector)).toBeVisible({ timeout: 15_000 });
  const chartState = (
    name?: string,
  ): Promise<{ totals: number[]; anchors: number[]; selected: Record<string, boolean> }> =>
    page.evaluate(
      ({
        selector,
        seriesName,
      }): { totals: number[]; anchors: number[]; selected: Record<string, boolean> } => {
        const element = document.querySelector(selector);
        const chart = element
          ? (element as unknown as ChartHost<PartnerOptions, PartnerRenderer>)[
              Symbol.for('metriccanvas.echartInstance')
            ]
          : undefined;
        if (!chart) {
          throw new Error('Expected the partner chart to be mounted');
        }
        if (seriesName) {
          chart.dispatchAction({ type: 'legendToggleSelect', name: seriesName });
        }
        const option = chart.getOption();
        const series: Array<{ markPoint?: { data: Array<{ coord: [string, number] }> } }> =
          option.series;
        const markers = series.flatMap(
          (item): Array<{ coord: [string, number] }> => item.markPoint?.data ?? [],
        );
        const display: Array<{ type: string; style: { fill: string; text: string } }> = chart
          .getZr()
          .storage.getDisplayList(true);
        const totals = display
          .filter((item): boolean => item.type === 'tspan' && item.style.fill === '#121e3b')
          .map((item): number => Number(item.style.text))
          .sort((left, right): number => left - right);
        return {
          totals,
          anchors: markers.map((marker): number => marker.coord[1]),
          selected: option.legend[0].selected,
        };
      },
      { selector: chartSelector, seriesName: name },
    );
  const initial = await chartState();
  expect(initial.totals).toHaveLength(12);
  await chartState('风险管控');
  await expect
    .poll(async (): Promise<number[]> => (await chartState()).totals)
    .toEqual(initial.totals);
  await chartState('伙伴能力与贡献');
  await expect
    .poll(async (): Promise<number> => (await chartState()).anchors[0])
    .toBeLessThan(initial.anchors[0]);
  await expect
    .poll(async (): Promise<number[]> => (await chartState()).totals)
    .toEqual(initial.totals);
  await page.setViewportSize({ width: 900, height: 1100 });
  await expect
    .poll(async (): Promise<Record<string, boolean>> => (await chartState()).selected)
    .toMatchObject({ 风险管控: false, 伙伴能力与贡献: false });
  await chartState('伙伴对华为的感知');
  await chartState('客户对伙伴的满意度');
  await expect.poll(async (): Promise<number[]> => (await chartState()).totals).toEqual([]);
  await chartState('风险管控');
  await expect
    .poll(async (): Promise<number[]> => (await chartState()).totals)
    .toEqual(initial.totals);
  await expect
    .poll(
      async (): Promise<boolean> =>
        (await chartState()).anchors.every((anchor): boolean => anchor <= 0),
    )
    .toBe(true);
});

interface PartnerOptions {
  series: Array<{ markPoint?: { data: Array<{ coord: [string, number] }> } }>;
  legend: Array<{ selected: Record<string, boolean> }>;
}

interface PartnerRenderer {
  getZr: () => {
    storage: {
      getDisplayList: (
        update: boolean,
      ) => Array<{ type: string; style: { fill: string; text: string } }>;
    };
  };
}
