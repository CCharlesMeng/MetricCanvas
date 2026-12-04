<script lang="ts">
  import { onMount } from 'svelte';
  import { activateApplicationModal } from '../application-modal';
  import {usePlatformServices} from '../../integration/services';
  const {pageAssets} = usePlatformServices();
  import {
    DATA_APP_ROLLING_TIME_LIMITATION,
    pageIdConfirmationPayload
  } from './promote';
  import type { FormulaTrace } from './promote';
  import {
    adHocDefinitionsOf,
    buildPromotion,
    formalPageIdError,
    promotionSaveBody,
    type PromoteDirection,
    type PromotedOutcome
  } from './promote-flow';

  /**
   * 沉淀面板(#68,ADR-0030):把临时页面态显式转为长期资产。
   *
   * 两个方向的改写都是 ./promote 的纯函数,
   * 面板对当前输入实时试算(纯函数、无 IO),问题清单与确认事实都来自
   * 试算结果;页面 id 的显式确认与 confirm_page_id 机制同源(载荷同构,
   * 确认翻译为保存命令的 pageIdConfirmed)。保存走既有修订通道。
   */

  let {
    document,
    formulaTraces,
    onclose,
    onpromoted
  }: {
    /** 当前临时页面态(已通过页面校验的完整文档)。 */
    document: Record<string, unknown>;
    /** 临时指标留痕(ask 会话状态,#66):沉淀警告的问题原文来源。 */
    formulaTraces: FormulaTrace[];
    onclose: () => void;
    onpromoted: (outcome: PromotedOutcome) => void;
  } = $props();


  let overlayEl: HTMLDivElement | null = $state(null);
  onMount(() => overlayEl ? activateApplicationModal(overlayEl, onclose) : undefined);

  let direction = $state<PromoteDirection>('dataApp');
  let pageIdText = $state('');
  let adHocAccepted = $state(false);
  let saving = $state(false);
  let saveError = $state('');

  const pageId = $derived(pageIdText.trim());
  const inputError = $derived(pageId === '' ? null : formalPageIdError(pageId));
  const adHocDefinitions = $derived(adHocDefinitionsOf(document, formulaTraces));
  const needsAcceptance = $derived(
    direction === 'dataApp' && adHocDefinitions.length > 0
  );
  /** 对当前输入实时试算纯函数改写;产物即最终保存的文档。 */
  const preview = $derived(
    pageId === '' || inputError !== null
      ? null
      : buildPromotion({
          document,
          direction,
          pageId,
          acceptAdHocDefinitions: adHocAccepted,
          formulaTraces
        })
  );
  /** 临时指标闸的问题由勾选块呈现,不重复列入问题清单。 */
  const issues = $derived(
    preview !== null && !preview.ok
      ? preview.issues.filter((issue) => issue.code !== 'AD_HOC_DEFINITIONS_NOT_ACCEPTED')
      : []
  );
  const ready = $derived(preview?.ok === true);
  const confirmation = $derived(
    preview?.ok === true ? pageIdConfirmationPayload(preview.document, pageId) : null
  );

  async function promote() {
    if (preview?.ok !== true || saving) return;
    saving = true;
    saveError = '';
    try {
      const revision = await pageAssets.saveRevision(pageId, promotionSaveBody(preview.document, crypto.randomUUID()));
      onpromoted({
        direction,
        pageId,
        document: preview.document,
        revisionId: revision.revisionId,
        revisionNumber: revision.revisionNumber,
        dataContextVersion: revision.dataContextVersion ?? null
      });
    } catch (cause) {
      saveError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      saving = false;
    }
  }
</script>

<div class="overlay" role="presentation" bind:this={overlayEl}>
  <div class="panel" role="dialog" aria-modal="true" aria-label="沉淀为长期资产">
    <header>
      <div>
        <p class="eyebrow">沉淀</p>
        <h2>把临时页面态转为长期资产</h2>
      </div>
      <button type="button" class="close" aria-label="关闭" onclick={onclose}>×</button>
    </header>

    <fieldset class="directions">
      <legend>沉淀方向(时间语义相反)</legend>
      <label class="direction" class:active={direction === 'dataApp'}>
        <input type="radio" value="dataApp" bind:group={direction} />
        <span class="direction-name">Data App</span>
        <span class="direction-desc">
          保存为页面修订,进入修订历史与发布治理;长期运行,时间应随周期滚动。
        </span>
      </label>
      <label class="direction" class:active={direction === 'report'}>
        <input type="radio" value="report" bind:group={direction} />
        <span class="direction-name">报告</span>
        <span class="direction-desc">
          一次性分析结论:保留查询定义与采集时点的内嵌初始行、去掉筛选绑定,
          默认状态不重新查询,内容冻结在采集时点,同时保住口径溯源。
        </span>
      </label>
    </fieldset>

    {#if direction === 'dataApp'}
      <p class="limitation" role="note">
        <strong>已知限制</strong>
        {DATA_APP_ROLLING_TIME_LIMITATION}
      </p>
      {#if needsAcceptance}
        <div class="adhoc" role="alert">
          <p class="adhoc-title">本页面含 {adHocDefinitions.length} 个临时指标,无人负责其长期正确性:</p>
          <ul>
            {#each adHocDefinitions as usage (usage.dataSourceId + usage.expression)}
              <li>
                <code>{usage.expression}</code>
                {#if usage.alias}<span class="muted">输出字段 {usage.alias}</span>{/if}
                {#if usage.question}<span class="muted">来自问题「{usage.question}」</span>{/if}
              </li>
            {/each}
          </ul>
          <label class="accept">
            <input type="checkbox" bind:checked={adHocAccepted} />
            我已知晓并接受:沉淀为 Data App 后这些临时指标无人负责
          </label>
        </div>
      {/if}
    {/if}

    <label class="page-id-row">
      <span>正式页面 id(保存后不可变更)</span>
      <input
        type="text"
        bind:value={pageIdText}
        placeholder="例如 region-gmv-overview"
        spellcheck="false"
      />
    </label>
    {#if inputError}
      <p class="issue">{inputError}</p>
    {/if}
    {#each issues as issue (issue.code + (issue.dataSourceId ?? ''))}
      <p class="issue">
        {issue.message}
        {#if issue.errors}
          {#each issue.errors.slice(0, 3) as error, errorIndex (errorIndex)}
            <span class="issue-detail">{error.path}:{error.message}</span>
          {/each}
        {/if}
      </p>
    {/each}

    {#if confirmation && preview?.ok}
      <div class="confirm">
        <p class="confirm-title">确认页面 id</p>
        <dl>
          <div><dt>页面 id</dt><dd><code>{confirmation.pageId}</code></dd></div>
          <div><dt>稳定路径</dt><dd><code>{confirmation.stablePath}</code></dd></div>
          {#if preview.frozenAt.length > 0}
            <div>
              <dt>采集时点</dt>
              <dd>
                {#each preview.frozenAt as frozen (frozen.dataSourceId)}
                  <span class="frozen">{frozen.dataSourceId} · {frozen.capturedAt}</span>
                {/each}
              </dd>
            </div>
          {/if}
        </dl>
        <p class="note">页面 id 保存后不可变更;首个修订保存到该 id 名下。</p>
      </div>
    {/if}

    {#if saveError}
      <p class="issue" role="alert">{saveError}</p>
    {/if}

    <footer>
      <button type="button" class="ghost" onclick={onclose}>取消</button>
      <button type="button" class="primary" disabled={!ready || saving} onclick={promote}>
        {saving
          ? '保存中…'
          : direction === 'dataApp'
            ? '确认沉淀为 Data App'
            : '确认沉淀为报告'}
      </button>
    </footer>
  </div>
</div>

<style>
  .overlay {
    position: absolute;
    inset: 0;
    z-index: 30;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgba(0, 0, 0, 0.2);
  }
  .panel {
    display: grid;
    gap: 16px;
    width: min(560px, 100%);
    max-height: 100%;
    padding: 24px;
    overflow-y: auto;
    background: var(--tv-color-bg-3, #ffffff);
    color: var(--tv-color-text, #191919);
    border-radius: var(--tv-border-radius-lg, 8px);
    box-shadow: 0 8px 24px 0 rgba(0, 0, 0, 0.16);
  }
  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
  }
  .eyebrow {
    margin: 0;
    color: var(--tv-color-bg-active-control, #1476ff);
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
  }
  h2 {
    margin: 4px 0 0;
    font-size: 18px;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .close {
    padding: 0 6px;
    color: var(--tv-color-icon, #808080);
    background: none;
    border: 0;
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
  }
  .close:hover {
    color: var(--tv-color-icon-hover, #191919);
  }
  .directions {
    display: grid;
    gap: 8px;
    margin: 0;
    padding: 0;
    border: 0;
  }
  legend {
    margin-bottom: 8px;
    padding: 0;
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
  }
  .direction {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 8px;
    padding: 12px;
    border: 1px solid var(--tv-color-border-disabled, #dbdbdb);
    border-radius: var(--tv-border-radius-md, 6px);
    cursor: pointer;
    transition:
      border-color 0.15s ease,
      background 0.15s ease;
  }
  .direction.active {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    border-color: var(--tv-color-bg-active-control, #1476ff);
  }
  .direction input {
    grid-row: span 2;
    align-self: start;
    margin-top: 2px;
    accent-color: var(--tv-color-bg-active-control, #1476ff);
  }
  .direction-name {
    font-size: var(--tv-font-size-default, 14px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .direction-desc {
    grid-column: 2;
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 1.5;
  }
  .limitation {
    margin: 0;
    padding: 10px 12px;
    color: var(--warn-text, #a64d00);
    background: var(--tv-color-warn-bg-light, #ffebd1);
    border-radius: var(--tv-border-radius-md, 6px);
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 1.6;
  }
  .limitation strong {
    display: block;
    margin-bottom: 2px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .adhoc {
    padding: 10px 12px;
    background: var(--tv-color-warn-bg-light, #ffebd1);
    border-radius: var(--tv-border-radius-md, 6px);
  }
  .adhoc-title {
    margin: 0 0 6px;
    color: var(--warn-text, #a64d00);
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
  }
  .adhoc ul {
    display: grid;
    gap: 4px;
    margin: 0 0 8px;
    padding-left: 18px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .adhoc code {
    color: var(--warn-text, #a64d00);
  }
  .muted {
    margin-left: 6px;
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .accept {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    color: var(--tv-color-text, #191919);
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 1.5;
    cursor: pointer;
  }
  .accept input {
    margin-top: 2px;
    accent-color: var(--tv-color-bg-active-control, #1476ff);
  }
  .page-id-row {
    display: grid;
    gap: 6px;
  }
  .page-id-row span {
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
  }
  .page-id-row input {
    height: 32px;
    padding: 0 12px;
    border: 1px solid var(--tv-color-border, #c2c2c2);
    border-radius: var(--tv-border-radius-md, 6px);
    font: inherit;
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text, #191919);
  }
  .page-id-row input:focus {
    outline: none;
    border-color: var(--tv-color-border-active, #191919);
  }
  .issue {
    margin: 0;
    padding: 9px 12px;
    color: var(--tv-color-error-icon, #f23030);
    background: var(--tv-color-error-bg-light, #fce3e1);
    border-radius: var(--tv-border-radius-md, 6px);
    font-size: var(--tv-font-size-sm, 12px);
    line-height: 1.6;
  }
  .issue-detail {
    display: block;
    color: var(--down-strong, #bf0a1c);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .confirm {
    padding: 10px 12px;
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    border: 1px solid var(--tv-color-info-bg-light, #deecff);
    border-radius: var(--tv-border-radius-md, 6px);
  }
  .confirm-title {
    margin: 0 0 6px;
    color: var(--tv-color-text, #191919);
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
  }
  .confirm dl {
    display: grid;
    gap: 4px;
    margin: 0;
  }
  .confirm dl > div {
    display: grid;
    grid-template-columns: 64px minmax(0, 1fr);
    gap: 8px;
  }
  .confirm dt {
    color: var(--tv-color-text-secondary, #595959);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .confirm dd {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text, #191919);
  }
  .confirm code {
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .frozen {
    display: inline-block;
    margin: 0 6px 2px 0;
    padding: 1px 8px;
    background: var(--tv-color-info-bg-light, #deecff);
    border-radius: var(--tv-border-radius-sm, 4px);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .note {
    margin: 6px 0 0;
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
  footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
  .ghost,
  .primary {
    height: 32px;
    min-width: 96px;
    padding: 0 24px;
    border-radius: var(--tv-border-radius-md, 6px);
    font-size: var(--tv-font-size-default, 14px);
    font-weight: 400;
    cursor: pointer;
  }
  .ghost {
    color: var(--tv-color-text, #191919);
    background: var(--tv-color-bg-3, #ffffff);
    border: 1px solid var(--tv-color-text-secondary, #595959);
  }
  .ghost:hover {
    border-color: var(--tv-color-border, #c2c2c2);
  }
  .primary {
    color: var(--tv-color-text-inverse, #ffffff);
    background: var(--tv-color-text, #191919);
    border: 1px solid var(--tv-color-text, #191919);
  }
  .primary:hover:not(:disabled) {
    background: var(--tv-color-text-secondary, #595959);
    border-color: var(--tv-color-text-secondary, #595959);
  }
  .primary:disabled {
    color: var(--tv-color-text-disabled, #c2c2c2);
    background: var(--tv-color-bg-disabled, #f0f0f0);
    border-color: var(--tv-color-border-disabled, #dbdbdb);
    cursor: not-allowed;
  }
</style>
