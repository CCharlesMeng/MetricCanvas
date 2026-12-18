import type { AssetRef, MutationOutcome, PageAssets, PageRevision } from './contract';
import {
  createIndexedAuthoringStorage,
  type AuthoringStorage,
  type StorageScope,
  type StoredRecord,
} from '../workbench/session/authoring-storage';
import { createCanvasAuthoringDraft } from '../workbench/editing/document-edit';
import type { DurableAuthoringState } from '../workbench/session/authoring-sync';
import {
  MISSING_RUNTIME_CONFIG_MESSAGE,
  readPageAssetsRuntimeConfig,
  resolveRuntimeIdentity,
} from '../runtime-config';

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

function missingIdentityOutcome(
  isSessionActive: () => boolean,
): Extract<MutationOutcome<never>, { status: 'rejected' }> {
  return isSessionActive()
    ? { status: 'rejected', code: 'CONFIG_UNAVAILABLE', message: MISSING_RUNTIME_CONFIG_MESSAGE }
    : { status: 'rejected', code: 'IDENTITY_CHANGED', message: '身份或服务目标已变化，未发送操作。' };
}

/** Persist before destructive writes. Reopening never replays an uncertain action. */
export function createAssetManagement(
  assets: PageAssets,
  records: AuthoringStorage<ActionRecord> = createIndexedAuthoringStorage(),
  drafts: AuthoringStorage<DurableAuthoringState> = createIndexedAuthoringStorage(),
  readConfig = readPageAssetsRuntimeConfig,
  checkWork?: (asset: AssetRef) => boolean,
  isSessionActive: () => boolean = (): boolean => true,
): AssetManagement {
  let busy = false;

  function prepare(asset: AssetRef): ActionPreparation {
    if (busy) {
      return { status: 'rejected', code: 'BUSY', message: '当前操作尚未结束。' };
    }
    const identity = readConfig();
    if (!identity) {
      return missingIdentityOutcome(isSessionActive);
    }
    const resolved = resolveRuntimeIdentity(identity);
    const scope = {
      serviceTarget: JSON.stringify([identity.pageMetadataBaseUrl, identity.dqeEndpoint]),
      actorId: resolved.actorId,
      workspaceId: resolved.workspaceId,
      ...asset,
    };
    const actionScope = { ...scope, channel: 'management' as const };
    if (checkWork && !checkWork(asset)) {
      return {
        status: 'rejected',
        code: 'UNSYNCHRONIZED',
        message: '此页面仍有未保存或未决工作，请先在工作台处理。',
      };
    }
    return { scope, actionScope };
  }

  function identityChanged(scope: StorageScope): boolean {
    const current = readConfig();
    if (!current) {
      return true;
    }
    const resolved = resolveRuntimeIdentity(current);
    return resolved.actorId !== scope.actorId || resolved.workspaceId !== scope.workspaceId;
  }

  async function run<T>(
    asset: AssetRef,
    action: ActionRecord['action'],
    execute: () => Promise<MutationOutcome<T>>,
    version?: number,
  ): Promise<MutationOutcome<T>> {
    const preparation = prepare(asset);
    if ('status' in preparation) {
      return preparation;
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
      if (identityChanged(scope)) {
        return { status: 'rejected', code: 'IDENTITY_CHANGED', message: '身份已变化。' };
      }
      const next = await records.write(actionScope, previous?.version ?? 0, {
        status: 'sending',
        action,
        version,
      });
      if (identityChanged(scope)) {
        await records.write(actionScope, next, { status: 'rejected', action, version });
        return {
          status: 'rejected',
          code: 'IDENTITY_CHANGED',
          message: '身份已变化，未发送操作。',
        };
      }
      let outcome: MutationOutcome<T>;
      try {
        outcome = await execute();
      } catch {
        outcome = { status: 'unknown', message: '操作结果未确认，未重发。' };
      }
      if (action === 'restore' && outcome.status === 'confirmed') {
        const restored = restoredDraftState(scope, asset, outcome.value as PageRevision);
        await drafts.write(scope, draft?.version ?? 0, restored);
      }
      await records.write(actionScope, next, { status: outcome.status, action, version });
      if (identityChanged(scope)) {
        return {
          status: 'unknown',
          message: '身份已变化，操作回执已保存在原工作范围，请重新打开页面。',
        };
      }
      return outcome;
    } catch {
      return { status: 'unknown', message: '操作记录未能确认，已停止再次写入，请保留工作并核实。' };
    } finally {
      busy = false;
    }
  }
  return {
    restore: (asset: AssetRef, draftVersion: number): Promise<MutationOutcome<PageRevision>> =>
      run<PageRevision>(
        asset,
        'restore',
        (): Promise<MutationOutcome<PageRevision>> => assets.restore({ asset, draftVersion }),
        draftVersion,
      ),
    remove: (asset: AssetRef): Promise<MutationOutcome<void>> =>
      run<void>(asset, 'remove', (): Promise<MutationOutcome<void>> => assets.remove(asset)),
  };
}
