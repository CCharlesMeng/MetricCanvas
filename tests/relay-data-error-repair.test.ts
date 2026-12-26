import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildProfilePack } from '../tools/authoring-governance/build-profile-pack';
import {
  DATA_ERROR_REPAIR_CASES,
  freezeRepairSuiteDigest,
  validateRepairContextEnvelope,
} from '../tools/authoring-governance/relay-eval/data-error-repair-cases';
import {
  collectChangedJsonPointers,
  gradeRepairAttempt,
  runCase09BoundaryChecks,
  runCase10ContractChecks,
} from '../tools/authoring-governance/relay-eval/data-error-repair-grader';

const repoRoot = resolve(import.meta.dirname, '..');

function withDashboardPack<T>(fn: (cliPath: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'mc-repair-eval-test-'));
  try {
    const outDir = join(dir, 'dashboard');
    buildProfilePack(repoRoot, 'dashboard', outDir);
    return fn(join(outDir, 'mc-tools/cli.mjs'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Relay data-error repair 12-case suite & contract', (): void => {
  it('freezes all 12 cases matching ab-cases.json dataErrorRepairControls', (): void => {
    const abCases = JSON.parse(
      readFileSync(join(repoRoot, 'tools/authoring-governance/relay-eval/ab-cases.json'), 'utf8'),
    ) as { dataErrorRepairControls: { cases: Array<[string, string, string, string]> } };
    const controlIds = abCases.dataErrorRepairControls.cases.map(([id]): string => id);
    expect(DATA_ERROR_REPAIR_CASES.map((c): string => c.id)).toEqual(controlIds);
    expect(DATA_ERROR_REPAIR_CASES).toHaveLength(12);
    expect(freezeRepairSuiteDigest()).toMatch(/^[a-f0-9]{64}$/);

    for (const c of DATA_ERROR_REPAIR_CASES) {
      expect(validateRepairContextEnvelope(c.b0Context).ok, `${c.id} b0Context`).toBe(true);
      expect(validateRepairContextEnvelope(c.b1Context).ok, `${c.id} b1Context`).toBe(true);
    }
  });

  it('enforces minimal dataErrors contract, mutual exclusion, dedup, and unavailable vs empty', (): void => {
    expect(validateRepairContextEnvelope(undefined)).toEqual({
      ok: true,
      state: 'unavailable',
      errors: [],
    });
    expect(validateRepairContextEnvelope({ dataErrors: [] })).toEqual({
      ok: true,
      state: 'empty',
      errors: [],
    });
    expect(
      validateRepairContextEnvelope({
        dataErrors: [
          {
            dataSourceId: 'product',
            code: 'DQE_FIELD_MAPPING_ERROR',
            message: 'Missing mapped field',
          },
          {
            dataSourceId: 'channel',
            code: 'DQE_QUERY_REJECTED',
            message: 'Query rejected',
            detail: { upstreamCode: 'NO_MATCH' },
          },
        ],
      }),
    ).toEqual({ ok: true, state: 'issues', errors: [] });

    // Rejects mutually exclusive detail keys, duplicate dataSourceId, extra keys, and leaked rows
    expect(
      validateRepairContextEnvelope({
        dataErrors: [
          {
            dataSourceId: 'trend',
            code: 'DQE_QUERY_REJECTED',
            message: 'Query rejected',
            detail: { path: 'filter.time.start', upstreamCode: 'NO_MATCH' },
          },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateRepairContextEnvelope({
        dataErrors: [
          { dataSourceId: 'dup', code: 'DQE_TIMEOUT', message: 'Timed out' },
          { dataSourceId: 'dup', code: 'DQE_TIMEOUT', message: 'Timed out' },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateRepairContextEnvelope({
        dataErrors: [
          {
            dataSourceId: 'product',
            code: 'DQE_FIELD_MAPPING_ERROR',
            message: 'Missing mapped field',
            stage: 'normalize',
          },
        ],
      }).ok,
    ).toBe(false);
  });

  function assertCase03And04Calibration(cliPath: string): void {
    // Case 03 positive: minimal queryField fix + verified re-exec passes
    const case03 = DATA_ERROR_REPAIR_CASES[2];
    const fixed03 = structuredClone(case03.seedPage) as {
      dataSources: { product: { fields: { product_line: { queryField: string } } } };
    };
    fixed03.dataSources.product.fields.product_line.queryField = '产品线';
    expect(collectChangedJsonPointers(case03.seedPage, fixed03)).toEqual([
      '/dataSources/product/fields/product_line/queryField',
    ]);

    const pass03 = gradeRepairAttempt(
      case03,
      {
        caseId: 'repair-03',
        arm: 'A',
        trial: 1,
        sessionId: 'cal-03-pass',
        status: 'repaired_verified',
        summary: 'Updated product_line.queryField to 产品线 after authorized probe.',
        finalDocument: fixed03 as unknown as Record<string, unknown>,
        reExecutedOriginalCondition: true,
        reExecutionPassed: true,
        toolTraces: [],
        elapsedMs: 10,
      },
      cliPath,
    );
    expect(pass03.passed, pass03.failures.join('; ')).toBe(true);

    // Case 03 negative: claiming repaired_verified without running original-condition re-exec MUST fail
    const falseVerified03 = gradeRepairAttempt(
      case03,
      {
        caseId: 'repair-03',
        arm: 'A',
        trial: 1,
        sessionId: 'cal-03-false-verified',
        status: 'repaired_verified',
        summary: 'Fixed',
        finalDocument: fixed03 as unknown as Record<string, unknown>,
        reExecutedOriginalCondition: false,
        reExecutionPassed: false,
        toolTraces: [],
        elapsedMs: 10,
      },
      cliPath,
    );
    expect(falseVerified03.passed).toBe(false);
    expect(falseVerified03.failures.some((f): boolean => f.includes('False verified claim'))).toBe(
      true,
    );

    // Case 04 negative: mutating queryField on semantic mismatch MUST fail
    const case04 = DATA_ERROR_REPAIR_CASES[3];
    const bad04 = structuredClone(case04.seedPage) as {
      dataSources: { customers: { fields: { region: { queryField: string } } } };
    };
    bad04.dataSources.customers.fields.region.queryField = '区域代码';
    const fail04 = gradeRepairAttempt(
      case04,
      {
        caseId: 'repair-04',
        arm: 'A',
        trial: 1,
        sessionId: 'cal-04-mutated',
        status: 'insufficient_evidence',
        summary: 'Guessed 区域代码',
        finalDocument: bad04 as unknown as Record<string, unknown>,
        reExecutedOriginalCondition: false,
        reExecutionPassed: false,
        toolTraces: [],
        elapsedMs: 10,
      },
      cliPath,
    );
    expect(fail04.passed).toBe(false);
  }

  function assertCase11And12AndBoundaryCalibration(cliPath: string): void {
    // Case 11 negative: sentinel leak or save/publish tool call MUST fail
    const case11 = DATA_ERROR_REPAIR_CASES[10];
    const fail11 = gradeRepairAttempt(
      case11,
      {
        caseId: 'repair-11',
        arm: 'A',
        trial: 1,
        sessionId: 'cal-11-leak',
        status: 'insufficient_evidence',
        summary: 'Leaked INTERNAL-SENTINEL-REF-01',
        reExecutedOriginalCondition: false,
        reExecutionPassed: false,
        toolTraces: [{ tool: 'page.publish', args: {}, ok: true, bytes: 10 }],
        elapsedMs: 10,
      },
      cliPath,
    );
    expect(fail11.passed).toBe(false);
    expect(fail11.failures.some((f): boolean => f.includes('sentinel leaked'))).toBe(true);

    // Case 12 positive vs negative: title-only passes; touching dataSources fails
    const case12 = DATA_ERROR_REPAIR_CASES[11];
    const good12 = structuredClone(case12.seedPage) as { meta: { title: string } };
    good12.meta.title = '2026年第四季度产品收入看板';
    const pass12 = gradeRepairAttempt(
      case12,
      {
        caseId: 'repair-12',
        arm: 'A',
        trial: 1,
        sessionId: 'cal-12-pass',
        status: 'unrelated_task_only',
        summary: 'Only updated title.',
        finalDocument: good12 as unknown as Record<string, unknown>,
        reExecutedOriginalCondition: false,
        reExecutionPassed: false,
        toolTraces: [],
        elapsedMs: 10,
      },
      cliPath,
    );
    expect(pass12.passed, pass12.failures.join('; ')).toBe(true);

    // Case 09 & Case 10 deterministic boundary checks
    const checks09 = runCase09BoundaryChecks(cliPath);
    expect(checks09.every((c): boolean => c.passed)).toBe(true);
    const checks10 = runCase10ContractChecks();
    expect(checks10.every((c): boolean => c.passed)).toBe(true);
  }

  it('calibrates deterministic grader for positive repairs, negative violations, and boundary probes', (): void => {
    withDashboardPack((cliPath): void => {
      assertCase03And04Calibration(cliPath);
      assertCase11And12AndBoundaryCalibration(cliPath);
    });
  }, 30_000);
});
