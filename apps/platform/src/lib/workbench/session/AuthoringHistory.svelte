<script lang="ts">
  import { onMount } from 'svelte';
  import ToolAction from '../../ToolAction.svelte';
  import type { DraftRef } from './authoring-coordinator';
  import type { RevisionHistoryPage, RevisionHistoryEntry } from './authoring-history';
  const {
    list,
    restore,
  }: {
    list: (
      cursor: string | null,
      snapshot?: DraftRef,
      signal?: AbortSignal,
    ) => Promise<RevisionHistoryPage>;
    restore: (ref: DraftRef, signal?: AbortSignal) => Promise<void>;
  } = $props();
  let entries = $state<RevisionHistoryEntry[]>([]);
  let next = $state<string | null>(null);
  let snapshot = $state<DraftRef | undefined>();
  let error = $state('');
  let notice = $state('');
  let busy = $state(false);
  const controller = new AbortController();
  const cursors = new Set<string>();
  async function load(): Promise<void> {
    if (busy) {
      return;
    }
    busy = true;
    error = '';
    try {
      const page = await list(next, snapshot, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      const nextCursor = page.nextCursor;
      const repeatedCursor = nextCursor
        ? nextCursor === next || cursors.has(nextCursor)
        : false;
      if (
        repeatedCursor ||
        page.revisions.some((entry): boolean =>
          entries.some((prior): boolean => prior.ref.revisionId === entry.ref.revisionId),
        )
      ) {
        throw Error('历史分页出现重复修订或循环游标，已停止加载。');
      }
      if (next) {
        cursors.add(next);
      }
      entries = [...entries, ...page.revisions];
      snapshot = page.snapshot;
      next = page.nextCursor;
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = String(cause);
      }
    } finally {
      busy = false;
    }
  }
  async function choose(ref: DraftRef): Promise<void> {
    if (busy) {
      return;
    }
    busy = true;
    error = '';
    notice = '';
    try {
      await restore(ref, controller.signal);
      if (!controller.signal.aborted) {
        notice = '已将历史内容作为新操作加入同步队列，原历史保留。';
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = String(cause);
      }
    } finally {
      busy = false;
    }
  }
  onMount((): (() => void) => {
    void load();
    return (): void => controller.abort();
  });
</script>
<section aria-label="页面修订历史" class="history">
  <div class="history-head">
    <strong>页面历史</strong>
    <span class="hint">恢复会生成新的草稿版本，保留原有历史与已发布版本。</span>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notice}<p class="notice" role="status">{notice}</p>{/if}
  {#each entries as entry (entry.ref.revisionId)}
    <div class="entry">
      <div class="entry-copy">
        <span class="entry-title">{entry.revisionNumber ? `R${entry.revisionNumber}` : entry.ref.revisionId} · {entry.description || '无备注'}</span>
        {#if entry.createdAt || entry.origin}
          <small class="entry-meta">{[entry.origin, entry.createdAt].filter(Boolean).join(' · ')}</small>
        {/if}
      </div>
      <ToolAction
        disabled={busy}
        ariaLabel={`恢复 ${entry.ref.revisionId}`}
        onclick={(): Promise<void> => choose(entry.ref)}
      >恢复此版本</ToolAction>
    </div>
  {/each}
  {#if busy}<p class="hint" role="status">正在读取历史版本…</p>{/if}
  {#if next}<ToolAction disabled={busy || !!error} onclick={load}>加载更多历史</ToolAction>{/if}
</section>
<style>
  .history { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-top: 1px solid var(--line, #f0f0f0); margin-top: 12px; }
  .history-head { display: flex; flex-direction: column; gap: 2px; }
  .hint { margin: 0; font-size: 12px; color: var(--tv-color-text-weaken, #808080); }
  .notice { margin: 0; font-size: 12px; color: var(--tv-color-success-icon, #5cb300); }
  .entry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 10px;
    border-radius: 6px;
    background: var(--tv-color-bg, #fafafa);
    font-size: 13px;
  }
  .entry-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .entry-title { color: var(--tv-color-text, #191919); font-weight: 500; }
  .entry-meta { color: var(--tv-color-text-weaken, #808080); font-size: 12px; }
  [role='alert'] { margin: 0; font-size: 12px; color: var(--down-strong, #bf0a1c); }
</style>
