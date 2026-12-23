import { readFileSync } from 'node:fs';
import { type CompileResult, compile } from 'svelte/compiler';
import { describe, expect, it, vi } from 'vitest';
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
});
