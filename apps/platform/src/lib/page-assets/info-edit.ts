import type { PageInfoRecord, PageInfoChanges } from '../integration/contract';
export function infoChanges(
  before: PageInfoRecord,
  after: PageInfoRecord,
  replaceBoundTitle = false,
): PageInfoChanges {
  return {
    ...(after.title !== before.title ? { title: after.title, replaceBoundTitle } : {}),
    ...(after.description !== before.description ? { description: after.description } : {}),
    ...(after.accessPath !== before.accessPath ? { accessPath: after.accessPath } : {}),
  };
}
export function validateInfo(record: PageInfoRecord): string {
  if (!record.title.trim()) {
    return '请填写页面标题。';
  }
  if (record.accessPath === undefined) {
    return '';
  }
  const rawPath = record.accessPath;
  if (!rawPath || rawPath !== rawPath.trim() || /\s/.test(rawPath)) {
    return '请填写以 / 开头且包含具体路径的站内访问路径，不能包含空白字符。';
  }
  try {
    const url = new URL(rawPath, 'https://page.invalid');
    const pathBody = url.pathname.replace(/^\/+|\/+$/g, '');
    const hasParentSegment = /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath.split(/[?#]/, 1)[0]);
    if (url.origin !== 'https://page.invalid' || !rawPath.startsWith('/') || rawPath.startsWith('//')) {
      return '请填写以 / 开头且包含具体路径的站内访问路径，例如 /reports/monthly?pageId=页面ID。';
    }
    if (!pathBody || hasParentSegment) {
      return '请填写以 / 开头且包含具体路径的站内访问路径，例如 /reports/monthly?pageId=页面ID。';
    }
    const ids = [...url.searchParams.getAll('pageId'), ...url.searchParams.getAll('page')];
    if (ids.length !== 1 || ids[0] !== record.pageId) {
      return '访问路径须保留当前页面 ID。';
    }
  } catch {
    return '访问路径格式无效。';
  }
  return '';
}
