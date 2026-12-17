import { describe, expect, it, vi } from 'vitest';
import type {
  Component,
  DataSnapshot,
  Page,
  Row,
  TableColumn,
  TableComponent,
} from '@metriccanvas/page/internal';
import type { NamedDataSlots } from '../../../widgets/src/shared/component-data';
import { progressiveSlotData, usableTableProgress } from '../../src/table/screen-progress';
import { createRetainedScreenData } from '../../src/component-dispatch/retained-screen-data';
import { SurfaceTableBindings } from '../../src/surface/table-bindings';
import type { SurfaceExportSnapshot, SurfaceLifecycleSnapshot } from '../../src/surface/types';
import { requiredFixture } from '../../../runtime/tests/required-fixture';

const table = {
  id: 'table',
  type: 'table',
  data: { main: 'a', supplement: 'b' },
  props: { columns: [] },
} as unknown as TableComponent;
const view = { pageIndex: 0, sort: [], headerFilters: {} };
const data: NamedDataSlots = {
  main: {
    sourceStatus: 'ready',
    fields: {},
    snapshot: { status: 'ready', rows: [{ key: 'A', value: 10 }] },
  },
  supplement: { sourceStatus: 'loading', fields: {}, snapshot: { status: 'ready', rows: [] } },
};

it('reveals a fresh main slot without mixing in a retained supplementary receipt', (): void => {
  const cache = createRetainedScreenData();
  cache.read(table, data, { status: 'ready', rows: [] });
  const partial = requiredFixture(progressiveSlotData(table, data, view), 'partial slot data');
  expect(partial.main?.snapshot.rows).toEqual([{ key: 'A', value: 10 }]);
  expect(partial.supplement?.snapshot.rows).toEqual([]);
  expect(cache.read(table, partial, { status: 'loading' }).retained).toBe(false);
  expect(partial.main?.progress).toBeDefined();
});

it('does not apply pending column values to local sorting, filtering, search or row visibility', (): void => {
  const progress = {
    snapshot: { status: 'ready' as const, rows: [{ value: null }] },
    pendingFields: ['value'],
  };
  expect(
    usableTableProgress(table, progress, { ...view, sort: [{ field: 'value', direction: 'asc' }] }),
  ).toBeUndefined();
  expect(
    usableTableProgress(table, progress, {
      ...view,
      headerFilters: { value: { mode: 'select', values: [1] } },
    }),
  ).toBeUndefined();
  expect(
    usableTableProgress(table, progress, { ...view, search: { fields: ['value'], query: 'x' } }),
  ).toBeUndefined();
  expect(usableTableProgress(table, progress, view)).toBe(progress);
  expect(
    progressiveSlotData(
      {
        ...table,
        props: {
          ...table.props,
          rowVisibleWhen: { op: 'eq', left: { field: 'value' }, right: { value: 1 } },
        },
      } as unknown as Component,
      data,
      view,
    ),
  ).toBeUndefined();
});

it('allows main-only sort while deferring a sort bound to a waiting supplementary slot', (): void => {
  const withColumns = {
    ...table,
    props: {
      columns: [
        { title: 'Main', field: 'value' },
        { title: 'Extra', field: { data: 'supplement', field: 'extra' } },
      ],
    },
  } as unknown as TableComponent;
  expect(
    progressiveSlotData(withColumns, data, {
      ...view,
      sort: [{ field: 'value', direction: 'asc' }],
    }),
  ).toBeDefined();
  expect(
    progressiveSlotData(withColumns, data, {
      ...view,
      sort: [{ field: 'extra', direction: 'asc' }],
    }),
  ).toBeUndefined();
});

interface ProgressiveTableColumns {
  readyLinkCol: TableColumn;
  pendingParamLinkCol: TableColumn;
  selectionCol: TableColumn;
  detailCol: TableColumn;
}

function buildProgressiveTableColumns(): ProgressiveTableColumns {
  return {
    readyLinkCol: {
      field: 'project-name',
      title: '项目名称',
      link: true,
      navigate: {
        href: '/pages/project-detail',
        query: { 'project-id': { source: 'row', field: 'project-id' } },
      },
    },
    pendingParamLinkCol: {
      field: 'project-name',
      title: '依赖未返回字段的链接',
      link: true,
      navigate: {
        href: '/pages/status-detail',
        query: {
          'project-id': { source: 'row', field: 'project-id' },
          'project-status': { source: 'row', field: 'project-status' },
        },
      },
    },
    selectionCol: {
      field: 'project-id',
      title: '编号',
      selection: { writes: { project: { field: 'project-id' } } },
    },
    detailCol: {
      field: 'project-name',
      title: '详情弹窗',
      link: true,
      openDetail: { surface: 'modal', fields: [{ label: '状态', field: 'project-status' }] },
    },
  };
}

function buildProgressiveTablePage(): Page {
  return {
    id: 'test-page',
    dataSources: {
      projects: {
        fields: {
          'project-id': { type: 'string', role: 'dimension' },
          'project-name': { type: 'string', role: 'dimension' },
          'project-status': { type: 'string', role: 'dimension' },
        },
        source: { type: 'inline', rows: [] },
      },
    },
    sections: [],
  } as unknown as Page;
}

interface ProgressiveBindingsOptions {
  component: TableComponent;
  snapshots: Map<string, DataSnapshot>;
  lifecycle: SurfaceLifecycleSnapshot;
  progress?: {
    snapshot: Extract<DataSnapshot, { status: 'ready' }>;
    pendingFields: readonly string[];
  };
  navigateTarget: import('vitest').Mock;
  targetHref: (target: { href: string }, row: Row) => string;
}

function buildProgressiveBindings({
  component,
  snapshots,
  lifecycle,
  progress,
  navigateTarget,
  targetHref,
}: ProgressiveBindingsOptions): SurfaceTableBindings {
  return new SurfaceTableBindings({
    rowScopeInstanceId: 'inst-1',
    getLifecycleState: (): SurfaceLifecycleSnapshot => lifecycle,
    getExportState: (): SurfaceExportSnapshot => ({ tableExportStates: {} }) as SurfaceExportSnapshot,
    getDisplaySnapshot: (): undefined => undefined,
    getPresentation: (): null => null,
    getStream: (): never =>
      ({
        getScreenProgress: (id: string): typeof progress => (id === 'projects' ? progress : undefined),
        getQueryPageSize: (): number => 10,
      }) as never,
    getActiveGateway: (): { fetchData: import('vitest').Mock } => ({ fetchData: vi.fn() }),
    getTableController: (): never =>
      ({
        render: (): {
          pageIndex: number;
          sort: never[];
          headerFilters: Record<string, never>;
        } => ({ pageIndex: 0, sort: [], headerFilters: {} }),
        columnEligible: (): boolean => true,
      }) as never,
    writeManyFilters: vi.fn(),
    componentSnapshots: (): Map<string, DataSnapshot> =>
      new Map(
        Object.entries(component.data).map(([slot, sourceId]): [string, DataSnapshot] => [
          slot,
          snapshots.get(sourceId) ?? ({ status: 'loading' } as DataSnapshot),
        ]),
      ),
    componentCapability: (): never => ({ actions: true }) as never,
    actionAllowed: (): true => true,
    componentHref: (): undefined => undefined,
    componentOpenDetail: (): undefined => undefined,
    urlSync: { navigateTarget, targetHref } as never,
    detailModal: { openDetailFor: vi.fn() } as never,
    exportController: {} as never,
  });
}

describe('progressive table hyperlink navigation', (): void => {
  interface TableHarness {
    bindings: SurfaceTableBindings;
    component: TableComponent;
    readyLinkCol: TableColumn;
    pendingParamLinkCol: TableColumn;
    selectionCol: TableColumn;
    detailCol: TableColumn;
    navigateTarget: import('vitest').Mock;
  }

  function createTableHarness(options: {
    mainSnapshot: DataSnapshot;
    extraSnapshot?: DataSnapshot;
    progress?: {
      snapshot: Extract<DataSnapshot, { status: 'ready' }>;
      pendingFields: readonly string[];
    };
  }): TableHarness {
    const columns = buildProgressiveTableColumns();
    const { readyLinkCol, pendingParamLinkCol, selectionCol, detailCol } = columns;
    const component = {
      id: 'projects-table',
      type: 'table',
      layout: { span: 12 },
      data: options.extraSnapshot
        ? { main: 'projects', extra: 'extra-slot' }
        : { main: 'projects' },
      props: {
        rowKey: 'project-id',
        pagination: { mode: 'query' },
        columns: [readyLinkCol, pendingParamLinkCol, selectionCol, detailCol],
      },
    } as unknown as TableComponent;
    const navigateTarget = vi.fn();
    const targetHref = vi.fn(
      (target: { href: string }, row: Row): string =>
        `${target.href}?project-id=${String(row['project-id'] ?? '')}`,
    );
    const snapshots = new Map<string, DataSnapshot>([['projects', options.mainSnapshot]]);
    if (options.extraSnapshot) {
      snapshots.set('extra-slot', options.extraSnapshot);
    }
    const page = buildProgressiveTablePage();
    const lifecycle = {
      pageState: { phase: 'ready', page, capabilities: { components: {} } },
      initializing: false,
      snapshots,
      filterValues: new Map(),
      pageParams: new Map(),
      declarations: [],
      tableRevision: 0,
      tablePageSizes: {},
    } as unknown as SurfaceLifecycleSnapshot;
    const bindings = buildProgressiveBindings({
      component,
      snapshots,
      lifecycle,
      progress: options.progress,
      navigateTarget,
      targetHref,
    });
    return {
      bindings,
      component,
      readyLinkCol,
      pendingParamLinkCol,
      selectionCol,
      detailCol,
      navigateTarget,
    };
  }

  it('allows clicking a ready hyperlink column while unrelated columns are still loading', (): void => {
    const row: Row = { 'project-id': 'P001', 'project-name': '测试项目1', 'project-status': null };
    const {
      bindings,
      component,
      readyLinkCol,
      pendingParamLinkCol,
      selectionCol,
      detailCol,
      navigateTarget,
    } = createTableHarness({
      mainSnapshot: { status: 'loading' },
      progress: {
        snapshot: { status: 'ready', rows: [row] },
        pendingFields: ['project-status'],
      },
    });

    expect(bindings.tableInteractionGate(component, row, readyLinkCol)).toEqual({
      eligible: true,
      enabled: true,
    });
    expect(bindings.tableInteractionGate(component, row, pendingParamLinkCol)).toEqual({
      eligible: true,
      enabled: false,
    });
    expect(bindings.tableInteractionGate(component, row, selectionCol)).toEqual({
      eligible: true,
      enabled: false,
    });
    expect(bindings.tableInteractionGate(component, row, detailCol)).toEqual({
      eligible: true,
      enabled: false,
    });

    const event = { preventDefault: vi.fn(), currentTarget: {} } as unknown as MouseEvent;
    bindings.handleTableLink(component, row, event, readyLinkCol);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(navigateTarget).toHaveBeenCalledWith(readyLinkCol.navigate, row, event);
  });

  it('allows clicking a ready hyperlink column when a supplement query failed', (): void => {
    const row: Row = { 'project-id': 'P011', 'project-name': '测试项目11', 'project-status': null };
    const { bindings, component, readyLinkCol, pendingParamLinkCol, navigateTarget } =
      createTableHarness({
        mainSnapshot: { status: 'error', error: { code: 'DQE_FORBIDDEN', message: 'failed' } },
        progress: {
          snapshot: { status: 'ready', rows: [row] },
          pendingFields: ['project-status'],
        },
      });

    expect(bindings.tableInteractionGate(component, row, readyLinkCol)).toEqual({
      eligible: true,
      enabled: true,
    });
    // Supplement already failed (not loading anymore), so optional row query params no longer block navigation.
    expect(bindings.tableInteractionGate(component, row, pendingParamLinkCol)).toEqual({
      eligible: true,
      enabled: true,
    });

    const event = { preventDefault: vi.fn(), currentTarget: {} } as unknown as MouseEvent;
    bindings.handleTableLink(component, row, event, readyLinkCol);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(navigateTarget).toHaveBeenCalledWith(readyLinkCol.navigate, row, event);
  });

  it('allows ready hyperlinks in multi-slot tables while a secondary slot is loading or failed', (): void => {
    const row: Row = {
      'project-id': 'P020',
      'project-name': '测试项目20',
      'project-status': '进行中',
    };
    const { bindings, component, readyLinkCol, selectionCol, detailCol, navigateTarget } =
      createTableHarness({
        mainSnapshot: { status: 'ready', rows: [row] },
        extraSnapshot: { status: 'error', error: { code: 'DQE_TIMEOUT', message: 'timeout' } },
      });

    expect(bindings.tableInteractionGate(component, row, readyLinkCol)).toEqual({
      eligible: true,
      enabled: true,
    });
    expect(bindings.tableInteractionGate(component, row, selectionCol)).toEqual({
      eligible: true,
      enabled: false,
    });
    expect(bindings.tableInteractionGate(component, row, detailCol)).toEqual({
      eligible: true,
      enabled: false,
    });

    const event = { preventDefault: vi.fn(), currentTarget: {} } as unknown as MouseEvent;
    bindings.handleTableLink(component, row, event, readyLinkCol);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(navigateTarget).toHaveBeenCalledWith(readyLinkCol.navigate, row, event);
  });

  it('keeps row-conditioned navigation gated when its condition references a pending field', (): void => {
    const row: Row = { 'project-id': 'P030', 'project-name': '测试项目30', 'project-status': null };
    const { bindings, component } = createTableHarness({
      mainSnapshot: { status: 'loading' },
      progress: {
        snapshot: { status: 'ready', rows: [row] },
        pendingFields: ['project-status'],
      },
    });
    const conditionalCol: TableColumn = {
      field: 'project-name',
      title: '条件链接',
      link: true,
      navigate: {
        href: '/pages/project-detail',
        visibleWhen: { row: 'project-status', op: 'isNull' },
        query: { 'project-id': { source: 'row', field: 'project-id' } },
      },
    };
    expect(bindings.tableInteractionGate(component, row, conditionalCol)).toEqual({
      eligible: false,
      enabled: false,
    });
  });
});
