import { escapePointer } from '../json-pointer';
import { setOwnEntry } from '../own-entry';
import type { CellFallbacks } from '../components/cell-fallback';
import type { TypedError } from '../errors';
import type {
  QueryDataSourceFieldDefinition,
  QueryFieldDefinition,
  QueryScalarFieldDefinition,
} from '../fields/field';
import { materializeMainBindingSlots } from '../fields/field-binding-defaults';
import type { FilterDeclaration } from '../filters/filter';
import { initialFilterTextValues } from '../filters/filter-text-value';
import { removeAbsentMetricBefore } from '../components/metric-before';
import type { GroupedQueryFields } from '../page-document';
import { type GroupedPageParams, pageParamDeclarations } from '../params/page-param';
import { normalizeQueryRows, type QueryRowNormalizationIssue } from '../query/query-rows';
import {
  resolveTextValues,
  type TextValueResolution,
  validationResolution,
} from '../params/text-value';

export interface MaterializedPageDocument {
  document: unknown;
  errors: TypedError[];
  initialFallbacks?: Record<string, CellFallbacks>;
  initialWarnings?: Record<string, import('../query/query-rows').QueryRowNormalizationWarning[]>;
}

/**
 * 把 query 页面数据源中按角色分组的局部显式字段展开，按 queryField 将 DQE
 * 原始内嵌初始行归一化为稳定页面字段，并把文本取值引用整值替换为字符串，
 * 将对象字段绑定省略的数据槽物化为 main，最终解析为完整 Page。这是纯计算接缝：不读取局部或跨页定义，不做默认值
 * 继承，不修改输入。
 */
export function materializePageDocument(
  input: unknown,
  textValues?: TextValueResolution,
): MaterializedPageDocument {
  if (!isRecord(input)) {
    return { document: input, errors: [] };
  }

  // Svelte 等宿主可能把不可信页面文档包成 Proxy；structuredClone 不能复制 Proxy。
  // 页面已经通过结构校验，此处按 JSON 树逐层复制，仍保持不修改输入的纯计算边界。
  const cloned = cloneJsonTree(input) as Record<string, unknown>;
  const declarations = pageParamDeclarations(cloned.params as GroupedPageParams | undefined);
  const document = resolveTextValues(cloned, {
    ...(textValues ?? validationResolution(declarations)),
    filterValues:
      textValues?.filterValues ??
      initialFilterTextValues((cloned.filters ?? []) as FilterDeclaration[]),
  }) as Record<string, unknown>;
  removeAbsentMetricBefore(document);
  materializeMainBindingSlots(document);
  const errors: TypedError[] = [];
  const initialFallbacks: Record<string, CellFallbacks> = {};
  const initialWarnings: Record<
    string,
    import('../query/query-rows').QueryRowNormalizationWarning[]
  > = {};

  if (!isRecord(document.dataSources)) {
    return { document, errors };
  }

  for (const [sourceId, candidate] of Object.entries(document.dataSources)) {
    if (!isRecord(candidate) || !isQuerySource(candidate.source)) {
      continue;
    }
    let fields = candidate.fields as Record<string, QueryDataSourceFieldDefinition>;

    if (isGroupedQueryFields(candidate.fields)) {
      const grouped = candidate.fields;
      const expanded: Record<string, QueryFieldDefinition> = {};
      expandGroup('dimensions', 'dimension');
      expandGroup('measures', 'measure');
      candidate.fields = expanded;
      fields = expanded;

      function expandGroup(
        groupName: 'dimensions' | 'measures',
        role: QueryScalarFieldDefinition['role'],
      ): void {
        const group = grouped[groupName];
        if (!group) {
          return;
        }
        for (const [fieldId, definition] of Object.entries(group)) {
          const path =
            `/dataSources/${escapePointer(sourceId)}/fields/` +
            `${groupName}/${escapePointer(fieldId)}`;
          if (Object.hasOwn(expanded, fieldId)) {
            errors.push(schemaError(path, `页面字段重复声明:${fieldId}`));
            continue;
          }
          if (definition.label === fieldId) {
            errors.push(schemaError(`${path}/label`, `label 与字段 id 相同，应省略:${fieldId}`));
          }
          setOwnEntry(
            expanded,
            fieldId,
            definition.type === 'money'
              ? { ...definition, role: 'measure' }
              : { ...definition, role },
          );
        }
      }
    }

    const initial = candidate.source.initial;
    if (!isRecord(initial)) {
      continue;
    }
    const normalized = normalizeQueryRows(initial.rows, fields);
    if (normalized.ok) {
      initial.rows = normalized.rows;
      if (normalized.cellFallbacks) {
        setOwnEntry(initialFallbacks, sourceId, normalized.cellFallbacks);
      }
      if (normalized.warnings?.length) {
        setOwnEntry(initialWarnings, sourceId, normalized.warnings);
      }
    } else {
      errors.push(
        ...normalized.issues.map((issue): TypedError => queryRowIssueError(sourceId, issue)),
      );
    }
  }

  return { document, errors, initialFallbacks, initialWarnings };
}

function detailQueryRowIssueError(
  fieldPath: string,
  issue: Extract<
    QueryRowNormalizationIssue,
    {
      code:
        | 'DETAIL_LIST_TOO_LARGE'
        | 'DETAIL_ITEM_NOT_OBJECT'
        | 'MISSING_DETAIL_QUERY_FIELD'
        | 'DETAIL_UNDECLARED_FIELD'
        | 'DETAIL_MISSING_FIELD'
        | 'DETAIL_NULL_NOT_ALLOWED'
        | 'DETAIL_TYPE_MISMATCH';
    }
  >,
): TypedError {
  switch (issue.code) {
    case 'DETAIL_LIST_TOO_LARGE':
      return fieldContractError(
        fieldPath,
        `DQE 嵌套明细字段 ${issue.queryField} 最多允许 ${issue.maximum} 项，实际 ${issue.actualLength} 项`,
      );
    case 'DETAIL_ITEM_NOT_OBJECT':
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}`,
        `DQE 嵌套明细字段 ${issue.queryField} 的第 ${issue.itemIndex + 1} 项必须是对象`,
      );
    case 'MISSING_DETAIL_QUERY_FIELD':
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(issue.itemQueryField)}`,
        `DQE 嵌套明细项缺少映射字段:${issue.itemQueryField}`,
      );
    case 'DETAIL_UNDECLARED_FIELD': {
      const itemField = issue.itemQueryField ?? issue.itemFieldId;
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(itemField)}`,
        `DQE 嵌套明细项包含未声明字段:${itemField}`,
      );
    }
    case 'DETAIL_MISSING_FIELD': {
      const itemField = issue.itemQueryField ?? issue.itemFieldId;
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(itemField)}`,
        `DQE 嵌套明细项缺少字段:${itemField}`,
      );
    }
    case 'DETAIL_NULL_NOT_ALLOWED': {
      const itemField = issue.itemQueryField ?? issue.itemFieldId;
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(itemField)}`,
        `DQE 嵌套明细字段 ${itemField} 为 null，页面字段 ${issue.itemFieldId} 声明 nullable=false`,
      );
    }
    case 'DETAIL_TYPE_MISMATCH': {
      const itemField = issue.itemQueryField ?? issue.itemFieldId;
      return fieldContractError(
        `${fieldPath}/${issue.itemIndex}/${escapePointer(itemField)}`,
        `DQE 嵌套明细字段 ${itemField} 不符合页面字段 ${issue.itemFieldId} 的类型 ${issue.expectedType}`,
      );
    }
    default: {
      const exhaustive: never = issue;
      throw new Error(`未处理的明细归一化问题: ${String(exhaustive)}`);
    }
  }
}

function queryRowIssueError(sourceId: string, issue: QueryRowNormalizationIssue): TypedError {
  const rowsPath = `/dataSources/${escapePointer(sourceId)}/source/initial/rows`;
  if (issue.code === 'ROWS_NOT_ARRAY') {
    return fieldContractError(rowsPath, 'DQE 内嵌初始行必须是数组');
  }
  if (issue.code === 'ROW_NOT_OBJECT') {
    return fieldContractError(`${rowsPath}/${issue.rowIndex}`, 'DQE 内嵌初始行必须是对象');
  }
  const fieldPath = `${rowsPath}/${issue.rowIndex}/${escapePointer(issue.queryField)}`;
  switch (issue.code) {
    case 'MISSING_QUERY_FIELD':
      return fieldContractError(fieldPath, `DQE 内嵌初始行缺少映射字段:${issue.queryField}`);
    case 'NULL_NOT_ALLOWED':
      return fieldContractError(
        fieldPath,
        `DQE 字段 ${issue.queryField} 为 null，页面字段 ${issue.fieldId} 声明 nullable=false`,
      );
    case 'TYPE_MISMATCH':
      return fieldContractError(
        fieldPath,
        `DQE 字段 ${issue.queryField} 不符合页面字段 ${issue.fieldId} 的类型 ${issue.expectedType}`,
      );
    case 'SEMANTIC_HTML_TOO_LARGE':
      return fieldContractError(
        fieldPath,
        `DQE 语义 HTML 字段 ${issue.queryField} 最多允许 ${issue.maximum} 字符，实际 ${issue.actualLength} 字符`,
      );
    default:
      return detailQueryRowIssueError(fieldPath, issue);
  }
}

function isGroupedQueryFields(value: unknown): value is GroupedQueryFields {
  return (
    isRecord(value) && (Object.hasOwn(value, 'dimensions') || Object.hasOwn(value, 'measures'))
  );
}

function isQuerySource(value: unknown): value is { type: 'query'; initial?: unknown } {
  return isRecord(value) && value.type === 'query';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJsonTree(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(cloneJsonTree);
  }
  if (!isRecord(value)) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, child]): [string, unknown] => [key, cloneJsonTree(child)]),
  );
}

function schemaError(path: string, message: string): TypedError {
  return { type: 'SCHEMA_ERROR', path, message };
}

function fieldContractError(path: string, message: string): TypedError {
  return { type: 'FIELD_CONTRACT_ERROR', path, message };
}
