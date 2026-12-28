<script lang="ts">
  import { onMount, setContext, untrack } from 'svelte';
  import { Alert } from '@metriccanvas/ui';
  import PrimaryAction from './PrimaryAction.svelte';
  import {
    createHref,
    isBarePageRoute,
    isBoundCurrentTask as matchBoundCurrentTask,
    platformRouteKey,
    resolvePlatformRoute,
  } from './integration/routes';
  import ToolAction from './ToolAction.svelte';
  import { formatAssetViewError } from './page-assets/error-guidance';
  import { PLATFORM_CONTEXT, type PlatformServices } from './integration/services';
  import { selectMountedWorkTasks } from './integration/work-session';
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
  let restored = $state(false);
  let opening = $state(false);
  let workError = $state('');
  let DevView = $state<import('svelte').Component | null>(null);
  let busyTaskKeys = $state.raw<ReadonlySet<string>>(new Set());
  const route = $derived(resolvePlatformRoute(url, services.navigation.base).route);
  const urlOrigin = $derived(url.origin);
  const path = $derived(route.path);
  const creating = $derived(route.kind === 'create');
  const key = $derived(platformRouteKey(route));
  const createRouteKey = $derived(route.kind === 'create' ? key : null);
  const mountedTasks = $derived(
    selectMountedWorkTasks({
      tasks: work.tasks,
      current: work.current,
      creating,
      busyKeys: busyTaskKeys,
    }),
  );
  function updateTaskBusy(taskKey: string, busy: boolean): void {
    if (busyTaskKeys.has(taskKey) === busy) {
      return;
    }
    const next = new Set(busyTaskKeys);
    if (busy) {
      next.add(taskKey);
    } else {
      next.delete(taskKey);
    }
    busyTaskKeys = next;
  }
  function formatWorkErrorNotice(message: string): string {
    return /原(?:恢复)?记录已保留|原工作已保留/.test(message)
      ? message
      : `${message} 原恢复记录已保留。`;
  }
  function isBoundCurrentTask(
    currentRoute: Extract<ReturnType<typeof resolvePlatformRoute>['route'], { kind: 'create' }>,
    currentUrl: URL,
  ): boolean {
    return matchBoundCurrentTask({
      currentRoute,
      currentUrl,
      base: services.navigation.base,
      currentTaskKey: work.current,
      tasks: work.tasks,
      requireSessionId: Boolean(services.dialogueSessions),
    });
  }
  async function recoverWorkSession(): Promise<void> {
    try {
      await services.workSession.reset();
      workError = '';
      restored = true;
    } catch (error) {
      workError = formatAssetViewError(error, 'session-open');
    }
  }
  onMount((): (() => void) => {
    const stopWork = services.workSession.subscribe((value): void => {
      work = value;
    });
    void services.workSession
      .restore()
      .then((): void => {
        restored = true;
      })
      .catch((error: unknown): void => {
        workError = formatAssetViewError(error, 'session-open');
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
    if (!active || !restored) {
      return undefined;
    }
    if (!createRouteKey || DevView) {
      return undefined;
    }
    const currentRoute = untrack((): typeof route => route);
    if (currentRoute.kind !== 'create') {
      return undefined;
    }
    const next = untrack((): URL => new URL(url));
    if (untrack((): boolean => isBoundCurrentTask(currentRoute, next))) {
      return undefined;
    }
    workError = '';
    opening = true;
    const from = services.navigation.checkpoint();
    const controller = new AbortController();
    void (async (): Promise<void> => {
      if (services.dialogueSessions) {
        const id = await services.dialogueSessions.open(currentRoute.sessionId, next.href);
        controller.signal.throwIfAborted();
        next.searchParams.set('sessionId', id);
        next.searchParams.delete('task');
        next.searchParams.delete('new');
        next.searchParams.sort();
      }
      if (isBarePageRoute(currentRoute)) {
        const asset = await services.pageAssets.resolve(currentRoute.pageId, controller.signal);
        controller.signal.throwIfAborted();
        next.searchParams.set('resource', asset.resourceId);
        next.searchParams.delete('page');
      }
      const target = await services.workSession.open(next, controller.signal);
      const destination = new URL(target, next);
      destination.hash = next.hash;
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
    const known = new Set(work.tasks.map((task): string => task.key));
    let changed = false;
    for (const busyKey of busyTaskKeys) {
      if (!known.has(busyKey)) {
        changed = true;
        break;
      }
    }
    if (changed) {
      busyTaskKeys = new Set([...busyTaskKeys].filter((busyKey): boolean => known.has(busyKey)));
    }
  });
  $effect((): void => {
    if (restored && route.kind !== 'create' && workError) {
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
        {#if !restored}
          <ToolAction onclick={recoverWorkSession}>重置会话记录并继续</ToolAction>
        {/if}
      </div>
    {/if}
    {#if creating && services.dialogueSessions && (opening || workError) && route.kind === 'create' && (route.pageId || route.resourceId)}<PageReading
        pageId={route.pageId ?? ''}
        resourceId={route.resourceId}
        editable={false}
      />{/if}
    {#if restored}
      <div
        class="work-stack"
        class:work-stack-hidden={!creating || !work.current || !!DevView || opening || !!workError}
      >
        {#each mountedTasks as task (task.key)}
          <div
            class="work-task"
            hidden={work.current !== task.key || !!DevView || opening || !!workError}
          >
            <PageAuthoringWorkbench
              taskUrl={new URL(task.url, urlOrigin)}
              showPageInfo={route.kind === 'create' &&
                route.showPageInfo &&
                work.current === task.key}
              active={creating && work.current === task.key && !DevView && !opening && !workError}
              onBusyChange={(busy): void => updateTaskBusy(task.key, busy)}
            />
          </div>
        {/each}
      </div>
      {#if creating && !work.current && !DevView && !opening && !workError}
        <section class="empty-workbench" aria-label="页面搭建工作台">
          <h1>页面搭建工作台</h1>
          <p>尚无当前页面。点击新建页面开始创作，或从页面管理选择已有页面。</p>
          <PrimaryAction
            onclick={(): Promise<boolean> =>
              services.navigation.navigate(createHref(services.navigation.base, { newTask: true }))}
          >
            新建页面
          </PrimaryAction>
          <ToolAction
            onclick={(): Promise<boolean> => services.navigation.navigate(work.directory)}
          >
            页面管理
          </ToolAction>
        </section>
      {/if}
    {/if}
    {#key key}
      {#if DevView}<DevView />
      {:else if creating}{#if !restored && !workError}<p role="status">正在恢复工作会话…</p>{/if}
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
  .work-stack {
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
  .work-stack.work-stack-hidden {
    display: none;
  }
  .work-task {
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
  .work-task[hidden] {
    display: none;
  }
</style>
