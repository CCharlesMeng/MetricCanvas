<script lang="ts">
  import { onMount } from 'svelte';
  import { Alert, Button } from '@metriccanvas/ui';
  import PrimaryAction from '../PrimaryAction.svelte';
  import ToolAction from '../ToolAction.svelte';
  import PageInfoForm from './PageInfoForm.svelte';
  import { createHref } from '../integration/routes';
  import { usePlatformServices } from '../integration/services';
  import type { PageInfoRecord } from '../integration/contract';
  import { formatAssetViewError } from '../page-assets/error-guidance';
  import { infoChanges, validateInfo } from '../page-assets/info-edit';
  const services = usePlatformServices();
  const { pageId, resourceId }: { pageId: string; resourceId: string | null } = $props();
  let original = $state.raw<PageInfoRecord | null>(null);
  let value = $state.raw<PageInfoRecord | null>(null);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state('');
  let replace = $state(false);
  const controller = new AbortController();
  onMount((): (() => void) => {
    void load();
    return (): void => controller.abort();
  });
  async function load(): Promise<void> {
    try {
      const target = resourceId
        ? { pageId, resourceId }
        : await services.pageAssets.resolve(pageId, controller.signal);
      const result = await services.pageInfo.read(target, controller.signal);
      if (!controller.signal.aborted) {
        original = result;
        value = structuredClone(result);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        error = formatAssetViewError(cause, 'info-read');
      }
    } finally {
      loading = false;
    }
  }
  async function save(): Promise<void> {
    if (!value || !original || busy) {
      return;
    }
    const validationError = validateInfo(value);
    if (validationError) {
      services.toast.error(validationError);
      return;
    }
    if (!services.workSession.canMutate(original)) {
      const target = { pageId: original.pageId, resourceId: original.resourceId };
      services.toast.warning('当前页面仍有未保存或正在执行的工作，请先在工作台处理。', {
        action: {
          label: '去工作台',
          onclick: (): void => {
            void services.navigation.navigate(createHref(services.navigation.base, target));
          },
        },
      });
      return;
    }
    busy = true;
    try {
      await services.pageInfo.update(original, infoChanges(original, value, replace));
      services.toast.success('页面信息已保存。');
      await services.navigation.navigate(services.workSession.snapshot().directory);
    } catch (cause) {
      services.toast.error(formatAssetViewError(cause, 'info-save'));
    } finally {
      busy = false;
    }
  }
</script>
<section class="info-view"><header><ToolAction
    icon="back"
    disabled={busy}
    onclick={(): Promise<boolean> => services.navigation.navigate(services.workSession.snapshot().directory)}
  >返回</ToolAction><h1>编辑页面信息</h1></header>
{#if loading}<p role="status">正在读取页面信息…</p>{:else if value}<form onsubmit={(event): void => { event.preventDefault(); void save(); }}><PageInfoForm
    {value}
    disabled={busy}
    onchange={(next): PageInfoRecord => (value = next)}
    onreplace={(next): boolean => (replace = next)}
  /><div class="actions"><PrimaryAction disabled={busy} onclick={save}>{busy ? '保存中…' : '保存信息'}</PrimaryAction><Button
    disabled={busy}
    onclick={(): Promise<boolean> => services.navigation.navigate(services.workSession.snapshot().directory)}
  >取消</Button></div></form>{/if}
{#if error}<Alert type="error" role="alert">{error}</Alert>{/if}</section>
<style>
  .info-view {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 24px;
    padding: 24px;
    overflow: auto;
    height: 100%;
    background: #f5f5f5;
  }
  header { display: flex; align-items: center; gap: 24px; flex: none }
  h1 { font-size: 20px; margin: 0 }
  form { box-sizing: border-box; flex: 1; width: 100%; background: #fff; border-radius: 8px; padding: 24px }
  .actions { display: flex; gap: 12px; margin-top: 24px }
</style>
