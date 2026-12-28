<script lang="ts">
  import { onMount, tick } from 'svelte';
  import PrimaryAction from '../PrimaryAction.svelte';
  import type { PageInfoRecord } from '../integration/contract';
  import { Alert, Dialog, Grid, Input, Pagination, Tag } from '@metriccanvas/ui';
  import StatusColumnFilter from '../StatusColumnFilter.svelte';
  import {
    createHref,
    managementHref,
    readingHref,
    resolvePlatformRoute,
    settingsHref,
  } from '../integration/routes';
  import ToolAction from '../ToolAction.svelte';
  import { usePlatformServices } from '../integration/services';
  import type { AssetSummary } from '../page-assets/contract';
  import { formatAssetViewError } from '../page-assets/error-guidance';
  import { createAssetManagement } from '../page-assets/management';
  import { emitPlatformDiagnostic } from '../platform-diagnostics';
  import { confirmRemoveManagedAsset } from './management-actions';
  import { formatManagementDate } from './management-date';

  const services = usePlatformServices();
  const { pageAssets } = services;
  const { navigate } = services.navigation;
  const initial = services.navigation.current();
  let infoCache = $state.raw<Record<string, PageInfoRecord>>({});
  let pages = $state<AssetSummary[]>([]);
  let loading = $state(true);
  let error = $state('');
  let total = $state(0);
  let keyword = $state('');
  let pendingRemoval = $state<AssetSummary | null>(null);
  let removing = $state(false);
  let removalError = $state('');
  const initialRoute = resolvePlatformRoute(initial, services.navigation.base).route;
  const pageNo = initialRoute.kind === 'management' ? initialRoute.page : 1;
  const status = initialRoute.kind === 'management' ? initialRoute.state : '';
  const recordManager = createAssetManagement(
    pageAssets,
    undefined,
    services.session.readConfig,
    services.workSession.canMutate,
  );
  let list: HTMLElement;
  let request = 0;
  const controller = new AbortController();

  const edit = (page: AssetSummary): string =>
    createHref(services.navigation.base, { resourceId: page.resourceId });
  const read = (page: AssetSummary): string =>
    readingHref(services.navigation.base, page.pageId, page.resourceId);

  function pageAccessPath(page: AssetSummary): string | undefined {
    const info = infoCache[page.resourceId];
    if (info && info.accessPath !== undefined) {
      return info.accessPath;
    }
    if (page.pageUrl !== undefined) {
      return page.pageUrl ?? '';
    }
    return undefined;
  }

  const hasAccessPath = $derived(pages.some((page): boolean => pageAccessPath(page) !== undefined));

  const visiblePages = $derived.by((): AssetSummary[] => {
    const q = keyword.trim().toLowerCase();
    if (!q) {
      return pages;
    }
    return pages.filter((page): boolean => {
      const title = pageTitle(page).toLowerCase();
      const desc = (
        infoCache[page.resourceId]?.description ??
        page.description ??
        ''
      ).toLowerCase();
      return title.includes(q) || desc.includes(q) || page.pageId.toLowerCase().includes(q);
    });
  });

  const columns = $derived([
    { key: 'name', label: '页面', width: hasAccessPath ? '34%' : '46%' },
    ...(hasAccessPath ? [{ key: 'accessPath', label: '可访问路径', width: '18%' }] : []),
    { key: 'state', label: '状态', width: '12%' },
    { key: 'updated', label: '最近修改', width: '16%' },
    { key: 'actions', label: '操作', width: hasAccessPath ? '20%' : '26%' },
  ]);

  async function change(page: number, state: string): Promise<void> {
    await navigate(managementHref(services.navigation.base, page, state));
  }

  onMount((): (() => void) => {
    const old = services.workSession.snapshot();
    void load().then(async (): Promise<void> => {
      await tick();
      if (controller.signal.aborted || error) {
        return;
      }
      const previous = new URL(old.directory, initial);
      const sameDirectory =
        previous.pathname === initial.pathname &&
        ['page', 'state'].every(
          (key): boolean =>
            (previous.searchParams.get(key) ?? '') === (initial.searchParams.get(key) ?? ''),
        );
      if (!sameDirectory) {
        return;
      }
      const target = [...list.querySelectorAll<HTMLElement>('[data-asset-focus]')].find(
        (element): boolean => element.dataset.assetFocus === old.focus,
      );
      target?.focus({ preventScroll: true });
      list.scrollTop = old.scroll;
    });
    const stop = services.navigation.registerGuard(
      async (): Promise<boolean> => {
        try {
          await services.workSession.rememberDirectory(
            services.navigation.current(),
            list.scrollTop,
            (document.activeElement as HTMLElement)?.dataset.assetFocus ?? null,
          );
        } catch (cause) {
          emitPlatformDiagnostic(
            'warn',
            '[MetricCanvas][management] 记录目录浏览位置失败，已跳过并继续跳转：',
            cause,
          );
        }
        return true;
      },
      (): false => false,
    );
    return (): void => {
      request++;
      controller.abort();
      stop();
    };
  });

  const displayDate = formatManagementDate;

  async function load(): Promise<void> {
    const id = ++request;
    loading = true;
    error = '';
    try {
      const result = await pageAssets.list(
        {
          page: pageNo,
          pageSize: 20,
          layout: 'dashboard',
          includeDefinition: !services.hasCustomPageInfo,
          ...(status === 'draft' || status === 'published' ? { state: status } : {}),
        },
        controller.signal,
      );
      if (id === request) {
        pages = result.items;
        total = result.total;
        if (services.hasCustomPageInfo) {
          await loadInfo(result.items, id);
        } else {
          infoCache = {};
        }
      }
    } catch (cause) {
      if (id === request) {
        error = formatAssetViewError(cause, 'directory');
      }
    } finally {
      if (id === request) {
        loading = false;
      }
    }
  }

  async function loadInfo(items: AssetSummary[], id: number): Promise<void> {
    const results = await Promise.allSettled(
      items.map((page): Promise<PageInfoRecord> => services.pageInfo.read(page, controller.signal)),
    );
    if (id !== request || controller.signal.aborted) {
      return;
    }
    const values = results.flatMap((result): PageInfoRecord[] =>
      result.status === 'fulfilled' ? [result.value] : [],
    );
    infoCache = Object.fromEntries(
      values.map((value): [string, PageInfoRecord] => [value.resourceId, value]),
    );
  }

  function pageTitle(page: AssetSummary): string {
    return infoCache[page.resourceId]?.title ?? page.title ?? page.pageId;
  }

  function askRemove(page: AssetSummary): void {
    if (removing) {
      return;
    }
    removalError = '';
    pendingRemoval = page;
  }

  function cancelRemove(): void {
    if (removing) {
      return;
    }
    pendingRemoval = null;
    removalError = '';
  }

  async function removePage(): Promise<void> {
    const target = pendingRemoval;
    if (!target || removing) {
      return;
    }
    removing = true;
    removalError = '';
    try {
      const result = await confirmRemoveManagedAsset(
        { pageId: target.pageId, resourceId: target.resourceId },
        { pageNo, currentPageCount: pages.length },
        {
          remove: (asset): ReturnType<typeof recordManager.remove> => recordManager.remove(asset),
          forgetAsset: (asset): Promise<void> => services.workSession.forgetAsset(asset),
          goToPage: (nextPage): Promise<void> => change(nextPage, status),
          reload: load,
        },
      );
      if (controller.signal.aborted) {
        return;
      }
      if (!result.ok) {
        removalError = result.error;
        return;
      }
      pendingRemoval = null;
    } catch (cause) {
      if (!controller.signal.aborted) {
        removalError = formatAssetViewError(cause, 'directory');
      }
    } finally {
      if (!controller.signal.aborted) {
        removing = false;
      }
    }
  }
</script>

{#snippet statusHeader()}
  <StatusColumnFilter value={status} onchange={(value): Promise<void> => change(1, value)} />
{/snippet}

<section bind:this={list} class="management">
  <header><h1>页面管理</h1></header>
  <div class="management-panel">
    <div class="table-toolbar" aria-label="页面目录操作">
      <PrimaryAction
        onclick={(): Promise<boolean> =>
          navigate(createHref(services.navigation.base, { newTask: true }))}
      >
        新建页面
      </PrimaryAction>
      <div class="search-box">
        <Input
          label="搜索页面"
          placeholder="搜索页面名称或描述…"
          value={keyword}
          oninput={(value): string => (keyword = value)}
        />
      </div>
      <ToolAction icon="refresh" disabled={loading} onclick={load}>刷新</ToolAction>
    </div>
    <Grid
      responsive="stack"
      rows={visiblePages}
      headers={{ state: statusHeader }}
      {columns}
      rowKey={(page): string => page.resourceId}
      {loading}
      {error}
      emptyText={keyword.trim()
        ? '未找到匹配的页面，可清空搜索词重试。'
        : '当前筛选下暂无页面，可新建页面。'}
      label="页面目录"
    >
      {#snippet cell(page, column)}
        {#if column.key === 'name'}
          {@const title = pageTitle(page)}
          {@const desc = infoCache[page.resourceId]?.description ?? page.description}
          <div class="page-cell">
            <a data-asset-focus={page.resourceId} class="page-title" href={edit(page)} {title}>
              {title}
            </a>
            {#if desc}
              <p class="directory-description" title={desc}>{desc}</p>
            {/if}
          </div>
        {:else if column.key === 'accessPath'}
          {@const accessPath = pageAccessPath(page) ?? ''}
          <span class="directory-description" title={accessPath || undefined}>
            {accessPath || '—'}
          </span>
        {:else if column.key === 'state'}
          <Tag type={page.state === 'published' ? 'success' : 'info'}>
            {#if page.state === 'published'}已发布{:else if page.state === 'draft'}草稿{:else}状态待核实{/if}
          </Tag>
        {:else if column.key === 'updated'}
          <time datetime={page.updatedAt}>{displayDate(page.updatedAt)}</time>
        {:else}
          <div class="actions">
            <a class="row-action" href={read(page)}>查看</a>
            <a class="row-action" href={edit(page)}>编辑</a>
            <a
              class="row-action"
              href={settingsHref(services.navigation.base, page.pageId, page.resourceId)}
            >
              基本信息
            </a>
            <button
              type="button"
              class="row-action row-action-danger"
              disabled={removing}
              onclick={(): void => askRemove(page)}
            >
              删除
            </button>
          </div>
        {/if}
      {/snippet}
    </Grid>
    {#if error}<ToolAction onclick={load}>重试</ToolAction>{/if}
    <div class="pagination">
      <Pagination
        page={pageNo}
        {total}
        disabled={loading}
        onchange={(page): Promise<void> => change(page, status)}
      />
    </div>
  </div>
  {#if pendingRemoval}
    {@const targetTitle = pageTitle(pendingRemoval)}
    <Dialog open title="删除页面" onclose={cancelRemove}>
      <p class="confirm-copy">
        确定删除页面「{targetTitle}」吗？删除后将从页面目录移除，未保存的本地草稿也会一并清除且不可恢复。
      </p>
      {#if removalError}
        <div class="confirm-error">
          <Alert type="error" compact role="alert">{removalError}</Alert>
        </div>
      {/if}
      {#snippet footer()}
        <ToolAction disabled={removing} onclick={cancelRemove}>取消</ToolAction>
        <PrimaryAction variant="danger" disabled={removing} onclick={removePage}>
          {removing ? '删除中…' : '确认删除'}
        </PrimaryAction>
      {/snippet}
    </Dialog>
  {/if}
</section>

<style>
  .management {
    height: 100%;
    overflow: auto;
    padding: 24px;
    font-size: 14px;
    line-height: 1.5;
    color: #191919;
  }
  header {
    margin-bottom: 24px;
  }
  h1 {
    font-size: 20px;
    line-height: 28px;
    font-weight: 600;
    margin: 0;
  }
  .management-panel {
    padding: 24px;
    background: #fff;
    border-radius: 8px;
    min-width: 0;
  }
  .table-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    margin-bottom: 16px;
  }
  .search-box {
    flex: 1 1 220px;
    max-width: 320px;
    margin-left: auto;
  }
  .page-cell {
    min-width: 0;
  }
  .page-title {
    font-weight: 500;
  }
  .actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 12px;
  }
  a {
    color: #191919;
    text-decoration: none;
    overflow-wrap: anywhere;
  }
  a:hover {
    text-decoration: underline;
  }
  .row-action {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    padding: 0;
    border: 0;
    background: transparent;
    color: #1476ff;
    font: inherit;
    font-size: 14px;
    line-height: 20px;
    white-space: nowrap;
    cursor: pointer;
  }
  .row-action:hover {
    color: #0f5ed4;
  }
  .row-action-danger {
    color: #d93025;
  }
  .row-action-danger:hover {
    color: #b3261e;
    text-decoration: underline;
  }
  .row-action:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  a:focus-visible,
  .row-action:focus-visible {
    outline: 2px solid #1476ff;
    outline-offset: 2px;
    border-radius: 2px;
  }
  .confirm-copy {
    margin: 0;
    color: #191919;
  }
  .confirm-error {
    margin-top: 12px;
  }
  .pagination {
    display: flex;
    justify-content: flex-end;
    margin-top: 24px;
  }
  time {
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }
  .directory-description {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    overflow-wrap: anywhere;
    margin: 2px 0 0;
    color: #808080;
    font-size: 12px;
    line-height: 18px;
  }
  @media (max-width: 700px) {
    .management {
      padding: 16px;
    }
    .management-panel {
      padding: 16px;
    }
    header {
      margin-bottom: 16px;
    }
    .search-box {
      max-width: none;
      margin-left: 0;
    }
    .pagination {
      margin-top: 16px;
      justify-content: flex-start;
    }
    .management :global(td[data-column='updated']::before) {
      display: block;
      content: attr(data-label);
      font-size: 12px;
      color: #808080;
      margin-bottom: 4px;
    }
  }
</style>
