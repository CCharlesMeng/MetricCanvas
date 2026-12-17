<svelte:options css="injected" />
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    resolveDataSourceFields,
    type DataSnapshot,
    type Row,
    type TableComponent,
  } from '@metriccanvas/page/internal';
  import { Table, type NamedDataSlots } from '../../../../widgets/src';
  import type { TableRenderBinding } from '../../component-dispatch/component-render';
  import { createRowExpansionController } from '../../../../runtime/src/internal';
  import TableDataDiagnostic from './TableDataDiagnostic.svelte';
  import ScopedTableContent from './ScopedTableContent.svelte';

  const {
    component,
    data,
    binding,
    snapshot,
  }: {
    snapshot: DataSnapshot;
    component: TableComponent;
    data: NamedDataSlots & { main: NonNullable<NamedDataSlots['main']> };
    binding: TableRenderBinding;
  } = $props();
  let revision = $state(0);
  const readRevision = (): number => revision;
  let controller = $state.raw<ReturnType<typeof createRowExpansionController>>();
  const expansionContext = $derived.by((): NonNullable<TableRenderBinding['expansion']> => {
    if (!binding.expansion) {
      throw new Error('ExpandableTable requires an expansion binding');
    }
    return binding.expansion;
  });
  const contextPage = $derived(expansionContext.page);
  const contextGateway = $derived(expansionContext.gateway);
  const scopeKey = $derived(
    JSON.stringify(
      component.props.rowExpansion?.selection
        ? [
            component.id,
            component.data,
            component.props.rowKey,
            component.props.rowExpansion,
            expansionContext.selection?.identity,
            [...expansionContext.params],
          ]
        : [component, [...expansionContext.filters], [...expansionContext.params]],
    ),
  );
  const parentViewKey = $derived(
    JSON.stringify([
      binding.view.pageIndex,
      binding.view.searchQuery,
      binding.view.headerFilters,
      binding.pagination?.pageSize,
    ]),
  );
  const safeData = $derived(
    data.main
      ? data
      : {
          main: {
            fields: resolveDataSourceFields(contextPage.dataSources[component.data.main]),
            snapshot: { status: 'ready' as const, rows: [] },
          },
        },
  );
  let previousView: string | undefined;
  let previousDefault: NonNullable<TableRenderBinding['expansion']>['defaultExpansion'];
  $effect((): () => void => {
    void scopeKey;
    const next = untrack((): ReturnType<typeof createRowExpansionController> =>
      createRowExpansionController(
        contextPage,
        component,
        contextGateway,
        {
          filters: expansionContext.filters,
          params: expansionContext.params,
          changed: (): number => revision++,
          displaySnapshot: expansionContext.displaySnapshot,
          filterRevision: expansionContext.filterRevision,
        },
      ),
    );
    controller = next;
    previousView = undefined;
    previousDefault = undefined;
    return (): void => next.dispose();
  });
  $effect((): void => {
    const current = controller;
    const key = parentViewKey;
    const rows = safeData.main.snapshot.rows;
    const loading = snapshot.status === 'loading';
    const context = expansionContext;
    const defaultExpansion = context.defaultExpansion;
    untrack((): void => {
      if (!current) {
        return;
      }
      const viewChanged = previousView !== undefined && previousView !== key;
      if (viewChanged) {
        if (component.props.rowExpansion?.selection) {
          current.invalidateCache();
        } else {
          current.clear();
        }
      }
      previousView = key;
      if (loading) {
        previousDefault = undefined;
        current.invalidateCache();
        return;
      }
      const newDefault =
        defaultExpansion &&
        (viewChanged ||
          previousDefault?.snapshot !== defaultExpansion.snapshot ||
          previousDefault.row !== defaultExpansion.row);
      previousDefault = defaultExpansion;
      current.sync(rows, context, context.selection, newDefault ? defaultExpansion.row : undefined);
    });
  });
  $effect((): void => {
    const nextSnapshot = expansionContext.displaySnapshot;
    const nextRevision = expansionContext.filterRevision;
    const current = controller;
    untrack((): void => current?.updatePresentation(nextSnapshot, nextRevision));
  });
  onDestroy((): void => controller?.dispose());
  const expansion = $derived.by((): {
    id: string;
    key: (row: Row) => string | undefined;
    expanded: (row: Row) => boolean;
    toggle: (row: Row) => void;
  } => {
    void revision;
    return {
      id: `${expansionContext.instanceId}-${component.id}-row`,
      key: (row: Row): string | undefined => controller?.keyOf(row),
      expanded: (row: Row): boolean => Boolean(controller?.get(row)),
      toggle: (row: Row): void => controller?.toggle(row),
    };
  });
</script>

<TableDataDiagnostic pageId={contextPage.id} table={component} {snapshot} />
<div data-component-id={component.id} aria-busy={snapshot.status === 'loading'} inert={snapshot.status === 'loading' && !data.main.progress}>
<Table data={safeData} props={{ ...component.props, pagination: binding.paginationConfig }} view={binding.view}
  columnCandidates={binding.columnCandidates} oncandidatepreloadvisible={binding.oncandidatepreloadvisible}
  oncandidateopen={binding.oncandidateopen} oncandidatesearch={binding.oncandidatesearch} oncandidatemore={binding.oncandidatemore} oncandidateretry={binding.oncandidateretry}
  interactionGate={binding.interactionGate} toolbarEnabled={binding.toolbarEnabled} searchOption={binding.searchOption} onsearchoption={binding.onsearchoption}
  selectedCell={binding.selectedCell} sortReset={binding.sortReset} filterOptions={binding.filterOptions} filterOptionsStatus={binding.filterOptionsStatus}
  pagination={binding.pagination} searchDraft={binding.searchDraft} exporting={binding.exporting} exportError={binding.exportError}
  onsearchdraft={binding.onsearchdraft} onsearch={binding.onsearch} onexport={binding.onexport} oncancelexport={binding.oncancelexport}
  onpage={binding.onpage} onpagesize={binding.onpagesize} onsort={binding.onsort} onheaderfilter={binding.onheaderfilter}
  oncellselect={binding.oncellselect} onlink={binding.onlink} linkHref={binding.linkHref} {expansion}>
  {#snippet expandedRow(row)}
    {@const instance = controller?.get(row)}
    {#if instance}<ScopedTableContent {instance} {readRevision} onretry={(): void => controller?.retry(row)} />{/if}
  {/snippet}
</Table>
</div>
