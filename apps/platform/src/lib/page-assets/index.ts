import {
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../workbench/session/authoring-coordinator';
import { createIndexedAuthoringStorage } from '../workbench/session/authoring-storage';
import {
  MISSING_RUNTIME_CONFIG_MESSAGE,
  readPageAssetsRuntimeConfig,
  resolveRuntimeIdentity,
} from '../runtime-config';
import { PageAssetsError, type MutationOutcome, type PageRevision, type SaveAsset } from './contract';
import { createPageAssetsClient } from './java-adapter';
import type { ActionRecord } from './management';
import { createSingleSavePort } from './single-save';

interface PageAssetServices {
  pageAssets: ReturnType<typeof createPageAssetsClient>;
  pageSavePort: ReturnType<typeof createSingleSavePort>;
  pageAuthoringPort: AuthoringPort;
}

const REJECTED_STATUS_BY_CODE: Record<string, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  PAGE_NOT_FOUND: 404,
  REVISION_NOT_FOUND: 404,
  REVISION_CONFLICT: 409,
  AMBIGUOUS_RESOURCE: 409,
  INVALID_INPUT: 400,
  INVALID_REQUEST: 400,
};

function missingConfigOutcome(isSessionActive: () => boolean): MutationOutcome<never> {
  return isSessionActive()
    ? { status: 'rejected', code: 'CONFIG_UNAVAILABLE', message: MISSING_RUNTIME_CONFIG_MESSAGE }
    : { status: 'rejected', code: 'IDENTITY_CHANGED', message: '身份或服务目标已变化，未发送保存。' };
}

type PageAssetServicesOptions = Parameters<typeof createPageAssetsClient>[0] & {
  isSessionActive?: () => boolean;
};

export function createPageAssetServices(
  options: PageAssetServicesOptions = {},
): PageAssetServices {
  const readConfig = options.readConfig ?? readPageAssetsRuntimeConfig;
  const isSessionActive = options.isSessionActive ?? ((): boolean => true);
  const javaAssets = createPageAssetsClient(options);
  const actionRecords = createIndexedAuthoringStorage<ActionRecord>();
  const pageAssets = {
    ...javaAssets,
    async save(command: SaveAsset): Promise<MutationOutcome<PageRevision>> {
      const config = readConfig();
      if (!config) {
        return missingConfigOutcome(isSessionActive);
      }
      if (command.target.kind === 'existing') {
        const identity = resolveRuntimeIdentity(config);
        try {
          const record = await actionRecords.read({
            actorId: identity.actorId,
            workspaceId: identity.workspaceId,
            ...command.target.asset,
            channel: 'management',
            serviceTarget: JSON.stringify([config.pageMetadataBaseUrl, config.dqeEndpoint]),
          });
          const current = readConfig();
          const currentIdentity = resolveRuntimeIdentity(current);
          if (
            !current ||
            currentIdentity.actorId !== identity.actorId ||
            currentIdentity.workspaceId !== identity.workspaceId
          ) {
            return {
              status: 'rejected',
              code: 'IDENTITY_CHANGED',
              message: '身份已变化，未发送保存。',
            };
          }
          if (record && ['sending', 'unknown'].includes(record.value.status)) {
            return { status: 'unknown', message: '此页面的管理操作结果未确认，保存已停止。' };
          }
        } catch {
          return {
            status: 'rejected',
            code: 'STORAGE_UNAVAILABLE',
            message: '无法核实页面操作记录，未发送保存。',
          };
        }
      }
      return javaAssets.save(command);
    },
  };
  const pageSavePort = createSingleSavePort(pageAssets);
  const pageAuthoringPort: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, currentRead: true },
    assets: pageAssets,
    async getLatest(pageId, signal, resourceId): Promise<PageRevision> {
      return pageAssets.read(
        resourceId ? { pageId, resourceId } : await pageAssets.resolve(pageId, signal),
        signal,
      );
    },
    async getRevision(pageId, revisionId, signal, resourceId): Promise<PageRevision> {
      const value = await this.getLatest(pageId, signal, resourceId);
      if (value.revisionId !== revisionId) {
        throw new PageAssetsError('REVISION_NOT_FOUND', '此修订不再是当前修订，请重新打开页面。', 404);
      }
      return value;
    },
    async saveRevision(pageId, command): Promise<PageRevision> {
      let target: SaveAsset['target'];
      if (command.baseRevisionId === null) {
        target = { kind: 'new', pageId };
      } else {
        target = {
          kind: 'existing',
          revisionId: command.baseRevisionId,
          asset: command.resourceId
            ? { resourceId: command.resourceId, pageId }
            : await pageAssets.resolve(pageId),
        };
      }
      const result = await pageAssets.save({
        target,
        document: command.document as import('@metriccanvas/page').PageDocument,
        intent: command.isDraft === false ? 'publish' : 'saveDraft',
        comment: command.comment,
      });
      if (result.status === 'confirmed') {
        return result.value;
      }
      throw new PageAssetsError(
        result.status === 'rejected' ? result.code : 'PAGE_ASSETS_RESPONSE_ERROR',
        result.message,
        result.status === 'rejected' ? (REJECTED_STATUS_BY_CODE[result.code] ?? 0) : 200,
      );
    },
  };

  return { pageAssets, pageSavePort, pageAuthoringPort };
}

export { createPageAssetsClient } from './java-adapter';
export * from './contract';
export * from './error-guidance';
