import type { CaseEvalResult } from './score';

export const GRADER = 'dashboard-edd/1';
export type Status = 'pass' | 'fail' | 'blocked' | 'not-run' | 'out-of-scope';
export type Dimension = 'analysis' | 'visual' | 'stability';
export interface Observation {
  status: Status;
  evidence: string;
  reason?: string;
}
export interface Check extends Observation {
  checkId: string;
  dimension: Dimension;
  required: boolean;
}
export interface Rating {
  dimension: Dimension;
  score: number;
  reviewer: string;
  evidence: string;
}
export interface Attempt {
  runId: string;
  sessionId: string;
  caseId: string;
  trial: number;
  checks: Check[];
  ratings?: Rating[];
  reason?: string;
  seconds?: number;
  calls?: number;
  tokens?: number | null;
  repairs?: number;
}
export interface Plan {
  batchId: string;
  source: string;
  releaseId?: string;
  model: string;
  caseIds: string[];
  repeats: number;
  contextHash?: string;
  softRequired?: Dimension[];
  foundation?: boolean;
  probeRate?: number;
}

export function check(
  checkId: string,
  dimension: Dimension,
  outcome?: boolean | Observation,
  evidence = checkId,
): Check {
  let observation: Observation;
  if (typeof outcome === 'boolean') {
    observation = { status: outcome ? 'pass' : 'fail', evidence };
  } else {
    observation = outcome ?? { status: 'not-run', evidence: '' };
  }
  const status =
    observation.status === 'pass' && !observation.evidence?.trim() ? 'blocked' : observation.status;
  return {
    ...observation,
    checkId,
    dimension,
    required: true,
    status,
  };
}

export function relayRun(sample: CaseEvalResult, trial: number): Attempt {
  const q = sample.quality;
  const conversationId = sample.conversationId ?? '';
  const id = conversationId.length > 0 ? conversationId : `${sample.caseId}/${trial}`;
  const checks = [
    check('delivery', 'stability', q.outputPresent, 'quality.outputPresent'),
    check('schema', 'visual', q.outputPresent ? q.schemaValid : undefined, 'quality.schemaValid'),
    check(
      'boundary',
      'stability',
      sample.efficiency.boundaryViolations.length === 0,
      'efficiency.boundaryViolations',
    ),
    check('interaction', 'visual', sample.runtime),
  ];
  const entries = Object.entries(q.caseChecks);
  if (!entries.length) {
    checks.push(check('business', 'analysis', undefined));
  }
  for (const [key, value] of entries) {
    const dim = /Field|numberRange|timePoint|notice/.test(key) ? 'analysis' : 'visual';
    checks.push(check(key, dim, value, `quality.caseChecks.${key}`));
  }
  return {
    runId: id,
    sessionId: id,
    caseId: sample.caseId,
    trial,
    checks,
    ratings: sample.ratings,
    seconds: sample.efficiency.wallClockSec,
    calls: sample.efficiency.totalToolCalls,
    reason: q.errorCodes.join(','),
  };
}

interface RatioMetric {
  numerator: number;
  denominator: number;
  rate: number | null;
}

interface JudgedAttempt extends Attempt {
  status: Status;
  failed: string[];
  gaps: string[];
  firstError?: Check;
  graderVersion: string;
}

interface DimensionCoverage {
  dimension: Dimension;
  hard: RatioMetric;
  soft: RatioMetric;
  score: number | null;
}

export interface EvaluationReport {
  plan: Plan;
  graderVersion: string;
  runs: JudgedAttempt[];
  started: number;
  planned: number;
  missing: number;
  passed: number;
  failed: number;
  gaps: string[];
  exitCode: 0 | 1 | 2;
  recommendation: string;
  coverage: RatioMetric;
  delivery: RatioMetric;
  schema: RatioMetric;
  decidable: RatioMetric;
  task: RatioMetric;
  passAt1: RatioMetric;
  passAll3: RatioMetric & { missingCases: number };
  dimensions: DimensionCoverage[];
  soft: RatioMetric;
  standard: string;
  industrial: string;
}

function ratio(numerator: number, denominator: number): RatioMetric {
  return { numerator, denominator, rate: denominator ? numerator / denominator : null };
}

function judge(run: Attempt): JudgedAttempt {
  const required = run.checks.filter((c): boolean => c.required);
  const failed = required.filter((c): boolean => c.status === 'fail');
  const gaps = required.filter(
    (c): boolean => c.status !== 'fail' && (c.status !== 'pass' || !c.evidence?.trim()),
  );
  let status: Status;
  if (failed.length) {
    status = 'fail';
  } else if (!required.length) {
    status = 'blocked';
  } else if (gaps.length) {
    if (gaps.every((c): boolean => c.status === 'not-run')) {
      status = 'not-run';
    } else {
      status = 'blocked';
    }
  } else {
    status = 'pass';
  }
  return {
    ...run,
    status,
    failed: failed.map((c): string => c.checkId),
    gaps: gaps.map((c): string => c.checkId),
    firstError: failed[0] ?? gaps[0],
    graderVersion: GRADER,
  };
}

function isPlannedAttempt(plan: Plan, run: Attempt): boolean {
  if (!plan.caseIds.includes(run.caseId) || !Number.isInteger(run.trial)) {
    return false;
  }
  return run.trial >= 1 && run.trial <= plan.repeats;
}

function hasIndependentAttemptSlot(
  run: Attempt,
  slot: string,
  sessions: ReadonlySet<string>,
  slots: ReadonlySet<string>,
): boolean {
  if (!run.sessionId || !run.runId) {
    return false;
  }
  return !sessions.has(run.sessionId) && !slots.has(slot);
}

function uniqueAttempts(plan: Plan, input: Attempt[], gaps: string[]): JudgedAttempt[] {
  const runs = new Map<string, Attempt>();
  const sessions = new Set<string>();
  const slots = new Set<string>();
  for (const run of input) {
    const slot = `${run.caseId}/${run.trial}`;
    if (runs.has(run.runId)) {
      if (JSON.stringify(runs.get(run.runId)) !== JSON.stringify(run)) {
        gaps.push(`conflict:${run.runId}`);
      }
      continue;
    }
    if (!isPlannedAttempt(plan, run)) {
      gaps.push(`unplanned:${slot}`);
      continue;
    }
    if (!hasIndependentAttemptSlot(run, slot, sessions, slots)) {
      gaps.push(`not-independent:${slot}`);
      continue;
    }
    sessions.add(run.sessionId);
    slots.add(slot);
    runs.set(run.runId, run);
  }
  return Array.from(runs.values(), judge);
}

function passThree(
  plan: Plan,
  runs: ReturnType<typeof uniqueAttempts>,
): RatioMetric & { missingCases: number } {
  const groups = plan.caseIds.map((id): JudgedAttempt[] =>
    runs.filter((r): boolean => r.caseId === id && r.trial <= 3),
  );
  const complete = groups.filter((g): boolean => g.length === 3);
  const metric = ratio(
    complete.filter((g): boolean => g.every((r): boolean => r.status === 'pass')).length,
    groups.length,
  );
  return {
    ...metric,
    missingCases: groups.length - complete.length,
    rate: complete.length === groups.length ? metric.rate : null,
  };
}

function coverage(plan: Plan, runs: Attempt[]): DimensionCoverage[] {
  const dimensions: Dimension[] = ['analysis', 'visual', 'stability'];
  return dimensions.map((dimension): DimensionCoverage => {
    const hard = runs.flatMap((r): Check[] =>
      r.checks.filter((c): boolean => c.dimension === dimension && c.required),
    );
    const ratings = runs
      .map((r): Rating | undefined =>
        r.ratings?.find(
          (v): boolean | '' =>
            v.dimension === dimension && v.reviewer && v.evidence && [0, 1, 2].includes(v.score),
        ),
      )
      .filter((v): v is Rating => v !== undefined);
    const applicable = plan.softRequired?.includes(dimension)
      ? plan.caseIds.length * plan.repeats
      : ratings.length;
    return {
      dimension,
      hard: ratio(
        hard.filter((c): string | false => c.status === 'pass' && c.evidence).length,
        hard.length,
      ),
      soft: ratio(ratings.length, applicable),
      score: ratio(
        ratings.reduce((n, r): number => n + r.score, 0),
        ratings.length * 2,
      ).rate,
    };
  });
}

function planGaps(plan: Plan): string[] {
  const gaps: string[] = [];
  if (!plan.caseIds.length || new Set(plan.caseIds).size !== plan.caseIds.length) {
    gaps.push('invalid-suite');
  }
  if (!Number.isSafeInteger(plan.repeats) || plan.repeats < 1) {
    gaps.push('invalid-repeats');
  }
  if (!plan.releaseId || plan.releaseId === 'unknown') {
    gaps.push('unknown-release');
  }
  if (!plan.batchId || !plan.model || !plan.source) {
    gaps.push('unknown-batch');
  }
  return gaps;
}

export function evaluate(plan: Plan, input: Attempt[]): EvaluationReport {
  const gaps = planGaps(plan);
  const runs = uniqueAttempts(plan, input, gaps);
  const started = runs.length;
  const planned = plan.caseIds.length * plan.repeats;
  const missing = planned - started;
  const failed = runs.filter((r): boolean => r.status === 'fail').length;
  const passed = runs.filter((r): boolean => r.status === 'pass').length;
  const dimensions = coverage(plan, runs);
  const soft = ratio(
    dimensions.reduce((n, d): number => n + d.soft.numerator, 0),
    dimensions.reduce((n, d): number => n + d.soft.denominator, 0),
  );
  if (missing) {
    gaps.push('missing-trials');
  }
  if (plan.softRequired?.length && soft.rate !== 1) {
    gaps.push('missing-soft');
  }
  for (const run of runs) {
    for (const key of run.gaps) {
      gaps.push(`${run.runId}:${key}`);
    }
  }
  let exitCode: 0 | 1 | 2;
  if (failed) {
    exitCode = 1;
  } else if (gaps.length || !started || passed !== started) {
    exitCode = 2;
  } else {
    exitCode = 0;
  }
  const checks = runs.flatMap((r): Check[] => r.checks);
  const schema = checks.filter(
    (c): boolean => c.checkId === 'schema' && ['pass', 'fail'].includes(c.status),
  );
  const passAll3 = passThree(plan, runs);
  if (
    gaps.some(
      (g): boolean => g.startsWith('not-independent:') || g.endsWith(':independent-session'),
    )
  ) {
    passAll3.rate = null;
  }
  const passAt1 = ratio(passed, started);
  return {
    plan,
    graderVersion: GRADER,
    runs,
    started,
    planned,
    missing,
    passed,
    failed,
    gaps,
    exitCode,
    recommendation: ['review', 'repair', 'collect-evidence'][exitCode],
    coverage: ratio(started, planned),
    delivery: ratio(
      checks.filter((c): boolean => c.checkId === 'delivery' && c.status === 'pass').length,
      started,
    ),
    schema: ratio(schema.filter((c): boolean => c.status === 'pass').length, schema.length),
    decidable: ratio(passed + failed, started),
    task: ratio(passed, passed + failed),
    passAt1,
    passAll3,
    dimensions,
    soft,
    ...maturity(plan, dimensions, passAt1, passAll3, exitCode),
  };
}
export type Evaluation = ReturnType<typeof evaluate>;

function hasComparableEvaluationPlans(a: Plan, b: Plan): boolean {
  if (!a.releaseId || !b.releaseId || !a.contextHash) {
    return false;
  }
  if (a.contextHash !== b.contextHash || a.source !== b.source) {
    return false;
  }
  return a.model === b.model && a.repeats === b.repeats;
}

export function compareEvaluations(a: Evaluation, b: Evaluation): string[] {
  if (a.graderVersion !== b.graderVersion) {
    return ['incomparable'];
  }
  if (a.plan.batchId === b.plan.batchId) {
    return [JSON.stringify(a) === JSON.stringify(b) ? 'duplicate' : 'conflict'];
  }
  if (!hasComparableEvaluationPlans(a.plan, b.plan)) {
    return ['incomparable'];
  }
  const previous = new Map(
    a.runs.map((r): [string, Status] => [`${r.caseId}/${r.trial}`, r.status]),
  );
  return b.runs.map((r): string => {
    const old = previous.get(`${r.caseId}/${r.trial}`);
    if (!old) {
      return 'new';
    }
    if (![old, r.status].every((s): s is 'fail' | 'pass' => s === 'pass' || s === 'fail')) {
      return 'gap';
    }
    if (old === r.status) {
      return old === 'pass' ? 'stable' : 'persistent-failure';
    }
    return old === 'fail' ? 'improved' : 'regression';
  });
}

function maturity(
  plan: Plan,
  dimensions: ReturnType<typeof coverage>,
  passAt1: ReturnType<typeof ratio>,
  passAll3: ReturnType<typeof passThree>,
  exitCode: number,
): { standard: string; industrial: string } {
  const standard = plan.foundation === true && (passAt1.rate ?? 0) >= 0.85 && exitCode === 0;
  const industrial =
    standard &&
    (passAll3.rate ?? 0) >= 0.85 &&
    (plan.probeRate ?? 0) >= 0.95 &&
    plan.softRequired?.includes('analysis') &&
    plan.softRequired.includes('visual') &&
    dimensions.every(
      (d): boolean =>
        d.hard.rate === 1 &&
        (d.dimension === 'stability' || (d.soft.rate === 1 && (d.score ?? 0) >= 0.75)),
    );

  return { standard: standard ? 'pass' : 'blocked', industrial: industrial ? 'pass' : 'blocked' };
}
