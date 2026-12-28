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
  return Boolean(draft?.value.localDirty) || Boolean(draft?.value.queue.length);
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
  return {
    status: 'rejected',
    code: 'CONFIG_UNAVAILABLE',
    message: MISSING_RUNTIME_CONFIG_MESSAGE,
  };
}

class AssetManagementController {
  private busy = false;
  private readonly assets: PageAssets;
  private readonly records: AuthoringStorage<ActionRecord>;
  private readonly drafts: AuthoringStorage<DurableAuthoringState>;
  private readonly readConfig: typeof readPageAssetsRuntimeConfig;
  private readonly checkWork?: (asset: AssetRef) => boolean;

  constructor(
    assets: PageAssets,
    records: AuthoringStorage<ActionRecord>,
    drafts: AuthoringStorage<DurableAuthoringState>,
    readConfig: typeof readPageAssetsRuntimeConfig,
    checkWork?: (asset: AssetRef) => boolean,
  ) {
    this.assets = assets;
    this.records = records;
    this.drafts = drafts;
    this.readConfig = readConfig;
    this.checkWork = checkWork;
  }

  private resolveScopes(asset: AssetRef): ActionPreparation {
    if (this.busy) {
      return { status: 'rejected', code: 'BUSY', message: '当前操作尚未结束。' };
    }
    const config = this.readConfig();
    if (!config) {
      return missingConfigOutcome();
    }
    const actorId = config.operatorId?.trim() ?? '';
    const workspaceId = config.workspaceId?.trim() ?? '';
    const scope = {
      serviceTarget: JSON.stringify([config.pageMetadataBaseUrl, config.dqeEndpoint]),
      actorId: actorId.length > 0 ? actorId : 'anonymous',
      workspaceId: workspaceId.length > 0 ? workspaceId : 'default',
      ...asset,
    };
    return { scope, actionScope: { ...scope, channel: 'management' as const } };
  }

  private async cleanupRemovedAsset(scope: StorageScope, actionScope: StorageScope): Promise<void> {
    try {
      await this.drafts.remove?.(scope);
    } catch {
      // 删除已获服务端确认，本地草稿清理失败不阻断结果返回。
    }
    try {
      await this.records.remove?.(actionScope);
    } catch {
      // 删除已获服务端确认，管理记录清理失败不阻断结果返回。
    }
  }

  private async verifyRestorePreconditions(
    scope: StorageScope,
  ): Promise<
    | { draft: StoredRecord<DurableAuthoringState> | null }
    | Extract<MutationOutcome<never>, { status: 'rejected' }>
  > {
    const legacy = await this.drafts.read({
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
    const draft = await this.drafts.read(scope);
    if (hasPendingWork(draft)) {
      return {
        status: 'rejected',
        code: 'UNSYNCHRONIZED',
        message: '此页面仍有未同步工作，请先在工作台处理。',
      };
    }
    return { draft };
  }

  restore = async (
    asset: AssetRef,
    draftVersion: number,
  ): Promise<MutationOutcome<PageRevision>> => {
    const preparation = this.resolveScopes(asset);
    if ('status' in preparation) {
      return preparation;
    }
    if (this.checkWork && !this.checkWork(asset)) {
      return {
        status: 'rejected',
        code: 'UNSYNCHRONIZED',
        message: '此页面仍有未保存或未决工作，请先在工作台处理。',
      };
    }
    const { scope, actionScope } = preparation;
    this.busy = true;
    try {
      const check = await this.verifyRestorePreconditions(scope);
      if ('status' in check) {
        return check;
      }
      const previous = await this.records.read(actionScope);
      if (hasUnconfirmedAction(previous)) {
        return { status: 'unknown', message: '上次管理操作结果未确认，已停止再次写入。' };
      }
      const next = await this.records.write(actionScope, previous?.version ?? 0, {
        status: 'sending',
        action: 'restore',
        version: draftVersion,
      });
      let outcome: MutationOutcome<PageRevision>;
      try {
        outcome = await this.assets.restore({ asset, draftVersion });
      } catch {
        outcome = { status: 'unknown', message: '操作结果未确认，未重发。' };
      }
      if (outcome.status === 'confirmed') {
        const restored = restoredDraftState(scope, asset, outcome.value);
        await this.drafts.write(scope, check.draft?.version ?? 0, restored);
      }
      await this.records.write(actionScope, next, {
        status: outcome.status,
        action: 'restore',
        version: draftVersion,
      });
      return outcome;
    } catch {
      return { status: 'unknown', message: '操作记录未能确认，已停止再次写入，请保留工作并核实。' };
    } finally {
      this.busy = false;
    }
  };

  remove = async (asset: AssetRef): Promise<MutationOutcome<void>> => {
    const preparation = this.resolveScopes(asset);
    if ('status' in preparation) {
      return preparation;
    }
    const { scope, actionScope } = preparation;
    this.busy = true;
    try {
      let outcome: MutationOutcome<void>;
      try {
        outcome = await this.assets.remove(asset);
      } catch {
        outcome = { status: 'unknown', message: '删除结果未确认，请刷新页面目录核实后可重试。' };
      }
      if (outcome.status === 'confirmed') {
        await this.cleanupRemovedAsset(scope, actionScope);
      }
      return outcome;
    } finally {
      this.busy = false;
    }
  };
}

/** Persist before restore writes; removal executes directly and clears local records on confirmation. */
export function createAssetManagement(
  assets: PageAssets,
  records: AuthoringStorage<ActionRecord> = createIndexedAuthoringStorage(),
  drafts: AuthoringStorage<DurableAuthoringState> = createIndexedAuthoringStorage(),
  readConfig = readPageAssetsRuntimeConfig,
  checkWork?: (asset: AssetRef) => boolean,
): AssetManagement {
  const controller = new AssetManagementController(assets, records, drafts, readConfig, checkWork);
  return {
    restore: controller.restore,
    remove: controller.remove,
  };
}
