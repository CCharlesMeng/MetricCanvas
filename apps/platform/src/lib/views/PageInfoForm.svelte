<script lang="ts">
  import { Checkbox, Input, Textarea } from '@metriccanvas/ui';
  import type { PageInfoRecord } from '../integration/contract';

  const {
    value,
    disabled = false,
    onchange,
    onreplace,
  }: {
    value: PageInfoRecord;
    disabled?: boolean;
    onchange: (value: PageInfoRecord) => void;
    onreplace?: (value: boolean) => void;
  } = $props();

  let replace = $state(false);
  function field(key: 'title' | 'description' | 'accessPath', text: string): void {
    onchange({ ...value, [key]: text });
  }
</script>

<div class="fields">
  <div class="field-item">
    <p class="field-label">页面标题</p>
    <Input
      label="页面标题"
      value={value.title}
      disabled={disabled || (value.titleIsBound && !replace)}
      oninput={(text): void => field('title', text)}
    />
    {#if value.titleIsBound}
      <div class="field-option">
        <Checkbox
          value={replace}
          {disabled}
          label="改为固定标题"
          onchange={(checked): void => {
            replace = checked;
            onreplace?.(replace);
          }}
        />
      </div>
    {/if}
  </div>
  <div class="field-item">
    <p class="field-label">页面描述</p>
    <Textarea
      label="页面描述"
      value={value.description}
      {disabled}
      oninput={(text): void => field('description', text)}
      rows={3}
    />
  </div>
  {#if value.accessPath !== undefined}
    <div class="field-item">
      <p class="field-label">可访问路径</p>
      <Input
        label="可访问路径"
        value={value.accessPath}
        placeholder={`/path/to/page?pageId=${value.pageId}`}
        {disabled}
        oninput={(text): void => field('accessPath', text)}
      />
      <p class="field-hint">请填写以 / 开头且包含具体路径的站内地址，并保留当前页面 ID（如 /reports/monthly?pageId={value.pageId}）。</p>
    </div>
  {/if}
</div>

<style>
  .fields {
    display: grid;
    gap: 20px;
  }
  .field-label {
    margin: 0 0 8px;
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text, #191919);
  }
  .field-option {
    margin-top: 8px;
  }
  .field-hint {
    margin: 6px 0 0;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.5;
  }
</style>
