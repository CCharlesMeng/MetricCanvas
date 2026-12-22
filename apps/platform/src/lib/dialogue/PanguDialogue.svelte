<script lang="ts">
  import { untrack } from 'svelte';
  import ToolAction from '../ToolAction.svelte';
  import type { DialogueAdapter, DialogueMountContext } from './port';
  import { attachDialogue } from './lifecycle';
  const {
    adapter,
    context,
    onCollapse,
  }: { adapter: DialogueAdapter; context?: DialogueMountContext; onCollapse?: () => void } = $props();
  let container: HTMLDivElement;
  let error = $state('');
  let prevAdapter: DialogueAdapter | undefined;
  $effect((): (() => void) => {
    const currentAdapter = adapter;
    const trackContext = Boolean(currentAdapter.agent) && !currentAdapter.updateContext;
    const initialContext = trackContext
      ? context
      : untrack((): DialogueMountContext | undefined => context);
    error = '';
    return attachDialogue(
      currentAdapter,
      container,
      (cause): void => {
        error = cause instanceof Error ? cause.message : String(cause);
      },
      initialContext,
    );
  });
  $effect((): void => {
    const currentAdapter = adapter;
    const nextContext = context;
    if (prevAdapter === currentAdapter) {
      currentAdapter.updateContext?.(nextContext);
    } else {
      prevAdapter = currentAdapter;
    }
  });
</script>
<div class="dialogue" aria-label="盘古对话模块">
  {#if error}
    <div role="status" data-testid="chat-unavailable">
      <h2>公共 Chat 暂不可用</h2>
      <p>{error}</p>
      <p>你可以从页面目录打开已保存页面，继续人工页面搭建。</p>
      {#if onCollapse}
        <div class="collapse-hint"><ToolAction icon="panel-left" onclick={onCollapse}>收起对话栏以扩大画布</ToolAction></div>
      {/if}
    </div>
  {/if}
  <div class="mount" bind:this={container}></div>
</div>
<style>
  .dialogue { height: 100%; min-height: 0; display: flex; flex-direction: column; background: var(--surface); color: var(--text); }
  .mount { flex: 1; min-height: 0; }
  [role='status'] { padding: 20px; font-size: 13px; color: var(--muted); }
  h2 { font-size: 16px; color: var(--text); }
  .collapse-hint { margin-top: 12px; }
</style>
