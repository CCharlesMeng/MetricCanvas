import { escapePointer } from '../json-pointer';
import {
  aiSummaryRelatedData,
  aiSummarySourceReferences,
  hasAiSummaryBody,
} from '../components/ai-summary';
import { walkComponents, walkPageComponents } from '../components/component-walk';
import { computeDependencies } from '../compute';
import type { DataSource, QueryDataSource } from '../query/data-source';
import { sourceFilterIds } from '../query/data-source-references';
import type { TypedError } from '../errors';
import type { FilterDeclaration } from '../filters/filter';
import type { Component, Page, PageSection, TableColumnNode } from '../page';
import { conditionalTableNeedsOwner } from '../table/validation';
import { ordinaryQuery } from '../period/time-mode';
import { componentErrors } from './components/registry';
import { jsonRecord, schemaError } from './helpers';

/** 自定义列轨只改变分区顶层网格；backdrop 铺底不占轨，其余顶层组件不得跨出轨数。 */
export function sectionColumnTrackErrors(section: PageSection, sectionIndex: number): TypedError[] {
  const columnCount = section.columnTracks?.length;
  if (columnCount === undefined) {
    return [];
  }
  return section.components.flatMap((component, componentIndex): TypedError[] =>
    component.type !== 'iocHeader' &&
    component.layout.layer !== 'backdrop' &&
    component.layout.span > columnCount
      ? [
          schemaError(
            `/sections/${sectionIndex}/components/${componentIndex}/layout/span`,
            `内容分区 ${section.id} 声明了 ${columnCount} 条列轨，组件 ${component.id} 的 span 不能超过 ${columnCount}`,
          ),
        ]
      : [],
  );
}

/**
 * 叠放层是分区内的层次声明，因此三条边界都由分区自己决定：`backdrop`
 * 只能出现在分区顶层（Tab 内没有分区可铺满）、一个分区最多一个、且
 * 分区必须还有别的组件叠在它上面，否则叠放本身没有意义。外观由
 * `container: plain` 承载——分区自带外壳时铺满的组件会被壳裁掉。
 */
export function sectionLayerErrors(section: PageSection, sectionIndex: number): TypedError[] {
  const errors: TypedError[] = [];
  const basePath = `/sections/${sectionIndex}/components`;

  walkComponents(section.components, basePath, (component, path): void => {
    if (component.layout.layer === undefined) {
      return;
    }
    if (!/^\/sections\/\d+\/components\/\d+$/.test(path)) {
      errors.push(
        schemaError(`${path}/layout/layer`, 'layout.layer 只能声明在内容分区的顶层组件上'),
      );
    }
  });

  const backdrops = section.components.filter(
    (component): boolean => component.layout.layer === 'backdrop',
  );
  if (backdrops.length === 0) {
    return errors;
  }

  if (backdrops.length > 1) {
    section.components.forEach((component, index): void => {
      if (component.layout.layer !== 'backdrop') {
        return;
      }
      errors.push(
        schemaError(
          `${basePath}/${index}/layout/layer`,
          `内容分区 ${section.id} 声明了 ${backdrops.length} 个 backdrop，最多允许一个`,
        ),
      );
    });
  }
  if (section.components.length === backdrops.length) {
    errors.push(
      schemaError(
        `/sections/${sectionIndex}/components`,
        `内容分区 ${section.id} 只有 backdrop 组件，没有可叠放其上的组件`,
      ),
    );
  }
  if (section.container !== 'plain') {
    errors.push(
      schemaError(
        `/sections/${sectionIndex}/container`,
        `声明 backdrop 的内容分区必须使用 container: plain，当前为 ${section.container ?? '缺省'}`,
      ),
    );
  }
  return errors;
}

export function sectionNavigationErrors(page: Page, sectionIds: ReadonlySet<string>): TypedError[] {
  const errors: TypedError[] = [];
  const groupIds = new Set<string>();
  const groupedSections = new Set<string>();
  (page.sectionGroups ?? []).forEach((group, index): void => {
    if (groupIds.has(group.id)) {
      errors.push(schemaError(`/sectionGroups/${index}/id`, '内容分区组 id 重复'));
    }
    groupIds.add(group.id);
    group.sectionIds.forEach((id, childIndex): void => {
      const path = `/sectionGroups/${index}/sectionIds/${childIndex}`;
      if (!sectionIds.has(id)) {
        errors.push(schemaError(path, '内容分区组引用了不存在的分区'));
      }
      if (groupedSections.has(id)) {
        errors.push(schemaError(path, '每个分区只能属于一个内容分区组'));
      }
      groupedSections.add(id);
    });
  });
  if (page.defaultSectionGroup !== undefined && !groupIds.has(page.defaultSectionGroup)) {
    errors.push(schemaError('/defaultSectionGroup', '默认内容分区组不存在'));
  }
  if (
    page.sectionGroupParam !== undefined &&
    (!page.sectionGroups?.length ||
      !page.params?.some(
        (param): boolean => param.id === page.sectionGroupParam && param.type === 'string',
      ))
  ) {
    errors.push(
      schemaError('/sectionGroupParam', '内容组初值必须引用已声明的 string 页面参数且存在内容组'),
    );
  }
  const anchored = new Set<string>();
  (page.sectionAnchors ?? []).forEach((anchor, index): void => {
    if (!sectionIds.has(anchor.sectionId) || anchored.has(anchor.sectionId)) {
      errors.push(schemaError(`/sectionAnchors/${index}/sectionId`, '锚点分区不存在或重复'));
    }
    anchored.add(anchor.sectionId);
  });
  return errors;
}

interface DetailViewCheckContext {
  page: Page;
  filterIds: ReadonlySet<string>;
  filtersById: ReadonlyMap<string, FilterDeclaration>;
  componentIds: Set<string>;
  detailIds: Set<string>;
  baseSources: ReadonlySet<string>;
  errors: TypedError[];
}

function collectBaseSources(page: Page): Set<string> {
  const baseSources = new Set<string>();
  walkPageComponents(
    {
      sections: page.sections,
      detailViews: page.detailViews?.filter((view): boolean => view.mode === 'snapshot'),
    },
    (component): void => {
      Object.values(component.data ?? {}).forEach((id): Set<string> => baseSources.add(id));
    },
  );
  for (const id of baseSources) {
    computeDependencies(page.dataSources[id]?.compute ?? []).forEach(
      (depId): Set<string> => baseSources.add(depId),
    );
  }
  return baseSources;
}

export function detailViewErrors(
  page: Page,
  filterIds: ReadonlySet<string>,
  filtersById: ReadonlyMap<string, FilterDeclaration>,
  componentIds: Set<string>,
): TypedError[] {
  const ctx: DetailViewCheckContext = {
    page,
    filterIds,
    filtersById,
    componentIds,
    detailIds: new Set<string>(),
    baseSources: collectBaseSources(page),
    errors: [],
  };
  (page.detailViews ?? []).forEach((view, index): void => checkDetailView(ctx, view, index));
  return ctx.errors;
}

function checkDetailView(
  ctx: DetailViewCheckContext,
  view: NonNullable<Page['detailViews']>[number],
  index: number,
): void {
  const path = `/detailViews/${index}`;
  if (ctx.detailIds.has(view.id)) {
    ctx.errors.push(schemaError(`${path}/id`, '详情视图 id 重复'));
  }
  ctx.detailIds.add(view.id);
  const viewSources = new Set<string>();
  walkComponents(view.components, `${path}/components`, (component): void =>
    Object.values(component.data ?? {}).forEach((id): Set<string> => viewSources.add(id)),
  );
  for (const id of viewSources) {
    computeDependencies(ctx.page.dataSources[id]?.compute ?? []).forEach(
      (depId): Set<string> => viewSources.add(depId),
    );
  }
  if (view.mode === 'snapshot' && view.filters?.length) {
    ctx.errors.push(schemaError(`${path}/filters`, '快照详情不得声明独立参数'));
  }
  checkDetailFilters(ctx, view, viewSources, path);
  walkComponents(view.components, `${path}/components`, (component, componentPath): void =>
    checkDetailComponent(ctx, component, componentPath),
  );
}

function sourceConsumesFilter(source: DataSource | undefined, id: string): boolean {
  return !!(
    sourceFilterIds(source).includes(id) ||
    source?.compute?.some(
      (op): boolean =>
        (op.op === 'selectField' && op.filter === id) ||
        (op.op === 'timeFill' && 'filter' in op.range && op.range.filter === id),
    )
  );
}

function checkDetailFilters(
  ctx: DetailViewCheckContext,
  view: NonNullable<Page['detailViews']>[number],
  viewSources: ReadonlySet<string>,
  path: string,
): void {
  for (const id of view.filters ?? []) {
    const filter = ctx.filtersById.get(id);
    if (
      !filter ||
      filter.visible !== false ||
      !['dimension', 'timePoint', 'timeRange'].includes(filter.type)
    ) {
      ctx.errors.push(
        schemaError(
          `${path}/filters`,
          '详情参数必须引用隐藏的 dimension/timePoint/timeRange 筛选声明',
        ),
      );
    }
    if (filter?.type === 'dimension' && filter.hierarchy) {
      ctx.errors.push(schemaError(`${path}/filters`, '详情参数不支持层级维度'));
    }
    if (
      ![...viewSources].some((sourceId): boolean =>
        sourceConsumesFilter(ctx.page.dataSources[sourceId], id),
      )
    ) {
      ctx.errors.push(schemaError(`${path}/filters`, '详情参数必须被该视图的数据源显式消费'));
    }
    for (const sourceId of ctx.baseSources) {
      if (sourceConsumesFilter(ctx.page.dataSources[sourceId], id)) {
        ctx.errors.push(
          schemaError(`${path}/filters`, '详情独立参数不得被页面主内容或快照视图消费'),
        );
      }
    }
  }
}

function checkDetailComponent(
  ctx: DetailViewCheckContext,
  component: Component,
  componentPath: string,
): void {
  if (ctx.componentIds.has(component.id)) {
    ctx.errors.push(schemaError(`${componentPath}/id`, 'component id 重复'));
  }
  ctx.componentIds.add(component.id);
  const props = component.props as { actions?: unknown; pagination?: { mode: string } };
  if (
    !['text', 'table', 'barChart', 'lineChart', 'pieChart', 'gauge'].includes(component.type) ||
    props.actions
  ) {
    ctx.errors.push(schemaError(componentPath, '详情只允许说明、图表和表格，不允许递归动作或容器'));
  }
  if (props.pagination?.mode === 'query') {
    ctx.errors.push(schemaError(componentPath, '详情表格当前只支持完整结果的本地分页'));
  }
  if (component.type === 'text' && component.props.links?.length) {
    ctx.errors.push(schemaError(componentPath, '详情说明不允许跨页链接'));
  }
  if (
    Object.values(component.data ?? {}).some(
      (id): boolean =>
        ctx.page.dataSources[id]?.source.type === 'pagedJoin' ||
        ctx.page.dataSources[id]?.source.type === 'pagedUnion',
    )
  ) {
    ctx.errors.push(schemaError(componentPath, '详情不支持组合窗口结果'));
  }
  if (component.type === 'table') {
    checkDetailTable(ctx.page, component, componentPath, ctx.errors);
  }
  ctx.errors.push(...componentErrors(ctx.page, component, componentPath, ctx.filterIds));
}

function hasUnsupportedDetailColumn(columns: TableColumnNode[]): boolean {
  return columns.some((column): boolean =>
    column.kind === 'group'
      ? hasUnsupportedDetailColumn(column.children)
      : !!(
          column.filterable ||
          column.selection ||
          column.link ||
          column.openDetail ||
          column.navigate
        ),
  );
}

function checkDetailTable(
  page: Page,
  component: Extract<Component, { type: 'table' }>,
  componentPath: string,
  errors: TypedError[],
): void {
  if (hasUnsupportedDetailColumn(component.props.columns)) {
    errors.push(schemaError(componentPath, '详情表格只支持展示、排序与本地分页'));
  }
  const source = page.dataSources[component.data.main];
  if (source?.source.type === 'query') {
    const order = ordinaryQuery(source.source.query).body.dsl_list[0]?.order;
    if (
      source.source.resultScope !== 'complete' ||
      (order && typeof order === 'object' && ('limit' in order || 'offset' in order))
    ) {
      errors.push(schemaError(componentPath, '详情表格要求完整结果，不能本地处理查询窗口'));
    }
  }
}

interface QueryTableOwner {
  sourceId: string;
  componentPath: string;
  reason?: string;
}

export function queryPaginationErrors(page: Page): TypedError[] {
  const errors: TypedError[] = [];
  const references = new Map<string, string[]>();
  const queryTables: QueryTableOwner[] = [];

  walkPageComponents(page, (component, componentPath): void => {
    for (const [slot, sourceId] of Object.entries(component.data ?? {})) {
      addDataReference(references, sourceId, `${componentPath}/data/${escapePointer(slot)}`);
    }
    if (component.type === 'aiSummary') {
      addSummaryReferences(page, component, componentPath, references);
    }
    if (component.type === 'table') {
      checkTablePaginationOwnership(page, component, componentPath, queryTables, errors);
    }
  });

  for (const { sourceId, componentPath, reason } of queryTables) {
    const usages = references.get(sourceId) ?? [];
    if (usages.length !== 1) {
      errors.push(
        schemaError(
          `${componentPath}/data/main`,
          `${reason ?? '查询分页'}表格必须独占页面数据源 ${sourceId}，当前引用 ${usages.length} 次`,
        ),
      );
    }
  }
  return errors;
}

function addDataReference(references: Map<string, string[]>, sourceId: string, path: string): void {
  const paths = references.get(sourceId) ?? [];
  paths.push(path);
  references.set(sourceId, paths);
}

function addSummaryReferences(
  page: Page,
  component: Extract<Component, { type: 'aiSummary' }>,
  componentPath: string,
  references: Map<string, string[]>,
): void {
  const props = component.props;
  if (hasAiSummaryBody(props)) {
    return;
  }
  if (props.scope) {
    Object.values(aiSummaryRelatedData(page, props, {}, component.id)).forEach((related): void =>
      addDataReference(references, related.source, `${componentPath}/props/scope`),
    );
    return;
  }
  const sources = aiSummarySourceReferences(props);
  if (sources) {
    for (const [index, sourceId] of sources.ids.entries()) {
      addDataReference(references, sourceId, `${componentPath}/props/${sources.key}/${index}`);
    }
  }
  for (const [name, related] of Object.entries(props.relatedData ?? {})) {
    addDataReference(
      references,
      related.source,
      `${componentPath}/props/relatedData/${escapePointer(name)}/source`,
    );
  }
}

function querySearchNeedsOwner(
  component: Extract<Component, { type: 'table' }>,
  source: DataSource | undefined,
): boolean {
  return (
    !!component.props.toolbar?.search &&
    source?.source.type === 'query' &&
    source.source.resultScope !== 'complete' &&
    component.props.pagination?.mode !== 'query'
  );
}

function completeSource(source: DataSource | undefined): boolean {
  const localOrder =
    source?.source.type === 'query'
      ? ordinaryQuery(source.source.query).body.dsl_list[0]?.order
      : undefined;
  return (
    source?.source.type === 'query' &&
    source.source.resultScope === 'complete' &&
    !(
      localOrder &&
      typeof localOrder === 'object' &&
      ('limit' in localOrder || 'offset' in localOrder)
    )
  );
}

function checkTablePaginationOwnership(
  page: Page,
  component: Extract<Component, { type: 'table' }>,
  componentPath: string,
  queryTables: QueryTableOwner[],
  errors: TypedError[],
): void {
  const pagination = component.props.pagination;
  const sourceId = component.data.main;
  const source = page.dataSources[sourceId];
  if (pagination?.mode === 'local' && source?.source.type !== 'inline' && !completeSource(source)) {
    errors.push(
      schemaError(
        `${componentPath}/props/pagination/mode`,
        `pagination.mode='local' 只允许绑定 inline 或显式 complete 且无分页窗口的数据源:${sourceId}`,
      ),
    );
  }
  if (querySearchNeedsOwner(component, source) || conditionalTableNeedsOwner(component, source)) {
    queryTables.push({ sourceId, componentPath, reason: '查询搜索' });
  }
  if (pagination?.mode !== 'query') {
    return;
  }
  if (source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion') {
    queryTables.push({ sourceId, componentPath });
    return;
  }
  if (source?.source.type !== 'query') {
    errors.push(
      schemaError(
        `${componentPath}/props/pagination/mode`,
        `pagination.mode='query' 只允许绑定 query 数据源:${sourceId}`,
      ),
    );
    return;
  }
  queryTables.push({ sourceId, componentPath });
  checkQueryPageInitial(source as QueryDataSource, sourceId, errors);
}

function checkQueryPageInitial(
  source: QueryDataSource,
  sourceId: string,
  errors: TypedError[],
): void {
  const item = ordinaryQuery(source.source.query).body.dsl_list[0];
  const order = jsonRecord(item.order);
  if (!order || order.offset !== 0) {
    errors.push(
      schemaError(
        `/dataSources/${escapePointer(sourceId)}/source/query/body/dsl_list/0/order/offset`,
        '查询分页要求 DQE order.offset 为 0',
      ),
    );
  }
  if (!order || !Number.isInteger(order.limit) || Number(order.limit) <= 0) {
    errors.push(
      schemaError(
        `/dataSources/${escapePointer(sourceId)}/source/query/body/dsl_list/0/order/limit`,
        '查询分页要求 DQE order.limit 为正整数',
      ),
    );
  }
  const initial = source.source.initial;
  if (!initial) {
    return;
  }
  if (initial.totalCount === undefined) {
    errors.push(
      schemaError(
        `/dataSources/${escapePointer(sourceId)}/source/initial/totalCount`,
        '查询分页的内嵌初始行必须声明 totalCount',
      ),
    );
  } else if (
    order &&
    Number.isInteger(order.limit) &&
    initial.rows.length !== Math.min(Number(order.limit), initial.totalCount)
  ) {
    errors.push(
      schemaError(
        `/dataSources/${escapePointer(sourceId)}/source/initial/rows`,
        '查询分页的内嵌初始行必须是完整第一页',
      ),
    );
  }
}
