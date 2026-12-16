/** 页面数据行允许的标量值。 */
export type ScalarFieldValue = string | number | boolean | null;

/**
 * 嵌套明细字段的单条记录。首期只允许一层对象数组，
 * 对象属性仍是标量，不允许继续嵌套。
 */
export type DetailRecord = Record<string, ScalarFieldValue>;
export type DetailRecordList = DetailRecord[];
export const MAX_DETAIL_RECORDS = 100;
export const MAX_SEMANTIC_HTML_LENGTH = 64_000;

/** 页面数据行允许的字段值。 */
export type FieldValue = ScalarFieldValue | DetailRecordList;

export type StandardFieldType = 'string' | 'number' | 'boolean' | 'date' | 'datetime';
/** 历史标量类型别名；页面金额合同通过 ScalarFieldDefinition 联合表达。 */
export type FieldType = StandardFieldType;
export type ScalarFieldType = StandardFieldType | 'money';
export type FieldRole = 'dimension' | 'measure' | 'detail';

export const valueFormatPresets = [
  'text',
  'number',
  'number-0',
  'number-1',
  'number-signed',
  'number-1-signed',
  'number-2-signed',
  'number-3-signed',
  'number-4-signed',
  'number-5-signed',
  'number-grouped-signed',
  'number-2',
  'number-3',
  'number-4',
  'number-5',
  'number-grouped',
  'number-ungrouped',
  'number-0-ungrouped',
  'number-1-ungrouped',
  'number-2-ungrouped',
  'number-3-ungrouped',
  'number-4-ungrouped',
  'number-5-ungrouped',
  'number-ungrouped-signed',
  'number-1-ungrouped-signed',
  'number-2-ungrouped-signed',
  'number-3-ungrouped-signed',
  'number-4-ungrouped-signed',
  'number-5-ungrouped-signed',
  'compact-wan-0',
  'compact-wan-1',
  'compact-million-0',
  'compact-million-1',
  'compact-million-2',
  'compact-yi-1',
  'cny-adaptive',
  'usd-adaptive',
  'cny-adaptive-trimmed',
  'cny-adaptive-trimmed-no-yuan',
  'usd-adaptive-km',
  'count-adaptive',
  'resource-adaptive',
  'bytes-adaptive',
  'minutes-adaptive',
  'messages-adaptive',
  'billing-hours',
  'percent-adaptive',
  'percent-adaptive-signed',
  'percent-0',
  'percent-1',
  'percent-2',
  'percent-raw',
  'points-1-signed',
  'yoy-p-signed',
  'percent-2-signed',
  'date',
  'date-month-day',
  'period',
] as const;

export type ValueFormatPreset = (typeof valueFormatPresets)[number];
export interface TimeValueFormat {
  type: 'time';
  pattern: string;
}
export interface DictionaryValueFormat {
  type: 'dictionary';
  id: string;
}
export type ValueFormat = ValueFormatPreset | TimeValueFormat | DictionaryValueFormat;

export function isTimeValueFormat(format: ValueFormat | undefined): format is TimeValueFormat {
  return typeof format === 'object' && format !== null && format.type === 'time';
}

export function isDictionaryValueFormat(
  format: ValueFormat | undefined,
): format is DictionaryValueFormat {
  return typeof format === 'object' && format !== null && format.type === 'dictionary';
}

/** 金额格式的静态货币语义；展示、选择投影与校验共用。 */
export function moneyFormatCurrency(format: ValueFormat | undefined): 'CNY' | 'USD' | undefined {
  switch (format) {
    case 'cny-adaptive':
    case 'cny-adaptive-trimmed':
    case 'cny-adaptive-trimmed-no-yuan':
      return 'CNY';
    case 'usd-adaptive':
    case 'usd-adaptive-km':
      return 'USD';
    default:
      return undefined;
  }
}

export function moneyFormatMatchesCurrency(
  format: ValueFormat | undefined,
  currency: 'CNY' | 'USD',
): boolean {
  const expected = moneyFormatCurrency(format);
  return expected === undefined || expected === currency;
}

export function isValueFormatPreset(value: unknown): value is ValueFormatPreset {
  return typeof value === 'string' && (valueFormatPresets as readonly string[]).includes(value);
}

interface FieldMetadata {
  label?: string;
  unit?: string;
  /** 查询顶层标量的非空声明是数据预期，实际缺失告警；inline等场景严格验证。 */
  nullable?: boolean;
  /**
   * 该度量字段是否允许被折叠算子求和（ADR-0046）。缺席即不允许：
   * `groupSubtotal` / `grandTotal` 作用于未声明可折叠的字段是校验失败。
   */
  collapsible?: boolean;
  /** 外部指标定义服务识别的静态编码。 */
  metricCode?: string;
}

export interface StandardScalarFieldDefinition extends FieldMetadata {
  type: StandardFieldType;
  role: 'dimension' | 'measure';
  defaultFormat?: ValueFormatPreset | DictionaryValueFormat;
  currency?: never;
}

export interface MoneyFieldDefinition extends FieldMetadata {
  type: 'money';
  role: 'measure';
  defaultFormat?: ValueFormatPreset;
  currency: 'CNY' | 'USD';
}

export type ScalarFieldDefinition = StandardScalarFieldDefinition | MoneyFieldDefinition;

export interface RecordListFieldDefinition extends Pick<FieldMetadata, 'label' | 'nullable'> {
  type: 'recordList';
  role: 'detail';
  items: {
    fields: Record<string, ScalarFieldDefinition>;
  };
}

/**
 * DQE 返回的受控语义 HTML。值只承载结构、文本和约定语义类，
 * 具体样式与安全渲染由显式支持该类型的前端 Module 负责。
 */
export interface SemanticHtmlFieldDefinition extends Pick<FieldMetadata, 'label' | 'nullable'> {
  type: 'semanticHtml';
  role: 'detail';
}

/** 页面数据源输出的稳定结果字段契约。 */
export type FieldDefinition =
  | ScalarFieldDefinition
  | RecordListFieldDefinition
  | SemanticHtmlFieldDefinition;

export type QueryStandardScalarFieldDefinition = StandardScalarFieldDefinition & {
  queryField: string;
};

export type QueryMoneyFieldDefinition = MoneyFieldDefinition & {
  queryField: string;
};

export type QueryScalarFieldDefinition =
  | QueryStandardScalarFieldDefinition
  | QueryMoneyFieldDefinition;

export interface QueryRecordListFieldDefinition extends Omit<RecordListFieldDefinition, 'items'> {
  queryField: string;
  items: {
    fields: Record<string, QueryScalarFieldDefinition>;
  };
}

export interface QuerySemanticHtmlFieldDefinition extends SemanticHtmlFieldDefinition {
  queryField: string;
}

/** query 页面数据源字段到外部查询响应字段的显式映射。 */
export type QueryFieldDefinition =
  | QueryScalarFieldDefinition
  | QueryRecordListFieldDefinition
  | QuerySemanticHtmlFieldDefinition;

/**
 * query 页面数据源结果字段契约里的一个字段：映射外部响应的查询字段，
 * 或计算阶段产出字段。后者同样就地声明类型、角色、标签与可空性，
 * 区别只是不声明 `queryField`——它不来自外部响应（ADR-0046）。
 */
export type QueryDataSourceFieldDefinition = QueryFieldDefinition | FieldDefinition;

export function hasQueryFieldMapping(
  field: QueryDataSourceFieldDefinition,
): field is QueryFieldDefinition {
  return 'queryField' in field && typeof field.queryField === 'string';
}

/** 统一运行时向组件提供的字段契约，不包含外部查询字段名。 */
export type ResolvedFieldDefinition = FieldDefinition;

/** 字段引用。字符串简写始终引用 `main` 数据槽。 */
export type FieldReference = string | { data: string; field: string };

/** 组件字段绑定；对象省略 data 时固定引用 main，format 只控制当前视图。 */
export type StaticFieldBinding =
  | string
  | {
      data?: string;
      field: string;
      format?: ValueFormat;
      missingText?: string;
      match?: { field: string; equals: ScalarFieldValue };
    };

export type FieldBinding =
  | StaticFieldBinding
  | { byFilter: { filterId: string; cases: Record<string, StaticFieldBinding> } };
export type ResolvedStaticFieldBinding =
  | string
  | (Exclude<StaticFieldBinding, string> & { data: string });
function hasBindingData(
  binding: Exclude<StaticFieldBinding, string>,
): binding is Exclude<ResolvedStaticFieldBinding, string> {
  return binding.data !== undefined;
}
export function staticFieldBinding(binding: FieldBinding): ResolvedStaticFieldBinding {
  if (typeof binding === 'object' && 'byFilter' in binding) {
    throw new Error('字段选择必须先按已应用筛选投影');
  }
  if (typeof binding === 'string' || hasBindingData(binding)) {
    return binding;
  }
  return { ...binding, data: 'main' };
}
export function fieldBindingLeaves(binding: FieldBinding): ResolvedStaticFieldBinding[] {
  return (
    typeof binding === 'object' && 'byFilter' in binding
      ? Object.values(binding.byFilter.cases)
      : [binding]
  ).map(staticFieldBinding);
}

export function fieldSlot(binding: FieldBinding | FieldReference): string {
  const resolved = staticFieldBinding(binding);
  return typeof resolved === 'string' ? 'main' : resolved.data;
}

export type DataRow = Record<string, FieldValue>;

/**
 * 字段绑定/字段引用 → 页面字段 id:字符串简写与对象形式的统一解包。
 * 这是字段绑定契约的唯一解包实现,消费方不得自写同义函数。
 */
export function fieldName(binding: FieldBinding | FieldReference): string {
  const resolved = staticFieldBinding(binding);
  return typeof resolved === 'string' ? resolved : resolved.field;
}
