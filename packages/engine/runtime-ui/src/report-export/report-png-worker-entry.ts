import { assertPngByteLimit, createPngEncoder, validatePngSize } from './report-png-encoder';
import type { PngWorkerReply, PngWorkerRequest } from './report-png-protocol';
const port = globalThis as unknown as {
  onmessage: (event: MessageEvent<PngWorkerRequest>) => void;
  postMessage: (message: PngWorkerReply) => void;
};
let encoder: ReturnType<typeof createPngEncoder> | undefined;
let width = 0;

function requireContext(
  canvas: OffscreenCanvas,
  willReadFrequently = false,
): OffscreenCanvasRenderingContext2D {
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently });
  if (!context) {
    throw Error('无法创建后台图片画布');
  }
  return context;
}

function postWorkerError(id: number, cause: unknown): void {
  encoder = undefined;
  port.postMessage({
    id,
    kind: 'error',
    message: cause instanceof Error ? cause.message : '后台图片编码失败',
  });
}

async function encodeSingleBitmap(
  data: Extract<PngWorkerRequest, { kind: 'single' }>,
): Promise<void> {
  let canvas: OffscreenCanvas | undefined;
  try {
    try {
      const { width: w, height: h } = data.bitmap;
      validatePngSize(w, h);
      canvas = new OffscreenCanvas(w, h);
      requireContext(canvas).drawImage(data.bitmap, 0, 0);
    } finally {
      data.bitmap.close();
    }
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    assertPngByteLimit(blob.size);
    port.postMessage({ id: data.id, kind: 'file', blob });
  } catch (cause) {
    postWorkerError(data.id, cause);
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

function appendBitmap(data: Extract<PngWorkerRequest, { kind: 'bitmap' }>): void {
  try {
    if (!encoder || data.top !== encoder.rows || data.bitmap.width !== width) {
      throw Error('图片像素块顺序或宽度无效');
    }
    // Read at most 32 RGBA rows, independent of the report's full height.
    const canvas = new OffscreenCanvas(width, Math.min(32, data.bitmap.height));
    try {
      const context = requireContext(canvas, true);
      for (let top = 0; top < data.bitmap.height; top += canvas.height) {
        const count = Math.min(canvas.height, data.bitmap.height - top);
        context.drawImage(data.bitmap, 0, top, width, count, 0, 0, width, count);
        encoder.push(context.getImageData(0, 0, width, count).data, count);
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    data.bitmap.close();
  }
}

port.onmessage = ({ data }): void => {
  try {
    if (data.kind === 'single') {
      void encodeSingleBitmap(data);
      return;
    }
    if (data.kind === 'start') {
      if (encoder) {
        throw Error('图片任务已初始化');
      }
      width = data.width;
      encoder = createPngEncoder(width, data.height);
    } else if (data.kind === 'bitmap') {
      appendBitmap(data);
    } else {
      if (!encoder) {
        throw Error('图片任务未初始化');
      }
      const blob = encoder.finish();
      encoder = undefined;
      port.postMessage({ id: data.id, kind: 'file', blob });
      return;
    }
    port.postMessage({ id: data.id, kind: 'ready', completed: encoder?.rows ?? 0 });
  } catch (cause) {
    postWorkerError(data.id, cause);
  }
};
