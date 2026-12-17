<svelte:options css="injected" />
<script lang="ts">
  import { setContext, untrack } from 'svelte';
  import { REGION_MAP_CONTEXT, type MapViewport, type RegionMapContext } from '../region-map';
  import { compilePresentation } from '../../../runtime/src/internal';
  import { PRESENTATION_CONTEXT } from '../surface/context-keys';
  import { chartOptionPaths, engineUiMessages, normalizeLocale } from '@metriccanvas/page/internal';
  import {
    CHART_OPTION_PATHS,
    EXPORT_SCALE_CONTEXT,
    RUNTIME_LOCALE_CONTEXT,
    STATIC_EXPORT_CONTEXT,
  } from '../../../widgets/src/internal';
  import {
    SOURCE_FILTER_CONTEXT,
    sourceFilterSelection,
    type SourceFilterReader,
    type SourceFilterBinding,
  } from '../dashboard/source-filter-context';
  import FilterBar from '../filters/FilterBar.svelte';
  import { compatibilityHeaderSection } from '../ioc-header/render-plan';
  import { iocHeaderDeclaration, resolvePageCompatibility } from '@metriccanvas/page/internal';
  import { resolvedIocHeader } from '../ioc-header/model';
  import { placeHeaderFilterRows, selectHeaderFilters } from '../ioc-header/filter-groups';
  import { visibleFilterDeclarations } from '../filters/filter-bar';
  import { projectFieldSelections, type Component } from '@metriccanvas/page/internal';
  import { headerPeriod } from '../report-date-header';
  import {
    exportComponentData,
    exportComponentSnapshot,
    exportComponentMap,
    type ExportRenderState,
  } from './export-render-state';
  import { buildExportMountPlan, sliceSectionsForMount } from '../report-export/export-mount-plan';
  import ComponentRenderer from '../component-dispatch/ComponentRenderer.svelte';
  import RuntimeSection from '../RuntimeSection.svelte';
  import type { NestedComponentRender, TableRenderBinding } from '../component-dispatch/component-render';
  const {
    state: inputState,
    width,
    padding,
    gap,
    scale = 2,
    initialMountStep,
  }: {
    state: ExportRenderState;
    width: number;
    padding: string;
    gap: string;
    scale?: number;
    initialMountStep?: number;
  } = $props();
  const exportState = $derived({
    ...inputState,
    page: projectFieldSelections({ ...inputState.page, detailViews: undefined }, inputState.filters),
  });
  const presentation = $derived(
    compilePresentation(exportState.page).evaluate({
      filters: exportState.filters,
      filterRevision: exportState.filterRevision,
      displaySnapshot: exportState.displaySnapshot,
    }),
  );
  const frozenMap = $derived({
    geography: exportState.geography,
    displayNames: exportState.displayNames,
  });
  setContext<RegionMapContext>(REGION_MAP_CONTEXT, {
    adapter: (): typeof frozenMap => frozenMap,
    overrides: (): typeof exportState.page.mapOverrides => exportState.page.mapOverrides,
    selection: (): ExportRenderState['regionSelection'] => exportState.regionSelection,
    frozenViewport: (key): MapViewport | undefined => exportState.viewports?.get(key),
  });
  setContext(PRESENTATION_CONTEXT, (): typeof presentation => presentation);
  type ExportFilter = Pick<SourceFilterBinding, 'declaration' | 'values' | 'level' | 'candidates'> & {
    onchange: () => void;
    onretry: () => void;
  };
  setContext<SourceFilterReader>(SOURCE_FILTER_CONTEXT, (id): ExportFilter | undefined => {
    const declaration = exportState.page.filters?.find((filter): boolean => filter.id === id);
    if (declaration?.type !== 'dimension' || !declaration.candidates) {
      return undefined;
    }
    return {
      declaration,
      ...sourceFilterSelection(exportState.filters, id),
      candidates: exportState.sourceCandidates?.get(id) ?? { status: 'unavailable' },
      onchange: (): void => {},
      onretry: (): void => {},
    };
  });
  setContext(CHART_OPTION_PATHS, (): ReturnType<typeof chartOptionPaths> => chartOptionPaths(exportState.page));
  setContext(RUNTIME_LOCALE_CONTEXT, (): string => normalizeLocale(exportState.locale));
  setContext(STATIC_EXPORT_CONTEXT, true);
  setContext(
    EXPORT_SCALE_CONTEXT,
    untrack((): number => scale),
  );
  const ui = $derived(engineUiMessages(exportState.locale));
  function table(component: Component): TableRenderBinding | undefined {
    return component.type === 'table'
      ? {
          view: exportState.tables[component.id] ?? { pageIndex: 0, sort: [], headerFilters: {} },
          filterOptions: {},
          paginationConfig: { mode: 'none' },
          onpage: (): void => {},
          onpagesize: (): void => {},
          onsort: (): void => {},
          onheaderfilter: (): void => {},
          oncellselect: (): void => {},
        }
      : undefined;
  }
  const legacyHeader = $derived(compatibilityHeaderSection(exportState.page, true));
  const compat = $derived(resolvePageCompatibility(exportState.page));
  const header = $derived(iocHeaderDeclaration(exportState.page));
  const headerPlacement = $derived(
    header?.filterRows
      ? placeHeaderFilterRows(
          visibleFilterDeclarations(selectHeaderFilters(presentation.filters, header.filterIds)),
          header.filterRows,
        )
      : undefined,
  );
  const nested: NestedComponentRender = {
    summarySnapshot: (c): ExportRenderState['summaries'][string] => exportState.summaries[c.id],
    map: (c): ReturnType<typeof exportComponentMap> => exportComponentMap(exportState, c),
    data: (c): ReturnType<typeof exportComponentData> => exportComponentData(exportState, c),
    snapshot: (c): ReturnType<typeof exportComponentSnapshot> => exportComponentSnapshot(exportState, c),
    table,
    onchartclick: (): undefined => undefined,
    onmetriclink: (): undefined => undefined,
    metricHref: (): () => undefined => (): undefined => undefined,
  };
  const mountPlan = $derived(buildExportMountPlan(presentation.sections));
  let mountedSteps = $state(untrack((): number | undefined => initialMountStep));
  const visibleSections = $derived(
    mountedSteps === undefined
      ? presentation.sections
      : sliceSectionsForMount(presentation.sections, mountPlan, mountedSteps),
  );
  export function totalMountSteps(): number {
    return mountPlan.length;
  }
  export function setMountedSteps(steps: number): void {
    mountedSteps = steps;
  }
</script>
<div
  class="export-view"
  data-page-layout-form={compat.layout}
  data-export-view
  style:width={`${width}px`}
  style:padding={padding}
>
  {#snippet iocStaticControls(id:string,readOnly:boolean)}
    <FilterBar
      iocHeader
      timeContext={{ snapshot: exportState.displaySnapshot, revision: exportState.filterRevision }}
      declarations={(exportState.page.filters ?? []).filter((f): boolean => f.id === id)}
      values={exportState.filters}
      candidates={new Map()}
      {readOnly}
      ondimension={(): void => {}}
      ontimerange={(): void => {}}
      ontimepoint={(): void => {}}
      onboolean={(): void => {}}
      onnumberrange={(): void => {}}
      onsearch={(): void => {}}
    />
  {/snippet}
  {#snippet componentContent(component:Component)}
    <div data-export-component={component.id}>
      <ComponentRenderer
        {component}
        iocHeader={header
          ? {
              model: resolvedIocHeader(header),
              filterIds: headerPlacement?.primary.map((filter): string => filter.id) ?? header.filterIds ?? [],
              filterRows: headerPlacement?.filterRows,
              controls: iocStaticControls,
              note: header.note,
              readOnly: true,
            }
          : undefined}
        data={exportComponentData(exportState, component)}
        snapshot={exportComponentSnapshot(exportState, component)}
        filterGroupValue={(groupComponent): string | undefined => {
          if (groupComponent.type !== 'filterGroup') {
            return undefined;
          }
          const value = exportState.filters.get(groupComponent.props.filterId);
          return value?.type === 'dimension' ? value.values[0] : undefined;
        }}
        pageSnapshots={exportState.snapshots}
        map={exportComponentMap(exportState, component)}
        exportMode={true}
        {nested}
        table={table(component)}
        summarySnapshot={component.type === 'aiSummary' ? exportState.summaries[component.id] : undefined}
        headerPeriod={(reportHeader): string | undefined =>
          headerPeriod(
            reportHeader.props,
            exportState.page.filters ?? [],
            exportState.filters,
            compat.legacyReportHeaderPeriod,
          )}
      />
    </div>
  {/snippet}
  {#if legacyHeader}<RuntimeSection section={legacyHeader} {componentContent}/>{/if}
  <div class="export-content" style:gap={gap}>
  {#each exportState.page.filters ?? [] as filter}{#if filter.type === 'timeRange' &&
    filter.display === 'period' &&
    !header?.filterIds?.includes(filter.id)}{@const applied=exportState.filters.get(filter.id)}{#if applied?.type === 'timeRange'}<p data-export-period>{filter.label ?? ui.periodLabel}{ui.colon}{applied.from}{ui.rangeTo}{applied.to}</p>{/if}{/if}{/each}
  {#each visibleSections as section (section.id)}
    <RuntimeSection {section} {componentContent}/>
  {/each}
  </div>
</div>
<style>
  .export-view { display:flex; flex-direction:column; box-sizing:border-box; color:var(--mc-color-text,#191919); background:inherit; }
  .export-content { display:flex; flex-direction:column; min-width:0; }
  [data-export-component] { display:contents; }
  .export-view :global(*) { box-sizing:border-box; animation:none!important; transition:none!important; }
</style>
