import { describe, expect, it, vi } from 'vitest';
import { normalizePageDocument } from '@metriccanvas/page';
import revisionDoc from './fixtures/document-edit.json';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import {
  confirmedPageAssetCapabilities,
  createAuthoringCoordinator,
  type AuthoringPort,
  type AuthoringSnapshot,
} from '../../src/lib/workbench/session/authoring-coordinator';
import { PageAssetsError, type PageRevision } from '../../src/lib/page-assets/contract';
import { formatAssetViewError } from '../../src/lib/page-assets/error-guidance';
import { formatRecoveryError } from '../../src/lib/workbench/ai-bridge/language-recovery-protocol';
import {
  buildWorkbenchNotices,
  formatOperationStatus,
  humanizeWorkbenchMessage,
  stripErrorPrefix,
} from '../../src/lib/workbench/workbench-notices';

it('只翻译工作台已声明的操作状态，未知状态原样显示', (): void => {
  expect(formatOperationStatus('applied')).toBe('已应用');
  expect(formatOperationStatus('constructor')).toBe('constructor');
  expect(formatOperationStatus('__proto__')).toBe('__proto__');
});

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

describe('workbench-notices product rules', (): void => {
  it('stays silent on load and normal editing, even when local browser storage or initial identity is unavailable', (): void => {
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

  it('alerts on corrupted IndexedDB records with direct recovery actions', (): void => {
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

  it('offers one-click check or reload buttons on unknown save without duplicating banners', (): void => {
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
          context: {
            operationId: 'op',
            actorId: 'a',
            workspaceId: 'w',
            origin: { kind: 'manual' },
          },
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

    const mismatch = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: true,
        sync: {
          pending: 1,
          protection: 'protected',
          phase: 'unknown',
          message: 'PageAssetsError[200:PAGE_ASSETS_RESPONSE_ERROR]: 页面资产返回缺少 page_metadata_id',
          base: null,
          lastSaved: null,
        },
      }),
      stableSaveDelivery: 'single',
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(mismatch[0].message).toContain('页面资产返回缺少 page_metadata_id');
    expect(mismatch[0].message).not.toContain('网络中断');
  });

  it('maps auth, conflict, unsaved blockers and internal error codes to plain Chinese with actionable buttons', (): void => {
    expect(stripErrorPrefix('Error: RESPONSE_MISMATCH：页面身份不匹配。')).toBe('页面身份不匹配。');
    expect(
      humanizeWorkbenchMessage('CAPABILITY_UNAVAILABLE：历史未接通', 'fallback'),
    ).not.toContain('CAPABILITY_UNAVAILABLE');

    const conflict = buildWorkbenchNotices({
      authoring: baseSnapshot({
        save: {
          status: 'rejected',
          context: {
            operationId: 'op',
            actorId: 'a',
            workspaceId: 'w',
            origin: { kind: 'manual' },
          },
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

  it('defers identity error until explicit save when sync attach degraded silently', async (): Promise<void> => {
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
          components: [
            { id: 't1', type: 'text', layout: { span: 12 }, props: { title: 't', body: 'b' } },
          ],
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
      getLatest: vi.fn(async (): Promise<PageRevision> => revision),
      getRevision: vi.fn(async (): Promise<PageRevision> => revision),
      saveRevision: vi.fn(async (): Promise<PageRevision> => revision),
    };
    const coordinator = createAuthoringCoordinator({
      port,
      manualSave: true,
      identity: (): { actorId: string; workspaceId: string } => ({ actorId: '', workspaceId: '' }),
    });
    coordinator.enableAutoSync({
      storage: {
        async read(): Promise<null> {
          return null;
        },
        async write(): Promise<number> {
          return 1;
        },
      },
      port: {
        stableSave: false,
        async save(): Promise<never> {
          throw Error('unused');
        },
        async lookup(): Promise<never> {
          throw Error('unused');
        },
        async verifySaved(): Promise<false> {
          return false;
        },
      },
    });
    coordinator.applyPreview(doc);
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 10));

    // Before clicking save: no noisy banner is projected.
    expect(
      buildWorkbenchNotices({
        authoring: coordinator.snapshot(),
        saveNotice: '',
        saveError: '',
        editError: '',
      }),
    ).toEqual([]);

    // Clicking save surfaces a clear CONFIG_UNAVAILABLE rejection (not a fake 401) with a refresh action.
    const outcome = await coordinator.save();
    expect(outcome).toMatchObject({ status: 'rejected', code: 'CONFIG_UNAVAILABLE' });
    const afterSave = buildWorkbenchNotices({
      authoring: coordinator.snapshot(),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(afterSave).toHaveLength(1);
    expect(afterSave[0].message).toContain('readConfig');
    expect(afterSave[0].message).not.toContain('401');
    expect(afterSave[0].message).not.toContain('登录状态已失效');
    expect(afterSave[0].action).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });
    coordinator.dispose();

    // When the session itself was invalidated, save reports IDENTITY_CHANGED without fabricating 401.
    const invalidatedCoordinator = createAuthoringCoordinator({
      port,
      manualSave: true,
      identity: (): { actorId: string; workspaceId: string } => ({ actorId: '', workspaceId: '' }),
      isSessionActive: (): boolean => false,
    });
    invalidatedCoordinator.applyPreview(doc);
    const invalidatedOutcome = await invalidatedCoordinator.save();
    expect(invalidatedOutcome).toMatchObject({ status: 'rejected', code: 'IDENTITY_CHANGED' });
    const invalidatedNotices = buildWorkbenchNotices({
      authoring: invalidatedCoordinator.snapshot(),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(invalidatedNotices[0].message).toContain('已变更');
    expect(invalidatedNotices[0].message).not.toContain('401');
    invalidatedCoordinator.dispose();
  });

  it('never misclassifies HTTP 500 or incidental 401 digits as login failure, and provides reload action on load errors', async (): Promise<void> => {
    const port: AuthoringPort = {
      capabilities: confirmedPageAssetCapabilities,
      getLatest: vi.fn(async (): Promise<never> => {
        throw new PageAssetsError(
          'CBC.500401',
          '数据库连接异常 (requestId: 8a401b, upstream: 401)',
          500,
        );
      }),
      getRevision: vi.fn(async (): Promise<never> => {
        throw new Error('unused');
      }),
      saveRevision: vi.fn(async (): Promise<never> => {
        throw new Error('unused');
      }),
    };
    const coordinator = createAuthoringCoordinator({
      port,
      manualSave: true,
      identity: (): { actorId: string; workspaceId: string } => ({
        actorId: 'op-1',
        workspaceId: 'ws-1',
      }),
    });
    await coordinator.load('p1', { resourceId: 'r1' });

    const notices = buildWorkbenchNotices({
      authoring: coordinator.snapshot(),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(notices).toHaveLength(1);
    expect(notices[0].message).toContain('HTTP 500');
    expect(notices[0].message).toContain('数据库连接异常');
    expect(notices[0].message).not.toContain('登录状态已失效');
    expect(notices[0].message).not.toContain('当前修改尚未保存');
    expect(notices[0].action).toMatchObject({ label: '重新加载', kind: 'reload-latest' });
    coordinator.dispose();

    // Incidental "401" in business numbers, line numbers, or error codes never triggers auth notice.
    for (const sample of [
      '校验未通过：行号:401 字段缺失',
      '业务编码 CBC.0401 请求参数不合法',
      'traceId=9f401a9b 指标阈值 4018 异常',
    ]) {
      expect(humanizeWorkbenchMessage(sample, 'fallback')).not.toContain('登录状态已失效');
    }
  });

  async function loadMissingRuntimeConfigNotices(): Promise<
    ReturnType<typeof buildWorkbenchNotices>
  > {
    const configMissingPort: AuthoringPort = {
      capabilities: confirmedPageAssetCapabilities,
      getLatest: vi.fn(async (): Promise<never> => {
        throw new DqeGatewayError('DQE_CONFIG_ERROR', '集成应用未注入运行配置');
      }),
      getRevision: vi.fn(),
      saveRevision: vi.fn(),
    };
    const missingConfigCoordinator = createAuthoringCoordinator({
      port: configMissingPort,
      manualSave: true,
      identity: (): { actorId: string; workspaceId: string } => ({ actorId: '', workspaceId: '' }),
    });
    missingConfigCoordinator.enableAutoSync({
      storage: {
        async read(): Promise<null> {
          return null;
        },
        async write(): Promise<number> {
          return 1;
        },
      },
      port: {
        stableSave: false,
        async save(): Promise<never> {
          throw Error('unused');
        },
        async lookup(): Promise<never> {
          throw Error('unused');
        },
        async verifySaved(): Promise<false> {
          return false;
        },
      },
    });
    await missingConfigCoordinator.load('p1', { resourceId: 'r1' });
    const notices = buildWorkbenchNotices({
      authoring: missingConfigCoordinator.snapshot(),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    missingConfigCoordinator.dispose();
    return notices;
  }

  it(
    'distinguishes load-time 401, missing runtime config, 403/404/409 resource errors, and avoids bare "加载" button false positives',
    async (): Promise<void> => {
    // Missing host runtime config with empty identity surfaces real config guidance instead of fake auth error.
    const configNotices = await loadMissingRuntimeConfigNotices();
    expect(configNotices).toHaveLength(1);
    expect(configNotices[0].message).toContain('readConfig');
    expect(configNotices[0].message).not.toContain('登录状态已失效');
    expect(configNotices[0].action).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });

    // Load-time 401 with clean draft does not falsely claim unsaved edits exist.
    const load401 = buildWorkbenchNotices({
      authoring: baseSnapshot({
        dirty: false,
        error: 'DqeGatewayError[DQE_AUTH_REQUIRED]: 需要登录后才能访问页面资产(401)',
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(load401[0].message).toContain('401');
    expect(load401[0].message).not.toContain('当前修改尚未保存');
    expect(load401[0].action).toMatchObject({ label: '刷新页面', kind: 'refresh-window' });

    // HTTP 409 AMBIGUOUS_RESOURCE directs user to directory instead of misreporting revision conflict.
    const ambiguous = buildWorkbenchNotices({
      authoring: baseSnapshot({
        error:
          'PageAssetsError[409:AMBIGUOUS_RESOURCE]: 同一页面有多个资源，请从目录选择具体记录。',
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(ambiguous[0].message).toContain('多条记录');
    expect(ambiguous[0].message).not.toContain('他人');
    expect(ambiguous[0].action).toMatchObject({ label: '返回页面管理', kind: 'go-manage' });

    // Page not found (404) offers direct navigation back to page management.
    const notFound = buildWorkbenchNotices({
      authoring: baseSnapshot({
        error: 'PageAssetsError[404:PAGE_NOT_FOUND]: 页面不存在:missing-id',
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(notFound[0].action).toMatchObject({ label: '返回页面管理', kind: 'go-manage' });

    // Edit error mentioning "加载" does not attach a destructive reload-latest button.
    const editWithLoadWord = buildWorkbenchNotices({
      authoring: baseSnapshot({ dirty: true }),
      saveNotice: '',
      saveError: '',
      editError: '该组件模板暂不支持在此分区加载，请更换其他组件类型。',
    });
    expect(editWithLoadWord[0].action).toMatchObject({ label: '知道了', kind: 'dismiss-edit' });

    // Page/revision identity mismatch is never misclassified as user account change.
    expect(formatRecoveryError(new Error('页面修订身份不匹配。'))).toContain('RESPONSE_MISMATCH');
    expect(
      formatAssetViewError(
        new PageAssetsError('CBC.9999', 'traceId=401999 后端查询异常', 500),
        'directory',
      ),
    ).toContain('HTTP 500');

    // Sync rejected notice preserves structured code and only attaches (401) for real HTTP 401 / DQE_AUTH_REQUIRED.
    const syncConfigMissing = buildWorkbenchNotices({
      authoring: baseSnapshot({
        sync: {
          pending: 1,
          protection: 'protected',
          phase: 'rejected',
          code: 'CONFIG_UNAVAILABLE',
          message: '配置未就绪',
          base: null,
          lastSaved: null,
        },
      }),
      saveNotice: '',
      saveError: '',
      editError: '',
    });
    expect(syncConfigMissing[0].message).toContain('readConfig');
    expect(syncConfigMissing[0].message).not.toContain('401');
    expect(humanizeWorkbenchMessage('UNAUTHENTICATED：需要重新登录', 'fallback')).not.toContain('401');
    expect(
      humanizeWorkbenchMessage('UNAUTHENTICATED：需要登录后才能访问页面资产(401)', 'fallback'),
    ).toContain('（401）');
  });
});

describe('加载、编辑和保存的错误恢复动作', (): void => {
  const blank = { saveNotice: '', saveError: '', editError: '' };
  const sync: NonNullable<AuthoringSnapshot['sync']> = {
    phase: 'idle',
    protection: 'protected',
    pending: 1,
    base: null,
    lastSaved: null,
    message: '',
  };

  it.each([
    ['HTTP 502', 'reload-latest', 'save'],
    ['DQE_TIMEOUT: 请求超时', 'reload-latest', 'save'],
    ['FORBIDDEN: 无访问权限', 'go-manage', 'dismiss-save'],
    ['PAGE_NOT_FOUND: 记录删除', 'go-manage', 'go-manage'],
    ['AMBIGUOUS_RESOURCE: 重复记录', 'go-manage', 'go-manage'],
    ['RESPONSE_MISMATCH: 字段错误', 'reload-latest', 'reload-latest'],
    ['REVISION_NOT_FOUND: 版本删除', 'reload-latest', 'reload-latest'],
    ['UNAUTHENTICATED: 登录无效', 'refresh-window', 'refresh-window'],
    ['IDENTITY_CHANGED: 账号变更', 'refresh-window', 'refresh-window'],
    ['未知错误', 'reload-latest', 'dismiss-save'],
  ])('%s 的加载和保存分别提供可执行恢复动作', (error, load, save): void => {
    const notices = buildWorkbenchNotices({
      ...blank,
      authoring: baseSnapshot({ error }),
      saveError: error,
    });
    expect(notices).toMatchObject([
      { id: 'load-error', action: { kind: load } },
      { id: 'operation-error', action: { kind: save } },
    ]);
    expect(notices[0].secondaryAction?.kind).toBe(
      load === 'go-manage' ? 'reload-latest' : undefined,
    );
    expect(notices[1].secondaryAction?.kind).toBe(
      save === 'dismiss-save' ? undefined : 'dismiss-save',
    );
  });

  it.each([
    ['idle', 'sync-pending', 'info', 'retry-sync'],
    ['unavailable', 'sync-pending', 'warning', 'retry-sync'],
    ['identity-changed', 'sync-identity-changed', 'error', 'refresh-window'],
    ['rejected', 'sync-rejected', 'error', 'save'],
    ['unknown', 'sync-unknown', 'warning', 'retry-sync'],
  ] as const)('有待提交修改时 %s 不显示已保存状态', (phase, id, type, action): void => {
    const authoring = baseSnapshot({ sync: { ...sync, phase, message: 'HTTP 503' } });
    const notices = buildWorkbenchNotices({ ...blank, authoring, saveNotice: '已保存' });
    expect(notices).toMatchObject([{ id, type, action: { kind: action } }]);
  });

  it('保存过程中不重复提示，保存完成以服务端草稿状态区分发布结果', (): void => {
    const authoring = baseSnapshot({ sync: { ...sync, phase: 'saving' } });
    expect(buildWorkbenchNotices({ ...blank, authoring })).toEqual([]);
    const ref = { pageId: 'document', resourceId: 'resource', revisionId: 'r2' };
    const saved: NonNullable<typeof sync.lastSaved> = {
      status: 'saved',
      operationId: 'op',
      ref,
      base: null,
      contentHash: 'hash',
      canonicalization: 'json',
      revisionNumber: 2,
    };
    const done = baseSnapshot({ sync: { ...sync, pending: 0, lastSaved: saved } });
    expect(buildWorkbenchNotices({ ...blank, authoring: done })).toMatchObject([
      { id: 'sync-saved' },
    ]);
    const normalized = normalizePageDocument(revisionDoc);
    if (!normalized.ok) {
      throw new Error('缺少页面修订');
    }
    saved.revision = {
      ...ref,
      document: normalized.document,
      revisionNumber: 2,
      isDraft: false,
      baseRevisionId: null,
      contentHash: 'hash',
      dataContextVersion: null,
      createdBy: 'author',
      createdAt: '2026-10-22T00:00:00Z',
    };
    expect(buildWorkbenchNotices({ ...blank, authoring: done })).toMatchObject([
      { id: 'sync-published' },
    ]);
    done.dirty = true;
    expect(buildWorkbenchNotices({ ...blank, authoring: done })).toEqual([]);
  });

  it('有本地编辑的加载失败避免宣称首次打开失败，编辑提示可独立关闭', (): void => {
    const authoring = baseSnapshot({ dirty: true, error: 'HTTP 503' });
    const notices = buildWorkbenchNotices({
      ...blank,
      authoring,
      editError: 'RESPONSE_MISMATCH: 数据过期',
    });
    expect(notices).toMatchObject([
      { id: 'load-error', message: expect.stringContaining('当前本地修改仍保留') },
      {
        id: 'edit-error',
        action: { kind: 'reload-latest' },
        secondaryAction: { kind: 'dismiss-edit' },
      },
    ]);
    expect(humanizeWorkbenchMessage('  ', '未收到原因')).toBe('未收到原因');
    expect(humanizeWorkbenchMessage('INVALID_INPUT: 绑定冲突', '')).toContain('绑定冲突');
  });
});
