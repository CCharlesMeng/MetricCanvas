import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeProfileSchemaSlices } from '../../authoring-governance/schema-slicer.ts';

type OutputMap = Map<string, string>;

const REPO_PATH_RE =
  /(?:packages\/|tools\/|docs\/|metriccanvas-authoring\/|PAGE-(?:METADATA|PARAMETERS)\.md)/;

const FORBIDDEN_RELAY_MCP_RE =
  /\b(?:content\.read|read_mc_content|results\.normalize\.v2|PageBuildSpec|dataSource\.build|page\.bind|page\.compose\.v2|page\.edit\.v2|invoke_mc_tool)\b/;

const RELAY_ONLY_SCHEMA_SLICES = new Set(['schemas/spec.json', 'schemas/executions.json']);

const REPORT_UNIQUE_FILES = [
  'components/aiSummary.md',
  'components/reportHeader.md',
  'patterns/business-report.md',
  'patterns/comparison-ranking-report.md',
  'examples/golden-report-business-overview.json',
  'examples/golden-report-comparison-ranking.json',
  'examples/golden-report-query-full-scene.json',
] as const;

const REPORT_UNIQUE_SCHEMA_SLICES = [
  'schemas/components/aiSummary.json',
  'schemas/components/reportHeader.json',
] as const;

const LOCAL_MCP_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^> 绑定 Schema 真源：.*\n/gm, ''],
  [/^> \*\*`content\.read` 返回字段规则\*\*：.*\n+/gm, ''],
  [/^```json\s+mc-(?:valid|invalid):[A-Za-z]+(?:\s+expect=\S+)?\s*$/gm, '```json'],
  [/^\s*-\s+工具入参真源切片：.*\n/gm, ''],
  [
    /精确 Schema 字典分片（`topic: "schemas"`，通过 `data\.json` 读取，覆盖全部嵌套属性与工具入参）/g,
    '精确 Schema 字典分片（`schemas/*.json`，直接按路径读取，覆盖全部页面嵌套属性）',
  ],
  [/`content\.read\(topic="schemas",\s*key="(?<key>[^"]+)"\)`/g, '`schemas/$<key>.json`'],
  [/`content\.read\(topic="protocols",\s*key="(?<key>[^"]+)"\)`/g, '`protocols/$<key>.json`'],
  [/（`dataSource\.build` \/ `page\.normalize` 可自动剥离）/g, '（`page.normalize` 可自动剥离）'],
  [/通过 `content\.read` 读取/g, '直接读取 `examples/` 下'],
  [
    /，以及 `dataSource\.build` \/ `results\.normalize\.v2` 接数路径/g,
    '，以及自由 DQE 与数据上下文接数约束',
  ],
  [
    /优先调用 `dataSource\.build` \+ `page\.bind` 确定性生成；手工编排须遵守：/g,
    '编写查询数据源须遵守：',
  ],
  [/`dataSource\.build` 与 `page\.validate` 均硬拦/g, '本地校验器均硬拦'],
  [
    new RegExp(
      [
        '1\\.\\s*\\*\\*自由 DQE（推荐）\\*\\*：`dataSource\\.build` 产出零 `initial` 的 `data\\.sources` 与 `tableHints`，交 `page\\.bind` 合并。\\n',
        '2\\.\\s*\\*\\*标准 `DataContext`\\*\\*：构造 `PageBuildSpec` 走 `query\\.prepare` → 查数 → `results\\.normalize\\.v2` → `page\\.bind`。',
      ].join(''),
      'g',
    ),
    '1. **自由 DQE**：按实际查询结果编写平铺 `fields`（含 `queryField`）与 `source.query`，写回后运行本地校验器。\n2. **已有指标说明或数据上下文**：按 `references/data-analysis.md` 扫描核对映射与绑定后写回页面。',
  ],
  [
    /自由 DQE 场景优先调用 `dataSource\.build`（或具备标准数据上下文时调用 `results\.normalize\.v2`）生成结果字段契约与 DQE 查询定义，再经 `page\.bind` 确定性合并到页面/g,
    '按真实数据契约或本地指标说明生成结果字段契约与 DQE 查询定义，合并到页面后运行本地校验器',
  ],
  [
    /（自由 DQE 优先用 `dataSource\.build` \+ `page\.bind` 生成零 `initial` 的真实查询契约；具备标准 `DataContext` 时走 `results\.normalize\.v2` \+ `page\.bind`）/g,
    '（按真实数据契约或本地指标说明生成查询数据源与平铺 `fields`，本地静态演示可保留 `inline`）',
  ],
  [
    /无需反复 `content\.read` 读组件卡、无需克隆黄金示例、也无需再逐个调 `dataSource\.build`\/`page\.bind`/g,
    '无需反复查阅组件卡、无需克隆黄金示例、也无需逐个手工拼装数据源',
  ],
  [
    /无需反复 `content\.read` 读组件卡、无需克隆黄金示例、也无需再逐个手工拼源/g,
    '无需反复查阅组件卡、无需克隆黄金示例、也无需再逐个手工拼源',
  ],
  [
    /使用 `dataSource\.build`（自由 DQE）或 `results\.normalize\.v2`（具备标准数据上下文）生成数据源，再经 `page\.bind` 确定性替换占位槽/g,
    '按真实数据契约或本地指标说明生成查询数据源并替换占位槽',
  ],
  [/\btable\.scaffold\b/g, '`scripts/cli.mjs scaffold`'],
  [
    /`page\.validate`、`page\.lint` 与 `page\.presentation`/g,
    '`scripts/cli.mjs validate --lint` 与 `scripts/cli.mjs associate page.presentation`',
  ],
  [/`page\.validate`/g, '`scripts/cli.mjs validate`'],
  [/`page\.lint`/g, '`scripts/cli.mjs lint`'],
  [/`page\.scan`/g, '`scripts/cli.mjs scan`'],
  [/`page\.presentation`/g, '`scripts/cli.mjs associate page.presentation`'],
];

async function listFiles(dir: string, prefix = ''): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(dir, entry.name), rel)));
      continue;
    }
    if (entry.isFile()) {
      files.push(rel);
    }
  }
  return files.sort();
}

function rewriteLocalMarkdown(content: string, schemaPrefix: string): string {
  let cleaned = content;
  for (const [pattern, replacement] of LOCAL_MCP_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  if (schemaPrefix !== 'schemas/') {
    cleaned = cleaned.replaceAll('`schemas/', `\`${schemaPrefix}`);
  }
  return cleaned.trimEnd();
}

function sanitizeMarkdown(content: string, rel: string, schemaPrefix = 'schemas/'): string {
  const cleaned = rewriteLocalMarkdown(content, schemaPrefix);
  if (REPO_PATH_RE.test(cleaned)) {
    throw new Error(`Governed local Skill doc retains a repository path: ${rel}`);
  }
  if (FORBIDDEN_RELAY_MCP_RE.test(cleaned)) {
    const match = cleaned.match(FORBIDDEN_RELAY_MCP_RE)?.[0] ?? 'unknown';
    throw new Error(`Governed local Skill doc retains Relay-only MCP token (${match}): ${rel}`);
  }
  return `${cleaned}\n`;
}

function sanitizeCatalog(content: string): string {
  const parsed = JSON.parse(content) as Record<string, unknown>;
  delete parsed.l2RegressionSources;
  delete parsed.pilotScope;
  const serialized = `${JSON.stringify(parsed, null, 2)}\n`.replaceAll(
    'table.scaffold',
    'scripts/cli.mjs scaffold',
  );
  if (FORBIDDEN_RELAY_MCP_RE.test(serialized)) {
    throw new Error('Governed local catalog retains Relay-only MCP token');
  }
  return serialized;
}

async function collectProfileSchemaSlices(
  repoRoot: string,
  profile: 'dashboard' | 'report',
  filterFile: (rel: string) => boolean,
  targetPrefix: string,
): Promise<OutputMap> {
  const staging = await mkdtemp(path.join(tmpdir(), `local-governed-schemas-${profile}-`));
  try {
    writeProfileSchemaSlices(repoRoot, profile, staging);
    const outputs: OutputMap = new Map();
    for (const rel of await listFiles(staging)) {
      if (!filterFile(rel)) {
        continue;
      }
      outputs.set(`${targetPrefix}${rel}`, await readFile(path.join(staging, rel), 'utf8'));
    }
    return outputs;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** Projects governed dashboard + report-unique knowledge & schema slices into `references/governed/` with zero repo paths or Relay-only MCP instructions. */
export async function localGovernedDashboardOutputs(repoRoot: string): Promise<OutputMap> {
  const dashboardRoot = path.join(repoRoot, 'tools/authoring-governance/dashboard');
  const outputs: OutputMap = new Map();
  for (const rel of await listFiles(dashboardRoot)) {
    const raw = await readFile(path.join(dashboardRoot, rel), 'utf8');
    let projected: string;
    if (rel === 'catalog.json') {
      projected = sanitizeCatalog(raw);
    } else if (rel.endsWith('.md')) {
      projected = sanitizeMarkdown(raw, rel);
    } else {
      projected = raw;
    }
    outputs.set(`references/governed/${rel}`, projected);
  }
  const dashboardSlices = await collectProfileSchemaSlices(
    repoRoot,
    'dashboard',
    (rel): boolean => !RELAY_ONLY_SCHEMA_SLICES.has(rel),
    'references/governed/',
  );
  for (const [file, text] of dashboardSlices) {
    outputs.set(file, text);
  }

  const reportRoot = path.join(repoRoot, 'tools/authoring-governance/report');
  for (const rel of REPORT_UNIQUE_FILES) {
    const raw = await readFile(path.join(reportRoot, rel), 'utf8');
    const projected = rel.endsWith('.md')
      ? sanitizeMarkdown(raw, `report/${rel}`, 'report/schemas/')
      : raw;
    outputs.set(`references/governed/report/${rel}`, projected);
  }
  const reportSlices = await collectProfileSchemaSlices(
    repoRoot,
    'report',
    (rel): boolean =>
      REPORT_UNIQUE_SCHEMA_SLICES.includes(rel as (typeof REPORT_UNIQUE_SCHEMA_SLICES)[number]),
    'references/governed/report/',
  );
  for (const [file, text] of reportSlices) {
    outputs.set(file, text);
  }
  return outputs;
}
