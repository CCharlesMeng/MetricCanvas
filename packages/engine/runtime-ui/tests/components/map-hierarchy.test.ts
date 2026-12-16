import { describe, expect, it } from 'vitest';
import type { FieldValue, FilterDeclaration } from '@metriccanvas/page/internal';
import {
  currentHierarchyLevelId,
  filterMapRows,
  hierarchyControlValues,
  resolveHierarchyBackTarget,
  resolveIocRegionBackTarget,
  resolveMapBasemap,
  resolveMapClick,
} from '../../src/region-map/map-hierarchy';

const region: FilterDeclaration & {
  type: 'dimension';
  hierarchy: NonNullable<Extract<FilterDeclaration, { type: 'dimension' }>['hierarchy']>;
} = {
  id: 'region',
  type: 'dimension',
  dimension: 'geo-pc-code',
  hierarchy: [
    { id: 'geo', dimension: 'geo-pc-code', label: '全球' },
    { id: 'region-dept', dimension: 'region-dept-code', label: '地区部' },
    { id: 'office', dimension: 'rep-office-code', label: '代表处' },
  ],
  defaultLevel: 'geo',
};

const rows = [
  { 'map-level': 'geo', 'region-name': 'China', 'region-code': 'CN', 'parent-code': '' },
  { 'map-level': 'geo', 'region-name': 'Japan', 'region-code': 'JP', 'parent-code': '' },
  {
    'map-level': 'region-dept',
    'region-name': '北京',
    'region-code': 'BJ-01',
    'parent-code': 'CN',
  },
  {
    'map-level': 'office',
    'region-name': '北京',
    'region-code': 'BJ-01',
    'parent-code': 'BJ-01',
  },
];

const props = {
  nameField: 'region-name',
  codeField: 'region-code',
  levelField: 'map-level',
  parentField: 'parent-code',
  map: 'world' as const,
  levelMaps: { geo: 'world' as const, 'region-dept': 'china' as const, office: 'china' as const },
};

describe('地图层级下钻', (): void => {
  it('ignores inherited map codes and drills on explicitly supplied zero', (): void => {
    const fields = { ...props, codeField: 'constructor' };
    expect(resolveMapClick(fields, region, undefined, {})).toEqual({ kind: 'ignore' });
    expect(resolveMapClick(fields, region, undefined, { constructor: 0 })).toMatchObject({
      kind: 'drill',
      value: { values: ['0'] },
    });
  });

  it('缺省停在第一级,底图按 levelMaps 切换', (): void => {
    expect(currentHierarchyLevelId(region, undefined)).toBe('geo');
    expect(resolveMapBasemap(props, region, undefined)).toBe('world');
    expect(
      resolveMapBasemap(props, region, {
        type: 'dimension',
        dimension: 'region-dept-code',
        values: ['CN'],
        level: 'region-dept',
      }),
    ).toBe('china');
  });

  it('按当前层级与父级取值收窄行', (): void => {
    expect(filterMapRows(rows, props, region, undefined).map((row): FieldValue => row['region-code'])).toEqual([
      'CN',
      'JP',
    ]);
    expect(
      filterMapRows(rows, props, region, {
        type: 'dimension',
        dimension: 'region-dept-code',
        values: ['CN'],
        level: 'region-dept',
      }).map((row): FieldValue => row['region-code']),
    ).toEqual(['BJ-01']);
    expect(
      filterMapRows(rows, props, region, {
        type: 'dimension',
        dimension: 'geo-pc-code',
        values: ['CN'],
        level: 'geo',
      }).map((row): FieldValue => row['region-code']),
    ).toEqual(['CN']);
  });

  it('下钻父码只负责收窄地图，不冒充下一级控件候选；真实子级选择仍回显', (): void => {
    const candidates = {
      status: 'ready' as const,
      candidates: [
        { value: 'BJ-01', label: '北京' },
        { value: 'SH-01', label: '上海' },
      ],
    };
    expect(hierarchyControlValues(['CN'], candidates)).toEqual([]);
    expect(hierarchyControlValues(['BJ-01'], candidates)).toEqual(['BJ-01']);
    expect(hierarchyControlValues(['BJ-01'], { status: 'loading' })).toEqual([]);
  });

  it('中间级点击产出下一层筛选值,最深一级转为跨页导航', (): void => {
    expect(resolveMapClick(props, region, undefined, rows[0])).toEqual({
      kind: 'drill',
      filterId: 'region',
      value: {
        type: 'dimension',
        dimension: 'region-dept-code',
        values: ['CN'],
        level: 'region-dept',
      },
    });
    expect(
      resolveMapClick(
        props,
        region,
        {
          type: 'dimension',
          dimension: 'rep-office-code',
          values: ['BJ-01'],
          level: 'office',
        },
        rows[3],
      ),
    ).toEqual({ kind: 'navigate' });
  });

  it('IOC region 返回目标：全球/未选隐藏，地区部回全球，代表处优先回所属地区部并受候选权限约束', (): void => {
    const iocRegion = {
      ...region,
      treeSelection: 'level' as const,
      selection: { mode: 'single' as const },
    };
    const fullCandidates = {
      status: 'ready' as const,
      candidates: [
        { level: 'geo', value: '全球', label: '全球' },
        {
          level: 'region-dept',
          value: 'R01',
          label: '华东地区部',
          parent: { level: 'geo', value: '全球' },
        },
        {
          level: 'office',
          value: 'O01',
          label: '上海代表处',
          parent: { level: 'region-dept', value: 'R01' },
        },
      ],
    };

    expect(resolveIocRegionBackTarget(iocRegion, undefined, fullCandidates)).toBeUndefined();
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'geo-pc-code', level: 'geo', values: ['全球'] },
        fullCandidates,
      ),
    ).toBeUndefined();
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: [] },
        fullCandidates,
      ),
    ).toBeUndefined();

    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: ['R01'] },
        fullCandidates,
      ),
    ).toEqual({ values: ['全球'], level: 'geo' });

    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['O01'] },
        fullCandidates,
      ),
    ).toEqual({ values: ['R01'], level: 'region-dept' });

    // 地区部权限用户（无全球权限）：代表处仍可回到所属地区部，回到地区部后不可再返回
    const deptOnlyCandidates = {
      status: 'ready' as const,
      candidates: [
        { level: 'geo', value: '全球', label: '全球', disabled: true },
        { level: 'region-dept', value: 'R01', label: '华东地区部' },
        {
          level: 'office',
          value: 'O01',
          label: '上海代表处',
          parent: { level: 'region-dept', value: 'R01' },
        },
      ],
    };
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['O01'] },
        deptOnlyCandidates,
      ),
    ).toEqual({ values: ['R01'], level: 'region-dept' });
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: ['R01'] },
        deptOnlyCandidates,
      ),
    ).toBeUndefined();

    // 代表处无合法父节点但有全球权限时回退全球
    const orphanWithGlobal = {
      status: 'ready' as const,
      candidates: [
        { level: 'geo', value: '全球', label: '全球' },
        { level: 'region-dept', value: 'R01', label: '华东地区部', disabled: true },
        {
          level: 'office',
          value: 'O01',
          label: '上海代表处',
          parent: { level: 'region-dept', value: 'R01' },
        },
      ],
    };
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['O01'] },
        orphanWithGlobal,
      ),
    ).toEqual({ values: ['全球'], level: 'geo' });

    // 父节点与全球均不可选（或候选未就绪）时隐藏返回按钮
    const officeOnly = {
      status: 'ready' as const,
      candidates: [
        { level: 'region-dept', value: 'R01', label: '华东地区部', disabled: true },
        {
          level: 'office',
          value: 'O01',
          label: '上海代表处',
          parent: { level: 'region-dept', value: 'R01' },
        },
      ],
    };
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['O01'] },
        officeOnly,
      ),
    ).toBeUndefined();
    expect(
      resolveIocRegionBackTarget(
        iocRegion,
        { type: 'dimension', dimension: 'rep-office-code', level: 'office', values: ['O01'] },
        { status: 'loading' },
      ),
    ).toBeUndefined();

    // 两级无 geo 声明：非必填可清空回到顶层，必填则不可清空
    const twoLevelRegion = {
      ...iocRegion,
      defaultLevel: 'region-dept',
      hierarchy: iocRegion.hierarchy.slice(1),
    };
    const twoLevelCandidates = {
      status: 'ready' as const,
      candidates: [
        { level: 'region-dept', value: 'R01', label: '华东地区部' },
        {
          level: 'office',
          value: 'O01',
          label: '上海代表处',
          parent: { level: 'region-dept', value: 'R01' },
        },
      ],
    };
    expect(
      resolveIocRegionBackTarget(
        twoLevelRegion,
        { type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: ['R01'] },
        twoLevelCandidates,
      ),
    ).toEqual({ values: [], level: 'region-dept' });
    expect(
      resolveIocRegionBackTarget(
        { ...twoLevelRegion, selection: { mode: 'single', required: true } },
        { type: 'dimension', dimension: 'region-dept-code', level: 'region-dept', values: ['R01'] },
        twoLevelCandidates,
      ),
    ).toBeUndefined();
  });

  it('通用 hierarchyFilter 返回上一层级：顶层隐藏，非顶层回退上一级并优先采用有效父节点', (): void => {
    const area: typeof region = {
      id: 'area',
      type: 'dimension',
      dimension: 'country_code',
      hierarchy: [
        { id: 'country', dimension: 'country_code', label: '国家' },
        { id: 'province', dimension: 'province_code', label: '省' },
        { id: 'city', dimension: 'city_code', label: '市' },
      ],
      defaultLevel: 'country',
    };

    expect(resolveHierarchyBackTarget(area, undefined)).toBeUndefined();
    expect(
      resolveHierarchyBackTarget(area, {
        type: 'dimension',
        dimension: 'country_code',
        level: 'country',
        values: ['CN'],
      }),
    ).toBeUndefined();
    expect(
      resolveHierarchyBackTarget(area, {
        type: 'dimension',
        dimension: 'province_code',
        level: 'province',
        values: ['CN'],
      }),
    ).toEqual({ values: [], level: 'country' });
    expect(
      resolveHierarchyBackTarget(
        area,
        { type: 'dimension', dimension: 'city_code', level: 'city', values: ['HZ'] },
        {
          status: 'ready',
          candidates: [
            { level: 'province', value: 'ZJ', label: '浙江' },
            {
              level: 'city',
              value: 'HZ',
              label: '杭州',
              parent: { level: 'province', value: 'ZJ' },
            },
          ],
        },
      ),
    ).toEqual({ values: ['ZJ'], level: 'province' });
    expect(
      resolveHierarchyBackTarget(
        { ...area, selection: { mode: 'single', required: true } },
        { type: 'dimension', dimension: 'province_code', level: 'province', values: ['ZJ'] },
        { status: 'empty' },
      ),
    ).toBeUndefined();
  });
});
