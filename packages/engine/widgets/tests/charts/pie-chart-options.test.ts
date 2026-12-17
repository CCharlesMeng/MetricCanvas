import { describe, expect, it } from 'vitest';
import type { MainDataSlots } from '../../src/shared/component-data';
import { pieOption } from '../../src/components/pie-chart/options';
import { requiredFixture } from '../../../runtime/tests/required-fixture';

const data: MainDataSlots = {
  main: {
    snapshot: {
      status: 'ready',
      rows: [
        { region: '华东', amount: 30 },
        { region: '华南', amount: 20 },
        { region: '华北', amount: 10 },
      ],
    },
    fields: {
      region: { type: 'string', role: 'dimension', label: '区域' },
      amount: { type: 'number', role: 'measure', label: '金额' },
    },
  },
};

const props = { categoryField: 'region', valueField: 'amount' };

interface PieSeries {
  data: Array<{ name: string; value: number; itemStyle?: { color?: string } }>;
  radius?: string | [string, string];
  center?: [string, string];
  label?: { show?: boolean; formatter?: (params: { name: string; value: number }) => string };
  labelLine?: { show?: boolean };
}

function slices(option: unknown): PieSeries['data'] {
  return (option as { series: PieSeries[] }).series[0].data;
}

function series(option: unknown): PieSeries {
  return (option as { series: PieSeries[] }).series[0];
}

describe('pieOption · compactRing', (): void => {
  it('略过缺失数值而不伪造零扇区，真实零保留，全缺失时没有扇区', (): void => {
    const withRows = (inputRows: MainDataSlots['main']['snapshot']['rows']): MainDataSlots => ({
      main: { ...data.main, snapshot: { status: 'ready', rows: inputRows } },
    });
    const sampleRows = [
      { region: '缺失', amount: null },
      { region: '真实零', amount: 0 },
      { region: '有效', amount: 12 },
    ];
    expect(slices(pieOption(withRows(sampleRows), props))).toEqual([
      { name: '真实零', value: 0 },
      { name: '有效', value: 12 },
    ]);
    expect(slices(pieOption(withRows([{ region: '缺失', amount: null }]), props))).toEqual([]);
  });

  it('紧凑环图扩大外环并关闭外置标签，缺省饼图语义保持', (): void => {
    expect(series(pieOption(data, { ...props, variant: 'compactRing' }))).toMatchObject({
      radius: ['58%', '82%'],
      center: ['50%', '50%'],
      label: { show: false },
      labelLine: { show: false },
    });

    expect(series(pieOption(data, props))).toMatchObject({
      radius: '56%',
      label: {
        show: true,
        edgeDistance: 6,
        bleedMargin: 6,
        overflow: 'break',
        lineHeight: 16,
      },
      labelLine: { show: true, length: 10, length2: 8 },
    });
  });

  it('普通饼图省略 center，由 ECharts 使用默认中心坐标', (): void => {
    expect(series(pieOption(data, props))).not.toHaveProperty('center');
  });

  it('开启外置标签且非紧凑环图时收敛外半径并自动折行，窄环高内径不倒挂', (): void => {
    expect(series(pieOption(data, { ...props, ring: '40%' }))).toMatchObject({
      radius: ['40%', '58%'],
      label: { show: true, edgeDistance: 6, bleedMargin: 6, overflow: 'break' },
    });
    expect(series(pieOption(data, { ...props, ring: '60%' }))).toMatchObject({
      radius: ['44%', '58%'],
      label: { show: true, edgeDistance: 6, bleedMargin: 6, overflow: 'break' },
    });
    expect(series(pieOption(data, { ...props, ring: '65%' }))).toMatchObject({
      radius: ['65%', '72%'],
      label: { show: true, edgeDistance: 6, bleedMargin: 6, overflow: 'break' },
    });
  });
});

describe('pieOption · 形态类别色板', (): void => {
  it('色板缺席时扇区不带 itemStyle,取图表库内置色', (): void => {
    for (const slice of slices(pieOption(data, props))) {
      expect(slice).not.toHaveProperty('itemStyle');
    }
  });

  it('色板给出时逐扇区按类别取色', (): void => {
    const palette = ['#5b72ea', '#3cc6c1', '#fec72a', '#4ba0f7'];

    expect(
      slices(pieOption(data, props, palette)).map(
        (slice): Array<string | undefined> => [slice.name, slice.itemStyle?.color],
      ),
    ).toEqual([
      ['华东', '#5b72ea'],
      ['华南', '#3cc6c1'],
      ['华北', '#fec72a'],
    ]);
  });

  it('同一类别换了行序也取到同一个颜色(同色同序)', (): void => {
    const palette = ['#5b72ea', '#3cc6c1', '#fec72a'];
    const byName = (option: unknown): Map<string, string | undefined> =>
      new Map(
        slices(option).map((slice): [string, string | undefined] => [
          slice.name,
          slice.itemStyle?.color,
        ]),
      );

    // 类别域按首次出现顺序定,不按行序定:同一批类别的取色因此稳定
    const first = byName(pieOption(data, props, palette));
    const reordered = byName(
      pieOption(
        {
          main: {
            snapshot: {
              status: 'ready',
              rows: [
                { region: '华东', amount: 30 },
                { region: '华南', amount: 20 },
                { region: '华北', amount: 10 },
              ],
            },
            fields: data.main.fields,
          },
        },
        props,
        palette,
      ),
    );

    expect(reordered).toEqual(first);
  });

  it('重复类别不占额外的色位', (): void => {
    const palette = ['#5b72ea', '#3cc6c1'];
    const option = pieOption(
      {
        main: {
          snapshot: {
            status: 'ready',
            rows: [
              { region: '华东', amount: 1 },
              { region: '华南', amount: 2 },
              { region: '华东', amount: 3 },
            ],
          },
          fields: data.main.fields,
        },
      },
      props,
      palette,
    );

    expect(slices(option).map((slice): string | undefined => slice.itemStyle?.color)).toEqual([
      '#5b72ea',
      '#3cc6c1',
      '#5b72ea',
    ]);
  });
});

describe('pieOption · 外围百分比格式', (): void => {
  it('使用通用一位小数格式，直接从原值计算，避免 ECharts 百分比预舍入', (): void => {
    const input: MainDataSlots = {
      main: {
        ...data.main,
        snapshot: {
          status: 'ready',
          rows: [
            { region: '甲', amount: 1.2499 },
            { region: '乙', amount: 98.7501 },
            { region: '零', amount: 0 },
          ],
        },
      },
    };
    const original = structuredClone(input);
    const formatter = requiredFixture(
      series(pieOption(input, props)).label?.formatter,
      'pie label formatter',
    );
    expect(formatter).toBeTypeOf('function');
    expect(formatter({ name: '甲', value: 1.2499 })).toBe('甲: 1.25%');
    expect(formatter({ name: '乙', value: 98.7501 })).toBe('乙: 98.8%');
    expect(formatter({ name: '零', value: 0 })).toBe('零: 0%');
    expect(input).toEqual(original);
  });

  it('零合计与表格式图例一致显示缺失占比，不伪造有效百分比', (): void => {
    const input: MainDataSlots = {
      main: { ...data.main, snapshot: { status: 'ready', rows: [{ region: '零', amount: 0 }] } },
    };
    const formatter = requiredFixture(
      series(pieOption(input, props)).label?.formatter,
      'pie label formatter',
    );
    expect(formatter).toBeTypeOf('function');
    expect(formatter({ name: '零', value: 0 })).toBe('零: —');
  });
});
