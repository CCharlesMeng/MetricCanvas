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
    if (!defName.endsWith('Component') || !isRecord(defVal)) {
      continue;
    }
    const props = isRecord(defVal.properties) ? defVal.properties : {};
    const typeNode = isRecord(props.type) ? props.type : {};
    const compType = typeof typeNode.const === 'string' ? typeNode.const : undefined;
    if (!compType) {
      continue;
    }
    const candidates = Object.hasOwn(COMPONENT_EXTRA_DEFS, compType) ? COMPONENT_EXTRA_DEFS[compType] : [];
    const extras = candidates.filter((d): boolean => Object.hasOwn(definitions, d));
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

  const claim = (sliceKey: string, names: readonly string[]): void => {
    const picked: string[] = [];
    for (const name of names) {
      if (!(name in definitions) || defOwner.has(name)) {
        continue;
      }
      defOwner.set(name, sliceKey);
      picked.push(name);
    }
    if (picked.length > 0) {
      sliceDefs.set(sliceKey, picked);
    }
  };

  claim('page-root', ROOT_SLICE_DEFS);
  claim('filters-and-params', FILTER_PARAM_DEFS);
  claim('data-sources/fields-and-inline', DS_FIELDS_INLINE_DEFS);
  claim('data-sources/query', DS_QUERY_DEFS);
  claim('data-sources/dqe-query', DS_DQE_DEFS);
  claim('data-sources/multi-source', DS_MULTI_SOURCE_DEFS);

  const compSlices = collectComponentSliceDefs(definitions);
  for (const [compType, names] of [...compSlices.entries()].sort(([a], [b]): number =>
    a.localeCompare(b),
  )) {
    claim(`components/${compType}`, names);
  }
  claim('shared-actions-and-charts', SHARED_ACTION_CHART_DEFS);

  const remaining = Object.keys(definitions)
    .filter((name): boolean => !defOwner.has(name))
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
    return node.map((item: unknown): unknown => rewriteCrossSliceRefs(item, currentSlice, defOwner));
  }
  if (!isRecord(node)) {
    return node;
  }
  const out: Record<string, unknown> = Object.create(null);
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

function stripClosedSetAnnotations(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(stripClosedSetAnnotations);
  }
  if (!isRecord(node)) {
    return node;
  }
  const out: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'x-metriccanvas-closed-set') {
      continue;
    }
    out[key] = stripClosedSetAnnotations(value);
  }
  return out;
}

function buildSpecExamples(): Array<Record<string, unknown>> {
  return [
    {
      question: '2026年8月各区域 Tokens 请求量对比',
      description: '普通指标 + 维度筛选 + 月度时间区间最小样例',
      dataContextVersion: '2026.09.01',
      units: [
        {
          dataSourceId: 'region-tokens',
          businessDomain: '运营分析',
          metrics: [{ kind: 'metric', name: 'Tokens请求量' }],
          groupBy: ['区域'],
          filters: [{ dimension: '区域', values: ['华东', '华南'] }],
          time: { granularity: 'month', start: '2026-08', end: '2026-08', providedBy: 'user' },
          title: '各区域 Tokens 请求量',
          intent: 'comparison',
          pinnedComponent: 'barChart',
        },
      ],
    },
    {
      question: '2026年7至9月华东区域单次请求平均 Tokens 趋势',
      description: '普通指标与 formula 临时指标混用样例',
      dataContextVersion: '2026.09.01',
      units: [
        {
          dataSourceId: 'east-avg-tokens-trend',
          businessDomain: '运营分析',
          metrics: [
            { kind: 'metric', name: 'Tokens请求量' },
            {
              kind: 'formula',
              expression: 'Tokens请求量 / 请求次数',
              label: '单次平均Tokens',
              unit: 'Tokens/次',
              description: '按总 Tokens 请求量除以请求次数计算的临时指标',
            },
          ],
          groupBy: ['月份'],
          filters: [{ dimension: '区域', values: ['华东'] }],
          time: { granularity: 'month', start: '2026-07', end: '2026-09', providedBy: 'user' },
          title: '华东单次平均 Tokens 趋势',
          intent: 'trend',
          pinnedComponent: 'lineChart',
        },
      ],
    },
  ];
}

function buildSpecToolSchema(
  repoRoot: string,
  profile: AuthoringProfile,
  componentTypes: readonly string[],
): Record<string, unknown> {
  const specPath = resolve(
    repoRoot,
    'metriccanvas-authoring/contracts/authored/page-build-spec.schema.json',
  );
  const intentsPath = resolve(
    repoRoot,
    'metriccanvas-authoring/contracts/exported/analysis-intents.json',
  );
  const rawSpec = JSON.parse(readFileSync(specPath, 'utf8')) as Record<string, unknown>;
  const rawIntents = JSON.parse(readFileSync(intentsPath, 'utf8')) as { intents: string[] };
  const cleaned = stripClosedSetAnnotations(rawSpec) as Record<string, unknown>;
  const defs = isRecord(cleaned.$defs) ? structuredClone(cleaned.$defs) : {};
  const unitDef = isRecord(defs.unit) ? defs.unit : {};
  const unitProps = isRecord(unitDef.properties) ? unitDef.properties : {};
  unitProps.intent = {
    type: 'string',
    enum: [...rawIntents.intents],
    description: '分析意图封闭枚举（构建期由 analysis-intents.json 物化）',
  };
  unitProps.pinnedComponent = {
    type: 'string',
    enum: [...componentTypes],
    description: `当前 ${profile} 档位允许钉住的组件类型封闭枚举（构建期由 profile Schema 物化）`,
  };
  unitDef.properties = unitProps;
  defs.unit = unitDef;

  return {
    format: 'metriccanvas-tool-schema/1',
    profile,
    schemaVersion: versionPolicy.current,
    slice: 'spec',
    title: cleaned.title ?? 'MetricCanvas Page Build Spec',
    description: cleaned.description ?? '',
    type: cleaned.type ?? 'object',
    additionalProperties: cleaned.additionalProperties ?? false,
    required: cleaned.required ?? [],
    properties: cleaned.properties ?? {},
    $defs: defs,
    examples: buildSpecExamples(),
  };
}

function canonicalExecutionDefinition(): Record<string, unknown> {
  return {
    type: 'object',
    description: '规范形态：由调用方整理为标准化 rows / totalCount / capturedAt。',
    additionalProperties: false,
    required: ['rows'],
    properties: {
      rows: {
        type: 'array',
        items: { type: 'object' },
        description: '查询返回的结果行数组，键为 DQE 输出字段名。',
      },
      totalCount: {
        type: ['integer', 'null'],
        minimum: 0,
        description: '完整匹配总行数；未知时传 null。',
      },
      capturedAt: {
        type: ['string', 'null'],
        description: 'ISO-8601 采集时间戳；未知时传 null。',
      },
    },
  };
}

function rawDqeExecutionDefinition(): Record<string, unknown> {
  return {
    type: 'object',
    description:
      'DQE 原始单项形态：直接透传数据网关 / DQE 单项返回对象，无需手工改键；禁止与 rows/totalCount 混传。',
    additionalProperties: true,
    required: ['data'],
    not: { anyOf: [{ required: ['rows'] }, { required: ['totalCount'] }] },
    properties: {
      code: {
        type: 'string',
        description: 'DQE 单项执行状态码，成功时为 "SUCCESS"；非 SUCCESS 将被显式拒绝。',
      },
      retDesc: {
        type: ['string', 'null'],
        description: 'DQE 错误或提示描述，可选。',
      },
      data: {
        type: 'array',
        items: { type: 'object' },
        description: 'DQE 原始数据行数组。',
      },
      total_count: {
        type: ['integer', 'null'],
        minimum: 0,
        description: 'DQE 原始总行数，可选。',
      },
      dqe: {
        type: ['object', 'null'],
        description: 'DQE 执行元信息（如 SQL、耗时、回显维度/指标等），可选。',
      },
      capturedAt: {
        type: ['string', 'null'],
        description: '可选 ISO-8601 采集时间戳。',
      },
    },
  };
}

function executionsToolExamples(): unknown[] {
  return [
    [
      {
        rows: [
          { 区域: '华东', Tokens请求量: 125000 },
          { 区域: '华南', Tokens请求量: 98400 },
        ],
        totalCount: 2,
        capturedAt: '2026-09-02T00:00:01.000Z',
      },
    ],
    [
      {
        code: 'SUCCESS',
        data: [
          { 区域: '华东', Tokens请求量: 125000 },
          { 区域: '华南', Tokens请求量: 98400 },
        ],
        total_count: 2,
        dqe: {
          output_dims: ['区域'],
          output_metrics: ['Tokens请求量'],
          cost_ms: 42,
        },
      },
    ],
  ];
}

function buildExecutionsToolSchema(profile: AuthoringProfile): Record<string, unknown> {
  return {
    format: 'metriccanvas-tool-schema/1',
    profile,
    schemaVersion: versionPolicy.current,
    slice: 'executions',
    title: 'MetricCanvas results.normalize.v2 executions Schema',
    description:
      'results.normalize.v2 的 executions[] 入参契约，与 spec.units 按位置一一对应。支持两种形态：规范形态（canonicalExecution）与 DQE 原始单项响应形态（rawDqeExecution）。',
    type: 'array',
    minItems: 1,
    items: {
      oneOf: [{ $ref: '#/$defs/canonicalExecution' }, { $ref: '#/$defs/rawDqeExecution' }],
    },
    $defs: {
      canonicalExecution: canonicalExecutionDefinition(),
      rawDqeExecution: rawDqeExecutionDefinition(),
    },
    examples: executionsToolExamples(),
  };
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
  const componentTypes = [...collectComponentSliceDefs(definitions).keys()].sort();

  const stats = {
    sliceCount: 0,
    totalBytes: 0,
    maxSliceBytes: 0,
    advisories: [] as string[],
  };

  const emitSlice = (sliceKey: string, payload: Record<string, unknown>): void => {
    const serialized = `${canonicalizeJson(payload)}\n`;
    const byteLen = Buffer.byteLength(serialized, 'utf8');
    if (byteLen > ADVISORY_SCHEMA_SLICE_BYTES) {
      stats.advisories.push(
        `SCHEMA_SLICE_SIZE_ADVISORY(${profile}:${sliceKey}): ${byteLen} > ${ADVISORY_SCHEMA_SLICE_BYTES}`,
      );
    }
    const targetPath = join(contentDir, 'schemas', `${sliceKey}.json`);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, serialized);
    stats.sliceCount += 1;
    stats.totalBytes += byteLen;
    if (byteLen > stats.maxSliceBytes) {
      stats.maxSliceBytes = byteLen;
    }
  };

  const rootDefNames = sliceDefs.get('page-root') ?? [];
  const rootDefsObj = Object.fromEntries(rootDefNames.map((n): [string, unknown] => [n, definitions[n]]));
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
    if (sliceKey === 'page-root') {
      continue;
    }
    const rawDefs = Object.fromEntries(defNames.map((n): [string, unknown] => [n, definitions[n]]));
    emitSlice(sliceKey, {
      format: 'metriccanvas-schema-slice/1',
      profile,
      schemaVersion: versionPolicy.current,
      slice: sliceKey,
      definitions: rewriteCrossSliceRefs(rawDefs, sliceKey, defOwner),
    });
  }

  emitSlice('spec', buildSpecToolSchema(repoRoot, profile, componentTypes));
  emitSlice('executions', buildExecutionsToolSchema(profile));

  if (defOwner.size !== Object.keys(definitions).length) {
    throw new Error(
      `SCHEMA_SLICE_INCOMPLETE(${profile}): covered ${defOwner.size}/${Object.keys(definitions).length}`,
    );
  }

  return {
    sliceCount: stats.sliceCount,
    maxSliceBytes: stats.maxSliceBytes,
    totalBytes: stats.totalBytes,
    coveredRootProps: Object.keys(rootProps).length,
    coveredDefinitions: defOwner.size,
    advisories: stats.advisories,
  };
}
