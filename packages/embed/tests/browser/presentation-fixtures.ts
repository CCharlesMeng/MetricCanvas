import { readFileSync } from 'node:fs';
import { normalizePageDocument, versionPolicy } from '@metriccanvas/page';
import { filterGroupOptions, type Component } from '@metriccanvas/page/internal';
import type { PageDocument } from '@metriccanvas/page';
import { responsiveFixtures } from '../../../engine/widgets/tests/responsive-fixtures';

interface PresentationFixture {
  name: string;
  document: PageDocument;
}
type PresentationComponent = Exclude<Component, { type: 'filterGroup' }>;

const examples = new URL(
  '../../../../contracts/metriccanvas/page/reference/examples/',
  import.meta.url,
);

/** Public contract examples supply all schema branches; no business attachment is checked in. */
export function presentationFixtures(
  layout: 'report' | 'dashboard' = 'report',
): PresentationFixture[] {
  return Object.entries(responsiveFixtures)
    .filter(
      ([type]): boolean => type !== 'filterGroup' && (layout === 'report' || type !== 'aiSummary'),
    )
    .flatMap(([type, { variants }]): PresentationFixture[] =>
      variants.map((variant): PresentationFixture => {
        const name = `${type}${variant === 'default' ? '' : `-${variant}`}`;
        const document: PageDocument = JSON.parse(
          readFileSync(new URL(`component-${name}.json`, examples), 'utf8'),
        );
        // This matrix exercises chart presentation in both layouts. Dashboard-only controls
        // keep their own full-page acceptance tests instead of entering the Report projection.
        const placedFilters = filterGroupOptions(document);
        for (const section of document.sections) {
          section.components = section.components.filter(
            (component: Component): component is PresentationComponent =>
              component.type !== 'filterGroup',
          );
          for (const component of section.components) {
            if (component.type === 'compositeCard') {
              component.props.components = component.props.components.filter(
                (child: Component): child is PresentationComponent => child.type !== 'filterGroup',
              );
            }
          }
        }
        if (placedFilters.size) {
          document.filters = document.filters?.filter(
            (filter: { id: string }): boolean => !placedFilters.has(filter.id),
          );
          if (!document.filters?.length) {
            delete document.filters;
          }
          for (const source of Object.values(document.dataSources)) {
            if (source.source.type !== 'query') {
              continue;
            }
            for (const id of placedFilters.keys()) {
              delete source.source.query.filterBindings?.[id];
            }
          }
        }
        for (const source of Object.values(document.dataSources)) {
          if (source.source.type !== 'query') {
            continue;
          }
          if (!source.source.initial) {
            source.source.initial = {
              capturedAt: '2026-10-08T00:00:00Z',
              rows: [
                Object.fromEntries(
                  Object.entries(source.fields).map(
                    ([id, field]): [string, number | boolean | string] => {
                      const key: unknown = field.queryField ?? id;
                      if (typeof key !== 'string') {
                        throw new Error(`Invalid query field for ${id}`);
                      }
                      if (field.type === 'number') {
                        return [key, 65];
                      }
                      if (field.type === 'boolean') {
                        return [key, true];
                      }
                      return [key, field.type === 'date' ? '2026-01-01' : '北京'];
                    },
                  ),
                ),
              ],
            };
          }
          source.source.initial.totalCount = source.source.initial.rows.length;
        }
        const normalized = normalizePageDocument(document);
        if (!normalized.ok) {
          throw new Error(`${name}: ${JSON.stringify(normalized.errors)}`);
        }
        return { name, document: normalized.document };
      }),
    );
}

export function configuredTitles(component: Component): string[] {
  const titles: string[] = typeof component.props.title === 'string' ? [component.props.title] : [];
  if (component.type === 'compositeCard') {
    titles.push(...component.props.components.flatMap(configuredTitles));
  }
  if (component.type === 'tabContainer') {
    const active =
      component.props.tabs.find((tab): boolean => tab.id === component.props.defaultTab) ??
      component.props.tabs[0];
    titles.push(
      ...('components' in active ? active.components : [active.component]).flatMap(
        configuredTitles,
      ),
    );
  }
  return titles;
}

export function drawingCount(component: Component): number {
  if (['barChart', 'lineChart', 'pieChart', 'mapChart'].includes(component.type)) {
    return 1;
  }
  if (component.type === 'metricCard') {
    return component.props.progress ? 1 : 0;
  }
  if (component.type === 'compositeCard') {
    return component.props.components.reduce((count, child): number => count + drawingCount(child), 0);
  }
  return 0;
}

export function scalarPage(
  components: Component[],
  filters?: NonNullable<PageDocument['filters']>,
): PageDocument {
  const normalized = normalizePageDocument({
    schemaVersion: versionPolicy.current,
    layout: 'report',
    id: 'presentation-regression',
    dataSources: {
      values: {
        fields: {
          amount: { type: 'number', role: 'measure' },
          name: { type: 'string', role: 'dimension' },
        },
        source: { type: 'inline', rows: [{ amount: 65, name: '配置取值' }] },
      },
    },
    filters,
    sections: [{ id: 'main', container: 'card', components }],
  });
  if (!normalized.ok) {
    throw new Error(JSON.stringify(normalized.errors));
  }
  return normalized.document;
}
