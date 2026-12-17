<script lang="ts">
  import { Dialog, Select } from '@metriccanvas/ui';
  import type { Condition } from '../../page-bridge';
  import ToolAction from '../../ToolAction.svelte';
  import ConditionRuleEditor from './ConditionRuleEditor.svelte';
  import { conditionSummary, type ConditionFilter } from './condition-editor';
  import type { PropertyControl, PropertyEdit } from './property-edit';
  const {
    controls,
    filters,
    busy,
    onEdit,
  }: {
    controls: PropertyControl[];
    filters: ConditionFilter[];
    busy: boolean;
    onEdit: (edit: PropertyEdit) => string | void;
  } = $props();
  let editing = $state<string | null>(null);
  const configured = $derived(controls.filter((control): boolean => control.value !== undefined));
  const current = $derived(controls.find((control): boolean => control.id === editing));
  function apply(value: unknown): ReturnType<typeof onEdit> {
    if (busy || !current) {
      return '页面当前不可编辑。';
    }
    return onEdit({ ...current.target, value });
  }
</script>
{#if controls.length}
  <section aria-label="条件规则">
    <h5>条件规则</h5>
    {#if configured.length}
      {#each configured as control(control.id)}
        <div>
          <b>{control.label}</b>
          <p>{conditionSummary(control.value as Condition, filters)}</p>
          <ToolAction disabled={busy} onclick={(): string => (editing = control.id)}>编辑规则</ToolAction>
          <ToolAction
            disabled={busy}
            onclick={(): ReturnType<typeof onEdit> => onEdit({ ...control.target, value: undefined })}
          >移除规则</ToolAction>
        </div>
      {/each}
    {:else}<p>未设置附加条件，沿用页面默认行为。</p>{/if}
    <ToolAction
      disabled={busy}
      onclick={(): string =>
        (editing = controls.find((control): boolean => control.value === undefined)?.id ?? controls[0].id)}
    >添加条件</ToolAction>
  </section>
{/if}
<Dialog open={!!current} title="配置条件规则" onclose={(): null => (editing = null)}>
  {#if current}
    <div class="target-field"><p>作用对象与条件</p><Select
      label="作用对象与条件"
      value={current.id}
      options={controls.map((control): { value: string; label: string } => ({ value: control.id, label: control.label }))}
      disabled={busy}
      onchange={(next): string => (editing = next)}
    /></div>
    {#key current.id + JSON.stringify(current.value)}
      <ConditionRuleEditor
        value={current.value as Condition|undefined}
        {filters}
        {busy}
        onapply={apply}
        onclose={(): null => (editing = null)}
      />
    {/key}
    <p>应用后可在画布检查效果；确认保存后才会写入页面资产。无效条件不会覆盖原规则。</p>
  {/if}
</Dialog>
<style>
  section {
    display: grid;
    gap: 12px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--tv-color-border-divider,#f0f0f0);
    font-size: var(--tv-font-size-sm,12px);
    color: var(--tv-color-text-secondary,#595959)
  }
  h5{margin:0;color:var(--tv-color-text,#191919);font-size:var(--tv-font-size-sm,12px);font-weight:600}p{margin:0;line-height:1.6;overflow-wrap:anywhere}
  .target-field{display:grid;gap:8px;margin-bottom:20px}
</style>
