import type { Page } from '@metriccanvas/page';
import { type FilterDeclaration, filterURLKeys, usesIocRegion } from '@metriccanvas/page/internal';

const EMPTY_FILTER_IDS: ReadonlySet<string> = new Set();

export type FilterSearchTrigger =
  | {
      kind: 'initialize';
      deferredIds: ReadonlySet<string>;
      hasPendingPreparation: boolean;
    }
  | {
      kind: 'system-sync';
      changedIds: ReadonlySet<string>;
      systemAppliedIds: ReadonlySet<string>;
      urlHasChangedKeys: boolean;
    }
  | {
      kind: 'revision-sync';
      systemAppliedIds: ReadonlySet<string>;
    }
  | {
      kind: 'user-commit';
      replaceWhenUnchanged?: boolean;
    };

export interface FilterSearchDecision {
  /** 是否更新会话地址并在语义变化时写回浏览器 URL。 */
  readonly writeURL: boolean;
  /** 地址语义未变化时是否仍强制调用 replaceSearch。 */
  readonly replaceWhenUnchanged: boolean;
  /** 写回 URL 时限定的筛选 ID 集合；undefined 表示同步全部非 preparing 筛选。 */
  readonly urlFilterIds?: ReadonlySet<string>;
  /** 是否派发 filter-change 事件（初始化阶段不派发）。 */
  readonly emitEvent: boolean;
  /** filter-change 事件 search 需要额外合并的筛选 ID 集合（含未写入 URL 的系统补值键）。 */
  readonly eventFilterIds?: ReadonlySet<string>;
}

/**
 * 统一的筛选地址写回与 filter-change 事件纯决策策略。
 * 区分初始化、系统补值、仅修订号刷新与用户提交四类触发源。
 */
export function decideFilterSearch(trigger: FilterSearchTrigger): FilterSearchDecision {
  switch (trigger.kind) {
    case 'initialize': {
      const canWriteDeferred = trigger.deferredIds.size > 0 && !trigger.hasPendingPreparation;
      return {
        writeURL: canWriteDeferred,
        replaceWhenUnchanged: false,
        urlFilterIds: canWriteDeferred ? trigger.deferredIds : undefined,
        emitEvent: false,
        eventFilterIds: undefined,
      };
    }
    case 'system-sync': {
      const eventFilterIds = trigger.systemAppliedIds.size
        ? new Set([...trigger.changedIds, ...trigger.systemAppliedIds])
        : undefined;
      return {
        writeURL: trigger.urlHasChangedKeys,
        replaceWhenUnchanged: false,
        urlFilterIds: trigger.changedIds,
        emitEvent: true,
        eventFilterIds,
      };
    }
    case 'revision-sync':
      return {
        writeURL: true,
        replaceWhenUnchanged: false,
        urlFilterIds: EMPTY_FILTER_IDS,
        emitEvent: true,
        eventFilterIds: trigger.systemAppliedIds.size ? trigger.systemAppliedIds : undefined,
      };
    case 'user-commit':
      return {
        writeURL: true,
        replaceWhenUnchanged: trigger.replaceWhenUnchanged ?? false,
        urlFilterIds: undefined,
        emitEvent: true,
        eventFilterIds: undefined,
      };
    default: {
      const exhaustive: never = trigger;
      throw new Error(`Unhandled filter sync trigger: ${String(exhaustive)}`);
    }
  }
}

/** 检查当前查询串中是否已包含指定筛选 ID 对应的任一 URL 参数键。 */
export function urlHasDeclaredFilterKeys(
  page: Page,
  declarations: readonly FilterDeclaration[],
  search: string,
  filterIds: ReadonlySet<string>,
): boolean {
  if (!filterIds.size) {
    return false;
  }
  const params = new URLSearchParams(search);
  const iocRegion = usesIocRegion(page);
  for (const declaration of declarations) {
    if (!filterIds.has(declaration.id)) {
      continue;
    }
    const keys = filterURLKeys(declaration, iocRegion);
    if (Object.values(keys).some((key): boolean => params.has(key))) {
      return true;
    }
  }
  return false;
}
