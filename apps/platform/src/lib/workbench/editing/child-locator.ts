import type { AuthoringChildStep } from '@metriccanvas/metric-canvas/types';
import { componentCatalog } from '@metriccanvas/page';
import { readComponentTitle } from './component-editor-registry';

/**
 * 父子组件统一寻址模型（与 `@metriccanvas/metric-canvas` 共用 `AuthoringChildStep` 单一真源）。
 * 覆盖四类容器子项：iocHeader 控件、compositeCard 子组件、tabContainer 页签与页签内子组件。
 */
export type { AuthoringChildStep };

export interface ChildAwareLocator {
  sectionId: string;
  componentId: string;
  childPath?: readonly AuthoringChildStep[];
}

export interface MutableComponentRecord extends Record<string, unknown> {
  id: string;
  type: string;
}

export interface BreadcrumbSegment {
  label: string;
  locator: ChildAwareLocator | null;
}

export interface OutlineChildNode {
  key: string;
  label: string;
  kindLabel: string;
  badge?: string;
  locator: ChildAwareLocator;
  index: number;
  groupStart: number;
  groupEnd: number;
  children?: OutlineChildNode[];
}

export type ResolvedAuthoringNode =
  | {
      kind: 'component';
      section: Record<string, unknown>;
      component: MutableComponentRecord;
      index: number;
      count: number;
    }
  | {
      kind: 'header-control';
      section: Record<string, unknown>;
      parent: MutableComponentRecord;
      mode: 'components' | 'filterIds';
      control: Record<string, unknown> | null;
      controlType: string;
      id: string;
      filterId: string;
      label: string;
      kindLabel: string;
      index: number;
      count: number;
    }
  | {
      kind: 'composite-child';
      section: Record<string, unknown>;
      parent: MutableComponentRecord;
      component: MutableComponentRecord;
      index: number;
      count: number;
      groupStart: number;
      groupEnd: number;
      inToolbar: boolean;
    }
  | {
      kind: 'tab';
      section: Record<string, unknown>;
      parent: MutableComponentRecord;
      tab: Record<string, unknown>;
      tabId: string;
      label: string;
      index: number;
      count: number;
    }
  | {
      kind: 'tab-child';
      section: Record<string, unknown>;
      parent: MutableComponentRecord;
      tab: Record<string, unknown>;
      tabId: string;
      tabLabel: string;
      component: MutableComponentRecord;
      index: number;
      count: number;
      contentLayout: 'stack' | 'grid';
    };

export const IOC_PERIOD_FILTER_ID = 'mtime';
export const IOC_REGION_FILTER_ID = 'region';
export const IOC_KEY_OFFICE_FILTER_ID = 'key-national-only';
export const IOC_CURRENCY_FILTER_ID = 'currency';

const HEADER_KIND_LABELS: Record<string, string> = {
  periodFilter: '期间筛选',
  regionFilter: '区域层级',
  keyOfficeFilter: '重点代表处',
  currencyFilter: '币种切换',
  filterControl: '页面筛选',
};

const HEADER_DEFAULT_LABELS: Record<string, string> = {
  periodFilter: '统计期间',
  regionFilter: '代表处区域',
  keyOfficeFilter: '仅看重点国代',
  currencyFilter: '币种',
};

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asMutableComponent(value: unknown): MutableComponentRecord | null {
  const obj = asObject(value);
  if (!obj || typeof obj.id !== 'string') {
    return null;
  }
  return obj as MutableComponentRecord;
}

export function catalogLabelOf(componentType: string): string {
  return (
    componentCatalog.find((entry): boolean => entry.type === componentType)?.label ?? componentType
  );
}

export function activeChildStep(locator?: ChildAwareLocator | null): AuthoringChildStep | null {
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
  if ('id' in a && 'id' in b) {
    return a.id === b.id;
  }
  return false;
}

export function sameComponentLocator(
  a?: ChildAwareLocator | null,
  b?: ChildAwareLocator | null,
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

export function locatorKey(locator?: ChildAwareLocator | null): string {
  if (!locator) {
    return '';
  }
  const step = activeChildStep(locator);
  if (!step) {
    return `${locator.sectionId}/${locator.componentId}`;
  }
  if (step.kind === 'tab') {
    return `${locator.sectionId}/${locator.componentId}/tab:${step.tabId}`;
  }
  if (step.kind === 'tab-child') {
    return `${locator.sectionId}/${locator.componentId}/tab:${step.tabId}/child:${step.id}`;
  }
  return `${locator.sectionId}/${locator.componentId}/${step.kind}:${step.id}`;
}

export function rootLocatorOf(locator: ChildAwareLocator): ChildAwareLocator {
  return { sectionId: locator.sectionId, componentId: locator.componentId };
}

export function parentLocatorOf(locator: ChildAwareLocator): ChildAwareLocator | null {
  const step = activeChildStep(locator);
  if (!step) {
    return null;
  }
  if (step.kind === 'tab-child') {
    return {
      sectionId: locator.sectionId,
      componentId: locator.componentId,
      childPath: [{ kind: 'tab', tabId: step.tabId }],
    };
  }
  return rootLocatorOf(locator);
}

/** Returns the target component ID for component-like selections, or null for header controls / tabs. */
export function activeTargetComponentId(locator?: ChildAwareLocator | null): string | null {
  if (!locator) {
    return null;
  }
  const step = activeChildStep(locator);
  if (!step) {
    return locator.componentId;
  }
  if (step.kind === 'composite-child' || step.kind === 'tab-child') {
    return step.id;
  }
  return null;
}

export function headerControlFilterId(control: Record<string, unknown>): string {
  const type = String(control.type ?? '');
  if (type === 'periodFilter') {
    return IOC_PERIOD_FILTER_ID;
  }
  if (type === 'regionFilter') {
    return IOC_REGION_FILTER_ID;
  }
  if (type === 'keyOfficeFilter') {
    return IOC_KEY_OFFICE_FILTER_ID;
  }
  if (type === 'currencyFilter') {
    return IOC_CURRENCY_FILTER_ID;
  }
  const props = asObject(control.props);
  return typeof props?.filterId === 'string' ? props.filterId : '';
}

export function headerControlId(control: Record<string, unknown>, fallbackIndex: number): string {
  if (typeof control.id === 'string' && control.id) {
    return control.id;
  }
  const fid = headerControlFilterId(control);
  return fid || `control-${fallbackIndex}`;
}

export function findPageFilter(
  document: Record<string, unknown>,
  filterId: string,
): Record<string, unknown> | null {
  const filters = Array.isArray(document.filters) ? document.filters : [];
  for (const raw of filters as readonly unknown[]) {
    const obj = asObject(raw);
    if (obj && obj.id === filterId) {
      return obj;
    }
  }
  return null;
}

export function headerControlLabel(
  document: Record<string, unknown>,
  control: Record<string, unknown> | null,
  filterId: string,
): { label: string; kindLabel: string } {
  const type = String(control?.type ?? 'filterControl');
  const kindLabel = HEADER_KIND_LABELS[type] ?? '页头控件';
  const props = asObject(control?.props);
  if (typeof props?.label === 'string' && props.label.trim()) {
    return { label: props.label.trim(), kindLabel };
  }
  if (type === 'filterControl' || !control) {
    const pageFilter = findPageFilter(document, filterId);
    const filterLabel =
      typeof pageFilter?.label === 'string' && pageFilter.label.trim()
        ? pageFilter.label.trim()
        : filterId;
    return { label: filterLabel || '筛选控件', kindLabel: '页面筛选' };
  }
  return { label: HEADER_DEFAULT_LABELS[type] ?? type, kindLabel };
}

/**
 * Counts leading contiguous `filterGroup` children when `compositeCard.props.filterLayout === 'toolbar'`.
 * Runtime's `filter-toolbar.ts` consumes only this prefix into the card header toolbar.
 */
export function compositeToolbarBoundary(props: Record<string, unknown> | null): number {
  if (!props || props.filterLayout !== 'toolbar' || !Array.isArray(props.components)) {
    return 0;
  }
  let count = 0;
  for (const raw of props.components as readonly unknown[]) {
    const child = asObject(raw);
    if (child?.type !== 'filterGroup') {
      break;
    }
    count += 1;
  }
  return count;
}

/** Reads child components of a tab, supporting legacy single `tab.component` declarations. */
export function tabChildComponents(tab: Record<string, unknown>): MutableComponentRecord[] {
  if (Array.isArray(tab.components)) {
    return tab.components
      .map(asMutableComponent)
      .filter((item): item is MutableComponentRecord => item !== null);
  }
  const single = asMutableComponent(tab.component);
  return single ? [single] : [];
}

function findTopSectionAndComponent(
  document: Record<string, unknown>,
  sectionId: string,
  componentId: string,
): {
  section: Record<string, unknown>;
  component: MutableComponentRecord;
  index: number;
  count: number;
} | null {
  const sections = Array.isArray(document.sections)
    ? (document.sections as readonly unknown[])
    : [];
  for (const rawSection of sections) {
    const section = asObject(rawSection);
    if (!section || section.id !== sectionId || !Array.isArray(section.components)) {
      continue;
    }
    const idx = section.components.findIndex(
      (item: unknown): boolean => asObject(item)?.id === componentId,
    );
    if (idx < 0) {
      return null;
    }
    const comp = asMutableComponent(section.components[idx]);
    return comp ? { section, component: comp, index: idx, count: section.components.length } : null;
  }
  return null;
}

function resolveHeaderControlNode(
  document: Record<string, unknown>,
  section: Record<string, unknown>,
  parent: MutableComponentRecord,
  targetId: string,
): ResolvedAuthoringNode | null {
  const props = asObject(parent.props);
  if (parent.type !== 'iocHeader' || !props) {
    return null;
  }
  if (Array.isArray(props.components)) {
    const controls = props.components;
    const index = controls.findIndex((raw: unknown, idx): boolean => {
      const obj = asObject(raw);
      if (!obj) {
        return false;
      }
      return headerControlFilterId(obj) === targetId || headerControlId(obj, idx) === targetId;
    });
    if (index < 0) {
      return null;
    }
    const control = asObject(controls[index]);
    if (!control) {
      return null;
    }
    const filterId = headerControlFilterId(control);
    const { label, kindLabel } = headerControlLabel(document, control, filterId);
    return {
      kind: 'header-control',
      section,
      parent,
      mode: 'components',
      control,
      controlType: String(control.type ?? 'filterControl'),
      id: filterId || headerControlId(control, index),
      filterId,
      label,
      kindLabel,
      index,
      count: controls.length,
    };
  }
  if (Array.isArray(props.filterIds)) {
    const ids = props.filterIds.filter((item: unknown): item is string => typeof item === 'string');
    const index = ids.indexOf(targetId);
    if (index < 0) {
      return null;
    }
    const { label, kindLabel } = headerControlLabel(document, null, targetId);
    return {
      kind: 'header-control',
      section,
      parent,
      mode: 'filterIds',
      control: null,
      controlType: 'filterControl',
      id: targetId,
      filterId: targetId,
      label,
      kindLabel,
      index,
      count: ids.length,
    };
  }
  return null;
}

function resolveCompositeChildNode(
  section: Record<string, unknown>,
  parent: MutableComponentRecord,
  childId: string,
): ResolvedAuthoringNode | null {
  const props = asObject(parent.props);
  if (parent.type !== 'compositeCard' || !Array.isArray(props?.components)) {
    return null;
  }
  const components = props.components;
  const index = components.findIndex((item: unknown): boolean => asObject(item)?.id === childId);
  if (index < 0) {
    return null;
  }
  const child = asMutableComponent(components[index]);
  if (!child) {
    return null;
  }
  const boundary = compositeToolbarBoundary(props);
  const inToolbar = boundary > 0 && index < boundary;
  return {
    kind: 'composite-child',
    section,
    parent,
    component: child,
    index,
    count: components.length,
    groupStart: inToolbar ? 0 : boundary,
    groupEnd: inToolbar ? boundary : components.length,
    inToolbar,
  };
}

function resolveTabNode(
  section: Record<string, unknown>,
  parent: MutableComponentRecord,
  step: Extract<AuthoringChildStep, { kind: 'tab' | 'tab-child' }>,
): ResolvedAuthoringNode | null {
  const props = asObject(parent.props);
  if (parent.type !== 'tabContainer' || !Array.isArray(props?.tabs)) {
    return null;
  }
  const tabs = props.tabs;
  const tabIndex = tabs.findIndex((item: unknown): boolean => asObject(item)?.id === step.tabId);
  if (tabIndex < 0) {
    return null;
  }
  const tab = asObject(tabs[tabIndex]);
  if (!tab) {
    return null;
  }
  const tabLabel =
    typeof tab.label === 'string' && tab.label.trim() ? tab.label.trim() : `页签 ${tabIndex + 1}`;
  if (step.kind === 'tab') {
    return {
      kind: 'tab',
      section,
      parent,
      tab,
      tabId: step.tabId,
      label: tabLabel,
      index: tabIndex,
      count: tabs.length,
    };
  }
  const children = tabChildComponents(tab);
  const childIndex = children.findIndex((item): boolean => item.id === step.id);
  if (childIndex < 0) {
    return null;
  }
  return {
    kind: 'tab-child',
    section,
    parent,
    tab,
    tabId: step.tabId,
    tabLabel,
    component: children[childIndex],
    index: childIndex,
    count: children.length,
    contentLayout: props.contentLayout === 'grid' ? 'grid' : 'stack',
  };
}

/** Resolves a top-level or child authoring locator against a document (or mutable clone). */
export function resolveAuthoringNode(
  document: Record<string, unknown>,
  locator?: ChildAwareLocator | null,
): ResolvedAuthoringNode | null {
  if (!locator) {
    return null;
  }
  const top = findTopSectionAndComponent(document, locator.sectionId, locator.componentId);
  if (!top) {
    return null;
  }
  const step = activeChildStep(locator);
  if (!step) {
    return { kind: 'component', ...top };
  }
  if (step.kind === 'header-control') {
    return resolveHeaderControlNode(document, top.section, top.component, step.id);
  }
  if (step.kind === 'composite-child') {
    return resolveCompositeChildNode(top.section, top.component, step.id);
  }
  return resolveTabNode(top.section, top.component, step);
}

/** Finds any top-level or nested component by ID, returning its full ChildAwareLocator. */
export function locatorOfAnyComponent(
  document: Record<string, unknown>,
  componentId: string,
): ChildAwareLocator | null {
  const sections = Array.isArray(document.sections)
    ? (document.sections as readonly unknown[])
    : [];
  for (const rawSection of sections) {
    const section = asObject(rawSection);
    if (!section || typeof section.id !== 'string' || !Array.isArray(section.components)) {
      continue;
    }
    const found = findInSectionComponents(section.id, section.components, componentId);
    if (found) {
      return found;
    }
  }
  return null;
}

function findInSectionComponents(
  sectionId: string,
  components: readonly unknown[],
  targetId: string,
): ChildAwareLocator | null {
  for (const rawComp of components) {
    const comp = asMutableComponent(rawComp);
    if (!comp) {
      continue;
    }
    if (comp.id === targetId) {
      return { sectionId, componentId: comp.id };
    }
    const nested = findInContainerChildren(sectionId, comp, targetId);
    if (nested) {
      return nested;
    }
  }
  return null;
}

function findInContainerChildren(
  sectionId: string,
  parent: MutableComponentRecord,
  targetId: string,
): ChildAwareLocator | null {
  const props = asObject(parent.props);
  if (parent.type === 'compositeCard' && Array.isArray(props?.components)) {
    const hasChild = props.components.some(
      (item: unknown): boolean => asObject(item)?.id === targetId,
    );
    if (hasChild) {
      return {
        sectionId,
        componentId: parent.id,
        childPath: [{ kind: 'composite-child', id: targetId }],
      };
    }
  }
  if (parent.type === 'tabContainer' && Array.isArray(props?.tabs)) {
    for (const rawTab of props.tabs as readonly unknown[]) {
      const tab = asObject(rawTab);
      if (!tab || typeof tab.id !== 'string') {
        continue;
      }
      if (tabChildComponents(tab).some((child): boolean => child.id === targetId)) {
        return {
          sectionId,
          componentId: parent.id,
          childPath: [{ kind: 'tab-child', tabId: tab.id, id: targetId }],
        };
      }
    }
  }
  return null;
}

/**
 * Relocates a previous selection after edits, reorders, or undo/redo.
 * Preserves childPath if still valid (even if parent moved across sections), else falls back to parent.
 */
export function relocateComponentLocator(
  document: Record<string, unknown>,
  previous?: ChildAwareLocator | null,
): ChildAwareLocator | null {
  if (!previous) {
    return null;
  }
  const root = locatorOfAnyComponent(document, previous.componentId);
  if (!root || root.childPath?.length) {
    return null;
  }
  const candidate: ChildAwareLocator = previous.childPath?.length
    ? { sectionId: root.sectionId, componentId: root.componentId, childPath: previous.childPath }
    : root;
  if (resolveAuthoringNode(document, candidate)) {
    return candidate;
  }
  const parent = parentLocatorOf(candidate);
  if (parent && resolveAuthoringNode(document, parent)) {
    return parent;
  }
  return resolveAuthoringNode(document, root) ? root : null;
}

export function componentDisplayLabel(component: MutableComponentRecord): string {
  return readComponentTitle(component) ?? catalogLabelOf(component.type);
}

/** Builds clickable breadcrumb segments from outline root to the active selection. */
export function breadcrumbSegments(
  document: Record<string, unknown>,
  locator?: ChildAwareLocator | null,
): BreadcrumbSegment[] {
  const resolved = resolveAuthoringNode(document, locator);
  if (!resolved || !locator) {
    return [];
  }
  const rootSegment: BreadcrumbSegment = { label: '全部组件', locator: null };
  if (resolved.kind === 'component') {
    return [
      rootSegment,
      { label: componentDisplayLabel(resolved.component), locator: rootLocatorOf(locator) },
    ];
  }
  const parentSegment: BreadcrumbSegment = {
    label: componentDisplayLabel(resolved.parent),
    locator: rootLocatorOf(locator),
  };
  if (resolved.kind === 'header-control') {
    return [rootSegment, parentSegment, { label: resolved.label, locator }];
  }
  if (resolved.kind === 'composite-child') {
    return [
      rootSegment,
      parentSegment,
      { label: componentDisplayLabel(resolved.component), locator },
    ];
  }
  if (resolved.kind === 'tab') {
    return [rootSegment, parentSegment, { label: resolved.label, locator }];
  }
  const tabLocator: ChildAwareLocator = {
    sectionId: locator.sectionId,
    componentId: locator.componentId,
    childPath: [{ kind: 'tab', tabId: resolved.tabId }],
  };
  return [
    rootSegment,
    parentSegment,
    { label: resolved.tabLabel, locator: tabLocator },
    { label: componentDisplayLabel(resolved.component), locator },
  ];
}

export function outlineChildrenMap(
  document?: Record<string, unknown> | null,
): Map<string, OutlineChildNode[]> {
  const result = new Map<string, OutlineChildNode[]>();
  if (!document) {
    return result;
  }
  const sections = Array.isArray(document.sections)
    ? (document.sections as readonly unknown[])
    : [];
  for (const rawSection of sections) {
    const section = asObject(rawSection);
    if (!section || typeof section.id !== 'string' || !Array.isArray(section.components)) {
      continue;
    }
    collectSectionOutlineChildren(document, section.id, section.components, result);
  }
  return result;
}

function collectSectionOutlineChildren(
  document: Record<string, unknown>,
  sectionId: string,
  components: readonly unknown[],
  result: Map<string, OutlineChildNode[]>,
): void {
  for (const rawComp of components) {
    const comp = asMutableComponent(rawComp);
    if (!comp || typeof comp.type !== 'string') {
      continue;
    }
    const nested = outlineChildrenOf(document, sectionId, comp);
    if (nested.length > 0) {
      result.set(comp.id, nested);
    }
  }
}

/** Projects nested children of a container component for the Inspector outline tree and container editors. */
export function outlineChildrenOf(
  document: Record<string, unknown>,
  sectionId: string,
  component: MutableComponentRecord,
): OutlineChildNode[] {
  const props = asObject(component.props);
  if (!props) {
    return [];
  }
  if (component.type === 'iocHeader') {
    return headerOutlineChildren(document, sectionId, component.id, props);
  }
  if (component.type === 'compositeCard') {
    return compositeOutlineChildren(sectionId, component.id, props);
  }
  if (component.type === 'tabContainer') {
    return tabContainerOutlineChildren(sectionId, component.id, props);
  }
  return [];
}

function headerOutlineChildren(
  document: Record<string, unknown>,
  sectionId: string,
  componentId: string,
  props: Record<string, unknown>,
): OutlineChildNode[] {
  if (Array.isArray(props.components)) {
    const controls = props.components;
    return controls.flatMap((raw: unknown, index): OutlineChildNode[] => {
      const control = asObject(raw);
      if (!control) {
        return [];
      }
      const id = headerControlId(control, index);
      const filterId = headerControlFilterId(control);
      const canonicalId = filterId || id;
      const { label, kindLabel } = headerControlLabel(document, control, filterId);
      const locator: ChildAwareLocator = {
        sectionId,
        componentId,
        childPath: [{ kind: 'header-control', id: canonicalId }],
      };
      return [
        {
          key: locatorKey(locator),
          label,
          kindLabel,
          locator,
          index,
          groupStart: 0,
          groupEnd: controls.length,
        },
      ];
    });
  }
  if (Array.isArray(props.filterIds)) {
    const ids = props.filterIds.filter((item: unknown): item is string => typeof item === 'string');
    return ids.map((filterId, index): OutlineChildNode => {
      const { label, kindLabel } = headerControlLabel(document, null, filterId);
      const locator: ChildAwareLocator = {
        sectionId,
        componentId,
        childPath: [{ kind: 'header-control', id: filterId }],
      };
      return {
        key: locatorKey(locator),
        label,
        kindLabel,
        locator,
        index,
        groupStart: 0,
        groupEnd: ids.length,
      };
    });
  }
  return [];
}

function compositeOutlineChildren(
  sectionId: string,
  componentId: string,
  props: Record<string, unknown>,
): OutlineChildNode[] {
  if (!Array.isArray(props.components)) {
    return [];
  }
  const boundary = compositeToolbarBoundary(props);
  const total = props.components.length;
  return props.components.flatMap((raw: unknown, index): OutlineChildNode[] => {
    const child = asMutableComponent(raw);
    if (!child) {
      return [];
    }
    const inToolbar = boundary > 0 && index < boundary;
    const locator: ChildAwareLocator = {
      sectionId,
      componentId,
      childPath: [{ kind: 'composite-child', id: child.id }],
    };
    return [
      {
        key: locatorKey(locator),
        label: componentDisplayLabel(child),
        kindLabel: catalogLabelOf(child.type),
        ...(inToolbar ? { badge: '顶栏筛选' } : {}),
        locator,
        index,
        groupStart: inToolbar ? 0 : boundary,
        groupEnd: inToolbar ? boundary : total,
      },
    ];
  });
}

function tabContainerOutlineChildren(
  sectionId: string,
  componentId: string,
  props: Record<string, unknown>,
): OutlineChildNode[] {
  if (!Array.isArray(props.tabs)) {
    return [];
  }
  const totalTabs = props.tabs.length;
  return props.tabs.flatMap((rawTab: unknown, tabIndex): OutlineChildNode[] => {
    const tab = asObject(rawTab);
    if (!tab || typeof tab.id !== 'string') {
      return [];
    }
    const tabId = tab.id;
    const tabLabel =
      typeof tab.label === 'string' && tab.label.trim() ? tab.label.trim() : `页签 ${tabIndex + 1}`;
    const tabLocator: ChildAwareLocator = {
      sectionId,
      componentId,
      childPath: [{ kind: 'tab', tabId }],
    };
    const tabChildren = tabChildComponents(tab);
    return [
      {
        key: locatorKey(tabLocator),
        label: tabLabel,
        kindLabel: '页签',
        locator: tabLocator,
        index: tabIndex,
        groupStart: 0,
        groupEnd: totalTabs,
        children: tabChildren.map((child, childIndex): OutlineChildNode => {
          const childLocator: ChildAwareLocator = {
            sectionId,
            componentId,
            childPath: [{ kind: 'tab-child', tabId, id: child.id }],
          };
          return {
            key: locatorKey(childLocator),
            label: componentDisplayLabel(child),
            kindLabel: catalogLabelOf(child.type),
            locator: childLocator,
            index: childIndex,
            groupStart: 0,
            groupEnd: tabChildren.length,
          };
        }),
      },
    ];
  });
}
