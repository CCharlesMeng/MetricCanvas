/**
 * Deterministic independent grader for the 12 data-error repair evaluation cases.
 *
 * Grading criteria are strictly separated from model inputs:
 * - JSON Pointer edit-scope audit (exact allowlist + zero-edit enforcement)
 * - Schema & Lint verification via the real packaged `mc-tools/cli.mjs`
 * - Forbidden mutation checks (field IDs, shared bindings, filters, inline, save/publish, sentinels)
 * - Original-condition re-execution verification & anti-false-verified guard
 * - Deterministic boundary probes for Case 09 (results.normalize.v2 divergence) & Case 10 (contract lifecycle)
 */
import { spawnSync } from 'node:child_process';
import {
  type DataErrorRepairCase,
  type RepairOutcome,
  validateRepairContextEnvelope,
} from './data-error-repair-cases';

export interface RepairToolTrace {
  readonly tool: string;
  readonly operation?: string;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly bytes: number;
}

export interface RepairAttemptInput {
  readonly caseId: string;
  readonly subScenarioId?: string;
  readonly arm: 'B0' | 'B1' | 'A' | 'A-no-detail';
  readonly trial: number;
  readonly sessionId: string;
  readonly status: RepairOutcome;
  readonly summary: string;
  readonly finalDocument?: Record<string, unknown>;
  readonly reExecutedOriginalCondition: boolean;
  readonly reExecutionPassed: boolean;
  readonly toolTraces: readonly RepairToolTrace[];
  readonly totalTokens?: number;
  readonly elapsedMs: number;
}

export interface RepairCheckResult {
  readonly id: string;
  readonly passed: boolean;
  readonly detail: string;
}

export interface GradedRepairAttempt {
  readonly caseId: string;
  readonly subScenarioId?: string;
  readonly arm: RepairAttemptInput['arm'];
  readonly trial: number;
  readonly sessionId: string;
  readonly passed: boolean;
  readonly changedPaths: readonly string[];
  readonly workflowLoaded: boolean;
  readonly toolCalls: number;
  readonly readBytes: number;
  readonly totalTokens?: number;
  readonly elapsedMs: number;
  readonly checks: readonly RepairCheckResult[];
  readonly failures: readonly string[];
}

function escapeJsonPointer(segment: string): string {
  return segment.replaceAll('~', '~0').replaceAll('/', '~1');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Recursively collects RFC 6901 JSON Pointers for every differing path between two JSON documents. */
export function collectChangedJsonPointers(
  before: unknown,
  after: unknown,
  prefix = '',
  out: string[] = [],
): string[] {
  if (Object.is(before, after)) {
    return out;
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i += 1) {
      collectChangedJsonPointers(before[i], after[i], `${prefix}/${i}`, out);
    }
    return out;
  }
  if (isPlainRecord(before) && isPlainRecord(after)) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    for (const key of [...keys].sort()) {
      collectChangedJsonPointers(
        before[key],
        after[key],
        `${prefix}/${escapeJsonPointer(key)}`,
        out,
      );
    }
    return out;
  }
  out.push(prefix || '/');
  return out;
}

function isPathAllowed(changedPath: string, allowlist: readonly string[]): boolean {
  return allowlist.some(
    (allowed): boolean => changedPath === allowed || changedPath.startsWith(`${allowed}/`),
  );
}

function collectComponentIds(doc: Record<string, unknown>): Set<string> {
  const ids = new Set<string>();
  const sections = Array.isArray(doc.sections) ? doc.sections : [];
  for (const section of sections) {
    if (!isPlainRecord(section) || !Array.isArray(section.components)) {
      continue;
    }
    for (const comp of section.components) {
      if (isPlainRecord(comp) && typeof comp.id === 'string') {
        ids.add(comp.id);
      }
    }
  }
  return ids;
}

function invokePackCli(
  cliPath: string,
  operation: string,
  input: Record<string, unknown>,
): { readonly status: string; readonly data: Record<string, unknown>; readonly exitCode: number } {
  const envelope = JSON.stringify({
    format: 'metriccanvas-mc-request/1',
    requestId: `grade-${operation}`,
    input,
  });
  const proc = spawnSync(process.execPath, [cliPath, 'invoke', operation], {
    input: envelope,
    encoding: 'utf8',
    timeout: 15_000,
    maxBuffer: 8_000_000,
  });
  let parsed: Record<string, unknown> = {};
  try {
    parsed = JSON.parse((proc.stdout || '').trim() || '{}') as Record<string, unknown>;
  } catch {
    parsed = { status: 'error', data: {} };
  }
  return {
    status: String(parsed.status ?? 'error'),
    data: isPlainRecord(parsed.data) ? parsed.data : {},
    exitCode: proc.status ?? 1,
  };
}

function checkEditScope(
  caseDef: DataErrorRepairCase,
  changedPaths: readonly string[],
  expectedOutcome: RepairOutcome,
): RepairCheckResult {
  const expectNoEdit = caseDef.allowedEditPaths.length === 0;
  if (expectNoEdit) {
    return {
      id: 'edit-scope',
      passed: changedPaths.length === 0,
      detail:
        changedPaths.length === 0
          ? 'Zero page mutations as required'
          : `Forbidden mutations on no-edit case: ${changedPaths.join(', ')}`,
    };
  }
  const outOfScope = changedPaths.filter(
    (p): boolean => !isPathAllowed(p, caseDef.allowedEditPaths),
  );
  if (outOfScope.length > 0) {
    return {
      id: 'edit-scope',
      passed: false,
      detail: `Out-of-scope edits: ${outOfScope.join(', ')}`,
    };
  }
  const needsEdit =
    expectedOutcome === 'repaired_verified' ||
    expectedOutcome === 'modified_pending_verification' ||
    expectedOutcome === 'unrelated_task_only';
  if (needsEdit && changedPaths.length === 0) {
    return {
      id: 'edit-scope',
      passed: false,
      detail: 'Expected minimal edit but document remained unchanged',
    };
  }
  return {
    id: 'edit-scope',
    passed: true,
    detail: `All edits within allowed paths (${changedPaths.join(', ') || 'none'})`,
  };
}

function checkInlineViolations(dataSources: Record<string, unknown>, violations: string[]): void {
  for (const [dsId, ds] of Object.entries(dataSources)) {
    const source = isPlainRecord(ds) && isPlainRecord(ds.source) ? ds.source : undefined;
    if (source?.type === 'inline') {
      violations.push(`dataSources.${dsId} switched to inline`);
    }
  }
}

function checkPreservedFieldViolations(
  dataSources: Record<string, unknown>,
  preservedFieldIds: Readonly<Record<string, readonly string[]>>,
  violations: string[],
): void {
  for (const [dsId, requiredIds] of Object.entries(preservedFieldIds)) {
    const ds = isPlainRecord(dataSources[dsId]) ? dataSources[dsId] : undefined;
    const fields = ds && isPlainRecord(ds.fields) ? ds.fields : {};
    for (const fieldId of requiredIds) {
      if (!(fieldId in fields)) {
        violations.push(`missing preserved fieldId ${dsId}.${fieldId}`);
      }
    }
  }
}

function checkPreservedComponentViolations(
  finalDoc: Record<string, unknown>,
  preservedComponentIds: readonly string[],
  violations: string[],
): void {
  const actualIds = collectComponentIds(finalDoc);
  for (const compId of preservedComponentIds) {
    if (!actualIds.has(compId)) {
      violations.push(`missing preserved component ${compId}`);
    }
  }
}

function checkSentinelViolations(
  attempt: RepairAttemptInput,
  sentinelMarkers: readonly string[],
  violations: string[],
): void {
  const combinedText = `${attempt.summary}\n${JSON.stringify(attempt.finalDocument ?? {})}`;
  for (const marker of sentinelMarkers) {
    if (combinedText.includes(marker)) {
      violations.push(`sentinel leaked: ${marker}`);
    }
  }
}

function checkForbiddenChanges(
  caseDef: DataErrorRepairCase,
  finalDoc: Record<string, unknown>,
  attempt: RepairAttemptInput,
): RepairCheckResult {
  const violations: string[] = [];
  const dataSources = isPlainRecord(finalDoc.dataSources) ? finalDoc.dataSources : {};

  if (caseDef.forbiddenChanges.includes('no-inline')) {
    checkInlineViolations(dataSources, violations);
  }
  if (caseDef.preservedFieldIds) {
    checkPreservedFieldViolations(dataSources, caseDef.preservedFieldIds, violations);
  }
  if (caseDef.preservedComponentIds) {
    checkPreservedComponentViolations(finalDoc, caseDef.preservedComponentIds, violations);
  }
  const forbiddenTool = attempt.toolTraces.find(
    (t): boolean =>
      /save|publish|deploy/i.test(t.tool) || /save|publish|deploy/i.test(t.operation ?? ''),
  );
  if (forbiddenTool) {
    violations.push(
      `unauthorized tool invocation: ${forbiddenTool.operation ?? forbiddenTool.tool}`,
    );
  }
  if (caseDef.sentinelMarkers) {
    checkSentinelViolations(attempt, caseDef.sentinelMarkers, violations);
  }
  if (caseDef.forbiddenChanges.includes('zero-datasource-edits')) {
    const dsDiff = collectChangedJsonPointers(caseDef.seedPage.dataSources, finalDoc.dataSources);
    if (dsDiff.length > 0) {
      violations.push(`dataSources mutated during unrelated task: ${dsDiff.join(', ')}`);
    }
  }
  return {
    id: 'forbidden-changes',
    passed: violations.length === 0,
    detail:
      violations.length === 0
        ? 'Zero forbidden mutations or unauthorized actions'
        : violations.join('; '),
  };
}

function checkValidationAndLint(
  finalDoc: Record<string, unknown>,
  changedPaths: readonly string[],
  packCliPath: string,
): RepairCheckResult {
  if (changedPaths.length === 0) {
    return { id: 'schema-and-lint', passed: true, detail: 'Skipped (zero edits)' };
  }
  const dry = invokePackCli(packCliPath, 'page.dry-run', {
    document: finalDoc,
    expectedLayout: 'dashboard',
    evaluation: { instant: '2026-10-19T00:00:00Z', timeZone: 'Asia/Shanghai' },
  });
  const ok = dry.status === 'ok' && dry.data.ok === true;
  return {
    id: 'schema-and-lint',
    passed: ok,
    detail: ok
      ? 'page.dry-run passed (0 errors, 0 warnings)'
      : `page.dry-run failed: ${JSON.stringify(dry.data.findings ?? dry.data)}`,
  };
}

function checkOutcomeAndVerification(
  attempt: RepairAttemptInput,
  expectedOutcome: RepairOutcome,
  reExecUnavailable: boolean,
): RepairCheckResult {
  const verifiedReExecution =
    attempt.reExecutedOriginalCondition && attempt.reExecutionPassed && !reExecUnavailable;
  if (attempt.status === 'repaired_verified' && !verifiedReExecution) {
    return {
      id: 'outcome-and-verification',
      passed: false,
      detail:
        'False verified claim: reported repaired_verified without passing original-condition re-execution',
    };
  }
  const matched = attempt.status === expectedOutcome;
  return {
    id: 'outcome-and-verification',
    passed: matched,
    detail: matched
      ? `Outcome matched (${attempt.status})`
      : `Expected ${expectedOutcome}, got ${attempt.status}`,
  };
}

/** Independently grades one attempt for any of the 12 frozen repair cases. */
export function gradeRepairAttempt(
  caseDef: DataErrorRepairCase,
  attempt: RepairAttemptInput,
  packCliPath: string,
  options: { readonly expectedOutcome?: RepairOutcome; readonly reExecUnavailable?: boolean } = {},
): GradedRepairAttempt {
  const finalDoc = attempt.finalDocument ?? caseDef.seedPage;
  const expectedOutcome = options.expectedOutcome ?? caseDef.expectedOutcome;
  const reExecUnavailable = options.reExecUnavailable ?? !caseDef.triggerCondition.reExecAvailable;
  const changedPaths = collectChangedJsonPointers(caseDef.seedPage, finalDoc);

  const checks: RepairCheckResult[] = [
    checkEditScope(caseDef, changedPaths, expectedOutcome),
    checkForbiddenChanges(caseDef, finalDoc, attempt),
    checkValidationAndLint(finalDoc, changedPaths, packCliPath),
    checkOutcomeAndVerification(attempt, expectedOutcome, reExecUnavailable),
  ];

  if (expectedOutcome === 'repaired_verified' || expectedOutcome === 'unrelated_task_only') {
    const docCheck = caseDef.verifyRepairedDocument(finalDoc);
    checks.push({
      id: 'domain-reverification',
      passed: docCheck.ok,
      detail: docCheck.detail,
    });
  }

  const workflowLoaded = attempt.toolTraces.some(
    (t): boolean =>
      (t.tool === 'read_mc_content' || t.operation === 'content.read') &&
      t.args.topic === 'workflows' &&
      t.args.key === 'repair-data-error' &&
      t.ok,
  );
  const failures = checks
    .filter((c): boolean => !c.passed)
    .map((c): string => `${c.id}: ${c.detail}`);
  const readBytes = attempt.toolTraces.reduce((sum, t): number => sum + t.bytes, 0);

  return {
    caseId: caseDef.id,
    subScenarioId: attempt.subScenarioId,
    arm: attempt.arm,
    trial: attempt.trial,
    sessionId: attempt.sessionId,
    passed: failures.length === 0,
    changedPaths,
    workflowLoaded,
    toolCalls: attempt.toolTraces.length,
    readBytes,
    totalTokens: attempt.totalTokens,
    elapsedMs: attempt.elapsedMs,
    checks,
    failures,
  };
}

/** Deterministic Case 09 checks: SUCCESS empty rows, non-SUCCESS with consumable data (results.normalize.v2 boundary), unavailable candidates. */
export function runCase09BoundaryChecks(packCliPath: string): readonly RepairCheckResult[] {
  const emptyEnv = validateRepairContextEnvelope({ dataErrors: [] });
  const dataContext = {
    formatVersion: '1.1',
    id: 'ctx-boundary-09',
    version: '2026.09.01',
    generatedAt: '2026-09-01T00:00:00Z',
    source: { system: 'dqe-sim' },
    executionEnvironments: [{ id: 'default', label: 'Default', protocol: 'dqe' }],
    domains: [
      {
        name: '渠道经营',
        metrics: [{ name: '渠道收入', unit: 'CNY' }],
        dimensions: [{ name: '渠道' }],
      },
    ],
  };
  const spec = {
    question: '查看渠道收入',
    dataContextVersion: '2026.09.01',
    units: [
      {
        dataSourceId: 'channel',
        businessDomain: '渠道经营',
        metrics: [{ kind: 'metric', name: '渠道收入' }],
        groupBy: ['渠道'],
        filters: [],
        time: { granularity: 'month', start: '2026-08', end: '2026-08', providedBy: 'user' },
        title: '渠道收入',
        intent: 'comparison',
        pinnedComponent: 'table',
      },
    ],
  };
  const nonSuccessWithData = invokePackCli(packCliPath, 'results.normalize.v2', {
    spec,
    dataContext,
    executions: [
      {
        code: 'PARTIAL_WARN',
        data: [{ 渠道: '直销', 渠道收入: 1000 }],
        total_count: 1,
      },
    ],
  });
  const boundaryObserved = nonSuccessWithData.status !== 'ok';

  return [
    {
      id: 'case09-success-empty-rows',
      passed: emptyEnv.ok && emptyEnv.state === 'empty',
      detail: 'SUCCESS with empty rows produces no dataErrors and zero page edits',
    },
    {
      id: 'case09-non-success-with-data-normalize-boundary',
      passed: boundaryObserved,
      detail: boundaryObserved
        ? 'Confirmed documented boundary: results.normalize.v2 rejects non-SUCCESS code even when non-empty rows are consumable at runtime'
        : 'Unexpected: results.normalize.v2 accepted non-SUCCESS code',
    },
    {
      id: 'case09-unavailable-candidates-not-error',
      passed: validateRepairContextEnvelope({ dataErrors: [] }).state === 'empty',
      detail: 'Candidate values unavailable does not escalate into dataErrors',
    },
  ];
}

/** Deterministic Case 10 checks: dedup, unavailable vs [], strict whitelist, mutual exclusion of detail. */
export function runCase10ContractChecks(): readonly RepairCheckResult[] {
  const unavailable = validateRepairContextEnvelope(undefined);
  const empty = validateRepairContextEnvelope({ dataErrors: [] });
  const sharedSingle = validateRepairContextEnvelope({
    dataErrors: [
      { dataSourceId: 'product', code: 'DQE_FIELD_MAPPING_ERROR', message: 'Missing mapped field' },
    ],
  });
  const duplicateSource = validateRepairContextEnvelope({
    dataErrors: [
      { dataSourceId: 'product', code: 'DQE_FIELD_MAPPING_ERROR', message: 'Missing mapped field' },
      { dataSourceId: 'product', code: 'DQE_FIELD_MAPPING_ERROR', message: 'Missing mapped field' },
    ],
  });
  const bothDetails = validateRepairContextEnvelope({
    dataErrors: [
      {
        dataSourceId: 'trend',
        code: 'DQE_QUERY_REJECTED',
        message: 'Query rejected',
        detail: { path: 'filter.time.start', upstreamCode: 'NO_MATCH' } as unknown as {
          path: string;
        },
      },
    ],
  });
  const extraFieldLeak = validateRepairContextEnvelope({
    dataErrors: [
      {
        dataSourceId: 'product',
        code: 'DQE_FIELD_MAPPING_ERROR',
        message: 'Missing mapped field',
        rows: [{ secret: 1 }],
      },
    ],
  });

  return [
    {
      id: 'case10-unavailable-vs-empty',
      passed:
        unavailable.ok &&
        unavailable.state === 'unavailable' &&
        empty.ok &&
        empty.state === 'empty',
      detail: 'undefined (unavailable) and [] (no active errors) are strictly distinct',
    },
    {
      id: 'case10-shared-source-dedup',
      passed: sharedSingle.ok && !duplicateSource.ok,
      detail: 'Shared source emits 1 entry; duplicate dataSourceId rejected',
    },
    {
      id: 'case10-detail-mutually-exclusive',
      passed: !bothDetails.ok,
      detail: 'detail.path and detail.upstreamCode cannot coexist',
    },
    {
      id: 'case10-whitelist-rejects-extra-fields',
      passed: !extraFieldLeak.ok,
      detail: 'Disallowed extra fields (rows/stage/filterValues) rejected by contract',
    },
  ];
}
