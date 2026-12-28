<script lang="ts">
  import { tick, type Snippet } from 'svelte';
  import type { DataInspector } from '@metriccanvas/engine';
  import { bytes, repairTargets, type RepairTarget } from './repair-evidence';
  import {
    complete,
    createRepairPlan,
    fullEnabled,
    remainingTime,
    type RepairContext,
    type RepairPlan,
  } from './repair-turn';

  const {
    reader,
    repair,
    send,
    busy,
    progress,
    english,
    children,
  }: {
    reader: DataInspector;
    repair?: () => RepairContext | undefined;
    send?: (plan: RepairPlan, ids: string[]) => Promise<void>;
    busy?: boolean;
    progress?: string;
    english: boolean;
    children: Snippet<[Snippet<[id?: string]>]>;
  } = $props();
  const context = $derived(repair?.());
  let targets = $state.raw(new Map<string, RepairTarget>());
  let chosen = $state.raw(new Map<string, object>());
  let notice = $state('');
  let submitting = $state(false);
  const disabled = $derived(busy || submitting);
  let dialog = $state<HTMLDialogElement>();
  let cancel = $state<HTMLButtonElement>();
  let preview = $state.raw<{
    id: string;
    token: object;
    plan: RepairPlan;
    text: string;
    size: number;
    rows?: number;
  }>();

  $effect(() => {
    const ctx = context;
    function refresh(): void {
      targets = ctx ? repairTargets(reader, ctx.document.id) : new Map();
    }
    refresh();
    return reader.subscribe(refresh);
  });

  $effect(() => {
    if (!preview) {
      return;
    }
    if (!targets.has(preview.id) || !preview.plan.current()) {
      dialog?.close();
      preview = undefined;
      notice = english ? 'Refresh the diagnostics first.' : '现场已失效，请重新检查。';
    }
  });

  $effect(() => {
    if (!preview) {
      return;
    }
    const timer = setTimeout((): void => {
      dialog?.close();
      preview = undefined;
      notice = english ? 'Evidence expired.' : '完整现场已过期，请重新检查。';
    }, remainingTime(preview.token));
    return (): void => clearTimeout(timer);
  });

  function toggle(id: string, token: object): void {
    const next = new Map(chosen);
    if (next.get(id) === token) {
      next.delete(id);
    } else {
      next.set(id, token);
    }
    chosen = next;
  }

  async function submit(plan: RepairPlan, ids: string[]): Promise<void> {
    if (!send || disabled) {
      return;
    }
    notice = '';
    if (!plan.current()) {
      notice = english ? 'Refresh the diagnostics first.' : '现场已失效，请重新检查。';
      return;
    }
    submitting = true;
    try {
      await send(plan, ids);
      chosen = new Map();
    } finally {
      submitting = false;
    }
  }

  function concise(selection: Map<string, object>): void {
    if (!context || !repair) {
      return;
    }
    const valid = new Map(
      [...selection].filter(([id, token]): boolean => targets.get(id)?.token === token),
    );
    if (valid.size !== selection.size) {
      chosen = valid;
      notice = english
        ? 'Selection changed. Review and resend.'
        : '已移除过期项，请核对后重新发送。';
      return;
    }
    void submit(createRepairPlan(context, repair, valid), [...valid.keys()]);
  }

  async function showFull(id: string, target: RepairTarget): Promise<void> {
    if (!context || !repair || disabled) {
      return;
    }
    notice = '';
    try {
      const issues = [complete(context, target)];
      const plan = createRepairPlan(
        context,
        repair,
        new Map([[id, target.token]]),
        JSON.stringify(issues),
      );
      preview = {
        id,
        token: target.token,
        plan,
        rows: target.fact?.shape?.rows,
        text: JSON.stringify(issues, null, 2),
        size: bytes(issues),
      };
      await tick();
      dialog?.showModal();
      cancel?.focus();
    } catch {
      preview = undefined;
      notice = english
        ? 'Full evidence unavailable. Use the summary.'
        : '完整现场不可用、已过期或未获授权，请使用精简发送。';
    }
  }

  function confirmFull(): void {
    const pending = preview;
    dialog?.close();
    preview = undefined;
    if (pending) {
      void submit(pending.plan, [pending.id]);
    }
  }
</script>

{#snippet actions(id?: string)}
  {#if !id && repair}
    {#if !context}
      <div class="note">
        {english
          ? 'Relay unavailable. Copy diagnostics for the maintainer.'
          : '当前未连接修复服务，可复制诊断给维护人。'}
      </div>
    {:else if targets.size || progress || notice}
      <div class="note" role="status">
        {#if targets.size}
          {english
            ? 'Summary only by default · Working copy only'
            : '默认发送精简信息 · 仅修改当前工作副本，不会发布'}
          {#if !context.port.repairEvidence}<div>
              {english ? 'Error codes only' : '当前对话仅支持错误摘要'}
            </div>{/if}
        {/if}
        {#if chosen.size}
          <button type="button" {disabled} onclick={(): void => concise(chosen)}>
            {english ? 'Send selected' : '发送所选'} ({chosen.size})
          </button>
        {/if}
        {#if notice || progress}<div>{notice || progress}</div>{/if}
      </div>
    {/if}
  {:else if id && context && targets.has(id)}
    {@const target = targets.get(id)}
    {#if target}
      <div class="repair">
        <label>
          <input
            type="checkbox"
            {disabled}
            checked={chosen.get(id) === target.token}
            onchange={(): void => toggle(id, target.token)}
          />
          {id} · {target.consumers}
          {english ? 'components' : '个组件'}
        </label>
        <button
          type="button"
          class="primary"
          {disabled}
          onclick={(): void => concise(new Map([[id, target.token]]))}
        >
          {english ? 'Send to Relay' : '发送给 Relay 修复'}
        </button>
        {#if fullEnabled(context.port) && target.fact?.dispatch === 'responded'}
          <details>
            <summary>{english ? '⋯ More' : '⋯ 更多'}</summary>
            <button
              type="button"
              {disabled}
              onclick={(event): void => {
                event.currentTarget.closest('details')?.removeAttribute('open');
                void showFull(id, target);
              }}
            >
              {english ? 'Send full evidence…' : '发送完整现场…'}
            </button>
          </details>
        {/if}
      </div>
    {/if}
  {/if}
{/snippet}

{@render children(actions)}
{#if preview}
  <dialog
    bind:this={dialog}
    aria-labelledby="repair-title"
    onclose={(): void => {
      preview = undefined;
    }}
  >
    <h3 id="repair-title">
      {english
        ? 'Send full evidence to this Relay conversation?'
        : '向当前 Relay 对话发送完整现场？'}
    </h3>
    <p>
      {english ? 'Session' : '会话'}
      {context?.sessionId} · {english ? 'Source' : '数据源'}
      {preview.id}
    </p>
    <p>
      {preview.rows ?? '—'}
      {english ? 'returned rows' : '行返回数据'} · {english ? 'Evidence' : '诊断内容'}
      {preview.size}
      {english ? 'bytes' : '字节'}
    </p>
    <p>
      {english
        ? 'Includes the request and response, which may contain filters and business data.'
        : '包含本次查询的实际请求体和完整返回体，可能包含筛选条件和业务明细。'}
    </p>
    <details>
      <summary>{english ? 'Preview evidence' : '查看将发送的诊断内容'}</summary>
      <pre>{preview.text}</pre>
    </details>
    <footer>
      <button type="button" bind:this={cancel} onclick={(): void => dialog?.close()}>
        {english ? 'Cancel' : '取消'}
      </button>
      <button type="button" {disabled} onclick={confirmFull}>
        {english ? 'Confirm full send' : '确认发送完整现场'}
      </button>
    </footer>
  </dialog>
{/if}

<style>
  .repair,
  footer {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    margin: 8px 0;
    font: 12px/1.5 system-ui;
  }
  .note {
    color: #435972;
    font: 12px/1.6 system-ui;
    padding: 6px 9px;
    background: #f1f6fc;
    border-radius: 6px;
  }
  label {
    display: flex;
    gap: 4px;
    align-items: center;
    overflow-wrap: anywhere;
  }
  summary,
  button {
    cursor: pointer;
    color: #175cb5;
  }
  button {
    font: inherit;
    border: 1px solid #cbd6e2;
    background: white;
    border-radius: 6px;
    padding: 5px 9px;
  }
  button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .primary {
    color: white;
    background: #185bb0;
    border-color: #185bb0;
  }
  dialog {
    max-width: min(450px, 85vw);
    border: 0;
    padding: 22px;
    border-radius: 12px;
    color: #152438;
    font: 14px/1.6 system-ui;
    overflow-wrap: anywhere;
  }
  dialog::backdrop {
    background: #14213c70;
  }
  h3 {
    margin: 0;
  }
  pre {
    max-height: 34vh;
    overflow: auto;
    background: #f1f6fc;
    padding: 10px;
    font-size: 12px;
  }
  footer {
    justify-content: flex-end;
    margin: 20px 0 0;
  }
</style>
