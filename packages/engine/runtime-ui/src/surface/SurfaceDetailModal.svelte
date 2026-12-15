<svelte:options css="injected" />
<script lang="ts">
  import { localizeEngineErrorMessage } from '@metriccanvas/page/internal';
  import type { DisplaySnapshot } from '../../../runtime/src';
  import { useRuntimeLocale, useUiMessages } from '../../../widgets/src/internal';
  import DetailContent from '../DetailContent.svelte';
  import { detailHasTable, type DetailModalController } from './detail-modal-controller';
  import type { DetailModalSnapshot } from './types';

  const readLocale = useRuntimeLocale();
  const readUi = useUiMessages();
  const locale = $derived(readLocale());
  const ui = $derived(readUi());

  let {
    detailState,
    displaySnapshot,
    filterRevision,
    controller,
  }: {
    detailState: DetailModalSnapshot;
    displaySnapshot: DisplaySnapshot | undefined;
    filterRevision: number;
    controller: DetailModalController;
  } = $props();

  const openDetail = $derived(detailState.openDetail);
  const hasTable = $derived(detailHasTable(openDetail));
</script>

{#if openDetail}
  <!-- 页内详情浮层（ADR-0087）：不离开当前页，Esc 与背板关闭。 -->
  <dialog
    class="detail-panel {openDetail.surface}"
    class:has-table={hasTable}
    data-detail-surface={openDetail.surface}
    aria-label={openDetail.title}
    data-detail-panel
    use:controller.mountDetailDialog
    oncancel={controller.cancelDetail}
    onclick={controller.dismissDetailBackdrop}
    onkeydown={controller.trapDetailFocus}
  >
    <header>
      <h2 data-detail-title>{openDetail.title}</h2>
      <button type="button" data-detail-close aria-label={ui.close} onclick={(): void => controller.closeDetail()}>
        ×
      </button>
    </header>
    {#if openDetail.error}
      <p role="alert">{localizeEngineErrorMessage(openDetail.error, locale)}</p>
    {:else if openDetail.view && openDetail.page}
      {#key detailState.detailGeneration}
        <DetailContent
          page={openDetail.page}
          components={openDetail.view.components}
          snapshots={detailState.detailSnapshots}
          filters={detailState.detailFilters}
          {displaySnapshot}
          {filterRevision}
        />
      {/key}
    {:else}
      <dl>
        {#each openDetail.items ?? [] as item (item.label)}
          <div class="detail-item" data-detail-item>
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        {/each}
      </dl>
    {/if}
  </dialog>
{/if}

<style>
  .detail-panel {
    position: fixed;
    inset: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: auto;
    border: 0;
    color: var(--mc-color-text);
    background: #fff;
    box-shadow: 0 12px 32px rgb(15 23 42 / 18%);
    overscroll-behavior: contain;
  }
  .detail-panel::backdrop {
    background: rgb(15 23 42 / 45%);
  }
  .detail-panel.modal {
    width: min(560px, calc(100vw - 48px));
    max-width: none;
    max-height: calc(100dvh - 48px);
    margin: auto;
    padding: 20px 24px;
    border-radius: 12px;
  }
  .detail-panel.drawer {
    width: min(420px, 100vw);
    max-width: none;
    height: 100dvh;
    max-height: none;
    margin: 0 0 0 auto;
    padding: 20px 24px;
  }
  .detail-panel.has-table {
    width: min(90vw, 1440px, calc(100vw - 32px));
  }
  .detail-panel.has-table.modal {
    max-height: calc(100dvh - 32px);
  }
  .detail-panel header {
    display: flex;
    gap: 12px;
    align-items: baseline;
    justify-content: space-between;
  }
  .detail-panel h2 {
    margin: 0;
    font-size: 16px;
  }
  .detail-panel header button {
    padding: 0 6px;
    color: var(--mc-color-muted);
    font-size: 20px;
    line-height: 1;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .detail-panel dl {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin: 0;
  }
  .detail-item {
    display: flex;
    gap: 16px;
    justify-content: space-between;
    font-size: 13px;
  }
  .detail-item dt {
    color: var(--mc-color-muted);
    white-space: nowrap;
  }
  .detail-item dd {
    margin: 0;
    text-align: right;
  }
</style>
