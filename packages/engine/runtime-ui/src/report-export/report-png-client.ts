import { abortable, freezeGradientText } from './report-capture-view';
import { prepareReportCapture } from './report-pdf-capture';
import { validatePngSize } from './report-png-encoder';
import type { PngWorkerReply, PngWorkerRequest } from './report-png-protocol';
import { reportPngWorkerSource } from './report-png-worker-source';
import { reportScheduler } from './report-scheduler';
import { createReportWorker } from './report-worker';

export interface ReportImageFile {
  blob: Blob;
  width: number;
  height: number;
}

type PngWorker = ReturnType<typeof createReportWorker<PngWorkerRequest, PngWorkerReply>>;
type ReportCapture = Awaited<ReturnType<typeof prepareReportCapture>>;

function requirePngBlob(result: PngWorkerReply): Blob {
  if (result.kind !== 'file' || result.blob.type !== 'image/png') {
    throw Error('后台图片任务未返回完整PNG');
  }
  return result.blob;
}

interface PngRenderPlan {
  capture: ReportCapture;
  width: number;
  height: number;
  scale: number;
  signal: AbortSignal;
}

async function renderBlockBitmap(
  plan: PngRenderPlan,
  top: number,
  count: number,
): Promise<ImageBitmap> {
  const { capture, width, scale, signal } = plan;
  // The renderer floors scaled dimensions. A subpixel epsilon prevents floating-point
  // division/multiplication from losing the last pixel of a block.
  const canvas = await abortable(capture.render(top / scale, (count + 0.001) / scale), signal);
  try {
    if (canvas.width !== width || canvas.height !== count) {
      throw Error('图片截图块尺寸与整图计划不一致');
    }
    return await createImageBitmap(canvas);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function encodeSingleBlock(plan: PngRenderPlan, worker: PngWorker): Promise<Blob> {
  const bitmap = await renderBlockBitmap(plan, 0, plan.height);
  try {
    return requirePngBlob(await worker.request({ kind: 'single', bitmap }, [bitmap]));
  } catch (cause) {
    bitmap.close();
    throw cause;
  }
}

interface BlockEncoding {
  blockRows: number;
  pause: () => Promise<void> | undefined;
  touch: () => void;
  progress: (completed: number, total: number) => void;
}

async function encodeMultiBlock(
  plan: PngRenderPlan,
  worker: PngWorker,
  encoding: BlockEncoding,
): Promise<Blob> {
  const { height, signal } = plan;
  const { blockRows, pause, touch, progress } = encoding;
  let inflight: Promise<PngWorkerReply> | undefined;
  let inflightFailed = false;
  for (let top = 0; top < height; top += blockRows) {
    if (inflightFailed && inflight != null) {
      await inflight;
    }
    signal.throwIfAborted();
    const count = Math.min(blockRows, height - top);
    const bitmap = await renderBlockBitmap(plan, top, count);
    try {
      // The next bitmap stays local until the preceding block is acknowledged.
      if (inflight) {
        await inflight;
      }
      inflight = worker.request({ kind: 'bitmap', bitmap, top }, [bitmap]);
      void inflight.then(
        (): void => {
          touch();
        },
        (): void => {
          inflightFailed = true;
        },
      );
    } catch (cause) {
      bitmap.close();
      throw cause;
    }
    progress(top + count, height);
    const pending = pause();
    if (pending) {
      await pending;
    }
  }
  if (inflight) {
    await inflight;
  }
  return requirePngBlob(await worker.request({ kind: 'finish' }));
}

/** Bounded screenshots feed a single-shot native PNG encoder or a persistent streaming encoder. */
export async function generateReportPng(
  target: HTMLElement,
  signal: AbortSignal,
  scale: 2 | 3 | 4,
  progress: (completed: number, total: number) => void,
): Promise<ReportImageFile> {
  const controller = new AbortController();
  const abort = (): void => controller.abort(signal.reason);
  signal.throwIfAborted();
  signal.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout((): void => controller.abort(Error('图片生成超过60秒未取得进展')), 60_000);
  };
  let worker: PngWorker | undefined;
  let capture: ReportCapture | undefined;
  const pause = reportScheduler(controller.signal);
  try {
    touch();
    worker = createReportWorker<PngWorkerRequest, PngWorkerReply>(
      controller.signal,
      reportPngWorkerSource,
      '图片',
    );
    const bounds = target.getBoundingClientRect();
    const width = Math.ceil(bounds.width * scale);
    const height = Math.ceil(bounds.height * scale);
    validatePngSize(width, height);
    await abortable(freezeGradientText(target, controller.signal, pause, scale), controller.signal);
    const blockRows = Math.min(8192, Math.floor(16_777_216 / width));
    if (height > blockRows) {
      await worker.request({ kind: 'start', width, height });
    }
    progress(0, height);
    capture = await abortable(
      prepareReportCapture(target, { width: width / scale, windowHeight: 1000, scale }, pause),
      controller.signal,
    );
    const plan = {
      capture,
      width,
      height,
      scale,
      signal: controller.signal,
    };
    const blob =
      height <= blockRows
        ? await encodeSingleBlock(plan, worker)
        : await encodeMultiBlock(plan, worker, { blockRows, pause, touch, progress });
    touch();
    if (height <= blockRows) {
      progress(height, height);
    }
    controller.signal.throwIfAborted();
    return { blob, width, height };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker?.dispose();
    capture?.dispose();
    for (const image of target.querySelectorAll<HTMLImageElement>('[data-pdf-gradient-text]')) {
      URL.revokeObjectURL(image.src);
    }
  }
}
