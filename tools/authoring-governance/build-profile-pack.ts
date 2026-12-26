/**
 * Builds a sealed, 100% pure-JS profile-scoped 4-artifact Relay/Skill delivery directory:
 *   <output>/
 *     ├── mc-content/       (lean workflows, patterns, 1:1 components, specs, L1 examples, catalog, index, version-policy)
 *     ├── mc-content.md     (profile entry router)
 *     ├── mc-tools/         (standalone zero-dependency Node 22+ cli.mjs, interface.json, release.json, THIRD-PARTY-LICENSES.md)
 *     └── mc-tools.md       (profile tool guide)
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONTENT_OPERATIONS } from '../../metriccanvas-authoring/core/content/read-operation';
import { DATA_OPERATIONS } from '../../metriccanvas-authoring/core/data/operations';
import { MULTISLOT_OPERATIONS } from '../../metriccanvas-authoring/core/multislot/operations';
import { EXTENSION_OPERATIONS } from '../../metriccanvas-authoring/core/page/extension-contract';
import { DRY_RUN_OPERATION } from '../../metriccanvas-authoring/core/page/dry-run-contract';
import { GOVERNANCE_OPERATIONS } from '../../metriccanvas-authoring/core/page/governance-operations';
import { OPERATIONS as PAGE_OPERATIONS } from '../../metriccanvas-authoring/core/page/product-contract';
import { PRESENTATION_OPERATIONS } from '../../metriccanvas-authoring/core/presentation/contract';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import type { AuthoringProfile } from '../../packages/page/src/schema-profile';
import { versionPolicy, supportedVersions } from '../../packages/page/src/version';
import { stripDocSnippetAnnotations } from './check-doc-snippets';
import { writeProfileProtocols } from './profile-protocols';
import { writeProfileSchemaSlices } from './schema-slicer';

export const PROFILE_OPERATION_NAMES: Readonly<Record<AuthoringProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'dataSource.build',
    'query.prepare',
    'results.normalize.v2',
    'page.bind',
    'page.normalize',
    'page.project',
    'page.scan',
    'page.analyze',
    'page.rebind',
    'page.parameters',
    'page.presentation',
    'page.validate',
    'page.upgrade',
    'page.lint',
    'page.dry-run',
    'chart.patch',
    'turn.policy',
    'page.scaffold',
    'table.scaffold',
  ],
  report: [
    'content.read',
    'query.prepare',
    'results.normalize.v2',
    'page.compose.v2',
    'page.edit.v2',
    'page.bind',
    'page.normalize',
    'page.project',
    'page.scan',
    'page.analyze',
    'page.rebind',
    'page.parameters',
    'page.presentation',
    'page.validate',
    'page.upgrade',
    'page.lint',
    'page.dry-run',
    'chart.patch',
    'turn.policy',
  ],
};

function canonicalLine(value: unknown): string {
  return `${canonicalizeJson(value)}\n`;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function collectRelativeFiles(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '__pycache__') {
      continue;
    }
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectRelativeFiles(abs, root, out);
      continue;
    }
    if (entry.isFile()) {
      out.push(relative(root, abs).replaceAll('\\', '/'));
    }
  }
}

function buildContentIndex(contentDir: string): Record<string, Record<string, string>> {
  const index: Record<string, Record<string, string>> = Object.create(null);
  const files: string[] = [];
  collectRelativeFiles(contentDir, contentDir, files);
  for (const rel of files.sort()) {
    if (rel === 'index.json' || rel === 'mc-content.version.json') {
      continue;
    }
    const [topic, ...rest] = rel.split('/');
    if (!topic || rest.length === 0) {
      index.root ??= Object.create(null);
      index.root[rel.replace(/\.[^.]+$/, '')] = rel;
      continue;
    }
    const key = rest.join('/').replace(/\.[^.]+$/, '');
    index[topic] ??= Object.create(null);
    index[topic][key] = rel;
  }
  return index;
}

function allOperationDescriptors(): Record<string, unknown> {
  return {
    ...CONTENT_OPERATIONS,
    ...DATA_OPERATIONS,
    ...MULTISLOT_OPERATIONS,
    ...PAGE_OPERATIONS,
    ...EXTENSION_OPERATIONS,
    ...PRESENTATION_OPERATIONS,
    ...GOVERNANCE_OPERATIONS,
    ...DRY_RUN_OPERATION,
  };
}

const SCALAR_SCHEMA_KEYS = [
  'type',
  'enum',
  'const',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'minItems',
  'maxItems',
  'uniqueItems',
  'pattern',
  'description',
  '$comment',
  'required',
] as const;

const ARRAY_BRANCH_KEYS = ['oneOf', 'anyOf', 'allOf'] as const;
const SUBSCHEMA_KEYS = ['items', 'if', 'then', 'else'] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function preserveAdditionalProperties(
  raw: Record<string, unknown>,
  out: Record<string, unknown>,
): void {
  if (typeof raw.additionalProperties === 'boolean') {
    out.additionalProperties = raw.additionalProperties;
    return;
  }
  if (isRecord(raw.additionalProperties)) {
    out.additionalProperties = preserveSchemaNode(raw.additionalProperties);
  }
}

function preserveSchemaNode(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) {
    return {};
  }
  if (typeof raw.$ref === 'string' && raw.$ref.startsWith('#/definitions/')) {
    const defName = raw.$ref.slice('#/definitions/'.length);
    return {
      type: 'object',
      $comment: `完整 ${defName} 定义见 content.read(topic='schemas', key='data-sources/query')`,
    };
  }
  const out: Record<string, unknown> = {};
  for (const key of SCALAR_SCHEMA_KEYS) {
    if (raw[key] !== undefined) {
      out[key] = structuredClone(raw[key]);
    }
  }
  preserveAdditionalProperties(raw, out);
  if (isRecord(raw.properties)) {
    out.properties = Object.fromEntries(
      Object.entries(raw.properties).map(([k, v]): [string, Record<string, unknown>] => [k, preserveSchemaNode(v)]),
    );
  }
  for (const key of SUBSCHEMA_KEYS) {
    if (isRecord(raw[key])) {
      out[key] = preserveSchemaNode(raw[key]);
    }
  }
  for (const key of ARRAY_BRANCH_KEYS) {
    if (Array.isArray(raw[key])) {
      out[key] = raw[key].map((item: unknown): Record<string, unknown> => preserveSchemaNode(item));
    }
  }
  return out;
}

function preserveInputSchema(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) {
    return { type: 'object' };
  }
  const preserved = preserveSchemaNode(raw);
  if (!preserved.type) {
    preserved.type = 'object';
  }
  if (preserved.additionalProperties === undefined) {
    preserved.additionalProperties = false;
  }
  if (isRecord(preserved.properties)) {
    const props = preserved.properties;
    if (isRecord(props.spec)) {
      props.spec.$comment = "完整结构与枚举见 content.read(topic='schemas', key='spec')";
    }
    if (isRecord(props.executions)) {
      props.executions.$comment =
        "完整结构与双形态样例见 content.read(topic='schemas', key='executions')";
    }
  }
  return preserved;
}

function buildInterface(
  profile: AuthoringProfile,
  interfaceVersion: string,
): Record<string, unknown> {
  const registry = allOperationDescriptors();
  const operations: Record<string, unknown> = Object.create(null);
  for (const opName of PROFILE_OPERATION_NAMES[profile]) {
    const desc = registry[opName] as Record<string, unknown> | undefined;
    if (!desc) {
      throw new Error(`Missing operation descriptor for ${opName}`);
    }
    operations[opName] = {
      ...desc,
      inputSchema: preserveInputSchema(desc.inputSchema),
    };
  }
  return {
    format: 'metriccanvas-mc-tool-interface/1',
    version: interfaceVersion,
    profile,
    schemaVersion: versionPolicy.current,
    entrypoint: 'mc-tools/cli.mjs',
    publicPaths: [
      'mc-content/index.json',
      'mc-content.md',
      'mc-tools/cli.mjs',
      'mc-tools/interface.json',
      'mc-tools/release.json',
      'mc-tools.md',
    ],
    operations,
  };
}

interface OperatorGuideEntry {
  purpose: string;
  keyInputs: string;
  keyOutputs: string;
  commonErrors: string;
}

const OPERATOR_GUIDE_MAP: Readonly<Record<string, OperatorGuideEntry>> = {
  'content.read': {
    purpose: '按主题与键离线读取知识卡、黄金示例与 Schema 切片',
    keyInputs: '`topic`（必填）、`key`（省略列键）',
    keyOutputs: '`topics` / `keys` / `content`（`.md`） / `json`（`.json`）',
    commonErrors: '`CONTENT_TOPIC_NOT_FOUND`、`CONTENT_KEY_NOT_FOUND`',
  },
  'query.prepare': {
    purpose: '将页面构建规格（`PageBuildSpec`）编译为可执行 DQE 查询与结果字段契约',
    keyInputs: '`spec`（必填，见 `schemas/spec`）、`dataContext`（必填）',
    keyOutputs: '`units[].{ dataSourceId, query, fields }`',
    commonErrors: '`INPUT_INVALID`、`METRIC_NOT_FOUND`、`TIME_RANGE_INVALID`',
  },
  'results.normalize.v2': {
    purpose: '将真实 DQE 执行结果归一为可直接挂载到页面的 `query` 页面数据源',
    keyInputs:
      '`spec`、`dataContext`、`executions[]`（规范或 DQE 原始单项，见 `schemas/executions`）',
    keyOutputs: '`sources`、`coverage`、`evidence: "supplied"`',
    commonErrors: '`INPUT_INVALID`、`EXECUTION_COUNT_MISMATCH`、`ROW_CONTRACT_MISMATCH`',
  },
  'page.compose.v2': {
    purpose: '按页面结构计划与结果记录确定性装配完整报告页面文档',
    keyInputs: '`pageId`、`request`、`resultRecords`',
    keyOutputs: '`document`、`presentation`',
    commonErrors: '`INPUT_INVALID`、`COMPOSE_SOURCE_MISSING`',
  },
  'page.edit.v2': {
    purpose: '基于既有页面文档基线做受控增量编辑（如追加多槽表格或替换区块）',
    keyInputs: '`baseline`、`request.operations[]`、`resultRecords`',
    keyOutputs: '`document`、`presentation`',
    commonErrors: '`INPUT_INVALID`、`EDIT_TARGET_MISSING`',
  },
  'page.scaffold': {
    purpose: '一站式看板页面编译器：直填业务字段一步编译完整 DQE 页（同排 kpiStrip 自动合源为 ds-kpi-strip、0 占位槽），缺省退化为占位槽（Dashboard）',
    keyInputs: '`archetype`、`pageId`、`title`、`header.filters`、`slots`（含 `dim`/`dims`/`metric`/`metrics`/`progressMetric`/`extraMetrics`）或 `sections`',
    keyOutputs: '`document`、`pendingSlots`（填满业务字段为 `[]`）、`intentSummary`、`warnings`',
    commonErrors: '`INVALID_REQUEST`、`SCAFFOLD_VALIDATION_FAILED`',
  },
  'table.scaffold': {
    purpose: '生成零告警多源联表或置顶汇总表看板脚手架（仅 Dashboard 档位）',
    keyInputs: '`kind`（4 种枚举）、`pageId`、`title`、可选 `joinKey`/`recordKey`',
    keyOutputs: '`document`、`warnings`、`runtimePreconditions`',
    commonErrors: '`INVALID_REQUEST`、`SCAFFOLD_VALIDATION_FAILED`',
  },
  'dataSource.build': {
    purpose:
      '无需 DataContext，直接消费自由 DQE DSL 与可选样本行生成零 `initial` 合规数据源（仅 Dashboard 档位）',
    keyInputs:
      '`dataSourceId`、`dsl`、可选 `sampleRows`/`filterBindings`/`paginationMode`/`pageSize`/`fieldHints`',
    keyOutputs:
      '`dataSource`、`sources`（可直连 `page.bind`）、`fieldMap`、`tableHints`、`adjustments`',
    commonErrors: '`INVALID_REQUEST`、`SCHEMA_ERROR`',
  },
  'page.project': {
    purpose: '评估页面版本可读性、所需最低版本与字段使用投影',
    keyInputs: '`document`（必填）、可选 `evaluation`',
    keyOutputs: '`status`、`requiredVersion`、`fieldUses`、`dataCoverage`',
    commonErrors: '`INVALID_REQUEST`、`EVALUATION_CONTEXT_REQUIRED`',
  },
  'page.scan': {
    purpose: '扫描页面内组件字段引用、数据源与筛选器/参数依赖关系',
    keyInputs: '`document`（必填）、可选 `componentIds[]`',
    keyOutputs: '`uses`、`sources`、`filters`、`params`、`diagnostics`',
    commonErrors: '`INVALID_REQUEST`、`INVALID_READING_SCOPE`',
  },
  'page.analyze': {
    purpose: '对照业务需求与页面基线建立字段级取数缺口与影响分析报告',
    keyInputs: '`documentJson`、`baseline`、可选 `requirements`/`dataRequests`/`resultRecords`',
    keyOutputs: '`uses`、`results`、`gaps`、`diagnostics`',
    commonErrors: '`ANALYSIS_DOCUMENT_INVALID`、`ANALYSIS_BASELINE_MISMATCH`',
  },
  'page.rebind': {
    purpose: '将新取数结果安全重绑到已有页面数据源并校验下游消费字段',
    keyInputs:
      '`documentJson`、`baseline`、`report`、`sourceId`、`resultRef`、`fieldMap`、`resultRecords`、`context`',
    keyOutputs: '`document`、`impact`、`issues`',
    commonErrors: '`REBIND_FIELD_MAP_INCOMPLETE`、`REBIND_SCOPE_MISMATCH`',
  },
  'page.parameters': {
    purpose: '提取、准备或实例化页面模板的页面参数（`extract`/`prepare`/`resolve`）',
    keyInputs: '`action`、`document`、`context`（`extract`/`prepare` 必填）、`suppliedValues`',
    keyOutputs: '`candidates` / `document` / `resolvedPage`',
    commonErrors: '`MISSING_INPUT`、`INVALID_VALUE`',
  },
  'page.presentation': {
    purpose: '检查度量单位与展示格式冲突（如 Tokens 换算冲突、重复缩放、百分号重复）',
    keyInputs: '`document`（必填）、可选 `baseline`/`presentationIntent`/`evaluation`',
    keyOutputs: '`scope: "data-only"`、`findings[]`',
    commonErrors: '`PRESENTATION_DOUBLE_SCALE`、`PRESENTATION_TOKENS_SCALE_CONFLICT`',
  },
  'page.validate': {
    purpose: '执行产品级页面元数据 Schema 与语义校验（交付前必跑门禁）',
    keyInputs: '`document`（必填）、可选 `expectedLayout`（`dashboard`|`report`）、`evaluation`',
    keyOutputs: '`ok: true`、`schemaVersion`、`errors: []`',
    commonErrors: '`EVALUATION_CONTEXT_REQUIRED`、`SCHEMA_INVALID`',
  },
  'page.dry-run': {
    purpose:
      '写入前一步预检：内存预演 RFC 6902 `patch`，合并 `validate` + `lint` + 可选地图样本行命中率核验（Report 走 `compose.v2`/`edit.v2` 时免重复调）',
    keyInputs:
      '`document`、可选 `patch[]`/`expectedLayout`/`evaluation`/`sampleRowsBySource`/`includeNormalizedPreview`',
    keyOutputs: '`ok`、`summary`、`findings[]`（含 `scope`/`relatedPaths`/`fixOptions`/`invariantId`）、`mapCoverage`',
    commonErrors: '`PATCH_APPLY_FAILED`、`PERIOD_POLICY_TIME_CONFLICT`、`MAP_REGION_UNRESOLVED`',
  },
  'page.upgrade': {
    purpose: '将旧版本页面元数据无损迁移至当前目标 `schemaVersion`',
    keyInputs: '`document`（必填）、可选 `target`、`evaluation`',
    keyOutputs: '`changed`、`document`、`toVersion`、`changes[]`',
    commonErrors: '`INVALID_REQUEST`、`UNSUPPORTED_VERSION`',
  },
  'page.lint': {
    purpose: '执行表格能力与运行前提 Lint（分页/排序冲突、多源约束、搜索下推等）',
    keyInputs: '`document`（必填）',
    keyOutputs: '`ok`、`warnings[]`、`runtimePreconditions[]`',
    commonErrors: '`TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION`、`INVALID_REQUEST`',
  },
  'page.normalize': {
    purpose:
      '对创作期页面草稿执行零歧义确定性容错归一（清可选 null、补默认 layout、包装单对象 defaultSort、归一 back:"none"、迁移旧根级 iocHeader）并联动校验与 Lint',
    keyInputs: '`document`（必填）',
    keyOutputs: '`ok`、`document`、`adjustments[]`、`errors[]`、`warnings[]`',
    commonErrors: '`INVALID_REQUEST`、归一化后残留的协议校验错误',
  },
  'page.bind': {
    purpose:
      '将 `results.normalize.v2` 产出的 `data.sources` 确定性注入模板页面，保留兼容的筛选/参数/分页/排序绑定并逐条报告待对齐字段',
    keyInputs:
      '`document`（必填）、`sources`（必填）、可选 `sourceMap`（`{ "<模板既有ID>": "<传入sources键>" }`）、`preserveBindings`',
    keyOutputs: '`ok`、`document`、`boundSources[]`、`adjustments[]`、`errors[]`、`warnings[]`',
    commonErrors: '`INVALID_REQUEST`、`BIND_ALIGNMENT_REQUIRED`',
  },
  'chart.patch': {
    purpose: '按组件ID应用高频调图意图并内置归一+校验+Lint，返回 ok:true 可直接交付',
    keyInputs: '`document`、`componentId`、`patch`（`stacked`/`dualAxis`/`palette`/`legend`/`seriesStyles:[{match,color,lineType,barWidth,axis,kind}]`/`referenceLines:[{value,label,color,lineType}]`/`pie:{radius,center}`/`xAxis`/`yAxis`/`grid`/`rawEchartsOption`）',
    keyOutputs: '`ok`、`document`、`adjustments[]`、`errors[]`、`warnings[]`',
    commonErrors: '`CHART_TARGET_NOT_FOUND`、`CHART_UNSUPPORTED_COMPONENT`',
  },
  'turn.policy': {
    purpose: '无状态轮次策略判定（按意图/错误数/修复轮次输出放行/修复/熔断与允许算子集）',
    keyInputs: '`profile`、`intentKind`（`create`|`data_edit`|`style_edit`|`repair`）、可选 `errorCount`/`repairRound`',
    keyOutputs: '`action`、`allowedOperations[]`、`recommendedDocs[]`',
    commonErrors: '`INVALID_REQUEST`',
  },
};

function renderOperatorTable(ops: readonly string[]): string[] {
  const header = [
    '| 算子名 | 用途 | 关键入参 | 核心返回 | 常见错误码 |',
    '| :--- | :--- | :--- | :--- | :--- |',
  ];
  const rows = ops.map((op): string => {
    const info = OPERATOR_GUIDE_MAP[op];
    if (!info) {
      return `| \`${op}\` | 产品注册算子 | 见 \`interface.json\` | 见 \`interface.json\` | 见 \`interface.json\` |`;
    }
    return `| \`${op}\` | ${info.purpose} | ${info.keyInputs} | ${info.keyOutputs} | ${info.commonErrors} |`;
  });
  return [...header, ...rows];
}

function buildDashboardGuideWorkflowSection(): string[] {
  return [
    '## 3. 端到端链路实战（Dashboard 双快车道）',
    '',
    '### 快车道 A：常规新建看板（1 跳闭环，强烈首选）',
    '',
    [
      '1. **一步编译完整真实 DQE 页面（`page.scaffold`）**：支持 `overview`/`topic`/`detail`/`profile`/`custom`、10 种 `header.filters` 预设（`keyOffice`/`currency`/`period`/`yearOnly`/`monthRange`/`timeModes`/`monthPoint`/`datePoint`/`region`/`numberRange`）、`header.dropdowns`/`dataAsOf`/`officeNavigateHref`/`paramDim`、`sectionGroups`/`i18n`，以及直出 `definitionTip`/`yoyMetric`/`momMetric`/`selectTab`/`colorRule:"inverse"`、`table(expand,export,search,dynamicCurrencyTitle,drillHref)`、`pieChart(legendTable)`、`barChart(referenceLine)`、`button(href)`。',
      '单次调用直接产出真实 DQE `document`（`pendingSlots: []`）与 `intentSummary`，**无需反复读卡、无需克隆黄金示例、无需从零手写 400 行 JSON**。',
    ].join(''),
    '',
    '```json',
    '{"format":"metriccanvas-mc-request/1","requestId":"step-1-scaffold","input":{"archetype":"overview","pageId":"my-board","title":"经营总览","header":{"filters":["keyOffice","period","region"]},"slots":{"kpiStrip":[{"type":"metricCard","title":"指标A","metric":"指标A","progressMetric":"达成率"},{"type":"metricCard","title":"指标B","metric":"指标B"}],"primarySplit":{"left":{"type":"mapChart","map":"china","dim":"省份","metric":"指标A"},"right":{"type":"pieChart","donut":true,"dim":"分类","metric":"指标A"}},"tables":[{"type":"table","title":"明细","dims":["地区部"],"metrics":["指标A","指标B"]}]}}}',
    '```',
    '',
    [
      '2. **免重复校验直交付 / 单调用 `page.dry-run` 闭环**：`page.scaffold` 返回 `ok: true` 且 `pendingSlots: []` 且未做二次修改时，无需再重复把整页 JSON 传给 `page.validate`/`page.lint` 可直接交付；',
      '做过二次修改或局部 Patch 时，**一律单次调用 `page.dry-run({ document, patch?, expectedLayout: "dashboard", intentCheck?, evaluation? })`**（一步同时完成 `validate` + `lint` + 回传修补后 `document`），**严禁同轮并行调用 `page.validate` + `page.lint` 重吐两份整页 JSON 导致参数截断**。',
    ].join(''),
    '',
    '### 快车道 B：复杂多源表、高阶特性或已有页编辑',
    '',
    '- **复杂多源表（`pagedJoin`/`pagedUnion`/`pinnedTop`）**：直接调 `table.scaffold`；高阶特性（`queryModes`/`timeModes`/`compute`）或已有页修改按需只读 1 张对应 `specs/` 或参考示例。',
    '- **图表调优（1 跳闭环）**：修改 `barChart`/`lineChart`/`pieChart` 的图例/配色/双轴/堆叠/柱宽/虚线/参考线/饼图半径直接调 `chart.patch`（字段见上表），返回 `ok:true` 已含校验+Lint **可直接交付，勿再调 `describe`/`page.validate`/`page.lint`**。',
    '- **占位槽补接 / 独立造源 / 容错归一**：自由 DQE 调 `dataSource.build`（零 `source.initial`）再经 `page.bind`（`{ document, sources, sourceMap?, preserveBindings: true }`）替换；有标准 `DataContext` 时走 `query.prepare` → DQE → `results.normalize.v2`（契约见 `schemas/spec` 与 `schemas/executions`）；局部手改草稿后调 `page.normalize` 清洗。',
    '',
  ];
}

function buildToolsGuideAssemblyStep(profile: AuthoringProfile): string[] {
  if (profile === 'dashboard') {
    return buildDashboardGuideWorkflowSection();
  }
  return [
    ...buildToolsGuidePrepareAndExecuteSection(),
    ...buildToolsGuideNormalizeSection(),
    '### 阶段 4：页面装配与确定性收敛（Report）',
    '',
    '- 调用 `page.compose.v2`（首次装配）或 `page.edit.v2`（增量编辑），把阶段 3 产出的 `sources` 与执行结果整理为 `resultRecords` 传入，确定性产出带冻结采集快照的报告文档。',
    '- 克隆黄金报告或局部手改草稿时，可直接用 `page.bind` 将 `results.normalize.v2` 产出的 `sources` 确定性绑定进页面数据源，再用 `page.normalize` 统一清洗可选 `null` 与默认结构并查看 `adjustments[]`。',
  ];
}

function buildToolsGuideCommandSection(): string[] {
  return [
    '## 1. 进程命令、退出码与标准信封',
    '',
    '- `node mc-tools/cli.mjs check-release`：校验四项文件集合与全量 SHA-256（正常退出码 `0`）',
    '- `node mc-tools/cli.mjs describe`：输出当前档位全部注册算子的完整契约 `mc-tools/interface.json`',
    '- `node mc-tools/cli.mjs self-test`：运行内置全算子离线自检向量，验证打包产物可用',
    '- `node mc-tools/cli.mjs invoke <operation>`：从 `stdin` 读取 `metriccanvas-mc-request/1`，向 `stdout` 输出 `metriccanvas-mc-result/1`',
    '- **退出码约定**：`0` = `status: "ok"` 或 `"partial"`；`2` = 业务/校验失败（`status: "error"`，详情在 `diagnostics[]`）；`3` = CLI 参数或环境异常。',
    '',
    '标准请求与响应信封：',
    '',
    '```json',
    '// stdin (metriccanvas-mc-request/1)',
    '{ "format": "metriccanvas-mc-request/1", "requestId": "req-001", "input": { ... } }',
    '',
    '// stdout (metriccanvas-mc-result/1)',
    '{ "format": "metriccanvas-mc-result/1", "requestId": "req-001", "status": "ok", "data": { ... }, "diagnostics": [] }',
    '```',
    '',
    '## 2. `content.read` 四种返回形态对照表',
    '',
    '调用 `invoke content.read` 时，返回内容所在字段取决于入参形态与目标文件扩展名，**读取 `.json` 主题必须取 `data.json` 而非 `data.content`**：',
    '',
    '| 调用形态 | `input` 示例 | 返回承载字段 | 说明 |',
    '| :--- | :--- | :--- | :--- |',
    '| 列全量或单主题目录 | `{ "topic": "index" }` 或 `{ "topic": "index", "key": "schemas" }` | `data.topics` | 返回 `topic -> { key: relPath }` 映射 |',
    '| 列某主题下全部键 | `{ "topic": "components" }`（省略 `key`） | `data.keys` | 返回该主题下排序后的全部可用 `key[]` |',
    [
      '| 读取 Markdown 知识卡 | `{ "topic": "components", "key": "table" }`',
      '（`workflows`/`patterns`/`components`/`specs`） | `data.content` | 返回完整 UTF-8 Markdown 文本（`truncated: false`） |',
    ].join(''),
    '| 读取 JSON 协议/样例 | `{ "topic": "schemas", "key": "spec" }`（`schemas`/`examples`/`protocols`/`root`） | `data.json` | 返回已解析 JSON 对象（无 `data.content`） |',
    '',
    '常用工具入参真源查询：',
    '- `protocols/error-catalog` → `data.json.errors[code]`，按工具接口错误码和规则码检索。具体修复优先使用诊断的 path、fixOptions。',
    '- `content.read({ "topic": "protocols", "key": "component-preconditions" })` → `data.content`，查看组件必填项和部署前置条件。',
    '- `PageBuildSpec` 完整结构与物化枚举：`content.read({ "topic": "schemas", "key": "spec" })` → `data.json`',
    '- `results.normalize.v2` `executions[]` 双形态契约：`content.read({ "topic": "schemas", "key": "executions" })` → `data.json`',
    '- 单组件完整 Schema 分片：`content.read({ "topic": "schemas", "key": "components/table" })` → `data.json`',
    '',
  ];
}

function buildToolsGuidePrepareAndExecuteSection(): string[] {
  return [
    '## 3. 端到端链路实战样例（取数 → 归一 → 装配 → 校验）',
    '',
    '### 阶段 1：`query.prepare`（页面构建规格 → DQE 查询定义）',
    '',
    '```json',
    '// 请求信封（含普通指标与 formula 临时指标）',
    '{"format":"metriccanvas-mc-request/1","requestId":"step-1-prepare","input":{"spec":{"question":"2026年8月各区域 Tokens 请求量对比","dataContextVersion":"2026.09.01","units":[{"dataSourceId":"region-tokens","businessDomain":"运营分析","metrics":[{"kind":"metric","name":"Tokens请求量"},{"kind":"formula","expression":"Tokens请求量 / 请求次数","label":"单次平均Tokens","unit":"Tokens/次"}],"groupBy":["区域"],"filters":[{"dimension":"区域","values":["华东","华南"]}],"time":{"granularity":"month","start":"2026-08","end":"2026-08","providedBy":"user"},"title":"各区域 Tokens 请求量","intent":"comparison","pinnedComponent":"barChart"}]},"dataContext":{"version":"2026.09.01","...":"完整数据上下文快照"}}}',
    '',
    '// 成功响应（data.units[i].query.body 直接提交给数据网关 / DQE 执行）',
    '{"format":"metriccanvas-mc-result/1","requestId":"step-1-prepare","status":"ok","data":{"execution":"not-run","dataContextVersion":"2026.09.01","units":[{"dataSourceId":"region-tokens","query":{"language":"dqe","body":{"dsl_list":[{"output_dims":["区域"],"output_metrics":["Tokens请求量"]}]}},"fields":{"region":{"type":"string","role":"dimension","queryField":"区域"}}}]},"diagnostics":[]}',
    '```',
    '',
    '### 阶段 2：数据网关 / DQE 执行',
    '',
    '依次执行 `units[i].query.body`，保持结果数组 `executions` 与 `spec.units` 的位置 1:1 对应。',
    '',
  ];
}

function buildToolsGuideNormalizeSection(): string[] {
  return [
    '### 阶段 3：`results.normalize.v2`（真实结果 → 页面数据源契约）',
    '',
    '`executions[]` 支持两种单项形态（详见 `schemas/executions`）：',
    '',
    '```json',
    '// 形态 A：规范形态（canonical）',
    '{"format":"metriccanvas-mc-request/1","requestId":"step-3-canonical","input":{"spec":{"...":"同 query.prepare"},"dataContext":{"...":"同上"},"executions":[{"rows":[{"区域":"华东","Tokens请求量":125000},{"区域":"华南","Tokens请求量":98400}],"totalCount":2,"capturedAt":"2026-09-02T00:00:01.000Z"}]}}',
    '',
    '// 形态 B：DQE 原始单项响应直传（raw DQE）',
    '{"format":"metriccanvas-mc-request/1","requestId":"step-3-raw-dqe","input":{"spec":{"...":"同 query.prepare"},"dataContext":{"...":"同上"},"executions":[{"code":"SUCCESS","data":[{"区域":"华东","Tokens请求量":125000},{"区域":"华南","Tokens请求量":98400}],"total_count":2,"dqe":{"output_dims":["区域"],"output_metrics":["Tokens请求量"],"cost_ms":42}}]}}',
    '```',
    '',
    '成功响应（`data.sources` 可直接写入页面文档 `dataSources`）：',
    '',
    '```json',
    '{"format":"metriccanvas-mc-result/1","requestId":"step-3-canonical","status":"ok","data":{"execution":"not-run","evidence":"supplied","coverage":[{"returnedCount":2,"totalCount":2,"complete":true,"truncated":false}],"sources":{"region-tokens":{"fields":{"...":"稳定字段契约"},"source":{"type":"query","query":{"...":"DQE"}}}}},"diagnostics":[]}',
    '```',
    '',
  ];
}

function buildToolsGuideTroubleshootingSection(): string[] {
  return [
    '## 5. 常见报错快速排查',
    '',
    '- **读取 `schemas/*` / `examples/*` / `catalog` 返回里找不到 `data.content`**：`.json` 主题统一返回 `data.json`，只有 `.md` 主题返回 `data.content`。',
    [
      '- **`INPUT_INVALID`（`query.prepare` / `results.normalize.v2`）**：优先读 `content.read(topic="schemas", key="spec")` ',
      '核对 `units[].intent`、`units[].pinnedComponent` 封闭枚举与 `time` 格式；`results.normalize.v2` 核对 `executions[]` 与 `spec.units[]` 数量一致且字段键匹配。',
    ].join(''),
    [
      '- **`DATA_CONTEXT_SCHEMA_ERROR`**：`dataContext` 须由上层平台发现阶段注入完整快照',
      '（含 `formatVersion: "1.1"`、`id`、`version`、`generatedAt`、`source` 与 `executionEnvironments[]`）。',
    ].join(''),
    [
      '- **`EVALUATION_CONTEXT_REQUIRED`（`page.validate` / `page.project`）**：页面含 `disableFuture` ',
      '或相对时间约束，调用时必须补充 `evaluation: { instant, timeZone }`（IANA 时区如 `Asia/Shanghai`）。',
    ].join(''),
    [
      '- **`FILTER_DIMS_INVALID` / `FILTER_METRICS_INVALID`（`dataSource.build` / `page.validate`）**：DQE `filter.dims[]` ',
      '必须用 `dim_name` + `dim_value_list`（数组，严禁 `name`/`values`）；`filter.metrics[]` 必须用 `metric_name` + `metric_value_list`（数组，严禁标量）。',
      '错误键名会被 DQE 静默忽略拉回未过滤全量，若已用错 DSL 调过 DQE 必须修正后重新取数。',
    ].join(''),
    [
      '- **`UNTRUSTED_DIMENSION_FILTER_BLOCKS_QUERIES`（`page.validate`）**：非层级可见维度筛选器既无 `options`/`candidates` ',
      '又未被带 `props.options` 的 `filterGroup` 认领时，运行时可信门禁会将其标为 `BLOCKED` 导致依赖查询 0 请求（永久灰骨架）。',
      '图表卡内切换应放 `compositeCard` 的 `filterGroup`（显式 `props.options`）并移出 `iocHeader.props.filterIds`。',
    ].join(''),
    [
      '- **`GROUPED_QUERY_FIELDS_FORBIDDEN`（`page.validate`）**：数据源 `fields` 必须使用平铺字典 ',
      '`{ "<fieldId>": { type, role, label, queryField } }`，禁止写成 `{ dimensions, measures }` 分组结构。',
    ].join(''),
    [
      '- **`TABLE_DEFAULT_SORT_WITH_QUERY_PAGINATION`（`page.lint`）**：查询分页、`pagedJoin` 或 `pagedUnion` 表格禁止写 ',
      '`table.props.defaultSort`，须把默认排序放到数据源 `ordering.default`。',
    ].join(''),
    [
      '- **`PRESENTATION_TOKENS_SCALE_CONFLICT`（`page.presentation`）**：字段单位 `unit` 与展示格式 `format` 冲突',
      '（例如非 Tokens 单位使用了 `compact-million-1` 等专用格式），核对 `specs/formats-and-conditions.md`。',
    ].join(''),
    '',
  ];
}

function buildToolsGuide(profile: AuthoringProfile, interfaceVersion: string): string {
  const isDash = profile === 'dashboard';
  const ops = PROFILE_OPERATION_NAMES[profile];
  const layoutName = isDash ? 'dashboard' : 'report';
  const profileLabel = isDash ? 'Dashboard 看板/报表' : 'Report 分析报告';
  const lines = [
    `# MC 纯 JS 产品工具实战手册（${profileLabel} · Interface ${interfaceVersion} · Schema ${versionPolicy.current}）`,
    '',
    '固定离线入口：`node mc-tools/cli.mjs <command>`（100% 纯 Node.js 22+ 零外部依赖、零 Python、零网络副作用）。',
    '',
    ...buildToolsGuideCommandSection(),
    ...buildToolsGuideAssemblyStep(profile),
    '',
    '### 交付前统一单调用门禁（首选 `page.dry-run`，一步完成校验 + Lint）',
    '',
    '```json',
    '// 首选：单次 page.dry-run 同时完成 Schema 校验 + Lint + 可选 RFC6902 patch（返回修补后 document）',
    `{"format":"metriccanvas-mc-request/1","requestId":"step-5-dry-run","input":{"document":{"schemaVersion":"${versionPolicy.current}","id":"demo-page","layout":"${layoutName}","...":"..."},"expectedLayout":"${layoutName}","evaluation":{"instant":"2026-10-19T00:00:00Z","timeZone":"Asia/Shanghai"}}}`,
    '```',
    '',
    '预期通过结果：`page.dry-run` 返回 `status: "ok"` 且 `data.ok === true`（`errorCount: 0, warningCount: 0`）后**立即交付**，严禁同轮并行调 `page.validate` + `page.lint` 重吐两份整页 JSON，也勿重复调用 `page.scan`。',
    '',
    `## 4. 本包注册算子速查表（共 ${ops.length} 项）`,
    '',
    ...renderOperatorTable(ops),
    '',
    ...buildToolsGuideTroubleshootingSection(),
  ];
  return lines.join('\n');
}

function compactMarkdownJsonFences(text: string): string {
  return text.replace(/```json\n(?<body>[\s\S]*?)```/g, (full: string, body: string): string => {
    try {
      const parsed: unknown = JSON.parse(body);
      return `\`\`\`json\n${JSON.stringify(parsed)}\n\`\`\``;
    } catch {
      return full;
    }
  });
}

function compactExportedMarkdown(text: string): string {
  return compactMarkdownJsonFences(
    stripDocSnippetAnnotations(text)
      // Keep the schema link and minimal example. The complete props tables already ship as JSON.
      .replace(/^### `props` 属性与枚举\n[\s\S]*?(?=^### 最小合法组件 JSON 片段)/gm, '')
      .replace(/^<!-- AUTO-GENERATED-SCHEMA-REF:(?:START|END) -->\n?/gm, '')
      .replace(
        /> 由 `deriveProfileAuthoringSchema`（`[^`]+` 档位）自动派生；完整嵌套定义见 `content\.read\(topic="schemas", key="(?<key>[^"]+)"\)`。/g,
        '> 见`schemas/$<key>`',
      )
      .replaceAll('（共 58 项，全表见 specs/formats-and-conditions 或 schemas/shared）', '(58项,见schemas/shared)')
      .replaceAll('FieldBinding (string \\| { field, format?, ... })', 'FieldBinding')
      .replaceAll('TextValue (string \\| ref)', 'TextValue')
      .replaceAll('## Schema 真源速查（', '## Schema（')
      .replaceAll('### 最小合法组件 JSON 片段', '### 最小片段')
      .replace(/^\|[^\n]*$/gm, (line: string): string =>
        line.replaceAll('object { ', '{').replaceAll(' }', '}').replaceAll(' \\| ', '\\|'),
      )
      .replace(/[ \t]*\|[ \t]*/g, '|')
      .replaceAll('|**必填**|', '|是|')
      .replaceAll('|可选|', '|否|')
      .replace(/:---+/g, '-')
      .replace(/^---+$/gm, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{2,}/g, '\n'),
  );
}

function sanitizeExportedMarkdown(dir: string): void {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      sanitizeExportedMarkdown(abs);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.md')) {
      const raw = readFileSync(abs, 'utf8');
      const cleaned = compactExportedMarkdown(raw);
      if (cleaned !== raw) {
        writeFileSync(abs, cleaned);
      }
    }
  }
}

function compactExportedJson(dir: string): void {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      compactExportedJson(abs);
      continue;
    }
    if (entry.isFile() && entry.name.endsWith('.json')) {
      const compact = `${JSON.stringify(JSON.parse(readFileSync(abs, 'utf8')))}\n`;
      writeFileSync(abs, compact);
    }
  }
}

function writeLeanContent(repoRoot: string, profile: AuthoringProfile, outputDir: string, operations: Record<string, unknown>): void {
  const sourceDir = resolve(repoRoot, 'tools/authoring-governance', profile);
  const contentDir = join(outputDir, 'mc-content');
  mkdirSync(join(contentDir, 'protocols'), { recursive: true });
  for (const sub of ['workflows', 'patterns', 'components', 'specs', 'examples']) {
    const src = join(sourceDir, sub);
    if (existsSync(src)) {
      cpSync(src, join(contentDir, sub), { recursive: true });
    }
  }
  sanitizeExportedMarkdown(contentDir);
  cpSync(join(sourceDir, 'catalog.json'), join(contentDir, 'catalog.json'));
  writeFileSync(
    join(outputDir, 'mc-content.md'),
    compactExportedMarkdown(readFileSync(join(sourceDir, 'mc-content.md'), 'utf8')),
  );
  writeFileSync(
    join(contentDir, 'protocols/version-policy.json'),
    canonicalLine({
      current: versionPolicy.current,
      readableVersions: supportedVersions(versionPolicy),
    }),
  );
  const invariantsSrc = resolve(repoRoot, 'tools/authoring-governance/invariants.json');
  if (existsSync(invariantsSrc)) {
    const rawInvariants = JSON.parse(readFileSync(invariantsSrc, 'utf8')) as {
      format: string;
      invariants: Array<{ profiles?: string[] } & Record<string, unknown>>;
    };
    const filtered = rawInvariants.invariants
      .filter((entry): boolean => !Array.isArray(entry.profiles) || entry.profiles.includes(profile))
      .map(({ profiles: _profiles, ...rest }): Record<string, unknown> => rest);
    writeFileSync(
      join(contentDir, 'protocols/invariants.json'),
      canonicalLine({ format: rawInvariants.format, profile, invariants: filtered }),
    );
  }
  if (profile === 'dashboard') {
    const mapRegionsSrc = resolve(repoRoot, 'contracts/metriccanvas/page/map-regions.json');
    if (existsSync(mapRegionsSrc)) {
      const raw = JSON.parse(readFileSync(mapRegionsSrc, 'utf8')) as {
        contractVersion: string;
        maps: Record<string, { regions: string[] }>;
      };
      const slimMaps = Object.fromEntries(
        Object.entries(raw.maps).map(([key, val]): [string, { regions: string[] }] => [
          key,
          { regions: val.regions },
        ]),
      );
      writeFileSync(
        join(contentDir, 'protocols/map-regions.json'),
        canonicalLine({ contractVersion: raw.contractVersion, maps: slimMaps }),
      );
    }
  }
  writeProfileSchemaSlices(repoRoot, profile, contentDir);
  writeProfileProtocols(contentDir, profile, operations);
  compactExportedJson(contentDir);
  writeFileSync(join(contentDir, 'index.json'), canonicalLine(buildContentIndex(contentDir)));

  const contentFiles: string[] = [];
  collectRelativeFiles(contentDir, contentDir, contentFiles);
  const contentDigests: Record<string, string> = Object.create(null);
  for (const rel of contentFiles.sort()) {
    contentDigests[rel] = sha256(readFileSync(join(contentDir, rel)));
  }
  writeFileSync(
    join(contentDir, 'mc-content.version.json'),
    canonicalLine({
      format: 'metriccanvas-profile-content/1',
      profile,
      schemaVersion: versionPolicy.current,
      files: contentDigests,
    }),
  );
}

function createSlimShims(repoRoot: string): { dir: string; zodEntry: string; uriEntry: string } {
  const pageReq = createRequire(resolve(repoRoot, 'packages/page/package.json'));
  const zodRoot = dirname(pageReq.resolve('zod/package.json'));
  const p = (rel: string): string => JSON.stringify(join(zodRoot, rel));
  const dir = mkdtempSync(join(tmpdir(), 'mc-zod-shim-'));
  const ext = join(dir, 'external.mjs');
  const zodEntry = join(dir, 'index.mjs');
  const uriEntry = join(dir, 'fast-uri.mjs');
  writeFileSync(
    ext,
    [
      `export { ZodArray, ZodObject, ZodUnion, array, boolean, discriminatedUnion, enum, int, lazy, literal, never, null, number, object, record, string, tuple, union, unknown } from ${p('v4/classic/schemas.js')};`,
      `export { config, $brand, NEVER } from ${p('v4/core/core.js')};`,
      `export { globalRegistry, registry } from ${p('v4/core/registries.js')};`,
      `import { initializeContext, process, extractDefs, finalize } from ${p('v4/core/to-json-schema.js')};`,
      `import { stringProcessor, numberProcessor, booleanProcessor, nullProcessor, neverProcessor, anyProcessor, unknownProcessor, enumProcessor, literalProcessor, arrayProcessor, objectProcessor, unionProcessor, tupleProcessor, recordProcessor, nullableProcessor, defaultProcessor, optionalProcessor, lazyProcessor } from ${p('v4/core/json-schema-processors.js')};`,
      'const slimProcessors = { string: stringProcessor, number: numberProcessor, boolean: booleanProcessor, null: nullProcessor, never: neverProcessor, any: anyProcessor, unknown: unknownProcessor, enum: enumProcessor, literal: literalProcessor, array: arrayProcessor, object: objectProcessor, union: unionProcessor, tuple: tupleProcessor, record: recordProcessor, nullable: nullableProcessor, default: defaultProcessor, optional: optionalProcessor, lazy: lazyProcessor };',
      'export function toJSONSchema(input, params) { const ctx = initializeContext({ ...params, processors: slimProcessors }); process(input, ctx); extractDefs(ctx, input); return finalize(ctx, input); }',
    ].join('\n'),
  );
  writeFileSync(
    zodEntry,
    `import * as z from './external.mjs';\nexport * from './external.mjs';\nexport { z };\nexport default z;\n`,
  );
  writeFileSync(
    uriEntry,
    [
      'const SCHEME = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;',
      'export function parse(uri = "") {',
      '  const i = uri.indexOf("#");',
      '  return i >= 0 ? { base: uri.slice(0, i), fragment: uri.slice(i + 1) } : { base: uri };',
      '}',
      'export function serialize(p) {',
      '  return p.fragment !== undefined ? p.base + "#" + p.fragment : p.base;',
      '}',
      'export function resolve(base, ref) {',
      '  if (!ref) return base.split("#")[0];',
      '  if (ref[0] === "#") return base.split("#")[0] + ref;',
      '  if (SCHEME.test(ref)) return ref;',
      '  if (SCHEME.test(base)) return new URL(ref, base).href;',
      '  const u = new URL(ref, "http://x/" + base.replace(/^\\/+/, ""));',
      '  return (base.startsWith("/") ? u.pathname : u.pathname.slice(1)) + u.search + u.hash;',
      '}',
      'export default { parse, serialize, resolve };',
    ].join('\n'),
  );
  return { dir, zodEntry, uriEntry };
}

function bundleProfileCli(repoRoot: string, profile: AuthoringProfile, toolsDir: string): void {
  const entryFile = profile === 'dashboard' ? 'profile-cli-dashboard.ts' : 'profile-cli-report.ts';
  const entryPath = resolve(repoRoot, 'tools/authoring-governance', entryFile);
  const bundlerPath = resolve(repoRoot, 'tools/authoring-governance/bundle-profile-cli.mjs');
  const shims = createSlimShims(repoRoot);
  try {
    execFileSync(process.execPath, [bundlerPath], {
      cwd: repoRoot,
      input: JSON.stringify({
        repoRoot,
        entryPath,
        toolsDir,
        alias: { zod: shims.zodEntry, 'fast-uri': shims.uriEntry },
      }),
      stdio: ['pipe', 'inherit', 'inherit'],
    });
  } finally {
    rmSync(shims.dir, { recursive: true, force: true });
  }
  const licenseSrc = resolve(
    repoRoot,
    'metriccanvas-authoring/skill/metriccanvas-local-authoring/scripts/THIRD-PARTY-LICENSES.md',
  );
  if (existsSync(licenseSrc)) {
    cpSync(licenseSrc, join(toolsDir, 'THIRD-PARTY-LICENSES.md'));
  }
}

export interface BuildProfilePackOptions {
  releaseVersion?: string;
  interfaceVersion?: string;
}

export function buildProfilePack(
  repoRoot: string,
  profile: AuthoringProfile,
  outputDir: string,
  options: BuildProfilePackOptions = {},
): { releaseId: string; totalBytes: number; contentBytes: number; fileCount: number } {
  if (existsSync(outputDir)) {
    throw new Error(`Output directory already exists: ${outputDir}`);
  }
  const releaseVersion = options.releaseVersion ?? '1.0.0';
  const interfaceVersion = options.interfaceVersion ?? '3.0.0';
  const toolsDir = join(outputDir, 'mc-tools');
  mkdirSync(toolsDir, { recursive: true });

  const toolInterface = buildInterface(profile, interfaceVersion);
  writeLeanContent(repoRoot, profile, outputDir, toolInterface.operations as Record<string, unknown>);
  bundleProfileCli(repoRoot, profile, toolsDir);
  writeFileSync(
    join(toolsDir, 'interface.json'),
    canonicalLine(toolInterface),
  );
  writeFileSync(join(outputDir, 'mc-tools.md'), buildToolsGuide(profile, interfaceVersion));

  const files: string[] = [];
  collectRelativeFiles(outputDir, outputDir, files);
  const digests: Record<string, string> = Object.create(null);
  let totalBytes = 0;
  let contentBytes = 0;
  for (const rel of files.sort()) {
    const bytes = readFileSync(join(outputDir, rel));
    digests[rel] = sha256(bytes);
    totalBytes += bytes.length;
    if (rel === 'mc-content.md' || rel.startsWith('mc-content/')) {
      contentBytes += bytes.length;
    }
  }

  const releaseBody = {
    format: 'metriccanvas-profile-release/2',
    profile,
    releaseVersion,
    interfaceVersion,
    schemaVersion: versionPolicy.current,
    pageSchemaVersions: supportedVersions(versionPolicy),
    defaultPageSchema: versionPolicy.current,
    runtime: { node: '>=22' },
    files: digests,
  };
  const releaseId = sha256(Buffer.from(canonicalLine(releaseBody), 'utf8'));
  const manifestBytes = Buffer.from(canonicalLine({ ...releaseBody, releaseId }), 'utf8');
  writeFileSync(join(toolsDir, 'release.json'), manifestBytes);
  totalBytes += manifestBytes.length;

  return { releaseId, totalBytes, contentBytes, fileCount: files.length + 1 };
}

function readFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function parseCliArgs(argv: string[]): {
  profile: AuthoringProfile;
  output: string;
  releaseVersion: string;
  interfaceVersion: string;
} {
  const profile = readFlag(argv, '--profile');
  const output = readFlag(argv, '--output');
  const releaseVersion = readFlag(argv, '--release-version') ?? '1.0.0';
  const interfaceVersion = readFlag(argv, '--interface-version') ?? '3.0.0';
  if ((profile !== 'report' && profile !== 'dashboard') || !output) {
    throw new Error(
      'Usage: tsx build-profile-pack.ts --profile <report|dashboard> --output <new-dir> [--release-version 1.0.0] [--interface-version 3.0.0]',
    );
  }
  return { profile, output: resolve(output), releaseVersion, interfaceVersion };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { profile, output, releaseVersion, interfaceVersion } = parseCliArgs(process.argv.slice(2));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const summary = buildProfilePack(repoRoot, profile, output, { releaseVersion, interfaceVersion });
  process.stdout.write(canonicalLine({ status: 'ok', profile, output, ...summary }));
}
