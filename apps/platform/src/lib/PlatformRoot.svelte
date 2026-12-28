<script lang="ts">
  import { onMount, setContext, untrack } from 'svelte';
  import { Alert } from '@metriccanvas/ui';
  import PrimaryAction from './PrimaryAction.svelte';
  import {
    createHref,
    type CreatePlatformRoute,
    isBarePageRoute,
    platformRouteKey,
    resolvePlatformRoute,
    workTaskKey,
  } from './integration/routes';
  import ToolAction from './ToolAction.svelte';
  import { formatAssetViewError } from './page-assets/error-guidance';
  import { PLATFORM_CONTEXT, type PlatformServices } from './integration/services';
  import PlatformFrame from './PlatformFrame.svelte';
  import ManagementList from './views/ManagementList.svelte';
  import PageReading from './views/PageReading.svelte';
  import PageInfoView from './views/PageInfoView.svelte';
  import PageAuthoringWorkbench from './PageAuthoringWorkbench.svelte';
  import WorkbenchConfirmationDialog from './workbench/WorkbenchConfirmationDialog.svelte';
  import ToastViewport from './toast/ToastViewport.svelte';
  import {
    setWorkbenchConfirmations,
    WorkbenchConfirmations,
  } from './workbench/workbench-confirmations.svelte';
  interface LabModule {
    default: import('svelte').Component;
  }
  const { services }: { services: PlatformServices } = $props();
  setWorkbenchConfirmations(new WorkbenchConfirmations());
  untrack((): PlatformServices => setContext(PLATFORM_CONTEXT, services));
  let url = $state(untrack((): URL => services.navigation.current()));
  let active = $state(untrack((): boolean => services.session.isActive()));
  let work = $state(
    untrack((): ReturnType<typeof services.workSession.snapshot> =>
      services.workSession.snapshot(),
    ),
  );
  let opening = $state(false);
  let workError = $state('');
  let verifiedSessions = $state.raw<ReadonlySet<string>>(new Set());
  let DevView = $state<import('svelte').Component | null>(null);
  const route = $derived(resolvePlatformRoute(url, services.navigation.base).route);
  const path = $derived(route.path);
  const creating = $derived(route.kind === 'create');
  const key = $derived(platformRouteKey(route));
  const createRouteKey = $derived(route.kind === 'create' ? key : null);

  function hasCreateIdentity(currentRoute: CreatePlatformRoute): boolean {
    return Boolean(
      currentRoute.resourceId ??
      currentRoute.pageId ??
      currentRoute.taskId ??
      currentRoute.sessionId,
    );
  }

  function needsCreatePreparation(
    currentRoute: CreatePlatformRoute,
    hasDialogueSessions: boolean,
    verified: ReadonlySet<string>,
    rememberedCreateUrl: string | null,
  ): boolean {
    if (currentRoute.newTask || isBarePageRoute(currentRoute)) {
      return true;
    }
    if (hasDialogueSessions) {
      return !currentRoute.sessionId || !verified.has(currentRoute.sessionId);
    }
    return !hasCreateIdentity(currentRoute) && Boolean(rememberedCreateUrl);
  }

  function formatWorkErrorNotice(message: string): string {
    return /原(?:恢复)?记录已保留|原工作已保留/.test(message)
      ? message
      : `${message} 原恢复记录已保留。`;
  }

  const createPending = $derived(
    route.kind === 'create' &&
      (opening ||
        needsCreatePreparation(
          route,
          Boolean(services.dialogueSessions),
          verifiedSessions,
          work.currentUrl,
        )),
  );
  const workbenchKey = $derived(route.kind === 'create' ? workTaskKey(route) : null);
  const workbenchReady = $derived(
    creating && !DevView && !workError && !createPending && workbenchKey !== null,
  );
  const showEmptyWorkbench = $derived(
    creating && !DevView && !workError && !createPending && workbenchKey === null,
  );
  const showErrorReadingFallback = $derived(
    creating &&
      Boolean(services.dialogueSessions) &&
      Boolean(workError) &&
      route.kind === 'create' &&
      Boolean(route.pageId || route.resourceId),
  );

  onMount((): (() => void) => {
    const stopWork = services.workSession.subscribe((value): void => {
      work = value;
    });
    const stopRoute = services.navigation.subscribe((value): void => {
      url = value;
    });
    const stopSession = services.session.onInvalidate((): void => {
      active = false;
    });
    return (): void => {
      stopRoute();
      stopSession();
      stopWork();
    };
  });

  $effect((): (() => void) | undefined => {
    if (!active || !createRouteKey || DevView) {
      return undefined;
    }
    const currentRoute = untrack((): typeof route => route);
    if (currentRoute.kind !== 'create') {
      return undefined;
    }
    const rememberedUrl = untrack((): string | null => work.currentUrl);
    const alreadyReady = !needsCreatePreparation(
      currentRoute,
      Boolean(services.dialogueSessions),
      untrack((): ReadonlySet<string> => verifiedSessions),
      rememberedUrl,
    );
    if (alreadyReady) {
      return undefined;
    }
    const next = untrack((): URL => new URL(url));
    workError = '';
    opening = true;
    const from = services.navigation.checkpoint();
    const controller = new AbortController();
    void (async (): Promise<void> => {
      let destination = next;
      if (services.dialogueSessions) {
        const id = await services.dialogueSessions.open(currentRoute.sessionId, next.href);
        controller.signal.throwIfAborted();
        const updated = new Set(verifiedSessions);
        updated.add(id);
        verifiedSessions = updated;
        next.searchParams.set('sessionId', id);
        next.searchParams.delete('task');
        next.searchParams.delete('new');
        next.searchParams.sort();
      } else {
        if (!hasCreateIdentity(currentRoute) && rememberedUrl) {
          destination = new URL(rememberedUrl, next);
          destination.hash = next.hash;
        }
      }
      if (isBarePageRoute(currentRoute)) {
        const asset = await services.pageAssets.resolve(currentRoute.pageId, controller.signal);
        controller.signal.throwIfAborted();
        destination.searchParams.set('resource', asset.resourceId);
        destination.searchParams.delete('page');
        destination.searchParams.sort();
      }
      if (!controller.signal.aborted && destination.href !== from.href) {
        await services.navigation.navigate(destination, {
          replaceState: true,
          signal: controller.signal,
          from,
        });
      }
    })()
      .catch((error: unknown): void => {
        if (!controller.signal.aborted) {
          workError = formatAssetViewError(error, 'session-open');
        }
      })
      .finally((): void => {
        if (!controller.signal.aborted) {
          opening = false;
        }
      });
    return (): void => {
      controller.abort();
      opening = false;
    };
  });

  $effect((): void => {
    if (workbenchReady) {
      services.workSession.rememberCreate(url);
    }
  });

  $effect((): void => {
    if (route.kind !== 'create' && workError) {
      workError = '';
    }
  });

  $effect((): void => {
    if (!services.embedded) {
      document.title =
        route.kind === 'management' || route.kind === 'settings'
          ? '页面管理 | MetricCanvas'
          : 'MetricCanvas 指标画布';
    }
  });

  $effect((): (() => void) | undefined => {
    DevView = null;
    if (!import.meta.env.DEV) {
      return undefined;
    }
    const labs: Record<string, () => Promise<LabModule>> = {
      '/dialogue': (): Promise<LabModule> => import('./views/labs/DialogueLab.svelte'),
      '/language': (): Promise<LabModule> => import('./views/labs/LanguageLab.svelte'),
      '/apply-page': (): Promise<LabModule> => import('./views/labs/ApplyPageLab.svelte'),
    };
    let cancelled = false;
    if (labs[path]) {
      void labs[path]().then((m): void => {
        if (!cancelled) {
          DevView = m.default;
        }
      });
    }
    return (): void => {
      cancelled = true;
    };
  });
</script>

<PlatformFrame {path}>
  <ToastViewport toast={services.toast} />
  {#if !active}<div class="route-alert">
      <Alert type="error" role="alert">
        身份或服务目标已变化，请重新打开平台。原恢复记录已保留。
      </Alert>
    </div>
  {:else}
    <WorkbenchConfirmationDialog />
    {#if workError}
      <div class="work-error-banner" role="alert">
        <span>{formatWorkErrorNotice(workError)}</span>
      </div>
    {/if}
    {#if showErrorReadingFallback && route.kind === 'create'}
      <PageReading pageId={route.pageId ?? ''} resourceId={route.resourceId} editable={false} />
    {/if}
    {#if workbenchReady && workbenchKey}
      {#key workbenchKey}
        <div class="work-task">
          <PageAuthoringWorkbench
            taskUrl={new URL(url)}
            showPageInfo={route.kind === 'create' && route.showPageInfo}
          />
        </div>
      {/key}
    {:else if showEmptyWorkbench}
      <section class="empty-workbench" aria-label="页面搭建工作台">
        <h1>页面搭建工作台</h1>
        <p>尚无当前页面。点击新建页面开始创作，或从页面管理选择已有页面。</p>
        <PrimaryAction
          onclick={(): Promise<boolean> =>
            services.navigation.navigate(createHref(services.navigation.base, { newTask: true }))}
        >
          新建页面
        </PrimaryAction>
        <ToolAction onclick={(): Promise<boolean> => services.navigation.navigate(work.directory)}>
          页面管理
        </ToolAction>
      </section>
    {/if}
    {#key key}
      {#if DevView}<DevView />
      {:else if creating}{#if createPending && !workError}<p class="route-status" role="status">
            正在准备页面工作台…
          </p>{/if}
      {:else if route.kind === 'management'}<ManagementList />
      {:else if route.kind === 'settings'}<PageInfoView
          pageId={route.pageId}
          resourceId={route.resourceId}
        />
      {:else if route.kind === 'reading'}<PageReading
          pageId={route.pageId}
          resourceId={route.resourceId}
        />
      {:else if route.kind === 'invalid'}<div class="route-alert">
          <Alert type="error" role="alert">{route.message}</Alert>
        </div>
      {:else}<div class="route-alert">
          <Alert type="error" role="alert">页面不存在。</Alert>
        </div>{/if}
    {/key}
  {/if}
</PlatformFrame>

<style>
  .work-error-banner {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    padding: 12px 16px;
    color: var(--down-strong, #bf0a1c);
    background: var(--tv-color-error-bg-light, #fce3e1);
    font-size: 13px;
  }
  .route-alert {
    padding: 24px;
    max-width: 720px;
    margin: 0 auto;
  }
  .route-status {
    padding: 24px;
    margin: 0;
    color: var(--muted, #595959);
    font-size: 14px;
  }
  .empty-workbench {
    padding: 24px;
    max-width: 900px;
    margin: auto;
    font-size: 14px;
  }
  .empty-workbench h1 {
    font-size: 20px;
    line-height: 28px;
    font-weight: 600;
  }
  .empty-workbench p {
    color: #595959;
    line-height: 1.6;
  }
  .work-task {
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
</style>
