<svelte:options css="injected" />
<script lang="ts">
  import { onDestroy, untrack, setContext, getContext } from 'svelte';
  import { filterDataSourceSnapshot } from '@metriccanvas/data-execution/runtime';
  import { projectSnapshotRows, setOwnEntry } from '@metriccanvas/page/internal';
  import { compilePresentation } from '../../../runtime/src/internal';
  import {
    DISPLAY_DICTIONARIES_CONTEXT,
    type DisplayDictionariesReader,
    PRESENTATION_CONTEXT,
    SORT_ORDERS_CONTEXT,
    type SortOrdersReader,
    VALUE_SETS_CONTEXT,
    type ValueSetsReader,
  } from './context-keys';
  import type { DisplaySnapshot, FilterValues } from '../../../runtime/src';
  import { TABLE_EXPORT_ALLOWED, useRuntimeLocale } from '../../../widgets/src/internal';
  import { detailExportData } from '../table/export/prepare';
  import {
    deliverTableExport,
    TABLE_EXPORT_HANDLER,
    type TableExportHandler,
  } from '../table/export/host';
  import { createTableController } from '../table/controller';
  import { createExportController } from '../export/task-lifecycle';
  import type { Page } from '@metriccanvas/page';
  import {
    resolveDataSourceFields,
    type Component,
    type DataSnapshot,
    type TableComponent,
    type Row,
  } from '@metriccanvas/page/internal';
  import type { PageDataSnapshots } from '../../../runtime/src';
  import type { NamedDataSlots } from '../../../widgets/src';
  import type { TableRenderBinding } from '../component-dispatch/component-render';
  import { hostRenderSnapshot, displayDataSnapshot } from '../component-dispatch/widget-host-state';
  import ComponentRenderer from '../component-dispatch/ComponentRenderer.svelte';
  import RuntimeSection from '../RuntimeSection.svelte';

  const {
    page,
    components,
    snapshots,
    filters = new Map(),
    displaySnapshot,
    filterRevision,
  }: {
    page: Page;
    components: Component[];
    snapshots: PageDataSnapshots;
    filters?: FilterValues;
    displaySnapshot?: DisplaySnapshot;
    filterRevision?: number;
  } = $props();
  const presentation = $derived(
    compilePresentation({ ...page, sections: [{ id: 'detail-view', components }] }).evaluate({
      filters,
      displaySnapshot,
      filterRevision,
    }),
  );
  setContext(PRESENTATION_CONTEXT, (): typeof presentation => presentation);
  let revision = $state(0);
  let exports = $state<Record<string, { busy: boolean; error?: string }>>({});
  // Detail scope is complete/local; it shares the same state owner and pure rules.
  const controller = untrack((): ReturnType<typeof createTableController> =>
    createTableController(
      page,
      (): null => null,
      (): number => (revision += 1),
      {
        conditions: (): FilterValues => filters,
        candidateContext: (): { displayInputs: typeof displaySnapshot; filterRevision: typeof filterRevision } => ({
            displayInputs: displaySnapshot,
            filterRevision,
          }),
      },
    ),
  );
  $effect((): void => {
    void filters;
    void displaySnapshot;
    void filterRevision;
    untrack((): void => {
      for (const component of components) {
        if (component.type === 'table') {
          controller.syncColumns(component);
        }
      }
      revision += 1;
    });
  });
  const readExportHandler = getContext<(() => TableExportHandler | undefined) | undefined>(
    TABLE_EXPORT_HANDLER,
  );
  const readDisplayDictionaries = getContext<DisplayDictionariesReader | undefined>(
    DISPLAY_DICTIONARIES_CONTEXT,
  );
  const readSortOrders = getContext<SortOrdersReader | undefined>(SORT_ORDERS_CONTEXT);
  const readValueSets = getContext<ValueSetsReader | undefined>(VALUE_SETS_CONTEXT);
  const hostAllowsExport = getContext<(() => boolean) | undefined>(TABLE_EXPORT_ALLOWED);
  const readLocale = useRuntimeLocale();
  const exportController = createExportController((next): typeof next => (exports = next));
  onDestroy((): void => {
    controller.dispose();
    exportController.reset();
  });
  function searchedRows(component: TableComponent, rows: Row[]): Row[] {
    void revision;
    return controller.present(component, presentation.rows(component, rows), true, readSortOrders?.())
      .rows;
  }
  function toolbarEnabled(component: TableComponent, slot: 'search' | 'export'): boolean {
    return presentation.gate(
      component.props.toolbar?.[slot] ?? {},
      undefined,
      presentation.component(component.id),
    ).enabled;
  }
  async function exportTable(component: TableComponent): Promise<void> {
    if (hostAllowsExport?.() === false || !toolbarEnabled(component, 'export')) {
      return;
    }
    controller.syncColumns(component);
    const projected = controller.project(component);
    if (!projected.props.columns.length) {
      return;
    }
    const frozen = JSON.parse(JSON.stringify(projected)) as TableComponent;
    try {
      await exportController.run(component.id, async (task): Promise<void> => {
        const exportData = detailExportData(
          page,
          frozen,
          snapshots,
          readDisplayDictionaries?.(),
          readValueSets?.(),
        );
        const { main } = exportData;
        const { snapshot } = main;
        main.snapshot = structuredClone(
          projectSnapshotRows(snapshot, searchedRows(component, snapshot.rows)),
        );
        await deliverTableExport(
          frozen,
          exportData,
          { signal: task.signal, pageId: page.id, handler: readExportHandler?.(), locale: readLocale() },
        );
      });
    } catch {
      /* Export task feedback is projected by the common controller. */
    }
  }
  function resolvedSnapshot(id: string): DataSnapshot {
    return filterDataSourceSnapshot(
      page.dataSources[id] ?? null,
      snapshots.get(id) ?? { status: 'loading' },
      readValueSets?.(),
    );
  }
  function slots(component: Component): Map<string, DataSnapshot> {
    return new Map(
      Object.entries(component.data ?? {}).map(([slot, id]): [string, DataSnapshot] => [slot, resolvedSnapshot(id)]),
    );
  }
  function data(component: Component): NamedDataSlots {
    void revision;
    const result: NamedDataSlots = {};
    for (const [slot, id] of Object.entries(component.data ?? {})) {
      const snapshot = resolvedSnapshot(id);
      let ready = displayDataSnapshot(snapshot);
      if (component.type === 'table' && slot === 'main') {
        ready = projectSnapshotRows(ready, ready.rows);
        const rows = controller.present(
          component,
          presentation.rows(component, ready.rows),
          component.props.pagination?.mode !== 'local',
          readSortOrders?.(),
        ).rows;
        ready = projectSnapshotRows(ready, rows);
      }
      const displayDictionaries = readDisplayDictionaries?.();
      setOwnEntry(result, slot, {
        snapshot: ready,
        sourceStatus: snapshot.status,
        fields: resolveDataSourceFields(page.dataSources[id]),
        ...(displayDictionaries ? { displayDictionaries } : {}),
      });
    }
    return result;
  }
  function localRowCount(component: TableComponent, source: DataSnapshot): number {
    if (source?.status !== 'ready') {
      return 0;
    }
    return searchedRows(component, source.rows).length;
  }
  function table(component: Component): TableRenderBinding | undefined {
    if (component.type !== 'table') {
      return undefined;
    }
    void revision;
    const source = resolvedSnapshot(component.data.main);
    const pagination = component.props.pagination;
    return controller.binding(component, {
      filterOptions: {},
      paginationConfig: pagination,
      toolbarEnabled: {
        search: toolbarEnabled(component, 'search'),
        export: toolbarEnabled(component, 'export'),
      },
      onexport: (): void => {
        void exportTable(component);
      },
      oncancelexport: (): void => exportController.cancel(component.id),
      exporting: exports[component.id]?.busy,
      exportError: exports[component.id]?.error,
      pagination:
        pagination?.mode === 'local'
          ? {
              pageSize: controller.view(component).pageSize,
              totalCount: localRowCount(component, source),
            }
          : undefined,
      oncellselect: (): void => {},
    });
  }
</script>

<!-- Detail components use the same layout owner as main-page components,
     including declared span, chart drawing space and direct component boxes. -->
<div class="detail-layout">
  <RuntimeSection section={{
    id: 'detail-view',
    container: 'plain',
    components: presentation.sections[0]?.components ?? [],
  }}>
    {#snippet componentContent(component: Component)}
      <ComponentRenderer
        {component}
        data={data(component)}
        snapshot={hostRenderSnapshot(component, slots(component))}
        pageSnapshots={snapshots}
        table={table(component)}
      />
    {/snippet}
  </RuntimeSection>
</div>

<style>
  .detail-layout {
    width: 100%;
    min-width: 0;
    flex: none;
    container: mc-runtime / inline-size;
  }
</style>
