import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import { fieldBindingLeaves, fieldName, fieldSlot } from '../../../packages/page/src/fields/field';
import type { MetricCardProps, MetricCardRow } from '../../../packages/page/src/page';

type DocumentObject = Record<string, unknown>;
interface QueryKey { queryField: string; schemaId?: string; dimensions?: Record<string, string[]> }
interface CatalogEntry { code: string; source: string; query: QueryKey }
type MetricCatalog = ReadonlyMap<string, readonly CatalogEntry[]>;
interface MetricRequest {
  dataSource: string;
  field: string;
  queryField: string;
  schemaId?: string;
  dimensions: Record<string, string[]>;
}
interface BoundMetric { request: MetricRequest; contract: DocumentObject }

function isList(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function record(value: unknown): DocumentObject | undefined {
  return value && typeof value === 'object' && !isList(value)
    ? (value as DocumentObject)
    : undefined;
}

function key(query: Pick<QueryKey, 'schemaId' | 'queryField'>): string {
  return JSON.stringify([query.schemaId ?? null, query.queryField]);
}

export function indexMetricDirectory(input: unknown): MetricCatalog {
  const metrics = record(input)?.metrics;
  if (!isList(metrics) || !metrics.length) {
    throw new TypeError('指标说明目录需提供非空 metrics 数组');
  }
  const catalog = new Map<string, CatalogEntry[]>();
  for (const [index, value] of metrics.entries()) {
    for (const entry of catalogEntries(value, index)) {
      const identity = key(entry.query);
      const entries = catalog.get(identity) ?? [];
      entries.push(entry);
      catalog.set(identity, entries);
    }
  }
  return catalog;
}

function catalogEntries(value: unknown, index: number): CatalogEntry[] {
  const metric = record(value);
  const code = metric?.code;
  const source = metric?.source;
  const queries = metric?.queries;
  if (typeof code !== 'string' || !/^\S+$/.test(code) || typeof source !== 'string') {
    throw new TypeError(`metrics[${index}] 需提供 code、source 和非空 queries 数组`);
  }
  if (!source.trim() || !isList(queries) || !queries.length) {
    throw new TypeError(`metrics[${index}] 需提供 code、source 和非空 queries 数组`);
  }
  return queries.map((rawQuery: unknown, queryIndex): CatalogEntry => ({
    code,
    source,
    query: catalogQuery(rawQuery, `metrics[${index}].queries[${queryIndex}]`),
  }));
}

function catalogQuery(value: unknown, path: string): QueryKey {
  const query = record(value);
  const queryField = query?.queryField;
  const schemaId = query?.schemaId;
  if (typeof queryField !== 'string' || !queryField.trim()) {
    throw new TypeError(`${path} 需提供 queryField，并可选填 schemaId`);
  }
  if (schemaId !== undefined && (typeof schemaId !== 'string' || !schemaId.trim())) {
    throw new TypeError(`${path} 需提供 queryField，并可选填 schemaId`);
  }
  if (query?.dimensions === undefined) {
    return { queryField, schemaId };
  }
  return { queryField, schemaId, dimensions: catalogDimensions(query.dimensions, path) };
}

function catalogDimensions(value: unknown, path: string): Record<string, string[]> {
  const dimensions = record(value);
  if (!dimensions) {
    throw new TypeError(`${path}.dimensions 需为固定维度映射`);
  }
  return Object.fromEntries(
    Object.entries(dimensions).map(([name, values]): [string, string[]] => {
      if (!name.trim() || !isList(values) || !values.length) {
        throw new TypeError(`${path}.dimensions.${name} 需为非空字符串数组`);
      }
      if (!values.every((part: unknown): part is string => typeof part === 'string')) {
        throw new TypeError(`${path}.dimensions.${name} 需为非空字符串数组`);
      }
      return [name, values];
    }),
  );
}

function dynamicDimensions(query: DocumentObject): Set<unknown> {
  const declarations = [query.filterBindings, query.paramBindings, query.queryResultBindings];
  return new Set(
    declarations
      .flatMap((value): unknown[] => Object.values(record(value) ?? {}))
      .map(record)
      .filter((binding): boolean => binding?.target === 'dimension')
      .map((binding): unknown => binding?.queryField),
  );
}

function fixedDimensions(item: DocumentObject, query: DocumentObject): Record<string, string[]> {
  const conditions = record(item.filter)?.dims;
  if (!isList(conditions)) {
    return {};
  }
  const dynamic = dynamicDimensions(query);
  const fixed = new Map<string, string[]>();
  const seen = new Set<string>();
  for (const condition of conditions) {
    const dim = record(condition);
    const name = dim?.dim_name;
    if (typeof name !== 'string' || dynamic.has(name)) {
      continue;
    }
    const values = dimensionValues(dim);
    if (!seen.has(name) && values) {
      fixed.set(name, values);
    } else {
      fixed.delete(name);
    }
    seen.add(name);
  }
  return Object.fromEntries(fixed);
}

function dimensionValues(dimension?: DocumentObject): string[] | undefined {
  if (
    !dimension ||
    Object.keys(dimension).some((property): boolean => property !== 'dim_name' && property !== 'dim_value_list')
  ) {
    return undefined;
  }
  const values = dimension.dim_value_list;
  if (
    isList(values) &&
    values.length > 0 &&
    values.every((value: unknown): value is string => typeof value === 'string')
  ) {
    return values;
  }
  return undefined;
}

function measureField(
  field: string,
  source?: DocumentObject,
): DocumentObject | undefined {
  const fields = record(source?.fields);
  const flatField = record(fields?.[field]);
  return flatField?.role === 'measure' ? flatField : record(record(fields?.measures)?.[field]);
}

function singleMetricQuery(
  source?: DocumentObject,
): { query: DocumentObject; item: DocumentObject; schemaId?: string } | undefined {
  const definition = record(source?.source);
  const query = record(definition?.query);
  if (definition?.type !== 'query' || query?.language !== 'dqe') {
    return undefined;
  }
  if (query.queryModes || query.timeModes) {
    return undefined;
  }
  const items = record(query.body)?.dsl_list;
  if (!isList(items) || items.length !== 1) {
    return undefined;
  }
  const item = record(items[0]);
  if (!item || (item.schema_id !== undefined && typeof item.schema_id !== 'string')) {
    return undefined;
  }
  return { query, item, schemaId: item.schema_id };
}

function sourceMetricRequest(
  dataSource: string,
  field: string,
  source?: DocumentObject,
): BoundMetric | undefined {
  const contract = measureField(field, source);
  if (!contract || typeof contract.queryField !== 'string') {
    return undefined;
  }
  const metric = singleMetricQuery(source);
  if (!metric) {
    return undefined;
  }
  const { queryField } = contract;
  const { item, query, schemaId } = metric;
  const outputs = item.output_metrics;
  if (
    !isList(outputs) ||
    !outputs.includes(queryField) ||
    outputs.some((output: unknown): boolean => record(output)?.alias === queryField)
  ) {
    return undefined;
  }
  return {
    request: {
      dataSource,
      field,
      queryField,
      schemaId,
      dimensions: fixedDimensions(item, query),
    },
    contract,
  };
}

function rowRequests(
  page: DocumentObject,
  card: DocumentObject,
  row: MetricCardRow,
): Array<BoundMetric | undefined> {
  const sources = record(page.dataSources);
  const slots = record(card.data);
  return fieldBindingLeaves(row.valueField).map((binding): BoundMetric | undefined => {
    const sourceId = slots?.[fieldSlot(binding)];
    return typeof sourceId === 'string'
      ? sourceMetricRequest(sourceId, fieldName(binding), record(sources?.[sourceId]))
      : undefined;
  });
}

function compareScope(query: QueryKey, request: MetricRequest): 'match' | 'miss' | 'unknown' {
  let missing = false;
  for (const [dimension, expected] of Object.entries(query.dimensions ?? {})) {
    const actual = Object.hasOwn(request.dimensions, dimension)
      ? request.dimensions[dimension]
      : undefined;
    if (!actual) {
      missing = true;
      continue;
    }
    if (
      JSON.stringify([...new Set(actual)].sort()) !== JSON.stringify([...new Set(expected)].sort())
    ) {
      return 'miss';
    }
  }
  return missing ? 'unknown' : 'match';
}

function matchRequest(
  catalog: MetricCatalog,
  request: MetricRequest,
): { exact: CatalogEntry[]; possible: Set<string> } {
  const exact: CatalogEntry[] = [];
  const possible = new Set<string>();
  for (const entry of catalog.get(key(request)) ?? []) {
    const scope = compareScope(entry.query, request);
    if (scope === 'match') {
      exact.push(entry);
    }
    if (scope !== 'miss') {
      possible.add(entry.code);
    }
  }
  return { exact, possible };
}

type MetricMatch =
  | { reason: 'ambiguous-catalog' | 'catalog-match-required'; code?: never }
  | { reason: 'metric-code-conflict'; existing: unknown; code: string }
  | { code: string; sources: string[]; reason?: never };

type MetricCheck = MetricRequest & MetricMatch;
type RowPlan = { readonly path: string } & (
  | { readonly status: 'existing' | 'disabled' }
  | {
      readonly status: 'review';
      readonly reason: 'unsupported-binding' | 'catalog-required';
      readonly requests: MetricRequest[];
    }
  | { readonly status: 'review'; readonly requests: MetricCheck[] }
  | { readonly status: 'ready'; readonly requests: MetricCheck[] }
);

function matchBoundMetric(catalog: MetricCatalog, metric: BoundMetric): MetricMatch {
  const { exact, possible } = matchRequest(catalog, metric.request);
  if (possible.size > 1) {
    return { reason: 'ambiguous-catalog' };
  }
  if (!exact.length) {
    return { reason: 'catalog-match-required' };
  }
  const code = exact[0].code;
  const existing = metric.contract.metricCode;
  if (existing !== undefined && existing !== code) {
    return { reason: 'metric-code-conflict', existing, code };
  }
  return { code, sources: [...new Set(exact.map((entry): string => entry.source))] };
}

function planRow(
  page: DocumentObject,
  card: DocumentObject,
  row: MetricCardRow,
  path: string,
  catalog?: MetricCatalog,
): RowPlan {
  const at = { path: `${path}/showDefinition` };
  if (row.showDefinition !== undefined) {
    return { ...at, status: row.showDefinition ? 'existing' : 'disabled' } as const;
  }
  const bindings = rowRequests(page, card, row);
  const metrics = bindings.filter((metric): metric is BoundMetric => metric !== undefined);
  const requests = metrics.map((metric): MetricRequest => metric.request);
  if (!metrics.length || metrics.length !== bindings.length) {
    return { ...at, status: 'review', reason: 'unsupported-binding', requests } as const;
  }
  if (!catalog) {
    return { ...at, status: 'review', reason: 'catalog-required', requests } as const;
  }
  const matches = metrics.map((metric): { metric: BoundMetric; match: MetricMatch } => ({
    metric,
    match: matchBoundMetric(catalog, metric),
  }));
  const checks = matches.map(({ metric, match }): MetricCheck => ({ ...metric.request, ...match }));
  if (matches.some(({ match }): string | undefined => match.reason)) {
    return { ...at, status: 'review', requests: checks } as const;
  }
  for (const { metric, match } of matches) {
    metric.contract.metricCode ??= match.code;
  }
  row.showDefinition = true;
  return { ...at, status: 'ready', requests: checks } as const;
}

/** Input has passed the product validator. Each row is written after all its bindings match. */
export function planMetricTips(
  page: DocumentObject,
  catalog?: MetricCatalog,
): { cards: unknown[]; changes: number; candidate: DocumentObject } {
  const cards: unknown[] = [];
  let changes = 0;
  const candidate = structuredClone(page);
  walkDocumentComponents(candidate, (card, path): void => {
    if (card.type !== 'metricCard') {
      return;
    }
    const props = card.props as MetricCardProps;
    const at = { componentId: card.id, path: `${path}/props` };
    if (props.tipCode !== undefined) {
      cards.push({ ...at, status: 'existing', code: props.tipCode });
      return;
    }
    const rows = (['rows', 'secondaryRows'] as const).flatMap((group): RowPlan[] =>
      (props[group] ?? []).map(
        (row, index): RowPlan =>
          planRow(candidate, card, row, `${at.path}/${group}/${index}`, catalog),
      ),
    );
    changes += rows.filter(
      (row): row is Extract<RowPlan, { status: 'ready' }> => row.status === 'ready',
    ).length;
    cards.push({ ...at, rows });
  });
  return { cards, changes, candidate };
}
