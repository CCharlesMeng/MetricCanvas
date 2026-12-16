import type { AssetRef, PageRevision } from './contract';

/** A legacy revision can be displayed without a resource ID, but cannot identify a write target. */
export function hasRevisionIdentity(revision: PageRevision): revision is PageRevision & AssetRef {
  return Boolean(revision.pageId && revision.revisionId && revision.resourceId);
}

export function requireRevisionIdentity(
  revision: PageRevision,
): asserts revision is PageRevision & AssetRef {
  if (!hasRevisionIdentity(revision)) {
    throw new Error('RESPONSE_MISMATCH：页面、修订或资源 ID 缺失。');
  }
}
