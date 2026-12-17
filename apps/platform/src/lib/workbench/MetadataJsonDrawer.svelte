<script lang="ts">
  import { onMount } from 'svelte';
  import { Button, Checkbox, Drawer } from '@metriccanvas/ui';
  import { copyMetadataJson, formatMetadataJson, metadataInitialSources } from './metadata-json';

  const {
    document,
    pageId,
    transient,
    onclose,
  }: {
    document: Record<string, unknown>;
    pageId: string;
    transient: boolean;
    onclose: () => void;
  } = $props();

  let copyState = $state<'idle' | 'copied' | 'error'>('idle');
  let includedInitialSourceIds = $state<string[]>([]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;

  const sources = $derived(metadataInitialSources(document));
  const formatted = $derived(formatMetadataJson(document, new Set(includedInitialSourceIds)));
  const copyLabel = $derived.by((): string => {
    if (copyState === 'copied') {
      return '已复制';
    }
    if (copyState === 'error') {
      return '复制失败';
    }
    return '复制 JSON';
  });

  onMount((): (() => void) => (): void => {
    active = false;
    if (timer) {
      clearTimeout(timer);
    }
  });

  $effect((): void => {
    const available = new Set(sources.map((source): string => source.id));
    const next = includedInitialSourceIds.filter((id): boolean => available.has(id));
    if (next.length !== includedInitialSourceIds.length) {
      includedInitialSourceIds = next;
    }
  });

  function toggleSource(id: string, checked: boolean): void {
    includedInitialSourceIds = checked
      ? [...includedInitialSourceIds, id]
      : includedInitialSourceIds.filter((item): boolean => item !== id);
  }

  async function copy(): Promise<void> {
    try {
      await copyMetadataJson(formatted);
      if (active) {
        copyState = 'copied';
      }
    } catch {
      if (active) {
        copyState = 'error';
      }
    }
    if (!active) {
      return;
    }
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout((): string => (copyState = 'idle'), 1800);
  }
</script>

<Drawer open title="metadata.json" width="600px" onclose={(): void => onclose()}>
  <div data-testid="metadata-json-drawer">
    <p class="subtitle" data-testid="metadata-json-subtitle">
      页面 ID：{pageId} · {transient ? '临时页面' : '当前工作副本'}
    </p>
    {#if sources.length}
      <section class="initial-options" data-testid="metadata-initial-options" aria-label="内嵌初始行">
        <h3>内嵌初始行</h3>
        <p class="hint">默认不包含；勾选后复制内容包含对应页面数据源的初始行。</p>
        <div class="source-list">
          {#each sources as source (source.id)}
            <Checkbox
              value={includedInitialSourceIds.includes(source.id)}
              data-metadata-initial-source={source.id}
              onchange={(checked): void => toggleSource(source.id, checked)}
            >
              <code>{source.id}</code>
            </Checkbox>
          {/each}
        </div>
      </section>
    {/if}
    <pre
      role="region"
      aria-label="页面文档 JSON"
      data-testid="metadata-json-code"
      data-serialization-source="metadata-json-projection"
    ><code>{formatted}</code></pre>
    {#if copyState !== 'idle'}<p class="copy-status" role="status">{copyLabel}</p>{/if}
  </div>
  {#snippet footer()}
    <Button variant="primary" onclick={copy}>{copyLabel}</Button>
    <Button onclick={onclose}>关闭</Button>
  {/snippet}
</Drawer>

<style>
  .subtitle {
    margin: 0 0 12px;
    font-size: var(--tv-font-size-default, 14px);
    color: var(--tv-color-text-secondary, #595959);
  }
  .initial-options {
    margin-bottom: 12px;
  }
  h3 {
    margin: 0 0 4px;
    font-size: var(--tv-font-size-default, 14px);
    font-weight: 600;
    color: var(--tv-color-text, #191919);
  }
  .hint {
    margin: 0 0 8px;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-text-weaken, #808080);
  }
  .source-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  pre {
    margin: 0;
    max-height: 62vh;
    overflow: auto;
    background: var(--tv-color-bg, #f5f5f5);
    padding: 16px;
    font: 12px/1.6 monospace;
    border-radius: var(--tv-border-radius-md, 6px);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .copy-status {
    margin: 8px 0 0;
    font-size: var(--tv-font-size-sm, 12px);
    color: var(--tv-color-success-icon, #5cb300);
  }
</style>
