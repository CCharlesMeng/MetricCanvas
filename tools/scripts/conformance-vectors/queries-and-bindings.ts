import {
  arrayAt,
  componentProps,
  firstComponent,
  type InvariantDefinition,
  longString,
  queryAt,
  recordAt,
  recordsAt,
  recordsWithText,
  sourceAt,
  stringsAt,
} from './shared.ts';

export const queryAndBindingInvariants: InvariantDefinition[] = [
  {
    id: 'paged-join-auto-pagination',
    description: '6.118 records 自动选择主查询分页或完整关联，旧模式不变',
    valid: ['record-join-auto-page'],
    cases: [
      {
        case: 'auto-pagination-version',
        base: 'record-join-auto-page',
        expect: /由 6.118 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.117';
        },
      },
      {
        case: 'auto-pagination-needs-records',
        base: 'record-join-auto-page',
        expect: /自动分页目前只支持/,
        mutate: (d): void => {
          delete sourceAt(d, 'rejection-overview').records;
        },
      },
      {
        case: 'auto-pagination-batch-budget',
        base: 'record-join-auto-page',
        expect: /历史记录模式必须声明读取批次/,
        mutate: (d): void => {
          delete recordAt(sourceAt(d, 'rejection-overview'), 'records').batchSize;
        },
      },
    ],
  },
  {
    id: 'dimension-binding-operator',
    description: '6.114 普通和层级维度绑定支持 = 与 !=，默认保持历史行为',
    valid: ['dimension-binding-operator'],
    cases: [
      {
        case: 'dimension-operator-version',
        base: 'dimension-binding-operator',
        expect: /由 6.114 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.113';
        },
      },
      {
        case: 'dimension-operator-unknown',
        base: 'dimension-binding-operator',
        expect: /must/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'excluded'), 'filterBindings', 'area').operator = '<>';
        },
      },
    ],
  },
  {
    id: 'query-cell-display-evidence',
    description: '原文证据只对应真实失配的空标量单元格',
    valid: ['table-paged-fallback-page'],
    cases: [
      {
        case: 'display-evidence-version',
        base: 'table-paged-fallback-page',
        expect: /由 6.60 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.59';
        },
      },
      {
        case: 'display-evidence-valid-cell',
        base: 'table-paged-fallback-page',
        expect: /原文证据/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'office-overview'), 'initial', 'rows', 0)['bidding-amount'] = 100;
        },
      },
      {
        case: 'display-evidence-unknown-row',
        base: 'table-paged-fallback-page',
        expect: /原文证据/,
        mutate: (d): void => {
          const i = recordAt(sourceAt(d, 'office-overview'), 'initial');
          recordAt(i, 'cellFallbacks')['9'] = recordAt(i, 'cellFallbacks')['0'];
        },
      },
      {
        case: 'display-evidence-valid-number',
        base: 'table-paged-fallback-page',
        expect: /原文证据/,
        mutate: (d): void => {
          recordAt(
            sourceAt(d, 'office-overview'),
            'initial',
            'cellFallbacks',
            '0',
            'bidding-amount',
          ).raw = '123';
        },
      },
    ],
  },
  {
    id: 'query-dimension-measures',
    description: '6.56 DQE output_dims 中的现成数值显式作为页面度量，不改变查询与行粒度',
    valid: ['stored-count-measures'],
    cases: [
      {
        case: 'dimension-measure-version',
        base: 'stored-count-measures',
        expect: /由 6.56 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.55';
        },
      },
      {
        case: 'dimension-measure-legacy',
        base: 'stored-count-measures',
        expect: /由 6.56 引入/,
        mutate: (document): void => {
          document.schemaVersion = '5.4';
        },
      },
      {
        case: 'dimension-measure-time-qualified-version',
        base: 'stored-count-measures',
        expect: /由 6.56 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.55';
          delete sourceAt(document, 'counts').initial;
          recordAt(document, 'dataSources', 'counts', 'fields', 'projects').queryField =
            '存量项目数量(month)';
          const item = recordAt(queryAt(document, 'counts'), 'body', 'dsl_list', 0);
          item.output_dims = stringsAt(item, 'output_dims').filter(
            (name): boolean => name !== '存量已完成数量',
          );
          item.output_metrics = ['存量已完成数量'];
          recordAt(item, 'filter').time = { period: 'month', start: '2026-10', end: '2026-10' };
        },
      },
      {
        case: 'dimension-measure-nonnumeric',
        base: 'stored-count-measures',
        expect: /DQE 维度 存量项目数量 的 role 必须为 dimension/,
        mutate: (document): void => {
          delete sourceAt(document, 'counts').initial;
          recordAt(document, 'dataSources', 'counts', 'fields', 'projects').type = 'string';
        },
      },
      {
        case: 'dimension-number-not-series',
        base: 'stored-count-measures',
        expect: /字段 regionId 的 role 为 dimension，此处要求 measure/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'series', 0).field = 'regionId';
        },
      },
      {
        case: 'dimension-measure-not-collapsible',
        base: 'stored-count-measures',
        expect: /collapsible/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'counts', 'fields').kind = {
            type: 'string',
            role: 'dimension',
          };
          recordAt(document, 'dataSources', 'counts').compute = [
            {
              op: 'grandTotal',
              measures: ['projects'],
              rowKind: { field: 'kind', value: 'total' },
              label: { field: 'region', value: '合计' },
            },
          ];
        },
      },
    ],
  },
  {
    id: 'dqe-object-query',
    description: '6.55 对象输出、显式时间字段与原始行契约',
    valid: ['object-query-page'],
    cases: [
      {
        case: 'object-version',
        base: 'object-query-page',
        expect: /由 6.55 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.51';
        },
      },
      {
        case: 'object-type-missing',
        base: 'object-query-page',
        expect: /object_type/,
        mutate: (d): void => {
          delete recordAt(queryAt(d, 'approvals'), 'body', 'dsl_list', 0).object_type;
        },
      },
      {
        case: 'object-output-missing',
        base: 'object-query-page',
        expect: /output_fields/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'approvals'), 'body', 'dsl_list', 0).output_fields = [];
        },
      },
      {
        case: 'object-output-mixed',
        base: 'object-query-page',
        expect: /不得混用/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'approvals'), 'body', 'dsl_list', 0).output_dims = ['商务编号'];
        },
      },
      {
        case: 'object-time-field-missing',
        base: 'object-query-page',
        expect: /queryField/,
        mutate: (d): void => {
          delete recordAt(queryAt(d, 'approvals'), 'filterBindings', 'period').queryField;
        },
      },
      {
        case: 'object-time-format-missing',
        base: 'object-query-page',
        expect: /valueFormat/,
        mutate: (d): void => {
          delete recordAt(queryAt(d, 'approvals'), 'filterBindings', 'period').valueFormat;
        },
      },
    ],
  },
  {
    id: 'query-modes',
    description: '6.50 固定单选选择完整静态跨表查询，共享结果字段契约',
    valid: ['query-modes-page'],
    cases: [
      {
        case: 'query-modes-before-6.50',
        base: 'query-modes-page',
        expect: /由 6.50 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.49';
        },
      },
      {
        case: 'query-modes-missing-case',
        base: 'query-modes-page',
        expect: /穷尽/,
        mutate: (d): void => {
          delete recordAt(queryAt(d, 'amount-trend'), 'queryModes', 'cases').opportunities;
        },
      },
      {
        case: 'query-modes-mapping-version',
        base: 'query-modes-page',
        expect: /6.57/,
        mutate: (d): void => {
          d.schemaVersion = '6.56';
        },
      },
      {
        case: 'query-modes-mapping-missing',
        base: 'query-modes-page',
        expect: /fieldMappings缺少/,
        mutate: (d): void => {
          delete recordAt(
            queryAt(d, 'amount-trend'),
            'queryModes',
            'cases',
            'opportunities',
            'fieldMappings',
          ).amount;
        },
      },
      {
        case: 'query-modes-mapping-unknown',
        base: 'query-modes-page',
        expect: /fieldMappings必须引用/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'amount-trend'),
            'queryModes',
            'cases',
            'opportunities',
            'fieldMappings',
          ).unknown = '商机金额';
        },
      },
      {
        case: 'query-modes-native-alias-rejected',
        base: 'query-modes-page',
        expect: /不支持name\/alias/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'amount-trend'),
            'queryModes',
            'cases',
            'opportunities',
            'body',
            'dsl_list',
            0,
          ).output_metrics = [{ name: '商机金额', alias: '商机金额' }];
        },
      },
      {
        case: 'query-modes-output-mismatch',
        base: 'query-modes-page',
        expect: /queryField 映射|不在 DQE 输出/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'amount-trend'),
            'queryModes',
            'cases',
            'opportunities',
            'body',
            'dsl_list',
            0,
          ).output_metrics = ['other'];
        },
      },
      {
        case: 'query-modes-selector-missing',
        base: 'query-modes-page',
        expect: /固定单选/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'amount-trend'), 'queryModes').filterId = 'absent';
        },
      },
      {
        case: 'query-modes-root-body',
        base: 'query-modes-page',
        expect: /互斥/,
        mutate: (d): void => {
          const q = queryAt(d, 'amount-trend');
          q.body = recordAt(q, 'queryModes', 'cases', 'contracts').body;
        },
      },
    ],
  },
  {
    id: 'paged-union-composite-key',
    description: '6.72来源内有序非空组合行键，旧单字段声明保持',
    valid: ['paged-union-composite-key', 'paged-union-composite-branches'],
    cases: [
      {
        case: 'union-composite-before-version',
        base: 'paged-union-composite-key',
        expect: /由 6.72 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.71';
        },
      },
      {
        case: 'union-composite-repeated-field',
        base: 'paged-union-composite-key',
        expect: /组合行键字段不得重复/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').rowKeyFields = [
            'contract-approver',
            'contract-approver',
          ];
        },
      },
      {
        case: 'union-composite-nullable-field',
        base: 'paged-union-composite-key',
        expect: /来源内行键/,
        mutate: (d): void => {
          recordAt(d, 'dataSources', 'contract', 'fields', 'contract-office').nullable = true;
        },
      },
      {
        case: 'union-composite-unknown-field',
        base: 'paged-union-composite-key',
        expect: /来源内行键/,
        mutate: (d): void => {
          arrayAt(sourceAt(d, 'opinions'), 'members', 'contract', 'rowKeyFields')[1] = 'missing';
        },
      },
      {
        case: 'union-composite-measure-field',
        base: 'paged-union-composite-key',
        expect: /来源内行键/,
        mutate: (d): void => {
          arrayAt(sourceAt(d, 'opinions'), 'members', 'contract', 'rowKeyFields')[1] =
            'contract-decisionCount';
        },
      },
      {
        case: 'union-composite-empty-fields',
        base: 'paged-union-composite-key',
        expect: /minItems|fewer|match|至少/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').rowKeyFields = [];
        },
      },
      {
        case: 'union-composite-scalar-conflict',
        base: 'paged-union-composite-key',
        expect: /未定义字段|additional|match/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').rowKey = 'contract-localRowId';
        },
      },
    ],
  },
  {
    id: 'paged-union',
    description: '多来源逐行合并、显式字段投影与全局视图',
    valid: ['paged-union-page', 'paged-union-branches', 'paged-union-generated-key'],
    cases: [
      {
        case: 'union-uuid-old',
        base: 'paged-union-generated-key',
        expect: /由 6.73 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.72';
        },
      },
      {
        case: 'union-uuid-conflict',
        base: 'paged-union-generated-key',
        expect: /未定义字段|additional|match/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').rowKey = 'contract-localRowId';
        },
      },
      {
        case: 'union-initial-predicate-null',
        base: 'paged-union-branches',
        expect: /默认视图/,
        mutate: (d): void => {
          d.schemaVersion = '6.76';
          recordAt(sourceAt(d, 'opinions'), 'initial', 'view').predicates = [
            { field: 'approver', op: 'isNull' },
          ];
        },
      },
      {
        case: 'union-initial-predicate-date',
        base: 'paged-union-branches',
        expect: /默认视图/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'initial', 'view').predicates = [
            { field: 'approver', op: 'dateRange', from: '2026-01-01', to: '2026-02-01' },
          ];
        },
      },
      {
        case: 'union-initial-predicate-numeric',
        base: 'paged-union-branches',
        expect: /默认视图/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'initial', 'view').predicates = [
            { field: 'decisionCount', op: 'gte', value: 1 },
            { field: 'decisionCount', op: 'lte', value: 2 },
          ];
        },
      },
      {
        case: 'union-initial-predicate-in',
        base: 'paged-union-branches',
        expect: /默认视图/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'initial', 'view').predicates = [
            { field: 'approver', op: 'in', values: ['甲', 1] },
          ];
        },
      },
      {
        case: 'union-before-6.61',
        base: 'paged-union-page',
        expect: /由 6.61 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.60';
        },
      },
      {
        case: 'union-missing-source',
        base: 'paged-union-page',
        expect: /普通查询源/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').source = 'missing';
        },
      },
      {
        case: 'union-missing-mapping',
        base: 'paged-union-page',
        expect: /显式声明/,
        mutate: (d): void => {
          delete recordAt(sourceAt(d, 'opinions'), 'members', 'contract', 'projection').approver;
        },
      },
      {
        case: 'union-incompatible-unit',
        base: 'paged-union-page',
        expect: /单位/,
        mutate: (d): void => {
          recordAt(d, 'dataSources', 'contract', 'fields', 'contract-decisionCount').unit = '万元';
        },
      },
      {
        case: 'union-null-required',
        base: 'paged-union-page',
        expect: /可空性/,
        mutate: (d): void => {
          recordAt(d, 'dataSources', 'opinions', 'fields', 'missingNote').nullable = false;
        },
      },
      {
        case: 'union-source-window',
        base: 'paged-union-page',
        expect: /业务分页窗口/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'contract'), 'body', 'dsl_list', 0, 'order').limit = 10;
        },
      },
      {
        case: 'union-invalid-key',
        base: 'paged-union-page',
        expect: /来源内行键/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'opinions'), 'members', 'contract').rowKey =
            'contract-decisionCount';
        },
      },
      {
        case: 'union-source-navigation-field',
        base: 'paged-union-page',
        expect: /来源导航/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'columns', 0, 'navigateBySource').field = 'missing';
        },
      },
    ],
  },
  {
    id: 'record-join-timeout-180',
    description: '6.117 放宽记录关联单批超时至180秒；旧版本保留120秒上限',
    valid: ['record-join-timeout-180-page'],
    cases: [
      {
        case: 'record-timeout-180-before-6.117',
        base: 'record-join-timeout-180-page',
        expect: /由 6.117 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.116';
        },
      },
      {
        case: 'record-timeout-over-180',
        base: 'record-join-timeout-180-page',
        expect: /180000|less|match/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'rejection-overview'), 'records').timeoutMs = 180001;
        },
      },
    ],
  },
  {
    id: 'paged-join',
    description: '6.22 组合表全局视图与普通查询定义引用；记录模式成员独立消费查询参数',
    valid: ['paged-join-page', 'table-number-range-page', 'record-join-query-params'],
    cases: [
      {
        case: 'paged-join-non-record-member-parameter',
        base: 'paged-join-page',
        expect: /每个成员必须显式消费全部组合查询参数/,
        mutate: (d): void => {
          d.params = {
            query: {
              dimensions: [{ id: 'approver-name', dim_name: '审批人姓名', required: false }],
            },
          };
          queryAt(d, 'office-meeting').paramBindings = {
            'approver-name': { target: 'dimension', queryField: '审批人姓名' },
          };
        },
      },
      {
        case: 'record-join-unknown-member-parameter',
        base: 'record-join-query-params',
        expect: /已声明的dimension参数/,
        mutate: (d): void => {
          recordAt(d, 'params', 'query').dimensions = recordsWithText(
            recordsAt(d, 'params', 'query', 'dimensions'),
            'id',
          ).filter((p: { id: string }): boolean => p.id !== 'approver-name');
        },
      },
      {
        case: 'table-number-range-before-6.22',
        base: 'table-number-range-page',
        expect: /由 6.22 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.21';
        },
      },
      {
        case: 'paged-join-initial-predicate-null',
        base: 'paged-join-page',
        expect: /默认视图/,
        mutate: (d): void => {
          d.schemaVersion = '6.76';
          sourceAt(d, 'office-overview').initial = {
            capturedAt: '2026-10-14T00:00:00Z',
            rows: [],
            totalCount: 0,
            view: {
              pageIndex: 0,
              pageSize: 3,
              sort: [{ field: 'bidding-amount', direction: 'desc' }],
              predicates: [{ field: 'rep-office-name', op: 'isNull' }],
            },
          };
        },
      },
      {
        case: 'paged-join-initial-predicate-in',
        base: 'paged-join-page',
        expect: /默认视图/,
        mutate: (d): void => {
          sourceAt(d, 'office-overview').initial = {
            capturedAt: '2026-10-14T00:00:00Z',
            rows: [],
            totalCount: 0,
            view: {
              pageIndex: 0,
              pageSize: 3,
              sort: [{ field: 'bidding-amount', direction: 'desc' }],
              predicates: [{ field: 'rep-office-name', op: 'in', values: ['上海', 1] }],
            },
          };
        },
      },
      {
        case: 'paged-join-initial-predicate-numeric',
        base: 'paged-join-page',
        expect: /默认视图/,
        mutate: (d): void => {
          sourceAt(d, 'office-overview').initial = {
            capturedAt: '2026-10-14T00:00:00Z',
            rows: [],
            totalCount: 0,
            view: {
              pageIndex: 0,
              pageSize: 3,
              sort: [{ field: 'bidding-amount', direction: 'desc' }],
              predicates: [
                { field: 'bidding-amount', op: 'gte', value: 1 },
                { field: 'bidding-amount', op: 'lte', value: 2 },
              ],
            },
          };
        },
      },
      {
        case: 'paged-join-initial-predicate-date',
        base: 'paged-join-page',
        expect: /默认视图/,
        mutate: (d): void => {
          sourceAt(d, 'office-overview').initial = {
            capturedAt: '2026-10-14T00:00:00Z',
            rows: [],
            totalCount: 0,
            view: {
              pageIndex: 0,
              pageSize: 3,
              sort: [{ field: 'bidding-amount', direction: 'desc' }],
              predicates: [
                { field: 'rep-office-name', op: 'dateRange', from: '2026-01-01', to: '2026-02-01' },
              ],
            },
          };
        },
      },
      {
        case: 'paged-join-before-6.22',
        base: 'paged-join-page',
        expect: /由 6.22 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.21';
        },
      },
      {
        case: 'paged-join-unknown-member',
        base: 'paged-join-page',
        expect: /普通查询源/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'office-overview'), 'members', 'meeting').source = 'missing';
        },
      },
      {
        case: 'paged-join-invalid-key',
        base: 'paged-join-page',
        expect: /成员键/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'office-overview'), 'members', 'meeting', 'key').field =
            'analysis-meeting-rate';
        },
      },
      {
        case: 'paged-join-invalid-projection',
        base: 'paged-join-page',
        expect: /原始字段/,
        mutate: (d): void => {
          recordAt(sourceAt(d, 'office-overview'), 'projection', 'bidding-amount').field =
            'missing';
        },
      },
      {
        case: 'paged-join-member-topn',
        base: 'paged-join-page',
        expect: /无业务窗口/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'office-meeting'), 'body', 'dsl_list', 0, 'order').limit = 3;
        },
      },
      {
        case: 'paged-join-shared-root',
        base: 'paged-join-page',
        expect: /独占/,
        mutate: (d): void => {
          const c = structuredClone(firstComponent(d, 0, 1));
          c.id = 'second-table';
          arrayAt(d, 'sections', 0, 'components').push(c);
        },
      },
      {
        case: 'paged-join-invalid-initial',
        base: 'paged-join-page',
        expect: /默认视图|完整第一页/,
        mutate: (d): void => {
          sourceAt(d, 'office-overview').initial = {
            capturedAt: '2026-10-14T00:00:00Z',
            rows: [],
            totalCount: 8,
            view: { pageIndex: 1, pageSize: 3, sort: [], predicates: [] },
          };
        },
      },
      {
        case: 'table-number-range-non-numeric',
        base: 'paged-join-page',
        expect: /数值范围|度量/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'columns', 1).filterable = {
            mode: 'numberRange',
          };
        },
      },
    ],
  },
  {
    id: 'grouped-query-fields-unique',
    description: '按角色分组的查询字段在维度组与度量组之间不得重名',
    valid: ['grouped-fields-page'],
    cases: [
      {
        case: 'grouped-field-duplicate',
        base: 'grouped-fields-page',
        expect: /页面字段重复声明:customer/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'grouped', 'fields', 'measures').customer = {
            queryField: 'customer_dup',
            type: 'number',
          };
        },
      },
    ],
  },
  {
    id: 'grouped-query-field-label-not-id',
    description: '分组查询字段的 label 与字段 id 相同时应省略',
    valid: ['grouped-fields-page'],
    cases: [
      {
        case: 'grouped-field-label-equals-id',
        base: 'grouped-fields-page',
        expect: /label 与字段 id 相同，应省略:customer/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'grouped', 'fields', 'dimensions', 'customer').label =
            'customer';
        },
      },
    ],
  },
  {
    id: 'query-initial-rows-normalize',
    description: 'DQE 内嵌初始行按 queryField 归一化，数值度量容错，维度和结构严格校验',
    valid: [
      'table-scalar-fallback-page',
      'filters-page',
      'compute-page',
      'grouped-fields-page',
      'map-page',
      'forecast-page',
      'query-numeric-tolerance',
      'query-missing-measures',
    ],
    cases: [
      {
        case: 'missing-measures-still-requires-dimension',
        base: 'query-missing-measures',
        expect: /DQE 内嵌初始行缺少映射字段:样例/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'samples'), 'initial', 'rows', 0)['样例'];
        },
      },
      {
        case: 'initial-row-missing-query-field',
        base: 'grouped-fields-page',
        expect: /DQE 内嵌初始行缺少映射字段:customer_name/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'grouped'), 'initial', 'rows', 0).customer_name;
        },
      },
      {
        case: 'initial-row-scalar-object',
        base: 'filters-page',
        expect: /DQE 字段 region 不符合页面字段 region 的类型 string/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'orders'), 'initial', 'rows', 0).region = {
            value: 'region',
          };
        },
      },
      {
        case: 'initial-row-scalar-array',
        base: 'filters-page',
        expect: /DQE 字段 region 不符合页面字段 region 的类型 string/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'orders'), 'initial', 'rows', 0).region = ['region'];
        },
      },
      {
        case: 'initial-row-date-object',
        base: 'filters-page',
        expect: /DQE 字段 stat_date 不符合页面字段 stat-date 的类型 date/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'orders'), 'initial', 'rows', 0).stat_date = {
            date: '2026-02-30',
          };
        },
      },
      {
        case: 'initial-row-semantic-html-too-large',
        base: 'compute-page',
        expect: /DQE 语义 HTML 字段 reason 最多允许 64000 字符/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0).reason =
            longString(64001);
        },
      },
      {
        case: 'initial-row-detail-missing-query-field',
        base: 'compute-page',
        expect: /DQE 嵌套明细项缺少映射字段:event_title/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0, 'events', 0)
            .event_title;
        },
      },
      {
        case: 'initial-row-detail-null-not-allowed',
        base: 'compute-page',
        expect: /DQE 嵌套明细字段 event_title 为 null，页面字段 title 声明 nullable=false/,
        mutate: (document): void => {
          recordAt(
            document,
            'dataSources',
            'customers',
            'fields',
            'events',
            'items',
            'fields',
            'title',
          ).nullable = false;
          recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0, 'events', 0).event_title =
            null;
        },
      },
      {
        case: 'initial-row-detail-type-mismatch',
        base: 'compute-page',
        expect: /DQE 嵌套明细字段 event_title 不符合页面字段 title 的类型 string/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0, 'events', 0).event_title =
            3;
        },
      },
    ],
  },
  {
    id: 'captured-at-valid',
    description: '内嵌初始行的 capturedAt 须为有效的 RFC 3339 日期时间',
    valid: ['filters-page', 'compute-page', 'grouped-fields-page', 'map-page', 'forecast-page'],
    cases: [
      {
        case: 'captured-at-invalid-month',
        base: 'filters-page',
        expect: /capturedAt 必须是有效的 RFC 3339 日期时间/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'orders'), 'initial').capturedAt = '2026-13-01T00:00:00Z';
        },
      },
    ],
  },
  {
    id: 'query-field-mapping',
    description: 'query 数据源字段与 DQE 输出字段之间的显式、唯一、角色相容映射',
    valid: [
      'query-dashboard',
      'mixed-page',
      'filters-page',
      'compute-page',
      'grouped-fields-page',
      'map-page',
      'forecast-page',
    ],
    cases: [
      {
        case: 'query-field-without-mapping',
        base: 'filters-page',
        expect: /既没有 queryField 映射，也不是计算阶段产出字段/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'orders', 'fields').extra = {
            type: 'number',
            role: 'measure',
          };
        },
      },
      {
        case: 'query-field-duplicate-mapping',
        base: 'filters-page',
        expect: /queryField region 已映射到页面字段 region/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'orders', 'fields', 'city').queryField = 'region';
        },
      },
      {
        case: 'query-field-not-output',
        base: 'query-dashboard',
        expect: /不在 DQE 输出字段中/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'sales', 'fields', 'gmv').queryField = 'unknown';
        },
      },
      {
        case: 'query-detail-item-duplicate-mapping',
        base: 'compute-page',
        expect: /嵌套明细 queryField event_title 已映射到页面字段 title/,
        mutate: (document): void => {
          recordAt(
            document,
            'dataSources',
            'customers',
            'fields',
            'events',
            'items',
            'fields',
            'desc',
          ).queryField = 'event_title';
        },
      },
      {
        case: 'query-dimension-role-mismatch',
        base: 'filters-page',
        expect: /DQE 维度 city 的 role 必须为 dimension/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'orders', 'fields', 'city').role = 'measure';
        },
      },
      {
        case: 'query-role-mismatch',
        base: 'query-dashboard',
        expect: /DQE 度量 gmv 的 role 必须为 measure/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'sales', 'fields', 'gmv').role = 'dimension';
        },
      },
      {
        case: 'query-output-unmapped',
        base: 'query-dashboard',
        expect: /DQE 输出字段 uv 缺少显式 queryField 映射/,
        mutate: (document): void => {
          arrayAt(queryAt(document, 'sales'), 'body', 'dsl_list', 0, 'output_metrics').push('uv');
        },
      },
    ],
  },
  {
    id: 'filter-binding',
    description:
      '筛选绑定引用已声明筛选器，time / dimension 目标类型匹配，层级绑定逐级声明谓词字段',
    valid: ['query-dashboard', 'filters-page', 'map-page', 'hierarchy-binding-page'],
    cases: [
      {
        case: 'level-query-fields-on-flat-filter',
        base: 'hierarchy-binding-page',
        expect: /levelQueryFields 只能绑定层级维度筛选器:area/,
        mutate: (document): void => {
          delete recordAt(document, 'filters', 0).hierarchy;
          delete recordAt(document, 'filters', 0).defaultLevel;
        },
      },
      {
        case: 'level-query-fields-missing-level',
        base: 'hierarchy-binding-page',
        expect: /层级 office 缺少谓词字段/,
        mutate: (document): void => {
          delete recordAt(queryAt(document, 'sales'), 'filterBindings', 'area', 'levelQueryFields')
            .office;
        },
      },
      {
        case: 'level-query-fields-undeclared-level',
        base: 'hierarchy-binding-page',
        expect: /筛选器 area 未声明层级:country/,
        mutate: (document): void => {
          recordAt(
            queryAt(document, 'sales'),
            'filterBindings',
            'area',
            'levelQueryFields',
          ).country = 'country_code';
        },
      },
      {
        case: 'hierarchy-filter-flat-query-field',
        base: 'map-page',
        expect: /层级维度筛选器必须用 levelQueryFields 逐级声明谓词字段:area/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'regions'), 'filterBindings').area = {
            target: 'dimension',
            queryField: 'code',
          };
        },
      },
      {
        case: 'time-point-target-not-time-point',
        base: 'non-dimension-bindings-page',
        expect: /timePoint 目标必须绑定 timePoint 筛选器:only-key/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'filterBindings')['only-key'] = {
            target: 'timePoint',
            queryField: 'stat_month',
          };
        },
      },
      {
        case: 'boolean-target-not-boolean',
        base: 'non-dimension-bindings-page',
        expect: /boolean 目标必须绑定 boolean 筛选器:amount-range/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'filterBindings')['amount-range'] = {
            target: 'boolean',
            queryField: 'is_key',
            whenTrue: ['true'],
          };
        },
      },
      {
        case: 'number-range-target-not-number-range',
        base: 'non-dimension-bindings-page',
        expect: /numberRange 目标必须绑定 numberRange 筛选器:only-key/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'filterBindings')['only-key'] = {
            target: 'numberRange',
            metric: 'amount',
          };
        },
      },
      {
        case: 'time-point-initial-param-not-times',
        base: 'non-dimension-bindings-page',
        expect: /时间点筛选初值必须引用必需的 times 参数/,
        mutate: (document): void => {
          document.params = { display: [{ id: 'report-month', type: 'string', value: '2026-07' }] };
        },
      },
      {
        case: 'time-point-initial-param-precision',
        base: 'non-dimension-bindings-page',
        expect: /时间点筛选初值的参数精度必须与筛选器一致/,
        mutate: (document): void => {
          Object.assign(recordAt(document, 'params', 'query', 'times', 0), {
            granularity: 'date',
            start: '2026-07-01',
            end: '2026-07-01',
          });
        },
      },
      {
        case: 'time-point-initial-param-range',
        base: 'non-dimension-bindings-page',
        expect: /时间点筛选初值要求参数是单点/,
        mutate: (document): void => {
          recordAt(document, 'params', 'query', 'times', 0).end = '2026-09';
        },
      },
      {
        case: 'time-point-initial-param-and-default',
        base: 'non-dimension-bindings-page',
        expect: /参数初始化与筛选default互斥/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0).default = '2026-07';
        },
      },
      {
        case: 'time-point-initial-param-without-query-target',
        base: 'non-dimension-bindings-page',
        expect: /参数初始化筛选必须具有匹配的显式查询目标/,
        mutate: (document): void => {
          delete recordAt(queryAt(document, 'sales'), 'filterBindings').month;
        },
      },
      {
        case: 'unknown-filter-binding',
        base: 'query-dashboard',
        expect: /筛选绑定引用了未知筛选器:unknown/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'filterBindings').unknown = {
            target: 'dimension',
            queryField: 'region',
          };
        },
      },
      {
        case: 'filter-binding-time-target-not-time-range',
        base: 'filters-page',
        expect: /time 目标必须绑定 timeRange 筛选器:city/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'orders'), 'filterBindings').city = {
            target: 'time',
          };
        },
      },
      {
        case: 'filter-binding-dimension-target-not-dimension',
        base: 'filters-page',
        expect: /dimension 目标必须绑定维度筛选器:period/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'orders'), 'filterBindings').period = {
            target: 'dimension',
            queryField: 'region',
          };
        },
      },
    ],
  },
];
