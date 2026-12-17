import type { MapChartProps, Row } from '@metriccanvas/page/internal';
import { describe, expect, it } from 'vitest';
import { automaticMapFocus } from '../../src/components/map-chart/auto-focus';
import { ensureBasemap } from '../../src/components/map-chart/basemap';
import { mapRows, type GeographyInput } from '../../src/components/map-chart/geography';
import type { MainDataSlots } from '../../src/shared/component-data';
import {
  geoRegionName,
  mapOption,
  projectionRect,
  withMapViewport,
} from '../../src/components/map-chart/options';

const data: MainDataSlots = {
  main: {
    snapshot: {
      status: 'ready',
      rows: [{ region: '上海', rate: 4.24 }],
    },
    fields: {
      region: { type: 'string', role: 'dimension', label: '区域' },
      rate: {
        type: 'number',
        role: 'measure',
        label: '增长率',
        defaultFormat: 'percent-1',
      },
    },
  },
};

describe('mapOption', (): void => {
  it.each(['constructor', 'toString', '__proto__'])(
    '区域 %s 缺失改名时保留原名，显式同名改名生效',
    (region): void => {
      const row = { region };
      expect(geoRegionName(row, 'region', {})).toBe(region);
      expect(geoRegionName(row, 'region', { [region]: '上海' })).toBe('上海');
    },
  );

  it('地图 tooltip 使用组件字段绑定的最终格式', (): void => {
    const option = mapOption(
      data,
      {
        map: 'china',
        nameField: 'region',
        valueField: {
          data: 'main',
          field: 'rate',
          format: 'percent-2-signed',
        },
      },
      new Map([['上海', [121.47, 31.23]]]),
    ) as unknown as {
      tooltip: { valueFormatter: (value: unknown) => string };
    };

    expect(option.tooltip.valueFormatter([121.47, 31.23, 4.24])).toBe('+4.24%');
    expect(option.tooltip.valueFormatter([121.47, 31.23, -650])).toBe('<-500%');
  });

  it('非数值的指标不污染 visualMap 的取值区间', (): void => {
    const option = mapOption(
      {
        main: {
          snapshot: {
            status: 'ready',
            rows: [
              { region: '上海', rate: 10 },
              { region: '北京', rate: '暂无' },
            ],
          },
          fields: data.main.fields,
        },
      },
      { map: 'china', nameField: 'region', valueField: 'rate' },
      new Map(),
    ) as unknown as { visualMap: { min: number; max: number } };

    expect(option.visualMap.min).toBe(0);
    expect(option.visualMap.max).toBe(10);
  });

  it.each([
    [-5, -5, 1],
    [0, 0, 1],
    [0.25, 0, 1],
    [6, 0, 6],
  ] as const)('单值 %s 保留色阶锚点，缺失散点坐标不丢底图指标', (rate, min, max): void => {
    const rows = [{ region: '上海', rate }];
    const option = mapOption(
      { main: { ...data.main, snapshot: { status: 'ready', rows } } },
      { map: 'china', nameField: 'region', valueField: 'rate', scatter: 'point' },
      new Map(),
    );
    expect(option.visualMap).toMatchObject({ min, max });
    expect(option.series).toMatchObject([
      { type: 'map', data: [{ name: '上海', value: rate }] },
      { type: 'scatter', data: [] },
    ]);
  });

  it('rejects placements from a different row snapshot', (): void => {
    const props = { map: 'china', nameField: 'region', valueField: 'rate' } as const;
    const stale = mapRows([{ region: '上海', rate: 4.24 }], 'region', props);
    expect(
      (): ReturnType<typeof mapOption> =>
        mapOption(data, props, new Map(), { compact: false, geography: stale }),
    ).toThrow(TypeError);
  });

  it('空数据使用有限的默认色阶区间', (): void => {
    const option = mapOption(
      {
        main: {
          snapshot: { status: 'ready', rows: [] },
          fields: data.main.fields,
        },
      },
      { map: 'china', nameField: 'region', valueField: 'rate' },
      new Map(),
    ) as unknown as { visualMap: { min: number; max: number } };

    expect(option.visualMap).toMatchObject({ min: 0, max: 1 });
  });
});

describe('mapOption · 形态分档色', (): void => {
  const props = { map: 'china' as const, nameField: 'region', valueField: 'rate' };
  const scale = ['#7184e7', '#acb9f0', '#d9dff6', 'rgba(0, 0, 0, 0.05)'];

  it('分档色缺席时是连续渐变,取值与改动前逐字相同', (): void => {
    const option = mapOption(data, props, new Map()) as unknown as {
      visualMap: { type: string; itemHeight?: number; inRange: { color: string[] } };
    };

    expect(option.visualMap.type).toBe('continuous');
    expect(option.visualMap.itemHeight).toBe(80);
    expect(option.visualMap.inRange.color).toEqual(['#dbeafe', '#2563eb']);
  });

  it('分档色给出时换成分档,档数取色列长度', (): void => {
    const option = mapOption(data, props, new Map(), { compact: false, scale }) as unknown as {
      visualMap: { type: string; splitNumber: number };
    };

    expect(option.visualMap.type).toBe('piecewise');
    expect(option.visualMap.splitNumber).toBe(4);
  });

  it('色列从高档到低档,而 inRange 从低到高,所以要翻过来', (): void => {
    const option = mapOption(data, props, new Map(), { compact: false, scale }) as unknown as {
      visualMap: { inRange: { color: string[] } };
    };

    expect(option.visualMap.inRange.color).toEqual([
      'rgba(0, 0, 0, 0.05)',
      '#d9dff6',
      '#acb9f0',
      '#7184e7',
    ]);
  });

  it('翻转不改写传入的色列', (): void => {
    const input = [...scale];
    mapOption(data, props, new Map(), { compact: false, scale: input });

    expect(input).toEqual(scale);
  });
});

describe('geoRegionName', (): void => {
  it('维度值经 nameMap 改名后定位底图区域,未声明时原样返回', (): void => {
    expect(geoRegionName({ region: '沪' }, 'region', { 沪: '上海' })).toBe('上海');
    expect(geoRegionName({ region: '上海' }, 'region')).toBe('上海');
    expect(geoRegionName({ region: null }, 'region')).toBe('');
  });
});

/** 8 个地区部 → world 底图区域名(占位锚点,真实口径见 ioc-legacy-handoff.md) */
const REGION_DEPTS = [
  ['欧洲', 'Germany'],
  ['亚太', 'Indonesia'],
  ['北部非洲', 'Egypt'],
  ['中东中亚', 'Saudi Arabia'],
  ['中国', 'China'],
  ['拉美', 'Brazil'],
  ['南部非洲', 'South Africa'],
  ['俄罗斯', 'Russia'],
] as const;

type DepartmentName = (typeof REGION_DEPTS)[number][0];
interface DepartmentRow {
  [key: string]: DepartmentName | number;
  'region-name': DepartmentName;
  'support-rate': number;
}

const regionDeptData: MainDataSlots = {
  main: {
    snapshot: {
      status: 'ready',
      rows: REGION_DEPTS.map(
        ([dept], index): DepartmentRow => ({
          'region-name': dept,
          'support-rate': 40 + index,
        }),
      ),
    },
    fields: {
      'region-name': { type: 'string', role: 'dimension', label: '地区部' },
      'support-rate': {
        type: 'number',
        role: 'measure',
        label: '管道支撑率',
        defaultFormat: 'percent-1',
      },
    },
  },
};

const regionDeptProps = {
  map: 'world' as const,
  nameField: 'region-name',
  valueField: 'support-rate',
  scatter: 'point' as const,
  nameMap: Object.fromEntries(REGION_DEPTS),
};

const worldCenters = new Map<string, [number, number]>([
  ['Germany', [9.68, 50.96]],
  ['Indonesia', [101.89, -0.95]],
  ['Egypt', [29.45, 26.19]],
  ['Saudi Arabia', [44.7, 23.81]],
  ['China', [106.34, 32.5]],
  ['Brazil', [-49.56, -12.1]],
  ['South Africa', [23.67, -29.71]],
  ['Russia', [44.69, 58.25]],
]);

interface ScatterSeries {
  type: string;
  symbol?: string;
  symbolSize?: number | number[];
  data: Array<{ name: string; value: number[]; label?: { show?: boolean } }>;
  label?: { show?: boolean; backgroundColor?: string; borderRadius?: number };
  emphasis?: { scale?: number };
}

function scatterSeries(option: unknown): ScatterSeries {
  const { series } = option as { series: ScatterSeries[] };
  const found = series.find(
    (item): boolean => item.type === 'scatter' || item.type === 'effectScatter',
  );
  if (!found) {
    throw new Error('option 里没有散点系列');
  }
  return found;
}

describe('mapOption · 地区部散点(AT-IOC-S1-004)', (): void => {
  it('8 行地区部经 nameMap 全部拿到中心点,散点名是中文原值', (): void => {
    const scatter = scatterSeries(mapOption(regionDeptData, regionDeptProps, worldCenters));

    expect(scatter.data).toHaveLength(8);
    expect(scatter.data.map((point): string => point.name)).toEqual(
      REGION_DEPTS.map(([dept]): DepartmentName => dept),
    );
    // 坐标仍取映射后底图区域的中心点
    expect(scatter.data[0]?.value.slice(0, 2)).toEqual([9.68, 50.96]);
  });

  it('nameMap 无命中的行不产散点,数量差异可被数出来', (): void => {
    const scatter = scatterSeries(
      mapOption(
        {
          main: {
            snapshot: {
              status: 'ready',
              rows: [
                { 'region-name': '中国', 'support-rate': 1 },
                { 'region-name': '未知地区部', 'support-rate': 2 },
              ],
            },
            fields: regionDeptData.main.fields,
          },
        },
        regionDeptProps,
        worldCenters,
      ),
    );

    expect(scatter.data).toHaveLength(1);
    expect(scatter.data[0]?.name).toBe('中国');
  });
});

describe('mapOption · 散点文字标签开关(AT-IOC-S1-008a)', (): void => {
  // 双向断言:单向写法会恒绿——改动前散点系列完全没有 label 配置,
  // 「紧凑档不含标签」在改动前就已成立(dev-baseline.md 的 F1-4)。
  it('桌面档散点带文字标签', (): void => {
    const scatter = scatterSeries(
      mapOption(regionDeptData, regionDeptProps, worldCenters, { compact: false }),
    );

    expect(scatter.label?.show).toBe(true);
  });

  it('紧凑档散点不带文字标签', (): void => {
    const scatter = scatterSeries(
      mapOption(regionDeptData, regionDeptProps, worldCenters, { compact: true }),
    );

    expect(scatter.label?.show).toBe(false);
  });

  it('不给档位入参时按桌面档处理', (): void => {
    const scatter = scatterSeries(mapOption(regionDeptData, regionDeptProps, worldCenters));

    expect(scatter.label?.show).toBe(true);
  });
});

describe('mapOption · 地域概览的真实散点交互', (): void => {
  const regionalProps = {
    ...regionDeptProps,
    variant: 'regionalOverview' as const,
    pinnedSummary: {
      matchField: 'region-name',
      matchValue: '中国',
      titleField: 'region-name',
      fields: [{ label: '管道支撑率', field: 'support-rate' }],
    },
  };

  it('定位针、文字壳与 hover 强调都在 ECharts scatter 上', (): void => {
    const scatter = scatterSeries(
      mapOption(regionDeptData, regionalProps, worldCenters, {
        compact: true,
        regionalPinUrl: 'data:image/svg+xml,%3Csvg/%3E',
      }),
    );

    expect(scatter.symbol).toMatch(/^image:\/\//);
    expect(scatter.symbolSize).toEqual([15.51, 20]);
    expect(scatter.label).toMatchObject({
      show: true,
      backgroundColor: '#fff',
      borderRadius: 11,
    });
    expect(scatter.emphasis?.scale).toBe(1.12);
  });

  it('中国固定摘要对应的真实行不再叠一枚普通文字标签', (): void => {
    const scatter = scatterSeries(mapOption(regionDeptData, regionalProps, worldCenters));
    const china = scatter.data.find((point): boolean => point.name === '中国');
    const europe = scatter.data.find((point): boolean => point.name === '欧洲');

    expect(china?.label?.show).toBe(false);
    expect(europe?.label).toBeUndefined();
  });
});

describe('projectionRect / mapOption · 投影到安全区(AT-IOC-S3-006)', (): void => {
  it.each([
    [
      '宽矩形',
      { x: 100, y: 50, width: 800, height: 400 },
      { x: 300, y: 50, width: 400, height: 400 },
    ],
    [
      '高矩形',
      { x: 20, y: 40, width: 300, height: 700 },
      { x: 20, y: 240, width: 300, height: 300 },
    ],
    [
      '正方形',
      { x: 12, y: 24, width: 320, height: 320 },
      { x: 12, y: 24, width: 320, height: 320 },
    ],
  ])('%s 归一成以 safeArea 为中心的短边正方形', (_label, safeArea, expected): void => {
    expect(projectionRect(safeArea)).toEqual(expected);
  });

  it('零宽、零高或缺席时统一返回空结果', (): void => {
    expect(projectionRect(undefined)).toBeUndefined();
    expect(projectionRect({ x: 0, y: 0, width: 0, height: 400 })).toBeUndefined();
    expect(projectionRect({ x: 0, y: 0, width: 400, height: 0 })).toBeUndefined();
  });

  it('给 projection rectangle 时 geo 产出同源 layoutCenter 与 layoutSize', (): void => {
    const projection = projectionRect({ x: 100, y: 50, width: 800, height: 400 });
    const option = mapOption(regionDeptData, regionDeptProps, worldCenters, {
      projection,
    }) as unknown as {
      geo: { layoutCenter?: [string, string]; layoutSize?: number };
    };

    // 中心 = 矩形中心;尺寸取短边,保证地图内容整体落在矩形内
    expect(option.geo.layoutCenter).toEqual(['500px', '250px']);
    expect(option.geo.layoutSize).toBe(400);
  });

  it('projection rectangle 缺席时不产出投影字段,退回全容器渲染', (): void => {
    const option = mapOption(regionDeptData, regionDeptProps, worldCenters) as unknown as {
      geo: Record<string, unknown>;
    };

    expect(option.geo).not.toHaveProperty('layoutCenter');
    expect(option.geo).not.toHaveProperty('layoutSize');
  });

  it('safeArea 宽或高非正时视为无解,同样退回全容器', (): void => {
    const option = mapOption(regionDeptData, regionDeptProps, worldCenters, {
      projection: {
        x: 10,
        y: 10,
        width: 0,
        height: 400,
      },
    }) as unknown as { geo: Record<string, unknown> };

    expect(option.geo).not.toHaveProperty('layoutCenter');
    expect(option.geo).not.toHaveProperty('layoutSize');
  });
});

describe('代表处地图的区域、散点和取景', (): void => {
  const props: MapChartProps = {
    map: 'world',
    variant: 'regionalOverview',
    nameField: 'region',
    valueField: 'rate',
    scatter: 'point',
    pointLabel: 'nameAndValue',
    hierarchyFilter: 'region',
    parentField: 'dept',
    codeField: 'code',
  };
  const rows: Row[] = [
    { region: '甲', code: 'A', dept: '一区', rate: 0 },
    { region: '乙', code: 'B', dept: '一区', rate: null },
  ];
  const geography: GeographyInput = {
    host: {
      world: {
        office: {
          A: { point: { feature: 'Germany' }, features: ['Germany', 'France'] },
          B: { point: { lngLat: [3, 47] }, features: ['France'] },
        },
      },
    },
    displayNames: { office: { A: '  西部  ', B: '  ' } },
  };
  const slots: MainDataSlots = {
    main: { snapshot: { status: 'ready', rows }, fields: data.main.fields },
  };

  it('重叠区域不显示任一代表处的数据，散点按原始名称查找并保留零值', (): void => {
    const locations = mapRows(rows, 'region', props, geography);
    const tooltipRows = [{ field: 'rate', label: '增长率' }];
    const option = mapOption(slots, { ...props, tooltipRows }, worldCenters, {
      compact: false,
      regionalPinUrl: 'pin',
      geography: locations,
    }) as {
      series: [{ data: unknown[] }, { label: { formatter: (item: unknown) => string } }];
      tooltip: { formatter: (item: unknown) => string };
    };
    expect(option.series[0].data).toEqual([{ name: 'Germany', value: 0 }]);
    expect(scatterSeries(option).data).toMatchObject([
      { name: '甲', value: [9.68, 50.96, 0] },
      { name: '乙', value: [3, 47, 0] },
    ]);
    const label = option.series[1].label.formatter;
    expect(label({ name: '甲' })).toBe('{pin|} 西部 {metric|0%}');
    expect(label({ name: '乙' })).toBe('{pin|} 乙');
    expect(label({ name: '未知' })).toBe('{pin|} 未知');
    const hover = option.tooltip.formatter;
    expect(hover({ name: 'France', seriesIndex: 0 })).toBe('');
    expect(hover({ name: 'Germany', seriesIndex: 0 })).toBe(hover({ name: '甲', seriesIndex: 1 }));
    expect(hover({ name: '甲', seriesIndex: 1 })).toContain('西部');
    expect(hover({ name: '乙', seriesIndex: 1 })).toContain('乙');
  });

  it('等待数值补列时只保留点位，未到达的值不参与区域着色', (): void => {
    const locations = mapRows(rows, 'region', props, geography);
    const main = { ...slots.main, progress: { pendingFields: ['rate'] } };
    const option = mapOption({ main }, props, worldCenters, {
      compact: false,
      geography: locations,
    });
    expect(option.series).toMatchObject([
      { type: 'map', data: [] },
      {
        type: 'scatter',
        data: [
          { name: '甲', value: [9.68, 50.96, null] },
          { name: '乙', value: [3, 47, null] },
        ],
      },
    ]);
  });

  it('同一底图复用注册结果，不同底图各自提供散点中心及区域边界', async (): Promise<void> => {
    const world = ensureBasemap('world');
    expect(ensureBasemap('world')).toBe(world);
    const [globalMap, localMap] = await Promise.all([world, ensureBasemap('china')]);
    expect(globalMap.centers.get('Germany')).toEqual(worldCenters.get('Germany'));
    expect(localMap.centers.has('甘肃省')).toBe(true);
    expect(localMap.bounds.has('Germany')).toBe(false);
    expect(globalMap.bounds.has('甘肃省')).toBe(false);
    const locations = mapRows(rows, 'region', props, geography);
    const focus = automaticMapFocus(
      props,
      { level: 'office', value: 'A' },
      geography,
      locations,
      globalMap,
    );
    if (!focus || !('boundingCoords' in focus)) {
      throw new Error('缺少代表处的地图取景范围');
    }
    const [lower, upper] = focus.boundingCoords;
    for (const name of ['Germany', 'France']) {
      const bounds = globalMap.bounds.get(name);
      if (!bounds) {
        throw new Error(`底图缺少 ${name} 边界`);
      }
      expect(lower[0]).toBeLessThan(bounds[0][0]);
      expect(lower[1]).toBeLessThan(bounds[0][1]);
      expect(upper[0]).toBeGreaterThan(bounds[1][0]);
      expect(upper[1]).toBeGreaterThan(bounds[1][1]);
    }
  });

  it('取景合并页内点位与公共区域边界，切换时保留原始图表选项', (): void => {
    const input: GeographyInput = {
      ...geography,
      page: { world: { office: { B: { point: { lngLat: [20, 30] } } } } },
    };
    const locations = mapRows(rows, 'region', props, input);
    const bounds = new Map<string, [[number, number], [number, number]]>([
      [
        'France',
        [
          [0, 40],
          [10, 50],
        ],
      ],
    ]);
    const focus = automaticMapFocus(props, { level: 'office', value: 'B' }, input, locations, {
      centers: worldCenters,
      bounds,
    });
    expect(focus).toEqual({
      boundingCoords: [
        [-2.4, 27.6],
        [22.4, 52.4],
      ],
    });
    const base = mapOption(slots, props, worldCenters, { compact: false, geography: locations });
    expect(withMapViewport(base, focus).geo).toMatchObject({ map: 'world', ...focus });
    expect(base.geo).not.toHaveProperty('boundingCoords');
    expect(withMapViewport(base, undefined)).toBe(base);
    const multiple = { geo: [{ map: 'world' }, { map: 'china' }] };
    expect(withMapViewport(multiple, focus)).toBe(multiple);
  });
});
