<script lang="ts">
  import { untrack } from 'svelte';
  import type { DataInspector } from '@metriccanvas/engine';
  import { isEnglishUiLocale } from '@metriccanvas/ui';
  import RepairControls from './workbench/ai-bridge/RepairControls.svelte';
  import type { RepairContext, RepairPlan } from './workbench/ai-bridge/repair-turn';
  import ToolAction from './ToolAction.svelte';
  const { reader, selected, locale, locate, register, surface, repair, send, busy, progress }: {
    reader: DataInspector;
    repair?: () => RepairContext | undefined;
    send?: (plan: RepairPlan, ids: string[]) => Promise<void>;
    busy?: boolean;
    progress?: string;
    surface?: HTMLElement;
    register?: (reader: DataInspector) => () => void;
    selected?: string | null;
    locale?: string;
    locate?: (component: string, slot: string, id: string, studio: boolean) => void;
  } = $props();
  $effect(() => {
    try {
      const listen = register;
      const current = reader;
      const dispose = untrack(() => listen?.(current));
      return (): void => {
        try {
          dispose?.();
        } catch {
          // The integration cannot block teardown.
        }
      };
    } catch {
      return undefined;
    }
  });
  let open = $state(false);
  const english = $derived(isEnglishUiLocale(locale));
  const label = $derived(english ? 'Data inspector' : '数据诊断');
  function close(): void {
    open = false;
  }
  function jump(component: string, slot: string, id: string, studio: boolean): void {
    close();
    locate?.(component, slot, id, studio);
  }
</script>
<ToolAction ariaLabel={label} expanded={open} onclick={(): void => { open = !open; }}>{label}</ToolAction>
{#if open}
  {#await import('@metriccanvas/engine/ui/inspector')}
    <span role="status" style="position: fixed; inset: 4rem 1rem auto auto">{english ? 'Loading…' : '加载中…'}</span>
  {:then module}
    <RepairControls {reader} {repair} {send} {busy} {progress} {english}>
      {#snippet children(actions)}
        <module.DataInspectorPanel {actions} {reader} {surface} {locale} {selected} onclose={close} locate={locate ? jump : undefined} />
      {/snippet}
    </RepairControls>
  {:catch}
    <button type="button" onclick={close}>{english ? 'Inspector unavailable · Close' : '诊断面板加载失败，点击关闭'}</button>
  {/await}
{/if}
