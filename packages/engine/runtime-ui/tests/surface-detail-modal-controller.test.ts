import { describe, expect, it, vi } from 'vitest';
import type { Page } from '@metriccanvas/page';
import {
  type Component,
  derivePageCapabilities,
  type DataSnapshot,
  type PageParamValue,
  type OpenDetailAction,
  type Row,
  type TableComponent,
} from '@metriccanvas/page/internal';
import {
  detailHasTable,
  DetailModalController,
} from '../src/surface/detail-modal-controller';
import {
  type DetailModalSnapshot,
  inlineGateway,
  type PageState,
  type PresentationResult,
} from '../src/surface/types';
import type { FilterValue } from '../../runtime/src';
import type { Presentation } from '../../runtime/src/internal';
import type { RuntimeDataGateway } from '@metriccanvas/data-execution';

function makeTableComponent(): TableComponent {
  return {
    id: 'tbl-1',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'src' },
    props: {
      title: '订单明细',
      rowKey: 'id',
      columns: [{ field: 'name', title: '名称' }],
    },
  } as TableComponent;
}

function makeFieldDetailAction(): OpenDetailAction {
  return {
    on: 'click',
    openDetail: {
      surface: 'modal',
      title: '详情：{name}',
      fields: [{ label: '名称', field: 'name' }],
    },
  };
}

function createHarness(options: {
  allowed?: boolean;
  visibleRows?: Row[];
  page?: Page;
} = {}): {
  controller: DetailModalController;
  getSnapshot: () => DetailModalSnapshot;
  setAllowed: (next: boolean) => void;
  setVisibleRows: (next: Row[]) => void;
} {
  let allowed = options.allowed ?? true;
  let visibleRows: Row[] = options.visibleRows ?? [{ id: '1', name: 'Alpha' }];
  let snapshot: DetailModalSnapshot = {
    openDetail: undefined,
    detailSnapshots: new Map(),
    detailFilters: new Map(),
    detailOrigin: undefined,
    detailGeneration: 0,
  };
  const page =
    options.page ??
    ({
      schemaVersion: '6.113',
      id: 'p1',
      meta: { title: 'P1' },
      dataSources: {},
      sections: [],
    } as Page);
  const pageState: PageState = {
    phase: 'ready',
    page,
    capabilities: derivePageCapabilities(page),
  };
  const presentation = {} as PresentationResult;
  const controller = new DetailModalController({
    getPageState: (): typeof pageState => pageState,
    getDeclarationPage: (): Page => page,
    getSnapshots: (): Map<string, DataSnapshot> => new Map(),
    getFilterValues: (): Map<string, FilterValue> => new Map(),
    getPageParams: (): Map<string, PageParamValue> => new Map(),
    getPreparingFilters: (): never[] => [],
    getActiveGateway: (): RuntimeDataGateway => inlineGateway,
    getPresentation: (): Presentation => presentation,
    getSurfaceRoot: (): undefined => undefined,
    actionAllowed: (): boolean => allowed,
    visibleTableRows: (): Row[] => visibleRows,
    onChange: (next): void => {
      snapshot = next;
    },
  });
  return {
    controller,
    getSnapshot: (): DetailModalSnapshot => snapshot,
    setAllowed: (next: boolean): void => {
      allowed = next;
    },
    setVisibleRows: (next: Row[]): void => {
      visibleRows = next;
    },
  };
}

describe('surface/detail-modal-controller', (): void => {
  it('opens field-based detail modal, increments generation on close, and restores focus', (): void => {
    const h = createHarness();
    const table = makeTableComponent();
    const action = makeFieldDetailAction();
    const focus = vi.fn();
    const trigger = { isConnected: true, focus } as unknown as HTMLElement;

    h.controller.openDetailFor(table, action, { id: '1', name: 'Alpha' }, trigger);
    expect(h.getSnapshot().openDetail).toMatchObject({
      surface: 'modal',
      items: [{ label: '名称', value: 'Alpha' }],
    });
    expect(detailHasTable(h.getSnapshot().openDetail)).toBe(false);
    const generationAfterOpen = h.getSnapshot().detailGeneration;

    h.controller.closeDetail(true);
    expect(h.getSnapshot().openDetail).toBeUndefined();
    expect(h.getSnapshot().detailGeneration).toBe(generationAfterOpen + 1);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('refuses to open when actionAllowed returns false', (): void => {
    const h = createHarness({ allowed: false });
    h.controller.openDetailFor(makeTableComponent(), makeFieldDetailAction(), { id: '1', name: 'Alpha' });
    expect(h.getSnapshot().openDetail).toBeUndefined();
  });

  it('auto-closes via reconcileOrigin when gate becomes disabled or row disappears', (): void => {
    const h = createHarness();
    const table = makeTableComponent();
    const action = makeFieldDetailAction();

    h.controller.openDetailFor(table, action, { id: '1', name: 'Alpha' });
    h.controller.reconcileOrigin();
    expect(h.getSnapshot().openDetail).toBeDefined();

    // Row removed from visible presentation rows -> closes automatically.
    h.setVisibleRows([{ id: '2', name: 'Beta' }]);
    h.controller.reconcileOrigin();
    expect(h.getSnapshot().openDetail).toBeUndefined();

    // Reopen and disable action gate -> closes automatically.
    h.setVisibleRows([{ id: '1', name: 'Alpha' }]);
    h.controller.openDetailFor(table, action, { id: '1', name: 'Alpha' });
    h.setAllowed(false);
    h.controller.reconcileOrigin();
    expect(h.getSnapshot().openDetail).toBeUndefined();
  });

  it('handles mountDetailDialog, cancelDetail, dismissDetailBackdrop, and Tab focus trap', (): void => {
    const h = createHarness();
    h.controller.openDetailFor(makeTableComponent(), makeFieldDetailAction(), { id: '1', name: 'Alpha' });

    const closeBtnFocus = vi.fn();
    const lastBtnFocus = vi.fn();
    const closeBtn = { focus: closeBtnFocus, getClientRects: (): Array<{ width: number }> => [{ width: 10 }] };
    const lastBtn = { focus: lastBtnFocus, getClientRects: (): Array<{ width: number }> => [{ width: 10 }] };
    let activeElement: unknown = lastBtn;
    const dialog = {
      showModal: vi.fn(),
      close: vi.fn(),
      querySelector: vi.fn((): typeof closeBtn => closeBtn),
      querySelectorAll: vi.fn((): Array<typeof closeBtn> => [closeBtn, lastBtn]),
      getRootNode: (): { activeElement: unknown } => ({ activeElement }),
      contains: (): boolean => true,
      getBoundingClientRect: (): { left: number; right: number; top: number; bottom: number } => ({
        left: 100,
        right: 400,
        top: 100,
        bottom: 300,
      }),
    } as unknown as HTMLDialogElement;

    const handle = h.controller.mountDetailDialog(dialog);
    expect(dialog.showModal).toHaveBeenCalledTimes(1);
    expect(closeBtnFocus).toHaveBeenCalledTimes(1);

    // Forward Tab from last element wraps to first element.
    const tabPrevent = vi.fn();
    h.controller.trapDetailFocus({
      key: 'Tab',
      shiftKey: false,
      currentTarget: dialog,
      preventDefault: tabPrevent,
    } as unknown as KeyboardEvent);
    expect(tabPrevent).toHaveBeenCalledTimes(1);
    expect(closeBtnFocus).toHaveBeenCalledTimes(2);

    // Backward Shift+Tab from first element wraps to last element.
    activeElement = closeBtn;
    h.controller.trapDetailFocus({
      key: 'Tab',
      shiftKey: true,
      currentTarget: dialog,
      preventDefault: tabPrevent,
    } as unknown as KeyboardEvent);
    expect(lastBtnFocus).toHaveBeenCalledTimes(1);

    // Click inside dialog bounds does not dismiss; click outside backdrop dismisses.
    h.controller.dismissDetailBackdrop({
      target: dialog,
      currentTarget: dialog,
      clientX: 200,
      clientY: 200,
    } as unknown as MouseEvent);
    expect(h.getSnapshot().openDetail).toBeDefined();

    h.controller.dismissDetailBackdrop({
      target: dialog,
      currentTarget: dialog,
      clientX: 10,
      clientY: 10,
    } as unknown as MouseEvent);
    expect(h.getSnapshot().openDetail).toBeUndefined();
    handle.destroy();
    expect(dialog.close).toHaveBeenCalled();
  });

  it('detects table inside detail view via detailHasTable', (): void => {
    expect(
      detailHasTable({
        surface: 'modal',
        title: 't',
        view: { id: 'v', mode: 'inherit', components: [makeTableComponent() as Component] } as never,
      }),
    ).toBe(true);
  });
});
