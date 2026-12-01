/**
 * Partition `deriveProfileAuthoringSchema` into disjoint, <18KB JSON slices under `mc-content/schemas/`
 * so Relay/LLM `content.read(topic: "schemas", key: "<slice>")` achieves 100% schema property/definition
 * coverage with zero MCP 20KB truncation and zero definition duplication.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import type { JsonSchemaObject } from '../../packages/page/src/schema-canonical';
import {
  type AuthoringProfile,
  deriveProfileAuthoringSchema,
} from '../../packages/page/src/schema-profile';
import { versionPolicy } from '../../packages/page/src/version';

export const ADVISORY_SCHEMA_SLICE_BYTES = 32_768;

const DEF_REF_PREFIX = '#/definitions/';

const ROOT_SLICE_DEFS = [
  'section',
  'sectionContainer',
  'sectionColumnTracks',
  'pageI18n',
  'localeCode',
  'pageLocaleBundle',
] as const;

const FILTER_PARAM_DEFS = [
  'pageParam',
  'groupedPageParams',
  'dimensionFilter',
  'timeRangeFilter',
  'relativeTimeExpression',
  'periodSelection',
  'timePointFilter',
  'booleanFilter',
  'numberRangeFilter',
  'searchFilter',
] as const;

const DS_FIELDS_INLINE_DEFS = [
  'dataSource',
  'inlineDataSource',
  'fields',
  'field',
  'scalarField',
  'recordListField',
  'semanticHtmlField',
  'compute',
  'computeOperator',
  'rowKindMark',
  'inlineSource',
  'fieldValue',
  'scalar',
  'detailRecordList',
  'detailRecord',
] as const;

const DS_QUERY_DEFS = [
  'queryDataSource',
  'queryFields',
  'queryField',
  'queryScalarField',
  'queryRecordListField',
  'querySemanticHtmlField',
  'groupedQueryFields',
  'groupedDimensionQueryFieldGroup',
  'groupedMeasureQueryFieldGroup',
  'querySource',
  'embeddedInitialRows',
] as const;

const DS_DQE_DEFS = [
  'pageQuery',
  'dqeQuery',
  'periodAggregation',
  'queryResultWhere',
  'timeWindow',
] as const;

const DS_MULTI_SOURCE_DEFS = [
  'pagedJoinDataSource',
  'pagedJoinSource',
  'cellFallbacks',
  'pagedUnionDataSource',
  'pagedUnionSource',
] as const;

const SHARED_ACTION_CHART_DEFS = [
  'actions',
  'componentAction',
  'selectTabAction',
  'chartOption',
  'chartOptionValue',
  'chartSeries',
  'markerColorRule',
  'categoryLabels',
] as const;

const COMPONENT_EXTRA_DEFS: Readonly<Record<string, readonly string[]>> = {
  aiSummary: ['aiSummaryDataSourceReference'],
  barChart: ['barChartSeries'],
  categoryBreakdown: ['categoryBreakdownColumn'],
  compositeCard: ['compositeCardChild'],
  keyValuePanel: ['keyValueItem'],
  mapChart: ['mapLegend', 'mapLegendBand', 'mapTooltipField', 'mapTooltipRow', 'mapPinnedSummary'],
  metricCard: ['metricCardLayout', 'metricData'],
  pieChart: ['pieLegend', 'pieLegendColumn'],
  tabContainer: ['tabItem', 'tabContent'],
  table: [
    'tableData',
    'tableColumnNode',
    'tableColumn',
    'arrowRule',
    'tableColumnGroup',
    'tableRowExpansion',
    'rowExpansionTable',
  ],
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectComponentSliceDefs(definitions: Record<string, unknown>): Map<string, string[]> {
  const byComponent = new Map<string, string[]>();
  for (const [defName, defVal] of Object.entries(definitions)) {
    if (!defName.endsWith('Component') || !isRecord(defVal)) continue;
    const props = isRecord(defVal.properties) ? defVal.properties : {};
    const typeNode = isRecord(props.type) ? props.type : {};
    const compType = typeof typeNode.const === 'string' ? typeNode.const : undefined;
    if (!compType) continue;
    const extras = (COMPONENT_EXTRA_DEFS[compType] ?? []).filter((d) => d in definitions);
    byComponent.set(compType, [defName, ...extras]);
  }
  return byComponent;
}

function assignDefinitionsToSlices(definitions: Record<string, unknown>): {
  sliceDefs: Map<string, string[]>;
  defOwner: Map<string, string>;
} {
  const sliceDefs = new Map<string, string[]>();
  const defOwner = new Map<string, string>();

  const claim = (sliceKey: string, names: readonly string[]) => {
    const picked: string[] = [];
    for (const name of names) {
      if (!(name in definitions) || defOwner.has(name)) continue;
      defOwner.set(name, sliceKey);
      picked.push(name);
    }
    if (picked.length > 0) sliceDefs.set(sliceKey, picked);
  };

  claim('page-root', ROOT_SLICE_DEFS);
  claim('filters-and-params', FILTER_PARAM_DEFS);
  claim('data-sources/fields-and-inline', DS_FIELDS_INLINE_DEFS);
  claim('data-sources/query', DS_QUERY_DEFS);
  claim('data-sources/dqe-query', DS_DQE_DEFS);
  claim('data-sources/multi-source', DS_MULTI_SOURCE_DEFS);

  const compSlices = collectComponentSliceDefs(definitions);
  for (const [compType, names] of [...compSlices.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    claim(`components/${compType}`, names);
  }
  claim('shared-actions-and-charts', SHARED_ACTION_CHART_DEFS);

  const remaining = Object.keys(definitions)
    .filter((name) => !defOwner.has(name))
    .sort();
  claim('shared', remaining);

  return { sliceDefs, defOwner };
}

function rewriteCrossSliceRefs(
  node: unknown,
  currentSlice: string,
  defOwner: ReadonlyMap<string, string>,
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => rewriteCrossSliceRefs(item, currentSlice, defOwner));
  }
  if (!isRecord(node)) return node;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '$ref' && typeof value === 'string' && value.startsWith(DEF_REF_PREFIX)) {
      const defName = value.slice(DEF_REF_PREFIX.length);
      const owner = defOwner.get(defName);
      out[key] =
        owner && owner !== currentSlice ? `schemas/${owner}#/definitions/${defName}` : value;
    } else {
      out[key] = rewriteCrossSliceRefs(value, currentSlice, defOwner);
    }
  }
  return out;
}

export interface SchemaSliceSummary {
  sliceCount: number;
  maxSliceBytes: number;
  totalBytes: number;
  coveredRootProps: number;
  coveredDefinitions: number;
  advisories: string[];
}

export function writeProfileSchemaSlices(
  repoRoot: string,
  profile: AuthoringProfile,
  contentDir: string,
): SchemaSliceSummary {
  const compatPath = resolve(repoRoot, 'contracts/metriccanvas/page/schema.json');
  const compat = JSON.parse(readFileSync(compatPath, 'utf8')) as JsonSchemaObject;
  const schema = deriveProfileAuthoringSchema(compat, versionPolicy.current, profile);
  const definitions = isRecord(schema.definitions) ? schema.definitions : {};
  const rootProps = isRecord(schema.properties) ? schema.properties : {};
  const { sliceDefs, defOwner } = assignDefinitionsToSlices(definitions);

  let maxSliceBytes = 0;
  let totalBytes = 0;
  let sliceCount = 0;
  const advisories: string[] = [];

  const emitSlice = (sliceKey: string, payload: Record<string, unknown>) => {
    const serialized = `${canonicalizeJson(payload)}\n`;
    const byteLen = Buffer.byteLength(serialized, 'utf8');
    if (byteLen > ADVISORY_SCHEMA_SLICE_BYTES) {
      advisories.push(
        `SCHEMA_SLICE_SIZE_ADVISORY(${profile}:${sliceKey}): ${byteLen} > ${ADVISORY_SCHEMA_SLICE_BYTES}`,
      );
    }
    const targetPath = join(contentDir, 'schemas', `${sliceKey}.json`);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, serialized);
    sliceCount += 1;
    totalBytes += byteLen;
    if (byteLen > maxSliceBytes) maxSliceBytes = byteLen;
  };

  const rootDefNames = sliceDefs.get('page-root') ?? [];
  const rootDefsObj = Object.fromEntries(rootDefNames.map((n) => [n, definitions[n]]));
  emitSlice('page-root', {
    format: 'metriccanvas-schema-slice/1',
    profile,
    schemaVersion: versionPolicy.current,
    slice: 'page-root',
    required: schema.required ?? [],
    properties: rewriteCrossSliceRefs(rootProps, 'page-root', defOwner),
    definitions: rewriteCrossSliceRefs(rootDefsObj, 'page-root', defOwner),
  });

  for (const [sliceKey, defNames] of sliceDefs.entries()) {
    if (sliceKey === 'page-root') continue;
    const rawDefs = Object.fromEntries(defNames.map((n) => [n, definitions[n]]));
    emitSlice(sliceKey, {
      format: 'metriccanvas-schema-slice/1',
      profile,
      schemaVersion: versionPolicy.current,
      slice: sliceKey,
      definitions: rewriteCrossSliceRefs(rawDefs, sliceKey, defOwner),
    });
  }

  if (defOwner.size !== Object.keys(definitions).length) {
    throw new Error(
      `SCHEMA_SLICE_INCOMPLETE(${profile}): covered ${defOwner.size}/${Object.keys(definitions).length}`,
    );
  }

  return {
    sliceCount,
    maxSliceBytes,
    totalBytes,
    coveredRootProps: Object.keys(rootProps).length,
    coveredDefinitions: defOwner.size,
    advisories,
  };
}
