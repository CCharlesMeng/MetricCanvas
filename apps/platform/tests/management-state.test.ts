import { readFileSync } from 'node:fs';
import { type CompileResult, compile } from 'svelte/compiler';
import { describe, expect, it, vi } from 'vitest';
import { createIndexedAuthoringStorage } from '../src/lib/workbench/session/authoring-storage';
import { confirmRemoveManagedAsset } from '../src/lib/views/management-actions';
import { formatManagementDate } from '../src/lib/views/management-date';
import {
  formatStructuredJson,
  selectRevisionComparison,
  type RevisionAudit,
} from './support/legacy-revision-audit';

const revisions: RevisionAudit[] = [
  {
    revisionId: 'revision-3',
    revisionNumber: 3,
    baseRevisionId: 'revision-2',
    contentHash: 'hash-3',
    dataContextVersion: 'context-2',
    createdBy: 'developer-1',
    createdAt: '2026-07-21T01:00:00.000Z',
  },
  {
    revisionId: 'revision-1',
    revisionNumber: 1,
    baseRevisionId: null,
    contentHash: 'hash-1',
    dataContextVersion: null,
    createdBy: 'developer-1',
    createdAt: '2026-07-19T01:00:00.000Z',
  },
  {
    revisionId: 'revision-2',
    revisionNumber: 2,
    baseRevisionId: 'revision-1',
    contentHash: 'hash-2',
    dataContextVersion: 'context-1',
    createdBy: 'developer-1',
    createdAt: '2026-07-20T01:00:00.000Z',
  },
];

describe('历史管理界面的修订比较', (): void => {
  it('按基线 id 而非传输顺序确定比较对象', (): void => {
    expect(selectRevisionComparison(revisions, 'revision-3')).toMatchObject({
      selected: { revisionId: 'revision-3' },
      base: { revisionId: 'revision-2' },
    });
    expect(selectRevisionComparison(revisions, 'revision-1')).toMatchObject({
      selected: { revisionId: 'revision-1' },
      base: null,
    });
  });

  it('以稳定键顺序显示结构化 JSON 差异', (): void => {
    expect(formatStructuredJson({ z: [{ b: 2, a: 1 }], a: 'first' })).toBe(
      '{\n  "a": "first",\n  "z": [\n    {\n      "a": 1,\n      "b": 2\n    }\n  ]\n}',
    );
  });
});

describe('页面管理列表时间格式化（UTC+8）', (): void => {
  it('对无时区后缀与 UTC 时间统一按 +8h（Asia/Shanghai）展示', (): void => {
    expect(formatManagementDate('')).toBe('—');
    expect(formatManagementDate('2026-12-16 10:05:00')).toBe('2026-12-16 18:05');
    expect(formatManagementDate('2026-12-16T10:05:00')).toBe('2026-12-16 18:05');
    expect(formatManagementDate('2026-12-16T16:00:00Z')).toBe('2026-12-17 00:00');
    expect(formatManagementDate('2026-12-16T18:05:00+08:00')).toBe('2026-12-16 18:05');
    expect(formatManagementDate('invalid-time')).toBe('invalid-time');
  });
});

describe('页面管理列表删除与回退逻辑', (): void => {
  it('删除确认后清理工作会话并刷新当前页；末页仅剩一条时回退上一页', async (): Promise<void> => {
    const forgetAsset = vi.fn(async (): Promise<void> => {});
    const goToPage = vi.fn(async (): Promise<void> => {});
    const reload = vi.fn(async (): Promise<void> => {});
    const asset = { pageId: 'sales-board', resourceId: 'res-1' };

    const stayed = await confirmRemoveManagedAsset(
      asset,
      { pageNo: 1, currentPageCount: 2 },
      {
        remove: vi.fn(async () => ({ status: 'confirmed' as const, value: undefined })),
        forgetAsset,
        goToPage,
        reload,
      },
    );
    expect(stayed).toEqual({ ok: true, error: '' });
    expect(forgetAsset).toHaveBeenCalledWith(asset);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(goToPage).not.toHaveBeenCalled();

    const movedBack = await confirmRemoveManagedAsset(
      asset,
      { pageNo: 3, currentPageCount: 1 },
      {
        remove: vi.fn(async () => ({ status: 'confirmed' as const, value: undefined })),
        forgetAsset,
        goToPage,
        reload,
      },
    );
    expect(movedBack).toEqual({ ok: true, error: '' });
    expect(goToPage).toHaveBeenCalledWith(2);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('删除被拒绝或结果未确认时返回错误信息且不清理会话或刷新', async (): Promise<void> => {
    const forgetAsset = vi.fn(async (): Promise<void> => {});
    const goToPage = vi.fn(async (): Promise<void> => {});
    const reload = vi.fn(async (): Promise<void> => {});
    const asset = { pageId: 'sales-board', resourceId: 'res-2' };

    const rejected = await confirmRemoveManagedAsset(
      asset,
      { pageNo: 2, currentPageCount: 1 },
      {
        remove: vi.fn(async () => ({
          status: 'rejected' as const,
          code: 'BUSY',
          message: '当前页面仍有未完成的编辑保存，暂不能删除。',
        })),
        forgetAsset,
        goToPage,
        reload,
      },
    );
    expect(rejected).toEqual({
      ok: false,
      error: '当前页面仍有未完成的编辑保存，暂不能删除。',
    });
    expect(forgetAsset).not.toHaveBeenCalled();
    expect(goToPage).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('ManagementList.svelte 含删除弹窗、请求携带 layout=dashboard 且可正常编译为客户端与服务端代码', (): void => {
    const file = new URL('../src/lib/views/ManagementList.svelte', import.meta.url);
    const source = readFileSync(file, 'utf8');
    expect(source).toContain('confirmRemoveManagedAsset');
    expect(source).toContain('确认删除');
    expect(source).toMatch(/layout:\s*['"]dashboard['"]/);
    for (const generate of ['client', 'server'] as const) {
      expect(
        (): CompileResult => compile(source, { filename: file.pathname, generate }),
      ).not.toThrow();
    }
  });

  it('PageAssetInfo.svelte 与 WorkbenchPageManagementDialog.svelte 将删除禁用态与脏状态解耦且可正常编译', (): void => {
    const infoFile = new URL('../src/lib/workbench/PageAssetInfo.svelte', import.meta.url);
    const dialogFile = new URL(
      '../src/lib/workbench/WorkbenchPageManagementDialog.svelte',
      import.meta.url,
    );
    const infoSource = readFileSync(infoFile, 'utf8');
    const dialogSource = readFileSync(dialogFile, 'utf8');
    expect(infoSource).toContain('removeDisabled');
    expect(dialogSource).toContain('removeDisabled={loading}');
    for (const [file, source] of [
      [infoFile, infoSource],
      [dialogFile, dialogSource],
    ] as const) {
      for (const generate of ['client', 'server'] as const) {
        expect(
          (): CompileResult => compile(source, { filename: file.pathname, generate }),
        ).not.toThrow();
      }
    }
  });

  it('IndexedDB 存储清理可移除当前资源草稿及关联任务副本，同时保留其他页面记录', async (): Promise<void> => {
    const entries = new Map<string, unknown>();
    const factory = {
      open: (): Record<string, unknown> => {
        const req: Record<string, unknown> = {};
        queueMicrotask((): void => {
          const db = {
            close: (): void => {},
            createObjectStore: (): Record<string, never> => ({}),
            transaction: (): Record<string, unknown> => {
              const tx: Record<string, unknown> = {};
              const scheduleComplete = (): void => {
                queueMicrotask((): void => {
                  (tx.oncomplete as (() => void) | undefined)?.();
                });
              };
              const objectStore = {
                get: (key: string): Record<string, unknown> => {
                  const getReq: Record<string, unknown> = { result: entries.get(key) };
                  queueMicrotask((): void => {
                    (getReq.onsuccess as (() => void) | undefined)?.();
                    scheduleComplete();
                  });
                  return getReq;
                },
                put: (val: unknown, key: string): void => {
                  entries.set(key, structuredClone(val));
                },
                delete: (key: string): void => {
                  entries.delete(key);
                },
                getAllKeys: (): Record<string, unknown> => {
                  const keysReq: Record<string, unknown> = { result: [...entries.keys()] };
                  queueMicrotask((): void => {
                    (keysReq.onsuccess as (() => void) | undefined)?.();
                    scheduleComplete();
                  });
                  return keysReq;
                },
              };
              return Object.assign(tx, {
                objectStore: (): typeof objectStore => objectStore,
                abort: (): void => (tx.onabort as (() => void) | undefined)?.(),
              });
            },
          };
          req.result = db;
          (req.onsuccess as (() => void) | undefined)?.();
        });
        return req;
      },
    } as unknown as IDBFactory;

    const storage = createIndexedAuthoringStorage<{ tag: string }>(factory);
    const baseScope = {
      actorId: 'u1',
      workspaceId: 'w1',
      pageId: 'p1',
      resourceId: 'r1',
      serviceTarget: '["https://assets","https://dqe"]',
    };
    const taskScope = { ...baseScope, taskId: 'task-1' };
    const otherScope = { ...baseScope, resourceId: 'r2' };
    const mgmtScope = { ...baseScope, channel: 'management' as const };

    await storage.write(baseScope, 0, { tag: 'base' });
    await storage.write(taskScope, 0, { tag: 'task' });
    await storage.write(otherScope, 0, { tag: 'other' });
    await storage.write(mgmtScope, 0, { tag: 'mgmt' });

    await storage.remove?.(baseScope);

    expect(await storage.read(baseScope)).toBeNull();
    expect(await storage.read(taskScope)).toBeNull();
    expect((await storage.read(otherScope))?.value).toEqual({ tag: 'other' });
    expect((await storage.read(mgmtScope))?.value).toEqual({ tag: 'mgmt' });
  });
});
