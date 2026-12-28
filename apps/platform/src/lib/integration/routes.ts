export const CREATE_PATH = '/create';
export type PlatformRoute =
  | {
      kind: 'create';
      path: typeof CREATE_PATH;
      pageId: string | null;
      resourceId: string | null;
      taskId: string | null;
      sessionId: string | null;
      newTask: boolean;
      showPageInfo: boolean;
    }
  | { kind: 'management'; path: '/manage'; page: number; state: '' | 'draft' | 'published' }
  | { kind: 'reading' | 'settings'; path: string; pageId: string; resourceId: string | null }
  | { kind: 'not-found'; path: string }
  | { kind: 'invalid'; path: string; message: string };

function hasUnsafeRouteBaseChars(base: string): boolean {
  return /[?#\\]/.test(base) || base.includes('//');
}

export function normalizeRouteBase(base: string): string {
  if (
    !base.startsWith('/') ||
    hasUnsafeRouteBaseChars(base) ||
    /%|(?:^|\/)\.{1,2}(?:\/|$)/.test(base)
  ) {
    throw Error('routeBase 必须是绝对路径前缀。');
  }
  return base.replace(/\/+$/, '');
}
export function isPlatformPath(path: string, base: string): boolean {
  return path === base || path.startsWith(`${base}/`);
}
export function platformPath(base: string, path: string, params?: { pageId: string }): string {
  return `${base}${path.replace('[pageId]', encodeURIComponent(params?.pageId ?? ''))}`;
}

interface RouteResult {
  url: URL;
  route: PlatformRoute;
}
const invalid = (url: URL, path: string): RouteResult => ({
  url,
  route: { kind: 'invalid', path, message: '页面地址参数无效，请检查页面、资源、任务或会话身份。' },
});
function invalidIdentity(query: URLSearchParams, names: string[]): boolean {
  return names.some((name): boolean => {
    const raw = query.get(name);
    return query.getAll(name).length > 1 || (raw !== null && !raw.trim());
  });
}
function createRoute(url: URL, original: URL): RouteResult {
  const query = url.searchParams;
  if (invalidIdentity(query, ['page', 'pageId', 'resource', 'task', 'sessionId', 'new', 'info'])) {
    return invalid(original, CREATE_PATH);
  }
  const legacyPageId = query.get('pageId');
  if (legacyPageId !== null) {
    if (query.has('page') && query.get('page') !== legacyPageId) {
      return invalid(original, CREATE_PATH);
    }
    query.set('page', legacyPageId);
    query.delete('pageId');
  }
  const rawPageId = query.get('page');
  const resourceId = query.get('resource');
  const taskId = query.get('task');
  const sessionId = query.get('sessionId');
  if (query.has('new') && query.get('new') !== '1') {
    return invalid(original, CREATE_PATH);
  }
  const hasExistingTarget = Boolean(rawPageId) || Boolean(resourceId);
  if (query.get('new') === '1' && !taskId && hasExistingTarget) {
    return invalid(original, CREATE_PATH);
  }
  if (resourceId) {
    query.delete('page');
  }
  const pageId = resourceId ? null : rawPageId;
  if (taskId) {
    query.delete('new');
  }
  const newTask = query.get('new') === '1';
  const showPageInfo = query.get('info') === '1';
  if (!showPageInfo) {
    query.delete('info');
  }
  query.delete('reading');
  query.sort();
  return {
    url,
    route: {
      kind: 'create',
      path: CREATE_PATH,
      pageId,
      resourceId,
      taskId,
      sessionId,
      newTask,
      showPageInfo,
    },
  };
}
function managementRoute(url: URL, original: URL): RouteResult {
  const query = url.searchParams;
  if (query.getAll('page').length > 1 || query.getAll('state').length > 1) {
    return invalid(original, '/manage');
  }
  const page = Number(query.get('page') ?? 1);
  const state = query.get('state') ?? '';
  if (!Number.isSafeInteger(page) || page < 1 || !['', 'draft', 'published'].includes(state)) {
    return invalid(original, '/manage');
  }
  if (query.has('page')) {
    query.set('page', String(page));
  }
  if (!state) {
    query.delete('state');
  }
  query.sort();
  return {
    url,
    route: {
      kind: 'management',
      path: '/manage',
      page,
      state: state as '' | 'draft' | 'published',
    },
  };
}
function detailRoute(url: URL, original: URL, encoded: string, settings: boolean): RouteResult {
  let pageId: string;
  try {
    pageId = decodeURIComponent(encoded);
  } catch {
    return invalid(original, url.pathname);
  }
  if (!pageId.trim() || invalidIdentity(url.searchParams, ['resource'])) {
    return invalid(original, url.pathname);
  }
  const resourceId = url.searchParams.get('resource');
  url.searchParams.delete('reading');
  url.searchParams.sort();
  return {
    url,
    route: { kind: settings ? 'settings' : 'reading', path: url.pathname, pageId, resourceId },
  };
}
/** Compatibility and canonicalization have one owner; applying this twice is a no-op. */
export function resolvePlatformRoute(input: URL, base: string): RouteResult {
  const url = new URL(input);
  const original = new URL(input);
  if (!isPlatformPath(url.pathname, base)) {
    return { url, route: { kind: 'not-found', path: url.pathname } };
  }
  let path = (url.pathname.slice(base.length) || '/').replace(/\/+$/, '') || '/';
  if (path === '/' || path === '/ask') {
    path = CREATE_PATH;
  }
  const detail = /^\/manage\/pages\/(?<pageId>[^/]+)(?<action>\/edit|\/settings)?$/.exec(path);
  const detailPageId = detail?.groups?.pageId;
  const detailAction = detail?.groups?.action;
  if (detailPageId && detailAction === '/edit') {
    try {
      const id = decodeURIComponent(detailPageId);
      if (!id.trim()) {
        return invalid(original, path);
      }
      url.searchParams.set('page', id);
    } catch {
      return invalid(original, path);
    }
    path = CREATE_PATH;
    url.searchParams.delete('reading');
  }
  url.pathname = platformPath(base, path);
  if (path === CREATE_PATH) {
    return createRoute(url, original);
  }
  if (path === '/manage') {
    return managementRoute(url, original);
  }
  if (detailPageId) {
    return detailRoute(url, original, detailPageId, detailAction === '/settings');
  }
  return { url, route: { kind: 'not-found', path } };
}

export function createHref(
  base: string,
  input: {
    pageId?: string;
    resourceId?: string;
    taskId?: string;
    sessionId?: string;
    newTask?: boolean;
    showPageInfo?: boolean;
  } = {},
): string {
  const query = new URLSearchParams();
  if (input.pageId !== undefined && input.resourceId === undefined) {
    query.set('page', input.pageId);
  }
  if (input.resourceId !== undefined) {
    query.set('resource', input.resourceId);
  }
  if (input.taskId !== undefined) {
    query.set('task', input.taskId);
  }
  if (input.sessionId !== undefined) {
    query.set('sessionId', input.sessionId);
  }
  if (input.newTask) {
    query.set('new', '1');
  }
  if (input.showPageInfo) {
    query.set('info', '1');
  }
  query.sort();
  return `${platformPath(base, CREATE_PATH)}${query.size ? `?${query}` : ''}`;
}

export function workTaskKey(route: Extract<PlatformRoute, { kind: 'create' }>): string | null {
  if (route.sessionId) {
    return `session:${route.sessionId}`;
  }
  if (route.taskId) {
    return `new:${route.taskId}`;
  }
  if (route.resourceId) {
    return `resource:${route.resourceId}`;
  }
  if (route.pageId) {
    return JSON.stringify(route.pageId);
  }
  return null;
}

/** Allocate an explicit new-task command once, before publishing an address or awaiting guards. */
export function navigationTarget(input: URL, base: string): URL {
  const { url, route } = resolvePlatformRoute(input, base);
  if (route.kind === 'create' && route.newTask) {
    url.searchParams.set('task', crypto.randomUUID());
    url.searchParams.delete('new');
    url.searchParams.sort();
  }
  return url;
}

export function managementHref(base: string, page: number, state: string = ''): string {
  const query = new URLSearchParams({ page: String(page) });
  if (state) {
    query.set('state', state);
  }
  return `${platformPath(base, '/manage')}?${query}`;
}
export function readingHref(base: string, pageId: string, resourceId: string): string {
  const path = platformPath(base, '/manage/pages/[pageId]', { pageId });
  return `${path}?${new URLSearchParams({ resource: resourceId })}`;
}

export function settingsHref(base: string, pageId: string, resourceId: string): string {
  const path = platformPath(base, '/manage/pages/[pageId]/settings', { pageId });
  return `${path}?${new URLSearchParams({ resource: resourceId })}`;
}

/** Stable identity of platform-owned route fields, ignoring unknown host query parameters. */
export function platformRouteKey(route: PlatformRoute): string {
  switch (route.kind) {
    case 'create':
      return JSON.stringify([
        'create',
        route.pageId,
        route.resourceId,
        route.taskId,
        route.sessionId,
        route.newTask,
        route.showPageInfo,
      ]);
    case 'management':
      return JSON.stringify(['management', route.page, route.state]);
    case 'reading':
    case 'settings':
      return JSON.stringify([route.kind, route.pageId, route.resourceId]);
    case 'invalid':
      return JSON.stringify(['invalid', route.path, route.message]);
    default:
      return JSON.stringify(['not-found', route.path]);
  }
}

export function samePlatformRoute(left: URL, right: URL, base: string): boolean {
  return (
    platformRouteKey(resolvePlatformRoute(left, base).route) ===
    platformRouteKey(resolvePlatformRoute(right, base).route)
  );
}

export type CreatePlatformRoute = Extract<PlatformRoute, { kind: 'create' }>;

export function isBarePageRoute(
  current: CreatePlatformRoute,
): current is CreatePlatformRoute & { pageId: string } {
  if (!current.pageId || current.resourceId) {
    return false;
  }
  return !current.taskId && !current.sessionId;
}

function isBoundBarePageTask(
  currentRoute: CreatePlatformRoute & { pageId: string },
  currentTaskUrl: string,
  origin: string,
  base: string,
  requireSessionId?: boolean,
): boolean {
  const taskRoute = resolvePlatformRoute(new URL(currentTaskUrl, origin), base).route;
  if (taskRoute.kind !== 'create' || taskRoute.pageId !== currentRoute.pageId) {
    return false;
  }
  return !requireSessionId || Boolean(taskRoute.sessionId);
}

export function isBoundCurrentTask(input: {
  currentRoute: CreatePlatformRoute;
  currentUrl: URL;
  base: string;
  currentTaskKey: string | null;
  tasks: ReadonlyArray<{ key: string; url: string }>;
  requireSessionId?: boolean;
}): boolean {
  const { currentRoute, currentUrl, base, currentTaskKey, tasks, requireSessionId } = input;
  if (!currentTaskKey || currentRoute.newTask) {
    return false;
  }
  const currentTask = tasks.find((task): boolean => task.key === currentTaskKey);
  if (!currentTask) {
    return false;
  }
  if (isBarePageRoute(currentRoute)) {
    return isBoundBarePageTask(
      currentRoute,
      currentTask.url,
      currentUrl.origin,
      base,
      requireSessionId,
    );
  }
  if (requireSessionId && !currentRoute.sessionId) {
    return false;
  }
  const normalized = new URL(currentUrl.href);
  normalized.searchParams.delete('info');
  const canonical = resolvePlatformRoute(normalized, base).url;
  return `${canonical.pathname}${canonical.search}` === currentTask.url;
}
