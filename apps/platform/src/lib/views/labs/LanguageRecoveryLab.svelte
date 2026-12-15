<script lang="ts">
  const dev = import.meta.env.DEV;
  import PageAuthoringWorkbench from '$lib/PageAuthoringWorkbench.svelte';
  import type { TrustedLanguageRecoveryPort } from '$lib/workbench/ai-bridge/authoring-language-recovery';
  import type {
    LanguagePort,
    createAuthoringLanguage,
  } from '$lib/workbench/ai-bridge/authoring-language';
  import type { DialogueAdapter } from '$lib/dialogue/port';
  import {
    confirmedPageAssetCapabilities,
    type AuthoringPort,
  } from '$lib/workbench/session/authoring-coordinator';
  let language: ReturnType<typeof createAuthoringLanguage> | null = null;
  async function request<T>(path: string, value: unknown, signal?: AbortSignal): Promise<T> {
    if (!dev) {
      throw Error('Development fixture only');
    }
    const response = await fetch(`/__fixtures/language-recovery/${path}`, {
      method: 'POST',
      body: JSON.stringify(value),
      headers: { 'Content-Type': 'application/json' },
      signal,
    });
    if (!response.ok) {
      throw Error('恢复替身请求失败');
    }
    return response.json();
  }
  const recovery: TrustedLanguageRecoveryPort = {
    loadPending: (scope, signal): ReturnType<TrustedLanguageRecoveryPort['loadPending']> =>
      request('loadPending', scope, signal),
    recover: (recoveryRef, attemptId, signal): ReturnType<TrustedLanguageRecoveryPort['recover']> =>
      request('recover', { recoveryRef, attemptId }, signal),
    cancel: (recoveryRef, signal): ReturnType<TrustedLanguageRecoveryPort['cancel']> =>
      request('cancel', { recoveryRef }, signal),
    retryOriginal: (
      recoveryRef,
      attemptId,
      signal,
    ): ReturnType<TrustedLanguageRecoveryPort['retryOriginal']> =>
      request('retryOriginal', { recoveryRef, attemptId }, signal),
    readVerified: (
      recoveryRef,
      ref,
      signal,
    ): ReturnType<TrustedLanguageRecoveryPort['readVerified']> =>
      request('readVerified', { recoveryRef, ref }, signal),
  };
  const authoring: AuthoringPort = {
    capabilities: confirmedPageAssetCapabilities,
    getLatest: (pageId, signal): ReturnType<AuthoringPort['getLatest']> =>
      request('latest', { pageId }, signal),
    getRevision: (pageId, revisionId, signal): ReturnType<AuthoringPort['getRevision']> =>
      request('revision', { pageId, revisionId }, signal),
    saveRevision: (pageId, command): ReturnType<AuthoringPort['saveRevision']> =>
      request('save', { pageId, command }),
  };
  const languagePort: LanguagePort = {
    prepare: (value, signal): ReturnType<NonNullable<LanguagePort['prepare']>> =>
      request('prepare', value, signal),
    run: (context, prompt, signal): ReturnType<LanguagePort['run']> =>
      request('run', { context, prompt }, signal),
    lookup: (context, signal): ReturnType<LanguagePort['lookup']> =>
      request('lookup', context, signal),
    read: (draftId, signal): ReturnType<LanguagePort['read']> => request('read', { draftId }, signal),
  };
  const dialogue: DialogueAdapter = {
    async mount(element): Promise<() => void> {
      const note = document.createElement('p');
      note.textContent = '确定性恢复端口替身，不连接生产服务。';
      const start = document.createElement('button');
      start.textContent = '测试开始新轮';
      start.onclick = (): void => {
        void language?.start('修改当前页');
      };
      element.append(note, start);
      return (): void => element.replaceChildren();
    },
  };
</script>
{#if dev}
  <PageAuthoringWorkbench
    dialogueAdapter={dialogue}
    authoringPort={authoring}
    {languagePort}
    languageRecoveryPort={recovery}
    onLanguageReady={(value): void => { language = value; }}
   />
{:else}
  <p>恢复验收入口仅供开发环境使用。</p>
{/if}
