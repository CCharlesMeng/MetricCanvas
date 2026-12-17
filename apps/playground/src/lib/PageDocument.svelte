<script lang="ts">
  const {
    pageId,
    document,
    locale = 'zh-CN',
    onlocale,
  }: {
    pageId: string;
    document: unknown;
    locale?: string;
    onlocale?: (locale: string) => void;
  } = $props();
  let open = $state(false);
  const json = $derived(open ? JSON.stringify(document, null, 2) : '');
  const isEn = $derived(locale.toLowerCase().startsWith('en'));
</script>

<aside class="page-document" aria-label="页面 JSON" data-page-id={pageId}>
  <div class="bar">
    <details ontoggle={(event): void => { open = (event.currentTarget as HTMLDetailsElement).open; }}>
      <summary>查看页面 JSON</summary>
      {#if open}
        <div class="document-content">
          <a download={`${pageId}.json`} href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`}>下载完整 JSON</a>
          <pre>{json}</pre>
        </div>
      {/if}
    </details>
    {#if onlocale}
      <div class="locale-switch" role="group" aria-label="Language" data-playground-locale-switch>
        <button type="button" class:active={!isEn} aria-pressed={!isEn} data-locale-option="zh-CN" onclick={(): void => onlocale('zh-CN')}>中文</button>
        <button type="button" class:active={isEn} aria-pressed={isEn} data-locale-option="en-US" onclick={(): void => onlocale('en-US')}>English</button>
      </div>
    {/if}
  </div>
</aside>

<style>
  .page-document { margin: 16px 24px; border: 1px solid #d4d4d8; border-radius: 8px; background: white; color: #3f3f46; font-size: 13px; line-height: 1.7; }
  .bar { position: relative; }
  summary { cursor: pointer; padding: 12px 16px; }
  .locale-switch {
    position: absolute;
    top: 8px;
    right: 12px;
    display: inline-flex;
    gap: 4px;
    padding: 2px;
    border: 1px solid #d4d4d8;
    border-radius: 6px;
    background: #f4f4f5;
  }
  .locale-switch button {
    border: 0;
    border-radius: 4px;
    padding: 2px 10px;
    font: inherit;
    font-size: 12px;
    color: #52525b;
    background: transparent;
    cursor: pointer;
  }
  .locale-switch button.active { background: #1476ff; color: #fff; font-weight: 600; }
  .document-content { padding: 12px 20px 20px; border-top: 1px solid #e4e4e7; }
  pre { max-height: 50vh; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; }
  a { color: #3730a3; }
  @media (max-width: 640px) { .page-document { margin: 12px; } }
</style>
