<script lang="ts">
  import { mount, unmount } from 'svelte';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { RuntimeSection, RuntimeSurface } from '@metriccanvas/engine/ui/composition';
  // This prototype renders static export snapshots directly for browser regression checks.
  import ExportView from '../../../../../packages/engine/runtime-ui/src/export/ExportView.svelte';
  import { parsePage } from '@metriccanvas/page';
  import { dataGateway } from '../services';
  import placement from '../../../../../packages/page/fixtures/contract-valid/ioc-header-section-placement.json';
  import sticky from '../../../../../packages/page/fixtures/contract-valid/ioc-header-section-sticky.json';
  import grouped from '../../../../../packages/page/fixtures/contract-valid/ioc-header-section-groups.json';
  import filterRows from '../../../../../packages/page/fixtures/contract-valid/ioc-header-filter-rows.json';
  import type { ExportRenderState } from '../../../../../packages/engine/runtime-ui/src/export/export-render-state';
  let mode = $state('custom');
  let backs = $state(0);
  function documentFor(selectedMode: string): unknown {
    const examples = {
      custom: placement,
      'export-groups': grouped,
      'export-filter-rows': filterRows,
    };
    const example = Object.hasOwn(examples, selectedMode)
      ? examples[selectedMode as keyof typeof examples]
      : sticky;
    const clonedDocument = structuredClone(example);
    if (selectedMode.includes('legacy')) {
      clonedDocument.schemaVersion = '6.80';
      const header = clonedDocument.sections[0].components.shift();
      if (selectedMode.includes('toolbar')) {
        return { ...clonedDocument, dashboardToolbar: { variant: 'compact' } };
      }
      if (!header) {
        throw new Error('页头示例缺少首个组件');
      }
      return { ...clonedDocument, iocHeader: header.props };
    }
    if (selectedMode === 'no-header') {
      clonedDocument.sections[0].components.shift();
    }
    return clonedDocument;
  }
  const document = $derived(documentFor(mode));
  const navigation = {
    returnContext: { entryId: 'component-acceptance', label: '返回验收入口' },
    back: (): void => {
      backs++;
    },
  };
  function shadowRuntime(node: HTMLElement): { destroy: () => void } {
    const shadow = node.attachShadow({ mode: 'open' });
    const instance = mount(RuntimeView, {
      target: shadow,
      props: { document, dataGateway, navigation },
    });
    return {
      destroy: (): void => {
        void unmount(instance);
      },
    };
  }
  function exportState(sourceDocument: unknown, hidden: boolean): ExportRenderState {
    const parsed = parsePage(sourceDocument);
    if (!parsed.ok) {
      throw Error(JSON.stringify(parsed.errors));
    }
    const filters: ExportRenderState['filters'] =
      parsed.page.id === filterRows.id
        ? new Map([
            ['show-audit', { type: 'boolean', value: true }],
            ['include-audit', { type: 'boolean', value: true }],
          ])
        : new Map([
            ['team', { type: 'dimension', dimension: 'team', values: ['B'] }],
            ['show-header', { type: 'boolean', value: !hidden }],
          ]);
    return {
      page: parsed.page,
      currentYear: 2026,
      filters,
      snapshots: new Map(),
      tables: {},
      headerFilters: {},
      summaries: {},
    };
  }
</script>
<label>验收模式<select bind:value={mode}>
  <option value="custom">定制分区布局</option><option value="nested">嵌套滚动</option>
  <option value="shadow">ShadowRoot</option><option value="mount-scroll">公共页头与 Mount 滚动区域</option><option value="legacy-root">旧根级</option>
  <option value="legacy-toolbar">旧工具栏</option><option value="no-header">新页无页头</option>
  <option value="export">静态导出</option><option value="export-hidden">条件隐藏导出</option>
  <option value="export-groups">分组导出</option><option value="export-legacy-root">旧根级导出</option>
  <option value="export-legacy-toolbar">旧工具栏导出</option>
  <option value="export-filter-rows">筛选行导出</option>
</select></label>
<output>返回次数：{backs}</output>
{#key mode}
  {#if mode === 'shadow'}
    <div use:shadowRuntime data-shadow-host></div>
  {:else if mode === 'mount-scroll'}
    <div class="mount-shell">
      <header data-public-header>集成应用公共页头</header>
      <div class="nested" data-mount-scroll><div use:shadowRuntime></div></div>
    </div>
  {:else if mode.startsWith('export')}
    <ExportView state={exportState(document, mode === 'export-hidden')} width={1000} padding="0px" gap="16px"/>
  {:else if mode === 'custom' || mode.startsWith('legacy')}
    <RuntimeSurface {document} {dataGateway} {navigation}>
      {#snippet sectionsContent(sections,componentContent)}
        <div data-custom-section-ids={sections.map((section): string => section.id).join(',')}>
          {#each sections as section (section.id)}<RuntimeSection {section} {componentContent}/>{/each}
        </div>
      {/snippet}
    </RuntimeSurface>
  {:else}
    <div data-nested-scroll class:nested={mode === 'nested'}><RuntimeView {document} {dataGateway} {navigation}/></div>
  {/if}
{/key}
<style>
  label{display:inline-flex;gap:8px;padding:12px;}output{margin:12px;}
  .nested{height:440px;overflow:auto;border:1px solid #ddd;margin:20px;}
  .mount-shell{margin:20px;border:1px solid #ddd;}
  .mount-shell>header{height:88px;display:flex;align-items:center;padding:0 20px;background:#fff;}
  .mount-shell>.nested{margin:0;}
</style>
