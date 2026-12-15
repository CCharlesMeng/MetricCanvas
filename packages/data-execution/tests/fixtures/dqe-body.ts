import type { JsonObject } from '@metriccanvas/page/internal';

type BatchBody = JsonObject & { dsl_list: JsonObject[] };
function isBatch(value: unknown): value is BatchBody {
  return (
    value !== null &&
    typeof value === 'object' &&
    'dsl_list' in value &&
    Array.isArray(value.dsl_list) &&
    value.dsl_list.every(
      (item: unknown): boolean => item !== null && typeof item === 'object' && !Array.isArray(item),
    )
  );
}

/** JSON parsing guarantees JSON values. Validate the envelope and every batched item. */
export function requestBody(body: unknown): BatchBody {
  const value: unknown = JSON.parse(String(body));
  if (!isBatch(value)) {
    throw new Error('Expected a DQE request body');
  }
  return value;
}

function isSingle(body: BatchBody): body is BatchBody & { dsl_list: [JsonObject] } {
  return body.dsl_list.length === 1;
}
export function singleRequest(body: unknown): BatchBody & { dsl_list: [JsonObject] } {
  const value = requestBody(body);
  if (!isSingle(value)) {
    throw new Error('Expected exactly one DQE request item');
  }
  return value;
}

/** Preserve the declared query field and fall back to the field ID only when no mapping exists. */
export function responseField(id: string, field: object): string {
  if (!('queryField' in field)) {
    return id;
  }
  if (typeof field.queryField !== 'string') {
    throw new Error('测试回执的查询字段必须是字符串');
  }
  return field.queryField;
}
