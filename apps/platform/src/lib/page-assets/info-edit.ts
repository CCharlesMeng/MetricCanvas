import type { PageInfoRecord, PageInfoChanges } from '../integration/contract';
const MAX_ACCESS_PATH_LENGTH = 512;

export function stripLeadingSlash(accessPath?: string): string {
  return (accessPath ?? '').replace(/^\/+/, '');
}

export function normalizeAccessPathInput(input: string): string {
  const body = stripLeadingSlash(input);
  return body ? `/${body}` : '';
}

export function infoChanges(
  before: PageInfoRecord,
  after: PageInfoRecord,
  replaceBoundTitle = false,
): PageInfoChanges {
  const beforePath = before.accessPath ?? '';
  const afterPath = after.accessPath ?? '';
  return {
    ...(after.title !== before.title ? { title: after.title, replaceBoundTitle } : {}),
    ...(after.description !== before.description ? { description: after.description } : {}),
    ...(afterPath !== beforePath ? { accessPath: afterPath } : {}),
  };
}
export function validateInfo(record: PageInfoRecord): string {
  if (!record.title.trim()) {
    return '请填写页面标题。';
  }
  const rawPath = record.accessPath;
  if (!rawPath) {
    return '';
  }
  if (rawPath !== rawPath.trim() || /\s/.test(rawPath)) {
    return '请填写以 / 开头且包含具体路径的站内访问路径，不能包含空白字符。';
  }
  if (rawPath.length > MAX_ACCESS_PATH_LENGTH) {
    return `访问路径长度不能超过 ${MAX_ACCESS_PATH_LENGTH} 个字符。`;
  }
  try {
    const url = new URL(rawPath, 'https://page.invalid');
    const pathBody = url.pathname.replace(/^\/+|\/+$/g, '');
    const hasParentSegment = /(?:^|\/)\.{1,2}(?:\/|$)/.test(rawPath.split(/[?#]/, 1)[0]);
    if (
      url.origin !== 'https://page.invalid' ||
      !rawPath.startsWith('/') ||
      rawPath.startsWith('//')
    ) {
      return '请填写以 / 开头且包含具体路径的站内访问路径，例如 /ioc-contract-overview。';
    }
    if (!pathBody || hasParentSegment) {
      return '请填写以 / 开头且包含具体路径的站内访问路径，例如 /ioc-contract-overview。';
    }
  } catch {
    return '访问路径格式无效。';
  }
  return '';
}
