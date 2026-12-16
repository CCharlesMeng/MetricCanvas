import { afterEach, expect, it, vi } from 'vitest';
import { parsePage, type Page } from '@metriccanvas/page';
import {
  derivePageCapabilities,
  flattenPageComponents,
  type Component,
  type DataSnapshot,
  type Row,
  type TableComponent,
} from '@metriccanvas/page/internal';
import filters from '../../../../page/fixtures/contract-valid/filters-page.json';
import organizations from '../../../../page/fixtures/contract-valid/ioc-header-controls.json';
import map from '../../../../page/fixtures/contract-valid/map-page.json';
import chart from '../../../../page/fixtures/contract-valid/partner-health-interactions.json';
import buttons from '../../../../page/fixtures/contract-valid/page-visibility-region-linkage.json';
import { compilePresentation } from '../../../runtime/src/internal';
import { createTableController } from '../../src/table/controller';
import {
  SurfaceComponentBindings,
  type ComponentBindingsDeps,
} from '../../src/surface/component-bindings';
import { initialLifecycleSnapshot } from '../../src/surface/page-document-init';
import {
  inlineGateway,
  type SurfaceExportSnapshot,
  type PresentationResult,
} from '../../src/surface/types';
import type { TableRenderBinding } from '../../src/component-dispatch/component-render';

const cleanups = new Set<() => void>();
afterEach((): void => {
  for (const dispose of cleanups) {
    dispose();
  }
  cleanups.clear();
});

class Surface {
  readonly page: Page;
  readonly lifecycle = initialLifecycleSnapshot();
  readonly snapshots = new Map<string, DataSnapshot>();
  readonly writeFilter = vi.fn();
  readonly writeManyFilters = vi.fn();
  readonly openDetailFor = vi.fn();
  readonly exportTable = vi.fn();
  readonly cancelTableExport = vi.fn();
  readonly handleMapHierarchyClick = vi.fn().mockReturnValue(true);
  readonly tableController: ReturnType<typeof createTableController>;
  readonly bindings: SurfaceComponentBindings;

  constructor(document: unknown) {
    const parsed = parsePage(document);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const page = parsed.page;
    this.page = page;
    this.lifecycle.pageState = { phase: 'ready', page, capabilities: derivePageCapabilities(page) };
    this.lifecycle.declarations = page.filters ?? [];
    this.lifecycle.snapshots = this.snapshots;
    this.lifecycle.initializing = false;
    const presentation = compilePresentation(page);
    this.tableController = createTableController(
      page,
      (): null => null,
      vi.fn(),
      (): Surface['lifecycle']['filterValues'] => this.lifecycle.filterValues,
    );
    cleanups.add(this.tableController.dispose);
    this.bindings = new SurfaceComponentBindings({
      rowScopeInstanceId: 'surface',
      getLifecycleState: (): Surface['lifecycle'] => this.lifecycle,
      getExportState: (): SurfaceExportSnapshot => ({
        tableExportStates: {},
        reportExportActive: undefined,
        reportExportMessage: '',
        reportExportError: undefined,
      }),
      getDisplaySnapshot: (): undefined => undefined,
      getPresentation: (): PresentationResult =>
        presentation.evaluate({
          filters: this.lifecycle.filterValues,
          filterRevision: this.lifecycle.filterRevision,
        }),
      getStream: (): null => null,
      getActiveGateway: (): typeof inlineGateway => inlineGateway,
      getTableController: (): Surface['tableController'] => this.tableController,
      writeFilter: this.writeFilter,
      writeManyFilters: this.writeManyFilters,
      urlSync: {} as ComponentBindingsDeps['urlSync'],
      iocNav: {
        handleMapHierarchyClick: this.handleMapHierarchyClick,
      } as unknown as ComponentBindingsDeps['iocNav'],
      detailModal: {
        openDetailFor: this.openDetailFor,
      } as unknown as ComponentBindingsDeps['detailModal'],
      exportController: {
        exportTable: this.exportTable,
        cancelTableExport: this.cancelTableExport,
      } as unknown as ComponentBindingsDeps['exportController'],
    });
  }

  component(id: string): Component {
    const component = flattenPageComponents(this.page).find((item): boolean => item.id === id);
    if (!component) {
      throw Error(id);
    }
    return component;
  }

  table(id: string): TableComponent {
    const component = this.component(id);
    if (component.type !== 'table') {
      throw Error('expected a table');
    }
    return component;
  }

  binding(table: TableComponent): TableRenderBinding {
    const binding = this.bindings.nestedRender(this.page).table(table);
    if (!binding) {
      throw Error('missing table binding');
    }
    return binding;
  }
}

it('publishes one atomic selection, ignores stale indexes and restores the selected cell from applied filters', (): void => {
  const surface = new Surface(filters);
  const table = surface.table('orders-table');
  const [column] = table.props.columns;
  if (column.kind === 'group') {
    throw Error('expected a leaf');
  }
  const row = { region: '东区', city: '上海', amount: 30 };
  surface.snapshots.set('orders', { status: 'ready', rows: [row] });
  const binding = surface.binding(table);
  expect(binding.selectedCell).toBeUndefined();
  surface.lifecycle.initializing = true;
  binding.oncellselect({ rowIndex: 0, column });
  surface.lifecycle.initializing = false;
  binding.oncellselect({ rowIndex: 1, column });
  expect(surface.writeManyFilters).not.toHaveBeenCalled();
  binding.oncellselect({ rowIndex: 0, column });
  const expected = [
    ['region', { type: 'dimension', dimension: 'city', level: 'city-level', values: ['东区'] }],
    ['city', { type: 'dimension', dimension: 'city', values: ['上海'] }],
  ] as const;
  expect(surface.writeManyFilters).toHaveBeenCalledExactlyOnceWith(expected);
  surface.lifecycle.filterValues = new Map(surface.writeManyFilters.mock.calls[0][0]);
  expect(surface.binding(table).selectedCell).toEqual({ rowIndex: 0, columnField: 'region' });
  surface.snapshots.set('orders', { status: 'ready', rows: [{ ...row, region: null }] });
  binding.oncellselect({ rowIndex: 0, column });
  expect(surface.writeManyFilters).toHaveBeenCalledTimes(1);
  expect(surface.binding(table).selectedCell).toBeUndefined();
});

it('uses the selected hierarchy level and keeps table exports tied to the owning component', (): void => {
  const surface = new Surface(organizations);
  const table = surface.table('organization-entry');
  const column = table.props.columns[1];
  if (column.kind === 'group') {
    throw Error('leaf required');
  }
  const row = { 'office-value': 'SH', 'office-name': '上海', 'department-value': 'CN' };
  surface.snapshots.set('organizations', { status: 'ready', rows: [row] });
  const binding = surface.binding(table);
  binding.oncellselect({ rowIndex: 0, row, column });
  expect(surface.writeManyFilters).toHaveBeenCalledWith([
    ['region', expect.objectContaining({ level: 'office', values: ['SH'] })],
  ]);
  binding.onexport?.();
  binding.oncancelexport?.();
  expect(surface.exportTable).toHaveBeenCalledWith(table);
  expect(surface.cancelTableExport).toHaveBeenCalledWith(table.id);
});

it('retains remote totals and avoids paging an already sliced query result', (): void => {
  const surface = new Surface(filters);
  const table = surface.table('paged-table');
  expect(surface.binding(table).pagination).toBeUndefined();
  const rows = [{ sku: 'a', qty: 2 }];
  surface.snapshots.set('paged', { status: 'ready', rows, totalCount: 70 });
  const nested = surface.bindings.nestedRender(surface.page);
  expect(nested.data(table).main?.snapshot.rows).toEqual(rows);
  expect(nested.table(table)?.pagination).toEqual({ pageSize: 20, totalCount: 70 });
  surface.lifecycle.tablePageSizes = { [table.id]: 50 };
  expect(nested.table(table)?.pagination).toEqual({ pageSize: 50, totalCount: 70 });
  surface.snapshots.set('paged', { status: 'empty', totalCount: 0 });
  expect(nested.table(table)?.pagination).toEqual({ pageSize: 50, totalCount: 0 });
});

it('paginates complete rows once after filtering and keeps the original snapshot for diagnostics', (): void => {
  const surface = new Surface(organizations);
  const table = surface.table('organization-entry');
  const rows = Array.from(
    { length: 26 },
    (_, i): Row => ({
      'office-name': i === 0 ? '杭州' : '上海',
      'office-value': String(i),
    }),
  );
  const snapshot = { status: 'ready' as const, rows };
  surface.snapshots.set('organizations', snapshot);
  surface.lifecycle.filterValues = new Map([['search', { type: 'search', query: '上海' }]]);
  const nested = surface.bindings.nestedRender(surface.page);
  // Use the current session window, as PageLifecycleController.syncTableState does.
  surface.lifecycle.tablePageSizes = surface.tableController.captureTables(
    surface.page.sections,
  ).pageSizes;
  expect(nested.table(table)?.pagination).toEqual({ pageSize: 20, totalCount: 25 });
  const slot = nested.data(table).main;
  if (!slot) {
    throw Error('missing slot');
  }
  expect(slot.snapshot.rows).toEqual(rows.slice(1, 21));
  expect(slot.diagnostics?.snapshot).toBe(snapshot);
  surface.binding(table).onpage(1);
  expect(nested.data(table).main?.snapshot.rows).toEqual(rows.slice(21));
  expect(snapshot.rows).toHaveLength(26);
  expect(nested.onchartclick(table)).toBeUndefined();
  expect(nested.onmetriclink(table)).toBeUndefined();
});

it('routes hierarchy clicks to the map controller and restricts rows to the chosen parent', (): void => {
  const surface = new Surface(map);
  const component = surface.component('china-map');
  const nested = surface.bindings.nestedRender(surface.page);
  expect(nested.snapshot(component)).toMatchObject({ status: 'loading' });
  const city = { level: 'city', code: 'SH', parent: 'CN', name: '上海' };
  surface.snapshots.set('regions', {
    status: 'ready',
    rows: [city, { ...city, parent: 'XX', code: 'YY' }],
  });
  surface.lifecycle.filterValues = new Map([
    ['area', { type: 'dimension', level: 'city', dimension: 'city_code', values: ['CN'] }],
  ]);
  expect(nested.data(component).main?.snapshot.rows).toEqual([city]);
  nested.onchartclick(component)?.(city);
  expect(surface.handleMapHierarchyClick).toHaveBeenCalledWith(component, city);
  expect(surface.writeFilter).not.toHaveBeenCalled();
});

it('keeps button writes and chart detail actions behind the applied presentation gate', (): void => {
  const surface = new Surface(buttons);
  const button = surface.component('show-more');
  const nested = surface.bindings.nestedRender(surface.page);
  expect(nested.table(button)).toBeUndefined();
  expect(nested.data(button)).toEqual({});
  const click = nested.onchartclick(button);
  surface.lifecycle.initializing = true;
  click?.({});
  expect(surface.writeFilter).not.toHaveBeenCalled();
  surface.lifecycle.initializing = false;
  click?.({});
  expect(surface.writeFilter).toHaveBeenCalledWith(
    'mode',
    expect.objectContaining({ values: ['extended'] }),
  );
  const details = new Surface(chart);
  const regional = details.component('regional-chart');
  const row = { region: '东区' };
  details.bindings.chartClickHandler(regional)?.(row);
  expect(details.openDetailFor).toHaveBeenCalledWith(
    regional,
    expect.objectContaining({ openDetail: expect.any(Object) }),
    row,
  );
  details.lifecycle.pageState = { phase: 'loading' };
  expect(details.bindings.chartClickHandler(regional)).toBeUndefined();
});
