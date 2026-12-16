import { initializePageParams, orchestrate, type DataGateway } from '@metriccanvas/engine';
import { DqeGatewayError } from '@metriccanvas/engine/dqe';
import { parsePage, resolvePageParams, type PageDocument } from '@metriccanvas/page';
import { classifyPlatformError, serializePlatformError } from '../../page-assets/error-guidance';
import type { CanvasAuthoringDraft } from '../editing/document-edit';

export interface PreviewExecutionResult {
  rows: Record<string, unknown>[];
}

export type FieldVerificationResult =
  | { ok: true; rowCount: number }
  | { ok: false; message: string; suggestFormula?: boolean };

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
  const page = resolved.ok
    ? initializePageParams(parsed.page, resolved.effectiveInputs)
    : parsed.page;
  return new Promise((resolve, reject): void => {
    let stop = (): void => {};
    let settled = false;
    const finish = (cb: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      signal.removeEventListener('abort', abort);
      queueMicrotask((): void => {
        stop();
        cb();
      });
    };
    const abort = (): void => finish((): void => reject(new Error('试跑已取消')));
    signal.addEventListener('abort', abort, { once: true });
    stop = orchestrate(page, dataGateway).subscribe((snapshots): void => {
      const snap = snapshots.get(targetId);
      if (!snap || snap.status === 'loading') {
        return;
      }
      if (snap.status === 'error') {
        const err =
          snap.error.code === 'UNKNOWN'
            ? new Error(snap.error.message)
            : new DqeGatewayError(snap.error.code, snap.error.message);
        finish((): void => reject(err));
      } else if (snap.status === 'ready') {
        finish((): void => resolve({ rows: snap.rows.slice(0, maxRows) as Record<string, unknown>[] }));
      } else {
        finish((): void => resolve({ rows: [] }));
      }
    });
  });
}

function classifyFieldVerifyFailure(
  cause: unknown,
  fieldLabel: string,
): { message: string; suggestFormula: boolean } {
  const info = classifyPlatformError(serializePlatformError(cause));
  const reason = info.detail || (cause instanceof Error ? cause.message : String(cause));
  if (info.kind === 'auth-expired' || info.kind === 'identity-changed') {
    return {
      message: `当前登录状态已失效（401），无法试跑验证「${fieldLabel}」，未写入页面。请在宿主系统重新登录后刷新页面再试。`,
      suggestFormula: false,
    };
  }
  if (info.kind === 'forbidden') {
    return {
      message: `当前账号没有该数据源的查询权限（403），无法试跑验证「${fieldLabel}」，未写入页面。请联系系统管理员开通数据权限后再试。`,
      suggestFormula: false,
    };
  }
  if (info.kind === 'config-missing') {
    return {
      message: `宿主系统未注入完整的数据查询配置（${reason}），无法试跑验证「${fieldLabel}」，未写入页面。请联系集成开发检查运行配置。`,
      suggestFormula: false,
    };
  }
  if (info.kind === 'server-5xx' || info.kind === 'network-timeout') {
    return {
      message: `数据服务请求异常（${reason}），暂时无法确认「${fieldLabel}」是否可用，未写入页面。请检查网络或等待数据服务恢复后点击重试。`,
      suggestFormula: false,
    };
  }
  return {
    message: `数据服务未识别「${fieldLabel}」（${reason}），未写入页面。请核对字段名称拼写，或改用「公式列」基于已有字段自行计算。`,
    suggestFormula: true,
  };
}

export function formatDataPreviewError(cause: unknown): string {
  const info = classifyPlatformError(serializePlatformError(cause));
  const reason = info.detail || (cause instanceof Error ? cause.message : String(cause));
  if (info.kind === 'auth-expired' || info.kind === 'identity-changed') {
    return '当前登录状态已失效（401），无法执行数据预览。请在宿主系统重新登录后刷新页面再试。';
  }
  if (info.kind === 'forbidden') {
    return '当前账号没有该数据源的查询权限（403），无法执行数据预览。请联系系统管理员开通数据权限后再试。';
  }
  if (info.kind === 'config-missing') {
    return `宿主系统未注入完整的数据查询配置（${reason}），无法执行数据预览。请联系集成开发检查门户 readConfig 配置。`;
  }
  if (info.kind === 'server-5xx' || info.kind === 'network-timeout') {
    return `数据服务请求异常（${reason}），未能获取预览数据。请检查网络或等待数据服务恢复后点击「试跑预览」重试。`;
  }
  return `数据预览未通过（${reason}）。请检查查询字段、筛选条件或公式配置后重新试跑。`;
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
    const classified = classifyFieldVerifyFailure(cause, fieldLabel);
    return {
      ok: false,
      message: classified.message,
      suggestFormula: classified.suggestFormula,
    };
  }
}
