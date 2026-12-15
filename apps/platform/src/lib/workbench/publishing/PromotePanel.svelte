<script lang="ts">
  import { Alert, Button, Checkbox, Dialog, Input } from '@metriccanvas/ui';
  import PrimaryAction from '../../PrimaryAction.svelte';
  import { usePlatformServices } from '../../integration/services';
  const { pageAssets } = usePlatformServices();
  import { DATA_APP_ROLLING_TIME_LIMITATION, pageIdConfirmationPayload } from './promote';
  import type { FormulaTrace } from './promote';
  import {
    adHocDefinitionsOf,
    buildPromotion,
    formalPageIdError,
    promotionSaveBody,
    type PromoteDirection,
    type PromotedOutcome,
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
    onpromoted,
  }: {
    /** 当前临时页面态(已通过页面校验的完整文档)。 */
    document: Record<string, unknown>;
    /** 临时指标留痕(ask 会话状态,#66):沉淀警告的问题原文来源。 */
    formulaTraces: FormulaTrace[];
    onclose: () => void;
    onpromoted: (outcome: PromotedOutcome) => void;
  } = $props();

  let direction = $state<PromoteDirection>('dataApp');
  let pageIdText = $state('');
  let adHocAccepted = $state(false);
  let saving = $state(false);
  let saveError = $state('');

  function suggestPageId(): void {
    const meta =
      document.meta && typeof document.meta === 'object'
        ? (document.meta as { title?: unknown })
        : null;
    const raw = typeof meta?.title === 'string' ? meta.title : '';
    const ascii = raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32);
    const suffix = crypto.randomUUID().slice(0, 6);
    pageIdText = ascii ? `${ascii}-${suffix}` : `page-${suffix}`;
  }

  const pageId = $derived(pageIdText.trim());
  const inputError = $derived(pageId === '' ? null : formalPageIdError(pageId));
  const adHocDefinitions = $derived(adHocDefinitionsOf(document, formulaTraces));
  const needsAcceptance = $derived(direction === 'dataApp' && adHocDefinitions.length > 0);
  /** 对当前输入实时试算纯函数改写;产物即最终保存的文档。 */
  const preview = $derived(
    pageId === '' || inputError !== null
      ? null
      : buildPromotion({
          document,
          direction,
          pageId,
          acceptAdHocDefinitions: adHocAccepted,
          formulaTraces,
        }),
  );
  /** 临时指标闸的问题由勾选块呈现,不重复列入问题清单。 */
  const issues = $derived(
    preview !== null && !preview.ok
      ? preview.issues.filter((issue): boolean => issue.code !== 'AD_HOC_DEFINITIONS_NOT_ACCEPTED')
      : [],
  );
  const ready = $derived(preview?.ok === true);
  const confirmation = $derived(
    preview?.ok === true ? pageIdConfirmationPayload(preview.document, pageId) : null,
  );

  async function promote(): Promise<void> {
    if (preview?.ok !== true || saving) {
      return;
    }
    saving = true;
    saveError = '';
    try {
      const revision = await pageAssets.saveRevision(
        pageId,
        promotionSaveBody(preview.document, crypto.randomUUID()),
      );
      onpromoted({
        direction,
        pageId,
        document: preview.document,
        revisionId: revision.revisionId,
        revisionNumber: revision.revisionNumber,
        dataContextVersion: revision.dataContextVersion ?? null,
      });
    } catch (cause) {
      saveError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      saving = false;
    }
  }
</script>

<Dialog open title="沉淀为长期资产" {onclose}>
  <div class="promote-body">
    <fieldset class="directions">
      <legend>选择沉淀形态</legend>
      <label class="direction" class:active={direction === 'dataApp'}>
        <input type="radio" value="dataApp" bind:group={direction} />
        <span class="direction-name">Data App（长期运行）</span>
        <span class="direction-desc">
          保存为长期页面资产，进入修订历史与发布治理；时间范围随周期滚动更新。
        </span>
      </label>
      <label class="direction" class:active={direction === 'report'}>
        <input type="radio" value="report" bind:group={direction} />
        <span class="direction-name">报告（冻结结论）</span>
        <span class="direction-desc">
          一次性分析结论：冻结采集时点数据且默认不再重新查询，同时保留口径溯源。
        </span>
      </label>
    </fieldset>

    {#if direction === 'dataApp'}
      <Alert type="warning" compact role="note">
        <strong>提示：</strong>{DATA_APP_ROLLING_TIME_LIMITATION}
      </Alert>
      {#if needsAcceptance}
        <Alert type="warning" compact role="alert">
          <div class="adhoc-block">
            <p class="adhoc-title">本页面含 {adHocDefinitions.length} 个临时指标，沉淀为长期页面后需自行关注口径维护：</p>
            <ul>
              {#each adHocDefinitions as usage (usage.dataSourceId + usage.expression)}
                <li>
                  <span>{usage.alias || usage.expression}</span>
                  {#if usage.question}<span class="muted">（来自「{usage.question}」）</span>{/if}
                </li>
              {/each}
            </ul>
            <Checkbox
              value={adHocAccepted}
              label="我已知晓并接受：沉淀为 Data App 后这些临时指标无人负责"
              onchange={(checked): boolean => (adHocAccepted = checked)}
            />
          </div>
        </Alert>
      {/if}
    {/if}

    <div class="page-id-field">
      <div class="field-head">
        <span>正式页面标识（保存后不可变更）</span>
        <Button onclick={suggestPageId}>自动生成</Button>
      </div>
      <Input
        label="正式页面标识"
        value={pageIdText}
        placeholder="例如 region-gmv-overview"
        oninput={(value): string => (pageIdText = value)}
      />
    </div>

    {#if inputError}
      <Alert type="error" compact>{inputError}</Alert>
    {/if}
    {#each issues as issue (issue.code + (issue.dataSourceId ?? ''))}
      <Alert type="error" compact>
        {issue.message}
        {#if issue.errors}
          {#each issue.errors.slice(0, 3) as error, errorIndex (errorIndex)}
            <span class="issue-detail">{error.message}</span>
          {/each}
        {/if}
      </Alert>
    {/each}

    {#if confirmation && preview?.ok}
      <div class="confirm">
        <p class="confirm-title">确认页面信息</p>
        <dl>
          <div><dt>页面标识</dt><dd><code>{confirmation.pageId}</code></dd></div>
          <div><dt>访问路径</dt><dd><code>{confirmation.stablePath}</code></dd></div>
          {#if preview.frozenAt.length > 0}
            <div>
              <dt>冻结时点</dt>
              <dd>
                {#each preview.frozenAt as frozen (frozen.dataSourceId)}
                  <span class="frozen">{frozen.capturedAt}</span>
                {/each}
              </dd>
            </div>
          {/if}
        </dl>
        <p class="note">页面标识保存后不可变更，首个修订将保存到该标识名下。</p>
      </div>
    {/if}

    {#if saveError}
      <Alert type="error" compact role="alert">{saveError}</Alert>
    {/if}
  </div>

  {#snippet footer()}
    <Button onclick={onclose}>取消</Button>
    <PrimaryAction disabled={!ready || saving} onclick={promote}>
      {#if saving}保存中…{:else if direction === 'dataApp'}确认沉淀为 Data App{:else}确认沉淀为报告{/if}
    </PrimaryAction>
  {/snippet}
</Dialog>

<style>
  .promote-body { display: grid; gap: 14px; }
  .directions { display: grid; gap: 8px; margin: 0; padding: 0; border: 0; }
  legend { margin-bottom: 8px; padding: 0; color: var(--tv-color-text-secondary, #595959); font-size: var(--tv-font-size-sm, 12px); font-weight: 600; }
  .direction {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 2px 8px;
    padding: 12px;
    border: 1px solid var(--tv-color-border-disabled, #dbdbdb);
    border-radius: var(--tv-border-radius-md, 6px);
    cursor: pointer;
    transition: border-color 0.15s ease, background 0.15s ease;
  }
  .direction.active { background: var(--tv-color-bg-active-emphasize-light, #f0f7ff); border-color: var(--tv-color-bg-active-control, #1476ff); }
  .direction input { grid-row: span 2; align-self: start; margin-top: 2px; accent-color: var(--tv-color-bg-active-control, #1476ff); }
  .direction-name { font-size: var(--tv-font-size-default, 14px); font-weight: 600; color: var(--tv-color-text, #191919); }
  .direction-desc { grid-column: 2; color: var(--tv-color-text-secondary, #595959); font-size: var(--tv-font-size-sm, 12px); line-height: 1.5; }
  .adhoc-block { display: grid; gap: 8px; }
  .adhoc-title { margin: 0; font-weight: 600; }
  .adhoc-block ul { margin: 0; padding-left: 18px; display: grid; gap: 4px; }
  .muted { color: var(--tv-color-text-secondary, #595959); font-size: var(--tv-font-size-sm, 12px); }
  .page-id-field { display: grid; gap: 6px; }
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text-secondary, #595959);
  }
  .issue-detail { display: block; font-size: var(--tv-font-size-sm, 12px); }
  .confirm {
    padding: 10px 12px;
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    border: 1px solid var(--tv-color-info-bg-light, #deecff);
    border-radius: var(--tv-border-radius-md, 6px);
  }
  .confirm-title { margin: 0 0 6px; color: var(--tv-color-text, #191919); font-size: var(--tv-font-size-sm, 12px); font-weight: 600; }
  .confirm dl { display: grid; gap: 4px; margin: 0; }
  .confirm dl > div { display: grid; grid-template-columns: 64px minmax(0, 1fr); gap: 8px; }
  .confirm dt { color: var(--tv-color-text-secondary, #595959); font-size: var(--tv-font-size-sm, 12px); }
  .confirm dd { margin: 0; font-size: var(--tv-font-size-sm, 12px); color: var(--tv-color-text, #191919); }
  .confirm code { color: var(--tv-color-bg-active-control, #1476ff); }
  .frozen {
    display: inline-block;
    margin: 0 6px 2px 0;
    padding: 1px 8px;
    background: var(--tv-color-info-bg-light, #deecff);
    border-radius: var(--tv-border-radius-sm, 4px);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .note { margin: 6px 0 0; color: var(--tv-color-text-weaken, #808080); font-size: var(--tv-font-size-sm, 12px); }
</style>
