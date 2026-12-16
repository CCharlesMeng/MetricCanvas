import type { Page } from '@metriccanvas/page';
import {
  type Component,
  type FieldReference,
  fieldName,
  type OpenDetailAction,
  type PolicyNode,
  type Row,
  resolvePageCompatibility,
  type TableComponent,
  ownEntry,
} from '@metriccanvas/page/internal';
import {
  createFilterState,
  type FilterValues,
  orchestrate,
  type PageDataSnapshots,
  type PageParamValues,
  type RuntimeDataGateway,
} from '../../../runtime/src';
import { detailViewInput, resolvePresentationRow } from '../../../runtime/src/internal';
import { formatValue } from '../../../widgets/src/internal';
import { detailTitle } from './detail-title';
import { preparationBlocksPage } from './preparation-blocked';
import { warnRuntimeFallback } from '../runtime-errors';
import type {
  DetailModalSnapshot,
  DetailOrigin,
  OpenDetailState,
  PageState,
  PresentationResult,
} from './types';

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], [tabindex="0"], input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

export interface DetailModalDeps {
  getPageState: () => PageState;
  getDeclarationPage: () => Page | undefined;
  getSnapshots: () => PageDataSnapshots;
  getFilterValues: () => FilterValues;
  getPageParams: () => PageParamValues;
  getPreparingFilters: () => readonly string[];
  getActiveGateway: () => RuntimeDataGateway;
  getPresentation: () => PresentationResult | null;
  getSurfaceRoot: () => HTMLElement | undefined;
  getLocale?: () => string | undefined;
  actionAllowed: (component: Component, action: PolicyNode, row?: Row) => boolean;
  visibleTableRows: (component: TableComponent) => Row[];
  onChange: (snapshot: DetailModalSnapshot) => void;
}

function componentTitle(component: Component): string | undefined {
  const title = (component.props as { title?: unknown }).title;
  return typeof title === 'string' ? title : undefined;
}

function detailValue(row: Row, reference: FieldReference): string {
  return formatValue(ownEntry(row, fieldName(reference)));
}

function isOutsideDialogBounds(dialog: HTMLDialogElement, event: MouseEvent): boolean {
  const panel = dialog.getBoundingClientRect();
  return (
    event.clientX < panel.left ||
    event.clientX > panel.right ||
    event.clientY < panel.top ||
    event.clientY > panel.bottom
  );
}

export function detailHasTable(openDetail: OpenDetailState | undefined): boolean {
  return openDetail?.view?.components.some((component): component is TableComponent => component.type === 'table') ?? false;
}

export class DetailModalController {
  private state: DetailModalSnapshot = {
    openDetail: undefined,
    detailSnapshots: new Map(),
    detailFilters: new Map(),
    detailOrigin: undefined,
    detailGeneration: 0,
  };
  private detailDispose: (() => void) | undefined;
  private detailTrigger: HTMLElement | undefined;
  private detailDialog: HTMLDialogElement | undefined;

  constructor(private readonly deps: DetailModalDeps) {}

  get snapshot(): DetailModalSnapshot {
    return this.state;
  }

  private publish(patch: Partial<DetailModalSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.deps.onChange(this.state);
  }

  mountDetailDialog = (dialog: HTMLDialogElement): { destroy: () => void } => {
    this.detailDialog = dialog;
    dialog.showModal();
    dialog.querySelector<HTMLElement>('[data-detail-close]')?.focus();
    return {
      destroy: (): void => {
        dialog.close();
        if (this.detailDialog === dialog) {
          this.detailDialog = undefined;
        }
      },
    };
  };

  cancelDetail = (event: Event): void => {
    event.preventDefault();
    this.closeDetail();
  };

  dismissDetailBackdrop = (event: MouseEvent): void => {
    if (event.target !== event.currentTarget) {
      return;
    }
    if (isOutsideDialogBounds(event.currentTarget as HTMLDialogElement, event)) {
      this.closeDetail();
    }
  };

  trapDetailFocus = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab') {
      return;
    }
    const panel = event.currentTarget as HTMLDialogElement;
    const controls = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
      (element): boolean => element.getClientRects().length > 0,
    );
    const first = controls[0];
    const last = controls.at(-1);
    const active = (panel.getRootNode() as Document | ShadowRoot).activeElement;
    const wrapsForward = !event.shiftKey && active === last;
    const wrapsBackward = event.shiftKey && active === first;
    if (first && (wrapsForward || wrapsBackward || !panel.contains(active))) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };

  resolveDetailTrigger(component: Component, trigger?: HTMLElement): HTMLElement | undefined {
    const surfaceRoot = this.deps.getSurfaceRoot();
    if (!surfaceRoot) {
      return trigger;
    }
    const root = surfaceRoot.getRootNode() as Document | ShadowRoot;
    const sourceCell = Array.from(
      surfaceRoot.querySelectorAll<HTMLElement>('[data-component]'),
    ).find((element): boolean => element.dataset.component?.split('/').at(-1) === component.id);
    if (sourceCell != null && !sourceCell.hasAttribute('tabindex')) {
      sourceCell.tabIndex = -1;
    }
    return (
      trigger ??
      sourceCell ??
      (root.activeElement instanceof HTMLElement ? root.activeElement : undefined)
    );
  }

  closeDetail = (restoreFocus = true): void => {
    this.detailDialog?.close();
    const nextGeneration = this.state.detailGeneration + 1;
    this.detailDispose?.();
    this.detailDispose = undefined;
    const triggerToFocus =
      restoreFocus && this.detailTrigger?.isConnected ? this.detailTrigger : undefined;
    this.detailTrigger = undefined;
    this.publish({
      detailGeneration: nextGeneration,
      openDetail: undefined,
      detailOrigin: undefined,
      detailSnapshots: new Map(),
    });
    triggerToFocus?.focus();
  };

  reconcileOrigin(): void {
    const { detailOrigin: origin, openDetail } = this.state;
    const presentation = this.deps.getPresentation();
    if (!origin || !openDetail || !presentation) {
      return;
    }
    const allowed =
      this.deps.actionAllowed(origin.component, origin.action, origin.row) &&
      this.deps.actionAllowed(origin.component, origin.action.openDetail, origin.row);
    if (!allowed) {
      this.closeDetail(false);
      return;
    }
    if (origin.component.type === 'table' && origin.component.props.rowKey) {
      const visible = this.deps.visibleTableRows(origin.component);
      if (!resolvePresentationRow(origin.component, visible, origin.row)) {
        this.closeDetail(false);
      }
    }
  }

  openDetailFor(
    component: Component,
    action: OpenDetailAction,
    row: Row,
    trigger?: HTMLElement,
  ): void {
    const allowed =
      this.deps.actionAllowed(component, action, row) &&
      this.deps.actionAllowed(component, action.openDetail, row);
    if (!allowed) {
      return;
    }
    this.closeDetail(false);
    this.detailTrigger = this.resolveDetailTrigger(component, trigger);
    const detail = action.openDetail;
    const baseDetail: OpenDetailState = {
      surface: detail.surface,
      title: detailTitle(detail, row, componentTitle(component), this.deps.getLocale?.()),
      items:
        'fields' in detail
          ? detail.fields.map((item): { label: string; value: string } => ({
              label: item.label,
              value: detailValue(row, item.field),
            }))
          : undefined,
    };
    const detailOrigin = { component, row, action };
    this.publish({
      detailOrigin,
      openDetail: baseDetail,
    });
    const pageState = this.deps.getPageState();
    if ('view' in detail && pageState.phase === 'ready') {
      this.openDetailView(detailOrigin, detail.view, baseDetail, pageState.page);
    }
  }

  private openDetailView(
    origin: DetailOrigin,
    viewId: string,
    baseDetail: OpenDetailState,
    readyPage: Page,
  ): void {
    const { component, action, row } = origin;
    const page = this.deps.getDeclarationPage() ?? readyPage;
    const view = page.detailViews?.find((candidate): boolean => candidate.id === viewId);
    const withView: OpenDetailState = { ...baseDetail, view };
    this.publish({ openDetail: withView });
    try {
      const input = detailViewInput(
        page,
        action,
        row,
        this.deps.getFilterValues(),
        this.deps.getPageParams(),
      );
      if (preparationBlocksPage(input.page, this.deps.getPreparingFilters())) {
        throw new Error('详情依赖的统计期间尚未就绪');
      }
      const nextDetail: OpenDetailState = {
        ...withView,
        view: view ? { ...view, components: input.page.sections[0].components } : undefined,
        page: input.page,
      };
      this.publish({ openDetail: nextDetail, detailFilters: input.filters });
      if (view?.mode === 'query') {
        this.startDetailQueryStream(input.page, input.filters);
      } else {
        this.publish({ detailSnapshots: this.deps.getSnapshots() });
      }
    } catch (cause) {
      warnRuntimeFallback('DETAIL_VIEW', '打开详情视图失败', { componentId: component.id, cause });
      this.publish({
        openDetail: { ...withView, error: '详情参数不完整或无效，请重新选择。' },
      });
    }
  }

  private startDetailQueryStream(detailPage: Page, detailFilters: FilterValues): void {
    const generation = this.state.detailGeneration;
    const filterState = createFilterState(detailFilters, detailPage.filters ?? [], new Map(), {
      unrestrictedFilterClear: resolvePageCompatibility(detailPage).unrestrictedFilterClear,
    });
    this.detailDispose = orchestrate(
      detailPage,
      this.deps.getActiveGateway(),
      filterState,
    ).subscribe((value): void => {
      if (generation === this.state.detailGeneration && this.state.openDetail != null) {
        this.publish({ detailSnapshots: value });
      }
    });
  }
}
