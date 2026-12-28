/**
 * Deterministic complex-table scaffold generator (`table.scaffold`).
 *
 * Emits a canonical `versionPolicy.current` PageDocument aligned across
 * `dataSources`, `filters`, `ordering`, `pagination`, `toolbar.search`,
 * and `sections` (with componentized `iocHeader` and zero deprecated keys).
 */
import { versionPolicy } from '../../../packages/page/src/index';
import {
  normalizePageCurrency,
  resolveMeasureMoneyCurrency,
  resolvePageCurrency,
  type PageCurrency,
} from './measure-semantics';

export type TableScaffoldKind =
  | 'multi-metric-paged-join'
  | 'multi-metric-record-join'
  | 'multi-object-paged-union'
  | 'pinned-summary';

export interface TableScaffoldColumn {
  field: string;
  title: string;
  queryField: string;
  type?: 'string' | 'number' | 'money';
  currency?: PageCurrency;
  role?: 'dimension' | 'measure';
  member?: 'main' | 'supplement';
  sortable?: boolean;
  filterable?: boolean;
  fixed?: 'left';
  width?: number;
}

export interface TableScaffoldIntent {
  kind: TableScaffoldKind;
  pageId: string;
  title: string;
  currency?: PageCurrency;
  mainObjectType?: string;
  supplementObjectType?: string;
  joinKey?: { field: string; queryField: string; label?: string };
  recordKey?: { field: string; queryField: string; label?: string };
  searchField?: string;
  defaultSortField?: string;
  pageSize?: number;
  columns?: TableScaffoldColumn[];
}

function buildIocHeader(title: string, filterIds: string[]): Record<string, unknown> {
  const props: Record<string, unknown> = {
    identity: { title },
    presentation: { layout: 'inline', density: 'normal', collapse: 'none' },
  };
  if (filterIds.length > 0) {
    props.filterIds = filterIds;
  }
  return { id: 'page-header', type: 'iocHeader', layout: { span: 12 }, props };
}

function buildPeriodFilter(): Record<string, unknown> {
  return {
    id: 'period',
    type: 'timeRange',
    display: 'period',
    precision: 'month',
    label: '统计期间',
    required: true,
    default: { mode: 'month' },
  };
}

function defaultJoinColumns(): TableScaffoldColumn[] {
  return [
    {
      field: 'item-code',
      title: '编号',
      queryField: '编号',
      sortable: true,
      fixed: 'left',
      width: 160,
      member: 'main',
    },
    {
      field: 'item-status',
      title: '状态',
      queryField: '状态',
      filterable: true,
      width: 120,
      member: 'main',
    },
    {
      field: 'owner-name',
      title: '责任人',
      queryField: '责任人',
      width: 120,
      member: 'supplement',
    },
  ];
}

function buildObjectQuerySource(
  objectType: string,
  fields: Record<string, Record<string, unknown>>,
  bindPeriod: boolean,
): Record<string, unknown> {
  const outputFields = [
    ...new Set(
      Object.values(fields)
        .map((item): string => (typeof item.queryField === 'string' ? item.queryField.trim() : ''))
        .filter((qf): boolean => qf.length > 0),
    ),
  ];
  const query: Record<string, unknown> = {
    language: 'dqe',
    body: {
      dsl_list: [
        {
          query_type: 'object',
          object_type: objectType,
          output_fields: outputFields,
          filter: { fields: [] },
          order: {},
        },
      ],
    },
  };
  if (bindPeriod) {
    query.filterBindings = {
      period: { target: 'time', queryField: '账期', valueFormat: 'datetime' },
    };
  }
  return { fields, source: { type: 'query', resultScope: 'complete', query } };
}

function resolveColumnTypeAndCurrency(
  col: TableScaffoldColumn,
  queryField: string,
  title: string,
  pageCurrency: PageCurrency,
): { type: 'string' | 'number' | 'money'; currency?: PageCurrency } {
  const explicitType =
    col.type === 'number' || col.type === 'money' || col.type === 'string' ? col.type : undefined;
  if (explicitType === 'string') {
    return { type: 'string' };
  }
  const inferred = resolveMeasureMoneyCurrency(queryField || title, pageCurrency, {
    type: explicitType === 'money' ? 'money' : undefined,
    currency: col.currency,
  });
  const useMoney =
    inferred !== undefined &&
    (explicitType === undefined || explicitType === 'money' || col.role === 'measure');
  if (useMoney) {
    return {
      type: 'money',
      currency: normalizePageCurrency(col.currency) ?? inferred ?? pageCurrency,
    };
  }
  return { type: explicitType ?? 'string' };
}

function resolveColumnRole(
  col: TableScaffoldColumn,
  type: 'string' | 'number' | 'money',
): 'dimension' | 'measure' {
  if (col.role === 'measure' || col.role === 'dimension') {
    return col.role;
  }
  return type === 'number' || type === 'money' ? 'measure' : 'dimension';
}

function normalizeScaffoldColumn(
  col: TableScaffoldColumn,
  idx: number,
  pageCurrency: PageCurrency,
): TableScaffoldColumn {
  const field =
    typeof col.field === 'string' && col.field.trim() ? col.field.trim() : `col-${idx + 1}`;
  const title = typeof col.title === 'string' && col.title.trim() ? col.title.trim() : field;
  const queryField =
    typeof col.queryField === 'string' && col.queryField.trim() ? col.queryField.trim() : title;
  const { type, currency } = resolveColumnTypeAndCurrency(col, queryField, title, pageCurrency);
  const role = resolveColumnRole(col, type);
  return { ...col, field, title, queryField, type, currency, role };
}

function buildFieldSpec(
  col: TableScaffoldColumn,
  includeQueryField: boolean,
  nullable = true,
): Record<string, unknown> {
  const spec: Record<string, unknown> = {
    type: col.type ?? 'string',
    role: col.role ?? 'dimension',
    label: col.title,
    nullable,
  };
  if (col.type === 'money') {
    spec.currency = col.currency ?? 'CNY';
  }
  if (includeQueryField) {
    spec.queryField = col.queryField;
  }
  return spec;
}

function buildTableColumn(
  col: TableScaffoldColumn,
  sortableAllowed: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    field: col.field,
    title: col.title,
    width: col.width ?? 140,
  };
  if (col.fixed) {
    out.fixed = col.fixed;
  }
  if (col.sortable && sortableAllowed.has(col.field)) {
    out.sortable = true;
  }
  if (col.filterable) {
    out.filterable = { mode: 'select' };
  }
  return out;
}

interface JoinAccumulator {
  mainFields: Record<string, Record<string, unknown>>;
  suppFields: Record<string, Record<string, unknown>>;
  joinedFields: Record<string, Record<string, unknown>>;
  projection: Record<string, { member: string; field: string }>;
  sortableAllowed: Set<string>;
}

function initJoinAccumulator(
  joinKey: { field: string; queryField: string; label?: string },
  recordKey: { field: string; queryField: string; label?: string },
  isRecords: boolean,
): JoinAccumulator {
  const keyLabel = joinKey.label ?? '业务ID';
  const recLabel = recordKey.label ?? '记录ID';
  const mainFields: Record<string, Record<string, unknown>> = {
    [joinKey.field]: {
      type: 'string',
      role: 'dimension',
      label: keyLabel,
      queryField: joinKey.queryField,
      nullable: false,
    },
  };
  const suppFields: Record<string, Record<string, unknown>> = {
    [joinKey.field]: {
      type: 'string',
      role: 'dimension',
      label: keyLabel,
      queryField: joinKey.queryField,
      nullable: false,
    },
  };
  const joinedFields: Record<string, Record<string, unknown>> = {
    [joinKey.field]: { type: 'string', role: 'dimension', label: keyLabel, nullable: false },
  };
  const projection: Record<string, { member: string; field: string }> = {
    [joinKey.field]: { member: 'main', field: joinKey.field },
  };
  if (isRecords) {
    mainFields[recordKey.field] = {
      type: 'string',
      role: 'dimension',
      label: recLabel,
      queryField: recordKey.queryField,
      nullable: false,
    };
    joinedFields[recordKey.field] = {
      type: 'string',
      role: 'dimension',
      label: recLabel,
      nullable: false,
    };
    projection[recordKey.field] = { member: 'main', field: recordKey.field };
  }
  return {
    mainFields,
    suppFields,
    joinedFields,
    projection,
    sortableAllowed: new Set<string>(),
  };
}

function populateJoinColumns(
  cols: TableScaffoldColumn[],
  acc: JoinAccumulator,
  isRecords: boolean,
  nonNullKeyFields: ReadonlySet<string>,
): void {
  for (const col of cols) {
    const member = col.member ?? 'main';
    const isKeyCol = nonNullKeyFields.has(col.field);
    if (!isKeyCol) {
      const target = member === 'main' ? acc.mainFields : acc.suppFields;
      target[col.field] = buildFieldSpec(col, true);
      acc.joinedFields[col.field] = buildFieldSpec(col, false);
      acc.projection[col.field] = { member, field: col.field };
    }
    if (col.sortable && (!isRecords || member === 'main')) {
      acc.sortableAllowed.add(col.field);
    }
  }
}

function buildJoinedSourceSpec(
  rowKey: string,
  joinKey: { field: string; queryField: string },
  {
    acc,
    defaultSort,
    pageSize,
    isRecords,
  }: { acc: JoinAccumulator; defaultSort: string; pageSize: number; isRecords: boolean },
): Record<string, unknown> {
  const supplementMember: Record<string, unknown> = {
    source: 'supplement-source',
    key: { field: joinKey.field, queryField: joinKey.queryField },
    canSelectPage: !isRecords,
  };
  if (isRecords) {
    supplementMember.notApplicableFilters = ['period'];
  }
  const spec: Record<string, unknown> = {
    type: 'pagedJoin',
    rowKey,
    domainMember: 'main',
    members: {
      main: {
        source: 'main-source',
        key: { field: joinKey.field, queryField: joinKey.queryField },
        canSelectPage: true,
      },
      supplement: supplementMember,
    },
    projection: acc.projection,
    ordering: {
      default: [{ field: defaultSort, direction: 'desc' }],
      sortableFields: [...acc.sortableAllowed],
      nulls: 'last',
    },
    pagination: { mode: 'query', pageSize, batchSize: pageSize },
    onMissing: 'null',
  };
  if (isRecords) {
    spec.records = { maxBytes: 67108864, timeoutMs: 60000 };
  }
  return spec;
}

function scaffoldPagedJoin(
  intent: TableScaffoldIntent,
  isRecords: boolean,
): Record<string, unknown> {
  const pageCurrency = resolvePageCurrency(intent.currency);
  const rawCols =
    intent.columns != null && intent.columns.length > 0 ? intent.columns : defaultJoinColumns();
  const cols = rawCols.map((col, idx): TableScaffoldColumn =>
    normalizeScaffoldColumn(col, idx, pageCurrency),
  );
  const joinKey = intent.joinKey ?? { field: 'biz-id', queryField: '业务ID', label: '业务ID' };
  const recordKey = intent.recordKey ?? {
    field: 'record-id',
    queryField: '记录ID',
    label: '记录ID',
  };
  const rowKey = isRecords ? recordKey.field : joinKey.field;

  const acc = initJoinAccumulator(joinKey, recordKey, isRecords);
  const nonNullKeys = new Set<string>(
    isRecords ? [joinKey.field, recordKey.field] : [joinKey.field],
  );
  populateJoinColumns(cols, acc, isRecords, nonNullKeys);

  const defaultSort =
    intent.defaultSortField && acc.sortableAllowed.has(intent.defaultSortField)
      ? intent.defaultSortField
      : ([...acc.sortableAllowed][0] ?? cols[0].field);
  acc.sortableAllowed.add(defaultSort);

  const searchField = intent.searchField ?? cols[0].field;
  const pageSize = intent.pageSize ?? 10;
  const joinedSource = buildJoinedSourceSpec(rowKey, joinKey, {
    acc,
    defaultSort,
    pageSize,
    isRecords,
  });

  return {
    schemaVersion: versionPolicy.current,
    id: intent.pageId,
    layout: 'dashboard',
    meta: { title: intent.title },
    filters: [buildPeriodFilter()],
    dataSources: {
      'main-source': buildObjectQuerySource(
        intent.mainObjectType ?? 'Main-Object',
        acc.mainFields,
        true,
      ),
      'supplement-source': buildObjectQuerySource(
        intent.supplementObjectType ?? 'Supplement-Object',
        acc.suppFields,
        !isRecords,
      ),
      'joined-source': { fields: acc.joinedFields, source: joinedSource },
    },
    sections: [
      {
        id: 'main',
        components: [
          buildIocHeader(intent.title, ['period']),
          {
            id: 'main-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'joined-source' },
            props: {
              rowKey,
              fit: 'content',
              pagination: { mode: 'query' },
              rowNumber: { title: '序号', width: 60, fixed: 'left' },
              columns: cols.map((col): Record<string, unknown> =>
                buildTableColumn(col, acc.sortableAllowed),
              ),
              toolbar: {
                search: { fields: [searchField], placeholder: '输入关键词搜索' },
                export: { format: 'xlsx' },
              },
            },
          },
        ],
      },
    ],
  };
}

function unionQuerySource(prefix: 'a' | 'b'): Record<string, unknown> {
  return {
    fields: {
      [`${prefix}-id`]: {
        type: 'string',
        role: 'dimension',
        queryField: `${prefix}_row_id`,
        label: '行ID',
        nullable: false,
      },
      [`${prefix}-name`]: {
        type: 'string',
        role: 'dimension',
        queryField: `${prefix}_name`,
        label: '名称',
        nullable: false,
      },
      [`${prefix}-metric`]: {
        type: 'number',
        role: 'measure',
        queryField: `${prefix}_metric`,
        label: '指标',
        defaultFormat: 'number-grouped',
        nullable: false,
      },
    },
    source: {
      type: 'query',
      query: {
        language: 'dqe',
        body: {
          dsl_list: [
            {
              output_dims: [`${prefix}_row_id`, `${prefix}_name`],
              output_metrics: [`${prefix}_metric`],
              filter: { dims: [], metrics: [] },
              order: {},
            },
          ],
        },
      },
    },
  };
}

function unionResultSource(pageSize: number): Record<string, unknown> {
  return {
    fields: {
      rowKey: { type: 'string', role: 'dimension', label: '合并行键', nullable: false },
      memberId: { type: 'string', role: 'dimension', label: '来源', nullable: false },
      localRowId: { type: 'string', role: 'dimension', label: '来源行ID', nullable: false },
      itemName: { type: 'string', role: 'dimension', label: '名称', nullable: false },
      sourceType: { type: 'string', role: 'dimension', label: '业务类型', nullable: false },
      metricValue: {
        type: 'number',
        role: 'measure',
        label: '指标',
        defaultFormat: 'number-grouped',
        nullable: false,
      },
    },
    source: {
      type: 'pagedUnion',
      rowKey: 'rowKey',
      sourceField: 'memberId',
      members: {
        'source-a': {
          source: 'source-a',
          rowKey: 'a-id',
          projection: {
            localRowId: { field: 'a-id' },
            itemName: { field: 'a-name' },
            sourceType: { value: '来源A' },
            metricValue: { field: 'a-metric' },
          },
        },
        'source-b': {
          source: 'source-b',
          rowKey: 'b-id',
          projection: {
            localRowId: { field: 'b-id' },
            itemName: { field: 'b-name' },
            sourceType: { value: '来源B' },
            metricValue: { field: 'b-metric' },
          },
        },
      },
      ordering: {
        default: [{ field: 'metricValue', direction: 'desc' }],
        sortableFields: ['metricValue', 'itemName'],
        nulls: 'last',
      },
      pagination: { pageSize },
    },
  };
}

function scaffoldPagedUnion(intent: TableScaffoldIntent): Record<string, unknown> {
  const pageSize = intent.pageSize ?? 20;
  return {
    schemaVersion: versionPolicy.current,
    id: intent.pageId,
    layout: 'dashboard',
    meta: { title: intent.title },
    dataSources: {
      'source-a': unionQuerySource('a'),
      'source-b': unionQuerySource('b'),
      'union-source': unionResultSource(pageSize),
    },
    sections: [
      {
        id: 'main',
        components: [
          buildIocHeader(intent.title, []),
          {
            id: 'union-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'union-source' },
            props: {
              rowKey: 'rowKey',
              pagination: { mode: 'query' },
              rowNumber: { title: '序号', width: 60 },
              columns: [
                {
                  field: 'itemName',
                  title: '名称',
                  width: 160,
                  fixed: 'left',
                  sortable: true,
                },
                {
                  field: 'sourceType',
                  title: '业务类型',
                  width: 110,
                  filterable: { mode: 'select' },
                },
                {
                  field: 'metricValue',
                  title: '指标',
                  width: 140,
                  align: 'right',
                  sortable: true,
                },
              ],
              toolbar: {
                search: { fields: ['itemName'], placeholder: '输入名称搜索' },
                export: { format: 'xlsx' },
              },
            },
          },
        ],
      },
    ],
  };
}

function pinnedDataSources(pageSize: number, pageCurrency: PageCurrency): Record<string, unknown> {
  return {
    details: {
      fields: {
        'item-id': {
          queryField: 'item_code',
          type: 'string',
          role: 'dimension',
          label: '编码',
          nullable: false,
        },
        'item-name': {
          queryField: 'item_name',
          type: 'string',
          role: 'dimension',
          label: '名称',
          nullable: false,
        },
        amount: {
          queryField: 'amount',
          type: 'money',
          role: 'measure',
          currency: pageCurrency,
          label: '金额',
        },
      },
      source: {
        type: 'query',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['item_code', 'item_name'],
                output_metrics: ['amount'],
                filter: { time: { is_aggregate: true }, dims: [], metrics: [] },
                order: { offset: 0, limit: pageSize },
              },
            ],
          },
          filterBindings: { period: { target: 'time' } },
        },
      },
    },
    summary: {
      fields: {
        'scope-name': {
          queryField: 'scope_name',
          type: 'string',
          role: 'dimension',
          label: '汇总',
          nullable: false,
        },
        'summary-amount': {
          queryField: 'summary_amount',
          type: 'money',
          role: 'measure',
          currency: pageCurrency,
          label: '汇总金额',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['scope_name'],
                output_metrics: ['summary_amount'],
                filter: { time: { is_aggregate: true }, dims: [], metrics: [] },
                order: {},
              },
            ],
          },
          filterBindings: { period: { target: 'time' } },
        },
      },
    },
  };
}

function scaffoldPinnedSummary(intent: TableScaffoldIntent): Record<string, unknown> {
  const pageCurrency = resolvePageCurrency(intent.currency);
  const moneyFormat = pageCurrency === 'USD' ? 'usd-adaptive' : 'cny-adaptive';
  return {
    schemaVersion: versionPolicy.current,
    id: intent.pageId,
    layout: 'dashboard',
    meta: { title: intent.title },
    filters: [buildPeriodFilter()],
    dataSources: pinnedDataSources(intent.pageSize ?? 10, pageCurrency),
    sections: [
      {
        id: 'main',
        components: [
          buildIocHeader(intent.title, ['period']),
          {
            id: 'pinned-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'details', summary: 'summary' },
            props: {
              rowKey: 'item-id',
              rowNumber: { title: '序号', width: 60 },
              pinnedTop: { data: 'summary' },
              pagination: { mode: 'query' },
              toolbar: {
                search: {
                  options: [
                    { value: 'code', label: '编码', field: 'item-id', placeholder: '输入编码搜索' },
                  ],
                  defaultValue: 'code',
                },
                export: { format: 'xlsx' },
              },
              columns: [
                {
                  field: 'item-name',
                  title: '名称',
                  fixed: 'left',
                  pinnedTop: { field: { data: 'summary', field: 'scope-name' } },
                },
                {
                  field: { data: 'main', field: 'amount', format: moneyFormat },
                  title: '金额',
                  sortable: true,
                  pinnedTop: { field: { data: 'summary', field: 'summary-amount' } },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

export function scaffoldTablePage(intent: TableScaffoldIntent): Record<string, unknown> {
  if (intent.kind === 'multi-metric-paged-join') {
    return scaffoldPagedJoin(intent, false);
  }
  if (intent.kind === 'multi-metric-record-join') {
    return scaffoldPagedJoin(intent, true);
  }
  if (intent.kind === 'multi-object-paged-union') {
    return scaffoldPagedUnion(intent);
  }
  return scaffoldPinnedSummary(intent);
}
