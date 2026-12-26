/**
 * 画布与配置面板的本地文档改写(#65 检查器):全部为纯函数,输入输出都是
 * 创作态使用原子双投影：canvasDocument 允许内容分区暂时为空，
 * pageDocument 非破坏性忽略空分区后整体 validate，是查询、Agent、保存、
 * 沉淀与 metadata 的唯一输入。组件类型替换由工作台局部构造器推导 props，
 * 不运行整页装配器；共同规则由浏览器/Python 共享用例验证。
 */
import { resultShapeOfUnit, type ComponentInput } from './component-building';
import { recommendComponents, type ComponentCandidate } from './component-selection';
import {
  canonicalizeJson,
  normalizePageDocument,
  validate,
  versionPolicy,
} from '@metriccanvas/page';
import {
  convertDataComponentProps,
  isChartOptionError,
  isConvertibleDataComponentType,
  isFilterTextValueReference,
  isTextValueComposition,
  isTextValueReference,
  type ComponentConversionField,
  type QueryFieldDefinition,
} from '../../page-bridge';
import {
  normalizeAuthoringDropTarget,
  type AuthoringDraftSection,
  type AuthoringDropTarget,
} from '@metriccanvas/metric-canvas/types';
import { emitPlatformDiagnostic } from '../../platform-diagnostics';
import {
  activeChildStep,
  resolveAuthoringNode,
  type AuthoringChildStep,
  type ResolvedAuthoringNode,
} from './child-locator';
import { editorSpecOf } from './component-editor-registry';

export type { AuthoringChildStep };

export interface ComponentLocator {
  sectionId: string;
  componentId: string;
  childPath?: readonly AuthoringChildStep[];
}

export type ComponentDropTarget = AuthoringDropTarget;

export interface CanvasAuthoringDraft {
  /** 画布唯一真源；移动最后一个组件后保留空内容分区的身份和顺序。 */
  canvasDocument: Record<string, unknown>;
  /** 正式消费者唯一输入；空内容分区已过滤且通过完整页面校验。 */
  pageDocument: Record<string, unknown>;
  /** Runtime 只用这份轻量排布覆盖正式页面的 Section 渲染顺序。 */
  authoringSections: AuthoringDraftSection[];
}

export type DocumentEditResult =
  | { ok: true; draft: CanvasAuthoringDraft }
  | { ok: false; message: string };

/** 只从正式有效 PageDocument 建立创作草稿；外部无效文档不得借草稿层进入。 */
export function createCanvasAuthoringDraft(document: unknown): DocumentEditResult {
  const normalized = normalizePageDocument(document);
  if (!normalized.ok) {
    return invalidResult(normalized.errors);
  }
  return projectCanvasDraft({ ...normalized.document });
}

/** Restore both projections without dropping empty authoring sections or upgrading versions. */
export function restoreCanvasAuthoringDraft(value: unknown): DocumentEditResult {
  const stored = recordOf(value);
  const canvas = recordOf(stored?.canvasDocument);
  if (!stored || !canvas) {
    return { ok: false, message: '本地创作草稿结构无效' };
  }
  const projected = projectCanvasDraft(jsonClone(canvas));
  if (!projected.ok) {
    return projected;
  }
  if (
    !sameCanonicalJson(projected.draft.pageDocument, stored.pageDocument) ||
    !sameCanonicalJson(projected.draft.authoringSections, stored.authoringSections)
  ) {
    return { ok: false, message: '本地创作草稿双投影不一致，原记录已保留' };
  }
  return projected;
}

function sameCanonicalJson(left: unknown, right: unknown): boolean {
  if (left === undefined || right === undefined) {
    return left === right;
  }
  try {
    return canonicalizeJson(left) === canonicalizeJson(right);
  } catch {
    return false;
  }
}

function initialRows(initial: ReturnType<typeof recordOf>): Pick<ComponentInput, 'initial'> {
  if (!initial || typeof initial.capturedAt !== 'string' || !Array.isArray(initial.rows)) {
    return {};
  }
  return {
    initial: {
      capturedAt: initial.capturedAt,
      rows: initial.rows as NonNullable<ComponentInput['initial']>['rows'],
      ...(typeof initial.totalCount === 'number' ? { totalCount: initial.totalCount } : {}),
    },
  };
}

/** 由文档数据源反推取数单元(装配输入):字段契约、查询定义与内嵌初始行。 */
export function unitOfDataSource(
  document: Record<string, unknown>,
  dataSourceId: string,
  overrides?: Partial<Pick<ComponentInput, 'title' | 'pinnedComponent'>>,
): ComponentInput | null {
  const dataSources = recordOf(document.dataSources);
  const dataSource = recordOf(dataSources?.[dataSourceId]);
  const source = recordOf(dataSource?.source);
  const fields = recordOf(dataSource?.fields);
  const query = recordOf(source?.query);
  if (!source || source.type !== 'query') {
    return null;
  }
  if (!fields || !query) {
    return null;
  }
  const initial = recordOf(source.initial);
  return {
    dataSourceId,
    fields: fields as Record<string, QueryFieldDefinition>,
    query: query as unknown as ComponentInput['query'],
    ...initialRows(initial),
    ...(overrides?.title === undefined ? {} : { title: overrides.title }),
    ...(overrides?.pinnedComponent === undefined
      ? {}
      : { pinnedComponent: overrides.pinnedComponent }),
  };
}

/** 选中组件可切换的组件候选:硬闸与排序由推荐唯一实现给出。 */
export function componentCandidatesFor(
  document: Record<string, unknown>,
  dataSourceId: string,
): ComponentCandidate[] {
  const unit = unitOfDataSource(document, dataSourceId);
  if (!unit) {
    return [];
  }
  return recommendComponents(resultShapeOfUnit(unit));
}

function conversionSourceOf(
  document: Record<string, unknown>,
  dataSourceId: string,
): { fields: Record<string, ComponentConversionField>; rowCount?: number } | null {
  const dataSources = recordOf(document.dataSources);
  const dataSource = recordOf(dataSources?.[dataSourceId]);
  const source = recordOf(dataSource?.source);
  const fields = recordOf(dataSource?.fields);
  if (!source || !fields) {
    return null;
  }
  if (source.type === 'query') {
    if (!recordOf(source.query)) {
      return null;
    }
    const initial = recordOf(source.initial);
    const rows = Array.isArray(initial?.rows) ? initial.rows : undefined;
    const rowCount = typeof initial?.totalCount === 'number' ? initial.totalCount : rows?.length;
    return {
      fields: fields as Record<string, ComponentConversionField>,
      ...(rowCount !== undefined ? { rowCount } : {}),
    };
  }
  if (source.type === 'inline' && Array.isArray(source.rows)) {
    return {
      fields: fields as Record<string, ComponentConversionField>,
      rowCount: source.rows.length,
    };
  }
  return null;
}

function schemaMinorOf(version: unknown): number {
  if (typeof version !== 'string') {
    return 0;
  }
  const minor = Number(version.split('.')[1]);
  return Number.isFinite(minor) ? minor : 0;
}

/**
 * 单组件类型替换：基于原组件已选语义槽位执行形态转换（不重跑新建推荐），
 * 保留组件 id、用户调过的宽度、数据槽及已选维度/度量子集，出口整体 validate。
 */
export function changeComponentType(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  newType: ComponentCandidate['type'],
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const component = findComponent(next, locator);
  if (!component) {
    return { ok: false, message: '选中的组件不在当前文档里' };
  }
  if (component.type === newType) {
    return projectCanvasDraft(next);
  }
  const dataRecord = recordOf(component.data);
  const dataSourceId = dataRecord?.main;
  if (typeof dataSourceId !== 'string' || !dataSourceId) {
    return { ok: false, message: '该组件不消费页面数据源,无法切换形态' };
  }
  if (Object.keys(dataRecord ?? {}).some((slot): boolean => slot !== 'main')) {
    return { ok: false, message: '多数据槽组件不支持直接切换形态' };
  }
  if (!isConvertibleDataComponentType(newType)) {
    return { ok: false, message: '页面搭建工作台不支持该组件的形态转换' };
  }

  const sourceContext = conversionSourceOf(next, dataSourceId);
  if (!sourceContext) {
    return { ok: false, message: '无法从文档反推取数单元' };
  }

  const converted = convertDataComponentProps({
    fromType: component.type,
    fromProps: recordOf(component.props) ?? {},
    toType: newType,
    fields: sourceContext.fields,
    rowCount: sourceContext.rowCount,
  });
  if (!converted.ok) {
    return { ok: false, message: converted.message };
  }
  if (converted.droppedProps.includes('props.echartsOption')) {
    emitPlatformDiagnostic('warn', '[MetricCanvas][CHART_OPTION_DROPPED]', {
      componentId: component.id,
      from: component.type,
      to: newType,
      path: 'props.echartsOption',
    });
  }
  if (
    converted.type === 'metricCard' &&
    converted.props.variant === 'primaryDetail' &&
    schemaMinorOf(next.schemaVersion) < 65
  ) {
    next.schemaVersion = versionPolicy.current;
  }
  component.type = converted.type;
  component.props = converted.props;
  return projectCanvasDraft(next);
}

/**
 * 组件重排：把 source 移动到目标内容分区的插槽。
 * 插槽索引基于拖拽开始前的目标组件数组，支持首位、组件之间与末位。
 */
export function moveComponent(
  draft: CanvasAuthoringDraft,
  source: ComponentLocator,
  destination: ComponentDropTarget,
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const fromSection = findSection(next, source.sectionId);
  const toSection = findSection(next, destination.sectionId);
  if (!fromSection || !toSection) {
    return { ok: false, message: '分区不存在' };
  }
  const fromIndex = componentIndex(fromSection, source.componentId);
  if (fromIndex < 0) {
    return { ok: false, message: '被移动的组件不在当前文档里' };
  }
  const destinationComponents = toSection.components as unknown[];
  const normalized = normalizeAuthoringDropTarget(
    { sectionId: source.sectionId, index: fromIndex },
    destination,
    destinationComponents.length,
  );
  if (normalized.kind === 'invalid') {
    return { ok: false, message: '目标插槽不在当前文档里' };
  }
  if (normalized.kind === 'unchanged') {
    return { ok: true, draft };
  }

  const [moved] = (fromSection.components as unknown[]).splice(fromIndex, 1);
  destinationComponents.splice(normalized.destination.index, 0, moved);
  clearBrokenMetricConnections(draft.canvasDocument, next);
  return projectCanvasDraft(next);
}

/** 删除顶层组件，保留共享数据源；双投影统一校验，引用失效时原子拒绝。 */
export function deleteComponent(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const section = findSection(next, locator.sectionId);
  if (!section) {
    return { ok: false, message: '分区不存在' };
  }
  const index = componentIndex(section, locator.componentId);
  if (index < 0) {
    return { ok: false, message: '选中的组件不在当前文档里' };
  }
  if (
    draft.authoringSections.reduce(
      (count, entry): number => count + entry.componentIds.length,
      0,
    ) <= 1
  ) {
    return { ok: false, message: '页面至少需要一个组件，无法删除最后一个组件' };
  }
  (section.components as unknown[]).splice(index, 1);
  clearBrokenMetricConnections(draft.canvasDocument, next);
  const result = projectCanvasDraft(next);
  return result.ok ? result : { ok: false, message: `无法删除该组件：${result.message}` };
}

/** 组件标题与宽度编辑；宽度按所属分区的实际列轨数夹取。 */
/** Explicitly edit only the page-level title declaration, retaining all component titles and bindings. */
export function editPageTitle(draft: CanvasAuthoringDraft, title: string): DocumentEditResult {
  const document = jsonClone(draft.canvasDocument);
  const meta = recordOf(document.meta) ?? {};
  if (title.trim() === '') {
    delete meta.title;
  } else {
    meta.title = title;
  }
  document.meta = meta;
  return projectCanvasDraft(document);
}

/** Explicitly edit or clear a single section title without altering its components or layout. */
export function editSectionTitle(
  draft: CanvasAuthoringDraft,
  sectionId: string,
  title: string,
): DocumentEditResult {
  const document = jsonClone(draft.canvasDocument);
  const section = findSection(document, sectionId);
  if (!section) {
    return { ok: false, message: '未找到目标内容分区，未修改页面。' };
  }
  const trimmed = title.trim();
  if (trimmed === '') {
    delete section.title;
  } else {
    section.title = title;
  }
  return projectCanvasDraft(document);
}

function applyComponentTitleEdit(
  component: MutableComponent,
  title: string,
): DocumentEditResult | null {
  const titleAccess = editorSpecOf(String(component.type))?.titleAccess ?? 'props.title';
  if (titleAccess === 'none') {
    return { ok: false, message: '该组件不支持标题属性，未修改页面。' };
  }
  const props = recordOf(component.props) ?? {};
  const target = titleAccess === 'props.identity.title' ? (recordOf(props.identity) ?? {}) : props;
  if (title.trim() === '') {
    delete target.title;
  } else {
    target.title = title;
  }
  if (titleAccess === 'props.identity.title') {
    props.identity = target;
  }
  component.props = props;
  return null;
}

function applyComponentSpanEdit(
  next: Record<string, unknown>,
  locator: ComponentLocator,
  component: MutableComponent,
  span: number,
): DocumentEditResult | null {
  if (component.type === 'iocHeader' && span !== 12) {
    return { ok: false, message: 'IOC 页头必须占满分区，span 为12' };
  }
  const resolved = resolveAuthoringNode(next, locator);
  if (resolved?.kind === 'tab-child' && resolved.contentLayout !== 'grid') {
    return { ok: false, message: '标签页非栅格排布时不支持调整子组件宽度' };
  }
  const layout = recordOf(component.layout) ?? {};
  let columnCount = 12;
  if (!activeChildStep(locator)) {
    const section = findSection(next, locator.sectionId);
    columnCount = Array.isArray(section?.columnTracks) ? section.columnTracks.length : 12;
  }
  layout.span =
    component.type === 'iocHeader' ? 12 : Math.min(columnCount, Math.max(1, Math.round(span)));
  component.layout = layout;
  return null;
}

function reorderArrayItem(list: unknown[], fromIndex: number, toIndex: number): boolean {
  const validFrom = fromIndex >= 0 && fromIndex < list.length;
  const validTo = toIndex >= 0 && toIndex < list.length;
  if (!validFrom || !validTo || fromIndex === toIndex) {
    return false;
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return true;
}

function ensureMutableTabComponents(tab: Record<string, unknown>): unknown[] {
  if (Array.isArray(tab.components)) {
    return tab.components;
  }
  const single = recordOf(tab.component);
  const next = single ? [single] : [];
  tab.components = next;
  delete tab.component;
  return next;
}

function resolveMoveList(
  resolved: Exclude<ResolvedAuthoringNode, { kind: 'component' }>,
  toIndex: number,
): { ok: true; list: unknown[]; fromIndex: number } | { ok: false; message: string } {
  if (resolved.kind === 'header-control') {
    const props = recordOf(resolved.parent.props);
    const list = resolved.mode === 'components' ? props?.components : props?.filterIds;
    return Array.isArray(list)
      ? { ok: true, list, fromIndex: resolved.index }
      : { ok: false, message: '页头控件列表不可用，未调整顺序。' };
  }
  if (resolved.kind === 'composite-child') {
    if (toIndex < resolved.groupStart || toIndex >= resolved.groupEnd) {
      return { ok: false, message: '顶栏筛选控件与主体子组件需在各自区域内调整顺序。' };
    }
    const list = recordOf(resolved.parent.props)?.components;
    return Array.isArray(list)
      ? { ok: true, list, fromIndex: resolved.index }
      : { ok: false, message: '复合卡片子组件列表不可用。' };
  }
  if (resolved.kind === 'tab') {
    const tabs = recordOf(resolved.parent.props)?.tabs;
    return Array.isArray(tabs)
      ? { ok: true, list: tabs, fromIndex: resolved.index }
      : { ok: false, message: '标签页列表不可用。' };
  }
  return { ok: true, list: ensureMutableTabComponents(resolved.tab), fromIndex: resolved.index };
}

/** 调整容器内子项顺序：支持页头控件、复合卡片子组件（遵守顶栏筛选分组边界）、页签与页签内子组件。 */
export function moveChildItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  toIndex: number,
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const resolved = resolveAuthoringNode(next, locator);
  if (!resolved || resolved.kind === 'component') {
    return { ok: false, message: '未找到目标子项，未调整顺序。' };
  }
  const target = resolveMoveList(resolved, toIndex);
  if (!target.ok) {
    return target;
  }
  return reorderArrayItem(target.list, target.fromIndex, toIndex)
    ? projectCanvasDraft(next)
    : { ok: true, draft };
}

function deleteHeaderControl(
  parentProps: Record<string, unknown>,
  mode: 'components' | 'filterIds',
  index: number,
): boolean {
  const key = mode === 'components' ? 'components' : 'filterIds';
  const list = parentProps[key];
  if (!Array.isArray(list) || index < 0 || index >= list.length) {
    return false;
  }
  list.splice(index, 1);
  if (list.length === 0) {
    delete parentProps[key];
  }
  return true;
}

function deleteTabFromContainer(
  props: Record<string, unknown> | null,
  tabId: string,
  index: number,
): string | null {
  const tabs = props?.tabs;
  if (!Array.isArray(tabs) || tabs.length <= 1) {
    return '标签页容器至少保留一个页签，无法删除最后一个。';
  }
  tabs.splice(index, 1);
  if (props && props.defaultTab === tabId) {
    const nextDefault = recordOf(tabs[0])?.id;
    if (typeof nextDefault === 'string') {
      props.defaultTab = nextDefault;
    } else {
      delete props.defaultTab;
    }
  }
  return null;
}

function applyDeleteResolvedChild(
  resolved: Exclude<ResolvedAuthoringNode, { kind: 'component' }>,
): string | null {
  if (resolved.kind === 'header-control') {
    const props = recordOf(resolved.parent.props);
    return props && deleteHeaderControl(props, resolved.mode, resolved.index)
      ? null
      : '未找到要移除的页头控件。';
  }
  if (resolved.kind === 'composite-child') {
    const list = recordOf(resolved.parent.props)?.components;
    if (!Array.isArray(list) || list.length <= 1) {
      return '复合卡片至少保留一个子组件，无法删除最后一个。';
    }
    list.splice(resolved.index, 1);
    return null;
  }
  if (resolved.kind === 'tab') {
    return deleteTabFromContainer(recordOf(resolved.parent.props), resolved.tabId, resolved.index);
  }
  const tabList = ensureMutableTabComponents(resolved.tab);
  if (tabList.length <= 1) {
    return '页签至少保留一个子组件，无法删除最后一个。';
  }
  tabList.splice(resolved.index, 1);
  return null;
}

/** 删除容器内单个子项，严格遵守复合卡片、页签与页签子组件至少保留一项的协议约束。 */
export function deleteChildItem(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const resolved = resolveAuthoringNode(next, locator);
  if (!resolved || resolved.kind === 'component') {
    return { ok: false, message: '未找到目标子项，未修改页面。' };
  }
  const error = applyDeleteResolvedChild(resolved);
  return error ? { ok: false, message: error } : projectCanvasDraft(next);
}

export function editComponent(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  edit: { title?: string; span?: number },
): DocumentEditResult {
  const next = jsonClone(draft.canvasDocument);
  const component = findComponent(next, locator);
  if (!component) {
    return { ok: false, message: '选中的组件不在当前文档里' };
  }
  if (edit.title !== undefined) {
    const titleError = applyComponentTitleEdit(component, edit.title);
    if (titleError) {
      return titleError;
    }
  }
  if (edit.span !== undefined) {
    const spanError = applyComponentSpanEdit(next, locator, component, edit.span);
    if (spanError) {
      return spanError;
    }
  }
  return projectCanvasDraft(next);
}

/** 由组件 id 反查其完整定位(检查器清单点击联动画布选中用)。 */
export function locatorOfComponent(
  document: Record<string, unknown>,
  componentId: string,
): ComponentLocator | null {
  const sections: readonly unknown[] = Array.isArray(document.sections) ? document.sections : [];
  for (const section of sections) {
    const record = recordOf(section);
    if (!record || typeof record.id !== 'string') {
      continue;
    }
    if (componentIndex(record, componentId) >= 0) {
      return { sectionId: record.id, componentId };
    }
  }
  return null;
}

/** Internal validated projection shared by closed authoring operations. */
export function projectCanvasDraft(canvasDocument: Record<string, unknown>): DocumentEditResult {
  const authoringSections = authoringSectionsOf(canvasDocument);
  if (authoringSections === null) {
    return { ok: false, message: '创作草稿的内容分区结构无效' };
  }

  const pageDocument = jsonClone(canvasDocument);
  if (Array.isArray(pageDocument.sections)) {
    pageDocument.sections = pageDocument.sections.filter((value: unknown): boolean => {
      const section = recordOf(value);
      return !section || !Array.isArray(section.components) || section.components.length > 0;
    });
  }
  const errors = validate(pageDocument);
  if (errors.length > 0) {
    return invalidResult(errors);
  }
  return {
    ok: true,
    draft: { canvasDocument, pageDocument, authoringSections },
  };
}

const VALID_SECTION_CONTAINERS = new Set(['plain', 'panel', 'card']);

function isAuthoringSectionTitle(value: unknown): value is AuthoringDraftSection['title'] {
  if (typeof value === 'string') {
    return true;
  }
  if (isTextValueReference(value) || isFilterTextValueReference(value)) {
    return true;
  }
  return isTextValueComposition(value) && value.parts.length > 0;
}

function parseAuthoringSection(value: unknown): AuthoringDraftSection | null {
  const section = recordOf(value);
  if (!section || typeof section.id !== 'string' || !Array.isArray(section.components)) {
    return null;
  }
  if (section.title !== undefined && !isAuthoringSectionTitle(section.title)) {
    return null;
  }
  if (
    section.container !== undefined &&
    (typeof section.container !== 'string' || !VALID_SECTION_CONTAINERS.has(section.container))
  ) {
    return null;
  }
  const componentIds: string[] = [];
  for (const componentValue of section.components as readonly unknown[]) {
    const component = recordOf(componentValue);
    if (!component || typeof component.id !== 'string') {
      return null;
    }
    componentIds.push(component.id);
  }
  return {
    id: section.id,
    ...(section.title === undefined ? {} : { title: jsonClone(section.title) }),
    ...(section.container === undefined
      ? {}
      : { container: section.container as AuthoringDraftSection['container'] }),
    componentIds,
  };
}

function authoringSectionsOf(document: Record<string, unknown>): AuthoringDraftSection[] | null {
  if (!Array.isArray(document.sections)) {
    return null;
  }
  const result: AuthoringDraftSection[] = [];
  for (const value of document.sections as readonly unknown[]) {
    const parsed = parseAuthoringSection(value);
    if (!parsed) {
      return null;
    }
    result.push(parsed);
  }
  return result;
}

function invalidResult(
  errors: ReturnType<typeof validate>,
): Extract<DocumentEditResult, { ok: false }> {
  for (const error of errors) {
    if (isChartOptionError(error)) {
      emitPlatformDiagnostic('error', '[MetricCanvas][CHART_OPTION_INVALID]', error);
    }
  }
  return {
    ok: false,
    message: errors
      .filter((error): boolean => !isChartOptionError(error))
      .map((error): string => error.message)
      .join('、'),
  };
}

interface MutableComponent extends Record<string, unknown> {
  id: string;
  type: string;
}

function findSection(
  document: Record<string, unknown>,
  sectionId: string,
): Record<string, unknown> | null {
  const sections: readonly unknown[] = Array.isArray(document.sections) ? document.sections : [];
  for (const section of sections) {
    const record = recordOf(section);
    if (record && record.id === sectionId && Array.isArray(record.components)) {
      return record;
    }
  }
  return null;
}

function componentIndex(section: Record<string, unknown>, componentId: string): number {
  const components = Array.isArray(section.components) ? section.components : [];
  return components.findIndex(
    (component: unknown): boolean => recordOf(component)?.id === componentId,
  );
}

/** 按分区、组件及可选子路径定位组件节点（顶层组件、compositeCard 子组件或 tabContainer 页签子组件）。 */
export function findComponent(
  document: Record<string, unknown>,
  locator: ComponentLocator,
): MutableComponent | null {
  const resolved = resolveAuthoringNode(document, locator);
  if (!resolved) {
    return null;
  }
  if (
    resolved.kind === 'component' ||
    resolved.kind === 'composite-child' ||
    resolved.kind === 'tab-child'
  ) {
    return resolved.component;
  }
  return null;
}

/** 检查器、页头与表格列面板共用草稿中的组件属性。 */
export function readCanvasComponentProps(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
): Record<string, unknown> | null {
  return recordOf(findComponent(draft.canvasDocument, locator)?.props);
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/**
 * 页面文档的深克隆:文档本就是 JSON 数据,用 JSON 往返而不是
 * structuredClone——后者无法克隆 Svelte 5 `$state` 的深层 Proxy
 * (DataCloneError),而工作台传入的文档正是响应式状态。
 */
function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 相邻关系变更时清除旧连接；编辑意图与断边清理共用一次历史投影。 */
function clearBrokenMetricConnections(
  previous: Record<string, unknown>,
  next: Record<string, unknown>,
): void {
  const neighbors = (document: Record<string, unknown>): Map<string, string> => {
    const result = new Map<string, string>();
    for (const value of Array.isArray(document.sections)
      ? (document.sections as readonly unknown[])
      : []) {
      const section = recordOf(value);
      const components = Array.isArray(section?.components) ? section.components.map(recordOf) : [];
      components.forEach((component, index): void => {
        if (typeof component?.id === 'string') {
          result.set(component.id, JSON.stringify([section?.id, components[index - 1]?.id]));
        }
      });
    }
    return result;
  };
  const oldNeighbors = neighbors(previous);
  const newNeighbors = neighbors(next);
  for (const value of Array.isArray(next.sections) ? (next.sections as readonly unknown[]) : []) {
    const section = recordOf(value);
    for (const componentValue of Array.isArray(section?.components)
      ? (section.components as readonly unknown[])
      : []) {
      const component = recordOf(componentValue);
      const layout = recordOf(component?.layout);
      if (
        component?.type === 'metricCard' &&
        layout?.before !== undefined &&
        oldNeighbors.get(String(component.id)) !== newNeighbors.get(String(component.id))
      ) {
        delete layout.before;
      }
    }
  }
}
