import type { Page } from '@metriccanvas/page';
import {
  type FilterDeclaration,
  type Component,
  derivePageCapabilities,
  type DimensionFilterDeclaration,
  IOC_REGION_FILTER_ID,
  IOC_REGION_LEVELS,
  type NavigationTarget,
} from '@metriccanvas/page/internal';
import { describe, expect, it, vi } from 'vitest';
import type { DimensionValuesSnapshot, FilterValues } from '../../runtime/src';
import type { OfficeNavigationInput } from '../src/ioc-header/office-navigation';
import { IocNavigationController } from '../src/surface/ioc-navigation-controller';
import type { IocNavigationSnapshot, PageState, SessionInput } from '../src/surface/types';
import type { RuntimeViewEvent } from '../src/types';
import { requiredFixture } from '../../runtime/tests/required-fixture';

function makeIocPage(): Page {
  return {
    schemaVersion: '6.113',
    id: 'ioc-overview',
    layout: 'dashboard',
    meta: { title: 'IOC 驾驶舱' },
    dataSources: {},
    filters: [
      {
        id: IOC_REGION_FILTER_ID,
        type: 'dimension',
        dimension: 'region_code',
        label: '区域',
        treeSelection: 'level',
        hierarchy: [
          { id: IOC_REGION_LEVELS.regionDept, label: '地区部', dimension: 'region_code' },
          { id: IOC_REGION_LEVELS.office, label: '代表处', dimension: 'office_code' },
        ],
      },
    ],
    sections: [
      {
        id: 'hdr',
        components: [
          {
            id: 'ioc-h',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              components: [
                {
                  id: 'region-ctrl',
                  type: 'regionFilter',
                  props: {
                    officeNavigate: {
                      href: '/office-detail',
                      query: {},
                    },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  } as Page;
}

interface NavigationCall {
  href: string;
  office?: OfficeNavigationInput;
  entry?: { replace?: true; sourcePageId?: string };
}

interface IocHarness {
  page: Page;
  declarations: FilterDeclaration[];
  controller: IocNavigationController;
  events: RuntimeViewEvent[];
  messages: string[];
  writeDimension: import('vitest').Mock;
  navigateCalls: NavigationCall[];
  getSnapshot: () => IocNavigationSnapshot;
  setFilterValues: (next: FilterValues) => void;
  setCandidates: (next: DimensionValuesSnapshot) => void;
  setInitializing: (next: boolean) => void;
  setFilterEditingReadOnly: (next: boolean) => void;
}

function createHarness(
  options: {
    locationHref?: string;
    targetHref?: string;
    page?: Page;
    initializing?: boolean;
    filterEditingReadOnly?: boolean;
    filterValues?: FilterValues;
    candidates?: DimensionValuesSnapshot;
    hasRegionMapAdapter?: boolean;
  } = {},
): IocHarness {
  const page = options.page ?? makeIocPage();
  const declarations = page.filters ?? [];
  const events: RuntimeViewEvent[] = [];
  const messages: string[] = [];
  let initializing = options.initializing ?? false;
  let filterEditingReadOnly = options.filterEditingReadOnly ?? false;
  let filterValues: FilterValues = options.filterValues ?? new Map();
  let candidates: DimensionValuesSnapshot = options.candidates ?? { status: 'empty' };
  const writeDimension = vi.fn();
  const navigateCalls: NavigationCall[] = [];
  let snapshot: IocNavigationSnapshot = { regionURLIssue: '' };
  const pageState: PageState = {
    phase: 'ready',
    page,
    capabilities: derivePageCapabilities(page),
  };
  const controller = new IocNavigationController({
    getPageState: (): typeof pageState => pageState,
    getInitializing: (): boolean => initializing,
    getDeclarations: (): FilterDeclaration[] => declarations,
    getFilterValues: (): FilterValues => filterValues,
    getFilterEditingReadOnly: (): boolean => filterEditingReadOnly,
    getRegionMap: (): { geography: {} } | undefined =>
      options.hasRegionMapAdapter ? { geography: {} } : undefined,
    getPresentation: (): null => null,
    getEmit:
      (): ((event: RuntimeViewEvent) => number) =>
      (event): number =>
        events.push(event),
    sourceFilterCandidates: (): DimensionValuesSnapshot => candidates,
    writeDimension,
    targetResult: (target): { ok: true; href: string } => ({
      ok: true,
      href: options.targetHref ?? target.href,
    }),
    navigate: (href, _event, entry, office): number => navigateCalls.push({ href, entry, office }),
    textLink: (link): { label: string; href: string; onclick: () => void } => ({
      label: link.label,
      href: link.href,
      onclick: (): void => {},
    }),
    setNavigationMessage: (message): number => messages.push(message),
    getCurrentLocation: (): { href: string; baseURI: string } => ({
      href: options.locationHref ?? 'https://app.test/ioc-overview',
      baseURI: 'https://app.test/',
    }),
    onChange: (next): void => {
      snapshot = next;
    },
  });
  return {
    page,
    declarations,
    controller,
    events,
    messages,
    writeDimension,
    navigateCalls,
    getSnapshot: (): IocNavigationSnapshot => snapshot,
    setFilterValues: (next: FilterValues): void => {
      filterValues = next;
    },
    setCandidates: (next: DimensionValuesSnapshot): void => {
      candidates = next;
    },
    setInitializing: (next: boolean): void => {
      initializing = next;
    },
    setFilterEditingReadOnly: (next: boolean): void => {
      filterEditingReadOnly = next;
    },
  };
}

describe('surface/ioc-navigation-controller', (): void => {
  it('routes office-level header region selection to navigateOffice and region-level to writeDimension', (): void => {
    const h = createHarness({ targetHref: '/office-detail?office=O101' });
    const regionDecl = h.declarations[0] as DimensionFilterDeclaration;

    h.controller.selectHeaderDimension(regionDecl, ['R01'], IOC_REGION_LEVELS.regionDept);
    expect(h.writeDimension).toHaveBeenCalledWith(
      regionDecl,
      ['R01'],
      IOC_REGION_LEVELS.regionDept,
    );
    expect(h.navigateCalls).toHaveLength(0);

    h.controller.selectHeaderDimension(regionDecl, ['O101'], IOC_REGION_LEVELS.office);
    expect(h.navigateCalls).toHaveLength(1);
    expect(h.navigateCalls[0]).toMatchObject({
      href: '/office-detail?office=O101',
      office: expect.objectContaining({ value: 'O101' }),
    });
  });

  it('rejects same-address office navigation with NAVIGATION_INPUT_INVALID', (): void => {
    const h = createHarness({
      locationHref: 'https://app.test/ioc-overview?office=O101',
      targetHref: '/ioc-overview?office=O101',
    });
    const target: NavigationTarget = { href: '/ioc-overview', query: {} };
    h.controller.navigateOffice(
      target,
      new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'office_code',
            level: IOC_REGION_LEVELS.office,
            values: ['O101'],
          },
        ],
      ]),
    );
    expect(h.navigateCalls).toHaveLength(0);
    expect(h.messages.at(-1)).toBe('代表处下钻地址必须指向另一个页面');
    expect(h.events.at(-1)).toMatchObject({
      type: 'navigation-error',
      code: 'NAVIGATION_INPUT_INVALID',
    });
  });

  it('suppresses redundant URL feedback while pendingOffice is active for same document', (): void => {
    const h = createHarness();
    h.controller.setPendingOffice({ value: 'O101', forwardedKeys: ['office'] });
    const doc = { id: 'ioc-overview' };
    const applied: SessionInput = {
      document: doc,
      dataGateway: undefined,
      initialSearch: '',
      pageRevisionId: 'rev-1',
      execution: undefined,
    };
    const feedback: SessionInput = {
      ...applied,
      initialSearch: 'office=O101',
    };
    expect(h.controller.shouldIgnoreSessionFeedback(applied, feedback)).toBe(true);

    // Different document or cleared pendingOffice must not be ignored.
    expect(
      h.controller.shouldIgnoreSessionFeedback(applied, { ...feedback, document: { id: 'other' } }),
    ).toBe(false);
    h.controller.clearPendingOffice();
    expect(h.controller.shouldIgnoreSessionFeedback(applied, feedback)).toBe(false);
  });

  it('tracks regionURLIssue state updates cleanly', (): void => {
    const h = createHarness();
    h.controller.setRegionURLIssue('URL 指定的区域不在当前授权候选中');
    expect(h.getSnapshot().regionURLIssue).toBe('URL 指定的区域不在当前授权候选中');
    h.controller.setRegionURLIssue('');
    expect(h.getSnapshot().regionURLIssue).toBe('');
  });

  it('syncs mapBackHandler visibility and target with IOC region header selection', (): void => {
    const iocPage = makeIocPage();
    iocPage.filters = [
      {
        id: IOC_REGION_FILTER_ID,
        type: 'dimension',
        dimension: 'geo-pc-code',
        label: '区域',
        treeSelection: 'level',
        defaultLevel: 'geo',
        selection: { mode: 'single' },
        hierarchy: [
          { id: 'geo', label: '全球', dimension: 'geo-pc-code' },
          { id: IOC_REGION_LEVELS.regionDept, label: '地区部', dimension: 'region-dept-code' },
          { id: IOC_REGION_LEVELS.office, label: '代表处', dimension: 'rep-office-code' },
        ],
      },
    ];
    const mapComponent = {
      id: 'region-map',
      type: 'mapChart',
      layout: { span: 8 },
      data: { main: 'regions' },
      props: {
        map: 'world',
        nameField: 'org-key',
        valueField: 'value',
        hierarchyFilter: IOC_REGION_FILTER_ID,
        parentField: 'region-key',
        codeField: 'org-key',
      },
    } as Component;
    const h = createHarness({
      page: iocPage,
      candidates: {
        status: 'ready',
        candidates: [
          { level: 'geo', value: '全球', label: '全球' },
          {
            level: IOC_REGION_LEVELS.regionDept,
            value: 'R01',
            label: '华东地区部',
            parent: { level: 'geo', value: '全球' },
          },
          {
            level: IOC_REGION_LEVELS.office,
            value: 'O101',
            label: '上海代表处',
            parent: { level: IOC_REGION_LEVELS.regionDept, value: 'R01' },
          },
        ],
      },
    });
    const regionDecl = h.declarations[0] as DimensionFilterDeclaration;

    // 全球或未选态隐藏返回按钮
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();
    h.setFilterValues(
      new Map([
        [
          IOC_REGION_FILTER_ID,
          { type: 'dimension', dimension: 'geo-pc-code', level: 'geo', values: ['全球'] },
        ],
      ]),
    );
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();

    // 页头选中地区部后显示返回按钮，点击切回全球
    h.setFilterValues(
      new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'region-dept-code',
            level: IOC_REGION_LEVELS.regionDept,
            values: ['R01'],
          },
        ],
      ]),
    );
    const backFromDept = h.controller.mapBackHandler(mapComponent);
    expect(backFromDept).toBeTypeOf('function');
    backFromDept?.();
    expect(h.writeDimension).toHaveBeenLastCalledWith(regionDecl, ['全球'], 'geo');

    // 选中代表处后点击返回优先回到所属地区部
    h.setFilterValues(
      new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'rep-office-code',
            level: IOC_REGION_LEVELS.office,
            values: ['O101'],
          },
        ],
      ]),
    );
    const backFromOffice = h.controller.mapBackHandler(mapComponent);
    expect(backFromOffice).toBeTypeOf('function');
    backFromOffice?.();
    expect(h.writeDimension).toHaveBeenLastCalledWith(
      regionDecl,
      ['R01'],
      IOC_REGION_LEVELS.regionDept,
    );

    // 页头恢复全球后按钮再次隐藏
    h.setFilterValues(
      new Map([
        [
          IOC_REGION_FILTER_ID,
          { type: 'dimension', dimension: 'geo-pc-code', level: 'geo', values: ['全球'] },
        ],
      ]),
    );
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();
  });

  it('hides or blocks mapBackHandler under permission restriction, read-only, and initializing states', (): void => {
    const iocPage = makeIocPage();
    iocPage.filters = [
      {
        id: IOC_REGION_FILTER_ID,
        type: 'dimension',
        dimension: 'geo-pc-code',
        label: '区域',
        treeSelection: 'level',
        defaultLevel: 'geo',
        selection: { mode: 'single' },
        hierarchy: [
          { id: 'geo', label: '全球', dimension: 'geo-pc-code' },
          { id: IOC_REGION_LEVELS.regionDept, label: '地区部', dimension: 'region-dept-code' },
          { id: IOC_REGION_LEVELS.office, label: '代表处', dimension: 'rep-office-code' },
        ],
      },
    ];
    const mapComponent = {
      id: 'region-map',
      type: 'mapChart',
      layout: { span: 8 },
      props: {
        map: 'world',
        nameField: 'org-key',
        valueField: 'value',
        hierarchyFilter: IOC_REGION_FILTER_ID,
      },
    } as Component;
    const h = createHarness({
      page: iocPage,
      filterValues: new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'rep-office-code',
            level: IOC_REGION_LEVELS.office,
            values: ['O101'],
          },
        ],
      ]),
      candidates: {
        status: 'ready',
        candidates: [
          { level: 'geo', value: '全球', label: '全球' },
          { level: IOC_REGION_LEVELS.regionDept, value: 'R01', label: '华东地区部' },
          {
            level: IOC_REGION_LEVELS.office,
            value: 'O101',
            label: '上海代表处',
            parent: { level: IOC_REGION_LEVELS.regionDept, value: 'R01' },
          },
        ],
      },
    });

    const cachedHandler = h.controller.mapBackHandler(mapComponent);
    expect(cachedHandler).toBeTypeOf('function');

    h.setInitializing(true);
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();
    cachedHandler?.();
    expect(h.writeDimension).not.toHaveBeenCalled();

    h.setInitializing(false);
    h.setFilterEditingReadOnly(true);
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();

    // 无上级权限（父地区部与全球均禁用）隐藏返回按钮
    h.setFilterEditingReadOnly(false);
    h.setCandidates({
      status: 'ready',
      candidates: [
        { level: 'geo', value: '全球', label: '全球', disabled: true },
        { level: IOC_REGION_LEVELS.regionDept, value: 'R01', label: '华东地区部', disabled: true },
        {
          level: IOC_REGION_LEVELS.office,
          value: 'O101',
          label: '上海代表处',
          parent: { level: IOC_REGION_LEVELS.regionDept, value: 'R01' },
        },
      ],
    });
    expect(h.controller.mapBackHandler(mapComponent)).toBeUndefined();

    // 页头声明 readOnly: true 时隐藏
    const readOnlyPage = makeIocPage();
    const header = requiredFixture(
      requiredFixture(readOnlyPage.sections[0], 'first section').components[0],
      'header',
    );
    if (header.type === 'iocHeader') {
      header.props.readOnly = true;
    }
    const readOnlyHarness = createHarness({
      page: readOnlyPage,
      filterValues: new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'region-dept-code',
            level: IOC_REGION_LEVELS.regionDept,
            values: ['R01'],
          },
        ],
      ]),
      candidates: {
        status: 'ready',
        candidates: [{ level: IOC_REGION_LEVELS.regionDept, value: 'R01', label: '华东地区部' }],
      },
    });
    expect(readOnlyHarness.controller.mapBackHandler(mapComponent)).toBeUndefined();
  });

  it('supports regionMapActive writeFilter maps and generic hierarchyFilter maps', (): void => {
    const iocPage = makeIocPage();
    iocPage.filters = [
      {
        id: IOC_REGION_FILTER_ID,
        type: 'dimension',
        dimension: 'geo-pc-code',
        label: '区域',
        treeSelection: 'level',
        defaultLevel: 'geo',
        hierarchy: [
          { id: 'geo', label: '全球', dimension: 'geo-pc-code' },
          { id: IOC_REGION_LEVELS.regionDept, label: '地区部', dimension: 'region-dept-code' },
        ],
      },
      {
        id: 'area',
        type: 'dimension',
        dimension: 'country_code',
        label: '地理区域',
        defaultLevel: 'country',
        hierarchy: [
          { id: 'country', label: '国家', dimension: 'country_code' },
          { id: 'province', label: '省份', dimension: 'province_code' },
        ],
      },
    ];
    const h = createHarness({
      page: iocPage,
      hasRegionMapAdapter: true,
      filterValues: new Map([
        [
          IOC_REGION_FILTER_ID,
          {
            type: 'dimension',
            dimension: 'region-dept-code',
            level: IOC_REGION_LEVELS.regionDept,
            values: ['R01'],
          },
        ],
        [
          'area',
          { type: 'dimension', dimension: 'province_code', level: 'province', values: ['CN'] },
        ],
      ]),
      candidates: {
        status: 'ready',
        candidates: [
          { level: 'geo', value: '全球', label: '全球' },
          { level: IOC_REGION_LEVELS.regionDept, value: 'R01', label: '华东地区部' },
        ],
      },
    });

    const actionBoundMap = {
      id: 'global-map',
      type: 'mapChart',
      layout: { span: 8 },
      props: {
        map: 'world',
        nameField: 'org-key',
        valueField: 'value',
        actions: [
          {
            on: 'click',
            writeFilter: IOC_REGION_FILTER_ID,
            field: 'org-key',
            level: IOC_REGION_LEVELS.regionDept,
          },
        ],
      },
    } as Component;
    h.controller.mapBackHandler(actionBoundMap)?.();
    expect(h.writeDimension).toHaveBeenLastCalledWith(h.declarations[0], ['全球'], 'geo');

    const genericMap = {
      id: 'area-map',
      type: 'mapChart',
      layout: { span: 8 },
      props: {
        map: 'world',
        nameField: 'area-name',
        valueField: 'value',
        hierarchyFilter: 'area',
      },
    } as Component;
    h.controller.mapBackHandler(genericMap)?.();
    expect(h.writeDimension).toHaveBeenLastCalledWith(h.declarations[1], [], 'country');
  });
});
