import {
  ALL_VALID,
  arrayAt,
  componentProps,
  firstComponent,
  type InvariantDefinition,
  queryAt,
  recordAt,
  recordsAt,
  sourceAt,
} from './shared.ts';

export const rowAndComputeInvariants: InvariantDefinition[] = [
  {
    id: 'inline-rows-contract',
    description: 'inline 数据行满足结果字段契约（字段集合、类型、nullable、明细约束）',
    valid: [
      'inline-report',
      'mixed-page',
      'compute-page',
      'params-page',
      'composite-page',
      'forecast-page',
    ],
    cases: [
      {
        case: 'inline-row-undeclared-field',
        base: 'inline-report',
        expect: /行包含未声明字段:extra/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'overview'), 'rows', 0).extra = 1;
        },
      },
      {
        case: 'inline-row-missing-field',
        base: 'forecast-page',
        expect: /行缺少字段:yoy/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'current'), 'rows', 0).yoy;
        },
      },
      {
        case: 'inline-row-null-not-allowed',
        base: 'compute-page',
        expect: /字段 region 声明 nullable=false,不允许为 null/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'targets'), 'rows', 0).region = null;
        },
      },
      {
        case: 'inline-row-type-mismatch',
        base: 'inline-report',
        expect: /字段 gmv 的值不符合类型 number/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'overview'), 'rows', 0).gmv = 'a lot';
        },
      },
      {
        case: 'inline-row-date-invalid',
        base: 'forecast-page',
        expect: /字段 day 的值不符合类型 date/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0).day = '2026-6-15';
        },
      },
      {
        case: 'inline-row-datetime-invalid',
        base: 'forecast-page',
        expect: /字段 at 的值不符合类型 datetime/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0).at = '2026-06-15 10:00';
        },
      },
      {
        case: 'inline-row-semantic-html-type',
        base: 'forecast-page',
        expect: /字段 body 的值不符合类型 semanticHtml/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0).body = 123;
        },
      },
      {
        case: 'inline-row-detail-undeclared-field',
        base: 'forecast-page',
        expect: /嵌套明细项包含未声明字段:extra/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0, 'items', 0).extra = 'x';
        },
      },
      {
        case: 'inline-row-detail-missing-field',
        base: 'forecast-page',
        expect: /嵌套明细项缺少字段:value/,
        mutate: (document): void => {
          delete recordAt(sourceAt(document, 'notes'), 'rows', 0, 'items', 0).value;
        },
      },
      {
        case: 'inline-row-detail-null-not-allowed',
        base: 'forecast-page',
        expect: /嵌套明细项字段 value 声明 nullable=false,不允许为 null/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0, 'items', 0).value = null;
        },
      },
      {
        case: 'inline-row-detail-type-mismatch',
        base: 'forecast-page',
        expect: /嵌套明细项字段 value 的值不符合类型 number/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0, 'items', 0).value = '3';
        },
      },
    ],
  },
  {
    id: 'detail-item-object',
    description: '嵌套明细的每一项必须是对象；inline 在结构层拒绝，查询原始初始行在归一化层拒绝',
    valid: ['compute-page', 'forecast-page'],
    cases: [
      {
        case: 'initial-row-detail-item-not-object',
        base: 'compute-page',
        expect: /必须是对象/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0).events = ['续约'];
        },
      },
      {
        case: 'inline-row-detail-item-not-object',
        base: 'forecast-page',
        expect: /must be object|必须是对象/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0).items = ['续约'];
        },
      },
    ],
  },
  {
    id: 'detail-list-max-items',
    description: '嵌套明细最多 100 项；inline 在结构层拒绝，查询原始初始行在归一化层拒绝',
    valid: ['compute-page', 'forecast-page'],
    cases: [
      {
        case: 'initial-row-detail-list-too-large',
        base: 'compute-page',
        expect: /最多允许 100 项/,
        mutate: (document): void => {
          const row = recordAt(sourceAt(document, 'customers'), 'initial', 'rows', 0);
          row.events = Array.from(
            { length: 101 },
            (_unused, index): { event_title: string; event_impact: number; event_desc: null } => ({
              event_title: `e${index}`,
              event_impact: index,
              event_desc: null,
            }),
          );
        },
      },
      {
        case: 'inline-row-detail-list-too-large',
        base: 'forecast-page',
        expect: /must NOT have more than 100 items|最多允许 100 项/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'notes'), 'rows', 0).items = Array.from(
            { length: 101 },
            (_unused, index): { name: string; value: number } => ({
              name: `n${index}`,
              value: index,
            }),
          );
        },
      },
    ],
  },
  {
    id: 'compute-scalar-join',
    description: '独立单行指标只允许6.83无键unique关联，依赖保持完整结果',
    valid: ['chart-global-benchmark'],
    cases: [
      {
        case: 'scalar-join-version',
        base: 'chart-global-benchmark',
        expect: /6.83/,
        mutate: (d): void => {
          d.schemaVersion = '6.82';
        },
      },
      {
        case: 'scalar-join-sum',
        base: 'chart-global-benchmark',
        expect: /仅允许 unique/,
        mutate: (d): void => {
          recordAt(d, 'dataSources', 'offices', 'compute', 0, 'values', 0).aggregate = 'sum';
        },
      },
      {
        case: 'scalar-join-window',
        base: 'chart-global-benchmark',
        expect: /完整行集/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'benchmark'), 'body', 'dsl_list', 0).order = { limit: 1 };
        },
      },
    ],
  },
  {
    id: 'compute-operator-inputs',
    description: '算子引用的字段已声明、角色相容、数值算子输入为数值类型',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-undeclared-field',
        base: 'compute-page',
        expect: /算子引用了未声明的字段:missing/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'compute', 0).numerator = 'missing';
        },
      },
      {
        case: 'compute-role-mismatch',
        base: 'compute-page',
        expect: /字段 region 的 role 为 dimension，此处要求 measure/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'compute', 0).numerator = 'region';
        },
      },
      {
        case: 'compute-non-numeric-input',
        base: 'compute-page',
        expect: /字段 flag 的类型 boolean 不能参与数值算子/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'fields').flag = {
            type: 'boolean',
            role: 'measure',
          };
          recordsAt(sourceAt(document, 'targets'), 'rows').forEach((row): void => {
            row.flag = true;
          });
          recordAt(document, 'dataSources', 'targets', 'compute', 1).minuend = 'flag';
        },
      },
    ],
  },
  {
    id: 'compute-operator-outputs',
    description: '算子产出字段已声明、不重名、不来自外部响应',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-duplicate-output',
        base: 'compute-page',
        expect: /算子产出字段重复:rate/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'compute', 1).output = 'rate';
        },
      },
      {
        case: 'compute-output-with-query-field',
        base: 'compute-page',
        expect: /算子产出字段 online 不来自外部响应，不得声明 queryField/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'pivoted', 'fields', 'online').queryField = 'online';
          recordAt(sourceAt(document, 'pivoted'), 'initial', 'rows', 0).online = 5;
        },
      },
    ],
  },
  {
    id: 'compute-folding-collapsible',
    description: '折叠算子只能作用于显式声明 collapsible 的度量字段',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-fold-non-collapsible',
        base: 'compute-page',
        expect: /折叠算子只能作用于显式声明 collapsible 的度量字段:actual/,
        mutate: (document): void => {
          delete recordAt(document, 'dataSources', 'targets', 'fields', 'actual').collapsible;
        },
      },
    ],
  },
  {
    id: 'compute-row-kind-field',
    description: '行类别字段必须是可空的 string 维度',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-row-kind-not-string',
        base: 'compute-page',
        expect: /行类别字段 row-kind 必须是 string 类型/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'fields', 'row-kind').type = 'number';
        },
      },
      {
        case: 'compute-row-kind-not-nullable',
        base: 'compute-page',
        expect: /行类别字段 row-kind 在明细行上没有取值，必须允许为空/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'targets', 'fields', 'row-kind').nullable = false;
        },
      },
    ],
  },
  {
    id: 'compute-pivot-categories-unique',
    description: '透视类别取值只能映射到一个目标列',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-pivot-duplicate-category',
        base: 'compute-page',
        expect: /类别取值已映射到其它目标列:线上/,
        mutate: (document): void => {
          arrayAt(
            document,
            'dataSources',
            'pivoted',
            'compute',
            0,
            'columns',
            1,
            'categories',
          ).push('线上');
        },
      },
    ],
  },
  {
    id: 'compute-output-not-in-rows',
    description: '算子产出字段不得出现在数据行中',
    valid: ['compute-page'],
    cases: [
      {
        case: 'compute-output-in-inline-rows',
        base: 'compute-page',
        expect: /算子产出字段 rate 不得出现在数据行中/,
        mutate: (document): void => {
          recordAt(sourceAt(document, 'targets'), 'rows', 0).rate = 1.2;
        },
      },
    ],
  },
  {
    id: 'data-slot-known-source',
    description: '组件数据槽只能引用已声明的页面数据源',
    valid: ALL_VALID,
    cases: [
      {
        case: 'data-slot-unknown-source',
        base: 'inline-report',
        expect: /数据槽 main 引用了未知数据源:nope/,
        mutate: (document): void => {
          recordAt(firstComponent(document, 0, 1), 'data').main = 'nope';
        },
      },
    ],
  },
  {
    id: 'field-binding-resolves',
    description: '字段绑定引用组件已声明的数据槽与数据源中存在的字段',
    valid: ALL_VALID,
    cases: [
      {
        case: 'field-binding-undeclared-slot',
        base: 'inline-report',
        expect: /字段绑定引用了组件未声明的数据槽:compare/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 1), 'rows', 0).valueField = {
            data: 'compare',
            field: 'gmv',
          };
        },
      },
      {
        case: 'unknown-component-field',
        base: 'query-dashboard',
        expect: /字段 unknown 不在数据槽 main 的数据源 sales 中/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'columns', 1).field = 'unknown';
        },
      },
    ],
  },
  {
    id: 'field-binding-role',
    description: '字段绑定的角色符合组件属性要求',
    valid: ALL_VALID,
    cases: [
      {
        case: 'field-binding-role-mismatch',
        base: 'mixed-page',
        expect: /字段 gmv 的 role 为 measure，此处要求 dimension/,
        mutate: (document): void => {
          componentProps(document, 0, 1).xField = { data: 'main', field: 'gmv' };
        },
      },
    ],
  },
  {
    id: 'detail-field-consumption',
    description: '嵌套明细字段只能由显式支持 detail 的组件属性消费',
    valid: ['compute-page', 'forecast-page'],
    cases: [
      {
        case: 'detail-field-in-generic-binding',
        base: 'forecast-page',
        expect: /嵌套明细字段 items 只能由显式支持 detail 的组件属性消费/,
        mutate: (document): void => {
          arrayAt(document, 'sections', 0, 'components').push({
            id: 'note-panel',
            type: 'keyValuePanel',
            layout: { span: 4 },
            data: { main: 'notes' },
            props: { items: [{ label: '明细', field: 'items' }] },
          });
        },
      },
      {
        case: 'record-list-in-table-column',
        base: 'compute-page',
        expect: /此组件属性只支持 semanticHtml 类型的 detail 字段:events/,
        mutate: (document): void => {
          firstComponent(document, 0, 1).data = { main: 'customers' };
          componentProps(document, 0, 1).columns = [{ field: 'name' }, { field: 'events' }];
        },
      },
    ],
  },
  {
    id: 'field-binding-match',
    description: '行匹配字段必须是 dimension，匹配值符合其类型',
    valid: ['composite-page'],
    cases: [
      {
        case: 'match-field-unknown',
        base: 'composite-page',
        expect: /字段 missing 不在数据槽 main 的数据源 summary 中/,
        mutate: (document): void => {
          recordAt(
            componentProps(document, 0, 1),
            'components',
            0,
            'props',
            'rows',
            0,
            'valueField',
            'match',
          ).field = 'missing';
        },
      },
      {
        case: 'match-field-not-dimension',
        base: 'composite-page',
        expect: /行匹配字段 share 的 role 必须为 dimension/,
        mutate: (document): void => {
          recordAt(
            componentProps(document, 0, 1),
            'components',
            0,
            'props',
            'rows',
            0,
            'valueField',
            'match',
          ).field = 'share';
        },
      },
      {
        case: 'match-value-type-mismatch',
        base: 'composite-page',
        expect: /匹配值不符合字段 channel 的类型 string/,
        mutate: (document): void => {
          recordAt(
            componentProps(document, 0, 1),
            'components',
            0,
            'props',
            'rows',
            0,
            'valueField',
            'match',
          ).equals = 1;
        },
      },
    ],
  },
];
