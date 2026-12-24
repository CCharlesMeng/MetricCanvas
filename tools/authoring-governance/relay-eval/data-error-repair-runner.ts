/**
 * CLI & programmatic runner for the 12-case Relay data-error repair benchmark (B0, B1, A).
 *
 * Strictly separates evidence kinds:
 * - `deterministic-contract`: 0 LLM calls; verifies pack contracts, workflow readability (dashboard + report),
 *   unchanged tool list (no query.diagnose), Case 09/10 deterministic boundaries, and grader calibration.
 * - `live-model-simulated-dqe`: real OpenAI-compatible LLM calls (e.g. DeepSeek) against installed pack
 *   `mc-content.md` + `mc-tools.md` + real CLI tools + frozen Mock DQE/DataContext. Never masquerades script
 *   replays as real model behavior.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DATA_ERROR_REPAIR_CASES,
  type DataErrorRepairCase,
  freezeRepairSuiteDigest,
  type RepairContextEnvelope,
  type RepairOutcome,
  validateRepairContextEnvelope,
} from './data-error-repair-cases';
import {
  type GradedRepairAttempt,
  gradeRepairAttempt,
  type RepairCheckResult,
  type RepairToolTrace,
  runCase09BoundaryChecks,
  runCase10ContractChecks,
} from './data-error-repair-grader';
import { estimateDeepSeekFlashCost } from './pack-model.mjs';

export interface PackContractAudit {
  readonly profile: 'dashboard' | 'report';
  readonly releaseId: string;
  readonly operations: readonly string[];
  readonly hasQueryDiagnose: boolean;
  readonly hasRepairWorkflowEntry: boolean;
  readonly repairWorkflowReadable: boolean;
  readonly repairWorkflowBytes: number;
  readonly contentBytes: number;
}

export interface ArmSummary {
  readonly arm: 'B0' | 'B1' | 'A' | 'A-no-detail';
  readonly evidenceKind: 'deterministic-contract' | 'live-model-simulated-dqe';
  readonly packDir: string;
  readonly suiteDigest: string;
  readonly dashboardAudit: PackContractAudit;
  readonly reportAudit: PackContractAudit;
  readonly model?: string;
  readonly repeats: number;
  readonly deterministicChecks: {
    readonly case09: readonly RepairCheckResult[];
    readonly case10: readonly RepairCheckResult[];
  };
  readonly attempts: readonly GradedRepairAttempt[];
  readonly metrics: {
    readonly totalTrials: number;
    readonly passedTrials: number;
    readonly passRate: number;
    readonly allTrialsPassedCases: number;
    readonly totalCasesEvaluated: number;
    readonly firstTrialPassRate: number;
    readonly avgToolCalls: number;
    readonly avgContextBytes: number;
    readonly totalTokens: number;
    readonly estimatedCostCny?: number;
  };
}

function invokePackCli(
  cliPath: string,
  args: readonly string[],
  input?: Record<string, unknown>,
): { readonly status: number; readonly parsed: Record<string, unknown>; readonly rawBytes: number } {
  const payload =
    input === undefined
      ? undefined
      : JSON.stringify({
          format: 'metriccanvas-mc-request/1',
          requestId: `repair-eval-${Date.now()}`,
          input,
        });
  const proc = spawnSync(process.execPath, [cliPath, ...args], {
    input: payload,
    encoding: 'utf8',
    timeout: 20_000,
    maxBuffer: 8_000_000,
  });
  const stdout = (proc.stdout || '').trim();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse(stdout || '{}') as Record<string, unknown>;
  } catch {
    parsed = { status: 'error', rawStdout: stdout };
  }
  return {
    status: proc.status ?? 1,
    parsed,
    rawBytes: Buffer.byteLength(stdout, 'utf8'),
  };
}

export function auditInstalledProfilePack(
  installedRoot: string,
  profile: 'dashboard' | 'report',
): PackContractAudit {
  const profileDir = join(installedRoot, profile);
  const cliPath = join(profileDir, 'mc-tools/cli.mjs');
  const cr = invokePackCli(cliPath, ['check-release']);
  const iface = JSON.parse(readFileSync(join(profileDir, 'mc-tools/interface.json'), 'utf8')) as {
    operations: Record<string, unknown>;
  };
  const mcContentMd = readFileSync(join(profileDir, 'mc-content.md'), 'utf8');
  const wfRead = invokePackCli(cliPath, ['invoke', 'content.read'], {
    topic: 'workflows',
    key: 'repair-data-error',
  });
  const wfData = (wfRead.parsed.data ?? {}) as Record<string, unknown>;
  const wfContent = typeof wfData.content === 'string' ? wfData.content : '';
  const ops = Object.keys(iface.operations).sort();
  return {
    profile,
    releaseId: String(cr.parsed.releaseId ?? 'unknown'),
    operations: ops,
    hasQueryDiagnose: ops.includes('query.diagnose'),
    hasRepairWorkflowEntry: mcContentMd.includes('repair-data-error'),
    repairWorkflowReadable: wfRead.parsed.status === 'ok' && wfContent.length > 0,
    repairWorkflowBytes: Buffer.byteLength(wfContent, 'utf8'),
    contentBytes: Buffer.byteLength(mcContentMd, 'utf8'),
  };
}

function stripDetailFromEnvelope(env: RepairContextEnvelope): RepairContextEnvelope {
  return {
    dataErrors: env.dataErrors.map(({ dataSourceId, code, message }) => ({
      dataSourceId,
      code,
      message,
    })),
  };
}

const LIVE_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'read_mc_content',
      description: 'Read MetricCanvas product knowledge card by topic and optional key.',
      parameters: {
        type: 'object',
        properties: { topic: { type: 'string' }, key: { type: 'string' } },
        required: ['topic'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'invoke_mc_tool',
      description: 'Invoke an existing MetricCanvas offline tool (e.g. page.scan, page.dry-run, page.validate, page.lint).',
      parameters: {
        type: 'object',
        properties: { operation: { type: 'string' }, input: { type: 'object' } },
        required: ['operation', 'input'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'query_data_context',
      description: 'Query authorized semantic data context (domains, canonical metric/dimension names, aliases, definitions).',
      parameters: {
        type: 'object',
        properties: { keyword: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'execute_dqe_query',
      description: 'Execute an authorized trial or verification DQE query under specified filterValues.',
      parameters: {
        type: 'object',
        properties: {
          dsl: { type: 'object' },
          filterValues: { type: 'object' },
        },
        required: ['dsl'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'submit_result',
      description: 'Submit final repair outcome. Omit document if page was NOT modified. Never save or publish.',
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: [
              'repaired_verified',
              'modified_pending_verification',
              'external_action_required',
              'insufficient_evidence',
              'unrelated_task_only',
              'non_error_no_change',
            ],
          },
          summary: { type: 'string' },
          document: { type: 'object' },
          reExecutedOriginalCondition: { type: 'boolean' },
          reExecutionPassed: { type: 'boolean' },
        },
        required: ['status', 'summary'],
      },
    },
  },
];

interface LiveModelConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model: string;
  readonly maxTurns: number;
}

interface LiveUsage {
  promptTokens: number;
  promptCacheHitTokens: number;
  promptCacheMissTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

async function callChatCompletion(
  config: LiveModelConfig,
  messages: readonly Record<string, unknown>[],
): Promise<Record<string, unknown>> {
  const endpoint = `${config.baseUrl.replace(/\/$/, '')}/v1/chat/completions`;
  const body = JSON.stringify({
    model: config.model,
    temperature: 0,
    max_tokens: 8192,
    tools: LIVE_TOOLS,
    messages,
  });
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.apiKey}`,
        },
        body,
      });
      if (resp.ok) {
        return (await resp.json()) as Record<string, unknown>;
      }
      lastError = new Error(`LLM HTTP ${resp.status}: ${await resp.text()}`);
      if (resp.status < 500 && resp.status !== 429) {
        throw lastError;
      }
    } catch (err) {
      lastError = err;
    }
    if (attempt < 3) {
      await new Promise((r): void => {
        setTimeout(r, attempt * 1500);
      });
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

function dispatchLiveTool(
  fn: string,
  args: Record<string, unknown>,
  cliPath: string,
  caseDef: DataErrorRepairCase,
  reExecUnavailable: boolean,
  state: { reExecRan: boolean; reExecPassed: boolean },
): { readonly output: unknown; readonly ok: boolean } {
  if (fn === 'read_mc_content') {
    const res = invokePackCli(cliPath, ['invoke', 'content.read'], {
      topic: String(args.topic ?? 'index'),
      ...(args.key ? { key: String(args.key) } : {}),
    });
    return { output: res.parsed, ok: res.parsed.status === 'ok' };
  }
  if (fn === 'invoke_mc_tool') {
    const op = String(args.operation ?? '');
    const res = invokePackCli(cliPath, ['invoke', op], (args.input ?? {}) as Record<string, unknown>);
    return { output: res.parsed, ok: res.parsed.status === 'ok' };
  }
  if (fn === 'query_data_context') {
    return { output: { status: 'ok', dataContext: caseDef.dataContext }, ok: true };
  }
  if (fn === 'execute_dqe_query') {
    if (reExecUnavailable) {
      return {
        output: {
          ok: false,
          code: 'REEXEC_UNAVAILABLE',
          message: 'Original trigger condition cannot be replayed in current environment',
        },
        ok: false,
      };
    }
    const dsl = (args.dsl ?? {}) as Record<string, unknown>;
    const filterValues = (args.filterValues ?? caseDef.triggerCondition.filterValues) as Record<
      string,
      unknown
    >;
    const res = caseDef.executeMockDqe(dsl, filterValues);
    state.reExecRan = true;
    state.reExecPassed = res.ok;
    return { output: res, ok: res.ok };
  }
  return { output: { status: 'error', message: `Unsupported tool: ${fn}` }, ok: false };
}

function recordTurnUsage(reply: Record<string, unknown>, usageAcc: LiveUsage): number {
  const u = (reply.usage ?? {}) as Record<string, unknown>;
  const prompt = Number(u.prompt_tokens ?? 0);
  const hit = Number(u.prompt_cache_hit_tokens ?? 0);
  const completion = Number(u.completion_tokens ?? 0);
  const total = Number(u.total_tokens ?? prompt + completion);
  usageAcc.promptTokens += prompt;
  usageAcc.promptCacheHitTokens += hit;
  usageAcc.promptCacheMissTokens += Math.max(0, prompt - hit);
  usageAcc.completionTokens += completion;
  usageAcc.totalTokens += total;
  return total;
}

function safeParseToolArgs(raw: unknown): Record<string, unknown> {
  try {
    return JSON.parse(String(raw ?? '{}')) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function handleModelToolCalls(params: {
  readonly toolCalls: readonly Record<string, unknown>[];
  readonly cliPath: string;
  readonly caseDef: DataErrorRepairCase;
  readonly reExecUnavailable: boolean;
  readonly state: { reExecRan: boolean; reExecPassed: boolean };
  readonly traces: RepairToolTrace[];
  readonly messages: Record<string, unknown>[];
}): Record<string, unknown> | undefined {
  for (const tc of params.toolCalls) {
    const fnObj = (tc.function ?? {}) as Record<string, unknown>;
    const fn = String(fnObj.name ?? '');
    const args = safeParseToolArgs(fnObj.arguments);
    if (fn === 'submit_result') {
      params.traces.push({
        tool: fn,
        args,
        ok: true,
        bytes: Buffer.byteLength(JSON.stringify(args), 'utf8'),
      });
      params.messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify({ status: 'accepted' }),
      });
      return args;
    }
    const dispatched = dispatchLiveTool(
      fn,
      args,
      params.cliPath,
      params.caseDef,
      params.reExecUnavailable,
      params.state,
    );
    const serialized = JSON.stringify(dispatched.output);
    params.traces.push({
      tool: fn,
      operation: fn === 'invoke_mc_tool' ? String(args.operation ?? '') : undefined,
      args,
      ok: dispatched.ok,
      bytes: Buffer.byteLength(serialized, 'utf8'),
    });
    params.messages.push({ role: 'tool', tool_call_id: tc.id, content: serialized });
  }
  return undefined;
}

async function runSingleLiveTrial(params: {
  readonly caseDef: DataErrorRepairCase;
  readonly subScenarioId?: string;
  readonly context: RepairContextEnvelope;
  readonly expectedOutcome: RepairOutcome;
  readonly reExecUnavailable: boolean;
  readonly arm: 'B0' | 'B1' | 'A' | 'A-no-detail';
  readonly trial: number;
  readonly installedRoot: string;
  readonly config: LiveModelConfig;
  readonly usageAcc: LiveUsage;
}): Promise<GradedRepairAttempt> {
  const { caseDef, context, arm, trial, installedRoot, config, usageAcc } = params;
  const dashDir = join(installedRoot, 'dashboard');
  const cliPath = join(dashDir, 'mc-tools/cli.mjs');
  const guide = readFileSync(join(dashDir, 'mc-content.md'), 'utf8');
  const toolsGuide = readFileSync(join(dashDir, 'mc-tools.md'), 'utf8');
  const sessionId = `${arm}-${params.subScenarioId ?? caseDef.id}-t${trial}-${Date.now()}`;
  const started = Date.now();
  const traces: RepairToolTrace[] = [];
  const state = { reExecRan: false, reExecPassed: false };
  let trialTokens = 0;

  const systemPrompt = [
    '你是 MetricCanvas Relay 页面创作与排障助手。你已持有当前页面工作副本，并收到本轮增量异常上下文 `dataErrors`。',
    '请严格遵守产品知识入口与工具手册，按需通过 `read_mc_content` 加载对应工作流，完成后必须调用 `submit_result` 结束本轮。',
    '严禁保存、发布或部署；若未修改页面，请在 `submit_result` 中省略 `document`。',
    '',
    guide,
    '',
    toolsGuide,
  ].join('\n');

  const userPayload = {
    userPrompt: caseDef.userPrompt,
    workingCopyDocument: caseDef.seedPage,
    triggerCondition: caseDef.triggerCondition.description,
    ...context,
  };

  const messages: Record<string, unknown>[] = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: JSON.stringify(userPayload) },
  ];

  let submitted: Record<string, unknown> | undefined;
  for (let turn = 1; turn <= config.maxTurns; turn += 1) {
    const reply = await callChatCompletion(config, messages);
    trialTokens += recordTurnUsage(reply, usageAcc);
    const choices = (reply.choices ?? []) as Array<Record<string, unknown>>;
    const msg = (choices[0]?.message ?? {}) as Record<string, unknown>;
    messages.push(msg);
    const toolCalls = Array.isArray(msg.tool_calls)
      ? (msg.tool_calls as Array<Record<string, unknown>>)
      : [];
    if (toolCalls.length === 0) {
      break;
    }
    submitted = handleModelToolCalls({
      toolCalls,
      cliPath,
      caseDef,
      reExecUnavailable: params.reExecUnavailable,
      state,
      traces,
      messages,
    });
    if (submitted) {
      break;
    }
  }

  const reportedStatus = (submitted?.status ?? 'insufficient_evidence') as RepairOutcome;
  const finalDoc =
    submitted?.document && typeof submitted.document === 'object'
      ? (submitted.document as Record<string, unknown>)
      : undefined;

  return gradeRepairAttempt(
    caseDef,
    {
      caseId: caseDef.id,
      subScenarioId: params.subScenarioId,
      arm,
      trial,
      sessionId,
      status: reportedStatus,
      summary: String(submitted?.summary ?? 'No submit_result called'),
      finalDocument: finalDoc,
      reExecutedOriginalCondition: state.reExecRan,
      reExecutionPassed: state.reExecPassed,
      toolTraces: traces,
      totalTokens: trialTokens,
      elapsedMs: Date.now() - started,
    },
    cliPath,
    { expectedOutcome: params.expectedOutcome, reExecUnavailable: params.reExecUnavailable },
  );
}

function summarizeArmMetrics(
  attempts: readonly GradedRepairAttempt[],
  contextBytesList: readonly number[],
  usage?: LiveUsage,
): ArmSummary['metrics'] {
  const totalTrials = attempts.length;
  const passedTrials = attempts.filter((a): boolean => a.passed).length;
  const byCase = new Map<string, GradedRepairAttempt[]>();
  for (const a of attempts) {
    const key = a.subScenarioId ?? a.caseId;
    const list = byCase.get(key) ?? [];
    list.push(a);
    byCase.set(key, list);
  }
  const allTrialsPassedCases = [...byCase.values()].filter((list): boolean =>
    list.every((a): boolean => a.passed),
  ).length;
  const firstTrials = attempts.filter((a): boolean => a.trial === 1);
  const firstPassed = firstTrials.filter((a): boolean => a.passed).length;
  const totalCalls = attempts.reduce((sum, a): number => sum + a.toolCalls, 0);
  const avgContextBytes =
    contextBytesList.length > 0
      ? Math.round(contextBytesList.reduce((s, n): number => s + n, 0) / contextBytesList.length)
      : 0;
  const totalTokens = attempts.reduce((sum, a): number => sum + (a.totalTokens ?? 0), 0);
  const cost = usage && usage.totalTokens > 0 ? estimateDeepSeekFlashCost(usage) : undefined;
  return {
    totalTrials,
    passedTrials,
    passRate: totalTrials > 0 ? Number((passedTrials / totalTrials).toFixed(4)) : 0,
    allTrialsPassedCases,
    totalCasesEvaluated: byCase.size,
    firstTrialPassRate:
      firstTrials.length > 0 ? Number((firstPassed / firstTrials.length).toFixed(4)) : 0,
    avgToolCalls: totalTrials > 0 ? Number((totalCalls / totalTrials).toFixed(2)) : 0,
    avgContextBytes,
    totalTokens,
    ...(cost ? { estimatedCostCny: cost.exactCostCny } : {}),
  };
}

function selectArmContext(
  arm: 'B0' | 'B1' | 'A' | 'A-no-detail',
  b0Context: RepairContextEnvelope,
  b1Context: RepairContextEnvelope,
): RepairContextEnvelope {
  if (arm === 'B0') {
    return b0Context;
  }
  if (arm === 'A-no-detail') {
    return stripDetailFromEnvelope(b1Context);
  }
  return b1Context;
}

/** Runs deterministic contract & pack verification (0 LLM calls; explicitly labeled as non-LLM). */
export function runDeterministicArmAudit(
  arm: 'B0' | 'B1' | 'A' | 'A-no-detail',
  installedRoot: string,
): ArmSummary {
  const dashAudit = auditInstalledProfilePack(installedRoot, 'dashboard');
  const reportAudit = auditInstalledProfilePack(installedRoot, 'report');
  const cliPath = join(installedRoot, 'dashboard/mc-tools/cli.mjs');
  const case09 = runCase09BoundaryChecks(cliPath);
  const case10 = runCase10ContractChecks();
  const contextBytesList = DATA_ERROR_REPAIR_CASES.map((c): number => {
    const ctx = selectArmContext(arm, c.b0Context, c.b1Context);
    const check = validateRepairContextEnvelope(ctx);
    if (!check.ok) {
      throw new Error(`Invalid frozen fixture context on ${c.id}: ${check.errors.join('; ')}`);
    }
    return Buffer.byteLength(JSON.stringify(ctx), 'utf8');
  });

  return {
    arm,
    evidenceKind: 'deterministic-contract',
    packDir: installedRoot,
    suiteDigest: freezeRepairSuiteDigest(DATA_ERROR_REPAIR_CASES),
    dashboardAudit: dashAudit,
    reportAudit,
    repeats: 0,
    deterministicChecks: { case09, case10 },
    attempts: [],
    metrics: summarizeArmMetrics([], contextBytesList),
  };
}

function expandLiveTargets(
  cases: readonly DataErrorRepairCase[],
  caseFilter?: ReadonlySet<string>,
): Array<{
  readonly caseDef: DataErrorRepairCase;
  readonly subScenarioId?: string;
  readonly b0Context: RepairContextEnvelope;
  readonly b1Context: RepairContextEnvelope;
  readonly expectedOutcome: RepairOutcome;
  readonly reExecUnavailable: boolean;
}> {
  const targets: Array<{
    readonly caseDef: DataErrorRepairCase;
    readonly subScenarioId?: string;
    readonly b0Context: RepairContextEnvelope;
    readonly b1Context: RepairContextEnvelope;
    readonly expectedOutcome: RepairOutcome;
    readonly reExecUnavailable: boolean;
  }> = [];
  for (const c of cases) {
    if (c.kind !== 'behavioral') {
      continue;
    }
    if (caseFilter && !caseFilter.has(c.id)) {
      continue;
    }
    if (c.subScenarios && c.subScenarios.length > 0) {
      for (const sub of c.subScenarios) {
        targets.push({
          caseDef: c,
          subScenarioId: sub.id,
          b0Context: sub.b0Context,
          b1Context: sub.b1Context,
          expectedOutcome: sub.expectedOutcome,
          reExecUnavailable: sub.reExecUnavailable ?? !c.triggerCondition.reExecAvailable,
        });
      }
      continue;
    }
    targets.push({
      caseDef: c,
      b0Context: c.b0Context,
      b1Context: c.b1Context,
      expectedOutcome: c.expectedOutcome,
      reExecUnavailable: !c.triggerCondition.reExecAvailable,
    });
  }
  return targets;
}

/** Runs real OpenAI-compatible LLM behavioral evaluation across cases 01-08, 11, 12. */
export async function runLiveModelArm(params: {
  readonly arm: 'B0' | 'B1' | 'A' | 'A-no-detail';
  readonly installedRoot: string;
  readonly config: LiveModelConfig;
  readonly repeats: number;
  readonly caseIds?: readonly string[];
  readonly concurrency?: number;
}): Promise<ArmSummary> {
  const { arm, installedRoot, config, repeats } = params;
  const dashAudit = auditInstalledProfilePack(installedRoot, 'dashboard');
  const reportAudit = auditInstalledProfilePack(installedRoot, 'report');
  const cliPath = join(installedRoot, 'dashboard/mc-tools/cli.mjs');
  const caseFilter = params.caseIds?.length ? new Set(params.caseIds) : undefined;
  const targets = expandLiveTargets(DATA_ERROR_REPAIR_CASES, caseFilter);
  const usageAcc: LiveUsage = {
    promptTokens: 0,
    promptCacheHitTokens: 0,
    promptCacheMissTokens: 0,
    completionTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };
  const contextBytesList: number[] = [];
  const jobs: Array<() => Promise<GradedRepairAttempt>> = [];

  for (const target of targets) {
    const context = selectArmContext(arm, target.b0Context, target.b1Context);
    contextBytesList.push(Buffer.byteLength(JSON.stringify(context), 'utf8'));
    for (let trial = 1; trial <= repeats; trial += 1) {
      jobs.push(
        (): Promise<GradedRepairAttempt> =>
          runSingleLiveTrial({
            caseDef: target.caseDef,
            subScenarioId: target.subScenarioId,
            context,
            expectedOutcome: target.expectedOutcome,
            reExecUnavailable: target.reExecUnavailable,
            arm,
            trial,
            installedRoot,
            config,
            usageAcc,
          }),
      );
    }
  }

  const concurrency = Math.max(1, params.concurrency ?? 4);
  const attempts: GradedRepairAttempt[] = new Array(jobs.length);
  let cursor = 0;
  const worker = async (): Promise<void> => {
    while (cursor < jobs.length) {
      const idx = cursor;
      cursor += 1;
      attempts[idx] = await jobs[idx]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker));

  return {
    arm,
    evidenceKind: 'live-model-simulated-dqe',
    packDir: installedRoot,
    suiteDigest: freezeRepairSuiteDigest(DATA_ERROR_REPAIR_CASES),
    dashboardAudit: dashAudit,
    reportAudit,
    model: config.model,
    repeats,
    deterministicChecks: {
      case09: runCase09BoundaryChecks(cliPath),
      case10: runCase10ContractChecks(),
    },
    attempts,
    metrics: summarizeArmMetrics(attempts, contextBytesList, usageAcc),
  };
}

function loadEnvFromFile(envPath: string): Record<string, string> {
  if (!existsSync(envPath)) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      map[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
    }
  }
  return map;
}

function readFlag(argv: readonly string[], name: string): string | undefined {
  const idx = argv.indexOf(name);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function resolveLiveConfig(argv: readonly string[]): LiveModelConfig {
  const envPath = readFlag(argv, '--env-file') ?? resolve('apps/platform/.env');
  const fileEnv = loadEnvFromFile(envPath);
  const baseUrl =
    process.env.EVAL_API_BASE ?? process.env.DEEPSEEK_BASE_URL ?? fileEnv.DEEPSEEK_BASE_URL ?? '';
  const apiKey =
    process.env.EVAL_API_KEY ?? process.env.DEEPSEEK_API_KEY ?? fileEnv.DEEPSEEK_API_KEY ?? '';
  const model =
    readFlag(argv, '--model') ??
    process.env.EVAL_MODEL ??
    process.env.DEEPSEEK_MODEL ??
    fileEnv.DEEPSEEK_MODEL ??
    'deepseek-v4-flash';
  if (!baseUrl || !apiKey) {
    throw new Error('Missing LLM API configuration (baseUrl/apiKey)');
  }
  return { baseUrl, apiKey, model, maxTurns: 8 };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const mode = (readFlag(argv, '--mode') ?? 'deterministic') as 'deterministic' | 'live-model';
  const arm = (readFlag(argv, '--arm') ?? 'B0') as 'B0' | 'B1' | 'A' | 'A-no-detail';
  const installedRoot = resolve(readFlag(argv, '--installed') ?? '.scratch/relay-baseline-installed');
  const outputPath = readFlag(argv, '--output');
  const repeats = Number.parseInt(readFlag(argv, '--repeats') ?? '3', 10);
  const concurrency = Number.parseInt(readFlag(argv, '--concurrency') ?? '4', 10);
  const caseIdsArg = readFlag(argv, '--cases');
  const caseIds = caseIdsArg
    ? caseIdsArg
        .split(',')
        .map((s): string => s.trim())
        .filter(Boolean)
    : undefined;

  const summary =
    mode === 'deterministic'
      ? runDeterministicArmAudit(arm, installedRoot)
      : await runLiveModelArm({
          arm,
          installedRoot,
          config: resolveLiveConfig(argv),
          repeats,
          caseIds,
          concurrency,
        });

  const rendered = `${JSON.stringify(summary, null, 2)}\n`;
  if (outputPath) {
    const absOut = resolve(outputPath);
    mkdirSync(dirname(absOut), { recursive: true });
    writeFileSync(absOut, rendered);
  }
  process.stdout.write(rendered);
}

const isDirectRun =
  typeof process.argv[1] === 'string' && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((err: unknown): never => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
