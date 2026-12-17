import { readFileSync } from 'node:fs';
import { type Attempt, check, type Evaluation, evaluate, type Plan, type Status } from './evidence';
import { requireValue } from './require-value';
import { type CaseEvalResult, type PackEvalSummary, scoreCaseOutput, summarizePackResults } from './score';
import type { ScriptedPackReport } from './scripted-runner';

interface PlatformRun {
  id: string;
  status: Status;
  repeat?: number;
  runs?: PlatformRun[];
  seconds?: number;
  toolCalls?: number;
  totalTokens?: number;
  failureTags?: string[];
  dimensionChecks?: Record<string, { passed: boolean }>;
}
interface Platform {
  model: string;
  cases: PlatformRun[];
  requestedCases?: string[];
  repeats: number;
  evidenceKind: string;
  eddScorecard: unknown;
}
interface Arm {
  arm: string;
  details: Array<{
    caseId: string;
    finalPassed: boolean;
    elapsedMs: number;
    toolCalls: number;
    totalTokens: number | null;
    repairRounds: number;
  }>;
}
interface Mini {
  driver: string;
  armA: Arm;
  armB: Arm;
}
interface Relay {
  runId: string;
  model: string;
  packs: PackEvalSummary[];
  plan?: Plan;
}
function platformRun(r: PlatformRun): Attempt {
  const trial = r.repeat ?? 1;
  const runId = `${r.id}/${trial}`;
  const status =
    r.status === 'pass' || r.status === 'blocked' || r.status === 'not-run' ? r.status : 'fail';
  const checks = [check('platform', 'stability', { status, evidence: `${runId}/status` })];
  const dims = {
    analysisAndInsights: 'analysis',
    visualizationPresentation: 'visual',
    stabilityRobustness: 'stability',
  } as const;
  for (const [key, dim] of Object.entries(dims)) {
    checks.push(
      check(key, dim, r.dimensionChecks?.[key]?.passed, `${runId}/dimensionChecks/${key}`),
    );
  }
  // A successful main-flow check need not even require a document (e.g. clarification).
  checks.push(check('interaction', 'visual', undefined));
  return {
    caseId: r.id,
    trial,
    runId,
    sessionId: runId,
    checks,
    seconds: r.seconds,
    calls: r.toolCalls,
    tokens: r.totalTokens,
    reason: r.failureTags?.join(','),
  };
}

function miniArm(arm: Arm, driver: string, batchId: string): ReturnType<typeof evaluate> {
  const runs = arm.details.map((r): Attempt => ({
    caseId: r.caseId,
    trial: 1,
    runId: r.caseId,
    sessionId: r.caseId,
    seconds: r.elapsedMs / 1000,
    calls: r.toolCalls,
    tokens: r.totalTokens,
    repairs: r.repairRounds,
    checks: [
      check('template-validation', 'visual', r.finalPassed, 'details.finalPassed'),
      check('business', 'analysis', undefined),
    ],
  }));
  return evaluate(
    {
      batchId: `${batchId}/${arm.arm}`,
      source: 'mini-relay',
      model: driver,
      caseIds: runs.map((r): string => r.caseId),
      repeats: 1,
    },
    runs,
  );
}

interface RawTrial {
  raw: Parameters<typeof scoreCaseOutput>[0];
  trial: number;
  runtime?: import('./evidence').Observation;
  ratings?: import('./evidence').Rating[];
}
interface FrozenOutputs {
  format: 'dashboard-outputs/1';
  plan: Plan;
  attempts: RawTrial[];
}

export function replay(
  input: Platform | Mini | Relay | ScriptedPackReport[] | FrozenOutputs,
  batchId: string,
): Array<Evaluation & { legacyScorecard?: unknown }> {
  if ('attempts' in input) {
    if (input.format !== 'dashboard-outputs/1') {
      throw new Error('Unsupported replay format');
    }
    const samples = input.attempts.map(({ raw, trial, runtime, ratings }): CaseEvalResult & {
      trial: number;
      runtime?: import('./evidence').Observation;
      ratings?: import('./evidence').Rating[];
    } => ({
      ...scoreCaseOutput(raw),
      trial,
      runtime,
      ratings,
    }));
    const { plan: frozenPlan } = input;
    return [
      requireValue(
        'frozen outputs evaluation',
        summarizePackResults(frozenPlan.batchId, batchId, samples, frozenPlan.releaseId, frozenPlan)
          .evaluation,
      ),
    ];
  }
  if (Array.isArray(input)) {
    return input.map((p): ReturnType<typeof evaluate> =>
      evaluate(
        {
          source: 'pack-probe',
          model: 'script',
          releaseId: p.releaseId,
          batchId: `${batchId}/${p.packLabel}`,
          caseIds: p.probes.map((c): string => c.name),
          repeats: 1,
        },
        p.probes.map((c): Attempt => ({
          runId: c.name,
          sessionId: c.name,
          trial: 1,
          caseId: c.name,
          checks: [
            check('probe', 'stability', c.passed, c.name),
            check('business', 'analysis', undefined),
          ],
        })),
      ),
    );
  }
  if ('armA' in input) {
    return [input.armA, input.armB].map((a): ReturnType<typeof miniArm> => miniArm(a, input.driver, batchId));
  }
  if ('packs' in input) {
    return input.packs.map((p): Evaluation => {
      const packPlan: Plan = {
        batchId: `${input.runId}/${p.packLabel}`,
        source: 'relay',
        model: input.model,
        caseIds: p.cases.map((c): string => c.caseId),
        repeats: 1,
        ...input.plan,
        releaseId: p.releaseId,
      };
      if (input.plan?.releaseId && input.plan.releaseId !== p.releaseId) {
        throw new Error('Release mismatch');
      }
      return requireValue(
        'pack evaluation',
        summarizePackResults(p.packLabel, p.packPath, p.cases, p.releaseId, packPlan).evaluation,
      );
    });
  }
  if (!input.cases || !input.eddScorecard) {
    throw new Error('Need original attempts, not aggregate scores');
  }
  const runs = input.cases.flatMap((c): PlatformRun[] => c.runs ?? [c]).map(platformRun);
  const plan = {
    source: input.evidenceKind,
    model: input.model,
    caseIds: input.requestedCases ?? input.cases.map((c): string => c.id),
    repeats: input.repeats,
    batchId,
  };
  return [{ ...evaluate(plan, runs), legacyScorecard: input.eddScorecard }];
}

export function replayFile(path: string, gate: boolean): void {
  const reports = replay(JSON.parse(readFileSync(path, 'utf8')), path);
  let exitCode: 0 | 1 | 2;
  if (reports.some((r): boolean => r.exitCode === 1)) {
    exitCode = 1;
  } else if (!reports.length || reports.some((r): boolean => r.exitCode === 2)) {
    exitCode = 2;
  } else {
    exitCode = 0;
  }
  process.stdout.write(`${JSON.stringify({ exitCode, reports }, null, 2)}\n`);
  if (gate) {
    process.exitCode = exitCode;
  }
}
