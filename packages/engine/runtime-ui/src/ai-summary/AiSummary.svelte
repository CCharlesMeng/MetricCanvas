<svelte:options css="injected" />
<script lang="ts">
  import { getContext, onDestroy, untrack } from 'svelte';
  import { SUMMARY_EXPORT_CAPTURE, type SummaryCapture } from '../export/export-render-state';
  import {
    activePageComponents,
    engineUiMessages,
    hasAiSummaryBody,
    type AiSummaryProps,
  } from '@metriccanvas/page/internal';
  import type { PageDataSnapshots } from '../../../runtime/src';
  import { useRuntimeLocale } from '../../../widgets/src/internal';
  import AiSummaryView from './view/AiSummaryView.svelte';
  import {
    AI_SUMMARY_RUNTIME_CONTEXT,
    assembleGenerationInput,
    type AiSummaryRuntimeReader,
  } from './runtime/input';
  import { aiSummaryTaskSession } from './runtime/session';
  import { summaryContent } from './view/content';
  import type { AiSummaryConfig, AiSummarySnapshot } from './types';

  const {
    props,
    componentId = '',
    sourceSnapshots,
    config,
  }: {
    props: AiSummaryProps;
    componentId?: string;
    sourceSnapshots: PageDataSnapshots;
    config?: AiSummaryConfig;
  } = $props();
  const runtime = getContext<AiSummaryRuntimeReader | undefined>(AI_SUMMARY_RUNTIME_CONTEXT);
  const capture = getContext<SummaryCapture | undefined>(SUMMARY_EXPORT_CAPTURE);
  const readLocale = useRuntimeLocale();
  let data = $state<AiSummarySnapshot>({ status: 'loading' });
  let retry = $state(0);
  let lastRetry = 0;
  let unsubscribe: (() => void) | undefined;

  function stopWatching(): void {
    unsubscribe?.();
    unsubscribe = undefined;
  }
  onDestroy(stopWatching);

  $effect((): (() => void) | undefined => {
    if (!componentId || !capture) {
      return undefined;
    }
    const id = componentId;
    capture.set(id, (): AiSummarySnapshot => data);
    return (): void => {
      capture.delete(id);
    };
  });

  $effect((): void => {
    const force = retry !== lastRetry;
    lastRetry = retry;
    if (hasAiSummaryBody(props)) {
      stopWatching();
      data = providedContent(props.body ?? '');
      return;
    }
    const context = runtime?.();
    const input = context && assembleGenerationInput(props, componentId, sourceSnapshots, context);
    if (!context || !input) {
      stopWatching();
      data = { status: 'loading' };
      return;
    }
    // A retained tab still receives its in-flight result. Its current projection can omit the query.
    if (
      !activePageComponents(context.page, context.tabs).some(
        (component): boolean => component.id === componentId,
      )
    ) {
      return;
    }
    stopWatching();
    if (!config) {
      data = {
        status: 'error',
        error: { message: engineUiMessages(readLocale()).aiSummaryMissingGenerator },
      };
      return;
    }
    const options = config;
    // Session creation and result callbacks must not become reactive input dependencies.
    unsubscribe = untrack((): () => void =>
      aiSummaryTaskSession(options).watch(
        input,
        (next): void => {
          data = next;
        },
        force,
      ),
    );
  });

  function providedContent(body: string): AiSummarySnapshot {
    try {
      return summaryContent(body);
    } catch {
      return { status: 'empty' };
    }
  }
</script>

<AiSummaryView props={{ title: props.title, variant: props.variant }} {data} onretry={(): number => retry++} />
