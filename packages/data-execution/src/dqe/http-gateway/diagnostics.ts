import type { QueryRowNormalizationWarning } from '@metriccanvas/page/internal';
import type { QueryDiagnosticContext } from '../../ports';
import { DqeGatewayError } from '../errors';
import { TableFilterConflict } from '../table-filters';

export type DqeDiagnosticStatus = 'success' | 'error';

/**
 * 查询诊断记录:生产态查询诊断的唯一形状(issue #47)。
 *
 * 只保留定位标识(页面、页面修订、页面数据源、执行与上游请求)、
 * 开始时间、耗时、结果行数、状态、结构化错误分类及脱值告警计数。形状封闭，
 * 告警仅含字段标识、原因和数量——原始响应、数据行、字段值、筛选值与上游错误正文
 * 没有任何字段可以进入。开发期明细走独立的 DqeDevDetail 通道。
 */
export interface DqeDiagnosticRecord {
  /** 数据网关生成的执行标识;一次生效查询执行恰好一条记录。 */
  executionId: string;
  /** 批量请求标识;进入批次前已失败的执行没有。 */
  batchId?: string;
  /** 上游响应头 x-request-id。 */
  requestId?: string;
  pageId?: string;
  pageRevisionId?: string;
  /** 本次执行服务的页面数据源 id;生效查询去重后可能对应多个。 */
  dataSourceIds?: readonly string[];
  sourceCandidates?: NonNullable<QueryDiagnosticContext['sourceCandidates']>;
  startedAt: string;
  durationMs: number;
  status: DqeDiagnosticStatus;
  rowCount?: number;
  totalCount?: number;
  errorCode?: DqeGatewayError['code'] | 'UNKNOWN';
  /** 非阻断的数值缺失计数，仅含字段标识、原因和数量。 */
  warnings?: QueryRowNormalizationWarning[];
}

export interface DqeDiagnostics {
  record: (event: DqeDiagnosticRecord) => void;
}

export interface InMemoryDqeDiagnostics extends DqeDiagnostics {
  records: () => readonly DqeDiagnosticRecord[];
  clear: () => void;
  subscribe: (run: (records: readonly DqeDiagnosticRecord[]) => void) => () => void;
}

export interface DiagnosticCallMeta {
  executionId: string;
  startedAt: string;
  startedMs: number;
  context?: QueryDiagnosticContext;
}

export interface ExecutionOutcome {
  status: DqeDiagnosticStatus;
  batchId?: string;
  requestId?: string;
  rowCount?: number;
  totalCount?: number;
  errorCode?: NonNullable<DqeDiagnosticRecord['errorCode']>;
  warnings?: QueryRowNormalizationWarning[];
}

function sourceCandidateDiagnostic(
  context?: QueryDiagnosticContext,
): Pick<DqeDiagnosticRecord, 'sourceCandidates'> {
  return context?.sourceCandidates ? { sourceCandidates: context.sourceCandidates } : {};
}

export function diagnosticErrorCode(cause: unknown): NonNullable<DqeDiagnosticRecord['errorCode']> {
  if (cause instanceof DqeGatewayError || cause instanceof TableFilterConflict) {
    return cause.code;
  }
  return 'UNKNOWN';
}

function isolateDiagnostic(deliver: () => void): void {
  try {
    void Promise.resolve(deliver()).catch(() => undefined);
  } catch {
    // Observers must never interrupt settlement or another subscriber.
  }
}

export function recordDqeDiagnostic(
  call: DiagnosticCallMeta,
  outcome: ExecutionOutcome,
  diagnostics?: DqeDiagnostics,
): void {
  if (!diagnostics) {
    return;
  }
  const { pageId, pageRevisionId, dataSourceIds } = call.context ?? {};
  const record: DqeDiagnosticRecord = {
    executionId: call.executionId,
    ...(outcome.batchId !== undefined ? { batchId: outcome.batchId } : {}),
    ...(outcome.requestId !== undefined ? { requestId: outcome.requestId } : {}),
    ...(pageId !== undefined ? { pageId } : {}),
    ...(pageRevisionId !== undefined ? { pageRevisionId } : {}),
    ...(dataSourceIds !== undefined ? { dataSourceIds } : {}),
    ...sourceCandidateDiagnostic(call.context),
    startedAt: call.startedAt,
    durationMs: Math.max(0, Date.now() - call.startedMs),
    status: outcome.status,
    ...(outcome.rowCount !== undefined ? { rowCount: outcome.rowCount } : {}),
    ...(outcome.totalCount !== undefined ? { totalCount: outcome.totalCount } : {}),
    ...(outcome.errorCode !== undefined ? { errorCode: outcome.errorCode } : {}),
    ...(outcome.warnings !== undefined ? { warnings: outcome.warnings } : {}),
  };
  isolateDiagnostic((): void => diagnostics.record(record));
}

export function createInMemoryDqeDiagnostics(limit = 100): InMemoryDqeDiagnostics {
  const entries: DqeDiagnosticRecord[] = [];
  const subscribers = new Set<(records: readonly DqeDiagnosticRecord[]) => void>();
  const publish = (): void => {
    const snapshot = entries.slice();
    for (const subscriber of subscribers) {
      isolateDiagnostic((): void => subscriber(snapshot));
    }
  };
  return {
    record(event): void {
      entries.push(event);
      if (entries.length > limit) {
        entries.splice(0, entries.length - limit);
      }
      publish();
    },
    records: (): DqeDiagnosticRecord[] => entries.slice(),
    clear(): void {
      entries.length = 0;
      publish();
    },
    subscribe(run): () => boolean {
      subscribers.add(run);
      isolateDiagnostic((): void => run(entries.slice()));
      return (): boolean => subscribers.delete(run);
    },
  };
}
