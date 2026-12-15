import { activePageComponents } from '@metriccanvas/page/internal';
import type { Page } from '@metriccanvas/page';
import {
  rowExpansionQuerySources,
  computeDependencies,
  definitionSourceIds,
  flattenPageComponents,
  queryResultDependencies,
} from '@metriccanvas/page/internal';
import { activeSourceIds } from '../source-program/compiler';

function referencedSources(page: Pick<Page, 'sections' | 'detailViews'>): Set<string> {
  const ids = new Set<string>();
  for (const component of flattenPageComponents(page)) {
    Object.values(component.data ?? {}).forEach((id): Set<string> => ids.add(id));
    if (component.type === 'aiSummary') {
      Object.values(component.props.relatedData ?? {}).forEach((value): Set<string> => ids.add(value.source));
    }
  }
  return ids;
}

function dependencies(page: Page, ids: Set<string>): Set<string> {
  for (const id of ids) {
    const source = page.dataSources[id];
    for (const dependency of [
      ...queryResultDependencies(source),
      ...computeDependencies(source?.compute ?? []),
    ]) {
      ids.add(dependency);
    }
  }
  return ids;
}

/** All declared sources except sources used exclusively by click-time query views. */
export function initialQuerySourceIds(
  page: Page,
  context?: import('@metriccanvas/page/internal').ConditionContext,
): string[] {
  const live = dependencies(
    page,
    referencedSources({
      sections: page.sections,
      detailViews: page.detailViews?.filter((view): boolean => view.mode === 'snapshot'),
    }),
  );
  const allLive = new Set(live);
  const active = context
    ? activeSourceIds(page, {}, context)
    : dependencies(
        page,
        new Set(
          activePageComponents(page).flatMap((component): string[] => [
            ...Object.values(component.data ?? {}),
            ...(component.type === 'aiSummary'
              ? Object.values(component.props.relatedData ?? {}).map((data): string => data.source)
              : []),
          ]),
        ),
      );
  const delayed = dependencies(
    page,
    referencedSources({
      sections: [],
      detailViews: page.detailViews?.filter((view): boolean => view.mode === 'query'),
    }),
  );
  for (const id of rowExpansionQuerySources(page)) {
    delayed.add(id);
  }
  const members = new Set(Object.values(page.dataSources).flatMap(definitionSourceIds));
  return Object.entries(page.dataSources).flatMap(([id, source]): string[] =>
    source.source.type !== 'inline' &&
    (!allLive.has(id) || active.has(id)) &&
    (!delayed.has(id) || live.has(id)) &&
    (!members.has(id) || live.has(id))
      ? [id]
      : [],
  );
}
