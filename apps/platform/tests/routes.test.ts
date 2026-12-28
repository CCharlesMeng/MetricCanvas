import { describe, it, expect } from 'vitest';
import {
  createHref,
  isBoundCurrentTask,
  platformRouteKey,
  resolvePlatformRoute,
  samePlatformRoute,
  workTaskKey,
} from '../src/lib/integration/routes';
const url = (path: string): URL => new URL(path, 'https://portal.test');
describe('platform route contract', (): void => {
  it.each(['/metrics', '/metrics/', '/metrics/ask'])(
    'preserves creation intent through the legacy entry %s and strips page when resource is present',
    (path): void => {
      const result = resolvePlatformRoute(url(`${path}?page=p&resource=r&info=1`), '/metrics');
      expect(result.url.pathname).toBe('/metrics/create');
      expect(result.url.searchParams.has('page')).toBe(false);
      expect(result.route).toMatchObject({
        kind: 'create',
        pageId: null,
        resourceId: 'r',
        showPageInfo: true,
      });
      expect(resolvePlatformRoute(result.url, '/metrics')).toEqual(result);
    },
  );
  it('distinguishes saved reading from editing by path, not reading query flags', (): void => {
    expect(resolvePlatformRoute(url('/manage/pages/a%2Fb?resource=r'), '').route).toMatchObject({
      kind: 'reading',
      pageId: 'a/b',
      resourceId: 'r',
    });
    const edit = resolvePlatformRoute(
      url('/manage/pages/a%2Fb/edit?resource=r&reading=1&info=1'),
      '',
    );
    expect(edit.route).toMatchObject({
      kind: 'create',
      pageId: null,
      resourceId: 'r',
      showPageInfo: true,
    });
    expect(edit.url.searchParams.has('reading')).toBe(false);
    expect(edit.url.searchParams.has('page')).toBe(false);
  });
  it('canonicalizes trailing slashes, page numbers and completed new-task intent', (): void => {
    expect(
      resolvePlatformRoute(url('/manage/?page=02&state=draft'), '').url.pathname +
        resolvePlatformRoute(url('/manage/?page=02&state=draft'), '').url.search,
    ).toBe('/manage?page=2&state=draft');
    const task = resolvePlatformRoute(url('/create/?new=1&task=t&page=p'), '');
    expect(task.route).toMatchObject({ kind: 'create', taskId: 't', newTask: false });
    expect(task.url.searchParams.has('new')).toBe(false);
    if (task.route.kind === 'create') {
      expect(workTaskKey(task.route)).toBe('new:t');
    }
  });
  it.each([
    '/create?task=',
    '/create?page=',
    '/create?page=&resource=r',
    '/create?new=1&page=&resource=r',
    '/create?page=a&page=b',
    '/create?resource=',
    '/create?new=0',
    '/create?new=1&page=p',
    '/create?new=1&resource=r',
    '/manage?page=1.5',
    '/manage?page=-1',
    '/manage?state=other',
    '/manage/pages/%E0%A4',
  ])('rejects ambiguous or malformed parameters: %s', (path): void => {
    expect(resolvePlatformRoute(url(path), '').route.kind).toBe('invalid');
  });
  it('allows resource-only editing routes without page parameter and strips page from createHref when resourceId is present', (): void => {
    const resourceOnly = resolvePlatformRoute(url('/mc/create?resource=r&info=1'), '/mc');
    expect(resourceOnly.route).toMatchObject({
      kind: 'create',
      pageId: null,
      resourceId: 'r',
      showPageInfo: true,
    });
    expect(resourceOnly.url.search).toBe('?info=1&resource=r');

    const target = createHref('/mc', { pageId: 'a/b + c', resourceId: 'r&1' });
    expect(target).toBe('/mc/create?resource=r%261');
    const parsed = resolvePlatformRoute(url(`${target}&filter=x`), '/mc');
    expect(parsed.route).toMatchObject({ kind: 'create', pageId: null, resourceId: 'r&1' });
    expect(parsed.url.searchParams.get('filter')).toBe('x');
    expect(resolvePlatformRoute(url('/mc-other/ask'), '/mc').url.pathname).toBe('/mc-other/ask');
  });
  it('computes stable platform route identity independent of unknown host query params', (): void => {
    const a = url('/mc/manage/pages/p1?resource=r1&hostPanel=closed');
    const b = url('/mc/manage/pages/p1?resource=r1&hostPanel=open&trace=42');
    const c = url('/mc/manage/pages/p1?resource=r2&hostPanel=open');
    expect(samePlatformRoute(a, b, '/mc')).toBe(true);
    expect(platformRouteKey(resolvePlatformRoute(a, '/mc').route)).toBe(
      platformRouteKey(resolvePlatformRoute(b, '/mc').route),
    );
    expect(samePlatformRoute(a, c, '/mc')).toBe(false);
  });

  it('treats page-only URL matching current task pageId as bound and rejects a different pageId', (): void => {
    const tasks = [{ key: 'new:task-1', url: '/mc/create?page=draft-page&task=task-1' }];
    const samePageUrl = url('/mc/create?page=draft-page');
    const samePageRoute = resolvePlatformRoute(samePageUrl, '/mc').route;
    expect(samePageRoute.kind).toBe('create');
    if (samePageRoute.kind === 'create') {
      expect(
        isBoundCurrentTask({
          currentRoute: samePageRoute,
          currentUrl: samePageUrl,
          base: '/mc',
          currentTaskKey: 'new:task-1',
          tasks,
        }),
      ).toBe(true);
    }

    const otherPageUrl = url('/mc/create?page=another-page');
    const otherPageRoute = resolvePlatformRoute(otherPageUrl, '/mc').route;
    expect(otherPageRoute.kind).toBe('create');
    if (otherPageRoute.kind === 'create') {
      expect(
        isBoundCurrentTask({
          currentRoute: otherPageRoute,
          currentUrl: otherPageUrl,
          base: '/mc',
          currentTaskKey: 'new:task-1',
          tasks,
        }),
      ).toBe(false);
    }
  });

  it('checks task sessionId when requireSessionId is true on page-only URLs', (): void => {
    const samePageUrl = url('/mc/create?page=draft-page');
    const samePageRoute = resolvePlatformRoute(samePageUrl, '/mc').route;
    const otherPageUrl = url('/mc/create?page=another-page');
    const otherPageRoute = resolvePlatformRoute(otherPageUrl, '/mc').route;
    expect(samePageRoute.kind).toBe('create');
    expect(otherPageRoute.kind).toBe('create');
    if (samePageRoute.kind === 'create' && otherPageRoute.kind === 'create') {
      const sessionTasks = [
        { key: 'session:sess-1', url: '/mc/create?page=draft-page&sessionId=sess-1' },
      ];
      expect(
        isBoundCurrentTask({
          currentRoute: samePageRoute,
          currentUrl: samePageUrl,
          base: '/mc',
          currentTaskKey: 'session:sess-1',
          tasks: sessionTasks,
          requireSessionId: true,
        }),
      ).toBe(true);
      expect(
        isBoundCurrentTask({
          currentRoute: otherPageRoute,
          currentUrl: otherPageUrl,
          base: '/mc',
          currentTaskKey: 'session:sess-1',
          tasks: sessionTasks,
          requireSessionId: true,
        }),
      ).toBe(false);
      expect(
        isBoundCurrentTask({
          currentRoute: samePageRoute,
          currentUrl: samePageUrl,
          base: '/mc',
          currentTaskKey: 'new:task-1',
          tasks: [{ key: 'new:task-1', url: '/mc/create?page=draft-page&task=task-1' }],
          requireSessionId: true,
        }),
      ).toBe(false);
    }
  });

  it('keys editing tasks by resourceId when present and by pageId for bare page routes', (): void => {
    const first = resolvePlatformRoute(url('/mc/create?resource=rev-1'), '/mc').route;
    const legacyWithPage = resolvePlatformRoute(
      url('/mc/create?page=sales&resource=rev-1'),
      '/mc',
    ).route;
    const second = resolvePlatformRoute(url('/mc/create?resource=rev-2'), '/mc').route;
    const bare = resolvePlatformRoute(url('/mc/create?page=sales'), '/mc').route;
    expect(first.kind).toBe('create');
    expect(legacyWithPage.kind).toBe('create');
    expect(second.kind).toBe('create');
    expect(bare.kind).toBe('create');
    if (first.kind !== 'create' || legacyWithPage.kind !== 'create') {
      return;
    }
    if (second.kind === 'create' && bare.kind === 'create') {
      expect(workTaskKey(first)).toBe('resource:rev-1');
      expect(workTaskKey(legacyWithPage)).toBe(workTaskKey(first));
      expect(workTaskKey(second)).toBe('resource:rev-2');
      expect(workTaskKey(bare)).toBe(JSON.stringify('sales'));
    }
  });
});
