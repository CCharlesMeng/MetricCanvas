<svelte:options css="injected" />
<script lang="ts">
  import { getContext, onDestroy, tick, untrack } from 'svelte';
  import { type DataSnapshot, resolveDataSourceFields, type Row } from '@metriccanvas/page/internal';
  import type { RowTableInstance } from '../../../../runtime/src/internal';
  import {
    DISPLAY_DICTIONARIES_CONTEXT,
    type DisplayDictionariesReader,
  } from '../../surface/context-keys';
  import { createTableController } from '../controller';
  import { Table, type MainDataSlots } from '../../../../widgets/src';
  import { createRetainedScreenData } from '../../component-dispatch/retained-screen-data';
  import TableDataDiagnostic from './TableDataDiagnostic.svelte';
  import { usableTableProgress } from '../screen-progress';
  const retainedData = createRetainedScreenData();
  const readDisplayDictionaries = getContext<DisplayDictionariesReader | undefined>(
    DISPLAY_DICTIONARIES_CONTEXT,
  );
  let content = $state<HTMLDivElement>();
  let pageRequested = false;

  const {
    instance,
    readRevision,
    onretry,
  }: { instance: RowTableInstance; readRevision: () => number; onretry: () => void } = $props();
  let localRevision = $state(0);
  const controller = untrack((): ReturnType<typeof createTableController> =>
    createTableController(
      instance.page,
      (): NonNullable<RowTableInstance['stream']> | null => instance.stream ?? null,
      (): number => localRevision++,
      {
        conditions: (): RowTableInstance['filters'] => instance.filters,
        candidateContext: (): {
            displayInputs: RowTableInstance['displaySnapshot'];
            filterRevision: RowTableInstance['filterRevision'];
          } => ({ displayInputs: instance.displaySnapshot, filterRevision: instance.filterRevision }),
      },
    ),
  );
  onDestroy((): void => controller.dispose());
  // An explicit call retains dependency tracking when consumers compress with pure_getters.
  const snapshot = $derived.by((): DataSnapshot | undefined => {
    readRevision();
    return instance.snapshots.get(instance.table.data.main);
  });
  const table = $derived.by((): ReturnType<typeof controller.project> => {
    readRevision();
    return controller.project(instance.table);
  });
  $effect((): void => {
    readRevision();
    untrack((): void => {
      controller.syncColumns(instance.table);
      localRevision++;
    });
  });
  const remote = $derived(table.props.pagination?.mode === 'query');
  const view = $derived.by((): ReturnType<typeof controller.render> => {
    readRevision();
    void localRevision;
    return controller.render(table);
  });
  const progress = $derived.by((): ReturnType<typeof usableTableProgress> => {
    readRevision();
    return usableTableProgress(table, instance.stream?.getScreenProgress?.(table.data.main), view);
  });
  const emptyRetry = $derived.by((): (() => void) | undefined => {
    if (snapshot?.status !== 'error' || snapshot.error.code === 'DQE_CANCELLED') {
      return undefined;
    }
    return instance.stream && !progress ? onretry : undefined;
  });
  const rows = $derived.by((): Row[] => {
    void localRevision;
    const raw: Row[] = progress?.snapshot.rows ?? (snapshot?.status === 'ready' ? snapshot.rows : []);
    return remote
      ? raw
      : controller.present(table, raw, table.props.pagination?.mode !== 'local').rows;
  });
  const pagination = $derived.by((): { pageSize: number; totalCount: number } => {
    void localRevision;
    readRevision();
    const current = progress?.snapshot ?? snapshot;
    const raw = current?.status === 'ready' ? current.rows : [];
    if (remote) {
      return {
        pageSize: instance.stream?.getQueryPageSize(table.data.main) ?? 20,
        totalCount: current && 'totalCount' in current ? (current.totalCount ?? 0) : 0,
      };
    }
    return {
      pageSize: controller.view(table).pageSize,
      totalCount: controller.present(table, raw, true).totalCount,
    };
  });
  const binding = $derived.by((): ReturnType<typeof controller.binding> => {
    void localRevision;
    readRevision();
    return controller.binding(table, {
      filterOptions: {},
      paginationConfig: table.props.pagination,
      pagination,
      oncellselect(): void {},
    });
  });
  const displayDictionaries = $derived(readDisplayDictionaries?.());
  const screen = $derived(
    retainedData.read(
      table,
      {
        main: {
          fields: resolveDataSourceFields(instance.page.dataSources[table.data.main]),
          ...(displayDictionaries ? { displayDictionaries } : {}),
          sourceStatus: snapshot?.status ?? 'loading',
          snapshot: { status: 'ready', rows },
          ...(progress ? { progress: { pendingFields: progress.pendingFields } } : {}),
          diagnostics: { snapshot: snapshot ?? { status: 'loading' } },
        },
      },
      snapshot ?? { status: 'loading' },
      binding,
    ),
  );
  function changePage(index: number): void {
    pageRequested = true;
    binding.onpage?.(index);
  }
  function changePageSize(size: number): void {
    pageRequested = true;
    binding.onpagesize?.(size);
  }
  $effect((): void => {
    const pending = screen.retained || snapshot?.status === 'loading';
    if (pending || !pageRequested) {
      return;
    }
    pageRequested = false;
    void tick().then((): void =>
      content?.querySelector('tbody tr')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
  });
</script>

<TableDataDiagnostic pageId={instance.page.id} {table} {snapshot} />
{#if table.props.columns.length === 0}
  <Table
    nested
    view={{ pageIndex: 0, sort: [], headerFilters: {} }}
    props={table.props}
    data={{ main: { fields: {}, snapshot: { status: 'ready', rows: [] } } }}
  />
{:else}
  <div bind:this={content} style="display:contents" inert={screen.retained}>
  <Table
    nested
    data={screen.data as MainDataSlots}
    props={table.props}
    view={screen.table?.view ?? view}
    pagination={screen.table?.pagination ?? pagination}
    searchOption={binding.searchOption}
    onsearchoption={binding.onsearchoption}
    searchDraft={binding.searchDraft}
    onsearchdraft={binding.onsearchdraft}
    onsearch={binding.onsearch}
    onemptyretry={emptyRetry}
    onpage={changePage}
    onpagesize={changePageSize}
    onsort={binding.onsort}
  />
  </div>
{/if}
