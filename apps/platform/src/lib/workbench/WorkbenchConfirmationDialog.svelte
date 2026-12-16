<svelte:options css="injected" />
<script lang="ts">
  import { Dialog } from '@metriccanvas/ui';
  import PrimaryAction from '../PrimaryAction.svelte';
  import ToolAction from '../ToolAction.svelte';
  import { getWorkbenchConfirmations } from './workbench-confirmations.svelte';

  const confirmations = getWorkbenchConfirmations();
</script>

{#if confirmations.pending}
  {@const request = confirmations.pending}
  {@const leaving = request.kind === 'leave'}
  <Dialog
    open
    title={leaving ? '离开当前页面' : '发布当前页面'}
    onclose={(): void => request.answer(false)}
  >
    <p>{request.message}</p>
    {#snippet footer()}
      <ToolAction onclick={(): void => request.answer(false)}>取消</ToolAction>
      <PrimaryAction
        variant={leaving ? 'danger' : 'primary'}
        onclick={(): void => request.answer(true)}
      >{leaving ? '放弃修改并离开' : '确认发布'}</PrimaryAction>
    {/snippet}
  </Dialog>
{/if}
