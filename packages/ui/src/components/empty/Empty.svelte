<svelte:options css="injected" />
<script lang="ts">
  import { useUiMessages } from '../../shared/messages';
  const readUi = useUiMessages();
  const { message }: { message?: string } = $props();
  const text = $derived(message ?? readUi().emptyData);
</script>
<div class="empty" role="status">{text}</div>
<style>.empty{padding:32px 16px;text-align:center;color:#808080;font-size:14px;line-height:1.5}</style>
