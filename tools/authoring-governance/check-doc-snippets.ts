/**
 * Executable doc-snippet & code-truth reconciliation gate for `tools/authoring-governance/`.
 *
 * 1. Parses fenced JSON blocks tagged with `mc-valid:<slot>` or `mc-invalid:<slot> [expect=<substr>]`
 *    across `{dashboard,report}/{specs,components,patterns}/*.md` and validates them against the real
 *    profile authoring Schema, `@metriccanvas/page` `parsePage`, and `lintPageTables`.
 * 2. Reconciles code-exported rule truth matrices (`FILTER_CONDITION_PART_RULES` and
 *    `FILTER_GROUP_FIXED_FORBIDDEN_KEYS`) against the corresponding governance cards.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv, { type ValidateFunction } from 'ajv';
import { FILTER_CONDITION_PART_RULES } from '../../packages/page/src/filters/filter-condition-sample';
import { FILTER_GROUP_FIXED_FORBIDDEN_KEYS } from '../../packages/page/src/filters/filter-group';
import { lintPageTables } from '../../packages/page/src/lint/table-linter';
import { pageSchema } from '../../packages/page/src/schema';
import {
  type AuthoringProfile,
  deriveProfileAuthoringSchema,
} from '../../packages/page/src/schema-profile';
import { parsePage } from '../../packages/page/src/validate';
import { versionPolicy } from '../../packages/page/src/version';

export type SnippetKind = 'valid' | 'invalid';
export type SnippetSlot =
  | 'page'
  | 'dataSource'
  | 'filter'
  | 'condition'
  | 'rowCondition'
  | 'component'
  | 'column'
  | 'navigate';

export interface TaggedSnippet {
  file: string;
  line: number;
  kind: SnippetKind;
  slot: SnippetSlot;
  expect?: string;
  rawJson: string;
}

const VALID_SLOTS = new Set<SnippetSlot>([
  'page',
  'dataSource',
  'filter',
  'condition',
  'rowCondition',
  'component',
  'column',
  'navigate',
]);

const TAGGED_FENCE_RE =
  /^```json\s+mc-(?<kind>valid|invalid):(?<slot>[A-Za-z]+)(?:\s+expect=(?<expect>\S+))?\s*$/;

export function stripDocSnippetAnnotations(markdown: string): string {
  return markdown.replace(
    /^```json\s+mc-(?:valid|invalid):[A-Za-z]+(?:\s+expect=\S+)?\s*$/gm,
    '```json',
  );
}

export function extractTaggedSnippets(markdown: string, relFile: string): TaggedSnippet[] {
  const lines = markdown.split('\n');
  const snippets: TaggedSnippet[] = [];
  for (let i = 0; i < lines.length; i++) {
    const match = TAGGED_FENCE_RE.exec(lines[i].trimEnd());
    if (!match) {
      continue;
    }
    const kind = match.groups?.kind as SnippetKind;
    const slot = match.groups?.slot as SnippetSlot;
    const expect = match.groups?.expect;
    const bodyLines: string[] = [];
    let j = i + 1;
    while (j < lines.length && !lines[j].trimEnd().startsWith('```')) {
      bodyLines.push(lines[j]);
      j += 1;
    }
    snippets.push({
      file: relFile,
      line: i + 1,
      kind,
      slot,
      ...(expect ? { expect } : {}),
      rawJson: bodyLines.join('\n').trim(),
    });
    i = j;
  }
  return snippets;
}

function baseHarnessFilters(profile: AuthoringProfile): Array<Record<string, unknown>> {
  return [
    {
      id: 'period',
      type: 'timeRange',
      ...(profile === 'dashboard'
        ? { display: 'period', precision: 'month', required: true, default: { mode: 'month' } }
        : { precision: 'month' }),
      label: '统计期间',
    },
    {
      id: 'biz-caliber',
      type: 'dimension',
      dimension: 'biz_caliber',
      label: '口径',
      default: ['商务'],
    },
    {
      id: 'region-hierarchy',
      type: 'dimension',
      dimension: 'org_tree',
      label: '组织层级',
      hierarchy: [
        { id: 'geo', dimension: 'geo_dept', label: '地区部' },
        { id: 'office', dimension: 'rep_office', label: '代表处' },
      ],
      defaultLevel: 'geo',
    },
    {
      id: 'site-scope',
      type: 'dimension',
      dimension: 'site_scope',
      label: '站点范围',
      default: ['国内'],
    },
    {
      id: 'key-only',
      type: 'boolean',
      label: '仅看重点客户',
      default: false,
    },
    {
      id: 'amount-range',
      type: 'numberRange',
      label: '金额区间',
    },
    {
      id: 'keyword',
      type: 'search',
      label: '关键词',
    },
    {
      id: 'snapshot-date',
      type: 'timePoint',
      granularity: 'date',
      label: '截止日期',
    },
    ...(profile === 'dashboard'
      ? [
          {
            id: 'caliber',
            type: 'dimension',
            dimension: 'caliber_code',
            label: '口径',
            display: 'tabs',
            selection: { mode: 'single', required: true },
            options: [
              { value: '商务', label: '商务' },
              { value: '合同', label: '合同' },
            ],
            default: ['商务'],
          },
          {
            id: 'currency',
            type: 'dimension',
            dimension: 'currency_code',
            label: '币种',
            display: 'tabs',
            selection: { mode: 'single', required: true },
            options: [
              { value: 'CNY', label: '人民币' },
              { value: 'USD', label: '美元' },
            ],
            default: ['CNY'],
          },
          {
            id: 'time-modes',
            type: 'timeRange',
            display: 'modes',
            label: '时间模式',
            required: true,
            defaultMode: 'day',
            modes: [
              {
                id: 'day',
                default: { unit: 'day', range: { kind: 'lastN', n: 7 }, includeCurrent: false },
              },
              {
                id: 'isoWeek',
                default: { unit: 'week', range: { kind: 'previousComplete' }, includeCurrent: false },
              },
              {
                id: 'month',
                default: { unit: 'month', range: { kind: 'lastN', n: 6 }, includeCurrent: false },
              },
            ],
          },
        ]
      : []),
  ];
}

function baseHarnessDataSources(profile: AuthoringProfile): Record<string, unknown> {
  return {
    'region-options': {
      fields: {
        region: {
          type: 'string',
          role: 'dimension',
          label: '地区部',
          queryField: '地区部',
          nullable: false,
        },
        amount: {
          type: 'number',
          role: 'measure',
          label: '金额',
          queryField: '金额',
        },
      },
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['地区部'],
                output_metrics: ['金额'],
                filter: { dims: [], metrics: [] },
                order: {},
              },
            ],
          },
        },
      },
    },
    'sales-query': {
      fields: {
        'row-id': {
          type: 'string',
          role: 'dimension',
          label: '记录ID',
          queryField: '记录ID',
          nullable: false,
        },
        region: {
          type: 'string',
          role: 'dimension',
          label: '地区部',
          queryField: '地区部',
          nullable: false,
        },
        amount: {
          type: 'number',
          role: 'measure',
          label: '金额',
          unit: '万元',
          queryField: '金额',
        },
        rate: {
          type: 'number',
          role: 'measure',
          label: '规范率',
          unit: '%',
          defaultFormat: 'percent-1',
          queryField: '规范率',
        },
        flag: {
          type: 'boolean',
          role: 'dimension',
          label: '是否重点',
          queryField: '是否重点',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['记录ID', '地区部', '是否重点'],
                output_metrics: ['金额', '规范率'],
                filter: { dims: [], metrics: [], time: { is_aggregate: 0 } },
                order: {},
              },
            ],
          },
          filterBindings: {
            ...(profile === 'dashboard' ? { period: { target: 'time' } } : {}),
            'biz-caliber': { target: 'dimension', queryField: '口径' },
            'site-scope': { target: 'dimension', queryField: '站点范围' },
          },
        },
      },
    },
    ...(profile === 'dashboard'
      ? {
          'top-customers': {
            fields: {
              'cust-id': {
                type: 'string',
                role: 'dimension',
                label: '客户编码',
                queryField: '客户编码',
                nullable: false,
              },
              tokens: {
                type: 'number',
                role: 'measure',
                label: '用量',
                queryField: 'Tokens用量',
              },
            },
            source: {
              type: 'query',
              resultScope: 'complete',
              query: {
                language: 'dqe',
                body: {
                  dsl_list: [
                    {
                      output_dims: ['客户编码'],
                      output_metrics: ['Tokens用量'],
                      filter: { dims: [], metrics: [], time: { is_aggregate: 1 } },
                      order: { order_by_field: 'Tokens用量', type: 'desc' },
                    },
                  ],
                },
              },
            },
          },
        }
      : {}),
  };
}

function baseHarnessPage(profile: AuthoringProfile): Record<string, unknown> {
  return {
    schemaVersion: versionPolicy.current,
    id: 'doc-snippet-harness',
    layout: profile,
    filters: baseHarnessFilters(profile),
    dataSources: baseHarnessDataSources(profile),
    sections: [
      {
        id: 'main',
        components: [
          {
            id: 'base-note',
            type: 'text',
            layout: { span: 12 },
            props: { body: '基线说明' },
          },
        ],
      },
    ],
  };
}

function wrapDataSourceSnippet(
  profile: AuthoringProfile,
  parsed: unknown,
): Record<string, unknown> {
  const page = baseHarnessPage(profile);
  const dataSources = page.dataSources as Record<string, unknown>;
  dataSources['demo-source'] = parsed;
  const ds = parsed as {
    fields?: Record<string, unknown>;
    source?: {
      type?: string;
      resultScope?: string;
      query?: { body?: { dsl_list?: Array<{ order?: { limit?: unknown } }> } };
    };
  };
  const firstField = ds?.fields ? Object.keys(ds.fields)[0] : 'region';
  const hasOrderLimit = typeof ds?.source?.query?.body?.dsl_list?.[0]?.order?.limit === 'number';
  let pagination: { mode: 'query' } | { mode: 'local'; pageSize: number } | undefined;
  if (ds?.source?.type === 'query' && hasOrderLimit) {
    pagination = { mode: 'query' };
  } else if (ds?.source?.type === 'query' && ds.source.resultScope === 'complete') {
    pagination = { mode: 'local', pageSize: 20 };
  } else {
    pagination = undefined;
  }
  page.sections = [
    {
      id: 'main',
      components: [
        {
          id: 'demo-table',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'demo-source' },
          props: {
            ...(pagination ? { pagination } : {}),
            columns: [{ field: firstField ?? 'region', title: '字段' }],
          },
        },
      ],
    },
  ];
  return page;
}

function wrapSnippetInPage(
  profile: AuthoringProfile,
  slot: SnippetSlot,
  parsed: unknown,
): Record<string, unknown> {
  if (slot === 'page') {
    return parsed as Record<string, unknown>;
  }
  if (slot === 'dataSource') {
    return wrapDataSourceSnippet(profile, parsed);
  }
  const page = baseHarnessPage(profile);
  if (slot === 'filter') {
    const filters = page.filters as Array<Record<string, unknown>>;
    const incoming = parsed as Record<string, unknown>;
    const idx = filters.findIndex((item): boolean => item.id === incoming.id);
    if (idx >= 0) {
      filters[idx] = incoming;
    } else {
      filters.push(incoming);
    }
    return page;
  }
  if (slot === 'condition') {
    const sections = page.sections as Array<Record<string, unknown>>;
    sections[0].visibleWhen = parsed;
    return page;
  }
  if (slot === 'rowCondition') {
    page.sections = [
      {
        id: 'main',
        components: [
          {
            id: 'cond-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales-query' },
            props: {
              rowKey: 'row-id',
              rowVisibleWhen: parsed,
              columns: [{ field: 'region', title: '地区部' }],
            },
          },
        ],
      },
    ];
    return page;
  }
  if (slot === 'component') {
    page.sections = [{ id: 'main', components: [parsed] }];
    return page;
  }
  if (slot === 'column') {
    page.sections = [
      {
        id: 'main',
        components: [
          {
            id: 'col-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'sales-query' },
            props: { rowKey: 'row-id', columns: [parsed] },
          },
        ],
      },
    ];
    return page;
  }
  page.sections = [
    {
      id: 'main',
      components: [
        {
          id: 'nav-btn',
          type: 'button',
          layout: { span: 3 },
          props: {
            label: '跳转',
            action: { on: 'click', navigate: parsed },
          },
        },
      ],
    },
  ];
  return page;
}

function collectSnippetDiagnostics(
  doc: Record<string, unknown>,
  validateProfile: ValidateFunction,
): string[] {
  const messages: string[] = [];
  if (!validateProfile(doc)) {
    for (const err of validateProfile.errors ?? []) {
      const paramInfo = err.params ? JSON.stringify(err.params) : '';
      messages.push(
        `schema:${err.instancePath || '/'}:${err.keyword}:${err.message ?? ''}:${paramInfo}`,
      );
    }
  }
  const parsed = parsePage(doc);
  if (!parsed.ok) {
    for (const err of parsed.errors) {
      messages.push(`validate:${err.path}:${err.code ?? err.type}:${err.message}`);
    }
  }
  const lint = lintPageTables(doc);
  for (const warn of lint.warnings) {
    messages.push(`lint:${warn.path}:${warn.code}:${warn.message}`);
  }
  return messages;
}

function validateTaggedSnippet(
  snippet: TaggedSnippet,
  profile: AuthoringProfile,
  validateProfile: ValidateFunction,
  violations: string[],
): void {
  const loc = `${snippet.file}:${snippet.line}`;
  if (!VALID_SLOTS.has(snippet.slot)) {
    violations.push(`DOC_SNIPPET_UNKNOWN_SLOT(${loc}): ${snippet.slot}`);
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(snippet.rawJson);
  } catch (error) {
    violations.push(`DOC_SNIPPET_JSON_PARSE(${loc}): ${String(error)}`);
    return;
  }
  const doc = wrapSnippetInPage(profile, snippet.slot, parsed);
  const diagnostics = collectSnippetDiagnostics(doc, validateProfile);

  if (snippet.kind === 'valid' && diagnostics.length > 0) {
    violations.push(`DOC_SNIPPET_VALID_FAILED(${loc}): ${diagnostics.slice(0, 3).join(' | ')}`);
  }
  if (snippet.kind === 'invalid') {
    const expected = snippet.expect;
    if (diagnostics.length === 0) {
      violations.push(`DOC_SNIPPET_INVALID_PASSED(${loc}): 反例片段意外通过了全部校验`);
      return;
    }
    if (expected && !diagnostics.some((msg): boolean => msg.includes(expected))) {
      violations.push(
        `DOC_SNIPPET_EXPECT_MISMATCH(${loc}): 预期包含 "${expected}"，实际为 ${diagnostics.slice(0, 2).join(' | ')}`,
      );
    }
  }
}

export function checkCodeRuleTruthSync(governanceRoot: string): string[] {
  const violations: string[] = [];

  for (const profile of ['dashboard', 'report'] as const) {
    const condPath = join(governanceRoot, profile, 'specs', 'formats-and-conditions.md');
    if (!existsSync(condPath)) {
      continue;
    }
    const condText = readFileSync(condPath, 'utf8');
    for (const rule of FILTER_CONDITION_PART_RULES) {
      if (!condText.includes(`\`${rule.filterType}\``) || !condText.includes(`\`${rule.part}\``)) {
        violations.push(
          `RULE_TRUTH_MISSING(${profile}/specs/formats-and-conditions.md): 缺少条件规则 ${rule.filterType} -> part:"${rule.part}"`,
        );
      }
    }
    if (!condText.includes('`containsAny`')) {
      violations.push(
        `RULE_TRUTH_MISSING(${profile}/specs/formats-and-conditions.md): 缺少维度筛选器合法操作符 containsAny`,
      );
    }
  }

  const fgPath = join(governanceRoot, 'dashboard', 'components', 'filterGroup.md');
  if (existsSync(fgPath)) {
    const fgText = readFileSync(fgPath, 'utf8');
    for (const key of FILTER_GROUP_FIXED_FORBIDDEN_KEYS) {
      if (!fgText.includes(`\`${key}\``)) {
        violations.push(
          `RULE_TRUTH_MISSING(dashboard/components/filterGroup.md): 缺少 filterGroup 禁用字段 \`${key}\``,
        );
      }
    }
  }

  return violations;
}

function* profileSnippets(governanceRoot: string, profileDir: string): Generator<TaggedSnippet> {
  for (const sub of ['specs', 'components', 'patterns']) {
    const subDir = join(profileDir, sub);
    if (!existsSync(subDir)) {
      continue;
    }
    for (const file of readdirSync(subDir)
      .filter((f): boolean => f.endsWith('.md'))
      .sort()) {
      const abs = join(subDir, file);
      const rel = relative(governanceRoot, abs).replaceAll('\\', '/');
      const snippets = extractTaggedSnippets(readFileSync(abs, 'utf8'), rel);
      yield* snippets;
    }
  }
}

export function checkAllDocSnippets(governanceRoot: string): {
  violations: string[];
  checkedValid: number;
  checkedInvalid: number;
} {
  const ajv = new Ajv({ allErrors: true, strict: false });
  const violations: string[] = [];
  let checkedValid = 0;
  let checkedInvalid = 0;

  for (const profile of ['dashboard', 'report'] as const) {
    const profileSchema = deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, profile);
    const validateProfile = ajv.compile(profileSchema);
    const profileDir = join(governanceRoot, profile);
    for (const snippet of profileSnippets(governanceRoot, profileDir)) {
      if (snippet.kind === 'valid') {
        checkedValid += 1;
      } else {
        checkedInvalid += 1;
      }
      validateTaggedSnippet(snippet, profile, validateProfile, violations);
    }
  }

  violations.push(...checkCodeRuleTruthSync(governanceRoot));
  return { violations, checkedValid, checkedInvalid };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const governanceRoot = process.argv[2]
    ? resolve(process.argv[2])
    : resolve(fileURLToPath(import.meta.url), '..');
  const result = checkAllDocSnippets(governanceRoot);
  if (result.violations.length > 0) {
    process.stderr.write(`DOC_SNIPPETS_CHECK_FAILED:\n${result.violations.join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(
    `${JSON.stringify({
      status: 'ok',
      checkedValid: result.checkedValid,
      checkedInvalid: result.checkedInvalid,
    })}\n`,
  );
}
