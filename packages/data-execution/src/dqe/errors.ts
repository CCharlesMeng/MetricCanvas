import type {
  JsonObject,
  QueryErrorCode,
  QueryRowNormalizationIssue,
} from '@metriccanvas/page/internal';
import { requestInterruptionCode } from '../query/query-error';

export class DqeGatewayError extends Error {
  /**
   * code 是查询错误分类的抛出根:类型即 @metriccanvas/page 的
   * QueryErrorCode 封闭联合,不在本包另列一份(issue #51)。
   *
   * detail 只允许结构化事实(类型名、数量、字段名、上游返回码):
   * 原始响应、数据行、字段值、筛选值与上游错误正文不得进入,
   * 否则会经错误日志泄漏业务数据(issue #47)。
   */
  constructor(
    readonly code: QueryErrorCode,
    message: string,
    readonly detail?: unknown,
  ) {
    super(message);
    this.name = 'DqeGatewayError';
  }
}

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 错误 detail 只描述值的类型,不回显值本身。 */
export function describeType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'array' : typeof value;
}

/** HTTP 状态 → 稳定分类:401 需要登录、403 无权限,其余为上游失败。 */
export function httpStatusError(status: number): DqeGatewayError {
  if (status === 401) {
    return new DqeGatewayError('DQE_AUTH_REQUIRED', '需要登录后才能执行查询(401)', { status });
  }
  if (status === 403) {
    return new DqeGatewayError('DQE_FORBIDDEN', '没有执行该查询的权限(403)', { status });
  }
  return new DqeGatewayError('DQE_TRANSPORT_ERROR', `DQE HTTP 请求失败:${status}`, { status });
}

/** 取消语义复用查询错误分类封闭集的 DQE_CANCELLED,不新造分类(issue #51/#53)。 */
export function cancelledError(): DqeGatewayError {
  return new DqeGatewayError('DQE_CANCELLED', 'DQE 请求已被取消');
}

/**
 * fetch 中止拒绝的判别:手动 abort 以 AbortError 命名中止原因,
 * AbortSignal.timeout 以 TimeoutError 命名,同属外部中止。网关自身
 * 超时与外部取消分开分类,由 timedOut 旗标先行判定。
 */
export function isAbortError(cause: unknown): boolean {
  return requestInterruptionCode(cause) !== undefined;
}

/**
 * fetch 失败的稳定分类:已分类错误原样保留,网关自身超时(timedOut 旗标)、
 * 外部取消(AbortError 或已中止 signal)与传输失败各有独立分类。
 */
export function classifiedFetchError(
  cause: unknown,
  timedOut: boolean,
  timeoutMs: number,
  abortedInterruption?: 'DQE_CANCELLED' | 'DQE_TIMEOUT',
): DqeGatewayError {
  if (cause instanceof DqeGatewayError) {
    return cause;
  }
  if (timedOut) {
    return new DqeGatewayError('DQE_TIMEOUT', `DQE 请求超过 ${timeoutMs}ms 未返回`, {
      timeoutMs,
    });
  }
  const interruption = requestInterruptionCode(cause) ?? abortedInterruption;
  if (interruption === 'DQE_TIMEOUT') {
    return new DqeGatewayError(interruption, 'DQE 请求超时');
  }
  if (interruption === 'DQE_CANCELLED') {
    return cancelledError();
  }
  return new DqeGatewayError('DQE_TRANSPORT_ERROR', `DQE 请求不可达:${String(cause)}`);
}

type DetailNormalizationIssue = Extract<
  QueryRowNormalizationIssue,
  {
    code:
      | 'DETAIL_ITEM_NOT_OBJECT'
      | 'MISSING_DETAIL_QUERY_FIELD'
      | 'DETAIL_UNDECLARED_FIELD'
      | 'DETAIL_MISSING_FIELD'
      | 'DETAIL_NULL_NOT_ALLOWED'
      | 'DETAIL_TYPE_MISMATCH';
  }
>;

function detailNormalizationError(issue: DetailNormalizationIssue): DqeGatewayError {
  switch (issue.code) {
    case 'DETAIL_ITEM_NOT_OBJECT':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.queryField}[${issue.itemIndex}] 必须是对象`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemIndex: issue.itemIndex,
        },
      );
    case 'MISSING_DETAIL_QUERY_FIELD':
      return new DqeGatewayError(
        'DQE_FIELD_MAPPING_ERROR',
        `嵌套明细 ${issue.queryField}[${issue.itemIndex}] 缺少映射字段:${issue.itemQueryField}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemFieldId: issue.itemFieldId,
          actual: issue.actualFields,
        },
      );
    case 'DETAIL_UNDECLARED_FIELD':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.queryField}[${issue.itemIndex}] 包含未声明字段:${issue.itemFieldId}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemIndex: issue.itemIndex,
          itemFieldId: issue.itemFieldId,
        },
      );
    case 'DETAIL_MISSING_FIELD':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.queryField}[${issue.itemIndex}] 缺少字段:${issue.itemFieldId}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemIndex: issue.itemIndex,
          itemFieldId: issue.itemFieldId,
        },
      );
    case 'DETAIL_NULL_NOT_ALLOWED':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.itemQueryField ?? issue.itemFieldId} 为 null,契约声明 nullable=false`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemFieldId: issue.itemFieldId,
          itemIndex: issue.itemIndex,
        },
      );
    case 'DETAIL_TYPE_MISMATCH':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.itemQueryField ?? issue.itemFieldId} 不符合类型 ${issue.expectedType}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          itemFieldId: issue.itemFieldId,
          itemIndex: issue.itemIndex,
          expectedType: issue.expectedType,
        },
      );
    default: {
      const exhaustive: never = issue;
      throw new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `未支持的嵌套明细校验问题: ${JSON.stringify(exhaustive)}`,
      );
    }
  }
}

/**
 * 归一化问题 → 数据网关错误。与结果字段契约校验一致,错误只携带
 * 行号、字段名、错误分类与预期类型,不回显业务字段值(issue #47/#50:
 * 原始行与原始值在 issue 形状上即被结构性排除)。
 */
export function gatewayNormalizationError(issue: QueryRowNormalizationIssue): DqeGatewayError {
  switch (issue.code) {
    case 'ROWS_NOT_ARRAY':
      return new DqeGatewayError('DQE_ROW_CONTRACT_ERROR', 'DQE data 必须是数组');
    case 'ROW_NOT_OBJECT':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `DQE data[${issue.rowIndex}] 必须是对象`,
        { rowIndex: issue.rowIndex },
      );
    case 'MISSING_QUERY_FIELD':
      return new DqeGatewayError(
        'DQE_FIELD_MAPPING_ERROR',
        `响应缺少映射字段:${issue.queryField}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          queryField: issue.queryField,
          actual: issue.actualFields,
        },
      );
    case 'NULL_NOT_ALLOWED':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `字段 ${issue.queryField} 为 null,契约声明 nullable=false`,
        { rowIndex: issue.rowIndex, fieldId: issue.fieldId },
      );
    case 'TYPE_MISMATCH':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `字段 ${issue.queryField} 不符合类型 ${issue.expectedType}`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          expectedType: issue.expectedType,
        },
      );
    case 'DETAIL_LIST_TOO_LARGE':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `嵌套明细字段 ${issue.queryField} 超过 ${issue.maximum} 项上限`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          actualLength: issue.actualLength,
        },
      );
    case 'SEMANTIC_HTML_TOO_LARGE':
      return new DqeGatewayError(
        'DQE_ROW_CONTRACT_ERROR',
        `语义 HTML 字段 ${issue.queryField} 超过 ${issue.maximum} 字符上限`,
        {
          rowIndex: issue.rowIndex,
          fieldId: issue.fieldId,
          actualLength: issue.actualLength,
        },
      );
    default:
      return detailNormalizationError(issue);
  }
}
