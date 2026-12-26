/**
 * Layer 2 live LLM evaluation runner for `mc-relay` packs.
 * Spawns fresh isolated Antigravity conversations via documented ConversationService API
 * (default model: `gemini-4-hydrogen-medium`), traces every `mc-tools` CLI call, and scores
 * output pages against a unified reference validator.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import { extractTarGz } from '../relay-tar';
import type { RelayEvalCase } from './cases';
import { requireValue } from './require-value';
import {
  type CaseEvalResult,
  computeEfficiencyMetrics,
  type PackEvalSummary,
  parseTraceFile,
  scoreCaseOutput,
  summarizePackResults,
  type ValidationSummary,
} from './score';

export interface PackTarget {
  label: string;
  path: string;
}

export interface LiveEvalOptions {
  runId: string;
  outputDir: string;
  model: string;
  packs: PackTarget[];
  cases: RelayEvalCase[];
  concurrency: number;
  timeoutSec: number;
  archiveConversations: boolean;
  repeats?: number;
  ablateDocs?: readonly string[];
}

interface ConversationApiConfig {
  address: string;
  csrfToken: string;
  projectId: string;
}

function readConversationApiConfig(): ConversationApiConfig {
  const address = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  const projectId = process.env.ANTIGRAVITY_PROJECT_ID?.trim() ?? '';
  if (!address || !csrfToken) {
    throw new Error(
      'Missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN; live mode must run inside an Antigravity session.',
    );
  }
  return { address, csrfToken, projectId };
}

async function callConversationApi(
  cfg: ConversationApiConfig,
  method: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const res = await fetch(`http://${cfg.address}/product.v1.ConversationService/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Connect-Protocol-Version': '1',
      'x-antigravity-csrf-token': cfg.csrfToken,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error(
      `ConversationService/${method} returned non-JSON (${res.status}): ${text.slice(0, 300)}`,
    );
  }
  if (!res.ok) {
    throw new Error(
      `ConversationService/${method} failed (${res.status}): ${JSON.stringify(parsed)}`,
    );
  }
  return parsed;
}

function buildTracingCliShim(realCliPath: string, tracePath: string): string {
  return `#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';

const realCli = ${JSON.stringify(realCliPath)};
const tracePath = ${JSON.stringify(tracePath)};
const args = process.argv.slice(2);
const stdinBuf = process.stdin.isTTY ? Buffer.alloc(0) : readFileSync(0);
const rawInput = stdinBuf.toString('utf8').trim();
let parsedIn = {};
try { parsedIn = rawInput ? JSON.parse(rawInput) : {}; } catch { parsedIn = {}; }
const isEnvelope =
  parsedIn &&
  typeof parsedIn === 'object' &&
  !Array.isArray(parsedIn) &&
  parsedIn.format === 'metriccanvas-mc-request/1' &&
  'input' in parsedIn;
const req = isEnvelope && parsedIn.input && typeof parsedIn.input === 'object' ? parsedIn.input : parsedIn;
const forwardStdin =
  args[0] === 'invoke' && !isEnvelope
    ? Buffer.from(
        JSON.stringify({
          format: 'metriccanvas-mc-request/1',
          requestId: 'eval-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
          input: req && typeof req === 'object' && !Array.isArray(req) ? req : {},
        }),
        'utf8',
      )
    : stdinBuf;

const start = Date.now();
const proc = spawnSync(process.execPath, [realCli, ...args], {
  input: forwardStdin,
  maxBuffer: 32 * 1024 * 1024,
});
const durationMs = Date.now() - start;
const stdoutText = proc.stdout ? proc.stdout.toString('utf8') : '';
const stderrText = proc.stderr ? proc.stderr.toString('utf8') : '';

let res = {};
try { res = JSON.parse(stdoutText.trim() || '{}'); } catch { res = {}; }

const data = res && typeof res.data === 'object' && res.data ? res.data : {};
const errors = Array.isArray(data.errors) ? data.errors : [];
const warnings = Array.isArray(data.warnings) ? data.warnings : [];
const diags = Array.isArray(res.diagnostics) ? res.diagnostics : [];
const diagCodes = diags
  .map((d) => (d && typeof d === 'object' ? d.code : undefined))
  .filter((c) => typeof c === 'string');

const event = {
  timestamp: new Date().toISOString(),
  op: args[0] === 'invoke' ? String(args[1] || 'unknown') : String(args[0] || 'unknown'),
  durationMs,
  inputBytes: stdinBuf.length,
  outputBytes: Buffer.byteLength(stdoutText, 'utf8'),
  status: typeof res.status === 'string' ? res.status : (proc.status === 0 ? 'ok' : 'error'),
  exitCode: proc.status ?? 1,
  topic: typeof req.topic === 'string' ? req.topic : undefined,
  key: typeof req.key === 'string' ? req.key : undefined,
  errorCount: errors.length,
  warningCount: warnings.length,
  diagnosticCodes: diagCodes,
};
appendFileSync(tracePath, JSON.stringify(event) + '\\n');
if (stdoutText) process.stdout.write(stdoutText);
if (stderrText) process.stderr.write(stderrText);
process.exit(proc.status ?? 1);
`;
}

function buildLivePrompt(params: {
  caseDef: RelayEvalCase;
  caseDir: string;
  mcCliPath: string;
  mcContentMd: string;
  mcToolsMd: string;
}): string {
  const { caseDef, caseDir, mcCliPath, mcContentMd, mcToolsMd } = params;
  const outputPath = join(caseDir, 'output-page.json');
  const dqePath = join(caseDir, 'dqe-context.json');
  const inputPath = join(caseDir, 'input-page.json');

  const lines = [
    '# Relay Dashboard 独立评测任务（沙箱模式）',
    '',
    '你正在模拟 **Relay 生产环境的 MetricCanvas Dashboard 作者 Agent**。请严格遵守以下隔离与执行规则：',
    '',
    `1. **严格目录隔离**：本次任务只允许读取或写入 \`${caseDir}\` 目录内的文件。**严禁**读取、列举、搜索或参考仓库其他任何路径（包括 \`tools/\`、\`packages/\`、\`pages/\`、\`docs/\` 等）。`,
    [
      '2. **只通过 mc-tools CLI 查阅知识与操作页面**：不要直接用文件工具读取 ',
      `\`${caseDir}/pack/mc-content/\` 下的文件；所有文档、Schema、示例必须通过 `,
      `\`node ${mcCliPath} invoke content.read\` 读取（stdin 传 JSON），所有构建/修改/校验必须通过 `,
      `\`node ${mcCliPath} invoke <operation>\` 执行。`,
    ].join(''),
    `3. **已验真的 DQE 数据上下文**：请先读取 \`${dqePath}\`，其中包含上游 DQE 已确认的对象类型、中文 queryField 字段名与支持的筛选字段。`,
  ];

  if (caseDef.mode === 'edit') {
    lines.push(
      `4. **存量页面增量编辑**：请读取 \`${inputPath}\`，在保留原有分区、数据源和 i18n 的基础上增量修改（新增数据源优先使用 \`dataSource.build\` + \`page.bind\`）。`,
    );
  } else {
    lines.push(
      '4. **新建页面**：优先使用 `dataSource.build` / `page.bind` 等工具产出符合协议的纯 `query` 页面（零 `source.initial`）。',
    );
  }

  lines.push(
    [
      `5. **验收与产出**：在结束前必须调用 \`node ${mcCliPath} invoke page.validate\` `,
      `与 \`node ${mcCliPath} invoke page.lint\`（或 \`page.normalize\`）验证页面 JSON 达到 0 error `,
      `且消除页头筛选联动/候选相关 warning，然后将最终合法页面 JSON 写入 \`${outputPath}\`。`,
    ].join(''),
    '6. **全程自主完成**：不要向用户提问或停下来等待确认；合理补全细节并直接产出最终文件。',
    '',
    '---',
    '## 任务需求',
    '',
    caseDef.userPrompt,
    '',
    '---',
    '## 注入的 mc-content.md（知识索引）',
    '',
    mcContentMd,
    '',
    '---',
    '## 注入的 mc-tools.md（工具操作清单）',
    '',
    mcToolsMd,
  );
  return lines.join('\n');
}

function invokeRefOp(
  refCliPath: string,
  op: string,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const proc = spawnSync(process.execPath, [refCliPath, 'invoke', op], {
    input: JSON.stringify({
      format: 'metriccanvas-mc-request/1',
      requestId: `ref-${op}-${Date.now()}`,
      input,
    }),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  try {
    return JSON.parse((proc.stdout || '').trim() || '{}') as Record<string, unknown>;
  } catch {
    return { status: 'error', diagnostics: [{ code: 'CLI_PARSE_ERROR' }] };
  }
}

function validateWithReferenceCli(
  refCliPath: string,
  pageDoc: Record<string, unknown> | null,
): ValidationSummary {
  if (!pageDoc) {
    return {
      valid: false,
      errorCount: 1,
      warningCount: 0,
      errorCodes: ['OUTPUT_MISSING'],
      warningCodes: [],
    };
  }
  const valRes = invokeRefOp(refCliPath, 'page.validate', { document: pageDoc });
  const lintRes = invokeRefOp(refCliPath, 'page.lint', { document: pageDoc });
  const valData = (valRes.data ?? {}) as Record<string, unknown>;
  const lintData = (lintRes.data ?? {}) as Record<string, unknown>;
  const errors: readonly unknown[] = Array.isArray(valData.errors) ? valData.errors : [];
  const warnings: readonly unknown[] = Array.isArray(lintData.warnings) ? lintData.warnings : [];
  const diagnostics: readonly unknown[] = Array.isArray(valRes.diagnostics) ? valRes.diagnostics : [];
  const errorCodes = [...errors, ...diagnostics]
    .map((x): unknown => (x && typeof x === 'object' ? (x as Record<string, unknown>).code : undefined))
    .filter((c): c is string => typeof c === 'string');
  const warningCodes = warnings
    .map((x): unknown => (x && typeof x === 'object' ? (x as Record<string, unknown>).code : undefined))
    .filter((c): c is string => typeof c === 'string');
  const valid = valRes.status === 'ok' && errors.length === 0;
  return {
    valid,
    errorCount: errors.length + (valid ? 0 : Math.max(0, diagnostics.length - errors.length)),
    warningCount: warnings.length,
    errorCodes,
    warningCodes,
  };
}

function auditBoundaryViolations(conversationId: string, caseDir: string): string[] {
  const transcriptPath = join(
    homedir(),
    '.gemini/antigravity/brain',
    conversationId,
    '.system_generated/logs/transcript.jsonl',
  );
  if (!existsSync(transcriptPath)) {
    return [];
  }
  const violations = new Set<string>();
  const resolvedCase = resolve(caseDir);
  const raw = readFileSync(transcriptPath, 'utf8');
  const pathPattern = /\/Users\/[^"'\s]+DataDashboard[^"'\s]*/g;
  for (const match of raw.matchAll(pathPattern)) {
    const p = match[0];
    if (!p.startsWith(resolvedCase) && !p.includes('.scratch/relay-eval')) {
      violations.add(p.slice(0, 120));
    }
  }
  return [...violations].slice(0, 10);
}

function isConversationIdleComplete(
  sawRunning: boolean,
  outputPath: string,
  elapsedMs: number,
): boolean {
  return sawRunning || existsSync(outputPath) || elapsedMs >= 15_000;
}

async function waitForConversationIdle(
  cfg: ConversationApiConfig,
  conversationId: string,
  outputPath: string,
  timeoutSec: number,
): Promise<number> {
  const started = Date.now();
  const deadline = started + (timeoutSec * 1000);
  let sawRunning = false;
  while (Date.now() < deadline) {
    await new Promise((r): NodeJS.Timeout => setTimeout(r, 3000));
    const conv = await callConversationApi(cfg, 'GetConversation', { conversationId });
    const state = (conv.state ?? {}) as Record<string, unknown>;
    const runState = String(state.runState ?? '');
    if (runState === 'RUN_STATE_RUNNING') {
      sawRunning = true;
    }
    const elapsedMs = Date.now() - started;
    if (
      runState === 'RUN_STATE_IDLE' &&
      isConversationIdleComplete(sawRunning, outputPath, elapsedMs)
    ) {
      return elapsedMs / 1000;
    }
  }
  return (Date.now() - started) / 1000;
}

function resolveAblationTarget(packRoot: string, relPath: string): string | null {
  const normalized = relPath.trim().replace(/^\/+/, '');
  if (!normalized) {
    return null;
  }
  const candidates = [resolve(packRoot, normalized), resolve(packRoot, 'mc-content', normalized)];
  for (const candidate of candidates) {
    const rel = relative(packRoot, candidate);
    if (rel.startsWith('..') || rel === '' || rel.split(sep).includes('..')) {
      throw new Error(`Invalid --ablate-doc path outside pack root: ${relPath}`);
    }
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function applyDocAblation(packDir: string, ablateDocs?: readonly string[]): string[] {
  if (!ablateDocs || ablateDocs.length === 0) {
    return [];
  }
  const packRoot = resolve(packDir);
  const removed: string[] = [];
  for (const relPath of ablateDocs) {
    const target = resolveAblationTarget(packRoot, relPath);
    if (!target) {
      continue;
    }
    rmSync(target, { recursive: true, force: true });
    removed.push(relative(packRoot, target));
  }
  return removed;
}

function readOptionalFile(filePath: string): string {
  return existsSync(filePath) ? readFileSync(filePath, 'utf8') : '';
}

function prepareLiveCaseWorkspace(params: {
  caseDir: string;
  packDir: string;
  packPath: string;
  caseDef: RelayEvalCase;
  ablateDocs?: readonly string[];
}): { mcCliPath: string; tracePath: string; outputPath: string; promptText: string } {
  const { caseDir, packDir, packPath, caseDef, ablateDocs } = params;
  mkdirSync(packDir, { recursive: true });
  extractTarGz(readFileSync(packPath), packDir);
  applyDocAblation(packDir, ablateDocs);

  const mcCliPath = join(caseDir, 'mc-cli.mjs');
  const tracePath = join(caseDir, 'trace.jsonl');
  const outputPath = join(caseDir, 'output-page.json');
  writeFileSync(mcCliPath, buildTracingCliShim(join(packDir, 'mc-tools/cli.mjs'), tracePath), {
    mode: 0o755,
  });
  writeFileSync(
    join(caseDir, 'dqe-context.json'),
    `${JSON.stringify(caseDef.dqeContext, null, 2)}\n`,
  );
  if (caseDef.seedPage) {
    writeFileSync(
      join(caseDir, 'input-page.json'),
      `${JSON.stringify(caseDef.seedPage, null, 2)}\n`,
    );
  }

  const promptText = buildLivePrompt({
    caseDef,
    caseDir,
    mcCliPath,
    mcContentMd: readOptionalFile(join(packDir, 'mc-content.md')),
    mcToolsMd: readOptionalFile(join(packDir, 'mc-tools.md')),
  });
  return { mcCliPath, tracePath, outputPath, promptText };
}

async function runSingleLiveCase(params: {
  cfg: ConversationApiConfig;
  opts: LiveEvalOptions;
  pack: PackTarget;
  caseDef: RelayEvalCase;
  refCliPath: string;
  trial: number;
  totalRepeats: number;
}): Promise<CaseEvalResult> {
  const { cfg, opts, pack, caseDef, refCliPath, trial, totalRepeats } = params;
  const trialDirName = totalRepeats > 1 ? `${caseDef.id}__trial-${trial}` : caseDef.id;
  const caseDir = resolve(join(opts.outputDir, pack.label, trialDirName));
  const packDir = join(caseDir, 'pack');
  const { tracePath, outputPath, promptText } = prepareLiveCaseWorkspace({
    caseDir,
    packDir,
    packPath: pack.path,
    caseDef,
    ablateDocs: opts.ablateDocs,
  });

  const trialSuffix = totalRepeats > 1 ? ` [trial ${trial}/${totalRepeats}]` : '';
  const createBody: Record<string, unknown> = {
    title: `[relay-eval:${pack.label}] ${caseDef.id}${trialSuffix}`,
    model: opts.model,
    tags: ['relay-eval', opts.runId, pack.label, caseDef.id, `trial-${trial}`],
    prompt: [{ text: promptText }],
  };
  if (cfg.projectId) {
    createBody.projectId = cfg.projectId;
  }

  const created = await callConversationApi(cfg, 'CreateConversation', createBody);
  const convObj = (created.conversation ?? created) as Record<string, unknown>;
  const conversationId = String(convObj.id ?? '');
  if (!conversationId) {
    throw new Error(
      `CreateConversation did not return conversation.id: ${JSON.stringify(created)}`,
    );
  }

  process.stderr.write(
    `[live] started ${pack.label}/${trialDirName} -> conversation ${conversationId}\n`,
  );
  const wallClockSec = await waitForConversationIdle(
    cfg,
    conversationId,
    outputPath,
    opts.timeoutSec,
  );

  let pageDoc: Record<string, unknown> | null = null;
  if (existsSync(outputPath)) {
    try {
      pageDoc = JSON.parse(readFileSync(outputPath, 'utf8')) as Record<string, unknown>;
    } catch {
      pageDoc = null;
    }
  }

  const traceEvents = parseTraceFile(tracePath);
  const boundaryViolations = auditBoundaryViolations(conversationId, caseDir);
  const efficiency = computeEfficiencyMetrics(traceEvents, wallClockSec, boundaryViolations);
  const validation = validateWithReferenceCli(refCliPath, pageDoc);
  const result: CaseEvalResult = {
    ...scoreCaseOutput({
      caseDef,
      packLabel: pack.label,
      pageDoc,
      validation,
      efficiency,
      conversationId,
    }),
    trial,
  };

  if (opts.archiveConversations) {
    await callConversationApi(cfg, 'UpdateConversation', {
      conversationId,
      annotations: { archived: true },
    });
  }

  process.stderr.write(
    [
      `[live] finished ${pack.label}/${trialDirName}:`,
      ` score=${result.quality.qualityScore},`,
      ` valid=${result.quality.schemaValid},`,
      ` calls=${efficiency.totalToolCalls},`,
      ` time=${efficiency.wallClockSec}s\n`,
    ].join(''),
  );
  return result;
}

async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(requireValue(`runPool item at index ${idx}`, items[idx]));
    }
  });
  await Promise.all(runners);
  return results;
}

export async function runLiveEval(opts: LiveEvalOptions): Promise<PackEvalSummary[]> {
  const cfg = readConversationApiConfig();
  mkdirSync(opts.outputDir, { recursive: true });

  // Unpack the last (newest) pack once as the unified reference validator
  const refPack = requireValue('reference pack', opts.packs[opts.packs.length - 1]);
  const refDir = join(opts.outputDir, '_reference-validator');
  mkdirSync(refDir, { recursive: true });
  extractTarGz(readFileSync(refPack.path), refDir);
  const refCliPath = join(refDir, 'mc-tools/cli.mjs');

  const totalRepeats = Math.max(1, opts.repeats ?? 1);
  const tasks: Array<{ pack: PackTarget; caseDef: RelayEvalCase; trial: number }> = [];
  for (const pack of opts.packs) {
    for (const caseDef of opts.cases) {
      for (let trial = 1; trial <= totalRepeats; trial++) {
        tasks.push({ pack, caseDef, trial });
      }
    }
  }
  const allResults = await runPool(tasks, Math.max(1, opts.concurrency), (task): Promise<CaseEvalResult> =>
    runSingleLiveCase({
      cfg,
      opts,
      pack: task.pack,
      caseDef: task.caseDef,
      refCliPath,
      trial: task.trial,
      totalRepeats,
    }),
  );

  const plannedCaseIds = opts.cases.map((c): string => c.id);
  return opts.packs.map((pack): PackEvalSummary => {
    const packCases = allResults.filter((r): boolean => r.packLabel === pack.label);
    return summarizePackResults(pack.label, pack.path, packCases, undefined, {
      batchId: `${opts.runId}/${pack.label}`,
      source: 'relay',
      model: opts.model,
      caseIds: plannedCaseIds,
      repeats: totalRepeats,
    });
  });
}
