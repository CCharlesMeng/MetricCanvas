import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { generateReportPng } from '../src/report-export/report-png-client';
import type { PngWorkerReply, PngWorkerRequest } from '../src/report-export/report-png-protocol';
import { createReportWorker } from '../src/report-export/report-worker';

const dispose = vi.fn();
const render = vi.fn<(top: number, height: number) => Promise<{ width: number; height: number }>>();
vi.mock('../src/report-export/report-pdf-capture', (): object => ({
  prepareReportCapture: async (): Promise<object> => ({ render, dispose }),
}));

class Encoder {
  readonly terminate = vi.fn();
  readonly sent: PngWorkerRequest[] = [];
  onmessage?: (event: { data: PngWorkerReply }) => void;
  onmessageerror?: () => void;
  onerror?: (event: Pick<ErrorEvent, 'message' | 'preventDefault'>) => void;
  postMessage(request: PngWorkerRequest): void {
    this.sent.push(request);
    if (request.kind === 'start') {
      this.ready(request.id);
    }
    if (request.kind === 'single' || request.kind === 'finish') {
      this.onmessage?.({
        data: { id: request.id, kind: 'file', blob: new Blob(['png'], { type: 'image/png' }) },
      });
    }
  }
  ready(id: number): void {
    this.onmessage?.({ data: { id, kind: 'ready', completed: 1 } });
  }
}

let encoder: Encoder;
beforeEach((): void => {
  encoder = new Encoder();
  vi.stubGlobal(
    'Worker',
    new Proxy(class {}, {
      construct: (): Encoder => encoder,
    }),
  );
  vi.stubGlobal('OffscreenCanvas', class {});
  vi.stubGlobal('createImageBitmap', vi.fn());
  render.mockImplementation(
    async (_top, height): Promise<{ width: number; height: number }> => ({
      width: 200,
      height: Math.floor(height * 2),
    }),
  );
});

afterEach((): void => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function report(height: number): HTMLElement {
  return {
    getBoundingClientRect: (): Partial<DOMRect> => ({ width: 100, height }),
    ownerDocument: { styleSheets: [] },
    getAttribute: (): null => null,
    querySelectorAll: (): never[] => [],
  } as unknown as HTMLElement;
}

it('releases the untransferred second bitmap when the preceding block fails during capture', async (): Promise<void> => {
  const first = { close: vi.fn() };
  const second = { close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockImplementationOnce(async (): Promise<typeof second> => {
        const block = encoder.sent.at(-1);
        if (block?.kind !== 'bitmap') {
          throw Error('missing preceding bitmap');
        }
        encoder.onmessage?.({ data: { id: block.id, kind: 'error', message: 'encode failed' } });
        return second;
      }),
  );
  await expect(
    generateReportPng(report(4100), new AbortController().signal, 2, vi.fn()),
  ).rejects.toThrow('encode failed');
  expect(encoder.sent.map((entry): string => entry.kind)).toEqual(['start', 'bitmap']);
  expect(encoder.terminate).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
  expect(second.close).toHaveBeenCalledOnce();
});

it('delivers one complete image and frees its temporary canvas and worker', async (): Promise<void> => {
  const canvas = { width: 200, height: 80 };
  render.mockResolvedValueOnce(canvas);
  const bitmap = { close: vi.fn() };
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
  const progress = vi.fn();
  const result = await generateReportPng(report(40), new AbortController().signal, 2, progress);
  expect(result).toMatchObject({ width: 200, height: 80, blob: { type: 'image/png' } });
  expect(encoder.sent).toMatchObject([{ kind: 'single', bitmap }]);
  expect(progress.mock.calls).toEqual([
    [0, 80],
    [80, 80],
  ]);
  expect(canvas).toEqual({ width: 0, height: 0 });
  expect(encoder.terminate).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

it('rejects a truncated block before handing any pixels to the encoder', async (): Promise<void> => {
  const canvas = { width: 200, height: 79 };
  render.mockResolvedValueOnce(canvas);
  await expect(
    generateReportPng(report(40), new AbortController().signal, 2, vi.fn()),
  ).rejects.toThrow('尺寸');
  expect(canvas).toEqual({ width: 0, height: 0 });
  expect(encoder.sent).toEqual([]);
  expect(dispose).toHaveBeenCalledOnce();
  expect(encoder.terminate).toHaveBeenCalledOnce();
});

function background(
  signal = new AbortController().signal,
): ReturnType<typeof createReportWorker<PngWorkerRequest, PngWorkerReply>> {
  return createReportWorker<PngWorkerRequest, PngWorkerReply>(signal, '', '图片');
}

it('waits for the matching acknowledgement, rejects concurrent sends and disposes idempotently', async (): Promise<void> => {
  const worker = background();
  const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
  const request = worker.request({ kind: 'bitmap', bitmap, top: 0 });
  const id = encoder.sent[0].id;
  encoder.ready(id + 1);
  expect((): Promise<PngWorkerReply> => worker.request({ kind: 'finish' })).toThrow('上一块');
  encoder.ready(id);
  await expect(request).resolves.toMatchObject({ id, kind: 'ready' });
  await expect(worker.request({ kind: 'finish' })).resolves.toMatchObject({ kind: 'file' });
  worker.dispose();
  worker.dispose();
  expect(encoder.terminate).toHaveBeenCalledOnce();
  expect((): Promise<PngWorkerReply> => worker.request({ kind: 'finish' })).toThrow('已释放');
});

it.each(['abort', 'timeout', 'decode', 'startup', 'post'] as const)(
  'fails a pending encoder request on %s and clears its deadline',
  async (failure): Promise<void> => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const worker = background(controller.signal);
    const cause = new Error('stopped');
    const bitmap = { close: vi.fn() } as unknown as ImageBitmap;
    if (failure === 'post') {
      vi.spyOn(encoder, 'postMessage').mockImplementationOnce((): never => {
        throw cause;
      });
    }
    const request = worker.request({ kind: 'bitmap', bitmap, top: 0 });
    if (failure === 'abort') {
      controller.abort(cause);
    }
    if (failure === 'timeout') {
      vi.advanceTimersByTime(60_000);
    }
    if (failure === 'decode') {
      encoder.onmessageerror?.();
    }
    if (failure === 'startup') {
      encoder.onerror?.({ message: '', preventDefault: vi.fn() });
    }
    if (failure === 'abort' || failure === 'post') {
      await expect(request).rejects.toBe(cause);
    } else {
      const messages = { timeout: '60 秒未响应', decode: '无法解码', startup: 'Worker 启动失败' };
      await expect(request).rejects.toThrow(messages[failure]);
    }
    expect(encoder.terminate).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('fails before dispatch if worker support is absent or the task was already cancelled', (): void => {
  const controller = new AbortController();
  const cause = new Error('cancelled before startup');
  controller.abort(cause);
  expect((): ReturnType<typeof background> => background(controller.signal)).toThrow(cause);
  vi.stubGlobal('Worker', undefined);
  expect((): ReturnType<typeof background> => background()).toThrow('不支持');
  expect(encoder.sent).toEqual([]);
});

it('transfers each block once, leaves ownership with the worker and reports the final short block', async (): Promise<void> => {
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValueOnce({ close }).mockResolvedValueOnce({ close }),
  );
  const send = encoder.postMessage.bind(encoder);
  vi.spyOn(encoder, 'postMessage').mockImplementation((request): void => {
    send(request);
    if (request.kind === 'bitmap') {
      encoder.ready(request.id);
    }
  });
  const progress = vi.fn();
  await expect(
    generateReportPng(report(4100), new AbortController().signal, 2, progress),
  ).resolves.toMatchObject({ width: 200, height: 8200 });
  expect(encoder.sent).toMatchObject([
    { kind: 'start', width: 200, height: 8200 },
    { kind: 'bitmap', top: 0 },
    { kind: 'bitmap', top: 8192 },
    { kind: 'finish' },
  ]);
  expect(progress.mock.calls).toEqual([
    [0, 8200],
    [8192, 8200],
    [8200, 8200],
  ]);
  expect(close).not.toHaveBeenCalled();
  expect(encoder.terminate).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
});

it('propagates the original cancellation while the next block is being converted', async (): Promise<void> => {
  const controller = new AbortController();
  const cause = new Error('cancelled by host');
  const transferred = { close: vi.fn() };
  const local = { close: vi.fn() };
  vi.stubGlobal(
    'createImageBitmap',
    vi
      .fn()
      .mockResolvedValueOnce(transferred)
      .mockImplementationOnce(async (): Promise<typeof local> => {
        controller.abort(cause);
        return local;
      }),
  );
  await expect(generateReportPng(report(4100), controller.signal, 2, vi.fn())).rejects.toBe(cause);
  expect(transferred.close).not.toHaveBeenCalled();
  expect(local.close).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
  expect(encoder.terminate).toHaveBeenCalledOnce();
});

it.each(['cancel', 'failure'] as const)(
  'stops before capturing the next block on %s during a scheduled yield',
  async (outcome): Promise<void> => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const cause = new Error('cancelled while yielding');
    const bitmap = { close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const progress = vi.fn<(completed: number, total: number) => void>();
    const firstBlock = new Promise<void>((resolve): void => {
      progress.mockImplementation((completed): void => {
        if (completed === 8192) {
          // Cross the scheduler budget without running the pending yield task.
          vi.advanceTimersByTime(7);
          resolve();
        }
      });
    });

    const image = generateReportPng(report(4100), controller.signal, 2, progress);
    await firstBlock;
    const block = encoder.sent.at(-1);
    if (block?.kind !== 'bitmap') {
      throw Error('missing first bitmap');
    }
    if (outcome === 'cancel') {
      controller.abort(cause);
    } else {
      encoder.onmessage?.({ data: { id: block.id, kind: 'error', message: 'first block failed' } });
    }
    const rejected =
      outcome === 'cancel'
        ? expect(image).rejects.toBe(cause)
        : expect(image).rejects.toThrow('first block failed');
    await vi.advanceTimersByTimeAsync(0);
    await rejected;
    expect(render).toHaveBeenCalledOnce();
    expect(encoder.sent.map((entry): string => entry.kind)).toEqual(['start', 'bitmap']);
    expect(progress.mock.calls).toEqual([
      [0, 8200],
      [8192, 8200],
    ]);
    expect(bitmap.close).not.toHaveBeenCalled();
    expect(encoder.terminate).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('rejects a non-PNG final reply without closing transferred blocks again', async (): Promise<void> => {
  vi.useFakeTimers();
  const close = vi.fn();
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn().mockResolvedValueOnce({ close }).mockResolvedValueOnce({ close }),
  );
  vi.spyOn(encoder, 'postMessage').mockImplementation((request): void => {
    encoder.sent.push(request);
    if (request.kind === 'finish') {
      const blob = new Blob(['jpeg'], { type: 'image/jpeg' });
      encoder.onmessage?.({ data: { id: request.id, kind: 'file', blob } });
    } else {
      encoder.ready(request.id);
    }
  });

  await expect(
    generateReportPng(report(4100), new AbortController().signal, 2, vi.fn()),
  ).rejects.toThrow('后台图片任务未返回完整PNG');
  expect(encoder.sent.map((entry): string => entry.kind)).toEqual([
    'start',
    'bitmap',
    'bitmap',
    'finish',
  ]);
  expect(close).not.toHaveBeenCalled();
  expect(encoder.terminate).toHaveBeenCalledOnce();
  expect(dispose).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
