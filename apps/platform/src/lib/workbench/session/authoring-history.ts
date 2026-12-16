import type { DraftRef } from './authoring-coordinator';

export interface RevisionHistoryEntry {
  ref: DraftRef;
  base?: DraftRef | null;
  description?: string;
  origin?: 'manual' | 'relay';
  createdAt?: string;
  revisionNumber?: number;
}

/** Proposed lifecycle read port: opaque cursor remains tied to one immutable snapshot. */
export interface RevisionHistoryPage {
  snapshot: DraftRef;
  revisions: RevisionHistoryEntry[];
  nextCursor: string | null;
}

export type ListRevisions = (
  pageId: string,
  cursor: string | null,
  limit: number,
  signal?: AbortSignal,
) => Promise<RevisionHistoryPage>;

function isValidDraftRef(ref: DraftRef | undefined, pageId: string): ref is DraftRef {
  return (
    !!ref &&
    ref.pageId === pageId &&
    typeof ref.revisionId === 'string' &&
    ref.revisionId.length > 0 &&
    typeof ref.resourceId === 'string' &&
    ref.resourceId.length > 0
  );
}

function draftRefsEqual(a: DraftRef, b: DraftRef): boolean {
  return a.pageId === b.pageId && a.revisionId === b.revisionId && a.resourceId === b.resourceId;
}

function isValidHistoryHeader(
  value: RevisionHistoryPage,
  pageId: string,
  expected?: DraftRef,
): boolean {
  if (!value || !isValidDraftRef(value.snapshot, pageId)) {
    return false;
  }
  if (expected && !draftRefsEqual(value.snapshot, expected)) {
    return false;
  }
  if (!Array.isArray(value.revisions)) {
    return false;
  }
  return (
    value.nextCursor === null ||
    (typeof value.nextCursor === 'string' && value.nextCursor.length > 0)
  );
}

function isValidEntryMetadata(entry: RevisionHistoryEntry): boolean {
  if (entry.description !== undefined && typeof entry.description !== 'string') {
    return false;
  }
  if (entry.origin !== undefined && entry.origin !== 'manual' && entry.origin !== 'relay') {
    return false;
  }
  if (entry.createdAt !== undefined && typeof entry.createdAt !== 'string') {
    return false;
  }
  return (
    entry.revisionNumber === undefined ||
    (Number.isInteger(entry.revisionNumber) && entry.revisionNumber >= 1)
  );
}

function isValidHistoryEntry(
  entry: RevisionHistoryEntry,
  pageId: string,
  resourceId: string,
  seenIds: ReadonlySet<string>,
): boolean {
  if (!entry || !isValidDraftRef(entry.ref, pageId)) {
    return false;
  }
  if (entry.ref.resourceId !== resourceId || seenIds.has(entry.ref.revisionId)) {
    return false;
  }
  if (
    entry.base != null &&
    (!isValidDraftRef(entry.base, pageId) || entry.base.resourceId !== resourceId)
  ) {
    return false;
  }
  return isValidEntryMetadata(entry);
}

export function validateHistoryPage(
  value: RevisionHistoryPage,
  pageId: string,
  expected?: DraftRef,
): RevisionHistoryPage {
  if (!isValidHistoryHeader(value, pageId, expected)) {
    throw Error('历史分页回执或固定快照不匹配。');
  }
  const seenIds = new Set<string>();
  for (const entry of value.revisions) {
    if (!isValidHistoryEntry(entry, pageId, value.snapshot.resourceId, seenIds)) {
      throw Error('页面历史条目不匹配。');
    }
    seenIds.add(entry.ref.revisionId);
  }
  return structuredClone(value);
}
