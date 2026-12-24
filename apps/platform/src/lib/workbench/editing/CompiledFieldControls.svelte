<script lang="ts">
  import { Input, Select, Switch, Textarea } from '@metriccanvas/ui';
  import SegmentedControl from './SegmentedControl.svelte';
  import type { CompiledChoiceOption, CompiledFieldControl } from './control-compiler';

  const {
    controls,
    busy = false,
    onCommit,
  }: {
    controls: CompiledFieldControl[];
    busy?: boolean;
    onCommit: (key: string, value: unknown) => void;
  } = $props();

  function isSwitchChecked(control: CompiledFieldControl): boolean {
    if (control.semanticKind === 'toggle.optionalLiteral') {
      return (
        control.value === true ||
        (control.literalValue !== undefined && control.value === control.literalValue)
      );
    }
    return control.value === true;
  }

  function stringValue(value: unknown): string {
    return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  }

  function numberValueText(value: unknown): string {
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
  }

  function selectOptionsOf(control: CompiledFieldControl): CompiledChoiceOption[] {
    const choices = control.choices ?? [];
    if (!control.optional || choices.some((item): boolean => item.value === '')) {
      return choices;
    }
    return [{ value: '', label: '默认' }, ...choices];
  }

  function textPlaceholder(control: CompiledFieldControl): string {
    if (control.isDynamicText) {
      return '包含动态引用，编辑后将转为固定文字';
    }
    return control.optional ? '默认' : '';
  }

  function commitText(control: CompiledFieldControl, raw: string): void {
    if (raw === '' && control.optional) {
      onCommit(control.key, undefined);
      return;
    }
    onCommit(control.key, raw);
  }
</script>

{#if controls.length > 0}
  <div class="compiled-controls">
    {#each controls as control (control.key)}
      {#if control.controlKind === 'switch'}
        <div class="switch-row" data-field-binding={control.fieldBinding}>
          <span class="field-label">{control.label}</span>
          <Switch
            label={control.label}
            value={isSwitchChecked(control)}
            disabled={busy}
            onchange={(checked): void => onCommit(control.key, checked)}
          />
        </div>
      {:else if control.controlKind === 'segmented'}
        <div class="field-group">
          <div class="field-head">
            <span class="field-label">{control.label}</span>
            {#if control.isDynamicText}
              <span class="dynamic-pill">动态引用</span>
            {/if}
          </div>
          <SegmentedControl
            label={control.label}
            value={stringValue(control.value)}
            options={control.choices ?? []}
            allowClear={control.optional}
            disabled={busy}
            fieldBinding={control.fieldBinding}
            onchange={(val): void => onCommit(control.key, val === '' ? undefined : val)}
          />
          {#if control.isDynamicText}
            <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
          {/if}
        </div>
      {:else if control.controlKind === 'select'}
        <div class="field-group" data-field-binding={control.fieldBinding}>
          <div class="field-head">
            <span class="field-label">{control.label}</span>
            {#if control.isDynamicText}
              <span class="dynamic-pill">动态引用</span>
            {/if}
          </div>
          {#if (control.choices?.length ?? 0) > 0}
            <Select
              label={control.label}
              value={stringValue(control.value)}
              disabled={busy}
              options={selectOptionsOf(control)}
              onchange={(val): void => onCommit(control.key, val === '' ? undefined : val)}
            />
          {:else}
            <span class="empty-hint">{control.emptyOptionsHint ?? '暂无可选项'}</span>
          {/if}
          {#if control.isDynamicText}
            <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
          {/if}
        </div>
      {:else if control.controlKind === 'textarea'}
        <div class="field-group" data-field-binding={control.fieldBinding}>
          <div class="field-head">
            <span class="field-label">{control.label}</span>
            {#if control.isDynamicText}
              <span class="dynamic-pill">动态引用</span>
            {/if}
          </div>
          <Textarea
            label={control.label}
            value={stringValue(control.value)}
            placeholder={textPlaceholder(control)}
            disabled={busy}
            oncommit={(val): void => commitText(control, val)}
          />
          {#if control.isDynamicText}
            <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
          {/if}
        </div>
      {:else if control.controlKind === 'number'}
        <div class="field-group" data-field-binding={control.fieldBinding}>
          <div class="field-head">
            <span class="field-label">{control.label}</span>
            {#if control.isDynamicText}
              <span class="dynamic-pill">动态引用</span>
            {/if}
          </div>
          <Input
            label={control.label}
            type="number"
            value={numberValueText(control.value)}
            placeholder={control.optional ? '默认' : ''}
            disabled={busy}
            oncommit={(val): void =>
              onCommit(control.key, val.trim() === '' ? undefined : Number(val))}
          />
          {#if control.isDynamicText}
            <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
          {/if}
        </div>
      {:else}
        <div class="field-group" data-field-binding={control.fieldBinding}>
          <div class="field-head">
            <span class="field-label">{control.label}</span>
            {#if control.isDynamicText}
              <span class="dynamic-pill">动态引用</span>
            {/if}
          </div>
          <Input
            label={control.label}
            value={stringValue(control.value)}
            placeholder={textPlaceholder(control)}
            disabled={busy}
            oncommit={(val): void => commitText(control, val)}
          />
          {#if control.isDynamicText}
            <span class="dynamic-note">包含动态引用，编辑后将转为固定文字</span>
          {/if}
        </div>
      {/if}
    {/each}
  </div>
{/if}

<style>
  .compiled-controls {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .field-group {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .field-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .switch-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 30px;
  }
  .field-label {
    font-size: var(--tv-font-size-sm, 12px);
    font-weight: 500;
    color: var(--tv-color-text-secondary, #595959);
    line-height: 1.4;
  }
  .dynamic-pill {
    flex: none;
    padding: 1px 6px;
    border-radius: 4px;
    background: #fff7e6;
    color: #ad6800;
    font-size: 11px;
    font-weight: 500;
    line-height: 16px;
  }
  .dynamic-note,
  .empty-hint {
    font-size: 11px;
    color: var(--tv-color-text-weaken, #808080);
    line-height: 1.4;
  }
</style>
