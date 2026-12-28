import { componentCatalog } from '@metriccanvas/page';
import { walkDocumentComponents } from '../../page-bridge';
import {
  asObject,
  type DataSourceConsumerKind,
  type DataSourceSlotTarget,
  type DataSourceUsageAnalysis,
  type DataSourceUsageItem,
} from './data-source-types';

type SubRole =
  | 'slot'
  | 'row-expansion'
  | 'row-expansion-lookup'
  | 'ai-summary'
  | 'detail-view-source'
  | 'filter-candidates';

interface RawDirectBinding {
  dataSourceId: string;
  kind: DataSourceConsumerKind;
  componentId: string;
  baseTitle: string;
  slot?: string;
  slotLabel?: string;
  subRole: SubRole;
  isSlotBinding: boolean;
}

interface DownstreamEdge {
  downstreamId: string;
  relationLabel: string;
}

export interface DataSourceDependencyGraph {
  directBindingsBySource: ReadonlyMap<string, readonly RawDirectBinding[]>;
  downstreamBySource: ReadonlyMap<string, readonly DownstreamEdge[]>;
  upstreamBySource: ReadonlyMap<string, readonly string[]>;
}

const SLOT_LABELS: Record<string, string> = {
  main: '主数据',
  compare: '对比数据',
  target: '目标数据',
  pinnedTop: '顶部汇总数据',
  pinned: '顶部汇总数据',
};

const STANDARD_FILTER_LABELS: Record<string, string> = {
  mtime: '统计期间',
  region: '代表处区域',
  'key-national-only': '仅看重点国代',
  currency: '币种',
};

const CATALOG_LABEL_MAP = new Map<string, string>(
  componentCatalog.map((entry): [string, string] => [entry.type, entry.label]),
);

export function slotSourceId(ref: unknown): string | undefined {
  if (typeof ref === 'string') {
    const trimmed = ref.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  const source = asObject(ref)?.source;
  if (typeof source === 'string') {
    const trimmed = source.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  return undefined;
}

function nonEmptyStrings(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: string[] = [];
  for (const item of value as readonly unknown[]) {
    if (typeof item === 'string' && item.trim().length > 0) {
      result.push(item.trim());
    }
  }
  return result;
}

function extractPlainTextValue(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw.trim();
  }
  const parts = asObject(raw)?.parts;
  if (!Array.isArray(parts)) {
    return '';
  }
  return parts
    .filter((part: unknown): part is string => typeof part === 'string')
    .join('')
    .trim();
}

function isTablePinnedSlot(props: Record<string, unknown> | null, slot: string): boolean {
  const pinned = asObject(props?.pinnedTop);
  if (!pinned) {
    return false;
  }
  if (pinned.data === slot || nonEmptyStrings(pinned.additionalData).includes(slot)) {
    return true;
  }
  const byMember = asObject(pinned.byMember);
  return byMember ? Object.values(byMember).includes(slot) : false;
}

function isTableSearchSlot(props: Record<string, unknown> | null, slot: string): boolean {
  const options = asObject(asObject(props?.toolbar)?.search)?.options;
  if (!Array.isArray(options)) {
    return false;
  }
  return options.some((opt: unknown): boolean => asObject(asObject(opt)?.field)?.data === slot);
}

export function resolveComponentSlotLabel(
  comp: Record<string, unknown> | null,
  slot: string,
): string {
  if (Object.hasOwn(SLOT_LABELS, slot)) {
    return SLOT_LABELS[slot];
  }
  if (comp?.type === 'table') {
    const props = asObject(comp.props);
    if (isTablePinnedSlot(props, slot)) {
      return '顶部汇总数据';
    }
    if (isTableSearchSlot(props, slot)) {
      return '搜索候选数据';
    }
  }
  return slot;
}

export function resolveComponentDisplayTitle(comp: Record<string, unknown>): string {
  const props = asObject(comp.props);
  const direct = extractPlainTextValue(props?.title);
  if (direct) {
    return direct;
  }
  const identityTitle = extractPlainTextValue(asObject(props?.identity)?.title);
  if (identityTitle) {
    return identityTitle;
  }
  if (comp.type === 'metricCard' && Array.isArray(props?.rows)) {
    const rowLabel = extractPlainTextValue(asObject(props.rows[0])?.label);
    if (rowLabel) {
      return rowLabel;
    }
  }
  if (comp.type === 'button') {
    const buttonLabel = extractPlainTextValue(props?.label);
    if (buttonLabel) {
      return buttonLabel;
    }
  }
  const type = typeof comp.type === 'string' ? comp.type : '';
  const catalogLabel = CATALOG_LABEL_MAP.get(type);
  if (catalogLabel) {
    return catalogLabel;
  }
  const id = typeof comp.id === 'string' ? comp.id.trim() : '';
  return id || '未命名组件';
}

function resolveFilterDisplayLabel(pf: Record<string, unknown>, filterId: string): string {
  if (typeof pf.label === 'string' && pf.label.trim().length > 0) {
    return pf.label.trim();
  }
  if (Object.hasOwn(STANDARD_FILTER_LABELS, filterId)) {
    return STANDARD_FILTER_LABELS[filterId];
  }
  if (typeof pf.dimension === 'string' && pf.dimension.trim().length > 0) {
    return pf.dimension.trim();
  }
  return filterId || '未命名筛选器';
}

function readJsonPointer(root: unknown, pointer: string): unknown {
  const segments = pointer.split('/').filter(Boolean);
  let current: unknown = root;
  for (const seg of segments) {
    if (Array.isArray(current)) {
      const idx = Number(seg);
      current = Number.isInteger(idx) ? current[idx] : undefined;
    } else {
      current = asObject(current)?.[seg];
    }
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

function ownerComponentsAtPath(doc: Record<string, unknown>, path: string): readonly unknown[] {
  if (path.endsWith('/component')) {
    const single = readJsonPointer(doc, path);
    return single ? [single] : [];
  }
  const parentPath = path.replace(/\/\d+$/, '');
  const list = readJsonPointer(doc, parentPath);
  return Array.isArray(list) ? list : [];
}

function collectSlotSourcesInComponentTree(
  rawComponents: readonly unknown[],
  out: Set<string>,
): void {
  for (const rawComp of rawComponents) {
    const comp = asObject(rawComp);
    if (!comp) {
      continue;
    }
    const data = asObject(comp.data);
    if (data) {
      for (const ref of Object.values(data)) {
        const dsId = slotSourceId(ref);
        if (dsId) {
          out.add(dsId);
        }
      }
    }
    collectNestedContainerSlotSources(comp, out);
  }
}

function collectNestedContainerSlotSources(comp: Record<string, unknown>, out: Set<string>): void {
  const props = asObject(comp.props);
  if (comp.type === 'compositeCard' && Array.isArray(props?.components)) {
    collectSlotSourcesInComponentTree(props.components, out);
    return;
  }
  if (comp.type === 'tabContainer' && Array.isArray(props?.tabs)) {
    for (const rawTab of props.tabs as readonly unknown[]) {
      const tab = asObject(rawTab);
      if (Array.isArray(tab?.components)) {
        collectSlotSourcesInComponentTree(tab.components, out);
        continue;
      }
      if (tab?.component) {
        collectSlotSourcesInComponentTree([tab.component], out);
      }
    }
  }
}

function extractExplicitRelatedDataSources(relatedData: unknown): string[] {
  if (Array.isArray(relatedData)) {
    const ids: string[] = [];
    for (const item of relatedData as readonly unknown[]) {
      const id = typeof item === 'string' ? item.trim() : slotSourceId(item);
      if (id) {
        ids.push(id);
      }
    }
    return [...new Set(ids)];
  }
  const obj = asObject(relatedData);
  if (!obj) {
    return [];
  }
  const fromEntries: string[] = [];
  for (const entry of Object.values(obj)) {
    const id = slotSourceId(entry);
    if (id) {
      fromEntries.push(id);
    }
  }
  if (fromEntries.length > 0) {
    return [...new Set(fromEntries)];
  }
  return [...new Set([...nonEmptyStrings(obj.sources), ...nonEmptyStrings(obj.dataSources)])];
}

function collectSectionSlotSources(
  doc: Record<string, unknown>,
  sectionIds: readonly string[],
): string[] {
  const wanted = new Set(sectionIds);
  const sections = Array.isArray(doc.sections) ? (doc.sections as readonly unknown[]) : [];
  const found = new Set<string>();
  for (const rawSection of sections) {
    const sec = asObject(rawSection);
    const isWantedSection = sec !== null && typeof sec.id === 'string' && wanted.has(sec.id);
    if (isWantedSection && Array.isArray(sec.components)) {
      collectSlotSourcesInComponentTree(sec.components, found);
    }
  }
  return [...found];
}

function collectAiSummarySourceIds(
  doc: Record<string, unknown>,
  comp: Record<string, unknown>,
  path: string,
): string[] {
  const props = asObject(comp.props);
  if (!props) {
    return [];
  }
  if (typeof props.body === 'string' && props.body.trim().length > 0) {
    return [];
  }
  const plural = nonEmptyStrings(props.relatedDataSources);
  if (plural.length > 0) {
    return [...new Set(plural)];
  }
  const singular = nonEmptyStrings(props.relatedDataSource);
  if (singular.length > 0) {
    return [...new Set(singular)];
  }
  const explicitRelated = extractExplicitRelatedDataSources(props.relatedData);
  if (explicitRelated.length > 0) {
    return explicitRelated;
  }
  if (props.scope === 'container') {
    const out = new Set<string>();
    collectSlotSourcesInComponentTree(ownerComponentsAtPath(doc, path), out);
    return [...out];
  }
  const sectionIds = [
    ...nonEmptyStrings(props.relatedSections),
    ...nonEmptyStrings(props.sectionIds),
    ...nonEmptyStrings(asObject(props.relatedData)?.sectionIds),
  ];
  return sectionIds.length > 0 ? collectSectionSlotSources(doc, sectionIds) : [];
}

function pushBinding(map: Map<string, RawDirectBinding[]>, binding: RawDirectBinding): void {
  const list = map.get(binding.dataSourceId);
  if (list) {
    list.push(binding);
  } else {
    map.set(binding.dataSourceId, [binding]);
  }
}

function collectComponentDirectBindings(
  doc: Record<string, unknown>,
  comp: Record<string, unknown>,
  path: string,
  out: Map<string, RawDirectBinding[]>,
): void {
  const inDetailView = path.startsWith('/detailViews/');
  const compId = typeof comp.id === 'string' && comp.id.trim().length > 0 ? comp.id.trim() : path;
  const baseTitle = resolveComponentDisplayTitle(comp);
  const data = asObject(comp.data);
  if (data) {
    for (const [slot, ref] of Object.entries(data)) {
      const dsId = slotSourceId(ref);
      if (dsId) {
        pushBinding(out, {
          dataSourceId: dsId,
          kind: inDetailView ? 'detail-view' : 'component-slot',
          componentId: compId,
          baseTitle,
          slot,
          slotLabel: resolveComponentSlotLabel(comp, slot),
          subRole: 'slot',
          isSlotBinding: true,
        });
      }
    }
  }
  collectRowExpansionBindings(comp, compId, baseTitle, inDetailView, out);
  if (comp.type === 'aiSummary') {
    for (const dsId of collectAiSummarySourceIds(doc, comp, path)) {
      pushBinding(out, {
        dataSourceId: dsId,
        kind: inDetailView ? 'detail-view' : 'ai-summary',
        componentId: compId,
        baseTitle,
        subRole: 'ai-summary',
        isSlotBinding: false,
      });
    }
  }
}

function collectRowExpansionBindings(
  comp: Record<string, unknown>,
  compId: string,
  baseTitle: string,
  inDetailView: boolean,
  out: Map<string, RawDirectBinding[]>,
): void {
  const rowExpansion = asObject(asObject(comp.props)?.rowExpansion);
  if (!rowExpansion) {
    return;
  }
  const kind: DataSourceConsumerKind = inDetailView ? 'detail-view' : 'row-expansion';
  const expData = asObject(rowExpansion.data);
  const querySource = expData?.type === 'query' ? slotSourceId(expData) : undefined;
  if (querySource) {
    pushBinding(out, {
      dataSourceId: querySource,
      kind,
      componentId: compId,
      baseTitle,
      subRole: 'row-expansion',
      isSlotBinding: false,
    });
  }
  const lookupSource = slotSourceId(asObject(rowExpansion.selection)?.parentLookup);
  if (lookupSource) {
    pushBinding(out, {
      dataSourceId: lookupSource,
      kind,
      componentId: compId,
      baseTitle,
      subRole: 'row-expansion-lookup',
      isSlotBinding: false,
    });
  }
}

function collectTopLevelDetailViewBindings(
  doc: Record<string, unknown>,
  out: Map<string, RawDirectBinding[]>,
): void {
  const views = Array.isArray(doc.detailViews) ? (doc.detailViews as readonly unknown[]) : [];
  views.forEach((rawView: unknown, index): void => {
    const view = asObject(rawView);
    if (!view) {
      return;
    }
    const trimmedSource = typeof view.dataSource === 'string' ? view.dataSource.trim() : '';
    const directDs = trimmedSource ? trimmedSource : slotSourceId(view);
    if (!directDs) {
      return;
    }
    const viewId =
      typeof view.id === 'string' && view.id.trim() ? view.id.trim() : String(index + 1);
    const title = extractPlainTextValue(view.title) || `浮层 ${index + 1}`;
    pushBinding(out, {
      dataSourceId: directDs,
      kind: 'detail-view',
      componentId: `detailView:${viewId}`,
      baseTitle: title,
      subRole: 'detail-view-source',
      isSlotBinding: false,
    });
  });
}

function collectFilterCandidateBindings(
  doc: Record<string, unknown>,
  out: Map<string, RawDirectBinding[]>,
): void {
  const filters = Array.isArray(doc.filters) ? (doc.filters as readonly unknown[]) : [];
  filters.forEach((rawFilter: unknown, index): void => {
    const pf = asObject(rawFilter);
    const candSource = asObject(pf?.candidates)?.dataSource;
    const dsId = typeof candSource === 'string' ? candSource.trim() : '';
    if (!pf || !dsId) {
      return;
    }
    const filterId =
      typeof pf.id === 'string' && pf.id.trim().length > 0 ? pf.id.trim() : `filter-${index + 1}`;
    pushBinding(out, {
      dataSourceId: dsId,
      kind: 'filter-candidates',
      componentId: `filter:${filterId}`,
      baseTitle: resolveFilterDisplayLabel(pf, filterId),
      subRole: 'filter-candidates',
      isSlotBinding: false,
    });
  });
}

function collectMemberUpstreamIds(source: Record<string, unknown>): string[] {
  const ids: string[] = [];
  const members = asObject(source.members);
  if (members) {
    for (const rawMember of Object.values(members)) {
      const id = slotSourceId(rawMember);
      if (id) {
        ids.push(id);
      }
    }
  }
  if (Array.isArray(source.sources)) {
    for (const item of source.sources as readonly unknown[]) {
      const id = typeof item === 'string' ? item.trim() : slotSourceId(item);
      if (id) {
        ids.push(id);
      }
    }
  }
  return ids;
}

function collectResultBindingArraySources(rawBindings: unknown, out: string[]): void {
  if (!Array.isArray(rawBindings)) {
    return;
  }
  for (const raw of rawBindings as readonly unknown[]) {
    const id = slotSourceId(raw);
    if (id) {
      out.push(id);
    }
  }
}

function collectQueryResultBindingIds(query: Record<string, unknown> | null): string[] {
  if (!query) {
    return [];
  }
  const ids: string[] = [];
  collectResultBindingArraySources(query.resultBindings, ids);
  for (const modeKey of ['timeModes', 'queryModes'] as const) {
    const cases = asObject(asObject(query[modeKey])?.cases);
    if (!cases) {
      continue;
    }
    for (const rawCase of Object.values(cases)) {
      collectResultBindingArraySources(asObject(rawCase)?.resultBindings, ids);
    }
  }
  return ids;
}

function collectComputeUpstreamIds(rawCompute: unknown): string[] {
  if (!Array.isArray(rawCompute)) {
    return [];
  }
  const ids: string[] = [];
  for (const rawStep of rawCompute as readonly unknown[]) {
    const step = asObject(rawStep);
    if (!step) {
      continue;
    }
    if (step.op === 'joinAggregate') {
      const id = slotSourceId(step);
      if (id) {
        ids.push(id);
      }
      continue;
    }
    if (step.op === 'unionKeys') {
      ids.push(...nonEmptyStrings(step.sources));
    }
  }
  return ids;
}

function extractUpstreamRelations(
  ds: Record<string, unknown>,
): Array<{ upstreamId: string; relationLabel: string }> {
  const seen = new Map<string, string>();
  const add = (ids: readonly string[], label: string): void => {
    for (const id of ids) {
      if (!seen.has(id)) {
        seen.set(id, label);
      }
    }
  };
  const source = asObject(ds.source);
  if (source?.type === 'pagedJoin') {
    add(collectMemberUpstreamIds(source), '组合查询源');
  }
  if (source?.type === 'pagedUnion') {
    add(collectMemberUpstreamIds(source), '分页合并源');
  }
  add(collectQueryResultBindingIds(asObject(source?.query)), '查询结果绑定数据源');
  add(collectComputeUpstreamIds(ds.compute), '跨源计算数据源');
  return [...seen.entries()].map(([upstreamId, relationLabel]) => ({ upstreamId, relationLabel }));
}

/** Builds a pure, acyclic-safe dependency index for all page data sources in a PageDocument. */
export function buildDataSourceDependencyGraph(
  doc: Record<string, unknown>,
): DataSourceDependencyGraph {
  const directBindingsBySource = new Map<string, RawDirectBinding[]>();
  walkDocumentComponents(doc, (comp, path): void => {
    collectComponentDirectBindings(doc, comp, path, directBindingsBySource);
  });
  collectTopLevelDetailViewBindings(doc, directBindingsBySource);
  collectFilterCandidateBindings(doc, directBindingsBySource);

  const downstreamBySource = new Map<string, DownstreamEdge[]>();
  const upstreamBySource = new Map<string, string[]>();
  const allSources = asObject(doc.dataSources) ?? {};
  for (const [dsId, rawDs] of Object.entries(allSources)) {
    const ds = asObject(rawDs);
    if (!ds) {
      continue;
    }
    const relations = extractUpstreamRelations(ds);
    if (relations.length > 0) {
      upstreamBySource.set(
        dsId,
        relations.map((r): string => r.upstreamId),
      );
    }
    for (const { upstreamId, relationLabel } of relations) {
      const list = downstreamBySource.get(upstreamId);
      const edge: DownstreamEdge = { downstreamId: dsId, relationLabel };
      if (list) {
        list.push(edge);
      } else {
        downstreamBySource.set(upstreamId, [edge]);
      }
    }
  }

  return { directBindingsBySource, downstreamBySource, upstreamBySource };
}

function countBindingsPerComponent(
  bindings: readonly RawDirectBinding[],
): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const b of bindings) {
    counts.set(b.componentId, (counts.get(b.componentId) ?? 0) + 1);
  }
  return counts;
}

function resolveDetailViewRoleQualifier(
  raw: RawDirectBinding,
  showSlot: boolean,
): string | undefined {
  if (raw.subRole === 'row-expansion') {
    return '行内子表格';
  }
  if (raw.subRole === 'row-expansion-lookup') {
    return '行内子表格父级定位';
  }
  if (raw.subRole === 'ai-summary') {
    return '关联数据';
  }
  if (showSlot && raw.slotLabel) {
    return raw.slotLabel;
  }
  return undefined;
}

function formatDetailViewTitle(
  raw: RawDirectBinding,
  showSlot: boolean,
  viaDataSourceId?: string,
): string {
  const qualifiers: string[] = [];
  const roleQualifier = resolveDetailViewRoleQualifier(raw, showSlot);
  if (roleQualifier) {
    qualifiers.push(roleQualifier);
  }
  if (viaDataSourceId) {
    qualifiers.push(`经由「${viaDataSourceId}」`);
  }
  const suffix = qualifiers.length > 0 ? `（${qualifiers.join('，')}）` : '';
  return `详情视图「${raw.baseTitle}」${suffix}`;
}

function appendViaClause(mainText: string, viaDataSourceId?: string): string {
  return viaDataSourceId ? `${mainText}（经由「${viaDataSourceId}」）` : mainText;
}

function formatQualifiedTitle(
  quotedBase: string,
  qualifier: string,
  viaDataSourceId?: string,
): string {
  const detail = viaDataSourceId ? `${qualifier}，经由「${viaDataSourceId}」` : qualifier;
  return `${quotedBase}（${detail}）`;
}

function shouldShowSlotQualifier(
  raw: RawDirectBinding,
  componentBindingCount: number,
  excludeSlot?: DataSourceSlotTarget,
  viaDataSourceId?: string,
): boolean {
  if (!raw.isSlotBinding) {
    return false;
  }
  const isSameEditedComponent = !viaDataSourceId && raw.componentId === excludeSlot?.componentId;
  const isNonMainSlot = raw.slot !== undefined && raw.slot !== 'main';
  return isSameEditedComponent || componentBindingCount > 1 || isNonMainSlot;
}

function formatBindingTitle(
  raw: RawDirectBinding,
  componentBindingCount: number,
  excludeSlot?: DataSourceSlotTarget,
  viaDataSourceId?: string,
): string {
  const showSlot = shouldShowSlotQualifier(
    raw,
    componentBindingCount,
    excludeSlot,
    viaDataSourceId,
  );
  if (raw.kind === 'detail-view') {
    return formatDetailViewTitle(raw, showSlot, viaDataSourceId);
  }
  if (raw.kind === 'filter-candidates') {
    return appendViaClause(`筛选器「${raw.baseTitle}」候选项`, viaDataSourceId);
  }
  if (raw.kind === 'ai-summary') {
    return formatQualifiedTitle(raw.baseTitle, '关联数据', viaDataSourceId);
  }
  if (raw.kind === 'row-expansion') {
    const roleLabel = raw.subRole === 'row-expansion-lookup' ? '行内子表格父级定位' : '行内子表格';
    return formatQualifiedTitle(`「${raw.baseTitle}」`, roleLabel, viaDataSourceId);
  }
  if (showSlot) {
    return formatQualifiedTitle(
      `「${raw.baseTitle}」`,
      raw.slotLabel ?? raw.slot ?? '数据槽',
      viaDataSourceId,
    );
  }
  return appendViaClause(raw.baseTitle, viaDataSourceId);
}

function toUsageItem(
  raw: RawDirectBinding,
  componentBindingCount: number,
  excludeSlot?: DataSourceSlotTarget,
  viaDataSourceId?: string,
): DataSourceUsageItem {
  return {
    componentId: raw.componentId,
    title: formatBindingTitle(raw, componentBindingCount, excludeSlot, viaDataSourceId),
    kind: raw.kind,
    ...(raw.slot ? { slot: raw.slot } : {}),
    ...(viaDataSourceId ? { viaDataSourceId } : {}),
  };
}

function dedupeKeyOf(item: DataSourceUsageItem, subRole = ''): string {
  if (item.kind === 'ai-summary') {
    return `ai-summary:${item.componentId}`;
  }
  return `${item.kind}:${item.componentId}:${item.slot ?? subRole}:${item.viaDataSourceId ?? ''}`;
}

function disambiguateDuplicateTitles(items: readonly DataSourceUsageItem[]): DataSourceUsageItem[] {
  const totals = new Map<string, number>();
  for (const item of items) {
    totals.set(item.title, (totals.get(item.title) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  return items.map((item): DataSourceUsageItem => {
    if ((totals.get(item.title) ?? 0) <= 1) {
      return item;
    }
    const index = (seen.get(item.title) ?? 0) + 1;
    seen.set(item.title, index);
    return { ...item, title: `${item.title}（${index}）` };
  });
}

function appendIndirectSourceBindings(
  graph: DataSourceDependencyGraph,
  currentId: string,
  seenKeys: Set<string>,
  out: DataSourceUsageItem[],
  excludeSlot?: DataSourceSlotTarget,
): void {
  const bindings = graph.directBindingsBySource.get(currentId) ?? [];
  const counts = countBindingsPerComponent(bindings);
  for (const raw of bindings) {
    const item = toUsageItem(raw, counts.get(raw.componentId) ?? 1, excludeSlot, currentId);
    const key = dedupeKeyOf(item, raw.subRole);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      out.push(item);
    }
  }
}

function buildDerivedSourceUsageItem(
  edge: DownstreamEdge,
  viaDataSourceId?: string,
): DataSourceUsageItem {
  return {
    componentId: `dataSource:${edge.downstreamId}`,
    title: appendViaClause(`${edge.relationLabel}「${edge.downstreamId}」`, viaDataSourceId),
    kind: 'derived-data-source',
    ...(viaDataSourceId ? { viaDataSourceId } : {}),
  };
}

function collectTransitiveConsumers(
  graph: DataSourceDependencyGraph,
  rootSourceId: string,
  seenKeys: Set<string>,
  excludeSlot?: DataSourceSlotTarget,
): { directDerived: DataSourceUsageItem[]; indirectConsumers: DataSourceUsageItem[] } {
  const visitedSources = new Set<string>([rootSourceId]);
  const directDerived: DataSourceUsageItem[] = [];
  const indirectConsumers: DataSourceUsageItem[] = [];
  const queue: string[] = [];

  for (const edge of graph.downstreamBySource.get(rootSourceId) ?? []) {
    if (!visitedSources.has(edge.downstreamId)) {
      visitedSources.add(edge.downstreamId);
      const item = buildDerivedSourceUsageItem(edge);
      seenKeys.add(dedupeKeyOf(item));
      directDerived.push(item);
      queue.push(edge.downstreamId);
    }
  }

  let currentId = queue.shift();
  while (currentId !== undefined) {
    appendIndirectSourceBindings(graph, currentId, seenKeys, indirectConsumers, excludeSlot);
    for (const nextEdge of graph.downstreamBySource.get(currentId) ?? []) {
      if (!visitedSources.has(nextEdge.downstreamId)) {
        visitedSources.add(nextEdge.downstreamId);
        const derivedItem = buildDerivedSourceUsageItem(nextEdge, currentId);
        seenKeys.add(dedupeKeyOf(derivedItem));
        indirectConsumers.push(derivedItem);
        queue.push(nextEdge.downstreamId);
      }
    }
    currentId = queue.shift();
  }

  return { directDerived, indirectConsumers };
}

/**
 * Evaluates full direct and transitive usage of a page data source using a prebuilt graph.
 * Excludes only the exact `(componentId, slot)` pair when `excludeSlot` is supplied.
 */
export function analyzeDataSourceUsageWithGraph(
  graph: DataSourceDependencyGraph,
  dataSourceId: string,
  excludeSlot?: DataSourceSlotTarget,
): DataSourceUsageAnalysis {
  const rawDirect = graph.directBindingsBySource.get(dataSourceId) ?? [];
  const counts = countBindingsPerComponent(rawDirect);
  const seenKeys = new Set<string>();
  let activeBinding: DataSourceUsageItem | null = null;
  const directNonSource: DataSourceUsageItem[] = [];

  for (const raw of rawDirect) {
    const isExcludedTarget =
      excludeSlot !== undefined &&
      raw.isSlotBinding &&
      raw.componentId === excludeSlot.componentId &&
      raw.slot === excludeSlot.slot &&
      activeBinding === null;
    const item = toUsageItem(raw, counts.get(raw.componentId) ?? 1, excludeSlot);
    if (isExcludedTarget) {
      activeBinding = item;
      continue;
    }
    const key = dedupeKeyOf(item, raw.subRole);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      directNonSource.push(item);
    }
  }

  const { directDerived, indirectConsumers: rawIndirect } = collectTransitiveConsumers(
    graph,
    dataSourceId,
    seenKeys,
    excludeSlot,
  );
  const rawDirectAll = [...directNonSource, ...directDerived];
  const disambiguatedShared = disambiguateDuplicateTitles([...rawDirectAll, ...rawIndirect]);
  const directConsumers = disambiguatedShared.slice(0, rawDirectAll.length);
  const indirectConsumers = disambiguatedShared.slice(rawDirectAll.length);
  const allConsumers = activeBinding
    ? disambiguateDuplicateTitles([activeBinding, ...rawDirectAll, ...rawIndirect])
    : disambiguatedShared;

  return {
    dataSourceId,
    activeBinding,
    directConsumers,
    indirectConsumers,
    sharedWith: disambiguatedShared,
    allConsumers,
  };
}

/**
 * Pure entry point: distinguishes (1) active `(componentId, slot)` binding,
 * (2) other direct consumers (same-component other slots, other component slots,
 * `rowExpansion`, `aiSummary`, `detailViews`, filter `candidates`, direct derived dataSources),
 * and (3) indirect consumers reached through downstream derived dataSources (cycle-safe).
 */
export function analyzeDataSourceUsage(
  doc: Record<string, unknown>,
  dataSourceId: string,
  excludeSlot?: DataSourceSlotTarget,
): DataSourceUsageAnalysis {
  const graph = buildDataSourceDependencyGraph(doc);
  return analyzeDataSourceUsageWithGraph(graph, dataSourceId, excludeSlot);
}
