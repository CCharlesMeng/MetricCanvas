<script lang="ts">
  import { setContext } from 'svelte';
  import type { ExecutionBootstrap } from '@metriccanvas/engine';
  import RevisionPreview from '../../src/lib/RevisionPreview.svelte';
  import { createPlatformNavigation } from '../../src/lib/integration/navigation';
  import { createPlatformServices, PLATFORM_CONTEXT } from '../../src/lib/integration/services';
  import { createPlatformSession } from '../../src/lib/integration/session';
  import type { PageRevision } from '../../src/lib/page-assets/contract';

  const {
    readRevision,
    executeRevision,
  }: {
    readRevision: (pageId: string, revisionId: string, signal?: AbortSignal) => Promise<PageRevision>;
    executeRevision?: (revision: PageRevision, signal: AbortSignal) => Promise<ExecutionBootstrap>;
  } = $props();

  const session = createPlatformSession({
    readConfig: (): {
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
      operatorId: string;
      workspaceId: string;
    } => ({
      dqeEndpoint: '/fixture-dqe',
      pageMetadataBaseUrl: '/fixture-assets',
      authToken: 'fixture',
      operatorId: 'preview-user',
      workspaceId: 'preview-workspace',
    }),
  });
  const navigation = createPlatformNavigation(document.body, '/tests/browser');
  const services = createPlatformServices(session, navigation, { embedded: false });
  setContext(PLATFORM_CONTEXT, services);

  let revisionId = $state('r1');
  let shown = $state(true);

  export function change(next: string): void {
    revisionId = next;
  }

  export function remove(): void {
    shown = false;
  }
</script>

{#if shown}
  <RevisionPreview pageId="t04-example" {revisionId} {readRevision} {executeRevision} />
{/if}
