import { describe, expect, it } from 'vitest';
import { normalizeAuthoringPage } from '../metriccanvas-authoring/core/page/authoring-tolerance';
import { applyChartPatch } from '../metriccanvas-authoring/core/page/chart-patch';
import {
  CORE_GOVERNANCE_SELF_TESTS,
  runCoreGovernanceOperation,
} from '../metriccanvas-authoring/core/page/core-governance';
import { evaluateTurnPolicy } from '../metriccanvas-authoring/core/page/turn-policy';
import { canonicalizeJson, versionPolicy } from '../packages/page/src/index';

function makeBasePage(): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'chart-test-page',
    layout: 'dashboard',
    filters: [
      {
        id: 'region-filter',
        type: 'dimension',
        dimension: 'region',
        label: '区域',
        options: [
          { value: '华东', label: '华东' },
          { value: '华南', label: '华南' },
        ],
      },
    ],
    dataSources: {
      sales: {
        fields: {
          month: { type: 'string', role: 'dimension', label: '月份' },
          revenue: { type: 'number', role: 'measure', label: '收入', unit: '万元' },
          rate: { type: 'number', role: 'measure', label: '增长率', unit: '%' },
        },
        source: {
          type: 'inline',
          rows: [
            { month: '2026-07', revenue: 120, rate: 24 },
            { month: '2026-08', revenue: 150, rate: 30 },
          ],
        },
      },
      share: {
        fields: {
          region: { type: 'string', role: 'dimension', label: '区域' },
          amount: { type: 'number', role: 'measure', label: '金额', unit: '万元' },
        },
        source: {
          type: 'inline',
          rows: [
            { region: '华东', amount: 80 },
            { region: '华南', amount: 60 },
          ],
        },
      },
    },
    sections: [
      {
        id: 'sec-charts',
        components: [
          {
            id: 'bar-main',
            type: 'barChart',
            layout: { span: 6 },
            data: { main: 'sales' },
            props: {
              title: '月度收入',
              categoryField: 'month',
              series: [
                { field: 'revenue', label: '收入' },
                { field: 'rate', label: '增长率' },
              ],
            },
          },
          {
            id: 'line-main',
            type: 'lineChart',
            layout: { span: 6 },
            data: { main: 'sales' },
            props: {
              title: '趋势折线',
              xField: 'month',
              series: [
                { field: 'revenue', label: '收入' },
                { field: 'rate', label: '增长率' },
              ],
            },
          },
          {
            id: 'pie-main',
            type: 'pieChart',
            layout: { span: 6 },
            data: { main: 'share' },
            props: {
              title: '区域占比',
              categoryField: 'region',
              valueField: 'amount',
            },
          },
          {
            id: 'tbl-sibling',
            type: 'table',
            layout: { span: 6 },
            data: { main: 'share' },
            props: {
              columns: [
                { field: 'region', title: '区域' },
                { field: 'amount', title: '金额' },
              ],
            },
          },
        ],
      },
    ],
  };
}

function getComponent(doc: Record<string, unknown>, id: string): Record<string, unknown> {
  const sections = doc.sections as Array<{ components: Array<Record<string, unknown>> }>;
  const found = sections[0].components.find((comp): boolean => comp.id === id);
  if (!found) {
    throw new Error(`Component not found: ${id}`);
  }
  return found;
}

describe('page.normalize Chart tolerance', (): void => {
  it('normalizes barChart xField -> categoryField and lineChart categoryField -> xField', (): void => {
    const doc = makeBasePage();
    const barProps = getComponent(doc, 'bar-main').props as Record<string, unknown>;
    delete barProps.categoryField;
    barProps.xField = 'month';

    const lineProps = getComponent(doc, 'line-main').props as Record<string, unknown>;
    delete lineProps.xField;
    lineProps.categoryField = 'month';

    const receipt = normalizeAuthoringPage(doc);
    expect(receipt.status).toBe('ok');
    expect(receipt.data.errors).toEqual([]);
    const normalizedBarProps = getComponent(receipt.data.document, 'bar-main').props as Record<string, unknown>;
    const normalizedLineProps = getComponent(receipt.data.document, 'line-main').props as Record<string, unknown>;
    expect(normalizedBarProps.categoryField).toBe('month');
    expect(normalizedBarProps.xField).toBeUndefined();
    expect(normalizedLineProps.xField).toBe('month');
    expect(normalizedLineProps.categoryField).toBeUndefined();
    const codes = receipt.data.adjustments.map((item): string => item.code);
    expect(codes.filter((code): boolean => code === 'CHART_AXIS_FIELD_NORMALIZED')).toHaveLength(2);
  });

  it('lifts echartsOption.title when props.title is absent and strips it when props.title exists', (): void => {
    const doc = makeBasePage();
    const barProps = getComponent(doc, 'bar-main').props as Record<string, unknown>;
    delete barProps.title;
    barProps.echartsOption = { title: { text: '自动提升标题' }, toolbox: { show: true } };

    const lineProps = getComponent(doc, 'line-main').props as Record<string, unknown>;
    lineProps.echartsOption = { title: { text: '重复标题' }, color: ['#1d4ed8'] };

    const receipt = normalizeAuthoringPage(doc);
    expect(receipt.status).toBe('ok');
    const outBarProps = getComponent(receipt.data.document, 'bar-main').props as Record<string, unknown>;
    const outLineProps = getComponent(receipt.data.document, 'line-main').props as Record<string, unknown>;
    expect(outBarProps.title).toBe('自动提升标题');
    expect(outBarProps.echartsOption).toBeUndefined();
    expect(outLineProps.title).toBe('趋势折线');
    expect(outLineProps.echartsOption).toEqual({ color: ['#1d4ed8'] });

    const codes = receipt.data.adjustments.map((item): string => item.code);
    expect(codes).toContain('CHART_OPTION_TITLE_LIFTED');
    expect(codes).toContain('CHART_OPTION_NOISE_STRIPPED');
    expect(codes).toContain('CHART_OPTION_TITLE_STRIPPED');
  });

  it('wraps single-object series, strips protected keys & silent, lifts stack, and adds legend grid margin', (): void => {
    const doc = makeBasePage();
    const barProps = getComponent(doc, 'bar-main').props as Record<string, unknown>;
    barProps.series = [{ field: 'revenue', label: '收入' }];
    barProps.echartsOption = {
      legend: { bottom: 0 },
      series: {
        id: 's0',
        name: '收入',
        type: 'bar',
        stack: 'total',
        silent: true,
        barWidth: 20,
      },
    };

    const receipt = normalizeAuthoringPage(doc);
    expect(receipt.status).toBe('ok');
    expect(receipt.data.errors).toEqual([]);
    const outBarProps = getComponent(receipt.data.document, 'bar-main').props as Record<string, unknown>;
    expect(outBarProps.stacked).toBe(true);
    expect(outBarProps.echartsOption).toEqual({
      legend: { bottom: 0 },
      grid: { bottom: 44, containLabel: true },
      series: [{ barWidth: 20 }],
    });

    const codes = receipt.data.adjustments.map((item): string => item.code);
    expect(codes).toContain('CHART_OPTION_SERIES_WRAPPED');
    expect(codes).toContain('CHART_OPTION_PROTECTED_KEY_STRIPPED');
    expect(codes).toContain('CHART_OPTION_STACK_LIFTED');
    expect(codes).toContain('CHART_OPTION_NOISE_STRIPPED');
    expect(codes).toContain('CHART_LEGEND_GRID_MARGIN_DEFAULTED');
  });

  it('strips cartesian keys on pieChart and wraps pieChart single-object series', (): void => {
    const doc = makeBasePage();
    const pieProps = getComponent(doc, 'pie-main').props as Record<string, unknown>;
    pieProps.echartsOption = {
      grid: { bottom: 40 },
      xAxis: { show: false },
      yAxis: { show: false },
      legend: { bottom: 0 },
      series: { type: 'pie', radius: ['45%', '70%'] },
    };

    const receipt = normalizeAuthoringPage(doc);
    expect(receipt.status).toBe('ok');
    expect(receipt.data.errors).toEqual([]);
    const outPieProps = getComponent(receipt.data.document, 'pie-main').props as Record<string, unknown>;
    expect(outPieProps.echartsOption).toEqual({
      legend: { bottom: 0 },
      series: [{ radius: ['45%', '70%'] }],
    });
    const codes = receipt.data.adjustments.map((item): string => item.code);
    expect(codes.filter((code): boolean => code === 'PIE_OPTION_CARTESIAN_KEY_STRIPPED')).toHaveLength(3);
    expect(codes).toContain('CHART_OPTION_SERIES_WRAPPED');
    expect(codes).not.toContain('CHART_LEGEND_GRID_MARGIN_DEFAULTED');
  });
});

describe('chart.patch deterministic chart sugar', (): void => {
  it('patches layout/legend/palette on barChart without mutating input or unrelated nodes', (): void => {
    const doc = makeBasePage();
    const snapshotBefore = canonicalizeJson(doc);

    const receipt = applyChartPatch({
      document: doc,
      componentId: 'bar-main',
      patch: {
        title: '调整后月度收入',
        stacked: true,
        rounded: true,
        showValueLabels: true,
        palette: ['#2563eb', '#10b981'],
        legend: { show: true, position: 'bottom' },
      },
    });

    expect(canonicalizeJson(doc)).toBe(snapshotBefore);
    expect(receipt.status).toBe('ok');
    expect(receipt.data.ok).toBe(true);
    const outDoc = receipt.data.document as Record<string, unknown>;

    // Zero side-effects on sibling components, filters, and dataSources
    expect(canonicalizeJson(outDoc.dataSources)).toBe(canonicalizeJson(doc.dataSources));
    expect(canonicalizeJson(outDoc.filters)).toBe(canonicalizeJson(doc.filters));
    expect(canonicalizeJson(getComponent(outDoc, 'tbl-sibling'))).toBe(
      canonicalizeJson(getComponent(doc, 'tbl-sibling')),
    );
    expect(canonicalizeJson(getComponent(outDoc, 'pie-main'))).toBe(
      canonicalizeJson(getComponent(doc, 'pie-main')),
    );

    const barProps = getComponent(outDoc, 'bar-main').props as Record<string, unknown>;
    expect(barProps.title).toBe('调整后月度收入');
    expect(barProps.stacked).toBe(true);
    expect(barProps.rounded).toBe(true);
    expect(barProps.showValueLabels).toBe(true);
    expect(barProps.echartsOption).toEqual({
      color: ['#2563eb', '#10b981'],
      legend: { show: true, bottom: 0, left: 'center', orient: 'horizontal' },
      grid: { bottom: 44, containLabel: true },
    });
  });

  it('routes xAxis categoryLabels and yAxis hide/dual-axis indexing correctly', (): void => {
    const doc = makeBasePage();
    const lineRes = applyChartPatch({
      document: doc,
      componentId: 'line-main',
      patch: {
        smooth: true,
        areaGradient: true,
        showPointLabels: true,
        xAxis: { labelMode: 'rotate', labelRotate: 45, name: '月份' },
        yAxis: { hide: true, min: 0, max: 200, splitNumber: 4 },
      },
    });
    expect(lineRes.status).toBe('ok');
    const lineProps = getComponent(lineRes.data.document as Record<string, unknown>, 'line-main')
      .props as Record<string, unknown>;
    expect(lineProps.smooth).toBe(true);
    expect(lineProps.areaGradient).toBe(true);
    expect(lineProps.showPointLabels).toBe(true);
    expect(lineProps.hideYAxis).toBe(true);
    expect(lineProps.categoryLabels).toEqual({ mode: 'all', rotate: 45 });
    expect(lineProps.echartsOption).toEqual({
      xAxis: { name: '月份' },
      yAxis: { min: 0, max: 200, splitNumber: 4 },
    });

    const barRes = applyChartPatch({
      document: doc,
      componentId: 'bar-main',
      patch: {
        dualAxis: true,
        seriesStyles: [
          { match: 'revenue', kind: 'bar', axis: 'primary' },
          { match: 'rate', kind: 'line', axis: 'secondary' },
        ],
        yAxis: { index: 1, name: '增长率(%)', min: 0, max: 1 },
      },
    });
    expect(barRes.status).toBe('ok');
    const barProps = getComponent(barRes.data.document as Record<string, unknown>, 'bar-main')
      .props as Record<string, unknown>;
    expect((barProps.echartsOption as Record<string, unknown>).yAxis).toEqual([
      {},
      { name: '增长率(%)', min: 0, max: 1 },
    ]);
  });

  it('aligns seriesStyles by field/label/index with sparse padding and ignores axis on lineChart', (): void => {
    const doc = makeBasePage();
    const barRes = applyChartPatch({
      document: doc,
      componentId: 'bar-main',
      patch: {
        dualAxis: true,
        seriesStyles: [
          { match: 'revenue', kind: 'bar', axis: 'primary', format: 'number-1', unit: '万元' },
          {
            match: '增长率',
            kind: 'line',
            axis: 'secondary',
            color: '#ef4444',
            lineType: 'dashed',
            lineWidth: 2,
            labelShow: true,
            labelPosition: 'top',
          },
        ],
      },
    });
    expect(barRes.status).toBe('ok');
    const barProps = getComponent(barRes.data.document as Record<string, unknown>, 'bar-main')
      .props as Record<string, unknown>;
    expect(barProps.series).toEqual([
      {
        field: { field: 'revenue', format: 'number-1' },
        label: '收入',
        kind: 'bar',
        axis: 'primary',
        unit: '万元',
      },
      { field: 'rate', label: '增长率', kind: 'line', axis: 'secondary' },
    ]);
    expect((barProps.echartsOption as Record<string, unknown>).series).toEqual([
      {},
      {
        itemStyle: { color: '#ef4444' },
        lineStyle: { color: '#ef4444', type: 'dashed', width: 2 },
        label: { show: true, position: 'top' },
      },
    ]);

    const lineRes = applyChartPatch({
      document: doc,
      componentId: 'line-main',
      patch: {
        seriesStyles: [
          { match: 1, axis: 'secondary', kind: 'bar', color: '#f59e0b', lineType: 'dotted', lineWidth: 3 },
        ],
      },
    });
    expect(lineRes.status).toBe('ok');
    const lineProps = getComponent(lineRes.data.document as Record<string, unknown>, 'line-main')
      .props as Record<string, unknown>;
    const lineSeries = lineProps.series as Array<Record<string, unknown>>;
    expect(lineSeries[1].axis).toBeUndefined();
    expect(lineSeries[1].kind).toBeUndefined();
    expect((lineProps.echartsOption as Record<string, unknown>).series).toEqual([
      {},
      {
        itemStyle: { color: '#f59e0b' },
        lineStyle: { color: '#f59e0b', type: 'dotted', width: 3 },
      },
    ]);
  });

  it('compiles referenceLines to constant series + aligned lineStyle without markLine', (): void => {
    const doc = makeBasePage();
    const res = applyChartPatch({
      document: doc,
      componentId: 'line-main',
      patch: {
        referenceLines: [{ value: 140, label: '目标线', color: '#dc2626', lineType: 'dashed' }],
      },
    });
    expect(res.status).toBe('ok');
    expect(JSON.stringify(res.data.document)).not.toContain('markLine');
    const lineProps = getComponent(res.data.document as Record<string, unknown>, 'line-main')
      .props as Record<string, unknown>;
    expect(lineProps.series).toEqual([
      { field: 'revenue', label: '收入' },
      { field: 'rate', label: '增长率' },
      { value: 140, label: '目标线' },
    ]);
    expect((lineProps.echartsOption as Record<string, unknown>).series).toEqual([
      {},
      {},
      {
        lineStyle: { color: '#dc2626', type: 'dashed' },
        itemStyle: { color: '#dc2626' },
      },
    ]);
  });

  it('patches pieChart radius/center/roseType and legend without writing grid', (): void => {
    const doc = makeBasePage();
    const res = applyChartPatch({
      document: doc,
      componentId: 'pie-main',
      patch: {
        legend: { show: true, position: 'bottom' },
        palette: ['#3b82f6', '#22c55e'],
        grid: { bottom: 60 },
        pie: { radius: ['40%', '70%'], center: ['50%', '45%'], roseType: 'radius' },
      },
    });
    expect(res.status).toBe('ok');
    const pieProps = getComponent(res.data.document as Record<string, unknown>, 'pie-main')
      .props as Record<string, unknown>;
    expect(pieProps.echartsOption).toEqual({
      color: ['#3b82f6', '#22c55e'],
      legend: { show: true, bottom: 0, left: 'center', orient: 'horizontal' },
      series: [{ radius: ['40%', '70%'], center: ['50%', '45%'], roseType: 'radius' }],
    });
    expect((pieProps.echartsOption as Record<string, unknown>).grid).toBeUndefined();
  });

  it('supports rawEchartsOption controlled deep merge with automatic cleanup and rejects invalid targets', (): void => {
    const doc = makeBasePage();
    const merged = applyChartPatch({
      document: doc,
      componentId: 'bar-main',
      patch: {
        grid: { left: 48 },
        rawEchartsOption: {
          grid: { right: 24 },
          toolbox: { show: true },
          tooltip: { trigger: 'axis' },
        },
      },
    });
    expect(merged.status).toBe('ok');
    const barProps = getComponent(merged.data.document as Record<string, unknown>, 'bar-main')
      .props as Record<string, unknown>;
    expect(barProps.echartsOption).toEqual({
      grid: { left: 48, right: 24 },
      tooltip: { trigger: 'axis' },
    });

    const missing = applyChartPatch({ document: doc, componentId: 'no-such-id', patch: {} });
    expect(missing.status).toBe('error');
    expect(missing.diagnostics[0].code).toBe('COMPONENT_NOT_FOUND');

    const unsupported = applyChartPatch({ document: doc, componentId: 'tbl-sibling', patch: {} });
    expect(unsupported.status).toBe('error');
    expect(unsupported.diagnostics[0].code).toBe('UNSUPPORTED_COMPONENT_TYPE');
  });
});

describe('turn.policy stateless policy function', (): void => {
  it('returns allow / repair / halt deterministically from error/warning and round counters', (): void => {
    const allow = evaluateTurnPolicy({
      profile: 'dashboard',
      intentKind: 'create',
      errorCount: 0,
      warningCount: 0,
      repairRound: 0,
      maxRepairRounds: 3,
    });
    expect(allow.status).toBe('ok');
    expect(allow.data.action).toBe('allow');
    expect(allow.data.remainingRepairRounds).toBe(3);
    expect(allow.data.allowedOperations).toContain('page.scaffold');

    const repair = evaluateTurnPolicy({
      profile: 'dashboard',
      intentKind: 'create',
      stage: 'validate',
      errorCount: 2,
      warningCount: 1,
      repairRound: 1,
      maxRepairRounds: 3,
    });
    expect(repair.status).toBe('ok');
    expect(repair.data.action).toBe('repair');
    expect(repair.data.remainingRepairRounds).toBe(2);
    expect(repair.data.allowedOperations).not.toContain('page.scaffold');
    expect(repair.data.allowedOperations).not.toContain('table.scaffold');

    const halt = evaluateTurnPolicy({
      profile: 'report',
      intentKind: 'repair',
      errorCount: 1,
      warningCount: 0,
      repairRound: 3,
      maxRepairRounds: 3,
    });
    expect(halt.status).toBe('ok');
    expect(halt.data.action).toBe('halt');
    expect(halt.data.remainingRepairRounds).toBe(0);
    expect(halt.data.allowedOperations).toEqual([]);
    expect(typeof halt.data.reason).toBe('string');
  });

  it('enforces strict style_edit hard boundary and repair non-scaffold boundary across both profiles', (): void => {
    const forbiddenInStyleEdit = [
      'query.prepare',
      'dataSource.build',
      'page.bind',
      'page.rebind',
      'page.scaffold',
      'table.scaffold',
      'page.compose.v2',
    ];
    for (const profile of ['dashboard', 'report'] as const) {
      const styleAllow = evaluateTurnPolicy({
        profile,
        intentKind: 'style_edit',
        errorCount: 0,
        warningCount: 0,
      });
      const styleRepair = evaluateTurnPolicy({
        profile,
        intentKind: 'style_edit',
        errorCount: 1,
        warningCount: 0,
        repairRound: 0,
        maxRepairRounds: 2,
      });
      for (const receipt of [styleAllow, styleRepair]) {
        const ops = receipt.data.allowedOperations as string[];
        expect(ops).toContain('chart.patch');
        expect(ops).toContain('page.normalize');
        expect(ops).toContain('page.dry-run');
        for (const forbidden of forbiddenInStyleEdit) {
          expect(ops).not.toContain(forbidden);
        }
        if (profile === 'report') {
          expect(ops).toContain('page.edit.v2');
        }
      }

      const repairOnly = evaluateTurnPolicy({
        profile,
        intentKind: 'repair',
        errorCount: 1,
        repairRound: 0,
        maxRepairRounds: 2,
      });
      const repairOps = repairOnly.data.allowedOperations as string[];
      expect(repairOps).not.toContain('page.scaffold');
      expect(repairOps).not.toContain('table.scaffold');
      expect(repairOps).not.toContain('page.compose.v2');
      expect(repairOnly.data.recommendedDocs).toEqual([
        'protocols/error-catalog',
        'protocols/invariants',
      ]);
    }
  });

  it('validates invalid inputs and passes all CORE_GOVERNANCE_SELF_TESTS vectors', (): void => {
    expect(evaluateTurnPolicy({ profile: 'unknown', intentKind: 'create' }).status).toBe('error');
    expect(evaluateTurnPolicy({ profile: 'dashboard', intentKind: 'bad' }).status).toBe('error');
    expect(
      evaluateTurnPolicy({ profile: 'dashboard', intentKind: 'create', errorCount: -1 }).status,
    ).toBe('error');

    for (const vector of CORE_GOVERNANCE_SELF_TESTS) {
      const result = runCoreGovernanceOperation(
        vector.operation,
        structuredClone(vector.input) as Record<string, unknown>,
      );
      expect(result.status, `self-test vector failed for ${vector.operation}`).toBe(
        vector.expectedStatus,
      );
    }
  });
});
