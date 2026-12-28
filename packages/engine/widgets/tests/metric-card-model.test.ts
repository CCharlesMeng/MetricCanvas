import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { loadServerComponent } from './server-component';
import type { MetricCardProps, MetricCardRow } from '@metriccanvas/page/internal';
import type { MetricDataSlots } from '../src/shared/component-data';
import {
  formatMetricFieldText,
  isFieldLoading,
  resolveMetricChangeDisplay,
  resolveMetricProgress,
  resolveMetricValueDisplay,
  resolveRowDefinitionCode,
  resolveRowStaticDefinition,
} from '../src/components/metric-card/metric-card-model';

const sampleData: MetricDataSlots = {
  main: {
    sourceStatus: 'ready',
    fields: {
      revenue: {
        type: 'number',
        role: 'measure',
        metricCode: 'REV_001',
        defaultFormat: 'number-0',
      },
      yoy: { type: 'number', role: 'measure', defaultFormat: 'number-1-signed' },
      rate: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
      label: { type: 'string', role: 'dimension' },
    },
    snapshot: { status: 'ready', rows: [{ revenue: 1280, yoy: 12.5, rate: 0.785, label: '华东' }] },
  },
  compare: {
    sourceStatus: 'loading',
    fields: {
      delta: { type: 'number', role: 'measure', defaultFormat: 'number-1-signed' },
    },
    snapshot: { status: 'ready', rows: [{ delta: -3.2 }] },
  },
};

describe('metric-card-model pure helpers', (): void => {
  it('detects per-slot loading state accurately', (): void => {
    expect(isFieldLoading('revenue', sampleData, false)).toBe(false);
    expect(isFieldLoading('revenue', sampleData, true)).toBe(false);
    expect(isFieldLoading({ data: 'compare', field: 'delta' }, sampleData, true)).toBe(true);
    expect(isFieldLoading({ data: 'target', field: 'goal' }, sampleData, true)).toBe(true);
  });

  it('resolves measure definition code only when row definition tip is enabled', (): void => {
    const row: MetricCardRow = { label: '营收', valueField: 'revenue', showDefinition: true };
    expect(resolveRowDefinitionCode(row, sampleData, true)).toBe('REV_001');
    expect(resolveRowDefinitionCode(row, sampleData, false)).toBeUndefined();
    expect(resolveRowDefinitionCode({ ...row, label: '   ' }, sampleData, true)).toBeUndefined();
    expect(
      resolveRowDefinitionCode(
        { label: '区域', valueField: 'label', showDefinition: true },
        sampleData,
        true,
      ),
    ).toBeUndefined();
  });

  it('resolves static row definition only when enabled with non-blank label and text', (): void => {
    const row: MetricCardRow = {
      label: '营收',
      valueField: 'revenue',
      definition: '不含税收入\n按月汇总',
    };
    expect(resolveRowStaticDefinition(row, true)).toBe('不含税收入\n按月汇总');
    expect(resolveRowStaticDefinition(row, false)).toBeUndefined();
    expect(resolveRowStaticDefinition({ ...row, label: '   ' }, true)).toBeUndefined();
    expect(resolveRowStaticDefinition({ ...row, definition: '   ' }, true)).toBeUndefined();
  });

  it('formats primary values, units, and explicit color rules', (): void => {
    const row: MetricCardRow = {
      label: '营收',
      valueField: 'revenue',
      unit: '万元',
      colorRule: { mode: 'sign', positive: 'green', negative: 'red' },
    };
    const display = resolveMetricValueDisplay(row, sampleData, false);
    expect(display.pending).toBe(false);
    expect(display.text).toBe('1,280');
    expect(display.unit).toBe('万元');
    expect(display.colorStyle).toBeDefined();
    expect(formatMetricFieldText('revenue', sampleData, '万元')).toBe('1,280');
  });

  it('resolves change polarity, trend arrow visibility, and percent suppression', (): void => {
    const signedChange = resolveMetricChangeDisplay(
      { label: '同比', field: 'yoy', unit: '天' },
      sampleData,
      false,
      true,
    );
    expect(signedChange.direction).toBe('positive');
    expect(signedChange.showTrendArrow).toBe(true);
    expect(signedChange.unit).toBe('天');

    const percentChange = resolveMetricChangeDisplay(
      { label: '占比', field: 'rate', tone: 'positive' },
      sampleData,
      false,
      true,
    );
    expect(percentChange.showTrendArrow).toBe(false);
  });

  it('resolves progress ring display with default label fallback', (): void => {
    expect(resolveMetricProgress(undefined, sampleData, false)).toBeUndefined();
    const progress = resolveMetricProgress(
      { valueField: { data: 'main', field: 'rate', format: 'percent-1' }, ringPercent: 78.5 },
      sampleData,
      false,
    );
    expect(progress).toEqual({
      loading: false,
      value: 0.785,
      missingText: undefined,
      format: 'percent-1',
      ringPercent: 78.5,
      label: '完成率',
    });
  });
});

describe('MetricCard SSR variants and CSS injection', (): void => {
  it('renders every layout variant with expected root classes and injected styles', async (): Promise<void> => {
    const MetricCard = await loadServerComponent('./components/metric-card/MetricCard.svelte');
    const variants: Array<{ variant: MetricCardProps['variant']; expectedClass: string }> = [
      { variant: undefined, expectedClass: 'metric-card' },
      { variant: 'summary', expectedClass: 'summary' },
      { variant: 'activityProgress', expectedClass: 'activity-progress' },
      { variant: 'primaryDetail', expectedClass: 'primary-detail' },
      { variant: 'compactSummary', expectedClass: 'compact-summary' },
      { variant: 'dualSummary', expectedClass: 'dual-summary' },
      { variant: 'compactStrip', expectedClass: 'compact-strip' },
      { variant: 'compactStack', expectedClass: 'compact-stack' },
    ];

    for (const { variant, expectedClass } of variants) {
      const rendered = render(MetricCard, {
        props: {
          data: sampleData,
          props: {
            variant,
            title: '核心指标',
            secondaryTitle: '明细指标',
            showTrendArrows: true,
            rows: [
              {
                label: '营收',
                valueField: 'revenue',
                unit: '万元',
                changes: [{ label: '同比', field: 'yoy' }],
              },
            ],
            secondaryRows: [{ label: '区域', valueField: 'label' }],
            progress:
              variant === 'activityProgress' ? { valueField: 'rate', label: '达成率' } : undefined,
          } satisfies MetricCardProps,
        },
      });
      expect(rendered.body, `variant=${variant ?? 'default'}`).toContain(expectedClass);
      expect(rendered.body, `variant=${variant ?? 'default'}`).toContain('1,280');
      expect(rendered.body, `variant=${variant ?? 'default'}`).toContain('万元');
      expect(rendered.head, `variant=${variant ?? 'default'} CSS head`).toMatch(/<style\b[^>]*>/);
    }
  });

  it('renders filterTable and combined selectTab+filterTable row actions as clickable buttons and disables when onaction is omitted', async (): Promise<void> => {
    const MetricCard = await loadServerComponent('./components/metric-card/MetricCard.svelte');
    const filterAction: NonNullable<MetricCardRow['action']> = {
      on: 'click',
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['商务'] },
    };
    const combinedAction: NonNullable<MetricCardRow['action']> = {
      on: 'click',
      selectTab: { componentId: 'detail-tabs', tabId: 'detail' },
      filterTable: { componentId: 'detail-table', field: 'bizType', values: ['合同'] },
    };
    const props: MetricCardProps = {
      variant: 'primaryDetail',
      title: '核心指标',
      secondaryTitle: '分项指标',
      rows: [{ label: '商务', valueField: 'revenue', unit: '万元', action: filterAction }],
      secondaryRows: [{ label: '合同', valueField: 'label', action: combinedAction }],
    };

    const interactive = render(MetricCard, {
      props: { data: sampleData, props, onaction: (): void => {} },
    });
    const actionButtons =
      interactive.body.match(/<button\b[^>]*data-metric-row-action[^>]*>/g) ?? [];
    expect(actionButtons).toHaveLength(2);
    expect(interactive.body).toContain('aria-label="商务 1,280"');
    expect(interactive.body).toContain('aria-label="合同 华东"');

    const staticExport = render(MetricCard, {
      props: { data: sampleData, props },
    });
    expect(staticExport.body).not.toContain('data-metric-row-action');
    expect(staticExport.body).not.toContain('<button');

    const rowsSource = readFileSync(
      new URL('../src/components/metric-card/MetricCardRows.svelte', import.meta.url),
      'utf8',
    );
    const compiledClient = compile(rowsSource, {
      filename: 'MetricCardRows.svelte',
      generate: 'client',
    });
    expect(compiledClient.js.code).toContain('onaction');
  });

  it('renders non-null change actions as clickable buttons and suppresses clicks for null, loading, or static export', async (): Promise<void> => {
    const MetricCard = await loadServerComponent('./components/metric-card/MetricCard.svelte');
    const changeAction: NonNullable<MetricCardRow['action']> = {
      on: 'click',
      selectTab: { componentId: 'norms-detail-tabs', tabId: 'decision-valid' },
      filterTable: { componentId: 'decision-valid-table', field: 'biz-type', values: ['商务'] },
    };
    const data: MetricDataSlots = {
      main: {
        fields: {
          rate: { type: 'number', role: 'measure', defaultFormat: 'percent-1' },
          numerator: { type: 'number', role: 'measure' },
          missingCount: { type: 'number', role: 'measure' },
        },
        snapshot: { status: 'ready', rows: [{ rate: 80, numerator: 12, missingCount: null }] },
      },
    };
    const props: MetricCardProps = {
      variant: 'compactStrip',
      rows: [
        {
          label: '商务决策意见有效占比',
          valueField: 'rate',
          changes: [
            {
              label: '有效商务决策次数',
              field: 'numerator',
              tone: 'neutral',
              action: changeAction,
            },
            {
              label: '有效商务决策意见分母',
              field: 'missingCount',
              tone: 'neutral',
              action: changeAction,
            },
          ],
        },
      ],
    };

    const interactive = render(MetricCard, { props: { data, props, onaction: (): void => {} } });
    const changeButtons =
      interactive.body.match(/<button\b[^>]*data-metric-change-action[^>]*>/g) ?? [];
    expect(changeButtons).toHaveLength(1);
    expect(interactive.body).toContain('aria-label="有效商务决策次数 12"');
    expect(interactive.body).not.toContain('aria-label="有效商务决策意见分母');

    const loadingRender = render(MetricCard, {
      props: { data, props, loading: true, onaction: (): void => {} },
    });
    expect(loadingRender.body).not.toContain('data-metric-change-action');

    const staticExport = render(MetricCard, { props: { data, props } });
    expect(staticExport.body).not.toContain('data-metric-change-action');
    expect(staticExport.body).not.toContain('<button');
  });

  it('guards metric card panels against glued changes, fixed-height clipping, and rigid nowrap overflow', (): void => {
    const metricCardCss = readFileSync(
      new URL('../src/components/metric-card/MetricCard.svelte', import.meta.url),
      'utf8',
    );
    const summaryCss = readFileSync(
      new URL('../src/components/metric-card/MetricCardSummary.svelte', import.meta.url),
      'utf8',
    );
    const primaryDetailCss = readFileSync(
      new URL('../src/components/metric-card/MetricCardPrimaryDetail.svelte', import.meta.url),
      'utf8',
    );

    expect(metricCardCss).toMatch(
      /\.metric-panel :global\(\.changes\)\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/s,
    );
    expect(metricCardCss).toMatch(
      /\.metric-panel :global\(\.change\)\s*\{[^}]*flex-wrap:\s*wrap;/s,
    );
    expect(metricCardCss).toMatch(
      /\.compact-strip \.metric-panel :global\(\.row-label\)\s*\{[^}]*white-space:\s*normal;/s,
    );
    expect(metricCardCss).toContain('padding: var(--mc-metric-panel-padding, 10px 7px);');
    expect(summaryCss).toMatch(
      /\.summary :global\(\.metric-row\)\s*\{[^}]*min-height:\s*100px;[^}]*height:\s*auto;/s,
    );
    expect(primaryDetailCss).toMatch(
      /\.primary-detail > \.metric-content :global\(\.change\)\s*\{[^}]*flex-wrap:\s*wrap;/s,
    );
  });

  it('defaults omitted numeric format to number-2 while keeping integers, strings, and explicit number intact', (): void => {
    const data: MetricDataSlots = {
      main: {
        fields: {
          decimal: { type: 'number', role: 'measure', label: '未配格式小数' },
          integer: { type: 'number', role: 'measure', label: '整数次数' },
          rawText: { type: 'string', role: 'dimension', label: '编码' },
          amountCny: { type: 'money', role: 'measure', currency: 'CNY', label: '金额' },
        },
        snapshot: {
          status: 'ready',
          rows: [{ decimal: 12345.6789, integer: 1200, rawText: '001234', amountCny: 256000000 }],
        },
      },
    };
    expect(
      resolveMetricValueDisplay({ label: '默认两位', valueField: 'decimal' }, data, false).text,
    ).toBe('12,345.68');
    expect(
      resolveMetricValueDisplay(
        { label: '显式原精度', valueField: { data: 'main', field: 'decimal', format: 'number' } },
        data,
        false,
      ).text,
    ).toBe('12,345.6789');
    expect(
      resolveMetricValueDisplay({ label: '整数去尾零', valueField: 'integer' }, data, false).text,
    ).toBe('1,200');
    expect(
      resolveMetricValueDisplay({ label: '文本原样', valueField: 'rawText' }, data, false).text,
    ).toBe('001234');
    expect(
      resolveMetricValueDisplay({ label: '人民币自适应', valueField: 'amountCny' }, data, false)
        .text,
    ).toBe('2.56亿');
    expect(
      resolveMetricChangeDisplay({ label: '变化量', field: 'decimal' }, data, false).text,
    ).toBe('12,345.68');
  });
});
