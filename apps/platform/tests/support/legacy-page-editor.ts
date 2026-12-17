import type { PageDocument } from '@metriccanvas/page';
import { componentCatalogEntry, type Component } from '../../src/lib/page-bridge';
import type { AuthoringComponentLocator } from '@metriccanvas/metric-canvas/types';

export type ComponentLocator = AuthoringComponentLocator;

export interface EditableComponent {
  locator: ComponentLocator;
  type: Component['type'];
  typeLabel: string;
  title: string;
  detail: string;
  detailLabel: string | null;
  span: number;
  columnCount: number;
  position: number;
  count: number;
}

export interface ComponentEdit {
  title?: string;
  detail?: string;
  span?: number;
}

export interface PageEditorHistory {
  past: PageDocument[];
  current: PageDocument;
  future: PageDocument[];
}

export function createPageEditorHistory(document: PageDocument): PageEditorHistory {
  return { past: [], current: clonePage(document), future: [] };
}

export function commitPageEdit(history: PageEditorHistory, document: PageDocument): PageEditorHistory {
  if (JSON.stringify(history.current) === JSON.stringify(document)) {
    return history;
  }
  return {
    past: [...history.past.slice(-99), history.current],
    current: clonePage(document),
    future: [],
  };
}

export function undoPageEdit(history: PageEditorHistory): PageEditorHistory {
  const previous = history.past.at(-1);
  if (!previous) {
    return history;
  }
  return {
    past: history.past.slice(0, -1),
    current: clonePage(previous),
    future: [history.current, ...history.future],
  };
}

export function redoPageEdit(history: PageEditorHistory): PageEditorHistory {
  const next = history.future[0];
  if (!next) {
    return history;
  }
  return {
    past: [...history.past, history.current],
    current: clonePage(next),
    future: history.future.slice(1),
  };
}

export function listEditableComponents(document: PageDocument): EditableComponent[] {
  return document.sections.flatMap((section): EditableComponent[] =>
    section.components.map(
      (component, index): EditableComponent => ({
        locator: { sectionId: section.id, componentId: component.id },
        type: component.type,
        typeLabel: componentCatalogEntry(component.type).label,
        title: componentTitle(component),
        detail: componentDetail(component),
        detailLabel: componentDetailLabel(component),
        span: component.layout.span,
        columnCount: section.columnTracks?.length ?? 12,
        position: index,
        count: section.components.length,
      }),
    ),
  );
}

export function editComponent(
  document: PageDocument,
  locator: ComponentLocator,
  edit: ComponentEdit,
): PageDocument {
  const next = clonePage(document);
  const section = next.sections.find((candidate): boolean => candidate.id === locator.sectionId);
  const component = section?.components.find((candidate): boolean => candidate.id === locator.componentId);
  if (!section || !component) {
    return document;
  }

  if (edit.span !== undefined) {
    const columnCount = section.columnTracks?.length ?? 12;
    component.layout.span = Math.min(columnCount, Math.max(1, Math.round(edit.span)));
  }
  if (edit.title !== undefined) {
    setComponentTitle(component, edit.title);
  }
  if (edit.detail !== undefined) {
    setComponentDetail(component, edit.detail);
  }
  return next;
}

export function moveComponent(
  document: PageDocument,
  locator: ComponentLocator,
  direction: -1 | 1,
): PageDocument {
  const next = clonePage(document);
  const section = next.sections.find((candidate): boolean => candidate.id === locator.sectionId);
  if (!section) {
    return document;
  }
  const index = section.components.findIndex(
    (candidate): boolean => candidate.id === locator.componentId,
  );
  const target = index + direction;
  if (index < 0 || target < 0 || target >= section.components.length) {
    return document;
  }
  const [component] = section.components.splice(index, 1);
  if (!component) {
    return document;
  }
  section.components.splice(target, 0, component);
  return next;
}

function componentTitle(component: Component): string {
  return component.props.title ?? '';
}

function setComponentTitle(component: Component, value: string): void {
  if (component.type === 'reportHeader') {
    component.props.title = value;
    return;
  }
  setOptionalText(component.props, 'title', value);
}

function componentDetail(component: Component): string {
  if (component.type === 'reportHeader' || component.type === 'table') {
    return component.props.subtitle ?? '';
  }
  return component.type === 'text' ? (component.props.body ?? '') : '';
}

function componentDetailLabel(component: Component): string | null {
  if (component.type === 'reportHeader' || component.type === 'table') {
    return '副标题';
  }
  return component.type === 'text' ? '正文' : null;
}

function setComponentDetail(component: Component, value: string): void {
  if (component.type === 'reportHeader' || component.type === 'table') {
    setOptionalText(component.props, 'subtitle', value);
    return;
  }
  if (component.type === 'text') {
    setOptionalText(component.props, 'body', value);
  }
}

function setOptionalText<T extends object, K extends keyof T>(target: T, key: K, value: string): void {
  if (value.length === 0) {
    delete target[key];
  } else {
    target[key] = value as T[K];
  }
}

/** 页面文档是纯 JSON 领域对象；JSON 复制同时兼容 Svelte 响应式代理。 */
function clonePage(document: PageDocument): PageDocument {
  return JSON.parse(JSON.stringify(document)) as PageDocument;
}
