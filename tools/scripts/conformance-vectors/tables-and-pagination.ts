import {
  arrayAt,
  componentProps,
  firstComponent,
  type InvariantDefinition,
  queryAt,
  recordAt,
  sourceAt,
} from './shared.ts';

export const tableAndPaginationInvariants: InvariantDefinition[] = [
  {
    id: 'table-height',
    description: '表格屏幕外框可声明正整数像素高度',
    valid: ['table-fixed-height'],
    cases: [
      {
        case: 'table-height-version',
        base: 'table-fixed-height',
        expect: /由 6.142 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.141';
        },
      },
      {
        case: 'table-height-zero',
        base: 'table-fixed-height',
        expect: /height|>= 1|> 0|大于|范围/,
        mutate: (document): void => {
          componentProps(document).height = 0;
        },
      },
    ],
  },
  {
    id: 'table-expand',
    description: '6.137 顶层表格可选择展开至分区整行',
    valid: ['table-expand'],
    cases: [
      {
        case: 'table-expand-version',
        base: 'table-expand',
        expect: /由 6.137 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.136';
        },
      },
      {
        case: 'table-expand-type',
        base: 'table-expand',
        expect: /expand/,
        mutate: (document): void => {
          componentProps(document, 0, 2).expand = 'true';
        },
      },
    ],
  },
  {
    id: 'table-pinned-top',
    description: '独立完整查询置顶，明确字段及行域归属',
    valid: ['table-pinned-summary-page'],
    cases: [
      {
        case: 'pinned-top-version',
        base: 'table-pinned-summary-page',
        expect: /由 6.60 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.59';
        },
      },
      {
        case: 'pinned-top-main',
        base: 'table-pinned-summary-page',
        expect: /独立/,
        mutate: (d): void => {
          recordAt(firstComponent(d), 'data').china = 'regions';
        },
      },
      {
        case: 'pinned-top-window',
        base: 'table-pinned-summary-page',
        expect: /limit|offset/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'summary'), 'body', 'dsl_list', 0).order = {
            limit: 1,
          };
        },
      },
      {
        case: 'pinned-top-unknown-field',
        base: 'table-pinned-summary-page',
        expect: /有效字段/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'columns', 0, 'pinnedTop', 'field').field = 'unknown';
        },
      },
      {
        case: 'pinned-top-incomplete',
        base: 'table-pinned-summary-page',
        expect: /完整/,
        mutate: (d): void => {
          delete sourceAt(d, 'summary').resultScope;
        },
      },
    ],
  },
  {
    id: 'table-pinned-top-linked',
    description: '6.144 置顶汇总跟随表头筛选与 pagedUnion 按成员汇总聚合',
    valid: ['table-pinned-linked-page'],
    cases: [
      {
        case: 'pinned-top-linked-version',
        base: 'table-pinned-linked-page',
        expect: /6\.144 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.143';
        },
      },
      {
        case: 'pinned-top-by-member-non-union',
        base: 'table-pinned-summary-page',
        expect: /仅支持 pagedUnion 数据源/,
        mutate: (d): void => {
          d.schemaVersion = '6.144';
          componentProps(d).pinnedTop = { byMember: { a: 'china', b: 'china' } };
        },
      },
      {
        case: 'pinned-top-sum-requires-by-member',
        base: 'table-pinned-summary-page',
        expect: /需要表级 pinnedTop\.byMember/,
        mutate: (d): void => {
          d.schemaVersion = '6.144';
          recordAt(componentProps(d), 'columns', 1).pinnedTop = { sum: true };
        },
      },
      {
        case: 'pinned-top-by-member-field-disallowed',
        base: 'table-pinned-linked-page',
        expect: /仅支持 text、sum 或 ratio/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'columns', 2).pinnedTop = {
            field: { data: 'contract-summary', field: 'decisionCount' },
          };
        },
      },
    ],
  },
  {
    id: 'table-row-number',
    description: '6.48表格序号列不绑定数据字段且受版本约束',
    valid: ['table-row-number-page'],
    cases: [
      {
        case: 'row-number-before-6.48',
        base: 'table-row-number-page',
        expect: /由 6.48 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.47';
        },
      },
      {
        case: 'row-number-invalid-width',
        base: 'table-row-number-page',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'rowNumber').width = 0;
        },
      },
      {
        case: 'row-number-no-data-field',
        base: 'table-row-number-page',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'rowNumber').field = 'name';
        },
      },
    ],
  },
  {
    id: 'table-hierarchy-selection',
    description: '6.70显式归属定位、父行投影、私有选择及完整父子导出',
    valid: ['table-hierarchy-selection', 'table-hierarchy-lookup-param'],
    cases: [
      {
        case: 'hierarchy-old-version',
        base: 'table-hierarchy-selection',
        expect: /由 6.70 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.69';
        },
      },
      {
        case: 'hierarchy-parent-window',
        base: 'table-hierarchy-selection',
        expect: /父表要求完整/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'region-summary'), 'body', 'dsl_list', 0).order = {
            limit: 2,
            offset: 0,
          };
        },
      },
      {
        case: 'hierarchy-without-selection',
        base: 'table-hierarchy-selection',
        expect: /要求显式层级联动/,
        mutate: (d): void => {
          delete recordAt(componentProps(d), 'rowExpansion').selection;
        },
      },
      {
        case: 'hierarchy-export-fields',
        base: 'table-hierarchy-selection',
        expect: /父关联列/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'toolbar', 'export', 'rowExpansion').parentFields = [
            'unknown',
          ];
        },
      },
    ],
  },
  {
    id: 'table-row-expansion',
    description: '6.44单层子表格的作用域、只读及查询分页约束',
    valid: ['table-row-expansion-inline', 'table-row-expansion-query'],
    cases: [
      {
        case: 'row-expansion-before-6.44',
        base: 'table-row-expansion-inline',
        expect: /由 6.44 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.43';
        },
      },
      {
        case: 'row-expansion-missing-parent-key',
        base: 'table-row-expansion-inline',
        expect: /稳定的.*维度行键/,
        mutate: (d): void => {
          delete componentProps(d).rowKey;
        },
      },
      {
        case: 'row-expansion-query-local-page',
        base: 'table-row-expansion-query',
        expect: /mode:query/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'rowExpansion', 'table').pagination = {
            mode: 'local',
            pageSize: 10,
          };
        },
      },
      {
        case: 'row-expansion-unbound-parent',
        base: 'table-row-expansion-query',
        expect: /绑定.*全部输入/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'rowExpansion', 'data').bindings = {
            unknown: { source: 'row', field: 'customer-id' },
          };
        },
      },
    ],
  },
  {
    id: 'table-toolbar-search',
    description: '表格工具区由6.21引入，搜索显式引用文本标量字段',
    valid: ['table-toolbar-page'],
    cases: [
      {
        case: 'table-toolbar-before-6.21',
        base: 'table-toolbar-page',
        expect: /由 6.21 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.20';
        },
      },
      {
        case: 'table-search-nontext-field',
        base: 'table-toolbar-page',
        expect: /文本标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'toolbar', 'search').fields = ['value'];
        },
      },
      {
        case: 'table-search-duplicate-field',
        base: 'table-toolbar-page',
        expect: /不得重复|duplicate/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'toolbar', 'search').fields = ['name', 'name'];
        },
      },
    ],
  },
  {
    id: 'table-search-options',
    description: '6.42 静态搜索选项唯一、默认项有效且每项引用文本字段',
    valid: ['table-search-options-page'],
    cases: [
      {
        case: 'table-search-options-before-6.42',
        base: 'table-search-options-page',
        expect: /由 6.42 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.41';
        },
      },
      {
        case: 'table-search-options-duplicate',
        base: 'table-search-options-page',
        expect: /搜索选项值不得重复/,
        mutate: (d): void => {
          const options = arrayAt(componentProps(d), 'toolbar', 'search', 'options');
          recordAt(options, 1).value = recordAt(options, 0).value;
        },
      },
      {
        case: 'table-search-options-default-missing',
        base: 'table-search-options-page',
        expect: /默认搜索选项必须存在/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'toolbar', 'search').defaultValue = 'missing';
        },
      },
      {
        case: 'table-search-options-nontext',
        base: 'table-search-options-page',
        expect: /文本标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'toolbar', 'search', 'options', 1).field = 'amount';
        },
      },
      {
        case: 'table-search-options-unmapped',
        base: 'table-search-options-page',
        expect: /queryField 映射/,
        mutate: (d): void => {
          delete recordAt(d, 'dataSources', 'queried', 'fields', 'owner').queryField;
        },
      },
    ],
  },
  {
    id: 'table-row-key',
    description: '多数据槽表格必须声明各槽都有且类型一致的 dimension rowKey',
    valid: ['forecast-page'],
    cases: [
      {
        case: 'table-multi-slot-without-row-key',
        base: 'forecast-page',
        expect: /多数据槽表格必须声明 rowKey/,
        mutate: (document): void => {
          delete componentProps(document, 0, 3).rowKey;
        },
      },
      {
        case: 'table-row-key-missing-in-slot',
        base: 'forecast-page',
        expect: /数据槽 compare 的数据源 previous 缺少 rowKey 字段:yoy/,
        mutate: (document): void => {
          componentProps(document, 0, 3).rowKey = 'yoy';
        },
      },
      {
        case: 'table-row-key-not-dimension',
        base: 'forecast-page',
        expect: /rowKey 字段 gmv 的 role 必须为 dimension/,
        mutate: (document): void => {
          componentProps(document, 0, 3).rowKey = 'gmv';
        },
      },
      {
        case: 'table-row-key-type-inconsistent',
        base: 'forecast-page',
        expect: /rowKey 字段 key 的类型必须一致:string\/number/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'previous', 'fields', 'key').type = 'number';
          recordAt(sourceAt(document, 'previous'), 'rows', 0).key = 1;
        },
      },
    ],
  },
  {
    id: 'table-row-kind-field',
    description: '表格行类别字段必须存在且由该数据源的折叠算子写入',
    valid: ['compute-page'],
    cases: [
      {
        case: 'table-row-kind-field-unknown',
        base: 'compute-page',
        expect: /行类别字段 kind 不在数据源 targets 中/,
        mutate: (document): void => {
          componentProps(document).rowKindField = 'kind';
        },
      },
      {
        case: 'table-row-kind-field-not-written',
        base: 'compute-page',
        expect: /行类别字段 region 没有任何折叠算子写入/,
        mutate: (document): void => {
          componentProps(document).rowKindField = 'region';
        },
      },
    ],
  },
  {
    id: 'table-merge-by-column',
    description: 'mergeBy 必须是表格已声明的列字段',
    valid: ['compute-page'],
    cases: [
      {
        case: 'table-merge-by-not-column',
        base: 'compute-page',
        expect: /mergeBy 必须是表格已声明的列字段:row-kind/,
        mutate: (document): void => {
          componentProps(document).mergeBy = 'row-kind';
        },
      },
    ],
  },
  {
    id: 'table-selection-writes',
    description: '单元格选择只能写入已声明的 dimension 筛选器',
    valid: ['filters-page'],
    cases: [
      {
        case: 'table-selection-writes-unknown-filter',
        base: 'filters-page',
        expect: /写入了未声明的筛选器:country/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'columns', 0, 'selection', 'writes').country = {
            value: 'CN',
          };
        },
      },
      {
        case: 'table-selection-writes-non-dimension',
        base: 'filters-page',
        expect: /单元格选择只能写入 dimension 筛选器:keyword/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'columns', 0, 'selection', 'writes').keyword = {
            value: '华',
          };
        },
      },
    ],
  },
  {
    id: 'table-column-binding-unique',
    description: '表格列字段绑定不重复',
    valid: ['query-dashboard', 'filters-page', 'compute-page', 'forecast-page'],
    cases: [
      {
        case: 'table-duplicate-column-binding',
        base: 'query-dashboard',
        expect: /表格列字段绑定重复:main:region/,
        mutate: (document): void => {
          arrayAt(componentProps(document), 'columns').push({
            field: { data: 'main', field: 'region' },
          });
        },
      },
    ],
  },
  {
    id: 'table-filterable-dimension',
    description: '表头筛选只能声明在 dimension 列上',
    valid: ['filters-page'],
    cases: [
      {
        case: 'table-filterable-on-measure',
        base: 'filters-page',
        expect: /字段 orders 的 role 为 measure，此处要求 dimension/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'columns', 4).filterable = { mode: 'select' };
        },
      },
    ],
  },
  {
    id: 'pagination-local-inline',
    description: "pagination.mode='local' 只允许绑定 inline 或显式 complete 且无分页窗口的数据源",
    valid: ['composite-page'],
    cases: [
      {
        case: 'pagination-local-on-query',
        base: 'query-dashboard',
        expect:
          /pagination\.mode='local' 只允许绑定 inline 或显式 complete 且无分页窗口的数据源:sales/,
        mutate: (document): void => {
          componentProps(document).pagination = { mode: 'local', pageSize: 10 };
        },
      },
    ],
  },
  {
    id: 'pagination-query-source',
    description: "pagination.mode='query' 只允许绑定 query 数据源",
    valid: ['query-dashboard', 'filters-page'],
    cases: [
      {
        case: 'pagination-query-on-inline',
        base: 'composite-page',
        expect: /pagination\.mode='query' 只允许绑定 query 数据源:summary/,
        mutate: (document): void => {
          recordAt(componentProps(document, 1, 0), 'tabs', 1, 'components', 0, 'props').pagination =
            {
              mode: 'query',
            };
        },
      },
    ],
  },
  {
    id: 'pagination-query-order',
    description: '查询分页要求 DQE order.offset 为 0 且 limit 为正整数',
    valid: ['query-dashboard', 'filters-page'],
    cases: [
      {
        case: 'pagination-offset-not-zero',
        base: 'query-dashboard',
        expect: /查询分页要求 DQE order\.offset 为 0/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'body', 'dsl_list', 0, 'order').offset = 20;
        },
      },
      {
        case: 'pagination-limit-not-positive',
        base: 'query-dashboard',
        expect: /查询分页要求 DQE order\.limit 为正整数/,
        mutate: (document): void => {
          recordAt(queryAt(document, 'sales'), 'body', 'dsl_list', 0, 'order').limit = 0;
        },
      },
    ],
  },
  {
    id: 'pagination-initial-rows',
    description: '查询分页的内嵌初始行必须声明 totalCount 且是完整第一页',
    valid: ['filters-page'],
    cases: [
      {
        case: 'pagination-initial-without-total-count',
        base: 'filters-page',
        expect: /查询分页的内嵌初始行必须声明 totalCount/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'paged'), 'initial').totalCount;
        },
      },
      {
        case: 'pagination-initial-not-full-page',
        base: 'filters-page',
        expect: /查询分页的内嵌初始行必须是完整第一页/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'paged'), 'initial').totalCount = 3;
        },
      },
    ],
  },
  {
    id: 'pagination-exclusive-source',
    description: '查询分页表格必须独占页面数据源',
    valid: ['query-dashboard', 'filters-page'],
    cases: [
      {
        case: 'pagination-shared-source',
        base: 'query-dashboard',
        expect: /查询分页表格必须独占页面数据源 sales，当前引用 2 次/,
        mutate: (document): void => {
          arrayAt(document, 'sections', 0, 'components').push({
            id: 'sales-pie',
            type: 'pieChart',
            layout: { span: 6 },
            data: { main: 'sales' },
            props: { categoryField: 'region', valueField: 'gmv' },
          });
        },
      },
    ],
  },
];
