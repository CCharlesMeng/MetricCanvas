import { describe, expect, it, vi } from 'vitest';
import { resetDebugWarningSink, setDebugWarningSink } from '@metriccanvas/data-execution/runtime';
import type { Page } from '@metriccanvas/page';
import { derivePageCapabilities, type ReportHeaderProps } from '@metriccanvas/page/internal';
import { ExportViewError, type PageSnapshotStream } from '../../runtime/src';
import { createExportController, type ExportTaskState } from '../src/export/task-lifecycle';
import {
  PAGE_EXPORT_TASK,
  type SurfaceExportAdapters,
  type SurfaceExportDeps,
  SurfaceExportController,
} from '../src/surface/page-export';
import { inlineGateway, type PageState, type SurfaceExportSnapshot } from '../src/surface/types';

type ReportAdapter = NonNullable<SurfaceExportAdapters['withReportView']>;
type ReportInput = Parameters<ReportAdapter>[0];
type ReportView = Parameters<Parameters<ReportAdapter>[1]>[0];
type ReportConsumer<T> = (view: ReportView) => Promise<T>;

interface PngReceipt {
  blob: Blob;
  width: number;
  height: number;
  parts: number;
}

function makePage(): Page {
  return {
    schemaVersion: '6.113',
    id: 'report-1',
    meta: { title: '月度经营报告' },
    dataSources: {
      main: {
        fields: { v: { type: 'number', role: 'measure', nullable: false } },
        source: { type: 'inline', rows: [{ v: 1 }] },
      },
    },
    sections: [],
  } as Page;
}

function createHarness(
  options: {
    pageState?: PageState;
    blockedFilters?: string[];
    adapters?: SurfaceExportAdapters;
    getLocale?: () => string;
    onChange?: (snapshot: SurfaceExportSnapshot) => void;
  } = {},
): {
  controller: SurfaceExportController;
  getSnapshot: () => SurfaceExportSnapshot;
  fakeRoot: HTMLElement;
} {
  const page = makePage();
  let snapshot: SurfaceExportSnapshot = {
    tableExportStates: {},
    reportExportMessage: '',
    reportExportError: undefined,
    reportExportActive: undefined,
  };
  const fakeStream = {
    captureComputeYear: (): number => 2026,
    captureViews: (): ReturnType<PageSnapshotStream['captureViews']> => new Map(),
    captureQueries: (): ReturnType<PageSnapshotStream['captureQueries']> => new Map(),
    getSourceProgram: (): { preparing: () => boolean } => ({ preparing: (): boolean => false }),
  } as unknown as PageSnapshotStream;
  const fakeRoot = { ownerDocument: {} as Document } as unknown as HTMLElement;
  const pageState: PageState = options.pageState ?? {
    phase: 'ready',
    page,
    capabilities: derivePageCapabilities(page),
  };
  const controller = new SurfaceExportController({
    getPageState: (): PageState => pageState,
    getDeclarationPage: (): Page => page,
    getDeclarations: (): never[] => [],
    getInitializing: (): boolean => false,
    getHostCanExport: (): boolean => true,
    getExportHandler: (): undefined => undefined,
    getStream: (): PageSnapshotStream => fakeStream,
    getSurfaceRoot: (): HTMLElement => fakeRoot,
    getActiveGateway: (): typeof inlineGateway => inlineGateway,
    getDisplaySnapshot: (): undefined => undefined,
    getFilterRevision: (): number => 1,
    getFilterValues: (): ReturnType<SurfaceExportDeps['getFilterValues']> => new Map(),
    getPageParams: (): ReturnType<SurfaceExportDeps['getPageParams']> => new Map(),
    getSnapshots: (): ReturnType<SurfaceExportDeps['getSnapshots']> => new Map(),
    getBlockedFilters: (): string[] => options.blockedFilters ?? [],
    getTableViews: (): ReturnType<SurfaceExportDeps['getTableViews']> => ({}),
    getAppliedTableHeaderFilters: (): ReturnType<SurfaceExportDeps['getAppliedTableHeaderFilters']> => ({}),
    getTableController: (): undefined => undefined,
    getRegionMap: (): undefined => undefined,
    getLiveViewports: (): ReturnType<SurfaceExportDeps['getLiveViewports']> => new Map(),
    getSummaryCapture: (): ReturnType<SurfaceExportDeps['getSummaryCapture']> => new Map(),
    getLocale: options.getLocale,
    sourceFilterCandidates: (): { status: 'empty' } => ({ status: 'empty' }),
    currentRegionMapSelection: (): undefined => undefined,
    actionAllowed: (): boolean => true,
    onChange: (next): void => {
      snapshot = next;
      options.onChange?.(next);
    },
    adapters: options.adapters,
  });
  return { controller, getSnapshot: (): SurfaceExportSnapshot => snapshot, fakeRoot };
}

describe('surface/page-export', (): void => {
  it('downloads a Report without a header using its title, and rejects a concurrent call', async (): Promise<void> => {
    const target = {} as HTMLElement;
    const downloadReportPdf = vi.fn(async (): Promise<{ pageCount: number }> => ({ pageCount: 1 }));
    const h = createHarness({
      adapters: {
        withReportView: <T>(_input: ReportInput, consume: ReportConsumer<T>): Promise<T> =>
          consume({ target, signal: new AbortController().signal }),
        downloadReportPdf,
      },
    });

    const first = h.controller.downloadReportPdf();
    await expect(h.controller.downloadReportPdf()).rejects.toMatchObject({ code: 'EXPORT_BUSY' });
    await expect(first).resolves.toBeUndefined();
    expect(downloadReportPdf).toHaveBeenCalledExactlyOnceWith(
      target,
      expect.any(AbortSignal),
      '月度经营报告.pdf',
      expect.any(Function),
      2,
    );
  });

  it('rejects programmatic export when the page is not ready or is a dashboard', async (): Promise<void> => {
    const loading = createHarness({ pageState: { phase: 'loading' } });
    await expect(loading.controller.downloadReportPdf()).rejects.toMatchObject({
      code: 'EXPORT_NOT_READY',
    });

    const page: Page = { ...makePage(), layout: 'dashboard' };
    const dashboard = createHarness({
      pageState: { phase: 'ready', page, capabilities: derivePageCapabilities(page) },
    });
    await expect(dashboard.controller.downloadReportPdf()).rejects.toThrow(
      '仅 Report 页面支持下载整页 PDF',
    );
    await expect(dashboard.controller.downloadProgrammaticReport()).rejects.toThrow(
      '仅 Report 页面支持下载整页报告',
    );
    await expect(
      dashboard.controller.downloadProgrammaticReport({ format: 'webp' as 'png' }),
    ).rejects.toThrow('Unsupported report export format');
  });

  it('defaults programmatic downloadReport to 2x PNG without re-querying, and supports completeData/format/scale/filename', async (): Promise<void> => {
    const target = {} as HTMLElement;
    const blob = new Blob(['png']);
    const downloadBlob = vi.fn();
    const generateReportPng = vi.fn(async (): Promise<PngReceipt> => ({ blob, width: 300, height: 600, parts: 1 }));
    const downloadReportPdf = vi.fn(async (): Promise<{ pageCount: number }> => ({ pageCount: 1 }));
    const viewCalls: Array<{ scale?: number; completeData?: boolean }> = [];
    const h = createHarness({
      adapters: {
        withReportView: <T>(input: ReportInput, consume: ReportConsumer<T>): Promise<T> => {
          viewCalls.push({ scale: input.scale, completeData: input.completeData });
          return consume({ target, signal: new AbortController().signal });
        },
        generateReportPng,
        downloadReportBlob: downloadBlob,
        downloadReportPdf,
      },
    });

    await h.controller.downloadProgrammaticReport();
    expect(generateReportPng).toHaveBeenCalledWith(
      target,
      expect.any(AbortSignal),
      2,
      expect.any(Function),
    );
    expect(downloadBlob).toHaveBeenCalledWith(h.fakeRoot.ownerDocument, blob, '月度经营报告.png');
    expect(viewCalls.at(-1)).toEqual({ scale: 2, completeData: false });

    await h.controller.downloadProgrammaticReport({
      scale: 4,
      filename: '自定义长图',
      completeData: true,
    });
    expect(generateReportPng).toHaveBeenLastCalledWith(
      target,
      expect.any(AbortSignal),
      4,
      expect.any(Function),
    );
    expect(downloadBlob).toHaveBeenLastCalledWith(h.fakeRoot.ownerDocument, blob, '自定义长图.png');
    expect(viewCalls.at(-1)).toEqual({ scale: 4, completeData: true });

    await h.controller.downloadProgrammaticReport({
      format: 'pdf',
      scale: 3,
      filename: '自定义报告.pdf',
    });
    expect(downloadReportPdf).toHaveBeenCalledExactlyOnceWith(
      target,
      expect.any(AbortSignal),
      '自定义报告.pdf',
      expect.any(Function),
      3,
    );
    expect(viewCalls.at(-1)).toEqual({ scale: 3, completeData: false });

    // Page header export buttons preserve existing schema defaults (3x PNG + completeData: true).
    await h.controller.downloadReport({ title: '页头报告' }, { format: 'png' });
    expect(generateReportPng).toHaveBeenLastCalledWith(
      target,
      expect.any(AbortSignal),
      3,
      expect.any(Function),
    );
    expect(viewCalls.at(-1)).toEqual({ scale: 3, completeData: true });
  });

  it('orchestrates PDF export with progress messages and clears message when done', async (): Promise<void> => {
    const messages: string[] = [];
    const pdfCalls: Array<{ filename: string; scale: number }> = [];
    const h = createHarness({
      adapters: {
        withReportView: async <T>(_input: ReportInput, consume: ReportConsumer<T>): Promise<T> => {
          const ctrl = new AbortController();
          return consume({ target: {} as HTMLElement, signal: ctrl.signal });
        },
        downloadReportPdf: async (_target, _signal, filename, onProgress, scale): Promise<{ pageCount: number }> => {
          pdfCalls.push({ filename: filename ?? '', scale: scale ?? 2 });
          onProgress?.(1, 3);
          messages.push(h.getSnapshot().reportExportMessage);
          onProgress?.(3, 3);
          messages.push(h.getSnapshot().reportExportMessage);
          return { pageCount: 3 };
        },
      },
    });
    const ctx = h.controller.createContext(h.getSnapshot);
    const props: ReportHeaderProps = { title: '月度报告' };
    await ctx.download(props, { format: 'pdf', scale: 2 });

    expect(pdfCalls).toEqual([{ filename: '月度报告.pdf', scale: 2 }]);
    expect(messages).toEqual(['正在生成 PDF（1/3 页）…', '正在生成 PDF（3/3 页）…']);
    expect(ctx.busy).toBe(false);
    expect(ctx.message).toBe('');
    expect(ctx.error).toBeUndefined();
  });

  it('orchestrates PNG export and triggers blob download', async (): Promise<void> => {
    const downloadBlob = vi.fn();
    const blob = new Blob(['png']);
    const h = createHarness({
      adapters: {
        withReportView: async <T>(_input: ReportInput, consume: ReportConsumer<T>): Promise<T> => {
          const ctrl = new AbortController();
          return consume({ target: {} as HTMLElement, signal: ctrl.signal });
        },
        generateReportPng: async (_target, _signal, _scale, onProgress): Promise<PngReceipt> => {
          onProgress?.(1, 2);
          return { blob, width: 100, height: 100, parts: 1 };
        },
        downloadReportBlob: downloadBlob,
      },
    });
    await h.controller.downloadReport({ title: '周报' }, { format: 'png', filename: 'custom' });
    expect(downloadBlob).toHaveBeenCalledWith(h.fakeRoot.ownerDocument, blob, 'custom.png');
    expect(h.getSnapshot().reportExportError).toBeUndefined();
  });

  it('surfaces unexpected export failures while keeping EXPORT_CANCELLED silent', async (): Promise<void> => {
    const errorSpy = vi.fn();
    setDebugWarningSink((message, ...details): void => {
      errorSpy(message, ...details);
    });
    try {
      const failing = createHarness({
        adapters: {
          withReportView: async (): Promise<never> => {
            throw new Error('渲染超时');
          },
        },
      });
      await failing.controller.downloadReport({ title: '报告' }, { format: 'pdf' });
      expect(failing.getSnapshot().reportExportError).toBe('渲染超时');
      expect(errorSpy).toHaveBeenCalledTimes(1);

      const cancelled = createHarness({
        adapters: {
          withReportView: async (): Promise<never> => {
            throw new ExportViewError('EXPORT_CANCELLED', '导出已取消');
          },
        },
      });
      await cancelled.controller.downloadReport({ title: '报告' }, { format: 'pdf' });
      expect(cancelled.getSnapshot().reportExportError).toBeUndefined();
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      resetDebugWarningSink();
    }
  });

  it('returns a rendering failure to the caller and releases the task for retry', async (): Promise<void> => {
    const failure = new Error('PDF 编码失败');
    const encode = vi.fn().mockRejectedValueOnce(failure).mockResolvedValueOnce({ pageCount: 1 });
    const h = createHarness({
      adapters: {
        withReportView: <T>(_input: ReportInput, consume: ReportConsumer<T>): Promise<T> =>
          consume({ target: {} as HTMLElement, signal: new AbortController().signal }),
        downloadReportPdf: encode,
      },
    });
    const log = vi.spyOn(console, 'error').mockImplementation((): void => {});
    try {
      await expect(h.controller.downloadReportPdf()).rejects.toBe(failure);
      await expect(h.controller.downloadReportPdf()).resolves.toBeUndefined();
      expect(encode).toHaveBeenCalledTimes(2);
    } finally {
      log.mockRestore();
    }
  });

  it('rejects prepareReport with EXPORT_NOT_READY when page is not ready', async (): Promise<void> => {
    const h = createHarness({ pageState: { phase: 'loading' } });
    await expect(h.controller.prepareReport(async (): Promise<string> => 'ok')).rejects.toThrow('页面实例尚未就绪');
  });

  it('resets export state and bumps generation on reset()', (): void => {
    const h = createHarness();
    h.controller.reset();
    expect(h.getSnapshot().tableExportStates[PAGE_EXPORT_TASK]).toBeUndefined();
    expect(h.getSnapshot().reportExportMessage).toBe('');
  });

  it('keeps manual export cancellation silent while surfacing timeout errors in createExportController', async (): Promise<void> => {
    let states: Record<string, ExportTaskState> = {};
    const taskController = createExportController((next): void => {
      states = next;
    });

    function awaitCancellation(controller: AbortController): Promise<void> {
      return new Promise<void>((_resolve, reject): void => {
        controller.signal.addEventListener('abort', (): void => reject(controller.signal.reason), {
          once: true,
        });
      });
    }
    const cancelledRun = taskController.run('table-1', awaitCancellation);
    taskController.cancel('table-1');
    await expect(cancelledRun).rejects.toThrow('导出已取消');
    expect(states['table-1']).toEqual({ busy: false });

    const timeoutRun = taskController.run('table-2', (controller): Promise<never> => {
      controller.abort(new ExportViewError('EXPORT_TIMEOUT', '导出超时'));
      return Promise.reject(controller.signal.reason);
    });
    await expect(timeoutRun).rejects.toThrow('导出超时');
    expect(states['table-2']).toEqual({ busy: false, error: '导出超时' });
  });

  it('localizes report export progress messages and fallback filename under en-US', async (): Promise<void> => {
    const messages: string[] = [];
    let capturedFilename = '';
    const h = createHarness({
      getLocale: (): string => 'en-US',
      onChange: (snap): void => {
        if (snap.reportExportMessage) {
          messages.push(snap.reportExportMessage);
        }
      },
      adapters: {
        withReportView: async <T>(_ctx: ReportInput, consume: ReportConsumer<T>): Promise<T> => {
          const fakeTarget = { ownerDocument: {} } as unknown as HTMLElement;
          return consume({ target: fakeTarget, signal: new AbortController().signal });
        },
        downloadReportPdf: async (_target, _signal, filename, onProgress): Promise<{ pageCount: number }> => {
          capturedFilename = filename ?? '';
          onProgress?.(1, 3);
          return { pageCount: 3 };
        },
      },
    });
    await h.controller.downloadReport({ title: '' }, { format: 'pdf' });
    expect(capturedFilename).toBe('Report.pdf');
    expect(messages).toContain('Preparing report...');
    expect(messages).toContain('Generating PDF (1/3 pages)...');
    for (const msg of messages) {
      expect(msg).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});

it('does not let an older export release or overwrite a replacement using the same task id', async (): Promise<void> => {
  let state: Record<string, ExportTaskState> = {};
  const tasks = createExportController((next): void => {
    state = next;
  });
  const oldRun = tasks.run(PAGE_EXPORT_TASK, (): Promise<never> => Promise.reject(new Error('late failure')));
  tasks.reset();
  let finish = (): void => {
    throw new Error('Replacement did not start');
  };
  const currentRun = tasks.run(
    PAGE_EXPORT_TASK,
    (): Promise<void> =>
      new Promise<void>((resolve): void => {
        finish = resolve;
      }),
  );
  await expect(oldRun).rejects.toThrow('late failure');
  expect(state[PAGE_EXPORT_TASK]).toEqual({ busy: true });
  await expect(tasks.run(PAGE_EXPORT_TASK, (): Promise<void> => Promise.resolve())).rejects.toMatchObject({
    code: 'EXPORT_BUSY',
  });
  finish();
  await currentRun;
  expect(state[PAGE_EXPORT_TASK]).toEqual({ busy: false });
});
