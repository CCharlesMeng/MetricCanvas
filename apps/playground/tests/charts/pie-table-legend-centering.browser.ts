import type { ChartHost } from '../echart-helper';
import { expect, test, type Locator } from '@playwright/test';
import { requiredBox, requireFixture } from '../fixture-values';

type PieGeometry = {
  diameter: number;
  thickness: number;
  stacked: boolean;
  centered: boolean;
  gap: number;
  slice: { x: number; y: number };
} | null;

async function measurePie(chart: Locator, position: 'left' | 'right'): Promise<PieGeometry> {
  return chart.evaluate((card, legendPosition): PieGeometry => {
    const plot = card.querySelector<HTMLElement>('[_echarts_instance_]');
    if (!plot) {
      throw Error('缺少图表容器');
    }
    const legendElement = card.querySelector<HTMLElement>('.pie-legend');
    if (!legendElement) {
      throw Error('缺少图例');
    }
    const legend = legendElement.getBoundingClientRect();
    const instance = (plot as unknown as ChartHost<unknown, SectorReader>)[
      Symbol.for('metriccanvas.echartInstance')
    ];
    const sector = instance?.getModel().getSeriesByIndex(0).getData().getItemLayout(0);
    // ECharts updates the layout model before the painted sectors finish resizing.
    if (!sector || !instance.getZr().animation.isFinished()) {
      return null;
    }

    const frame = card.getBoundingClientRect();
    const plotBox = plot.getBoundingClientRect();
    const centerX = plotBox.left + sector.cx;
    const centerY = plotBox.top + sector.cy;
    const stacked = legend.top >= plotBox.bottom - 1;
    const visibleLeft = Math.min(centerX - sector.r, legend.left);
    const visibleRight = Math.max(centerX + sector.r, legend.right);
    const cardCenter = frame.left + (frame.width / 2);
    const centered = stacked
      ? Math.abs(centerX - cardCenter) < 1 &&
        Math.abs(legend.left + (legend.width / 2) - cardCenter) < 1
      : Math.abs(((visibleLeft + visibleRight) / 2) - cardCenter) < 1;
    let gap: number;
    if (stacked) {
      gap = legend.top - (centerY + sector.r);
    } else if (legendPosition === 'right') {
      gap = legend.left - (centerX + sector.r);
    } else {
      gap = centerX - sector.r - legend.right;
    }
    const angle = (sector.startAngle + sector.endAngle) / 2;
    const sliceRadius = (sector.r + sector.r0) / 2;
    return {
      diameter: sector.r * 2,
      thickness: sector.r - sector.r0,
      stacked,
      centered,
      gap: Math.round(gap),
      slice: {
        x: centerX + (Math.cos(angle) * sliceRadius),
        y: centerY + (Math.sin(angle) * sliceRadius),
      },
    };
  }, position);
}

async function expectCentered(
  chart: Locator,
  position: 'left' | 'right',
  stacked: boolean,
  gap: number,
): Promise<void> {
  await expect(chart.locator('[_echarts_instance_]')).toBeVisible({ timeout: 15000 });
  await expect
    .poll((): Promise<PieGeometry> => measurePie(chart, position))
    .toMatchObject({ stacked, centered: true, gap });
}

test('centers the visible ring and legend with either side and stacks on narrow cards', async ({
  page,
}): Promise<void> => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/pages/charts-presentation-and-series?section=centered-pair,left#centered-pair');
  const right = page.locator('[data-component="centered-pair/execution-distribution"] .pie-chart');
  const left = page.locator('[data-component="left/left-pie"] .pie-chart');
  await expectCentered(right, 'right', false, 56);
  await expectCentered(left, 'left', false, 16);
  expect(await measurePie(right, 'right')).toMatchObject({ diameter: 128, thickness: 12 });
  const bar = page.locator(
    '[data-component="centered-pair/execution-by-interval"] [_echarts_instance_]',
  );
  await expect(bar).toBeVisible();
  const barBox = requiredBox(await bar.boundingBox());
  const ringBox = requiredBox(await right.boundingBox());
  expect(barBox.x).toBeGreaterThanOrEqual(ringBox.x + ringBox.width);
  expect(barBox.y).toBeLessThan(ringBox.y + ringBox.height);
  expect(barBox.y + barBox.height).toBeGreaterThan(ringBox.y);

  await page.setViewportSize({ width: 960, height: 900 });
  await expectCentered(right, 'right', false, 56);
  expect(await measurePie(right, 'right')).toMatchObject({ diameter: 128, thickness: 12 });

  await page.setViewportSize({ width: 470, height: 900 });
  await expectCentered(right, 'right', true, 16);
  await expectCentered(left, 'left', true, 16);

  await page.setViewportSize({ width: 1440, height: 900 });
  await expectCentered(right, 'right', false, 56);
  await right.scrollIntoViewIfNeeded();
  const { slice } = requireFixture(await measurePie(right, 'right'), '饼图布局');
  await page.mouse.click(slice.x, slice.y);
  await expect(page.getByRole('dialog')).toContainText('0–25%');
});

interface SectorReader {
  getModel: () => {
    getSeriesByIndex: (index: number) => {
      getData: () => {
        getItemLayout: (index: number) => {
          cx: number;
          cy: number;
          r: number;
          r0: number;
          startAngle: number;
          endAngle: number;
        };
      };
    };
  };
  getZr: () => { animation: { isFinished: () => boolean } };
}
