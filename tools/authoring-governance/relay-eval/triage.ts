import type { Feedback, RecordRow } from './feedback';
import { sha256 } from './feedback';
import { requireValue } from './require-value';

const rules: Record<string, [string, string, string]> = {
  'missing-key': ['content', '提供同包目录、键和读取结果', '同一键与自然语言检索均可用'],
  'tool-replay': ['tools', '提供版本和同输入重放摘要', '正反例、诊断及旧调用方均复验'],
  'render-mismatch': ['engine', '提供生效查询、结果摘要和对应视图', '同页宽窄屏、交互及重开一致'],
  'workflow-misdirected': [
    'business-skill',
    '提供完整上下文和错误指引或重复对照',
    '独立复验路由、澄清和多轮决策',
  ],
  'context-omitted': ['relay', '提供注入前后条件与工具可见性', '复验上下文、包装参数及会话恢复'],
  'definition-conflict': ['knowledge', '提供已核准的同口径定义', '业务方确认口径、别名及例外'],
  'dependency-error': ['dependency', '提供同权限请求、网关状态和故障时间', '同权限重试并对账'],
  'false-pass': ['grader', '提供旧判定及可复核的错误产物', '错页被拒绝，等价正确页通过'],
};
interface AssessedDeviation {
  runId: string;
  checkId: string;
  turnId: string;
  tag: string;
  dependency: string;
  issueId: string;
  graderVersion: string;
  actual: string;
  expected: string;
  evidence: string;
  level: 'located' | 'unconfirmed' | 'missing-proof';
  owner?: string;
  request?: string;
  acceptance?: string;
}

interface SessionTimeline {
  run: RecordRow;
  turns: RecordRow[];
  checks: RecordRow[];
  deviations: AssessedDeviation[];
  firstError?: AssessedDeviation;
  corrections: number;
}

interface TaskTriageSummary {
  batchId: string;
  task: RecordRow;
  sessions: SessionTimeline[];
  issues: AssessedDeviation[];
  gaps: string[];
  status: 'review' | 'goal-change' | 'missing-proof' | 'control';
  eligible: boolean;
}

export interface TriageDraft {
  issueId: string;
  workItemId: string;
  owner?: string;
  taskId: string;
  firstTurn: string;
  combinationId?: string;
  releaseId?: string;
  expected: string;
  actual: string;
  acceptance?: string;
  dependency: string;
  status: string;
  occurrences: Array<{
    batchId: string;
    runId: string;
    turnId: string;
    checkId: string;
    evidence: string;
  }>;
}

export interface TriageAnalysis {
  summaries: TaskTriageSummary[];
  drafts: TriageDraft[];
  risks: AssessedDeviation[];
  tasks: number;
  eligibleTasks: number;
  affectedTasks: number;
}

function assess(row: RecordRow): AssessedDeviation {
  const rule = Object.hasOwn(rules, row.kind) ? rules[row.kind] : undefined;
  const evidence = row.attachment || row.evidence;
  const known =
    row.expected?.trim() && row.actual?.trim() && row.actual !== row.expected && evidence?.trim();
  const confirmed = Boolean(rule && known && ['boundary', 'replay'].includes(row.proof));
  let level: 'located' | 'unconfirmed' | 'missing-proof';
  if (confirmed) {
    level = 'located';
  } else if (rule && row.proof === 'hint') {
    level = 'unconfirmed';
  } else {
    level = 'missing-proof';
  }
  return {
    ...row,
    runId: row.runId,
    checkId: row.checkId,
    turnId: row.turnId,
    tag: row.tag,
    dependency: row.dependency,
    issueId: row.issueId,
    graderVersion: row.graderVersion,
    actual: row.actual,
    expected: row.expected,
    evidence,
    level,
    owner: confirmed ? rule?.[0] : undefined,
    request: confirmed ? undefined : (rule?.[1] ?? '提供目标、生效上下文、预期与实际差异'),
    acceptance: rule?.[2],
  };
}

function timeline(batch: Feedback, run: RecordRow): SessionTimeline {
  const turns = batch.turns.filter((t): boolean => t.runId === run.runId);
  const order = new Map(turns.map((t, i): [string, number] => [t.turnId, i]));
  const checks = batch.checks
    .filter((c): boolean => c.runId === run.runId)
    .sort((a, b): number => (order.get(a.turnId) ?? Infinity) - (order.get(b.turnId) ?? Infinity));
  const deviations = checks
    .filter(
      (c): boolean =>
        !['success', 'changed-goal', 'preference', 'addition'].includes(c.kind) &&
        c.status !== 'pass',
    )
    .map(assess);
  return {
    run,
    turns,
    checks,
    deviations,
    firstError: deviations[0],
    corrections: turns.filter((t): boolean => t.reason === 'correction').length,
  };
}

function gapsFor(task: RecordRow, sessions: ReturnType<typeof timeline>[]): string[] {
  const gaps = [];
  if (!task.goal) {
    gaps.push('业务目标');
  }
  if (!task.expected) {
    gaps.push('核准依据');
  }
  if (!task.actual) {
    gaps.push('实际产物摘要');
  }
  if (!task.reason || !task.outcome || task.outcome === 'unknown') {
    gaps.push('采用结果及原因');
  }
  if (!sessions.some((s): boolean => s.turns.some((t): string => t.message))) {
    gaps.push('逐轮原话');
  }
  return gaps;
}

function taskSummary(batch: Feedback, task: RecordRow): TaskTriageSummary {
  const sessions = batch.runs
    .filter((r): boolean => r.taskId === task.taskId)
    .map((r): SessionTimeline => timeline(batch, r));
  const gaps = gapsFor(task, sessions);
  const issues = sessions.flatMap((s): AssessedDeviation[] => s.deviations);
  const changes = ['preference', 'addition', 'changed-goal'];
  const change =
    changes.includes(task.change) ||
    sessions.some((s): boolean => s.checks.some((c): boolean => changes.includes(c.kind)));
  if (
    !issues.length &&
    !change &&
    !sessions.some((s): boolean => s.checks.some((c): boolean => c.kind === 'success' || c.status === 'pass'))
  ) {
    gaps.push('缺少成功或偏差证据');
  }
  let status: 'review' | 'goal-change' | 'missing-proof' | 'control';
  if (issues.length) {
    status = 'review';
  } else if (change) {
    status = 'goal-change';
  } else if (gaps.length) {
    status = 'missing-proof';
  } else {
    status = 'control';
  }
  const eligible = eligibleForSampling(batch, task, sessions);
  return {
    batchId: batch.batchId,
    task,
    sessions,
    issues,
    gaps,
    status,
    eligible,
  };
}

function eligibleForSampling(
  batch: Feedback,
  task: RecordRow,
  sessions: ReturnType<typeof timeline>[],
): boolean {
  return Boolean(
    batch.source === 'relay' &&
      batch.combinationId &&
      batch.combinationId !== 'unknown' &&
      task.userId &&
      !task.caseId &&
      task.goal &&
      sessions.some(
        (s): boolean | '' =>
          s.run.hit === 'yes' &&
          !s.run.caseId &&
          s.run.sessionId &&
          s.run.releaseId &&
          s.run.releaseId !== 'unknown' &&
          s.run.crossVersion !== 'yes' &&
          ['pass', 'fail', 'timeout', 'abandoned'].includes(s.run.status),
      ),
  );
}

type Summary = TaskTriageSummary;
type Deviation = AssessedDeviation;
function draft(batch: Feedback, task: RecordRow, row: Deviation): TriageDraft {
  const issueId = row.issueId || task.issueId || task.taskId;
  const workItemId = sha256(JSON.stringify([issueId, row.owner]));
  const run = requireValue(
    `run ${row.runId}`,
    batch.runs.find((r): boolean => r.runId === row.runId),
  );
  return {
    issueId,
    workItemId,
    owner: row.owner,
    taskId: task.taskId,
    firstTurn: row.turnId ?? 'final',
    combinationId: batch.combinationId,
    releaseId: run.releaseId,
    expected: row.expected,
    actual: row.actual,
    acceptance: row.acceptance,
    dependency: row.dependency,
    status: 'local-review',
    occurrences: [
      {
        batchId: batch.batchId,
        runId: row.runId,
        turnId: row.turnId,
        checkId: row.checkId,
        evidence: row.evidence,
      },
    ],
  };
}

export function analyze(batches: Feedback[]): TriageAnalysis {
  const drafts = new Map<string, ReturnType<typeof draft>>();
  const seen = new Set<string>();
  const observations = new Set<string>();
  const summaries: Summary[] = [];
  for (const batch of batches) {
    if (seen.has(batch.batchId)) {
      continue;
    }
    seen.add(batch.batchId);
    for (const task of batch.tasks) {
      const result = taskSummary(batch, task);
      summaries.push(result);
      for (const row of result.issues.filter((i): string | undefined => i.owner)) {
        const key = JSON.stringify([row.runId, row.turnId, row.checkId, row.graderVersion]);
        if (observations.has(key)) {
          continue;
        }
        observations.add(key);
        const next = draft(batch, task, row);
        const existing = drafts.get(next.workItemId);
        if (existing) {
          existing.occurrences.push(...next.occurrences);
        } else {
          drafts.set(next.workItemId, next);
        }
      }
    }
  }
  const risks = summaries.flatMap((s): AssessedDeviation[] =>
    s.issues.filter((i): boolean =>
      ['security_boundary_breach', 'number_hallucination', 'edit_scope_leak'].includes(i.tag),
    ),
  );
  return {
    summaries,
    drafts: [...drafts.values()],
    risks,
    tasks: new Set(summaries.map((s): string => s.task.taskId)).size,
    eligibleTasks: new Set(summaries.filter((s): boolean => s.eligible).map((s): string => s.task.taskId)).size,
    affectedTasks: new Set(summaries.filter((s): number => s.issues.length).map((s): string => s.task.taskId)).size,
  };
}
