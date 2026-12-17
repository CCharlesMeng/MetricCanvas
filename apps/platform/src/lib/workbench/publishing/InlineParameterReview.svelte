<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { Alert, Button, Checkbox, DatePicker, Input, Tag, Textarea } from '@metriccanvas/ui';
  import PrimaryAction from '../../PrimaryAction.svelte';
  import type { DataGateway } from '@metriccanvas/engine';
  import type { PlatformServices } from '../../integration/services';
  import type { createInlineParameterPublication } from './inline-parameter-publication';

  const {
    publication,
    dataGateway,
    aiSummary,
    runtime,
  }: {
    publication: ReturnType<typeof createInlineParameterPublication>;
    dataGateway?: DataGateway;
    aiSummary?: PlatformServices['aiSummary'];
    runtime?: PlatformServices['runtime'];
  } = $props();

  let view = $state(untrack((): ReturnType<typeof publication.snapshot> => publication.snapshot()));
  let confirmed = $state(false);
  let inputs = $state('{}');
  let inputError = $state('');
  let fieldInputs = $state<Record<string, string>>({});
  let rangeInputs = $state<Record<string, { from: string; to: string } | null>>({});
  let replacements = $state('{}');
  let replacementError = $state('');

  onMount((): (() => void) =>
    publication.subscribe((s): void => {
      view = s;
      confirmed = false;
    }),
  );

  const busy = $derived(['busy', 'queued', 'unknown', 'published'].includes(view.phase));

  function formatParamType(type: string): string {
    if (type === 'time') {
      return '时间区间';
    }
    if (type === 'dimension') {
      return '维度取值';
    }
    if (type === 'number') {
      return '数值';
    }
    if (type === 'boolean') {
      return '布尔';
    }
    if (type === 'string') {
      return '文本';
    }
    return type;
  }

  function formatOriginal(value: unknown): string {
    if (Array.isArray(value)) {
      return value.map(String).join('、');
    }
    if (value && typeof value === 'object') {
      const obj = value as Record<string, unknown>;
      if (typeof obj.start === 'string' && typeof obj.end === 'string') {
        return `${obj.start} 至 ${obj.end}`;
      }
      return JSON.stringify(value);
    }
    return value === undefined || value === null ? '—' : String(value);
  }

  function syncStructuredInputs(): void {
    const next: Record<string, unknown> = {};
    for (const c of view.extraction?.candidates ?? []) {
      if (!view.selected.includes(c.id)) {
        continue;
      }
      if (c.declaration.type === 'time') {
        const range = rangeInputs[c.id];
        if (range?.from && range?.to) {
          next[c.id] = { start: range.from, end: range.to, granularity: 'day' };
        }
        continue;
      }
      const raw = (fieldInputs[c.id] ?? '').trim();
      if (!raw) {
        continue;
      }
      if (c.declaration.type === 'dimension') {
        next[c.id] = raw
          .split(/[,，、]/)
          .map((v): string => v.trim())
          .filter(Boolean);
      } else if (c.declaration.type === 'number' && !Number.isNaN(Number(raw))) {
        next[c.id] = Number(raw);
      } else {
        next[c.id] = raw;
      }
    }
    inputs = JSON.stringify(next, null, 2);
    inputError = '';
    publication.setInputs(next);
  }

  function setInputs(text: string): void {
    inputs = text;
    try {
      publication.setInputs(JSON.parse(text));
      inputError = '';
    } catch {
      publication.setInputs({});
      inputError = '请输入以参数 ID 为键的 JSON 对象。';
    }
  }

  function setReplacements(text: string): void {
    replacements = text;
    try {
      publication.setTextReplacements(JSON.parse(text));
      replacementError = '';
    } catch {
      publication.setTextReplacements({});
      replacementError = '请输入以提示的文本路径为键、文本或参数引用为值的 JSON 对象。';
    }
  }

  const messageType = $derived.by((): 'success' | 'warning' | 'info' => {
    if (view.phase === 'published') {
      return 'success';
    }
    return view.phase === 'unknown' ? 'warning' : 'info';
  });
</script>

<section aria-label="页面参数模板评审" class="inline-review">
  <header class="review-header">
    <div>
      <h2>页面参数模板</h2>
      <p class="subtitle">提取页面中可复用的动态参数，预览核对后保存为无默认值的参数模板。</p>
    </div>
    <Button disabled={view.submissionStarted} onclick={(): void => publication.cancel()}>取消模板评审</Button>
  </header>

  {#if view.message}
    <Alert
      type={messageType}
      compact
      role="status"
    >
      {view.message}
    </Alert>
  {/if}

  {#if !view.extraction}
    <div class="step-card">
      <p class="muted">系统将自动扫描当前页面查询中可抽取为模板参数的条件。</p>
      <div>
        <PrimaryAction disabled={busy} onclick={(): Promise<void> => publication.prepare()}>提取参数候选</PrimaryAction>
      </div>
    </div>
  {:else}
    <div class="step-card">
      <h3>候选参数（{view.extraction.candidates.length}）</h3>
      <div class="candidate-list">
        {#each view.extraction.candidates as c (c.id)}
          {@const checked = view.selected.includes(c.id)}
          <div class="candidate-item">
            <div class="candidate-head">
              <Checkbox
                value={checked}
                label={`${c.declaration.label ?? c.id}（${c.id}，${c.declaration.type}）`}
                disabled={busy}
                onchange={(nextChecked): void => {
                  publication.select(
                    nextChecked ? [...view.selected, c.id] : view.selected.filter((id): boolean => id !== c.id),
                  );
                }}
              />
              <Tag type="info">{formatParamType(c.declaration.type)}</Tag>
            </div>
            <p class="muted">
              当前值：{formatOriginal(c.originalValue)} · 覆盖 {c.coveredQueries.length} 个查询{c.uncoveredQueries.length ? `（未覆盖 ${c.uncoveredQueries.length} 个）` : ''}
            </p>
            {#if checked}
              <div class="candidate-preview-input">
                {#if c.declaration.type === 'time'}
                  <DatePicker
                    label={`预览 ${c.declaration.label ?? c.id}`}
                    precision="date"
                    range
                    value={rangeInputs[c.id] ?? null}
                    disabled={busy}
                    onchange={(val): void => {
                      rangeInputs = { ...rangeInputs, [c.id]: val };
                      syncStructuredInputs();
                    }}
                  />
                {:else}
                  <Input
                    label={`预览 ${c.declaration.label ?? c.id}`}
                    value={fieldInputs[c.id] ?? ''}
                    placeholder="留空使用原值；多个值用顿号或逗号分隔"
                    disabled={busy}
                    oninput={(val): void => {
                      fieldInputs = { ...fieldInputs, [c.id]: val };
                      syncStructuredInputs();
                    }}
                  />
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      </div>

      {#if view.extraction.skipped.length > 0}
        <details class="sub-details">
          <summary>未自动提取项（{view.extraction.skipped.length}）</summary>
          <ul class="skipped-list">
            {#each view.extraction.skipped as item}
              <li>{item.reason}（{item.path}）</li>
            {/each}
          </ul>
        </details>
      {/if}

      <div class="field-block">
        <span class="field-label">高级：本次预览输入 JSON（与上方表单同步，留空对象使用原值）</span>
        <Textarea label="模板预览输入" value={inputs} rows={2} disabled={busy} oninput={setInputs} />
        {#if inputError}<Alert type="error" compact role="alert">{inputError}</Alert>{/if}
      </div>

      <details class="sub-details">
        <summary>修正仍含原值的展示文本</summary>
        <div class="field-block">
          <span class="field-label">按预览提示路径显式替换展示文本</span>
          <Textarea label="模板文本修正" value={replacements} rows={2} disabled={busy} oninput={setReplacements} />
        </div>
      </details>
      {#if replacementError}<Alert type="error" compact role="alert">{replacementError}</Alert>{/if}

      <div class="action-row">
        <Button
          variant="primary"
          disabled={busy || !!inputError || !!replacementError}
          onclick={(): Promise<void> => publication.preview()}
        >
          预览参数模板
        </Button>
      </div>
    </div>

    {#if view.previewDocument}
      <div class="step-card preview-card">
        <h3>模板预览效果</h3>
        <RuntimeView
          {aiSummary}
          displayInputs={runtime?.displayInputs}
          displayDictionaries={runtime?.displayDictionaries}
          regionMap={runtime?.regionMap}
          hostCanExport={runtime?.hostCanExport}
          exportHandler={runtime?.exportHandler}
          onAuthRequired={runtime?.onAuthRequired}
          locale={runtime?.locale}
          filterEditing={runtime?.filterEditing}
          document={view.previewDocument}
          dataGateway={runtime?.dataGateway ?? dataGateway}
        />
      </div>
    {/if}

    <div class="step-card confirm-card">
      <Checkbox
        value={confirmed}
        label="已核对本次参数、覆盖范围和预览，保存无值模板"
        disabled={busy || !view.previewDocument}
        onchange={(checked): boolean => (confirmed = checked)}
      />
      <div>
        <PrimaryAction
          disabled={busy || !!inputError || !!replacementError || !confirmed || !view.previewDocument}
          onclick={(): Promise<void> => publication.confirmAndPublish()}
        >
          确认保存模板
        </PrimaryAction>
      </div>
    </div>
  {/if}
</section>

<style>
  .inline-review {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px;
    max-width: 1080px;
    margin: 0 auto;
    color: var(--tv-color-text, #191919);
    font-size: 14px;
  }
  .review-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
  h2 { margin: 0; font-size: 18px; font-weight: 600; }
  h3 { margin: 0; font-size: 14px; font-weight: 600; }
  .subtitle, .muted { margin: 4px 0 0; font-size: 12px; color: var(--tv-color-text-weaken, #808080); }
  .step-card {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px;
    background: var(--tv-color-bg-3, #ffffff);
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: var(--tv-border-radius-lg, 8px);
  }
  .candidate-list { display: flex; flex-direction: column; gap: 10px; }
  .candidate-item {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: 6px;
    background: var(--tv-color-bg, #fafafa);
  }
  .candidate-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
  .candidate-preview-input { margin-top: 4px; max-width: 360px; }
  .field-block { display: flex; flex-direction: column; gap: 6px; }
  .field-label { font-size: 12px; color: var(--tv-color-text-secondary, #595959); }
  .sub-details {
    padding: 8px 10px;
    border: 1px solid var(--tv-color-border-divider, #f0f0f0);
    border-radius: 6px;
    background: var(--tv-color-bg, #fafafa);
    font-size: 12px;
    color: var(--tv-color-text-secondary, #595959);
  }
  .sub-details summary { cursor: pointer; user-select: none; }
  .skipped-list { margin: 8px 0 0; padding-left: 18px; display: grid; gap: 4px; }
  .action-row { display: flex; gap: 12px; }
  .preview-card { background: var(--tv-color-bg, #fafafa); }
  .confirm-card { border-color: var(--tv-color-info-bg-light, #deecff); background: var(--tv-color-bg-active-emphasize-light, #f0f7ff); }
</style>
