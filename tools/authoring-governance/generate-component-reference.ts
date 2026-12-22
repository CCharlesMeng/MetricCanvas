/**
 * Idempotent truth-source component reference generator.
 * Derives props tables, nested object tables, and Ajv-verified minimal JSON snippets
 * directly from `deriveProfileAuthoringSchema` into every component card's
 * `<!-- AUTO-GENERATED-SCHEMA-REF:START --> ... <!-- AUTO-GENERATED-SCHEMA-REF:END -->` block.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv, { type ValidateFunction } from 'ajv';
import type { JsonSchemaObject } from '../../packages/page/src/schema-canonical';
import {
  type AuthoringProfile,
  deriveProfileAuthoringSchema,
} from '../../packages/page/src/schema-profile';
import { versionPolicy } from '../../packages/page/src/version';

export const AUTO_START_MARKER = '<!-- AUTO-GENERATED-SCHEMA-REF:START -->';
export const AUTO_END_MARKER = '<!-- AUTO-GENERATED-SCHEMA-REF:END -->';
export const MAX_CARD_BYTES = 10_240;

type SchemaNode = Record<string, unknown>;
type DefMap = Record<string, SchemaNode>;

const SKIPPED_NESTED_REFS = new Set([
  'nonEmptyTextValue',
  'textValue',
  'fieldBinding',
  'staticFieldBinding',
  'fieldReference',
  'condition',
  'actions',
  'componentAction',
  'chartOption',
  'chartOptionValue',
  'categoryLabels',
  'markerColorRule',
  'componentLayout',
]);

const NAMED_TYPE_ALIASES: Readonly<Record<string, string>> = {
  nonEmptyTextValue: 'TextValue (string \\| ref)',
  textValue: 'TextValue (string \\| ref)',
  fieldBinding: 'FieldBinding (string \\| { field, format?, ... })',
  staticFieldBinding: 'FieldBinding (string \\| { field, format?, ... })',
  fieldReference: 'FieldRef (string \\| { data?, field })',
  condition: 'Condition',
  componentAction: 'ComponentAction',
  actions: 'ComponentAction[]',
  chartOption: 'EChartsOption',
};

const MAX_NESTED_TABLES = 6;
const MAX_NESTED_FIELDS = 18;

const MINIMAL_COMPONENT_SNIPPETS: Readonly<Record<string, Record<string, unknown>>> = {
  aiSummary: {
    id: 'exec-summary',
    type: 'aiSummary',
    layout: { span: 12 },
    props: {
      title: '核心结论摘要',
      body: '<p>本期核心指标保持稳健增长。</p>',
    },
  },
  barChart: {
    id: 'region-bar',
    type: 'barChart',
    layout: { span: 6 },
    data: { main: 'region-summary' },
    props: {
      title: '各区域对比',
      categoryField: 'region',
      series: [{ field: 'amount', label: '金额' }],
    },
  },
  button: {
    id: 'go-detail',
    type: 'button',
    layout: { span: 3 },
    props: {
      label: '查看明细',
      action: { on: 'click', navigate: { href: '/pages/detail' } },
    },
  },
  categoryBreakdown: {
    id: 'region-breakdown',
    type: 'categoryBreakdown',
    layout: { span: 6 },
    data: { main: 'region-summary' },
    props: {
      title: '分类明细',
      categoryField: 'region',
      columns: [{ field: 'amount', label: '金额' }],
    },
  },
  compositeCard: {
    id: 'kpi-group-card',
    type: 'compositeCard',
    layout: { span: 12 },
    props: {
      title: '指标组合卡',
      components: [
        {
          id: 'inner-kpi',
          type: 'metricCard',
          layout: { span: 6 },
          data: { main: 'kpi-summary' },
          props: {
            variant: 'primaryDetail',
            rows: [{ label: '本期签约额', valueField: 'amount' }],
          },
        },
      ],
    },
  },
  fieldText: {
    id: 'narrative-text',
    type: 'fieldText',
    layout: { span: 12 },
    data: { main: 'project-profile' },
    props: {
      title: '项目说明',
      field: 'summary',
    },
  },
  filterGroup: {
    id: 'region-switch',
    type: 'filterGroup',
    layout: { span: 6 },
    props: {
      filterId: 'region-filter',
      display: 'buttons',
      options: [
        { label: '中国区', value: 'cn' },
        { label: '海外', value: 'intl' },
      ],
    },
  },
  gauge: {
    id: 'target-gauge',
    type: 'gauge',
    layout: { span: 4 },
    data: { main: 'kpi-summary' },
    props: {
      title: '目标达成率',
      valueField: 'achievement_rate',
    },
  },
  iocHeader: {
    id: 'page-header',
    type: 'iocHeader',
    layout: { span: 12 },
    props: {
      identity: { title: '经营总览看板' },
      filterIds: ['period-filter'],
      back: false,
      presentation: { density: 'normal', layout: 'inline' },
    },
  },
  keyValuePanel: {
    id: 'profile-kv',
    type: 'keyValuePanel',
    layout: { span: 6 },
    data: { main: 'project-profile' },
    props: {
      title: '基础档案',
      items: [{ label: '项目名称', field: 'project_name' }],
    },
  },
  lineChart: {
    id: 'monthly-trend',
    type: 'lineChart',
    layout: { span: 6 },
    data: { main: 'monthly-series' },
    props: {
      title: '月度趋势',
      xField: 'month',
      series: [{ field: 'amount', label: '金额' }],
    },
  },
  mapChart: {
    id: 'china-map',
    type: 'mapChart',
    layout: { span: 8 },
    data: { main: 'province-summary' },
    props: {
      title: '区域分布',
      map: 'china',
      nameField: 'province',
      valueField: 'amount',
    },
  },
  metricCard: {
    id: 'kpi-card',
    type: 'metricCard',
    layout: { span: 4 },
    data: { main: 'kpi-summary' },
    props: {
      variant: 'primaryDetail',
      rows: [{ label: '签约额', valueField: 'amount' }],
    },
  },
  pieChart: {
    id: 'share-pie',
    type: 'pieChart',
    layout: { span: 6 },
    data: { main: 'region-summary' },
    props: {
      title: '占比分布',
      categoryField: 'region',
      valueField: 'amount',
    },
  },
  rankingCard: {
    id: 'top-ranking',
    type: 'rankingCard',
    layout: { span: 4 },
    data: { main: 'region-summary' },
    props: {
      title: 'Top 排行',
      nameField: 'region',
      valueField: 'amount',
    },
  },
  rankingDetailCard: {
    id: 'top-detail-ranking',
    type: 'rankingDetailCard',
    layout: { span: 6 },
    data: { main: 'region-summary' },
    props: {
      title: '排行点评',
      nameField: 'region',
      valueField: 'amount',
    },
  },
  reportHeader: {
    id: 'report-top-header',
    type: 'reportHeader',
    layout: { span: 12 },
    props: {
      title: '月度经营分析报告',
      subtitle: '覆盖核心区域指标与趋势',
      exportButtons: [{ format: 'pdf' }],
    },
  },
  tabContainer: {
    id: 'detail-tabs',
    type: 'tabContainer',
    layout: { span: 12 },
    props: {
      title: '专题明细',
      tabs: [
        {
          id: 'tab-overview',
          label: '概览',
          components: [
            {
              id: 'tab-note',
              type: 'text',
              layout: { span: 12 },
              props: { body: '页签内容区' },
            },
          ],
        },
      ],
    },
  },
  table: {
    id: 'detail-table',
    type: 'table',
    layout: { span: 12 },
    data: { main: 'detail-list' },
    props: {
      title: '明细表',
      columns: [
        { field: 'region', title: '区域' },
        { field: 'amount', title: '金额' },
      ],
      pagination: { mode: 'local', pageSize: 10 },
    },
  },
  text: {
    id: 'note-text',
    type: 'text',
    layout: { span: 12 },
    props: {
      body: '统计口径说明文本。',
    },
  },
};

function isRecord(value: unknown): value is SchemaNode {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getRefName(node: SchemaNode): string | undefined {
  if (typeof node.$ref === 'string' && node.$ref.startsWith('#/definitions/')) {
    return node.$ref.slice('#/definitions/'.length);
  }
  if (Array.isArray(node.allOf) && node.allOf.length === 1 && isRecord(node.allOf[0])) {
    return getRefName(node.allOf[0]);
  }
  return undefined;
}

function resolveSchema(node: unknown, defs: DefMap, seen = new Set<string>()): SchemaNode {
  if (!isRecord(node)) {
    return {};
  }
  const refName = getRefName(node);
  if (refName && !seen.has(refName) && isRecord(defs[refName])) {
    const next = new Set(seen);
    next.add(refName);
    return resolveSchema(defs[refName], defs, next);
  }
  return node;
}

interface MergedPropsInfo {
  properties: Map<string, SchemaNode[]>;
  alwaysRequired: Set<string>;
  sometimesRequired: Set<string>;
}

function addBranchProperties(
  node: SchemaNode,
  defs: DefMap,
  target: Map<string, SchemaNode[]>,
): void {
  const resolved = resolveSchema(node, defs);
  if (isRecord(resolved.properties)) {
    for (const [key, val] of Object.entries(resolved.properties)) {
      if (!isRecord(val)) {
        continue;
      }
      if ('not' in val && Object.keys(val).length === 1) {
        continue;
      }
      const list = target.get(key) ?? [];
      list.push(val);
      target.set(key, list);
    }
  }
  for (const branchKey of ['anyOf', 'oneOf', 'allOf'] as const) {
    if (!Array.isArray(resolved[branchKey])) {
      continue;
    }
    for (const child of resolved[branchKey] as unknown[]) {
      if (isRecord(child)) {
        addBranchProperties(child, defs, target);
      }
    }
  }
}

function collectRequiredSets(
  node: SchemaNode,
  defs: DefMap,
): { alwaysRequired: Set<string>; sometimesRequired: Set<string> } {
  const resolved = resolveSchema(node, defs);
  const alwaysRequired = new Set<string>(
    Array.isArray(resolved.required) ? (resolved.required as string[]) : [],
  );
  const sometimesRequired = new Set<string>();
  for (const key of ['anyOf', 'oneOf'] as const) {
    const branches = resolved[key];
    if (!Array.isArray(branches) || branches.length === 0) {
      continue;
    }
    const branchReqs = branches
      .filter(isRecord)
      .map(
        (b): Set<string> =>
          new Set(
            Array.isArray(resolveSchema(b, defs).required)
              ? (resolveSchema(b, defs).required as string[])
              : [],
          ),
      );
    for (const reqSet of branchReqs) {
      for (const field of reqSet) {
        sometimesRequired.add(field);
      }
    }
    for (const field of sometimesRequired) {
      if (branchReqs.every((set): boolean => set.has(field))) {
        alwaysRequired.add(field);
      }
    }
  }
  return { alwaysRequired, sometimesRequired };
}

function mergeObjectProperties(node: SchemaNode, defs: DefMap): MergedPropsInfo {
  const properties = new Map<string, SchemaNode[]>();
  addBranchProperties(node, defs, properties);
  const { alwaysRequired, sometimesRequired } = collectRequiredSets(node, defs);
  return { properties, alwaysRequired, sometimesRequired };
}

function formatLiteral(value: unknown): string {
  return JSON.stringify(value);
}

function dedupeJoin(items: string[]): string {
  const unique = [...new Set(items.filter(Boolean))];
  return unique.join(' \\| ');
}

function describeObjectSummary(resolved: SchemaNode): string {
  if (!isRecord(resolved.properties)) {
    return 'object';
  }
  const keys = Object.keys(resolved.properties);
  if (keys.length === 0) {
    return 'object';
  }
  if (keys.length <= 4) {
    return `object { ${keys.join(', ')} }`;
  }
  return `object { ${keys.slice(0, 4).join(', ')}, … }`;
}

function describeBranchList(
  nodes: unknown[],
  defs: DefMap,
  depth: number,
  seen: Set<string>,
): string {
  return dedupeJoin(nodes.filter(isRecord).map((b): string => describeSchema(b, defs, depth + 1, seen)));
}

function describeEnumValues(values: unknown[]): string {
  if (values.length > 20) {
    const sample = values.slice(0, 6).map(formatLiteral).join(' \\| ');
    return `${sample} \\| …（共 ${values.length} 项，全表见 specs/formats-and-conditions 或 schemas/shared）`;
  }
  return dedupeJoin(values.map(formatLiteral));
}

function describeRefNode(refName: string, defs: DefMap, depth: number, seen: Set<string>): string {
  if (Object.hasOwn(NAMED_TYPE_ALIASES, refName)) {
    return NAMED_TYPE_ALIASES[refName];
  }
  if (seen.has(refName)) {
    return refName;
  }
  const next = new Set(seen);
  next.add(refName);
  return isRecord(defs[refName]) ? describeSchema(defs[refName], defs, depth, next) : refName;
}

function describeCompoundBranches(
  node: SchemaNode,
  defs: DefMap,
  depth: number,
  seen: Set<string>,
): string | undefined {
  for (const key of ['oneOf', 'anyOf', 'allOf'] as const) {
    if (Array.isArray(node[key])) {
      return describeBranchList(node[key], defs, depth, seen);
    }
  }
  return undefined;
}

function describeSchema(
  node: SchemaNode,
  defs: DefMap,
  depth = 0,
  seen = new Set<string>(),
): string {
  if (depth > 3) {
    return 'object';
  }
  const refName = getRefName(node);
  if (refName) {
    return describeRefNode(refName, defs, depth, seen);
  }
  if (node.const !== undefined) {
    return formatLiteral(node.const);
  }
  if (Array.isArray(node.enum)) {
    return describeEnumValues(node.enum);
  }
  const compound = describeCompoundBranches(node, defs, depth, seen);
  if (compound !== undefined) {
    return compound;
  }
  if (node.type === 'array') {
    const itemDesc = isRecord(node.items)
      ? describeSchema(node.items, defs, depth + 1, seen)
      : 'unknown';
    return itemDesc.includes('\\|') ? `(${itemDesc})[]` : `${itemDesc}[]`;
  }
  if (node.type === 'object' || isRecord(node.properties)) {
    return describeObjectSummary(node);
  }
  if (Array.isArray(node.type)) {
    return dedupeJoin(node.type.map(String));
  }
  return typeof node.type === 'string' ? node.type : 'unknown';
}

function describeVariants(nodes: SchemaNode[], defs: DefMap): string {
  return dedupeJoin(nodes.map((n): string => describeSchema(n, defs, 0, new Set())));
}

function escapeCell(text: string): string {
  return text.replaceAll('\n', ' ').replaceAll('|', '\\|').replaceAll('\\\\|', '\\|');
}

interface NestedTarget {
  label: string;
  schema: SchemaNode;
}

function unwrapNestedObjectSchema(
  node: SchemaNode,
  defs: DefMap,
): { labelSuffix: string; schema: SchemaNode } | undefined {
  const refName = getRefName(node);
  if (refName && SKIPPED_NESTED_REFS.has(refName)) {
    return undefined;
  }
  const resolved = resolveSchema(node, defs);
  if (resolved.type === 'array' && isRecord(resolved.items)) {
    const itemRef = getRefName(resolved.items);
    if (itemRef && SKIPPED_NESTED_REFS.has(itemRef)) {
      return undefined;
    }
    const itemSchema = resolveSchema(resolved.items, defs);
    const mergedItem = mergeObjectProperties(itemSchema, defs);
    if (mergedItem.properties.size >= 2) {
      return { labelSuffix: '[]', schema: itemSchema };
    }
    return undefined;
  }
  const merged = mergeObjectProperties(resolved, defs);
  if (merged.properties.size >= 2) {
    return { labelSuffix: '', schema: resolved };
  }
  return undefined;
}

function collectNestedTargets(propsInfo: MergedPropsInfo, defs: DefMap): NestedTarget[] {
  const targets: NestedTarget[] = [];
  for (const [propName, variants] of propsInfo.properties.entries()) {
    if (targets.length >= MAX_NESTED_TABLES) {
      break;
    }
    const first = variants[0];
    if (!first) {
      continue;
    }
    const unwrapped = unwrapNestedObjectSchema(first, defs);
    if (!unwrapped) {
      continue;
    }
    targets.push({
      label: `props.${propName}${unwrapped.labelSuffix}`,
      schema: unwrapped.schema,
    });
  }
  return targets;
}

function renderPropertyTable(info: MergedPropsInfo, defs: DefMap, maxRows?: number): string[] {
  const entries = [...info.properties.entries()];
  const shown = maxRows ? entries.slice(0, maxRows) : entries;
  const lines = ['| 属性 | 必填 | 类型与合法枚举 |', '| :--- | :--- | :--- |'];
  for (const [key, variants] of shown) {
    let req: string;
    if (info.alwaysRequired.has(key)) {
      req = '是';
    } else if (info.sometimesRequired.has(key)) {
      req = '条件';
    } else {
      req = '否';
    }
    const typeText = escapeCell(describeVariants(variants, defs));
    lines.push(`| \`${key}\` | ${req} | ${typeText} |`);
  }
  if (maxRows && entries.length > maxRows) {
    lines.push(
      `| … | — | 其余 ${entries.length - maxRows} 项见对应 \`schemas/components/*\` 分片 |`,
    );
  }
  return lines;
}

function buildComponentValidator(compDefName: string, defs: DefMap): ValidateFunction {
  const ajv = new Ajv({ allErrors: true, strict: false });
  return ajv.compile({
    $ref: `#/definitions/${compDefName}`,
    definitions: defs,
  });
}

function renderAutoGeneratedBlock(
  profile: AuthoringProfile,
  compType: string,
  compDefName: string,
  defs: DefMap,
): string {
  const compDef = defs[compDefName];
  if (!isRecord(compDef) || !isRecord(compDef.properties)) {
    throw new Error(`Missing component definition: ${profile}:${compDefName}`);
  }
  const propsSchema = isRecord(compDef.properties.props) ? compDef.properties.props : {};
  const propsInfo = mergeObjectProperties(propsSchema, defs);
  const nestedTargets = collectNestedTargets(propsInfo, defs);

  const snippet = Object.hasOwn(MINIMAL_COMPONENT_SNIPPETS, compType) ? MINIMAL_COMPONENT_SNIPPETS[compType] : undefined;
  if (!snippet) {
    throw new Error(`Missing minimal snippet for component: ${compType}`);
  }
  const validateComp = buildComponentValidator(compDefName, defs);
  if (!validateComp(snippet)) {
    const details = (validateComp.errors ?? [])
      .map((err): string => `${err.instancePath || '/'}:${err.keyword}:${err.message ?? ''}`)
      .join('; ');
    throw new Error(`Minimal snippet invalid for ${profile}:${compType}: ${details}`);
  }

  const lines: string[] = [
    AUTO_START_MARKER,
    `## Schema 真源速查（\`${compType}\`）`,
    '',
    `> 由 \`deriveProfileAuthoringSchema\`（\`${profile}\` 档位）自动派生；完整嵌套定义见 \`content.read(topic="schemas", key="components/${compType}")\`。`,
    '',
    '### `props` 属性与枚举',
    '',
    ...renderPropertyTable(propsInfo, defs),
  ];

  if (nestedTargets.length > 0) {
    lines.push('', '### 高频嵌套结构');
    for (const target of nestedTargets) {
      const nestedInfo = mergeObjectProperties(target.schema, defs);
      lines.push(
        '',
        `#### \`${target.label}\``,
        '',
        ...renderPropertyTable(nestedInfo, defs, MAX_NESTED_FIELDS),
      );
    }
  }

  lines.push(
    '',
    '### 最小合法组件 JSON 片段',
    '',
    '```json',
    JSON.stringify(snippet, null, 2),
    '```',
    AUTO_END_MARKER,
  );

  return lines.join('\n');
}

export function spliceAutoSection(existingText: string, generatedBlock: string): string {
  const startIdx = existingText.indexOf(AUTO_START_MARKER);
  const endIdx = existingText.indexOf(AUTO_END_MARKER);
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = existingText.slice(0, startIdx).trimEnd();
    const after = existingText.slice(endIdx + AUTO_END_MARKER.length).trim();
    const merged = after
      ? `${before}\n\n${generatedBlock}\n\n${after}\n`
      : `${before}\n\n${generatedBlock}\n`;
    return merged;
  }
  return `${existingText.trimEnd()}\n\n${generatedBlock}\n`;
}

export interface ComponentReferenceRunResult {
  checked: number;
  updated: number;
  drifted: string[];
  oversized: string[];
  maxBytes: number;
}

export function syncComponentReferences(
  repoRoot: string,
  governanceRoot: string,
  options: { checkOnly?: boolean } = {},
): ComponentReferenceRunResult {
  const compatPath = resolve(repoRoot, 'contracts/metriccanvas/page/schema.json');
  const compat = JSON.parse(readFileSync(compatPath, 'utf8')) as JsonSchemaObject;
  const drifted: string[] = [];
  const oversized: string[] = [];
  let checked = 0;
  let updated = 0;
  let maxBytes = 0;

  for (const profile of ['dashboard', 'report'] as const) {
    const schema = deriveProfileAuthoringSchema(compat, versionPolicy.current, profile);
    const defs = (isRecord(schema.definitions) ? schema.definitions : {}) as DefMap;
    const componentDefs = Object.entries(defs)
      .filter(([name]): boolean => name.endsWith('Component'))
      .sort(([a], [b]): number => a.localeCompare(b));

    for (const [compDefName, defVal] of componentDefs) {
      const compType =
        isRecord(defVal.properties) && isRecord(defVal.properties.type)
          ? defVal.properties.type.const
          : undefined;
      if (typeof compType !== 'string') {
        continue;
      }

      const cardPath = join(governanceRoot, profile, 'components', `${compType}.md`);
      if (!existsSync(cardPath)) {
        drifted.push(`MISSING:${profile}/components/${compType}.md`);
        continue;
      }

      const existing = readFileSync(cardPath, 'utf8');
      const block = renderAutoGeneratedBlock(profile, compType, compDefName, defs);
      const next = spliceAutoSection(existing, block);
      const byteLen = Buffer.byteLength(next, 'utf8');
      checked += 1;
      if (byteLen > maxBytes) {
        maxBytes = byteLen;
      }
      if (byteLen > MAX_CARD_BYTES) {
        oversized.push(`${profile}/components/${compType}.md (${byteLen} > ${MAX_CARD_BYTES})`);
      }

      if (next !== existing) {
        if (options.checkOnly) {
          drifted.push(`${profile}/components/${compType}.md`);
        } else {
          writeFileSync(cardPath, next, 'utf8');
          updated += 1;
        }
      }
    }
  }

  return {
    checked,
    updated,
    drifted,
    oversized,
    maxBytes,
  };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const checkOnly = args.includes('--check');
  const positional = args.filter((arg): boolean => arg !== '--check');
  const defaultGovRoot = resolve(fileURLToPath(import.meta.url), '..');
  const repoRoot = positional[0] ? resolve(positional[0]) : resolve(defaultGovRoot, '../..');
  const governanceRoot = positional[1] ? resolve(positional[1]) : defaultGovRoot;

  const result = syncComponentReferences(repoRoot, governanceRoot, { checkOnly });
  if (result.oversized.length > 0) {
    process.stderr.write(`COMPONENT_CARD_OVERSIZED:\n${result.oversized.join('\n')}\n`);
    process.exit(1);
  }
  if (checkOnly && result.drifted.length > 0) {
    process.stderr.write(`COMPONENT_REFERENCE_DRIFT:\n${result.drifted.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`${JSON.stringify({ status: 'ok', checkOnly, ...result })}\n`);
}
