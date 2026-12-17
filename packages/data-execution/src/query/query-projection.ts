import { projectPeriodKeyUnions } from '../table/table-key-union';
import {
  evaluateCondition,
  aiSummaryRelatedData,
  activePageComponents,
  flattenPageComponents,
  hasColumnConditions,
  hasPeriodComparison,
  hasQueryFieldMapping,
  type Component,
  type ConditionContext,
  type DataSource,
  type DqeQueryDefinition,
  type EffectiveQuery,
  type Page,
  type QueryDataSource,
  type TabSelections,
  type TableQueryView,
} from '@metriccanvas/page/internal';
import { chartPresentation } from '../presentation/chart-presentation';
import { tableColumnPresentation } from '../presentation/table-presentation';
import { projectComputeDemand, referencedStrings as strings } from './compute-demand';

import {
  hasConditionalChanges,
  metricCardFields,
  metricCardPresentation,
} from '../presentation/metric-card-presentation';

/** null means hidden, undefined means an opaque consumer that needs the full source. */
export function conditionalProjection(
  page: Page,
  component: Component,
  context: ConditionContext,
): Component | undefined | null {
  if (component.type === 'metricCard' || component.type === 'mapChart') {
    // Cards without conditional change items retain their existing prefetch across tabs.
    if (component.type === 'metricCard' && !hasConditionalChanges(component)) {
      return component;
    }
    if (evaluateCondition(component.visibleWhen, context).status !== 'allow') {
      return null;
    }
    if (component.type === 'mapChart') {
      return component;
    }
    return metricCardPresentation(component, context);
  }
  if (component.type === 'table') {
    return tableColumnPresentation(page, component, context).component;
  }
  if (component.type === 'barChart' || component.type === 'lineChart') {
    return chartPresentation(page, component, context);
  }
  return undefined;
}

function hasConditionalFields(component: Component): boolean {
  if (component.type === 'metricCard') {
    return hasConditionalChanges(component);
  }
  if (component.type === 'mapChart') {
    return component.visibleWhen !== undefined;
  }
  if (component.type === 'table') {
    return hasColumnConditions(component.props.columns);
  }
  return (
    (component.type === 'barChart' || component.type === 'lineChart') &&
    component.props.series.some((series): boolean => series.visibleWhen !== undefined)
  );
}

function protectedQueryNames(
  source: QueryDataSource,
  required: ReadonlySet<string>,
  business: unknown,
): Set<string> {
  const query = source.source.query;
  const names = strings({
    business,
    filterBindings: query.filterBindings,
    paramBindings: query.paramBindings,
  });
  for (const [id, field] of Object.entries(source.fields)) {
    if (required.has(id) && hasQueryFieldMapping(field)) {
      names.add(field.queryField);
    }
  }
  return names;
}

function complexDimensions(value: unknown): boolean {
  return Array.isArray(value) && value.some((dimension: unknown): boolean => typeof dimension !== 'string');
}

function requiresWholeQuery(query: DqeQueryDefinition): boolean {
  return (
    query.queryModes != null ||
    query.timeModes != null ||
    query.periodAggregation != null ||
    hasPeriodComparison(query)
  );
}

/** Only independent metric outputs are removable. Dimensions always preserve query grain. */
function projectQuery(source: DataSource, required: ReadonlySet<string>): DataSource {
  if (source.source.type !== 'query' || (source.compute?.length ?? 0) > 0) {
    return source;
  }
  const query = source.source.query;
  if (requiresWholeQuery(query) || !query.body || query.body.dsl_list.length !== 1) {
    return source;
  }
  const item = query.body.dsl_list[0];
  if (!Array.isArray(item.output_metrics)) {
    return source;
  }
  const { output_metrics: metrics, ...business } = item;
  if (metrics.some((metric): boolean => typeof metric !== 'string') || complexDimensions(item.output_dims)) {
    return source;
  }
  const protectedNames = protectedQueryNames(source as QueryDataSource, required, business);
  const removable = new Map(
    Object.entries(source.fields).flatMap(
      ([id, field]): Array<readonly [string, string]> =>
        hasQueryFieldMapping(field) && !required.has(id) && !protectedNames.has(field.queryField)
          ? [[field.queryField, id] as const]
          : [],
    ),
  );
  const removed = new Set(
    metrics.filter(
      (metric): metric is string => typeof metric === 'string' && removable.has(metric),
    ),
  );
  if (!removed.size) {
    return source;
  }
  // Unknown/formula output shapes remain intact. Never leave an invalid empty projection.
  const outputs = metrics.filter((metric): boolean => typeof metric !== 'string' || !removed.has(metric));
  if (!outputs.length && (!Array.isArray(item.output_dims) || item.output_dims.length === 0)) {
    return source;
  }
  const fields = Object.fromEntries(
    Object.entries(source.fields).filter(
      ([, field]): boolean => !hasQueryFieldMapping(field) || !removed.has(field.queryField),
    ),
  );
  return {
    ...source,
    fields,
    source: {
      ...source.source,
      query: {
        ...query,
        body: { ...query.body, dsl_list: [{ ...item, output_metrics: outputs }] },
      },
    },
  } as QueryDataSource;
}

/** Union all consumers before narrowing a shared query; explicit execution dependencies stay full. */
export interface QueryDemandOptions {
  selections?: TabSelections;
  views?: ReadonlyMap<string, TableQueryView>;
  roots?: readonly string[];
  presentation?: Pick<Page, 'sections' | 'detailViews'>;
}
export function presentationQuerySources(
  page: Page,
  context: ConditionContext,
  options: QueryDemandOptions = {},
): Map<string, DataSource> {
  const { required, full, metrics } = consumerDemand(page, context, options);
  const sources = new Map(Object.entries(page.dataSources));
  let projected = projectComputeDemand(sources, required, full, options.views);
  const explicit = (options.roots ?? []).filter((root): boolean => !projected.required.has(root));
  if (explicit.length > 0) {
    explicit.forEach((root): Set<string> => full.add(root));
    projected = projectComputeDemand(sources, required, full, options.views);
  }
  projectPeriodKeyUnions(page, projected.sources, context);
  // A conditional consumer may read a joined measure. Propagate eligibility
  // along retained joins, then use the union of field requirements at each leaf.
  for (const id of metrics) {
    for (const op of projected.sources.get(id)?.compute ?? []) {
      if (op.op === 'joinAggregate') {
        metrics.add(op.source);
      }
    }
  }
  return new Map(
    [...projected.sources].map(([id, source]): [string, DataSource] => {
      const fields = projected.required.get(id);
      const projectedSource =
        projected.full.has(id) || !metrics.has(id) || !fields
          ? source
          : projectQuery(source, fields);
      return [id, projectedSource];
    }),
  );
}

function consumerDemand(
  page: Page,
  context: ConditionContext,
  options: QueryDemandOptions,
): { required: Map<string, Set<string>>; full: Set<string>; metrics: Set<string> } {
  const full = new Set<string>();
  const required = new Map<string, Set<string>>();
  const metrics = new Set<string>();
  const consumerPage = options.presentation ? { ...page, ...options.presentation } : page;
  const components = options.selections
    ? activePageComponents(consumerPage, options.selections)
    : flattenPageComponents({
        sections: consumerPage.sections,
        detailViews: consumerPage.detailViews?.filter((view): boolean => view.mode === 'snapshot'),
      });
  for (const component of components) {
    const projected = conditionalProjection(page, component, context);
    if (hasConditionalFields(component)) {
      Object.values(component.data ?? {}).forEach((id): Set<string> => metrics.add(id));
    }
    if (projected === null) {
      continue;
    }
    if (!projected) {
      Object.values(component.data ?? {}).forEach((id): Set<string> => full.add(id));
    } else {
      collectRequiredFields(projected, required);
    }
    if (component.type === 'aiSummary') {
      Object.values(aiSummaryRelatedData(page, component.props, {}, component.id)).forEach(
        (value): Set<string> => full.add(value.source),
      );
    }
  }
  return { required, full, metrics };
}

function collectRequiredFields(component: Component, required: Map<string, Set<string>>): void {
  for (const [slot, id] of Object.entries(component.data ?? {})) {
    const fields = required.get(id) ?? new Set<string>();
    const bindings =
      component.type === 'metricCard'
        ? metricCardFields(component, slot)
        : strings(component.props);
    bindings.forEach((field): Set<string> => fields.add(field));
    required.set(id, fields);
  }
}

/** Frozen exports keep captured predicates/windows and apply the same metric projection. */
export function projectCapturedQuery(
  source: QueryDataSource,
  query?: EffectiveQuery,
): EffectiveQuery | undefined {
  if (
    !query ||
    (Object.keys(query.fieldMappings).length === Object.keys(source.fields).length &&
      Object.keys(source.fields).every((id): boolean => id in query.fieldMappings))
  ) {
    return query;
  }
  const metrics = source.source.query.body?.dsl_list[0]?.output_metrics;
  if (!Array.isArray(metrics)) {
    return query;
  }
  const allowed = new Set(metrics.filter((metric): metric is string => typeof metric === 'string'));
  const body = structuredClone(query.body);
  for (const item of body.dsl_list) {
    if (Array.isArray(item.output_metrics)) {
      item.output_metrics = item.output_metrics.filter(
        (metric): boolean => typeof metric !== 'string' || allowed.has(metric),
      );
    }
  }
  return { ...query, body, fieldMappings: source.fields };
}
