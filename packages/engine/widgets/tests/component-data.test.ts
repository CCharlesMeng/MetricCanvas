import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { Component } from 'svelte';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { setRowCellFallbacks, type Row } from '@metriccanvas/page/internal';
import type { MainDataSlots, MetricDataSlots } from '../src/shared/component-data';
import { fieldLabel, fieldValue, resolveField } from '../src/shared/component-data';
import { formatRowFieldValue } from '../src/shared/formatting/field-presentation';
import { barOption } from '../src/components/bar-chart/options';
import { categoryBreakdownView } from '../src/components/category-breakdown/rows';
import { lineOption } from '../src/components/line-chart/options';
import { mapOption } from '../src/components/map-chart/options';
import { pieOption } from '../src/components/pie-chart/options';
import { pieLegendData } from '../src/components/pie-chart/presentation';
import { buildRankingDetailRows } from '../src/components/ranking-detail-card/rows';

const require = createRequire(import.meta.url);
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

async function loadServerComponent(
  relativeEntry: string,
): Promise<Component<Record<string, unknown>>> {
  const bundled = await build({
    stdin: {
      resolveDir: srcDir,
      contents: `export { default } from '${relativeEntry}';`,
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    conditions: ['svelte'],
    external: ['svelte', 'svelte/*'],
    plugins: [
      {
        name: 'svelte-server',
        setup(plugin): void {
          plugin.onResolve(
            { filter: /\.svg\?inline$/ },
            (args): { path: string; namespace: string } => ({
              path: args.path,
              namespace: 'svg-inline',
            }),
          );
          plugin.onLoad(
            { filter: /.*/, namespace: 'svg-inline' },
            (): { contents: string; loader: 'js' } => ({
              contents: 'export default "data:image/svg+xml,";',
              loader: 'js',
            }),
          );
          plugin.onLoad({ filter: /\.svelte$/ }, (args): { contents: string; loader: 'js' } => ({
            contents: compile(readFileSync(args.path, 'utf8'), {
              generate: 'server',
              filename: args.path,
            }).js.code,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const code = bundled.outputFiles[0].text.replace(
    /(['"])(svelte(?:\/[^'"]+)?)\1/g,
    (_match, _quote: string, specifier: string): string =>
      JSON.stringify(pathToFileURL(require.resolve(specifier)).href),
  );
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`,
  )) as { default: Component<Record<string, unknown>> };
  return mod.default;
}

const data: MetricDataSlots = {
  main: {
    snapshot: {
      status: 'ready',
      rows: [{ actual: 120, reason: '下降<data>-12345.67</data>' }],
    },
    fields: {
      actual: {
        type: 'number',
        role: 'measure',
        label: '实际值',
        defaultFormat: 'number-grouped',
      },
      reason: {
        type: 'semanticHtml',
        role: 'detail',
        label: '变动原因',
      },
    },
  },
  compare: {
    snapshot: { status: 'ready', rows: [{ target: 100 }] },
    fields: {
      target: {
        type: 'number',
        role: 'measure',
        label: '目标值',
        defaultFormat: 'number',
      },
    },
  },
};

describe('component named data slots', (): void => {
  it('字符串绑定固定解析到 main 槽', (): void => {
    expect(resolveField('actual', data)).toMatchObject({
      data: 'main',
      field: 'actual',
    });
    expect(fieldValue('actual', data)).toBe(120);
    expect(fieldLabel('actual', data)).toBe('实际值');
  });

  it('显式字段绑定从指定命名槽读取值和字段契约', (): void => {
    const binding = { data: 'compare', field: 'target' };

    expect(fieldValue(binding, data)).toBe(100);
    expect(fieldLabel(binding, data)).toBe('目标值');
    expect(resolveField(binding, data).format).toBe('number');
  });

  it('组件字段绑定格式优先于字段默认展示建议', (): void => {
    const binding = {
      data: 'main',
      field: 'actual',
      format: 'compact-wan-1' as const,
    };

    expect(resolveField(binding, data).format).toBe('compact-wan-1');
    expect(resolveField('actual', data).format).toBe('number-grouped');
  });

  it('detail 字符串简写不继承格式，对象绑定保留显式格式', (): void => {
    expect(resolveField('reason', data)).toMatchObject({
      data: 'main',
      field: 'reason',
      format: undefined,
    });
    expect(
      resolveField({ data: 'main', field: 'reason', format: 'cny-adaptive' }, data),
    ).toMatchObject({
      data: 'main',
      field: 'reason',
      format: 'cny-adaptive',
    });
  });

  it('标量字段绑定按稳定页面字段显式匹配长表行', (): void => {
    const longTable: MetricDataSlots = {
      main: {
        snapshot: {
          status: 'ready',
          rows: [
            { 'customer-level': '卓越NA', 'na-customer-count': 15 },
            { 'customer-level': '战略NA', 'na-customer-count': 12 },
          ],
        },
        fields: {
          'customer-level': { type: 'string', role: 'dimension' },
          'na-customer-count': { type: 'number', role: 'measure' },
        },
      },
    };

    expect(
      fieldValue(
        {
          data: 'main',
          field: 'na-customer-count',
          match: { field: 'customer-level', equals: '战略NA' },
        },
        longTable,
      ),
    ).toBe(12);
  });
});

describe('cellFallbacks 非表格组件消费一致性', (): void => {
  function degradedDateSlots(): MainDataSlots {
    const row: Row = { period: null, amount: 42, badge: null, note: null };
    setRowCellFallbacks(row, {
      period: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
      badge: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
      note: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
    });
    return {
      main: {
        snapshot: {
          status: 'ready',
          rows: [row],
          cellFallbacks: {
            0: {
              period: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
              badge: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
              note: { raw: '2026-04', reason: 'TYPE_MISMATCH' },
            },
          },
        },
        fields: {
          period: { type: 'date', role: 'dimension', label: '月份', defaultFormat: 'date' },
          amount: { type: 'number', role: 'measure', label: '金额' },
          badge: { type: 'date', role: 'dimension', label: '标签', defaultFormat: 'date' },
          note: { type: 'date', role: 'dimension', label: '说明', defaultFormat: 'date' },
        },
      },
    };
  }

  it('formatRowFieldValue 优先读取标量降级原文并支持字典映射与缺失回退', (): void => {
    const slots = degradedDateSlots();
    const field = resolveField('period', slots);
    expect(formatRowFieldValue(slots.main.snapshot.rows[0], field)).toBe('2026-04');
    expect(formatRowFieldValue({ period: null }, field)).toBe('—');
    expect(
      formatRowFieldValue(
        slots.main.snapshot.rows[0],
        { ...field, format: { type: 'dictionary', id: 'months' } },
        { displayDictionaries: { months: { '2026-04': '2026年4月' } } },
      ),
    ).toBe('2026年4月');
  });

  it('LineChart / BarChart / PieChart / RankingDetailCard / CategoryBreakdown / MapChart 消费 cellFallbacks 返回原文 2026-04', (): void => {
    const slots = degradedDateSlots();

    const line = lineOption(slots, { xField: 'period', series: [{ field: 'amount' }] });
    expect((line.xAxis as { data: string[] }).data).toEqual(['2026-04']);

    const bar = barOption(slots, { categoryField: 'period', series: [{ field: 'amount' }] });
    expect((bar.xAxis as { data: string[] }).data).toEqual(['2026-04']);

    const mixed = barOption(slots, {
      categoryField: 'period',
      series: [{ field: 'amount', kind: 'bar', axis: 'primary' }],
    });
    expect((mixed.xAxis as { data: string[] }).data).toEqual(['2026-04']);

    const pie = pieOption(slots, { categoryField: 'period', valueField: 'amount' });
    expect((pie.series as Array<{ data: Array<{ name: string }> }>)[0].data[0].name).toBe(
      '2026-04',
    );
    const pieLegend = pieLegendData(slots, {
      categoryField: 'period',
      valueField: 'amount',
      legend: { type: 'table', columns: [{ label: '金额', field: 'amount' }] },
    });
    expect(categoryBreakdownView(pieLegend.data, pieLegend.props).rows[0].category).toBe('2026-04');

    const detail = buildRankingDetailRows(slots, {
      nameField: 'period',
      valueField: 'amount',
      badgeFields: ['badge'],
      descriptionField: 'note',
    });
    expect(detail[0]).toMatchObject({
      name: '2026-04',
      badges: ['2026-04'],
      description: '2026-04',
    });

    const breakdown = categoryBreakdownView(slots, {
      categoryField: 'period',
      columns: [{ label: '金额', field: 'amount' }],
    });
    expect(breakdown.rows[0].category).toBe('2026-04');

    const map = mapOption(
      slots,
      { map: 'china', nameField: 'period', valueField: 'amount' },
      new Map(),
    );
    expect((map.series as Array<{ data: Array<{ name: string }> }>)[0].data[0].name).toBe(
      '2026-04',
    );
  });

  it('RankingCard / KeyValuePanel / FieldText 渲染携带 cellFallbacks 的行时展示原文 2026-04 而非 —', async (): Promise<void> => {
    const slots = degradedDateSlots();
    const RankingCard = await loadServerComponent('./components/ranking-card/RankingCard.svelte');
    const KeyValuePanel = await loadServerComponent(
      './components/key-value-panel/KeyValuePanel.svelte',
    );
    const FieldText = await loadServerComponent('./components/field-text/FieldText.svelte');

    const rankingHtml = render(RankingCard, {
      props: { data: slots, props: { nameField: 'period', valueField: 'amount' } },
    }).body;
    expect(rankingHtml).toContain('2026-04');
    expect(rankingHtml).not.toContain('>—<');

    const kvHtml = render(KeyValuePanel, {
      props: { data: slots, props: { items: [{ label: '月份', field: 'period' }] } },
    }).body;
    expect(kvHtml).toContain('2026-04');
    expect(kvHtml).not.toContain('—');

    const textHtml = render(FieldText, {
      props: { data: slots, props: { field: 'period' } },
    }).body;
    expect(textHtml).toContain('2026-04');
    expect(textHtml).not.toContain('—');
  });
});
