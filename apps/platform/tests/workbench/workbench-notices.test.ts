import { describe, expect, it, vi } from 'vitest';
import {
  confirmedPageAssetCapabilities,
  createAuthoringCoordinator,
  type AuthoringPort,
  type AuthoringSnapshot,
} from '../../src/lib/workbench/session/authoring-coordinator';
import type { PageRevision } from '../../src/lib/page-assets/contract';
import {
  buildWorkbenchNotices,
  humanizeWorkbenchMessage,
  stripErrorPrefix,
} from '../../src/lib/workbench/workbench-notices';

function baseSnapshot(patch: Partial<AuthoringSnapshot> = {}): AuthoringSnapshot {
  return {
    draft: null,
    ref: null,
    loading: false,
    languageLocked: false,
    dirty: false,
    save: null,
    error: '',
    sync: null,
    ...patch,
  };
}

describe('workbench-notices product rules', () => {
  it('stays silent on load and normal editing, even when local browser storage or initial identity is unavailable', () => {
    const missingIdentityOnOpen = buildWorkbenchNotices({
      authoring: baseSnapshot({
        sync: {
          pending: 0,
          protection: 'failed',
          phase: 'storage-failed',
          message: '身份失效，原记录已保留，请重新登录后打开页面。',
          base: null,
          lastSaved: null,
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(missingIdentityOnOpen).toEqual([]);

    const storageUnavailableWhileEditing = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: true,
        sync: {
          pending: 0,
          protection: 'failed',
          phase: 'storage-failed',
          message: '浏览器未提供创作存储能力。',
          base: null,
          lastSaved: null,
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(storageUnavailableWhileEditing).toEqual([]);

    const normalDirtyDraft = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: true,
        sync: {
          pending: 0,
          protection: 'protected',
          phase: 'idle',
          message: '',
          base: null,
          lastSaved: null,
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(normalDirtyDraft).toEqual([]);
  });

  it('alerts on corrupted IndexedDB records with direct recovery actions', () => {
    const notices = buildWorkbenchNotices({
      authoring: baseSnapshot({
        sync: {
          pending: 0,
          protection: 'failed',
          phase: 'storage-failed',
          message: '本地创作记录版本、身份或内容校验失败，原记录已保留，请勿覆盖。',
          base: null,
          lastSaved: null,
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(notices).toHaveLength(1);
    expect(notices[0].message).toContain('校验失败');
    expect(notices[0].message).not.toContain('浏览器保护');
    expect(notices[0].action).toMatchObject({ label: '加载最新版本', kind: 'reload-latest' });
    expect(notices[0].secondaryAction).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });
  });

  it('offers one-click check or reload buttons on unknown save without duplicating banners', () => {
    const withLookup = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: true,
        sync: {
          pending: 1,
          protection: 'protected',
          phase: 'unknown',
          message: 'lost ack',
          base: null,
          lastSaved: null,
        },
        save: {
          status: 'unknown',
          context: { operationId: 'op', actorId: 'a', workspaceId: 'w', origin: { kind: 'manual' } },
          message: 'timeout',
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(withLookup).toHaveLength(1);
    expect(withLookup[0].testId).toBe('authoring-save-state');
    expect(withLookup[0].action).toMatchObject({ label: '检查保存状态', kind: 'retry-sync' });

    const singleDelivery = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: true,
        sync: {
          pending: 1,
          protection: 'protected',
          phase: 'unknown',
          message: 'lost ack',
          base: null,
          lastSaved: null,
        },
      }),
      stableSaveDelivery: 'single',
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(singleDelivery).toHaveLength(1);
    expect(singleDelivery[0].action).toMatchObject({ label: '刷新核对', kind: 'refresh-window' });
  });

  it('maps auth, conflict, unsaved blockers and internal error codes to plain Chinese with actionable buttons', () => {
    expect(stripErrorPrefix('Error: RESPONSE_MISMATCH：页面身份不匹配。')).toBe('页面身份不匹配。');
    expect(humanizeWorkbenchMessage('CAPABILITY_UNAVAILABLE：历史未接通', 'fallback')).not.toContain(
      'CAPABILITY_UNAVAILABLE',
    );

    const conflict = buildWorkbenchNotices({
      authoring: baseSnapshot({
        save: {
          status: 'rejected',
          context: { operationId: 'op', actorId: 'a', workspaceId: 'w', origin: { kind: 'manual' } },
          code: 'REVISION_CONFLICT',
          message: 'conflict',
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(conflict[0].message).toContain('他人更新');
    expect(conflict[0].action).toMatchObject({ label: '加载最新版本', kind: 'reload-latest' });

    const unauthenticated = buildWorkbenchNotices({
      authoring: baseSnapshot({
        save: {
          status: 'rejected',
          context: { operationId: 'op', actorId: '', workspaceId: '', origin: { kind: 'manual' } },
          code: 'UNAUTHENTICATED',
          message: '登录状态已失效',
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(unauthenticated[0].action).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });

    const unsavedEdit = buildWorkbenchNotices({
      authoring: baseSnapshot(),
      saveNotice: '',
      saveError: '',
      editError: 'Error: 工作副本有未保存修改，保留当前页面。',
    });
    expect(unsavedEdit[0].message).not.toContain('Error:');
    expect(unsavedEdit[0].action).toMatchObject({ label: '立即保存', kind: 'save' });
    expect(unsavedEdit[0].secondaryAction).toMatchObject({ label: '知道了', kind: 'dismiss-edit' });
  });

  it('defers identity error until explicit save when sync attach degraded silently', async () => {
    const doc = {
      schemaVersion: '6.5',
      layout: 'report',
      id: 'p1',
      dataSources: {},
      sections: [
        {
          id: 's1',
          title: 's',
          container: 'panel',
          components: [{ id: 't1', type: 'text', layout: { span: 12 }, props: { title: 't', body: 'b' } }],
        },
      ],
    };
    const revision: PageRevision = {
      pageId: 'p1',
      resourceId: 'r1',
      revisionId: 'rev-1',
      revisionNumber: 1,
      document: doc as PageRevision['document'],
      baseRevisionId: null,
      contentHash: '',
      dataContextVersion: null,
      createdBy: '',
      createdAt: '',
    };
    const port: AuthoringPort = {
      capabilities: confirmedPageAssetCapabilities,
      getLatest: vi.fn(async () => revision),
      getRevision: vi.fn(async () => revision),
      saveRevision: vi.fn(async () => revision),
    };
    const coordinator = createAuthoringCoordinator({
      port,
      manualSave: true,
      identity: () => ({ actorId: '', workspaceId: '' }),
    });
    coordinator.enableAutoSync({
      storage: { async read() { return null; }, async write() { return 1; } },
      port: {
        stableSave: false,
        async save() { throw Error('unused'); },
        async lookup() { throw Error('unused'); },
        async verifySaved() { return false; },
      },
    });
    coordinator.applyPreview(doc);
    await new Promise((resolve) => setTimeout(resolve, 10));

    // Before clicking save: no noisy banner is projected.
    expect(
      buildWorkbenchNotices({
        authoring: coordinator.snapshot(),
        saveNotice: '',
        saveError: '',
        editError: '',
      }),
    ).toEqual([]);

    // Clicking save surfaces a clear UNAUTHENTICATED rejection with a refresh action.
    const outcome = await coordinator.save();
    expect(outcome).toMatchObject({ status: 'rejected', code: 'UNAUTHENTICATED' });
    const afterSave = buildWorkbenchNotices({
      authoring: coordinator.snapshot(),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(afterSave).toHaveLength(1);
    expect(afterSave[0].action).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });
    coordinator.dispose();
  });
});
