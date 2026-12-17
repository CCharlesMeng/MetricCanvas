import { canonicalizeJson, type PageDocument } from '@metriccanvas/page';
import { requireRevisionIdentity } from './revision-identity';
import type { PageAssets, PageRevision } from './contract';
import type { PageInfoPort, PageInfoRecord, PageInfoChanges } from '../integration/contract';

export function revisionInfo(revision: PageRevision): PageInfoRecord {
  requireRevisionIdentity(revision);
  const title = revision.document.meta?.title;
  return {
    pageId: revision.pageId,
    resourceId: revision.resourceId,
    revisionId: revision.revisionId,
    title: typeof title === 'string' ? title : revision.pageId,
    titleIsBound: typeof title === 'object' && title !== null,
    description: revision.document.meta?.description ?? '',
    accessPath: revision.pageUrl ?? '',
    documentJson: canonicalizeJson(revision.document),
  };
}

function changedDocument(revision: PageRevision, changes: PageInfoChanges): PageDocument {
  if (changes.title !== undefined && !changes.title.trim()) {
    throw Error('请填写页面标题。');
  }
  const title = revision.document.meta?.title;
  const isBoundTitle = typeof title === 'object' && title !== null;
  if (isBoundTitle && changes.title !== undefined && !changes.replaceBoundTitle) {
    throw Error('标题使用动态引用，请先确认改为固定标题。');
  }
  const document = structuredClone(revision.document);
  document.meta = {
    ...document.meta,
    ...(changes.title !== undefined ? { title: changes.title } : {}),
    ...(changes.description !== undefined ? { description: changes.description } : {}),
  };
  return document;
}

/** Reads and writes title/description (in document.meta) and pageUrl via PageAssets. */
export function createPageInfoPort(assets: PageAssets): PageInfoPort {
  return {
    async read(target, signal): Promise<PageInfoRecord> {
      return revisionInfo(await assets.read(target, signal));
    },
    async update(target, changes): Promise<PageInfoRecord> {
      const revision = await assets.read(target);
      if (revision.revisionId !== target.revisionId) {
        throw Error('页面已发生变化，请重新读取后提交。');
      }
      requireRevisionIdentity(revision);
      const document = changedDocument(revision, changes);
      const documentChanged = canonicalizeJson(document) !== canonicalizeJson(revision.document);
      const pageUrlChanged =
        changes.accessPath !== undefined && changes.accessPath !== (revision.pageUrl ?? '');
      if (!documentChanged && !pageUrlChanged) {
        return revisionInfo(revision);
      }
      const result = await assets.save({
        target: { kind: 'existing', asset: target, revisionId: revision.revisionId },
        document,
        intent: revision.isDraft === false ? 'publish' : 'saveDraft',
        comment: '修改页面基本信息',
        ...(pageUrlChanged ? { pageUrl: changes.accessPath } : {}),
      });
      if (result.status !== 'confirmed') {
        throw Error(result.message);
      }
      return revisionInfo(result.value);
    },
  };
}
