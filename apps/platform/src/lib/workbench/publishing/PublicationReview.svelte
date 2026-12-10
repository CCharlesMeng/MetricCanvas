<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { Alert, Button, Checkbox, DatePicker, Input, Tag } from '@metriccanvas/ui';
  import PrimaryAction from '../../PrimaryAction.svelte';
  import { createInjectedDqeGateway } from '../../runtime-config';
  import type { PlatformServices } from '../../integration/services';
  import type { createAuthoringPublication } from './authoring-publication';

  const dataGateway = createInjectedDqeGateway();
  let {
    publication,
    aiSummary,
  }: {
    publication: ReturnType<typeof createAuthoringPublication>;
    aiSummary?: PlatformServices['aiSummary'];
  } = $props();

  let view = $state(untrack(() => publication.snapshot()));
  let retain = $state(true);
  let acknowledged = $state(false);
  let previewInputs = $state<Record<string, string>>({});
  let timeRangeInputs = $state<Record<string, { from: string; to: string } | null>>({});
  let inputError = $state('');
  let candidateKey = '';

  onMount(() =>
    publication.subscribe((value) => {
      view = value;
      const key = value.candidate?.reviewHash ?? '';
      if (key !== candidateKey) {
        candidateKey = key;
        acknowledged = false;
        previewInputs = {};
        timeRangeInputs = {};
        retain = value.candidate?.retainDimensionValues ?? true;
      }
    }),
  );

  const busy = $derived(view.phase === 'busy' || view.phase === 'unknown');

  function formatValueType(valueType: string): string {
    if (valueType === 'timeRange') return '时间区间';
    if (valueType === 'string[]') return '多值选项';
    if (valueType === 'string') return '单值文本';
    return valueType;
  }

  function formatDefaultValue(value: unknown): string {
    if (Array.isArray(value)) return value.map(String).join('、');
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.start === 'string' && typeof obj.end === 'string') return `${obj.start} 至 ${obj.end}`;
      return JSON.stringify(value);
    }
    return value === undefined || value === null ? '—' : String(value);
  }

  function buildPreviewValues(): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const p of view.candidate?.parameterSummary ?? []) {
      if (!p.selected) continue;
      if (p.valueType === 'timeRange') {
        const range = timeRangeInputs[p.parameterId];
        if (range?.from && range?.to) {
          result[p.parameterId] = { start: range.from, end: range.to, granularity: 'day' };
        }
        continue;
      }
      const raw = (previewInputs[p.parameterId] ?? '').trim();
      if (!raw) continue;
      result[p.parameterId] =
        p.valueType === 'string[]'
          ? raw.split(/[,，、]/).map((v) => v.trim()).filter(Boolean)
          : raw;
    }
    return result;
  }

  function preview() {
    acknowledged = false;
    publication.clearPreview();
    inputError = '';
    void publication.preview(buildPreviewValues());
  }

  function resetPreview() {
    acknowledged = false;
    publication.clearPreview();
  }
</script>

<section aria-label="发布候选评审" class="review">
  <header class="review-header">
    <div>
      <h2>发布评审</h2>
      <p class="subtitle">核对可替换参数与执行效果后，人工确认发布。</p>
    </div>
    <Button disabled={view.phase === 'published'} onclick={() => { acknowledged = false; void publication.cancel(); }}>
      取消发布评审
    </Button>
  </header>

  {#if view.message}
    <Alert
      type={view.phase === 'published' ? 'success' : view.phase === 'unknown' ? 'warning' : 'info'}
      compact
      role="status"
      testId="publication-status"
    >
      <div class="status-row">
        <span>{view.message}</span>
        {#if view.phase === 'unknown'}
          <Button onclick={() => publication.lookup()}>查询原发布操作</Button>
        {/if}
      </div>
    </Alert>
  {/if}

  {#if !view.candidate}
    <div class="step-card">
      <Checkbox
        value={retain}
        label="发布时保留当前维度取值作为默认值"
        disabled={busy}
        onchange={(checked) => (retain = checked)}
      />
      <div>
        <PrimaryAction disabled={busy} onclick={() => publication.prepare(retain)}>准备参数候选</PrimaryAction>
      </div>
    </div>
  {:else}
    {@const candidate = view.candidate}
    <div class="step-card">
      <div class="card-head">
        <h3>变更概览</h3>
        <div class="meta-tags">
          <Tag type="info">候选版本 {candidate.ref.candidateVersion}</Tag>
          <Tag type="info">涉及 {candidate.affectedDataSources.length} 个数据源</Tag>
        </div>
      </div>

      <ul class="diff-list" aria-label="候选差异">
        {#each candidate.diff as diff}
          <li>
            <span class="diff-summary">{diff.summary}</span>
            {#if diff.before !== undefined || diff.after !== undefined}
              <details class="tech-detail">
                <summary>查看变更值</summary>
                <div class="tech-grid">
                  {#if diff.before !== undefined}<span>原值：{formatDefaultValue(diff.before)}</span>{/if}
                  {#if diff.after !== undefined}<span>候选值：{formatDefaultValue(diff.after)}</span>{/if}
                </div>
              </details>
            {/if}
          </li>
        {/each}
      </ul>
    </div>

    <div class="step-card">
      <h3>参数配置与预览取值</h3>
      <div class="table-wrap">
        <table class="param-table">
          <thead>
            <tr>
              <th>启用</th>
              <th>参数名称</th>
              <th>当前取值</th>
              <th>预览取值（可选）</th>
            </tr>
          </thead>
          <tbody>
            {#each candidate.parameterSummary as p}
              <tr>
                <td>
                  <Checkbox
                    value={p.selected}
                    label={`选择参数 ${p.label}`}
                    disabled={busy || p.extractionKind === null}
                    onchange={(checked) =>
                      publication.revise({ parameterSelections: [{ parameterId: p.parameterId, selected: checked }] })}
                  />
                </td>
                <td>
                  <div class="param-name">
                    <b>{p.label}</b>
                    <span class="param-badges">
                      <Tag type="info">{formatValueType(p.valueType)}</Tag>
                      {#if p.required}<Tag type="warning">必填</Tag>{/if}
                    </span>
                  </div>
                </td>
                <td class="muted">
                  {p.valueState === 'retained'
                    ? formatDefaultValue(p.defaultValue)
                    : p.valueState === 'missing'
                      ? '暂无默认值'
                      : '未启用'}
                </td>
                <td>
                  {#if p.selected}
                    {#if p.valueType === 'timeRange'}
                      <DatePicker
                        label={`预览取值 ${p.label}`}
                        precision="date"
                        range
                        value={timeRangeInputs[p.parameterId] ?? null}
                        disabled={busy}
                        onchange={(val) => {
                          timeRangeInputs = { ...timeRangeInputs, [p.parameterId]: val };
                          resetPreview();
                        }}
                      />
                    {:else}
                      <Input
                        label={`预览取值 ${p.label}`}
                        value={previewInputs[p.parameterId] ?? ''}
                        placeholder={p.valueType === 'string[]' ? '多个值用逗号或顿号分隔' : '留空使用当前取值'}
                        disabled={busy}
                        oninput={(val) => {
                          previewInputs = { ...previewInputs, [p.parameterId]: val };
                          resetPreview();
                        }}
                      />
                    {/if}
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      {#if candidate.document.schemaVersion !== '6.5'}
        <Checkbox
          value={candidate.retainDimensionValues}
          label="发布时保留当前维度取值作为默认值"
          disabled={busy}
          onchange={(checked) => publication.revise({ retainDimensionValues: checked })}
        />
      {:else}
        <p class="muted">发布后保存为无默认值的参数模板，本次预览输入不会写入模板。</p>
      {/if}

      {#each candidate.validation.issues as issue}
        <Alert type={issue.severity === 'blocking' ? 'error' : 'warning'} compact role={issue.severity === 'blocking' ? 'alert' : 'status'}>
          {issue.severity === 'blocking' ? '阻断' : '提示'}：{issue.message}
        </Alert>
      {/each}

      <div class="action-row">
        <Button variant="primary" disabled={busy} onclick={preview}>预览当前候选</Button>
      </div>
      {#if inputError}<Alert type="error" compact role="alert">{inputError}</Alert>{/if}
    </div>

    {#if view.preview}
      <div class="step-card preview-card" aria-label="候选执行预览">
        <h3>执行效果预览</h3>
        <RuntimeView {aiSummary} document={view.preview.document} execution={view.preview} {dataGateway} />
      </div>
    {/if}

    <div class="step-card confirm-card">
      <Checkbox
        value={acknowledged}
        label="我已核对当前候选、变更摘要及保留取值选择"
        disabled={busy || !view.preview || !candidate.validation.valid}
        onchange={(checked) => (acknowledged = checked)}
      />
      <div class="action-row">
        <PrimaryAction
          disabled={busy || !view.preview || !candidate.validation.valid || !acknowledged}
          onclick={() => {
            acknowledged = false;
            void publication.confirmAndPublish();
          }}
        >
          人工确认并发布
        </PrimaryAction>
        <span class="muted">如需修改页面内容，请先取消评审，返回工作台保存后重新发起。</span>
      </div>
    </div>
  {/if}

  {#if view.published}
    <Alert type="success" compact testId="published-reference">
      发布成功（模板版本已生成，已锁定当前修订）。
    </Alert>
  {/if}
</section>

<style>
  .review { display: flex; flex-direction: column; gap: 16px; padding: 24px; max-width: 1080px; margin: 0 auto; color: var(--tv-color-text, #191919); font-size: 14px; }
  .review-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  h2 { margin: 0; font-size: 18px; font-weight: 600; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; }
  .subtitle { margin: 4px 0 0; font-size: 12px; color: var(--tv-color-text-weaken, #808080); }
  .status-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .step-card { display: flex; flex-direction: column; gap: 12px; padding: 16px; background: var(--tv-color-bg-3, #ffffff); border: 1px solid var(--tv-color-border-divider, #f0f0f0); border-radius: var(--tv-border-radius-lg, 8px); }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .meta-tags { display: flex; gap: 6px; flex-wrap: wrap; }
  .diff-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
  .diff-list li { padding: 8px 10px; border-radius: 6px; background: var(--tv-color-bg, #f5f5f5); font-size: 13px; }
  .diff-summary { display: block; color: var(--tv-color-text, #191919); }
  .tech-detail { margin-top: 6px; font-size: 12px; color: var(--tv-color-text-weaken, #808080); }
  .tech-detail summary { cursor: pointer; user-select: none; }
  .tech-grid { display: flex; flex-direction: column; gap: 4px; margin-top: 6px; }
  .table-wrap { overflow-x: auto; }
  .param-table { width: 100%; border-collapse: collapse; font-size: 13px; }
  .param-table th, .param-table td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--tv-color-border-divider, #f0f0f0); vertical-align: middle; }
  .param-table th { background: var(--tv-color-bg, #f5f5f5); color: var(--tv-color-text-secondary, #595959); font-weight: 600; font-size: 12px; }
  .param-name { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .param-badges { display: inline-flex; gap: 4px; }
  .action-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .muted { margin: 0; font-size: 12px; color: var(--tv-color-text-weaken, #808080); }
  .preview-card { background: var(--tv-color-bg, #fafafa); }
  .confirm-card { border-color: var(--tv-color-info-bg-light, #deecff); background: var(--tv-color-bg-active-emphasize-light, #f0f7ff); }
</style>
