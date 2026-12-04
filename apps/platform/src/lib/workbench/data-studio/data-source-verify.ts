import { initializePageParams, orchestrate, type DataGateway } from '@metriccanvas/engine';
import { parsePage, resolvePageParams, type PageDocument } from '@metriccanvas/page';
import type { CanvasAuthoringDraft } from '../editing/document-edit';

export interface PreviewExecutionResult {
  rows: Record<string, unknown>[];
}

export type FieldVerificationResult =
  | { ok: true; rowCount: number }
  | { ok: false; message: string };

/**
 * Runs a single dataSource through the real runtime orchestrator + DataGateway
 * and returns up to `maxRows` preview rows.
 */
export function executeDataSourcePreview(
  doc: PageDocument,
  targetId: string,
  dataGateway: DataGateway,
  signal: AbortSignal,
  maxRows = 10,
): Promise<PreviewExecutionResult> {
  const resolved = resolvePageParams(doc);
  const parsed = parsePage(
    doc,
    resolved.ok ? { textValues: { values: resolved.effectiveInputs } } : undefined,
  );
  if (!parsed.ok) {
    return Promise.reject(new Error(parsed.errors[0]?.message ?? '数据配置校验未通过'));
  }
  const page = resolved.ok ? initializePageParams(parsed.page, resolved.effectiveInputs) : parsed.page;
  return new Promise((resolve, reject) => {
    let stop = () => {};
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      queueMicrotask(() => {
        stop();
        cb();
      });
    };
    const abort = () => finish(() => reject(new Error('试跑已取消')));
    signal.addEventListener('abort', abort, { once: true });
    stop = orchestrate(page, dataGateway).subscribe((snapshots) => {
      const snap = snapshots.get(targetId);
      if (!snap || snap.status === 'loading') return;
      if (snap.status === 'error') {
        finish(() => reject(new Error(snap.error.message)));
      } else if (snap.status === 'ready') {
        finish(() => resolve({ rows: snap.rows.slice(0, maxRows) as Record<string, unknown>[] }));
      } else {
        finish(() => resolve({ rows: [] }));
      }
    });
  });
}

/**
 * Verifies an out-of-catalog manually entered metric/dimension/object field
 * against the real `dataGateway` before committing it to the page document.
 */
export async function verifyCandidateDraftWithGateway(
  candidateDraft: CanvasAuthoringDraft,
  dataSourceId: string,
  fieldLabel: string,
  dataGateway: DataGateway,
  signal: AbortSignal,
): Promise<FieldVerificationResult> {
  try {
    const result = await executeDataSourcePreview(
      candidateDraft.pageDocument as unknown as PageDocument,
      dataSourceId,
      dataGateway,
      signal,
      5,
    );
    return { ok: true, rowCount: result.rows.length };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return {
      ok: false,
      message: `数据服务未识别「${fieldLabel}」（${reason}），未写入页面。可改用「公式列」自行计算，或请左侧搭建助手协助。`,
    };
  }
}
