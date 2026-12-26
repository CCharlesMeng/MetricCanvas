import { mappingSamples } from '../query/response-shape';
import {
  type EffectiveQuery,
  type JsonObject,
  normalizeDisplayQueryRows,
  normalizeQueryRows,
} from '@metriccanvas/page/internal';
import type { QueryObservation } from '../query/inspection';
import { validateCandidatePage } from '../candidates/column-candidates';
import type {
  ColumnCandidate,
  ColumnCandidatesPage,
  DataGatewayResult,
  DimensionValueCandidate,
  DimensionValuesResult,
} from '../ports';
import { describeType, DqeGatewayError, gatewayNormalizationError, isRecord } from './errors';

/** 只判定是否继续消费；数据形状与字段契约由后续归一化校验。 */
export function canConsumeResult(result: JsonObject): boolean {
  return result.code === 'SUCCESS' || (Array.isArray(result.data) && result.data.length > 0);
}

/** 校验 DQE 响应信封并返回结果项数组;信封失败按 DQE_ENVELOPE_ERROR 分类。 */
export function envelopeResults(envelope: unknown, expected: number): unknown[] {
  if (!isRecord(envelope) || envelope.retCode !== 'CBC.0000') {
    throw new DqeGatewayError(
      'DQE_ENVELOPE_ERROR',
      `DQE 返回失败:${String(isRecord(envelope) ? envelope.retCode : 'INVALID')}`,
      { retCode: isRecord(envelope) ? String(envelope.retCode) : 'INVALID' },
    );
  }
  if (!Array.isArray(envelope.results) || envelope.results.length !== expected) {
    throw new DqeGatewayError(
      'DQE_ENVELOPE_ERROR',
      `DQE results 数量与 dsl_list 不一致:期望 ${expected},实际 ${
        Array.isArray(envelope.results) ? envelope.results.length : '非数组'
      }`,
      {
        expected,
        actual: Array.isArray(envelope.results)
          ? envelope.results.length
          : describeType(envelope.results),
      },
    );
  }
  return envelope.results;
}

export function unpackBatchResult(
  rawResult: unknown,
  query: EffectiveQuery,
  observation?: QueryObservation,
): DataGatewayResult {
  if (!isRecord(rawResult)) {
    throw new DqeGatewayError(
      'DQE_ITEM_ERROR',
      `DQE 查询项结果必须是对象,实际是 ${describeType(rawResult)}`,
      { resultType: describeType(rawResult) },
    );
  }
  if (!canConsumeResult(rawResult)) {
    // 非成功码仍可能附带可消费的数据；没有数据行才按拒答处理。
    // retDesc 属上游错误正文,不进入错误对象。
    throw new DqeGatewayError(
      'DQE_QUERY_REJECTED',
      `DQE 拒绝执行查询项:${String(rawResult.code)}`,
      { resultCode: String(rawResult.code) },
    );
  }
  const normalized = normalizeRows(rawResult.data, query, observation);
  const totalCount = resultTotal(rawResult.total_count, query.resultPolicy);
  return { ...normalized, totalCount };
}

export function unpackDimensionValuesResult(
  rawResult: unknown,
  dimension: string,
): DimensionValuesResult {
  if (!isRecord(rawResult)) {
    throw new DqeGatewayError(
      'DQE_ITEM_ERROR',
      `DQE 候选值结果必须是对象,实际是 ${describeType(rawResult)}`,
      { resultType: describeType(rawResult) },
    );
  }
  // 非成功码附带数据时仍消费候选值；无数据的拒答才表示能力不可用。
  // retDesc 属上游错误正文,不进入任何对象。
  if (!canConsumeResult(rawResult)) {
    return { kind: 'unavailable' };
  }
  return {
    kind: 'values',
    candidates: dedupedDimensionValues(rawResult.data, dimension),
  };
}

export function decodeEncodedColumnCandidates(
  result: DataGatewayResult,
  encoded: { valueField: string; labelField?: string },
  offset: number,
  limit: number,
): ColumnCandidatesPage {
  if (result.totalCount === undefined) {
    throw new DqeGatewayError('DQE_ROW_CONTRACT_ERROR', '候选值查询缺少去重总数');
  }
  const candidates = result.rows.map((row): ColumnCandidate => {
    const value = row[encoded.valueField];
    const label = encoded.labelField ? row[encoded.labelField] : String(value);
    if ((typeof value !== 'string' && typeof value !== 'number') || typeof label !== 'string') {
      throw new DqeGatewayError('DQE_ROW_CONTRACT_ERROR', '候选值字段契约不匹配');
    }
    return { value, label };
  });
  return validateCandidatePage(
    { kind: 'values', candidates, totalCount: result.totalCount },
    offset,
    limit,
  );
}

/**
 * 候选值提取与去重:维度字段是稳定值,可选的 `${dimension}__label` 是显示名;
 * 真实 DQE 未提供伴随显示名时安全回退为稳定值。错误只携带行号与类型事实,
 * 不回显业务值(issue #47)。
 */
export function dedupedDimensionValues(
  data: unknown,
  dimension: string,
): DimensionValueCandidate[] {
  if (!Array.isArray(data)) {
    throw new DqeGatewayError('DQE_ITEM_ERROR', 'DQE 候选值 data 必须是数组', {
      dataType: describeType(data),
    });
  }
  const values = new Map<string, DimensionValueCandidate>();
  data.forEach((row: unknown, rowIndex): void => {
    const candidate = parseDimensionValueRow(row, rowIndex, dimension);
    if (candidate != null && !values.has(candidate.value)) {
      values.set(candidate.value, candidate);
    }
  });
  return [...values.values()];
}

function parseDimensionValueRow(
  row: unknown,
  rowIndex: number,
  dimension: string,
): DimensionValueCandidate | undefined {
  if (!isRecord(row)) {
    throw new DqeGatewayError('DQE_ITEM_ERROR', `DQE 候选值 data[${rowIndex}] 必须是对象`, {
      rowIndex,
    });
  }
  const value = row[dimension];
  // null/缺失不是候选项;维度值以字符串呈现给筛选状态。
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new DqeGatewayError(
      'DQE_ITEM_ERROR',
      `DQE 候选值 data[${rowIndex}] 的维度值必须是字符串或数字`,
      { rowIndex, valueType: describeType(value) },
    );
  }
  const normalized = String(value);
  const label = row[`${dimension}__label`];
  if (label !== undefined && label !== null && typeof label !== 'string') {
    throw new DqeGatewayError(
      'DQE_ITEM_ERROR',
      `DQE 候选值 data[${rowIndex}] 的显示名必须是字符串`,
      { rowIndex, labelType: describeType(label) },
    );
  }
  return { value: normalized, label: label ?? normalized };
}

function resultTotal(value: unknown, policy?: 'display'): number | undefined {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return value;
  }
  if (policy === 'display') {
    return undefined;
  }
  throw new DqeGatewayError('DQE_ITEM_ERROR', 'DQE 成功查询项的 total_count 必须是非负整数', {
    totalCountType: describeType(value),
  });
}

function normalizeRows(
  value: unknown,
  query: EffectiveQuery,
  observation?: QueryObservation,
): DataGatewayResult {
  if (query.resultPolicy === 'display') {
    return normalizeDisplayQueryRows(value, query.fieldMappings);
  }
  const counts = observation ? new Map<string, number>() : undefined;
  const normalized = normalizeQueryRows(
    value,
    query.fieldMappings,
    counts
      ? (fieldId): void => {
          if (query.fieldMappings[fieldId].nullable !== false) {
            counts.set(fieldId, (counts.get(fieldId) ?? 0) + 1);
          }
        }
      : undefined,
  );
  if (observation && counts?.size) {
    observation.omittedFields = Math.max(0, counts.size - 32);
    observation.fields = [...counts]
      .slice(0, 32)
      .map(([fieldId, count]) => ({ code: 'NULL_VALUE', fieldId, count }));
  }
  if (normalized.ok) {
    return {
      rows: normalized.rows,
      ...(normalized.cellFallbacks ? { cellFallbacks: normalized.cellFallbacks } : {}),
      ...(normalized.warnings ? { warnings: normalized.warnings } : {}),
    };
  }
  if (observation) {
    observation.stage = 'mapping';
    const issue = normalized.issues[0];
    if (issue.code === 'MISSING_QUERY_FIELD' && observation.shape) {
      mappingSamples(observation.shape, value, query.fieldMappings, issue.rowIndex);
    }
    if ('fieldId' in issue) {
      observation.fieldId = issue.fieldId;
    }
  }
  throw gatewayNormalizationError(normalized.issues[0]);
}
