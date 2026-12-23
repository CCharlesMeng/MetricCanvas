import { tabChildren, type Component } from '@metriccanvas/page/internal';
import { classifyAuthoringClick, type AuthoringClickAction } from './interaction-routing';
import type { AuthoringChildStep, AuthoringComponentLocator } from './types';

export interface SelectedChildInfo {
  title: string;
  key: string;
  index: number;
  count: number;
  groupStart: number;
  groupEnd: number;
  movable: boolean;
  resizable: boolean;
  span?: number;
  columnCount?: number;
  canDelete: boolean;
  parentLocator: AuthoringComponentLocator;
}

export interface RoutedAuthoringClick {
  action: AuthoringClickAction;
  locator: AuthoringComponentLocator;
  changed: boolean;
}

export interface ChildDropPreview {
  element: HTMLElement;
  toIndex: number;
  after: boolean;
}

interface HeaderControlEntry {
  id: string;
  filterId: string;
  label: string;
}

const DEFAULT_FILTER_LABELS: Record<string, string> = {
  mtime: '统计期间',
  region: '代表处区域',
  'key-national-only': '重点代表处',
  currency: '币种',
};

export function activeChildStep(
  locator: AuthoringComponentLocator | null | undefined,
): AuthoringChildStep | null {
  const path = locator?.childPath;
  return path && path.length > 0 ? path[path.length - 1] : null;
}

export function sameChildStep(a: AuthoringChildStep, b: AuthoringChildStep): boolean {
  if (a.kind !== b.kind) {
    return false;
  }
  if (a.kind === 'tab' && b.kind === 'tab') {
    return a.tabId === b.tabId;
  }
  if (a.kind === 'tab-child' && b.kind === 'tab-child') {
    return a.tabId === b.tabId && a.id === b.id;
  }
  return 'id' in a && 'id' in b && a.id === b.id;
}

export function sameAuthoringLocator(
  a: AuthoringComponentLocator | null | undefined,
  b: AuthoringComponentLocator | null | undefined,
): boolean {
  if (!a || !b) {
    return a === b;
  }
  if (a.sectionId !== b.sectionId || a.componentId !== b.componentId) {
    return false;
  }
  const pathA = a.childPath ?? [];
  const pathB = b.childPath ?? [];
  if (pathA.length !== pathB.length) {
    return false;
  }
  return pathA.every((step, idx): boolean => sameChildStep(step, pathB[idx]));
}

export function parentAuthoringLocator(
  locator: AuthoringComponentLocator,
): AuthoringComponentLocator {
  const step = activeChildStep(locator);
  if (step?.kind === 'tab-child') {
    return {
      sectionId: locator.sectionId,
      componentId: locator.componentId,
      childPath: [{ kind: 'tab', tabId: step.tabId }],
    };
  }
  return { sectionId: locator.sectionId, componentId: locator.componentId };
}

function headerControlEntries(component: Extract<Component, { type: 'iocHeader' }>): HeaderControlEntry[] {
  const { components, filterIds } = component.props;
  if (Array.isArray(components)) {
    return components.map((ctrl): HeaderControlEntry => {
      if (ctrl.type === 'periodFilter') {
        return {
          id: 'mtime',
          filterId: 'mtime',
          label: ctrl.props?.label ?? DEFAULT_FILTER_LABELS.mtime,
        };
      }
      if (ctrl.type === 'regionFilter') {
        return {
          id: 'region',
          filterId: 'region',
          label: DEFAULT_FILTER_LABELS.region,
        };
      }
      if (ctrl.type === 'keyOfficeFilter') {
        return {
          id: 'key-national-only',
          filterId: 'key-national-only',
          label: ctrl.props?.label ?? DEFAULT_FILTER_LABELS['key-national-only'],
        };
      }
      if (ctrl.type === 'currencyFilter') {
        return {
          id: 'currency',
          filterId: 'currency',
          label: ctrl.props?.label ?? DEFAULT_FILTER_LABELS.currency,
        };
      }
      return {
        id: ctrl.props.filterId,
        filterId: ctrl.props.filterId,
        label: DEFAULT_FILTER_LABELS[ctrl.props.filterId] ?? ctrl.props.filterId,
      };
    });
  }
  if (Array.isArray(filterIds)) {
    return filterIds.map((fid): HeaderControlEntry => ({
      id: fid,
      filterId: fid,
      label: DEFAULT_FILTER_LABELS[fid] ?? fid,
    }));
  }
  return [];
}

function compositeToolbarBoundary(component: Extract<Component, { type: 'compositeCard' }>): number {
  if (component.props.filterLayout !== 'toolbar') {
    return 0;
  }
  let count = 0;
  for (const child of component.props.components) {
    if (child.type !== 'filterGroup') {
      break;
    }
    count += 1;
  }
  return count;
}

function readTitleOf(component: Component): string {
  if (component.type === 'iocHeader') {
    return component.props.identity?.title ?? component.id;
  }
  if ('title' in component.props && typeof component.props.title === 'string' && component.props.title) {
    return component.props.title;
  }
  return component.id;
}

function childElementWithin(
  target: EventTarget | null,
  cell: HTMLElement,
  selector: string,
): HTMLElement | null {
  if (!(target instanceof Element)) {
    return null;
  }
  const match = target.closest(selector);
  if (!(match instanceof HTMLElement) || !cell.contains(match) || match === cell) {
    return null;
  }
  return match;
}

/** Resolves the clicked direct/nested child step inside a container cell, or null if outside children. */
export function resolveClickedChildStep(
  eventTarget: EventTarget | null,
  cell: HTMLElement,
  component: Component,
): AuthoringChildStep | null {
  if (component.type === 'iocHeader') {
    const filterEl = childElementWithin(eventTarget, cell, '[data-ioc-filter]');
    if (!filterEl || filterEl.closest('.overflow-panel')) {
      return null;
    }
    const filterId = filterEl.getAttribute('data-ioc-filter');
    const matched = headerControlEntries(component).find((entry): boolean => entry.filterId === filterId);
    return matched ? { kind: 'header-control', id: matched.id } : null;
  }
  if (component.type === 'compositeCard') {
    const childEl = childElementWithin(eventTarget, cell, '[data-component-id]');
    const childId = childEl?.getAttribute('data-component-id');
    const matched = component.props.components.find((child): boolean => child.id === childId);
    return matched ? { kind: 'composite-child', id: matched.id } : null;
  }
  if (component.type === 'tabContainer') {
    const tabBtn = childElementWithin(eventTarget, cell, '[data-tab-id]');
    const tabId = tabBtn?.getAttribute('data-tab-id');
    if (tabId && component.props.tabs.some((tab): boolean => tab.id === tabId)) {
      return { kind: 'tab', tabId };
    }
    const panel = childElementWithin(eventTarget, cell, '[data-tab-panel]');
    const panelTabId = panel?.getAttribute('data-tab-panel');
    const childEl = childElementWithin(eventTarget, cell, '[data-component-id]');
    const childId = childEl?.getAttribute('data-component-id');
    if (!panelTabId || !childId) {
      return null;
    }
    const tab = component.props.tabs.find((item): boolean => item.id === panelTabId);
    if (tab && tabChildren(tab).some((item): boolean => item.id === childId)) {
      return { kind: 'tab-child', tabId: panelTabId, id: childId };
    }
  }
  return null;
}

/**
 * Two-stage container click router with select-first + 3rd-click passthrough:
 * - Non-container or click outside children: standard `classifyAuthoringClick`.
 * - Container child click:
 *   1. Parent not selected (and no Cmd/Ctrl): intercept & select parent.
 *   2. Parent selected (or Cmd/Ctrl):
 *      - `tab`: passthrough & select tab (switches active tab while selecting).
 *      - Other children: if not yet selected, intercept & select child (blocks filter popover/toggle).
 *   3. Exact child already selected:
 *      - If target is `[data-mc-view-control]`: passthrough so user can open dropdown / toggle filter.
 */
export function routeAuthoringContainerClick(input: {
  eventTarget: EventTarget | null;
  cell: HTMLElement;
  component: Component;
  sectionId: string;
  currentSelected?: AuthoringComponentLocator;
  modifierKey?: boolean;
}): RoutedAuthoringClick {
  const { eventTarget, cell, component, sectionId, currentSelected, modifierKey = false } = input;
  const parentLocator: AuthoringComponentLocator = { sectionId, componentId: component.id };
  const baseAction = classifyAuthoringClick(eventTarget);
  if (baseAction === 'ignore') {
    return { action: 'ignore', locator: parentLocator, changed: false };
  }
  const clickedChild = resolveClickedChildStep(eventTarget, cell, component);
  if (!clickedChild) {
    return {
      action: baseAction,
      locator: parentLocator,
      changed: !sameAuthoringLocator(currentSelected, parentLocator),
    };
  }
  const parentActive =
    currentSelected?.sectionId === sectionId && currentSelected.componentId === component.id;
  if (!parentActive && !modifierKey) {
    return { action: 'intercept_and_select', locator: parentLocator, changed: true };
  }
  const childLocator: AuthoringComponentLocator = {
    sectionId,
    componentId: component.id,
    childPath: [clickedChild],
  };
  const alreadySelected = sameAuthoringLocator(currentSelected, childLocator);
  if (clickedChild.kind === 'tab') {
    return { action: 'passthrough_and_select', locator: childLocator, changed: !alreadySelected };
  }
  if (!alreadySelected) {
    return { action: 'intercept_and_select', locator: childLocator, changed: true };
  }
  return {
    action: baseAction === 'passthrough_and_select' ? 'passthrough_and_select' : 'intercept_and_select',
    locator: childLocator,
    changed: false,
  };
}

function queryByAttr(root: ParentNode, selector: string, attr: string, expected: string): HTMLElement | null {
  return (
    Array.from(root.querySelectorAll<HTMLElement>(selector)).find(
      (el): boolean => el.getAttribute(attr) === expected,
    ) ?? null
  );
}

function findHeaderChildElement(
  cell: HTMLElement,
  component: Extract<Component, { type: 'iocHeader' }>,
  controlId: string,
): HTMLElement | null {
  const entry = headerControlEntries(component).find((item): boolean => item.id === controlId);
  if (!entry) {
    return null;
  }
  return (
    Array.from(cell.querySelectorAll<HTMLElement>('[data-ioc-filter]')).find(
      (el): boolean =>
        el.getAttribute('data-ioc-filter') === entry.filterId && !el.closest('.overflow-panel'),
    ) ?? null
  );
}

function findTabChildElement(cell: HTMLElement, tabId: string, childId: string): HTMLElement | null {
  const panel = queryByAttr(cell, '[data-tab-panel]', 'data-tab-panel', tabId);
  if (!panel || panel.hidden) {
    return null;
  }
  return queryByAttr(panel, '[data-component-id]', 'data-component-id', childId);
}

/** Finds the live DOM node inside `cell` corresponding to an active `AuthoringChildStep`. */
export function findSelectedChildElement(
  cell: HTMLElement | null,
  component: Component,
  step: AuthoringChildStep | null,
): HTMLElement | null {
  if (!cell || !step) {
    return null;
  }
  if (step.kind === 'header-control' && component.type === 'iocHeader') {
    return findHeaderChildElement(cell, component, step.id);
  }
  if (step.kind === 'composite-child' && component.type === 'compositeCard') {
    return queryByAttr(cell, '[data-component-id]', 'data-component-id', step.id);
  }
  if (step.kind === 'tab' && component.type === 'tabContainer') {
    return queryByAttr(cell, '[data-tab-id]', 'data-tab-id', step.tabId);
  }
  if (step.kind === 'tab-child' && component.type === 'tabContainer') {
    return findTabChildElement(cell, step.tabId, step.id);
  }
  return null;
}

function describeHeaderChild(
  component: Extract<Component, { type: 'iocHeader' }>,
  controlId: string,
  parentLocator: AuthoringComponentLocator,
): SelectedChildInfo | null {
  const entries = headerControlEntries(component);
  const index = entries.findIndex((item): boolean => item.id === controlId);
  if (index < 0) {
    return null;
  }
  return {
    title: entries[index].label,
    key: `${component.id}/${controlId}`,
    index,
    count: entries.length,
    groupStart: 0,
    groupEnd: entries.length,
    movable: entries.length > 1,
    resizable: false,
    canDelete: true,
    parentLocator,
  };
}

function describeCompositeChild(
  component: Extract<Component, { type: 'compositeCard' }>,
  childId: string,
  parentLocator: AuthoringComponentLocator,
): SelectedChildInfo | null {
  const children = component.props.components;
  const index = children.findIndex((item): boolean => item.id === childId);
  if (index < 0) {
    return null;
  }
  const boundary = compositeToolbarBoundary(component);
  const inToolbar = boundary > 0 && index < boundary;
  const groupStart = inToolbar ? 0 : boundary;
  const groupEnd = inToolbar ? boundary : children.length;
  const child = children[index];
  return {
    title: readTitleOf(child),
    key: `${component.id}/${child.id}`,
    index,
    count: children.length,
    groupStart,
    groupEnd,
    movable: groupEnd - groupStart > 1,
    resizable: !inToolbar,
    span: child.layout.span,
    columnCount: 12,
    canDelete: children.length > 1,
    parentLocator,
  };
}

function describeTabItem(
  component: Extract<Component, { type: 'tabContainer' }>,
  tabId: string,
  parentLocator: AuthoringComponentLocator,
): SelectedChildInfo | null {
  const tabs = component.props.tabs;
  const index = tabs.findIndex((item): boolean => item.id === tabId);
  if (index < 0) {
    return null;
  }
  const label = typeof tabs[index].label === 'string' ? tabs[index].label : tabs[index].id;
  return {
    title: label,
    key: `${component.id}/tab:${tabId}`,
    index,
    count: tabs.length,
    groupStart: 0,
    groupEnd: tabs.length,
    movable: tabs.length > 1,
    resizable: false,
    canDelete: tabs.length > 1,
    parentLocator,
  };
}

function describeTabChild(
  component: Extract<Component, { type: 'tabContainer' }>,
  tabId: string,
  childId: string,
  parentLocator: AuthoringComponentLocator,
): SelectedChildInfo | null {
  const tab = component.props.tabs.find((item): boolean => item.id === tabId);
  if (!tab) {
    return null;
  }
  const children = tabChildren(tab);
  const index = children.findIndex((item): boolean => item.id === childId);
  if (index < 0) {
    return null;
  }
  const child = children[index];
  const isGrid = component.props.contentLayout === 'grid';
  return {
    title: readTitleOf(child),
    key: `${component.id}/tab:${tabId}/${child.id}`,
    index,
    count: children.length,
    groupStart: 0,
    groupEnd: children.length,
    movable: children.length > 1,
    resizable: isGrid,
    span: isGrid ? child.layout.span : undefined,
    columnCount: isGrid ? 12 : undefined,
    canDelete: children.length > 1,
    parentLocator,
  };
}

/** Describes position, resize, group boundaries, and delete constraints of a selected child. */
export function describeSelectedChild(
  sectionId: string,
  component: Component,
  step: AuthoringChildStep | null,
): SelectedChildInfo | null {
  if (!step) {
    return null;
  }
  const locator: AuthoringComponentLocator = { sectionId, componentId: component.id, childPath: [step] };
  const parentLocator = parentAuthoringLocator(locator);
  if (step.kind === 'header-control' && component.type === 'iocHeader') {
    return describeHeaderChild(component, step.id, parentLocator);
  }
  if (step.kind === 'composite-child' && component.type === 'compositeCard') {
    return describeCompositeChild(component, step.id, parentLocator);
  }
  if (step.kind === 'tab' && component.type === 'tabContainer') {
    return describeTabItem(component, step.tabId, parentLocator);
  }
  if (step.kind === 'tab-child' && component.type === 'tabContainer') {
    return describeTabChild(component, step.tabId, step.id, parentLocator);
  }
  return null;
}

/** Resolves same-group sibling elements for HTML5 child drag-and-drop hit testing. */
export function childSiblingTargets(
  cell: HTMLElement,
  component: Component,
  info: SelectedChildInfo,
  step: AuthoringChildStep,
): Array<{ index: number; element: HTMLElement }> {
  const results: Array<{ index: number; element: HTMLElement }> = [];
  for (let idx = info.groupStart; idx < info.groupEnd; idx += 1) {
    const siblingStep = stepAtIndex(component, step, idx);
    const el = siblingStep ? findSelectedChildElement(cell, component, siblingStep) : null;
    if (el) {
      results.push({ index: idx, element: el });
    }
  }
  return results;
}

function stepAtIndex(
  component: Component,
  template: AuthoringChildStep,
  index: number,
): AuthoringChildStep | null {
  if (template.kind === 'header-control' && component.type === 'iocHeader') {
    const entry = headerControlEntries(component)[index];
    return entry ? { kind: 'header-control', id: entry.id } : null;
  }
  if (template.kind === 'composite-child' && component.type === 'compositeCard') {
    const child = component.props.components[index];
    return child ? { kind: 'composite-child', id: child.id } : null;
  }
  if (template.kind === 'tab' && component.type === 'tabContainer') {
    const tab = component.props.tabs[index];
    return tab ? { kind: 'tab', tabId: tab.id } : null;
  }
  if (template.kind === 'tab-child' && component.type === 'tabContainer') {
    const tab = component.props.tabs.find((item): boolean => item.id === template.tabId);
    const child = tab ? tabChildren(tab)[index] : undefined;
    return child ? { kind: 'tab-child', tabId: template.tabId, id: child.id } : null;
  }
  return null;
}

/** Computes target sibling index and drop indicator side for child-level drag-and-drop. */
export function resolveChildDropPreview(
  event: DragEvent,
  cell: HTMLElement,
  component: Component,
  info: SelectedChildInfo,
  step: AuthoringChildStep,
): ChildDropPreview | null {
  const siblings = childSiblingTargets(cell, component, info, step);
  if (siblings.length <= 1) {
    return null;
  }
  const hovered = siblings.find(({ element }): boolean => {
    const r = element.getBoundingClientRect();
    return event.clientX >= r.left - 8 && event.clientX <= r.right + 8 && event.clientY >= r.top - 8 && event.clientY <= r.bottom + 8;
  });
  if (!hovered || hovered.index === info.index) {
    return null;
  }
  const rect = hovered.element.getBoundingClientRect();
  const horizontal = step.kind === 'header-control' || step.kind === 'tab' || rect.width < cell.getBoundingClientRect().width * 0.75;
  const after = horizontal
    ? event.clientX >= rect.left + rect.width / 2
    : event.clientY >= rect.top + rect.height / 2;
  let toIndex = hovered.index;
  if (info.index < hovered.index && !after) {
    toIndex = Math.max(info.groupStart, hovered.index - 1);
  } else if (info.index > hovered.index && after) {
    toIndex = Math.min(info.groupEnd - 1, hovered.index + 1);
  }
  if (toIndex === info.index) {
    return null;
  }
  return { element: hovered.element, toIndex, after };
}
