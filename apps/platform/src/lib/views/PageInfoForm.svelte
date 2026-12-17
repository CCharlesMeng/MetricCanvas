<script lang="ts">
  import { Checkbox, Input, Textarea } from '@metriccanvas/ui';
  import type { PageInfoRecord } from '../integration/contract';
  import { normalizeAccessPathInput, stripLeadingSlash } from '../page-assets/info-edit';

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
  let pathControl: HTMLDivElement | undefined;
  function field(key: 'title' | 'description' | 'accessPath', text: string): void {
    onchange({ ...value, [key]: text });
  }
  function handleAccessPathInput(text: string): void {
    const normalized = normalizeAccessPathInput(text);
    const display = stripLeadingSlash(normalized);
    field('accessPath', normalized);
    if (text !== display) {
      const input = pathControl?.querySelector('input');
      if (input) {
        input.value = display;
      }
    }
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
  <div class="field-item">
    <p class="field-label">可访问路径</p>
    <div class="path-input" class:is-disabled={disabled}>
      <span class="path-prefix" aria-hidden="true">/</span>
      <div class="path-control" bind:this={pathControl}>
        <Input
          label="可访问路径"
          value={stripLeadingSlash(value.accessPath)}
          placeholder="请填写这个页面的可访问 URL"
          {disabled}
          oninput={handleAccessPathInput}
        />
      </div>
    </div>
    <p class="field-hint">可选。无需填写开头斜杠，保存时会自动补齐 /（如填写 ioc-contract-overview）。</p>
  </div>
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
  .path-input {
    display: flex;
    align-items: stretch;
    width: 100%;
  }
  .path-prefix {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 32px;
    padding: 0 10px;
    box-sizing: border-box;
    height: var(--tv-size-height-md, 32px);
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text-weaken, #808080);
    background: var(--tv-color-bg-secondary-hover, #f5f5f5);
    border: 1px solid var(--tv-color-border, #c2c2c2);
    border-right: 0;
    border-radius: var(--tv-border-radius-md, 6px) 0 0 var(--tv-border-radius-md, 6px);
    user-select: none;
    transition: border-color 0.2s cubic-bezier(0.645, 0.045, 0.355, 1);
  }
  .path-input:hover:not(.is-disabled) .path-prefix,
  .path-input:focus-within:not(.is-disabled) .path-prefix {
    border-color: var(--tv-color-border-hover, #191919);
  }
  .path-input.is-disabled .path-prefix {
    border-color: var(--tv-color-border-disabled, #dbdbdb);
    background: var(--tv-color-bg-disabled, #f0f0f0);
    color: var(--tv-color-text-disabled, #c2c2c2);
    cursor: not-allowed;
  }
  .path-control {
    flex: 1;
    min-width: 0;
  }
  .path-control :global(.mc-ui-input) {
    display: block;
  }
  .path-control :global(.mc-ui-input__inner) {
    border-top-left-radius: 0;
    border-bottom-left-radius: 0;
  }
  .field-hint {
    margin: 6px 0 0;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.5;
  }
</style>
