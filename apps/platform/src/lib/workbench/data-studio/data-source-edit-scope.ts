import { versionPolicy } from '@metriccanvas/page';
import {
  findComponent,
  projectCanvasDraft,
  type CanvasAuthoringDraft,
  type ComponentLocator,
  type DocumentEditResult,
} from '../editing/document-edit';
import {
  analyzeDataSourceUsageWithGraph,
  buildDataSourceDependencyGraph,
  slotSourceId,
  type DataSourceDependencyGraph,
} from './data-source-dependencies';
import { asObject, type DataSourceUsageItem } from './data-source-types';

export interface SourceEditScope {
  componentId: string;
  slot: string;
  rootSourceId: string;
  activeSourceId: string;
  sharedWith: DataSourceUsageItem[];
  hasNonSlotReferences: boolean;
}

function collectReachableIds(
  adjacency: ReadonlyMap<string, readonly string[]>,
  startId: string,
): Set<string> {
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  let current = queue.shift();
  while (current !== undefined) {
    for (const nextId of adjacency.get(current) ?? []) {
      if (!visited.has(nextId)) {
        visited.add(nextId);
        queue.push(nextId);
      }
    }
    current = queue.shift();
  }
  return visited;
}

function collectDownstreamIds(graph: DataSourceDependencyGraph, startId: string): Set<string> {
  const visited = new Set<string>([startId]);
  const queue: string[] = [startId];
  let current = queue.shift();
  while (current !== undefined) {
    for (const edge of graph.downstreamBySource.get(current) ?? []) {
      if (!visited.has(edge.downstreamId)) {
        visited.add(edge.downstreamId);
        queue.push(edge.downstreamId);
      }
    }
    current = queue.shift();
  }
  return visited;
}

function isCurrentSlotViaRoot(
  item: DataSourceUsageItem,
  componentId: string,
  slot: string,
  rootSourceId: string,
): boolean {
  return (
    item.kind === 'component-slot' &&
    item.componentId === componentId &&
    item.slot === slot &&
    item.viaDataSourceId === rootSourceId
  );
}

function isDerivedSourceInPath(
  item: DataSourceUsageItem,
  pathSources: ReadonlySet<string>,
): boolean {
  if (item.kind !== 'derived-data-source' || !item.componentId.startsWith('dataSource:')) {
    return false;
  }
  return pathSources.has(item.componentId.slice('dataSource:'.length));
}

function resolveDrilldownSharedWith(
  graph: DataSourceDependencyGraph,
  rootSourceId: string,
  activeSourceId: string,
  componentId: string,
  slot: string,
): DataSourceUsageItem[] | null {
  const ancestors = collectReachableIds(graph.upstreamBySource, rootSourceId);
  if (!ancestors.has(activeSourceId)) {
    return null;
  }
  const descendants = collectDownstreamIds(graph, activeSourceId);
  const pathSources = new Set<string>();
  for (const id of ancestors) {
    if (descendants.has(id) && id !== activeSourceId) {
      pathSources.add(id);
    }
  }
  const usage = analyzeDataSourceUsageWithGraph(graph, activeSourceId, { componentId, slot });
  return usage.sharedWith.filter(
    (item): boolean =>
      !isCurrentSlotViaRoot(item, componentId, slot, rootSourceId) &&
      !isDerivedSourceInPath(item, pathSources),
  );
}

/**
 * 基于全页数据源依赖图计算当前编辑会话的作用域。
 * 授权严格绑定到当前草稿、组件定位、数据槽、根数据源与正在查看的源。
 */
export function sourceEditScope(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  slot: string,
  rootSourceId: string,
  activeSourceId: string = rootSourceId,
): SourceEditScope | null {
  const target = findComponent(draft.canvasDocument, locator);
  const binding = asObject(target?.data)?.[slot];
  if (!target || slotSourceId(binding) !== rootSourceId) {
    return null;
  }
  const doc = draft.pageDocument as Record<string, unknown>;
  const sources = asObject(doc.dataSources);
  if (
    !sources ||
    !Object.hasOwn(sources, rootSourceId) ||
    !Object.hasOwn(sources, activeSourceId)
  ) {
    return null;
  }
  const graph = buildDataSourceDependencyGraph(doc);
  let sharedWith: DataSourceUsageItem[];
  if (activeSourceId === rootSourceId) {
    const usage = analyzeDataSourceUsageWithGraph(graph, rootSourceId, {
      componentId: target.id,
      slot,
    });
    if (!usage.activeBinding) {
      return null;
    }
    sharedWith = usage.sharedWith;
  } else {
    const drilled = resolveDrilldownSharedWith(
      graph,
      rootSourceId,
      activeSourceId,
      target.id,
      slot,
    );
    if (!drilled) {
      return null;
    }
    sharedWith = drilled;
  }
  return {
    componentId: target.id,
    slot,
    rootSourceId,
    activeSourceId,
    sharedWith,
    hasNonSlotReferences: sharedWith.some((item): boolean => item.kind !== 'component-slot'),
  };
}

/** 只接受当前草稿派生出的同一份作用域对象；撤销、切换成员或外部刷新均须重新确认。 */
export function canEditSource(
  scope: SourceEditScope | null,
  confirmed: SourceEditScope | null,
): boolean {
  return scope !== null && (scope.sharedWith.length === 0 || scope === confirmed);
}

function buildDetachedDataSourceId(
  dataSources: Record<string, unknown>,
  oldId: string,
  targetId: string,
): string {
  const sanitize = (raw: string): string =>
    raw
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'detached-source';
  let candidate = sanitize(`${oldId}-${targetId}`);
  let suffix = 2;
  while (Object.hasOwn(dataSources, candidate)) {
    candidate = sanitize(`${oldId}-${targetId}-${suffix}`);
    suffix += 1;
  }
  return candidate;
}

function remapResultBindings(rawBindings: unknown, copies: ReadonlyMap<string, string>): void {
  if (!Array.isArray(rawBindings)) {
    return;
  }
  for (const raw of rawBindings as readonly unknown[]) {
    const binding = asObject(raw);
    if (binding && typeof binding.source === 'string') {
      binding.source = copies.get(binding.source) ?? binding.source;
    }
  }
}

function remapComputeSteps(rawCompute: unknown, copies: ReadonlyMap<string, string>): void {
  if (!Array.isArray(rawCompute)) {
    return;
  }
  for (const raw of rawCompute as readonly unknown[]) {
    const step = asObject(raw);
    if (!step) {
      continue;
    }
    if (step.op === 'joinAggregate' && typeof step.source === 'string') {
      step.source = copies.get(step.source) ?? step.source;
      continue;
    }
    if (step.op === 'unionKeys' && Array.isArray(step.sources)) {
      step.sources = step.sources.map((id: unknown): unknown =>
        typeof id === 'string' ? (copies.get(id) ?? id) : id,
      );
    }
  }
}

function remapSourceReferences(rawDs: unknown, copies: ReadonlyMap<string, string>): void {
  const ds = asObject(rawDs);
  if (!ds) {
    return;
  }
  remapComputeSteps(ds.compute, copies);
  const source = asObject(ds.source);
  if (!source) {
    return;
  }
  if (source.type === 'pagedJoin' || source.type === 'pagedUnion') {
    const members = asObject(source.members);
    for (const rawMember of Object.values(members ?? {})) {
      const member = asObject(rawMember);
      if (member && typeof member.source === 'string') {
        member.source = copies.get(member.source) ?? member.source;
      }
    }
    return;
  }
  const query = asObject(source.query);
  if (!query) {
    return;
  }
  remapResultBindings(query.resultBindings, copies);
  for (const modeKey of ['timeModes', 'queryModes'] as const) {
    const cases = asObject(asObject(query[modeKey])?.cases);
    for (const rawCase of Object.values(cases ?? {})) {
      remapResultBindings(asObject(rawCase)?.resultBindings, copies);
    }
  }
}

function copyBranchForComponent(
  doc: Record<string, unknown>,
  dataSources: Record<string, unknown>,
  root: string,
  active: string,
  componentId: string,
): string | undefined {
  let branchIds: string[];
  if (active === root) {
    branchIds = [root];
  } else {
    const graph = buildDataSourceDependencyGraph(doc);
    const ancestors = collectReachableIds(graph.upstreamBySource, root);
    if (!ancestors.has(active)) {
      return undefined;
    }
    const descendants = collectDownstreamIds(graph, active);
    branchIds = [...ancestors].filter((id): boolean => descendants.has(id));
  }
  const rootType = asObject(asObject(dataSources[root])?.source)?.type;
  // 分页组合源须由一张表独占，下钻拆离成员时保留原组合源壳体并改写对应成员引用。
  const keepRoot = active !== root && (rootType === 'pagedJoin' || rootType === 'pagedUnion');
  const copies = new Map<string, string>();
  for (const id of branchIds) {
    if (keepRoot && id === root) {
      copies.set(id, root);
      continue;
    }
    const copyId = buildDetachedDataSourceId(dataSources, id, componentId);
    dataSources[copyId] = JSON.parse(JSON.stringify(dataSources[id]));
    copies.set(id, copyId);
  }
  for (const copiedId of copies.values()) {
    remapSourceReferences(dataSources[copiedId], copies);
  }
  return copies.get(root);
}

/**
 * 为当前组件数据槽拆出独立页面数据源副本。
 * 若传入 `member`（下钻场景），仅复制从所选槽根源至该成员的依赖路径，其余未拆离成员继续按各自作用域受保护。
 */
export function detachDataSourceForComponent(
  draft: CanvasAuthoringDraft,
  locator: ComponentLocator,
  slot: string,
  expectedRoot?: string,
  member?: string,
): { result: DocumentEditResult; newDataSourceId?: string } {
  const next = JSON.parse(JSON.stringify(draft.canvasDocument)) as Record<string, unknown>;
  const dataSources = asObject(next.dataSources);
  const target = findComponent(next, locator);
  const data = asObject(target?.data);
  const oldRef = data?.[slot];
  const root = slotSourceId(oldRef);
  const stale = {
    result: { ok: false, message: '数据槽或来源已变化，请重新打开数据配置。' },
  } as const;
  if (!target || !data || !root) {
    return stale;
  }
  if (!dataSources || !Object.hasOwn(dataSources, root)) {
    return stale;
  }
  if (expectedRoot !== undefined && root !== expectedRoot) {
    return stale;
  }
  const active = member ?? root;
  if (!Object.hasOwn(dataSources, active)) {
    return stale;
  }
  const candidate = copyBranchForComponent(next, dataSources, root, active, target.id);
  if (!candidate) {
    return stale;
  }
  if (typeof oldRef === 'string') {
    data[slot] = candidate;
  } else {
    const obj = asObject(oldRef);
    if (obj) {
      obj.source = candidate;
    }
  }
  next.schemaVersion = versionPolicy.current;
  const result = projectCanvasDraft(next);
  return result.ok ? { result, newDataSourceId: candidate } : { result };
}
