import type { PdfSlice, PdfWorkerReply } from './report-pdf-protocol';
import { planPdfPages } from './report-pdf-pagination';
import { reportScheduler, yieldMainTask } from './report-scheduler';
import { createPdfWorker } from './report-pdf-worker';
import { prepareReportCapture } from './report-pdf-capture';
import { prepareReportFonts } from './report-fonts';

import { abortable, copyPdfView, freezeGradientText, pdfStyles } from './report-capture-view';

/** Browser-only image PDF. All pages must succeed before initiating a download. */
export async function downloadReportPdf(
  target: HTMLElement,
  signal: AbortSignal,
  filename = '经营分析报告.pdf',
  progress: (completed: number, total: number) => void = (): void => {},
  scale: 2 | 3 | 4 = 2,
): Promise<{ pageCount: number }> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = (): void => controller.abort(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const touch = (): void => {
    clearTimeout(timer);
    timer = setTimeout((): void => controller.abort(Error('报告生成超过60秒未取得进展')), 60_000);
  };
  let worker: ReturnType<typeof createPdfWorker> | undefined;
  try {
    touch();
    worker = createPdfWorker(controller.signal);
    return await encodeReport(target, filename, {
      signal: controller.signal,
      progress: (done, total): void => {
        touch();
        progress(done, total);
      },
      pause: reportScheduler(controller.signal),
      worker,
      scale,
    });
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    worker?.dispose();
  }
}

const CAPTURE_ROW_CHUNK = 40;

interface DeferredTableRows {
  tbodyIndex: number;
  rows: Element[];
}

function detachOverflowTableRows(root: HTMLElement): DeferredTableRows[] {
  const deferred: DeferredTableRows[] = [];
  const bodies = root.querySelectorAll('tbody');
  for (let tbodyIndex = 0; tbodyIndex < bodies.length; tbodyIndex++) {
    const tbody = bodies[tbodyIndex];
    if (tbody.children.length <= CAPTURE_ROW_CHUNK) {
      continue;
    }
    const rows = Array.from(tbody.children).slice(CAPTURE_ROW_CHUNK);
    for (const row of rows) {
      row.remove();
    }
    deferred.push({ tbodyIndex, rows });
  }
  return deferred;
}

async function appendDeferredTableRows(
  view: HTMLElement,
  deferred: readonly DeferredTableRows[],
  signal: AbortSignal,
): Promise<void> {
  if (!deferred.length) {
    return;
  }
  const targetDoc = view.ownerDocument;
  const bodies = view.querySelectorAll('tbody');
  for (const { tbodyIndex, rows } of deferred) {
    const tbody = bodies[tbodyIndex];
    if (!tbody) {
      continue;
    }
    for (let offset = 0; offset < rows.length; offset += CAPTURE_ROW_CHUNK) {
      await abortable(yieldMainTask(), signal);
      const fragment = targetDoc.createDocumentFragment();
      const end = Math.min(offset + CAPTURE_ROW_CHUNK, rows.length);
      for (let index = offset; index < end; index++) {
        fragment.append(targetDoc.adoptNode(rows[index]));
      }
      tbody.append(fragment);
    }
  }
}

async function createCaptureFrameDocument(
  target: HTMLElement,
  pause: () => Promise<void> | undefined,
): Promise<{ document: Document; deferredRows: DeferredTableRows[] }> {
  const owner = target.ownerDocument;
  const document = owner.implementation.createHTMLDocument('报告 PDF 编码视图');
  document.documentElement.lang = owner.documentElement.lang || 'zh-CN';
  const charset = document.createElement('meta');
  charset.setAttribute('charset', 'utf-8');
  const style = document.createElement('style');
  style.textContent = pdfStyles;
  const base = document.createElement('base');
  base.href = owner.baseURI;
  document.head.prepend(charset, base);
  document.head.append(style);
  const copy = await copyPdfView(target, pause);
  const deferredRows = detachOverflowTableRows(copy);
  document.body.append(copy);
  return { document, deferredRows };
}

function triggerPdfDownload(owner: Document, buffer: ArrayBuffer, filename: string): void {
  const url = URL.createObjectURL(new Blob([buffer], { type: 'application/pdf' }));
  try {
    const downloadOwner = owner.defaultView?.frameElement?.ownerDocument ?? owner;
    const link = downloadOwner.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    downloadOwner.body.append(link);
    try {
      link.click();
    } finally {
      link.remove();
    }
  } finally {
    // Keep the Blob alive long enough for the browser to begin reading the download.
    setTimeout((): void => URL.revokeObjectURL(url), 30_000);
  }
}

interface PdfLayout {
  pageWidth: number;
  paperWidth: number;
  pageHeight: number;
  height: number;
}

function sliceBitmapPages(
  pages: ReturnType<typeof planPdfPages>,
  top: number,
  bottom: number,
  scale: 2 | 3 | 4,
  layout: PdfLayout,
): PdfSlice[] {
  const { paperWidth, pageWidth } = layout;
  return pages.flatMap((page, index): PdfSlice[] => {
    const start = Math.max(page.top, top);
    const end = Math.min(page.bottom, bottom);
    return end <= start
      ? []
      : [
          {
            page: index + 1,
            sourceTop: (start - top) * scale,
            sourceBottom: (end - top) * scale,
            topMm: ((start - page.top) * paperWidth) / pageWidth,
            heightMm: ((end - start) * paperWidth) / pageWidth,
            complete: end === page.bottom,
          },
        ];
  });
}

interface PdfCapture {
  signal: AbortSignal;
  worker: ReturnType<typeof createPdfWorker>;
  scale: 2 | 3 | 4;
  pause: () => Promise<void> | undefined;
  progress: (completed: number, total: number) => void;
}

function transferPdfBitmap(
  job: PdfCapture,
  bitmap: ImageBitmap,
  slices: PdfSlice[],
  total: number,
): Promise<PdfWorkerReply> {
  const { worker, progress } = job;
  try {
    const encoding = worker.request({ kind: 'bitmap', bitmap, slices }, [bitmap]).then((reply): PdfWorkerReply => {
      if (reply.kind === 'ready') {
        progress(reply.completed, total);
      }
      return reply;
    });
    // A failure while the next block renders must not become an unhandled rejection.
    void encoding.catch((): void => {});
    return encoding;
  } catch (cause) {
    bitmap.close();
    throw cause;
  }
}

async function capturePdfBlocks(
  job: PdfCapture,
  view: HTMLElement,
  pages: ReturnType<typeof planPdfPages>,
  layout: PdfLayout,
): Promise<void> {
  const { signal, scale, pause } = job;
  const { pageWidth, pageHeight, height } = layout;
  if (Math.ceil(pageWidth * scale) > 8192) {
    throw Error('PDF 清晰度超出截图宽度支持范围，请降低 scale');
  }
  // Render several pages together when safe: html2canvas reparses the entire DOM per call.
  // Bound both dimensions and area so long reports never allocate a report-sized canvas.
  const maxCaptureHeight = Math.floor(
    Math.min(8192 / scale, 16_777_216 / (Math.ceil(pageWidth * scale) * scale)),
  );
  const capture = await abortable(
    prepareReportCapture(
      view,
      { scale, width: pageWidth, windowHeight: pageHeight, inPlace: true },
      pause,
    ),
    signal,
  );
  let encoding: Promise<PdfWorkerReply> | undefined;
  try {
    for (let top = 0; top < height; top += maxCaptureHeight) {
      signal.throwIfAborted();
      const bottom = Math.min(top + maxCaptureHeight, height);
      const canvas = await abortable(capture.render(top, bottom - top), signal);
      try {
        // One bitmap may be encoding while the main thread prepares the following block.
        if (encoding) {
          await encoding;
        }
        signal.throwIfAborted();
        const bitmap = await createImageBitmap(canvas);
        const slices = sliceBitmapPages(pages, top, bottom, scale, layout);
        encoding = transferPdfBitmap(job, bitmap, slices, pages.length);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
      const pending = pause();
      if (pending) {
        await pending;
      }
    }
    if (encoding) {
      await encoding;
    }
  } finally {
    capture.dispose();
  }
}

async function encodeReport(
  target: HTMLElement,
  filename: string,
  job: PdfCapture,
): Promise<{ pageCount: number }> {
  const { signal, progress, pause, worker, scale } = job;
  signal.throwIfAborted();
  const pageWidth = target.getBoundingClientRect().width;
  const landscape = !!target.querySelector('[data-export-orientation="landscape"]');
  const paperWidth = landscape ? 297 : 210;
  const paperHeight = landscape ? 210 : 297;
  const pageHeight = Math.floor((pageWidth * paperHeight) / paperWidth);
  if (!Number.isFinite(pageWidth) || pageWidth <= 0) {
    throw new Error('报告尺寸无效，无法生成 PDF');
  }
  signal.throwIfAborted();
  const owner = target.ownerDocument;
  const { document, deferredRows } = await createCaptureFrameDocument(target, pause);

  const frame = owner.createElement('iframe');
  frame.dataset.reportPdfFrame = '';
  frame.title = '报告 PDF 编码视图';
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.style.cssText = `position:fixed;left:-100000px;top:0;width:${pageWidth}px;height:${pageHeight}px;border:0;`;

  try {
    const loaded = new Promise<void>((resolve): void =>
      frame.addEventListener('load', (): void => resolve(), { once: true }),
    );
    frame.srcdoc = `<!doctype html>${document.documentElement.outerHTML}`;
    owner.body.append(frame);
    await abortable(loaded, signal);
    const view = frame.contentDocument?.querySelector<HTMLElement>('[data-export-view]');
    if (!view) {
      throw new Error('无法创建报告 PDF 编码视图');
    }
    await appendDeferredTableRows(view, deferredRows, signal);
    await abortable(prepareReportFonts(owner, view), signal);
    await abortable(
      Promise.all(Array.from(view.querySelectorAll('img')).map((image): Promise<void> => image.decode())),
      signal,
    );
    await freezeGradientText(view, signal, pause, scale);
    signal.throwIfAborted();
    const origin = view.getBoundingClientRect();
    const height = Math.ceil(origin.height);
    // Preserve the prepared layout exactly. Paper boundaries never move DOM blocks or add rows.
    const pages = planPdfPages(height, pageHeight);
    await worker.request({
      kind: 'start',
      spec: {
        landscape,
        paperWidth,
        paperHeight,
        pageWidth,
        pageCount: pages.length,
      },
    });
    progress(0, pages.length);
    await capturePdfBlocks(job, view, pages, { pageWidth, paperWidth, pageHeight, height });
    signal.throwIfAborted();
    const file = await worker.request({ kind: 'finish' });
    if (file.kind !== 'file') {
      throw Error('后台 PDF 未返回文件');
    }
    triggerPdfDownload(owner, file.buffer, filename);
    return { pageCount: pages.length };
  } finally {
    await yieldMainTask();
    for (const image of frame.contentDocument?.querySelectorAll<HTMLImageElement>(
      '[data-pdf-gradient-text]',
    ) ?? []) {
      URL.revokeObjectURL(image.src);
    }
    frame.remove();
  }
}
