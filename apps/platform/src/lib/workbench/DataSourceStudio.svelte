<script lang="ts">
  import { Button, Input, Tag } from '@metriccanvas/ui';
  import { parsePage, resolvePageParams, type PageDocument } from '@metriccanvas/page';
  import { initializePageParams, orchestrate, type DataGateway } from '@metriccanvas/engine';
  import { Alert, Drawer, Switch } from '../ui';
  import type { CanvasAuthoringDraft, ComponentLocator, DocumentEditResult } from './document-edit';
  import {
    detachDataSourceForComponent,
    inspectDataSource,
    renameDataSourceFieldLabel,
    toggleDataSourceFilterBinding,
  } from './data-source-studio';

  let {
    open,
    draft,
    locator,
    componentTitle,
    slot,
    dataSourceId,
    dataGateway,
    busy = false,
    onClose,
    onApplyDraft,
    onRebound,
  }: {
    open: boolean;
    draft: CanvasAuthoringDraft;
    locator: ComponentLocator;
    componentTitle: string;
    slot: string;
    dataSourceId: string;
    dataGateway: DataGateway;
    busy?: boolean;
    onClose: () => void;
    onApplyDraft: (result: DocumentEditResult) => void;
    onRebound?: (newDataSourceId: string) => void;
  } = $props();

  let activeTab = $state<'overview' | 'filters' | 'fields'>('overview');
  let previewRows = $state<Record<string, unknown>[]>([]);
  let previewLoading = $state(false);
  let previewError = $state('');
  let previewRan = $state(false);

  const summary = $derived(inspectDataSource(draft.pageDocument as Record<string, unknown>, dataSourceId));
  const otherConsumers = $derived(
    (summary?.consumers ?? []).filter((c) => c.componentId !== locator.componentId),
  );

  $effect(() => {
    void dataSourceId;
    previewRows = [];
    previewError = '';
    previewRan = false;
  });

  function detachForCurrent() {
    const { result, newDataSourceId } = detachDataSourceForComponent(draft, locator, slot);
    onApplyDraft(result);
    if (result.ok && newDataSourceId) onRebound?.(newDataSourceId);
  }

  function executePreviewSnapshot(doc: PageDocument, targetId: string, signal: AbortSignal): Promise<Record<string, unknown>[]> {
    const resolved = resolvePageParams(doc);
    const parsed = parsePage(doc, resolved.ok ? { textValues: { values: resolved.effectiveInputs } } : undefined);
    if (!parsed.ok) throw new Error(parsed.errors[0]?.message ?? '页面数据配置校验失败');
    const page = resolved.ok ? initializePageParams(parsed.page, resolved.effectiveInputs) : parsed.page;
    return new Promise((resolve, reject) => {
      let stop = () => {};
      const abort = () => { stop(); reject(new Error('预览已取消')); };
      signal.addEventListener('abort', abort, { once: true });
      stop = orchestrate(page, dataGateway).subscribe((snapshots) => {
        const snap = snapshots.get(targetId);
        if (!snap || snap.status === 'loading') return;
        queueMicrotask(() => {
          stop();
          signal.removeEventListener('abort', abort);
          if (snap.status === 'error') reject(new Error(snap.error.message));
          else if (snap.status === 'ready') resolve(snap.rows.slice(0, 10) as Record<string, unknown>[]);
          else resolve([]);
        });
      });
    });
  }

  async function runPreview() {
    if (!summary || previewLoading) return;
    previewLoading = true;
    previewError = '';
    try {
      const controller = new AbortController();
      previewRows = await executePreviewSnapshot(draft.pageDocument as unknown as PageDocument, dataSourceId, controller.signal);
      previewRan = true;
    } catch (cause) {
      previewError = cause instanceof Error ? cause.message : String(cause);
    } finally {
      previewLoading = false;
    }
  }
</script>

<Drawer {open} title={`${componentTitle} · 数据配置`} width="720px" onclose={() => onClose()}>
  {#if !summary}
    <Alert type="error">未找到对应的数据配置。</Alert>
  {:else}
    <div class="studio" data-testid="data-source-studio">
      <div class="studio-meta">
        <Tag type={summary.kind === 'object' ? 'warning' : 'info'}>{summary.kindLabel}</Tag>
        <code class="ds-id">{summary.id}</code>
        {#if summary.objectType}
          <span class="obj-type">{summary.objectType}</span>
        {/if}
      </div>

      {#if otherConsumers.length > 0}
        <div class="shared-bar">
          <Alert type="warning" compact>
            <div class="shared-content">
              <span>当前数据与「{otherConsumers.map((c) => c.title).join('、')}」共用</span>
              <Button disabled={busy} onclick={detachForCurrent}>复制为当前模块独享</Button>
            </div>
          </Alert>
        </div>
      {/if}

      <div class="studio-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={activeTab === 'overview'} class:active={activeTab === 'overview'} onclick={() => (activeTab = 'overview')}>来源概览</button>
        <button type="button" role="tab" aria-selected={activeTab === 'filters'} class:active={activeTab === 'filters'} onclick={() => (activeTab = 'filters')}>联动筛选（{summary.filterLinks.filter((f) => f.enabled).length}）</button>
        <button type="button" role="tab" aria-selected={activeTab === 'fields'} class:active={activeTab === 'fields'} onclick={() => (activeTab = 'fields')}>全部列与预览（{summary.fields.length}）</button>
      </div>

      {#if activeTab === 'overview'}
        <div class="tab-panel">
          {#if summary.kind === 'metric'}
            <div class="group-card">
              <h4>分类维度</h4>
              <div class="chip-row">
                {#if summary.dimensions.length}
                  {#each summary.dimensions as dim}<span class="chip">{dim}</span>{/each}
                {:else}
                  <span class="muted">汇总指标（不分组）</span>
                {/if}
              </div>
            </div>
            <div class="group-card">
              <h4>统计指标</h4>
              <div class="chip-row">
                {#each summary.metrics as metric}<span class="chip primary">{metric}</span>{/each}
              </div>
            </div>
          {:else if summary.kind === 'object'}
            <div class="group-card">
              <h4>明细列</h4>
              <div class="chip-row">
                {#each summary.objectFields as field}<span class="chip">{field}</span>{/each}
              </div>
            </div>
          {:else}
            <div class="group-card">
              <h4>静态数据</h4>
              <span class="muted">共声明 {summary.fields.length} 列</span>
            </div>
          {/if}

          {#if summary.filterConditions.length > 0}
            <div class="group-card">
              <h4>固定过滤条件</h4>
              <ul class="plain-list">
                {#each summary.filterConditions as cond}<li>{cond}</li>{/each}
              </ul>
            </div>
          {/if}

          {#if summary.computeSteps.length > 0}
            <div class="group-card">
              <h4>合并与公式计算步骤（{summary.computeSteps.length}）</h4>
              <ul class="step-list">
                {#each summary.computeSteps as step, idx}
                  <li>
                    <span class="step-tag">{idx + 1}. {step.label}</span>
                    <span>{step.detail}</span>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
        </div>
      {:else if activeTab === 'filters'}
        <div class="tab-panel">
          {#if summary.filterLinks.length === 0}
            <p class="muted">当前页面暂无筛选条件。</p>
          {:else}
            {#each summary.filterLinks as link (link.filterId)}
              <div class="filter-row">
                <div class="filter-copy">
                  <b>{link.filterLabel}</b>
                  <span class="muted">{link.targetDescription}</span>
                </div>
                <Switch
                  label={`联动 ${link.filterLabel}`}
                  value={link.enabled}
                  disabled={busy || summary.kind === 'inline'}
                  onchange={(checked) =>
                    onApplyDraft(toggleDataSourceFilterBinding(draft, summary.id, link.filterId, checked))}
                />
              </div>
            {/each}
          {/if}
        </div>
      {:else}
        <div class="tab-panel">
          <div class="preview-bar">
            <h4>全部可用列</h4>
            <Button variant="primary" disabled={previewLoading} onclick={runPreview}>
              {previewLoading ? '加载中…' : '▶ 刷新预览'}
            </Button>
          </div>
          <table class="fields-table">
            <thead>
              <tr><th>展示名称</th><th>类型</th><th>来源字段</th></tr>
            </thead>
            <tbody>
              {#each summary.fields as field (field.fieldId)}
                <tr>
                  <td>
                    <Input
                      label={`${field.fieldId} 展示名称`}
                      value={field.label}
                      disabled={busy}
                      oncommit={(val) => onApplyDraft(renameDataSourceFieldLabel(draft, summary.id, field.fieldId, val))}
                    />
                  </td>
                  <td>{field.role === 'measure' ? '指标' : '维度'}</td>
                  <td class="muted">{field.queryField}</td>
                </tr>
              {/each}
            </tbody>
          </table>

          {#if previewError}
            <Alert type="error">{previewError}</Alert>
          {:else if previewRan}
            <div class="preview-box">
              <div class="preview-status">已加载 {previewRows.length} 行示例数据</div>
              {#if previewRows.length > 0}
                <div class="preview-scroll">
                  <table class="fields-table">
                    <thead>
                      <tr>
                        {#each Object.keys(previewRows[0] ?? {}) as col}<th>{col}</th>{/each}
                      </tr>
                    </thead>
                    <tbody>
                      {#each previewRows as row}
                        <tr>
                          {#each Object.keys(previewRows[0] ?? {}) as col}<td>{String(row[col] ?? '--')}</td>{/each}
                        </tr>
                      {/each}
                    </tbody>
                  </table>
                </div>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  {#snippet footer()}
    <Button onclick={onClose}>关闭</Button>
  {/snippet}
</Drawer>

<style>
  .studio {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .studio-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .ds-id {
    padding: 2px 6px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
    font-size: var(--tv-font-size-sm, 12px);
  }
  .obj-type {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .shared-content {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .studio-tabs {
    display: flex;
    gap: 20px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
  }
  .studio-tabs button {
    padding: 0 0 10px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    font: inherit;
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text-secondary, #595959);
    cursor: pointer;
  }
  .studio-tabs button.active {
    border-bottom-color: var(--tv-color-text, #191919);
    color: var(--tv-color-text, #191919);
    font-weight: 600;
  }
  .tab-panel {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .group-card {
    padding: 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  h4 {
    margin: 0;
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .chip-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 3px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text, #191919);
  }
  .chip.primary {
    background: var(--tv-color-bg-active-emphasize-light, #f0f7ff);
    color: var(--tv-color-bg-active-control, #1476ff);
  }
  .plain-list,
  .step-list {
    margin: 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .step-list {
    list-style: none;
    padding-left: 0;
  }
  .step-list li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 6px 8px;
    border-radius: var(--tv-border-radius-sm, 4px);
    background: var(--tv-color-bg, #f5f5f5);
  }
  .step-tag {
    flex: none;
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .filter-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-md, 6px);
  }
  .filter-copy {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .preview-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .fields-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--tv-font-size-sm, 12px);
  }
  .fields-table th,
  .fields-table td {
    padding: 8px 6px;
    border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0);
    text-align: left;
  }
  .fields-table th {
    background: var(--tv-color-bg, #f5f5f5);
    color: var(--tv-color-text-secondary, #595959);
    font-weight: 600;
  }
  .preview-box {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .preview-status {
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-success-icon, #5cb300);
    font-weight: 500;
  }
  .preview-scroll {
    overflow-x: auto;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-sm, 4px);
  }
  .muted {
    color: var(--tv-color-text-weaken, #808080);
    font-size: var(--tv-font-size-sm, 12px);
  }
</style>
