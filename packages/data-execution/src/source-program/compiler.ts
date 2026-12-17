import {
  aiSummaryRelatedData,
  activePageComponents,
  type TabSelections,
  declaredPaginationLimit,
  flattenPageComponents,
  resultSourceIds,
  type Page,
  type DataSource,
} from '@metriccanvas/page/internal';
import { automaticQueryTableSources } from './table-pagination';
import type { Component, ConditionContext } from '@metriccanvas/page/internal';
import { conditionalProjection, presentationQuerySources } from '../query/query-projection';
import type { TableQueryView } from '@metriccanvas/page/internal';

function componentSources(page: Page, component: Component, context?: ConditionContext): string[] {
  const projected = context && conditionalProjection(page, component, context);
  if (projected === null) {
    return [];
  }
  return Object.values((projected ?? component).data ?? {});
}

interface CompiledSources {
  sources: Map<string, DataSource>;
  limits: Map<string, number>;
  automatic: Set<string>;
}

function queryTableLimit(source?: DataSource): number | undefined {
  if (source?.source.type === 'pagedJoin' || source?.source.type === 'pagedUnion') {
    return source.source.pagination.pageSize;
  }
  if (source?.source.type === 'query') {
    return declaredPaginationLimit(source.source.query);
  }
  return undefined;
}

export function compileSources(page: Page): CompiledSources {
  const sources = new Map<string, DataSource>(Object.entries(page.dataSources));
  const limits = new Map<string, number>();
  for (const component of flattenPageComponents({
    sections: page.sections,
    detailViews: page.detailViews?.filter((v): boolean => v.mode === 'snapshot'),
  })) {
    if (component.type !== 'table' || component.props.pagination?.mode !== 'query') {
      continue;
    }
    const limit = queryTableLimit(sources.get(component.data.main));
    if (limit !== undefined) {
      limits.set(component.data.main, limit);
    }
  }
  return { sources, limits, automatic: automaticQueryTableSources(page) };
}
export function executionSourceIds(
  page: Page,
  roots: Iterable<string>,
  sources?: ReadonlyMap<string, DataSource>,
): Set<string> {
  const ids = new Set(roots);
  for (const id of ids) {
    resultSourceIds(sources ? sources.get(id) : page.dataSources[id]).forEach((dependency): Set<string> =>
      ids.add(dependency),
    );
  }
  return ids;
}
export function visibleSourceIds(
  page: Page,
  context?: ConditionContext,
  views?: ReadonlyMap<string, TableQueryView>,
): Set<string> {
  const ids = new Set<string>();
  for (const component of flattenPageComponents({
    sections: page.sections,
    detailViews: page.detailViews?.filter((v): boolean => v.mode === 'snapshot'),
  })) {
    componentSources(page, component, context).forEach((id): Set<string> => ids.add(id));
    if (component.type === 'aiSummary') {
      Object.values(aiSummaryRelatedData(page, component.props, {}, component.id)).forEach(
        (value): Set<string> => ids.add(value.source),
      );
    }
  }
  return executionSourceIds(
    page,
    ids,
    context && presentationQuerySources(page, context, { views }),
  );
}

export function activeSourceIds(
  page: Page,
  selections: TabSelections = {},
  context?: ConditionContext,
  views?: ReadonlyMap<string, TableQueryView>,
): Set<string> {
  const ids = new Set<string>();
  for (const component of activePageComponents(page, selections)) {
    componentSources(page, component, context).forEach((id): Set<string> => ids.add(id));
    if (component.type === 'aiSummary') {
      Object.values(aiSummaryRelatedData(page, component.props, selections, component.id)).forEach(
        (value): Set<string> => ids.add(value.source),
      );
    }
  }
  return executionSourceIds(
    page,
    ids,
    context && presentationQuerySources(page, context, { selections, views }),
  );
}
