import {
  confirmedPageAssetCapabilities,
  type AuthoringPort,
} from '../workbench/session/authoring-coordinator';
import { PageAssetsError, type PageRevision, type SaveAsset } from './contract';
import { createPageAssetsClient } from './java-adapter';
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

type PageAssetServicesOptions = Parameters<typeof createPageAssetsClient>[0];

export function createPageAssetServices(options: PageAssetServicesOptions = {}): PageAssetServices {
  const pageAssets = createPageAssetsClient(options);
  const pageSavePort = createSingleSavePort(pageAssets);
  const pageAuthoringPort: AuthoringPort = {
    capabilities: { ...confirmedPageAssetCapabilities, currentRead: true },
    assets: pageAssets,
    async getLatest(pageId, signal, resourceId): Promise<PageRevision> {
      if (resourceId) {
        return pageAssets.read(pageId ? { pageId, resourceId } : { resourceId }, signal);
      }
      return pageAssets.read(await pageAssets.resolve(pageId, signal), signal);
    },
    async getRevision(pageId, revisionId, signal, resourceId): Promise<PageRevision> {
      const value = await this.getLatest(pageId, signal, resourceId);
      if (value.revisionId !== revisionId) {
        throw new PageAssetsError(
          'REVISION_NOT_FOUND',
          '此修订不再是当前修订，请重新打开页面。',
          404,
        );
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
