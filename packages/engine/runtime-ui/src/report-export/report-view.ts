import { mount, unmount, tick } from 'svelte';
import { debugWarn, freezeSortOrders, freezeValueSets } from '@metriccanvas/data-execution/runtime';
import type { EffectiveQuery } from '@metriccanvas/page/internal';
import { ExportViewError, type RuntimeDataGateway } from '../../../runtime/src';
import { prepareExportSnapshots } from '../../../runtime/src/internal';
import { freezeDisplayDictionaries } from '../../../widgets/src/internal';
import ExportView from '../export/ExportView.svelte';
import type { ExportRenderState } from '../export/export-render-state';

import { createReportDocument } from './report-document';
import { abortable } from './report-capture-view';
import { reportScheduler, yieldMainTask } from './report-scheduler';
interface ReportView {
  target: HTMLElement;
  signal: AbortSignal;
}
interface ProgressiveExportView {
  totalMountSteps: () => number;
  setMountedSteps: (steps: number) => void;
}

interface ReportViewInput {
  state: ExportRenderState;
  queries: ReadonlyMap<string, EffectiveQuery>;
  gateway: RuntimeDataGateway;
  sourceRoot: HTMLElement;
  controller: AbortController;
  scale?: number;
  completeData?: boolean;
  program?: import('@metriccanvas/data-execution/runtime').SourceProgram;
}

function measureReportLayout(sourceRoot: HTMLElement): {
  contentWidth: number;
  runtimeWidth: number;
  padding: string;
  gap: string;
} {
  const content = sourceRoot.querySelector<HTMLElement>('.page-content') ?? sourceRoot;
  const contentWidth = content.getBoundingClientRect().width;
  const runtimeWidth = sourceRoot.getBoundingClientRect().width;
  const style = getComputedStyle(content);
  const sections = sourceRoot.querySelector<HTMLElement>('.page-sections');
  const sectionStyle = sections ? getComputedStyle(sections) : undefined;
  const padding = ['top', 'right', 'bottom', 'left']
    .map(
      (side): string =>
        `${parseFloat(style.getPropertyValue(`padding-${side}`)) + (sectionStyle ? parseFloat(sectionStyle.getPropertyValue(`padding-${side}`)) : 0)}px`,
    )
    .join(' ');
  const gap = sectionStyle?.gap ?? '16px';
  return { contentWidth, runtimeWidth, padding, gap };
}

function readReportSnapshots(
  input: ReportViewInput,
  signal: AbortSignal,
): ReturnType<typeof prepareExportSnapshots> {
  const { state } = input;
  return prepareExportSnapshots(
    state.page,
    input.gateway,
    {
      queries: input.queries,
      filters: state.filters,
      signal,
      currentYear: state.currentYear,
      completeSources: [],
      views: state.sourceViews,
      sharedProgram: input.program,
      options: {
        allowPartial: true,
        displayInputs: state.displaySnapshot,
        filterRevision: state.filterRevision,
        now: state.now,
        pause: reportScheduler(signal),
      },
    },
  );
}

function retainCapturedSnapshots(
  state: ExportRenderState,
  prepared: Awaited<ReturnType<typeof prepareExportSnapshots>>,
): void {
  for (const [id, snapshot] of prepared) {
    const captured = state.snapshots.get(id);
    if (
      snapshot.status === 'error' &&
      (captured?.status === 'ready' || captured?.status === 'empty')
    ) {
      prepared.set(id, captured);
      debugWarn('[MetricCanvas][EXPORT_PARTIAL_DATA] 导出重新取数失败；保留点击下载时已取得的数据，完整性未确认', {
        code: 'EXPORT_PARTIAL_DATA',
        pageId: state.page.id,
        dataSourceId: id,
        accumulatedRowCount: captured.status === 'ready' ? captured.rows.length : 0,
        completeness: 'unverified',
      });
    }
  }
}

export async function withReportView<T>(
  input: ReportViewInput,
  consume: (view: ReportView) => Promise<T>,
): Promise<T> {
  const { state, controller, sourceRoot } = input;
  const signal = controller.signal;
  const timer = setTimeout(
    (): void => controller.abort(new ExportViewError('EXPORT_TIMEOUT', '导出准备超过 60 秒')),
    60_000,
  );
  const { contentWidth, runtimeWidth, padding, gap } = measureReportLayout(sourceRoot);
  let document: Awaited<ReturnType<typeof createReportDocument>> | undefined;
  const objectUrls: string[] = [];
  let instance: ReturnType<typeof mount> | undefined;
  try {
    if (input.completeData !== false) {
      const prepared = await abortable(readReportSnapshots(input, signal), signal);
      retainCapturedSnapshots(state, prepared);
      state.snapshots = prepared;
      await abortable(yieldMainTask(), signal);
    }
    state.displayDictionaries = freezeDisplayDictionaries(
      state.displayDictionaries ?? null,
      state.snapshots,
    );
    state.sortOrders = freezeSortOrders(state.sortOrders ?? null, state.snapshots);
    state.valueSets = freezeValueSets(state.valueSets ?? null, state.snapshots);
    signal.throwIfAborted();
    document = await createReportDocument(sourceRoot, runtimeWidth, signal);
    // Yield after iframe load/theme setup so mounting large report tables starts in a fresh task.
    await abortable(yieldMainTask(), signal);
    const holder = document.holder;
    // Establish the visible box before charts mount; post-mount resizing can look like overflow.
    // Mount the first step synchronously so RuntimeSection's injected <style> attaches to the iframe document.
    instance = mount(ExportView, {
      target: holder,
      props: {
        state,
        width: contentWidth,
        padding,
        gap,
        scale: input.scale ?? 2,
        initialMountStep: 1,
      },
    });
    await tick();
    const target = holder.querySelector<HTMLElement>('[data-export-view]');
    if (!target) {
      throw new ExportViewError('EXPORT_RENDER_FAILED', '导出视图未挂载');
    }
    await mountExportViewSteps(instance as ProgressiveExportView, target, signal);
    await abortable(prepareDom(target, signal, objectUrls), signal);
    signal.throwIfAborted();
    // Host PDF encoding and saving are outside the engine's deadline.
    clearTimeout(timer);
    return await abortable(consume({ target, signal }), signal);
  } finally {
    clearTimeout(timer);
    controller.abort(new ExportViewError('EXPORT_CANCELLED', '导出视图生命周期已结束'));
    for (const url of objectUrls) {
      URL.revokeObjectURL(url);
    }
    try {
      if (instance) {
        await yieldMainTask();
        await unmount(instance);
      }
    } finally {
      if (document) {
        await yieldMainTask();
        document.dispose();
      }
    }
  }
}
async function waitForPendingTables(target: HTMLElement, signal: AbortSignal): Promise<void> {
  while (target.querySelector('[data-export-table-pending="true"]')) {
    await abortable(new Promise<void>((resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, 0)), signal);
  }
}
async function mountExportViewSteps(
  view: ProgressiveExportView,
  target: HTMLElement,
  signal: AbortSignal,
): Promise<void> {
  await waitForPendingTables(target, signal);
  const totalSteps = view.totalMountSteps();
  if (totalSteps <= 1) {
    return;
  }
  const pause = reportScheduler(signal, 4);
  for (let step = 2; step <= totalSteps; step++) {
    const pending = pause();
    if (pending) {
      await abortable(pending, signal);
    }
    signal.throwIfAborted();
    view.setMountedSteps(step);
    await tick();
    await waitForPendingTables(target, signal);
  }
}
async function frame(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve): number => requestAnimationFrame((): void => resolve()));
  signal.throwIfAborted();
}
async function prepareDom(
  target: HTMLElement,
  signal: AbortSignal,
  objectUrls: string[],
): Promise<void> {
  await target.ownerDocument.fonts.ready;
  await frame(signal);
  await frame(signal);
  const style = getComputedStyle(target);
  const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  for (const section of target.querySelectorAll<HTMLElement>('[data-section-id]')) {
    // A page header can intentionally bleed into the canvas padding; that is not a wide table.
    const bleed = section.querySelector('[data-component-type="reportHeader"]')
      ? parseFloat(style.getPropertyValue('--mc-page-content-padding-inline')) || 0
      : 0;
    if (section.scrollWidth > section.clientWidth + bleed + 1) {
      section.dataset.exportOrientation = 'landscape';
      const width = Math.max(1047, section.scrollWidth);
      section.style.width = `${width}px`;
      section.dataset.exportNaturalWidth = String(width);
      target.style.width = `${Math.max(target.offsetWidth, width + padding)}px`;
    } else {
      section.style.width = `${section.clientWidth}px`;
    }
  }
  await frame(signal);
  await frame(signal);
  // Error must be checked independently of ready: a recovered base chart is still degraded.
  assertChartExportReady(target);
  // Wait for all mounted charts to finish their static option and responsive resize.
  while (
    target.querySelector('[data-export-pending="true"]') ||
    Array.from(target.querySelectorAll<HTMLElement>('[data-export-chart]')).some(
      (chart): boolean => chart.dataset.exportChartReady !== 'true',
    )
  ) {
    assertChartExportReady(target);
    await frame(signal);
  }
  assertChartExportReady(target);
  const charts = Array.from(target.querySelectorAll<HTMLElement>('[data-export-chart]'));
  const frozenCharts = await Promise.all(
    charts.map(async (chart): Promise<{ chart: HTMLElement; images: HTMLImageElement[] }> => {
      const canvases = Array.from(chart.querySelectorAll<HTMLCanvasElement>('canvas'));
      const images = await Promise.all(
        canvases.map(async (canvas): Promise<HTMLImageElement> => {
          signal.throwIfAborted();
          const rect = canvas.getBoundingClientRect();
          const image = target.ownerDocument.createElement('img');
          try {
            const blob = await new Promise<Blob>((resolve, reject): void =>
              canvas.toBlob(
                (value): void => (value ? resolve(value) : reject(Error('图表图片编码失败'))),
                'image/png',
              ),
            );
            image.src = URL.createObjectURL(blob);
            objectUrls.push(image.src);
          } catch {
            throw new ExportViewError('EXPORT_RENDER_FAILED', '图表画布无法生成静态导出图像');
          }
          image.style.cssText = canvas.style.cssText;
          image.style.width = `${rect.width}px`;
          image.style.height = `${rect.height}px`;
          image.alt = '图表';
          return image;
        }),
      );
      return { chart, images };
    }),
  );
  for (const { chart, images } of frozenCharts) {
    chart.dispatchEvent(new Event('metriccanvas:freeze-export-chart'));
    chart.replaceChildren(...images);
  }
  await Promise.all(
    Array.from(target.querySelectorAll<HTMLImageElement>('img')).map(async (image): Promise<void> => {
      signal.throwIfAborted();
      try {
        await image.decode();
      } catch {
        throw new ExportViewError('EXPORT_RENDER_FAILED', '导出图片未能完整加载');
      }
    }),
  );
  await frame(signal);
  assertChartExportReady(target);
}

export function assertChartExportReady(target: ParentNode): void {
  const error = target.querySelector<HTMLElement>('[data-export-chart-error]');
  if (error) {
    throw new ExportViewError(
      error.dataset.exportChartErrorCode === 'CHART_RENDER_FAILED'
        ? 'EXPORT_CHART_FAILED'
        : 'EXPORT_RENDER_FAILED',
      error.dataset.exportChartError ?? '',
    );
  }
}
