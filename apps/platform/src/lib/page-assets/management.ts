import type { AssetRef, MutationOutcome, PageAssets, PageRevision } from './contract';
import {
  createIndexedAuthoringStorage,
  type AuthoringStorage,
  type StorageScope,
  type StoredRecord,
} from '../workbench/session/authoring-storage';
import { createCanvasAuthoringDraft } from '../workbench/editing/document-edit';
import type { DurableAuthoringState } from '../workbench/session/authoring-sync';
import { MISSING_RUNTIME_CONFIG_MESSAGE, readPageAssetsRuntimeConfig } from '../runtime-config';

export interface ActionRecord {
  status: 'sending' | 'confirmed' | 'rejected' | 'unknown';
  action: 'restore' | 'remove';
  version?: number;
}

// 回退后版本号可能重置，工作副本应以本次确认的修订为基线。
function restoredDraftState(
  scope: StorageScope,
  asset: AssetRef,
  revision: PageRevision,
): DurableAuthoringState {
  const restored = createCanvasAuthoringDraft({ ...revision.document });
  if (!restored.ok) {
    throw Error(restored.message);
  }
  return {
    format: 3,
    localDirty: false,
    scope,
    base: { ...asset, revisionId: revision.revisionId },
    draft: restored.draft,
    queue: [],
    confirmed: revision,
  };
}

function hasPendingWork(draft: StoredRecord<DurableAuthoringState> | null): boolean {
  return Boolean(draft?.value.localDirty || draft?.value.queue.length);
}

function hasUnconfirmedAction(previous: StoredRecord<ActionRecord> | null): boolean {
  return Boolean(previous && ['sending', 'unknown'].includes(previous.value.status));
}

interface AssetManagement {
  restore: (asset: AssetRef, draftVersion: number) => Promise<MutationOutcome<PageRevision>>;
  remove: (asset: AssetRef) => Promise<MutationOutcome<void>>;
}

type ActionPreparation =
  | { scope: StorageScope; actionScope: StorageScope }
  | Extract<MutationOutcome<never>, { status: 'rejected' }>;

function missingConfigOutcome(): Extract<MutationOutcome<never>, { status: 'rejected' }> {
  return { status: 'rejected', code: 'CONFIG_UNAVAILABLE', message: MISSING_RUNTIME_CONFIG_MESSAGE };
}

/** Persist before restore writes; removal executes directly and clears local records on confirmation. */
export function createAssetManagement(
  assets: PageAssets,
  records: AuthoringStorage<ActionRecord> = createIndexedAuthoringStorage(),
  drafts: AuthoringStorage<DurableAuthoringState> = createIndexedAuthoringStorage(),
  readConfig = readPageAssetsRuntimeConfig,
  checkWork?: (asset: AssetRef) => boolean,
): AssetManagement {
  let busy = false;

  function resolveScopes(asset: AssetRef): ActionPreparation {
    if (busy) {
      return { status: 'rejected', code: 'BUSY', message: '当前操作尚未结束。' };
    }
    const config = readConfig();
    if (!config) {
      return missingConfigOutcome();
    }
    const scope = {
      serviceTarget: JSON.stringify([config.pageMetadataBaseUrl, config.dqeEndpoint]),
      actorId: config.operatorId?.trim() || 'anonymous',
      workspaceId: config.workspaceId?.trim() || 'default',
      ...asset,
    };
    return { scope, actionScope: { ...scope, channel: 'management' as const } };
  }

  async function cleanupRemovedAsset(scope: StorageScope, actionScope: StorageScope): Promise<void> {
    try {
      await drafts.remove?.(scope);
    } catch {
      // 删除已获服务端确认，本地草稿清理失败不阻断结果返回。
    }
    try {
      await records.remove?.(actionScope);
    } catch {
      // 删除已获服务端确认，管理记录清理失败不阻断结果返回。
    }
  }

  async function runRestore(
    asset: AssetRef,
    draftVersion: number,
  ): Promise<MutationOutcome<PageRevision>> {
    const preparation = resolveScopes(asset);
    if ('status' in preparation) {
      return preparation;
    }
    if (checkWork && !checkWork(asset)) {
      return {
        status: 'rejected',
        code: 'UNSYNCHRONIZED',
        message: '此页面仍有未保存或未决工作，请先在工作台处理。',
      };
    }
    const { scope, actionScope } = preparation;
    busy = true;
    try {
      const legacy = await drafts.read({
        actorId: scope.actorId,
        workspaceId: scope.workspaceId,
        pageId: scope.pageId,
      });
      if (legacy?.value.queue.length) {
        return {
          status: 'rejected',
          code: 'UNSYNCHRONIZED',
          message: '存在旧版未决工作，请先人工核实。',
        };
      }
      const draft = await drafts.read(scope);
      if (hasPendingWork(draft)) {
        return {
          status: 'rejected',
          code: 'UNSYNCHRONIZED',
          message: '此页面仍有未同步工作，请先在工作台处理。',
        };
      }
      const previous = await records.read(actionScope);
      if (hasUnconfirmedAction(previous)) {
        return { status: 'unknown', message: '上次管理操作结果未确认，已停止再次写入。' };
      }
      const next = await records.write(actionScope, previous?.version ?? 0, {
        status: 'sending',
        action: 'restore',
        version: draftVersion,
      });
      let outcome: MutationOutcome<PageRevision>;
      try {
        outcome = await assets.restore({ asset, draftVersion });
      } catch {
        outcome = { status: 'unknown', message: '操作结果未确认，未重发。' };
      }
      if (outcome.status === 'confirmed') {
        const restored = restoredDraftState(scope, asset, outcome.value);
        await drafts.write(scope, draft?.version ?? 0, restored);
      }
      await records.write(actionScope, next, {
        status: outcome.status,
        action: 'restore',
        version: draftVersion,
      });
      return outcome;
    } catch {
      return { status: 'unknown', message: '操作记录未能确认，已停止再次写入，请保留工作并核实。' };
    } finally {
      busy = false;
    }
  }

  async function runRemove(asset: AssetRef): Promise<MutationOutcome<void>> {
    const preparation = resolveScopes(asset);
    if ('status' in preparation) {
      return preparation;
    }
    const { scope, actionScope } = preparation;
    busy = true;
    try {
      let outcome: MutationOutcome<void>;
      try {
        outcome = await assets.remove(asset);
      } catch {
        outcome = { status: 'unknown', message: '删除结果未确认，请刷新页面目录核实后可重试。' };
      }
      if (outcome.status === 'confirmed') {
        await cleanupRemovedAsset(scope, actionScope);
      }
      return outcome;
    } finally {
      busy = false;
    }
  }

  return {
    restore: (asset: AssetRef, draftVersion: number): Promise<MutationOutcome<PageRevision>> =>
      runRestore(asset, draftVersion),
    remove: (asset: AssetRef): Promise<MutationOutcome<void>> => runRemove(asset),
  };
}
