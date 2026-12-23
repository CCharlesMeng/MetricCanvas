/**
 * Deterministic authoring intent verification (`intentCheck` for `page.lint`).
 * Checks required component counts, forbidden component types, and unbound scaffold
 * placeholder slots without adding any fields to the PageDocument schema.
 */
import { walkDocumentComponents } from '../../../packages/page/src/components/component-walk';
import type { TableLintFinding } from '../../../packages/page/src/lint/table-linter';

export interface RequiredComponentExpectation {
  type: string;
  minCount?: number;
}

export interface PageIntentCheck {
  requiredTypes?: readonly RequiredComponentExpectation[];
  forbiddenTypes?: readonly string[];
  pendingSlots?: readonly string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function collectComponentInventory(document: Record<string, unknown>): {
  counts: Map<string, number>;
  pathsByType: Map<string, string[]>;
} {
  const counts = new Map<string, number>();
  const pathsByType = new Map<string, string[]>();
  walkDocumentComponents(document, (component, path): void => {
    if (typeof component.type !== 'string') {
      return;
    }
    counts.set(component.type, (counts.get(component.type) ?? 0) + 1);
    const list = pathsByType.get(component.type) ?? [];
    list.push(path);
    pathsByType.set(component.type, list);
  });
  return { counts, pathsByType };
}

function isUnboundPlaceholderSource(sourceEntry: unknown): boolean {
  if (!isRecord(sourceEntry) || !isRecord(sourceEntry.fields)) {
    return false;
  }
  return Object.values(sourceEntry.fields).some(
    (field): boolean =>
      isRecord(field) && typeof field.queryField === 'string' && field.queryField.startsWith('__PENDING_'),
  );
}

function checkMissingComponents(
  requiredTypes: readonly RequiredComponentExpectation[],
  counts: ReadonlyMap<string, number>,
  warnings: TableLintFinding[],
): void {
  for (const req of requiredTypes) {
    if (!req || typeof req.type !== 'string' || !req.type.trim()) {
      continue;
    }
    const minCount = typeof req.minCount === 'number' && req.minCount >= 1 ? req.minCount : 1;
    const actual = counts.get(req.type) ?? 0;
    if (actual >= minCount) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'INTENT_MISSING_COMPONENT',
      path: '/sections',
      message: `意图清单要求至少 ${minCount} 个 "${req.type}" 组件，但当前页面仅包含 ${actual} 个。`,
      fixOptions: [
        `补充缺失的 "${req.type}" 组件（可通过 page.scaffold 或定向新增分区/组件落盘），勿用其他组件替代`,
      ],
    });
  }
}

function checkForbiddenComponents(
  forbiddenTypes: readonly string[],
  pathsByType: ReadonlyMap<string, string[]>,
  warnings: TableLintFinding[],
): void {
  for (const forbidden of forbiddenTypes) {
    if (typeof forbidden !== 'string' || !forbidden.trim()) {
      continue;
    }
    for (const path of pathsByType.get(forbidden) ?? []) {
      warnings.push({
        severity: 'warning',
        code: 'INTENT_FORBIDDEN_COMPONENT',
        path: `${path}/type`,
        message: `意图清单禁止出现 "${forbidden}" 组件，请移除该残留或误建组件。`,
        fixOptions: [`删除 ${path} 或替换为意图清单允许的组件类型`],
      });
    }
  }
}

function checkPendingSlots(
  pendingSlots: readonly string[],
  document: Record<string, unknown>,
  warnings: TableLintFinding[],
): void {
  const dataSources = isRecord(document.dataSources) ? document.dataSources : {};
  for (const slotId of pendingSlots) {
    if (typeof slotId !== 'string' || !slotId.trim()) {
      continue;
    }
    if (!Object.hasOwn(dataSources, slotId)) {
      continue;
    }
    if (!isUnboundPlaceholderSource(dataSources[slotId])) {
      continue;
    }
    warnings.push({
      severity: 'warning',
      code: 'INTENT_PENDING_SLOT_UNBOUND',
      path: `/dataSources/${slotId}`,
      message: `骨架占位数据源 "${slotId}" 尚未替换为真实 DQE 查询，交付前必须完成接数绑定。`,
      fixOptions: [
        `使用 dataSource.build 生成真实数据源后，通过 page.bind({ sourceMap: { "${slotId}": "<realSourceId>" } }) 替换占位槽`,
      ],
    });
  }
}

export function lintPageIntent(
  document: Record<string, unknown>,
  intentCheck: PageIntentCheck,
): TableLintFinding[] {
  const warnings: TableLintFinding[] = [];
  const { counts, pathsByType } = collectComponentInventory(document);
  if (Array.isArray(intentCheck.requiredTypes)) {
    checkMissingComponents(intentCheck.requiredTypes, counts, warnings);
  }
  if (Array.isArray(intentCheck.forbiddenTypes)) {
    checkForbiddenComponents(intentCheck.forbiddenTypes, pathsByType, warnings);
  }
  if (Array.isArray(intentCheck.pendingSlots)) {
    checkPendingSlots(intentCheck.pendingSlots, document, warnings);
  }
  return warnings;
}
