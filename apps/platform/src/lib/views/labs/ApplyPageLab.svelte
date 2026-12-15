<script lang="ts">
  const dev = import.meta.env.DEV;
  import { onMount } from 'svelte';
  import PageAuthoringWorkbench from '$lib/PageAuthoringWorkbench.svelte';
  import { installRuntimeConfig, readRuntimeConfig } from '$lib/runtime-config';
  import { createApplyPageFixture } from '$lib/workbench/ai-bridge/apply-page-fixture';
  let fixture = $state<ReturnType<typeof createApplyPageFixture> | null>(null);
  onMount((): (() => void) | undefined => {
    if (!dev) {
      return undefined;
    }
    const previous = readRuntimeConfig();
    if (!previous) {
      installRuntimeConfig({
        operatorId: 'apply-page-mock',
        workspaceId: crypto.randomUUID(),
        authToken: 'mock',
        pageMetadataBaseUrl: '/__unused-mock-assets',
        dqeEndpoint: '/__unused-mock-dqe',
      });
    }
    fixture = createApplyPageFixture(window);
    return (): void => {
      if (!previous) {
        installRuntimeConfig(null);
      }
    };
  });
</script>
{#if dev && fixture}
  <PageAuthoringWorkbench authoringPort={fixture.port} dialogueAdapter={fixture.adapter} />
{:else}
  <p>页面应用模拟入口仅供开发环境使用。</p>
{/if}
