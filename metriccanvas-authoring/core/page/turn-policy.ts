/**
 * 无状态创作轮次策略纯函数（`turn.policy`）：
 * 根据当前档位（`dashboard` | `report`）、意图类型与校验计数确定性地给出
 * 下一动作（`allow` | `repair` | `halt`）、允许算子白名单与推荐文档。
 */

export type TurnPolicyProfile = 'dashboard' | 'report';
export type TurnPolicyIntentKind = 'create' | 'data_edit' | 'style_edit' | 'repair';
export type TurnPolicyAction = 'allow' | 'repair' | 'halt';

export interface TurnPolicyInput {
  profile: TurnPolicyProfile;
  intentKind: TurnPolicyIntentKind;
  stage?: string;
  errorCount?: number;
  warningCount?: number;
  repairRound?: number;
  maxRepairRounds?: number;
}

export interface TurnPolicyReceipt {
  status: 'ok' | 'partial' | 'error';
  data: Record<string, unknown>;
  diagnostics: Array<Record<string, unknown>>;
}

const VALID_PROFILES = new Set<string>(['dashboard', 'report']);
const VALID_INTENTS = new Set<string>(['create', 'data_edit', 'style_edit', 'repair']);
const DEFAULT_MAX_REPAIR_ROUNDS = 3;

const STYLE_EDIT_OPS: Readonly<Record<TurnPolicyProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
  ],
  report: [
    'content.read',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
    'page.edit.v2',
  ],
};

const REPAIR_OPS: Readonly<Record<TurnPolicyProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
    'page.bind',
    'page.rebind',
    'page.upgrade',
    'dataSource.build',
  ],
  report: [
    'content.read',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
    'page.edit.v2',
    'page.bind',
    'page.rebind',
    'page.upgrade',
  ],
};

const CREATE_OPS: Readonly<Record<TurnPolicyProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'page.scaffold',
    'table.scaffold',
    'dataSource.build',
    'query.prepare',
    'results.normalize.v2',
    'page.bind',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
  ],
  report: [
    'content.read',
    'query.prepare',
    'results.normalize.v2',
    'page.compose.v2',
    'page.bind',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
  ],
};

const DATA_EDIT_OPS: Readonly<Record<TurnPolicyProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'dataSource.build',
    'query.prepare',
    'results.normalize.v2',
    'page.scan',
    'page.analyze',
    'page.bind',
    'page.rebind',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
  ],
  report: [
    'content.read',
    'query.prepare',
    'results.normalize.v2',
    'page.scan',
    'page.analyze',
    'page.bind',
    'page.rebind',
    'page.edit.v2',
    'chart.patch',
    'page.normalize',
    'page.lint',
    'page.validate',
    'page.presentation',
    'page.dry-run',
  ],
};

function errorReceipt(path: string, message: string): TurnPolicyReceipt {
  return {
    status: 'error',
    data: {},
    diagnostics: [{ code: 'INVALID_REQUEST', path, message }],
  };
}

function parseNonNegInt(value: unknown, fallback: number): number | null {
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    return null;
  }
  return value;
}

function decideAction(
  errorCount: number,
  warningCount: number,
  repairRound: number,
  maxRepairRounds: number,
): TurnPolicyAction {
  if (errorCount === 0 && warningCount === 0) {
    return 'allow';
  }
  return repairRound < maxRepairRounds ? 'repair' : 'halt';
}

function selectAllowedOperations(
  profile: TurnPolicyProfile,
  intentKind: TurnPolicyIntentKind,
  action: TurnPolicyAction,
): string[] {
  if (action === 'halt') {
    return [];
  }
  if (intentKind === 'style_edit') {
    return [...STYLE_EDIT_OPS[profile]];
  }
  if (intentKind === 'repair' || action === 'repair') {
    return [...REPAIR_OPS[profile]];
  }
  if (intentKind === 'create') {
    return [...CREATE_OPS[profile]];
  }
  return [...DATA_EDIT_OPS[profile]];
}

function selectRecommendedDocs(
  profile: TurnPolicyProfile,
  intentKind: TurnPolicyIntentKind,
  action: TurnPolicyAction,
): string[] {
  if (action === 'halt' || intentKind === 'repair' || action === 'repair') {
    return ['protocols/error-catalog', 'protocols/invariants'];
  }
  if (intentKind === 'style_edit') {
    return [
      'components/barChart',
      'components/lineChart',
      'components/pieChart',
      'specs/formats-and-conditions',
    ];
  }
  if (intentKind === 'create') {
    return [
      profile === 'dashboard' ? 'workflows/create-dashboard' : 'workflows/create-report',
      'patterns/index',
    ];
  }
  return ['specs/data-sources', 'specs/filters-and-params'];
}

function buildReason(
  action: TurnPolicyAction,
  intentKind: TurnPolicyIntentKind,
  errorCount: number,
  warningCount: number,
  repairRound: number,
  maxRepairRounds: number,
): string {
  if (action === 'allow') {
    return `校验与 Lint 均零告警（intent=${intentKind}），允许直接放行或继续当前阶段操作`;
  }
  if (action === 'repair') {
    const remaining = Math.max(0, maxRepairRounds - repairRound);
    return `存在 ${errorCount} 项错误与 ${warningCount} 项告警，进入修复轮次（剩余 ${remaining} 轮）`;
  }
  return `已达到最大修复轮次上限（${repairRound}/${maxRepairRounds}），仍余 ${errorCount} 项错误与 ${warningCount} 项告警，停止自动重试并上报诊断`;
}

export function evaluateTurnPolicy(input: Record<string, unknown>): TurnPolicyReceipt {
  if (typeof input.profile !== 'string' || !VALID_PROFILES.has(input.profile)) {
    return errorReceipt('/profile', 'profile must be "dashboard" or "report"');
  }
  if (typeof input.intentKind !== 'string' || !VALID_INTENTS.has(input.intentKind)) {
    return errorReceipt(
      '/intentKind',
      'intentKind must be one of "create" | "data_edit" | "style_edit" | "repair"',
    );
  }
  if (input.stage !== undefined && typeof input.stage !== 'string') {
    return errorReceipt('/stage', 'stage must be a string');
  }
  const errorCount = parseNonNegInt(input.errorCount, 0);
  if (errorCount === null) {
    return errorReceipt('/errorCount', 'errorCount must be a non-negative integer');
  }
  const warningCount = parseNonNegInt(input.warningCount, 0);
  if (warningCount === null) {
    return errorReceipt('/warningCount', 'warningCount must be a non-negative integer');
  }
  const repairRound = parseNonNegInt(input.repairRound, 0);
  if (repairRound === null) {
    return errorReceipt('/repairRound', 'repairRound must be a non-negative integer');
  }
  const maxRepairRounds = parseNonNegInt(input.maxRepairRounds, DEFAULT_MAX_REPAIR_ROUNDS);
  if (maxRepairRounds === null) {
    return errorReceipt('/maxRepairRounds', 'maxRepairRounds must be a non-negative integer');
  }

  const profile = input.profile as TurnPolicyProfile;
  const intentKind = input.intentKind as TurnPolicyIntentKind;
  const action = decideAction(errorCount, warningCount, repairRound, maxRepairRounds);
  const remainingRepairRounds = Math.max(0, maxRepairRounds - repairRound);

  return {
    status: 'ok',
    data: {
      ok: true,
      profile,
      intentKind,
      ...(input.stage !== undefined ? { stage: input.stage } : {}),
      action,
      allowedOperations: selectAllowedOperations(profile, intentKind, action),
      recommendedDocs: selectRecommendedDocs(profile, intentKind, action),
      remainingRepairRounds,
      reason: buildReason(
        action,
        intentKind,
        errorCount,
        warningCount,
        repairRound,
        maxRepairRounds,
      ),
    },
    diagnostics: [],
  };
}
