import {
  arrayAt,
  componentProps,
  type Doc,
  type InvariantDefinition,
  queryAt,
  recordAt,
  recordsAt,
  sourceAt,
} from './shared.ts';

export const paramAndFormatInvariants: InvariantDefinition[] = [
  {
    id: 'conditional-presentation',
    description: '6.35共用展示条件、稳定目标和本地行边界',
    valid: [
      'page-visibility-region-linkage',
      'page-visibility-inputs',
      'page-visibility-report',
      'reference-conditions-page',
    ],
    cases: [
      {
        case: 'condition-before-6.35',
        base: 'page-visibility-region-linkage',
        expect: /由 6.35 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.34';
        },
      },
      {
        case: 'condition-row-outside-table',
        base: 'page-visibility-region-linkage',
        expect: /缺少行上下文/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).visibleWhen = { row: 'kind', op: 'eq', value: 'department' };
        },
      },
      {
        case: 'condition-level-set-unknown',
        base: 'page-visibility-region-linkage',
        expect: /未声明的层级/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).visibleWhen = {
            filter: 'organization',
            part: 'level',
            op: 'in',
            values: ['department', 'unknown'],
          };
        },
      },
      {
        case: 'condition-filter-unknown',
        base: 'page-visibility-region-linkage',
        expect: /不存在的来源/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).visibleWhen = {
            filter: 'unknown',
            part: 'value',
            op: 'eq',
            value: true,
          };
        },
      },
      {
        case: 'condition-mixed-literals',
        base: 'page-visibility-region-linkage',
        expect: /类型不匹配/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).visibleWhen = {
            filter: 'organization',
            part: 'values',
            op: 'containsAny',
            values: ['department', 1],
          };
        },
      },
      {
        case: 'condition-depth-limit',
        base: 'page-visibility-region-linkage',
        expect: /超过4层/,
        mutate: (d): void => {
          let rule = recordAt(d, 'sections', 1, 'visibleWhen');
          for (let i = 0; i < 5; i++) {
            rule = { not: rule };
          }
          recordAt(d, 'sections', 1).visibleWhen = rule;
        },
      },
      {
        case: 'condition-part-duplicate',
        base: 'page-visibility-region-linkage',
        expect: /片段id必须唯一/,
        mutate: (d): void => {
          const c = recordsAt(d, 'sections')
            .flatMap((section): Doc[] => recordsAt(section, 'components'))
            .find(
              (component): boolean =>
                component.type === 'text' && Boolean(recordAt(component, 'props').parts),
            );
          arrayAt(c, 'props', 'parts').push(structuredClone(recordAt(c, 'props', 'parts', 0)));
        },
      },
      {
        case: 'condition-row-key-required',
        base: 'page-visibility-region-linkage',
        expect: /稳定rowKey/,
        mutate: (d): void => {
          const c = recordsAt(d, 'sections')
            .flatMap((section): Doc[] => recordsAt(section, 'components'))
            .find((component): boolean => component.id === 'projected-table');
          delete recordAt(c, 'props').rowKey;
        },
      },
    ],
  },
  {
    id: 'adaptive-money-trimmed',
    description: '6.88 新金额格式与静态货币匹配，旧格式保持',
    valid: ['operation-money-formats'],
    cases: [
      {
        case: 'adaptive-money-before-6.88',
        base: 'operation-money-formats',
        expect: /由 6.88 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.87';
        },
      },
      {
        case: 'adaptive-money-default-currency',
        base: 'operation-money-formats',
        expect: /金额格式必须匹配静态货币/,
        mutate: (d): void => {
          recordAt(d, 'dataSources', 'cases', 'fields', 'cny-a').currency = 'USD';
        },
      },
      {
        case: 'adaptive-money-binding-currency',
        base: 'operation-money-formats',
        expect: /金额格式与静态货币不匹配/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 4), 'columns', 1, 'field').format = 'usd-adaptive-km';
        },
      },
      {
        case: 'adaptive-money-nondefault-currency',
        base: 'operation-money-formats',
        expect: /金额格式与静态货币不匹配/,
        mutate: (d): void => {
          recordAt(
            componentProps(d, 0, 1),
            'rows',
            0,
            'valueField',
            'byFilter',
            'cases',
            'USD',
          ).format = 'cny-adaptive-trimmed';
        },
      },
    ],
  },
  {
    id: 'currency-selection',
    description: '6.38金额范围和静态货币字段选择',
    valid: ['currency-selection-page'],
    cases: [
      {
        case: 'currency-before-6.38',
        base: 'currency-selection-page',
        expect: /由 6.38 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.37';
        },
      },
      {
        case: 'currency-case-missing',
        base: 'currency-selection-page',
        expect: /穷尽/,
        mutate: (d): void => {
          delete recordAt(componentProps(d, 0, 2), 'columns', 1, 'field', 'byFilter', 'cases').USD;
        },
      },
      {
        case: 'currency-metric-mismatch',
        base: 'currency-selection-page',
        expect: /匹配币种/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'main'), 'filterBindings', 'amount', 'metricByFilter', 'cases').USD =
            'ioc_amount_base_cny';
        },
      },
      {
        case: 'currency-negative-default',
        base: 'currency-selection-page',
        expect: /默认范围/,
        mutate: (d): void => {
          recordAt(d, 'filters', 2).default = { from: -1 };
        },
      },
      {
        case: 'currency-equal-default',
        base: 'currency-selection-page',
        expect: /默认范围/,
        mutate: (d): void => {
          recordAt(d, 'filters', 2).default = { from: 1, to: 1 };
        },
      },
      {
        case: 'currency-compute-mixed',
        base: 'currency-selection-page',
        expect: /混合静态货币/,
        mutate: (d): void => {
          arrayAt(d, 'dataSources', 'main', 'compute', 0, 'fields')[1] = 'fee-usd';
        },
      },
    ],
  },
  {
    id: 'text-value-composition',
    description: '6.23 文本片段组合；引用先校验，物化后只传递字符串',
    valid: ['text-composition-page'],
    cases: [
      {
        case: 'text-composition-before-6.23',
        base: 'text-composition-page',
        expect: /由 6.23 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.22';
        },
      },
      {
        case: 'text-composition-unknown-filter',
        base: 'text-composition-page',
        expect: /未声明的筛选器/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'title', 'parts', 0).filter = 'missing';
        },
      },
      {
        case: 'text-composition-unknown-param',
        base: 'text-composition-page',
        expect: /未声明的页面参数/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'title', 'parts', 2).param = 'missing';
        },
      },
      {
        case: 'text-composition-incompatible-format',
        base: 'text-composition-page',
        expect: /不相容/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'title', 'parts', 0).format = 'number-2';
        },
      },
      {
        case: 'text-composition-empty-result',
        base: 'text-composition-page',
        expect: /must NOT have fewer than 1 characters/,
        mutate: (d): void => {
          componentProps(d).title = { parts: [''] };
        },
      },
      {
        case: 'text-composition-optional-required-title',
        base: 'text-composition-page',
        expect: /必填|required/,
        mutate: (d): void => {
          recordAt(d, 'params', 'display', 0).required = false;
        },
      },
      {
        case: 'text-composition-empty',
        base: 'text-composition-page',
        expect: /minItems|至少|fewer|items|match|type/,
        mutate: (d): void => {
          componentProps(d).title = { parts: [] };
        },
      },
      {
        case: 'text-composition-nested',
        base: 'text-composition-page',
        expect: /type|match|additional|must/,
        mutate: (d): void => {
          componentProps(d).title = { parts: [{ parts: ['nested'] }] };
        },
      },
    ],
  },
  {
    id: 'number-ungrouped',
    description: '普通数值默认千分位，6.123起显式format关闭，支持绑定、默认、常量和文本引用',
    valid: ['number-default-grouping'],
    cases: [
      {
        case: 'number-ungrouped-before-6.123',
        base: 'number-default-grouping',
        expect: /由 6.123 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.122';
        },
      },
      {
        case: 'number-ungrouped-six-unsupported',
        base: 'inline-report',
        expect: /format/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').format = 'number-6-ungrouped';
        },
      },
    ],
  },
  {
    id: 'number-precision-five',
    description:
      '三至五位小数及带符号预设由6.107引入，整数预设由6.113引入，对象字段绑定省略data由6.116引入',
    valid: ['number-precision-five'],
    cases: [
      {
        case: 'number-precision-binding-before-6.107',
        base: 'inline-report',
        expect: /由 6.107 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.106';
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').format = 'number-3-signed';
          delete recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').data;
        },
      },
      {
        case: 'number-precision-default-before-6.107',
        base: 'inline-report',
        expect: /由 6.107 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.106';
          recordAt(d, 'dataSources', 'overview', 'fields', 'gmv').defaultFormat = 'number-4';
        },
      },
      {
        case: 'number-precision-param-before-6.107',
        base: 'inline-report',
        expect: /由 6.107 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.106';
          d.params = [{ id: 'target', type: 'number', required: true, default: 3 }];
          d.meta = { title: { param: 'target', format: 'number-5-signed' } };
        },
      },
      {
        case: 'number-precision-six-unsupported',
        base: 'inline-report',
        expect: /format/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').format = 'number-6-signed';
        },
      },
    ],
  },
  {
    id: 'signed-number-family-capability',
    description: '两位小数与千分位带符号数值格式由6.18引入',
    valid: ['signed-number-family-page'],
    cases: [
      {
        case: 'signed-number-two-decimal-before-6.18',
        base: 'inline-report',
        expect: /由 6.18 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.17';
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').format = 'number-2-signed';
        },
      },
      {
        case: 'signed-number-grouped-before-6.18',
        base: 'inline-report',
        expect: /由 6.18 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.17';
          recordAt(d, 'dataSources', 'overview', 'fields', 'gmv').defaultFormat =
            'number-grouped-signed';
        },
      },
      {
        case: 'signed-number-family-param-before-6.18',
        base: 'inline-report',
        expect: /由 6.18 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.17';
          d.params = [{ id: 'target', type: 'number', required: true, default: 3 }];
          d.meta = { title: { param: 'target', format: 'number-2-signed' } };
        },
      },
    ],
  },
  {
    id: 'signed-number-format-capability',
    description: '带符号普通数值格式由6.17引入',
    valid: ['signed-number-page'],
    cases: [
      {
        case: 'signed-number-binding-before-6.17',
        base: 'inline-report',
        expect: /由 6.17 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.16';
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'valueField').format = 'number-1-signed';
        },
      },
      {
        case: 'signed-number-default-before-6.17',
        base: 'inline-report',
        expect: /由 6.17 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.16';
          recordAt(d, 'dataSources', 'overview', 'fields', 'gmv').defaultFormat = 'number-signed';
        },
      },
      {
        case: 'signed-number-param-before-6.17',
        base: 'inline-report',
        expect: /由 6.17 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.16';
          d.params = [{ id: 'target', type: 'number', required: true, default: 3 }];
          d.meta = { title: { param: 'target', format: 'number-signed' } };
        },
      },
    ],
  },
  {
    id: 'explicit-color-local',
    description: '显式颜色只绑定数字且不与旧染色声明冲突',
    valid: ['explicit-presentation-page'],
    cases: [
      {
        case: 'color-rule-legacy-conflict',
        base: 'explicit-presentation-page',
        expect: /colorRule 不得/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'columns', 1).visual = 'signed';
        },
      },
      {
        case: 'color-rule-nonnumeric',
        base: 'explicit-presentation-page',
        expect: /colorRule 只支持/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'columns', 0).colorRule = {
            mode: 'fixed',
            color: 'red',
          };
        },
      },
      {
        case: 'color-rule-tone-conflict',
        base: 'explicit-presentation-page',
        expect: /colorRule 不得/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'rows', 0, 'changes', 0).tone = 'auto';
        },
      },
    ],
  },
  {
    id: 'presentation-capability',
    description: '颜色与图表标签声明由6.16引入',
    valid: ['explicit-presentation-page'],
    cases: [
      {
        case: 'presentation-before-6.16',
        base: 'explicit-presentation-page',
        expect: /由 6.16 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.15';
        },
      },
    ],
  },
  {
    id: 'filter-text-declared',
    description: '筛选文本必须引用已声明筛选器',
    valid: ['report-filter-text-page'],
    cases: [
      {
        case: 'filter-text-unknown',
        base: 'report-filter-text-page',
        expect: /文本取值引用了未声明的筛选器/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'asOf', 'value').filter = 'missing';
        },
      },
    ],
  },
  {
    id: 'filter-text-format-compatible',
    description: 'period 只接受时间输入，禁止数值日期格式混用',
    valid: ['report-filter-text-page'],
    cases: [
      {
        case: 'filter-text-format-mismatch',
        base: 'report-filter-text-page',
        expect: /格式 number-2 与筛选器/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'asOf', 'value').format = 'number-2';
        },
      },
    ],
  },
  {
    id: 'filter-text-capability',
    description: '筛选文本引用与 period 格式需要 6.15',
    valid: ['report-filter-text-page'],
    cases: [
      {
        case: 'filter-text-before-6.15',
        base: 'report-filter-text-page',
        expect: /由 6.15 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.14';
        },
      },
    ],
  },
  {
    id: 'page-param-id-unique',
    description: '页面参数 id 唯一',
    valid: ['params-page'],
    cases: [
      {
        case: 'duplicate-page-param-id',
        base: 'params-page',
        expect: /页面参数 id 重复:customer/,
        mutate: (document): void => {
          arrayAt(document, 'params').push({ id: 'customer', type: 'string', required: true });
        },
      },
    ],
  },
  {
    id: 'page-param-not-filter-name',
    description: '页面参数不得与筛选器同名',
    valid: ['params-page', 'filters-page'],
    cases: [
      {
        case: 'page-param-named-like-filter',
        base: 'params-page',
        expect: /页面参数与筛选器同名:customer/,
        mutate: (document): void => {
          document.filters = [{ id: 'customer', type: 'search' }];
        },
      },
    ],
  },
  {
    id: 'page-param-default-type',
    description: '页面参数默认值符合声明类型',
    valid: ['params-page'],
    cases: [
      {
        case: 'page-param-default-type-mismatch',
        base: 'params-page',
        expect: /默认值不符合参数类型 number/,
        mutate: (document): void => {
          recordAt(document, 'params', 1).default = '2026';
        },
      },
    ],
  },
  {
    id: 'text-value-param-declared',
    description: '文本取值只能引用已声明的页面参数',
    valid: ['params-page'],
    cases: [
      {
        case: 'text-value-unknown-param',
        base: 'params-page',
        expect: /引用了未声明的页面参数:missing/,
        mutate: (document): void => {
          componentProps(document, 0, 0).badge = { param: 'missing' };
        },
      },
    ],
  },
  {
    id: 'text-value-format-compatible',
    description: '文本取值引用的展示格式与参数类型相容',
    valid: ['params-page'],
    cases: [
      {
        case: 'text-value-format-mismatch',
        base: 'params-page',
        expect: /格式 date 与页面参数 year 的类型 number 不相容/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 0), 'tags', 0).format = 'date';
        },
      },
    ],
  },
  {
    id: 'page-param-consumed',
    description: '每个页面参数至少被一处文本取值消费',
    valid: ['params-page'],
    cases: [
      {
        case: 'page-param-unconsumed',
        base: 'params-page',
        expect: /页面参数 unused 没有任何消费者/,
        mutate: (document): void => {
          arrayAt(document, 'params').push({ id: 'unused', type: 'string', required: false });
        },
      },
    ],
  },
  {
    id: 'optional-param-not-in-required-text',
    description: '必填文本属性只能引用必需参数',
    valid: ['params-page'],
    cases: [
      {
        case: 'required-title-references-optional-param',
        base: 'params-page',
        expect: /可选页面参数缺失时引用处整体消失/,
        mutate: (document): void => {
          componentProps(document, 0, 0).title = { param: 'note' };
        },
      },
    ],
  },
  {
    id: 'dictionary-value-format',
    description:
      '6.145 标量 string/number 字段的 defaultFormat 与绑定 format 可引用集成应用注册的展示字典',
    valid: ['dictionary-format-page'],
    cases: [
      {
        case: 'dictionary-format-before-6-145',
        base: 'dictionary-format-page',
        expect: /6\.145 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.144';
        },
      },
      {
        case: 'dictionary-format-disallowed-field-type',
        base: 'dictionary-format-page',
        expect: /展示字典格式只支持 string 或 number 字段/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'inline-offices', 'fields', 'office').type = 'boolean';
          recordAt(sourceAt(document, 'inline-offices'), 'rows', 0).office = true;
        },
      },
    ],
  },
];
