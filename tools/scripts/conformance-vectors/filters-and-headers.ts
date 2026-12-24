import {
  arrayAt,
  componentProps,
  firstComponent,
  type InvariantDefinition,
  minorAheadOfCurrent,
  queryAt,
  recordAt,
  recordsAt,
  recordsWithText,
  stringsAt,
} from './shared.ts';

export const filterAndHeaderInvariants: InvariantDefinition[] = [
  {
    id: 'ioc-header-back-hidden',
    description: '6.111 显式 back:false 隐藏，省略同样隐藏；auto 仅为 true 的兼容写法',
    valid: ['ioc-back-hidden'],
    cases: [
      {
        case: 'ioc-back-hidden-version',
        base: 'ioc-back-hidden',
        expect: /由 6.111 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.109';
        },
      },
    ],
  },
  {
    id: 'ioc-header-auto-back',
    description: '6.96 的 auto 声明兼容读取，返回行为等同 true，不再要求来源',
    valid: ['ioc-auto-back-page', 'ioc-auto-back-legacy-root'],
    cases: [
      {
        case: 'ioc-auto-back-version',
        base: 'ioc-auto-back-page',
        expect: /由 6.96 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.95';
        },
      },
      {
        case: 'ioc-auto-back-legacy',
        base: 'ioc-auto-back-page',
        expect: /由 6.96 引入/,
        mutate: (d): void => {
          d.schemaVersion = '5.4';
        },
      },
      {
        case: 'ioc-auto-back-unknown',
        base: 'ioc-auto-back-page',
        expect: /must/,
        mutate: (d): void => {
          componentProps(d).back = 'history';
        },
      },
    ],
  },
  {
    id: 'finalization-name-list',
    description: '6.140 Dashboard 自然期间可用多个定稿名称选择定稿月',
    valid: ['finalization-default-time', 'finalization-default-time-detail'],
    cases: [
      {
        case: 'finalization-name-list-version',
        base: 'finalization-default-time',
        expect: /由 6.140 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.139';
        },
      },
      {
        case: 'finalization-name-list-empty',
        base: 'finalization-default-time',
        expect: /finalizationName/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0, 'default').finalizationName = [];
        },
      },
    ],
  },
  {
    id: 'ioc-header-filter-rows',
    description: '6.135 IOC 页头的筛选行只引用已认领的筛选且全行唯一',
    valid: ['ioc-header-filter-rows', 'business-result-metrics'],
    cases: [
      {
        case: 'ioc-filter-rows-version',
        base: 'ioc-header-filter-rows',
        expect: /由 6.135 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.134';
        },
      },
      {
        case: 'ioc-filter-rows-unclaimed',
        base: 'ioc-header-filter-rows',
        expect: /只能引用已由 IOC 页头认领/,
        mutate: (document): void => {
          arrayAt(componentProps(document), 'filterIds').pop();
        },
      },
      {
        case: 'ioc-filter-rows-duplicate',
        base: 'ioc-header-filter-rows',
        expect: /筛选行不能重复引用/,
        mutate: (document): void => {
          arrayAt(componentProps(document), 'filterRows', 1, 'filterIds').push('include-pending');
        },
      },
      {
        case: 'ioc-filter-rows-empty',
        base: 'ioc-header-filter-rows',
        expect: /fewer than 1 items/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'filterRows', 0).filterIds = [];
        },
      },
      {
        case: 'ioc-filter-rows-legacy-root',
        base: 'ioc-header-filter-rows',
        expect: /未定义字段 filterRows/,
        mutate: (document): void => {
          document.iocHeader = recordAt(
            arrayAt(document, 'sections').shift(),
            'components',
            0,
          ).props;
        },
      },
    ],
  },
  {
    id: 'ioc-header-currency-filter',
    description: 'IOC 页头内置币种切换控件（currencyFilter）及选项/默认值/防重声明校验',
    valid: ['ioc-header-currency-filter'],
    cases: [
      {
        case: 'ioc-currency-filter-root',
        base: 'ioc-header-currency-filter',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          d.iocHeader = { components: [arrayAt(componentProps(d), 'components')[1]] };
          arrayAt(d, 'sections', 0, 'components').shift();
        },
      },
      {
        case: 'ioc-currency-filter-version',
        base: 'ioc-header-currency-filter',
        expect: /由 6.153 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.152';
        },
      },
      {
        case: 'ioc-currency-filter-duplicate',
        base: 'ioc-header-currency-filter',
        expect: /不能再声明/,
        mutate: (d): void => {
          d.filters = [
            {
              id: 'currency',
              type: 'dimension',
              dimension: 'currency',
              display: 'tabs',
              options: [
                { value: 'CNY', label: '人民币' },
                { value: 'USD', label: '美元' },
              ],
              default: ['CNY'],
            },
          ];
        },
      },
      {
        case: 'ioc-currency-filter-invalid-options',
        base: 'ioc-header-currency-filter',
        expect: /有效币种选项/,
        mutate: (d): void => {
          const ctrl = arrayAt(componentProps(d), 'components')[1] as Record<string, unknown>;
          ctrl.props = {
            options: [
              { value: 'A', label: '甲' },
              { value: 'B', label: '乙' },
            ],
          };
        },
      },
      {
        case: 'ioc-currency-filter-invalid-default',
        base: 'ioc-header-currency-filter',
        expect: /必须命中可选币种/,
        mutate: (d): void => {
          const ctrl = arrayAt(componentProps(d), 'components')[1] as Record<string, unknown>;
          ctrl.props = { default: 'JPY' };
        },
      },
    ],
  },
  {
    id: 'ioc-header-standard-filters',
    description:
      'IOC 页头内置 periodFilter（mtime）与 keyOfficeFilter（key-national-only）标准控件及防重声明',
    valid: ['ioc-header-standard-filters'],
    cases: [
      {
        case: 'ioc-controls-root-period',
        base: 'ioc-header-standard-filters',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          d.iocHeader = { components: [arrayAt(componentProps(d), 'components')[1]] };
          arrayAt(d, 'sections', 0, 'components').shift();
        },
      },
      {
        case: 'ioc-controls-root-key-office',
        base: 'ioc-header-standard-filters',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          d.iocHeader = { components: [arrayAt(componentProps(d), 'components')[0]] };
          arrayAt(d, 'sections', 0, 'components').shift();
        },
      },
      {
        case: 'ioc-standard-filters-version',
        base: 'ioc-header-standard-filters',
        expect: /由 6.148 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.147';
        },
      },
      {
        case: 'ioc-standard-filters-duplicate-period',
        base: 'ioc-header-standard-filters',
        expect: /不能再声明/,
        mutate: (d): void => {
          d.filters = [
            { id: 'mtime', type: 'timeRange', display: 'period', default: { mode: 'month' } },
          ];
        },
      },
      {
        case: 'ioc-standard-filters-duplicate-key-office',
        base: 'ioc-header-standard-filters',
        expect: /不能再声明/,
        mutate: (d): void => {
          d.filters = [{ id: 'key-national-only', type: 'boolean', default: false }];
        },
      },
    ],
  },
  {
    id: 'ioc-header-controls',
    description: '页头显式组合控件，RegionFilter 唯一拥有标准 region，旧排列仍可读',
    valid: ['ioc-header-controls'],
    cases: [
      {
        case: 'ioc-controls-root-filter',
        base: 'ioc-header-controls',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          d.iocHeader = { components: [arrayAt(componentProps(d), 'components')[0]] };
          arrayAt(d, 'sections', 0, 'components').shift();
        },
      },
      {
        case: 'ioc-controls-root-region',
        base: 'ioc-header-controls',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          d.iocHeader = { components: [arrayAt(componentProps(d), 'components')[1]] };
          arrayAt(d, 'sections', 0, 'components').shift();
        },
      },
      {
        case: 'ioc-controls-version',
        base: 'ioc-header-controls',
        expect: /由 6.91 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.90';
        },
      },
      {
        case: 'ioc-controls-mixed',
        base: 'ioc-header-controls',
        expect: /不能同时声明/,
        mutate: (d): void => {
          componentProps(d).filterIds = ['stat-year'];
        },
      },
      {
        case: 'ioc-controls-duplicate-region',
        base: 'ioc-header-controls',
        expect: /不能再声明/,
        mutate: (d): void => {
          arrayAt(d, 'filters').push({ id: 'region', type: 'dimension', dimension: 'geo-pc-code' });
        },
      },
      {
        case: 'ioc-controls-unknown-filter',
        base: 'ioc-header-controls',
        expect: /只能认领静态可见/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'components', 0, 'props').filterId = 'missing';
        },
      },
      {
        case: 'ioc-controls-duplicate-id',
        base: 'ioc-header-controls',
        expect: /id 不能/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'components', 1).id = 'results';
        },
      },
      {
        case: 'ioc-controls-duplicate-claim',
        base: 'ioc-header-controls',
        expect: /重复认领/,
        mutate: (d): void => {
          arrayAt(componentProps(d), 'components').push({
            id: 'extra',
            type: 'regionFilter',
          });
        },
      },
    ],
  },
  {
    id: 'ioc-region-office-navigation',
    description: 'IOC Region 直接下钻自动携带代表处，其他输入复用普通导航',
    valid: [
      'ioc-office-drill-overview',
      'ioc-office-drill-detail',
      'ioc-office-navigation-page-param',
    ],
    cases: [
      {
        case: 'ioc-office-navigation-version',
        base: 'ioc-office-drill-overview',
        expect: /由 6.121 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.120';
        },
      },
      {
        case: 'ioc-office-navigation-reserved-key',
        base: 'ioc-office-drill-overview',
        expect: /由 Region 自动传递/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'components', 1, 'props', 'officeNavigate', 'query')[
            'rep-office'
          ] = {
            source: 'filter',
            id: 'region',
          };
        },
      },
      {
        case: 'ioc-office-navigation-no-row',
        base: 'ioc-office-drill-overview',
        expect: /当前行缺少/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'components', 1, 'props', 'officeNavigate', 'query').period =
            {
              source: 'row',
              field: 'region',
            };
        },
      },
      {
        case: 'ioc-office-navigation-legacy-root',
        base: 'ioc-office-navigation-page-param',
        expect: /必须声明在首 section/,
        mutate: (d): void => {
          const header = recordAt(arrayAt(d, 'sections', 0, 'components').shift(), 'props');
          Object.assign(recordAt(header, 'components', 0, 'props', 'officeNavigate', 'query'), {
            field: { source: 'row', field: 'region' },
            region: { source: 'filter', id: 'region' },
          });
          d.iocHeader = header;
        },
      },
    ],
  },
  {
    id: 'ioc-header-component',
    description: '首section首组件全宽、唯一且不混写旧根字段',
    valid: ['ioc-header-section-placement'],
    cases: [
      {
        case: 'ioc-component-detail',
        base: 'ioc-header-section-placement',
        expect: /首分区/,
        mutate: (d): void => {
          const header = structuredClone(firstComponent(d));
          header.id = 'detail-header';
          d.detailViews = [{ id: 'detail', mode: 'snapshot', components: [header] }];
        },
      },
      {
        case: 'ioc-component-position',
        base: 'ioc-header-section-placement',
        expect: /首分区/,
        mutate: (d): void => {
          arrayAt(d, 'sections', 0, 'components').reverse();
        },
      },
      {
        case: 'ioc-component-span',
        base: 'ioc-header-section-placement',
        expect: /span 为12/,
        mutate: (d): void => {
          recordAt(firstComponent(d), 'layout').span = 6;
        },
      },
      {
        case: 'ioc-component-mixed',
        base: 'ioc-header-section-placement',
        expect: /混写/,
        mutate: (d): void => {
          d.dashboardToolbar = 'hidden';
        },
      },
      {
        case: 'ioc-component-count',
        base: 'ioc-header-section-placement',
        expect: /最多/,
        mutate: (d): void => {
          arrayAt(d, 'sections', 1, 'components').push({
            ...firstComponent(d),
            id: 'extra-header',
          });
        },
      },
      {
        case: 'ioc-component-old-version',
        base: 'ioc-header-section-placement',
        expect: /由 6.81 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.80';
        },
      },
      {
        case: 'ioc-component-legacy-version',
        base: 'ioc-header-section-placement',
        expect: /由 6.81 引入/,
        mutate: (d): void => {
          d.schemaVersion = '5.4';
        },
      },
    ],
  },
  {
    id: 'boolean-filter-overrides',
    description: '布尔覆盖只引用维度并要求替代查询条件',
    valid: ['key-office-priority-demo', 'key-office-priority-target'],
    cases: [
      {
        case: 'boolean-override-version',
        base: 'key-office-priority-demo',
        expect: /由 6.84 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.83';
          recordAt(d, 'filters', 1).overridesFilters = ['region'];
        },
      },
      {
        case: 'boolean-override-missing-target',
        base: 'key-office-priority-demo',
        expect: /覆盖筛选必须引用/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).overridesFilters = ['missing'];
        },
      },
      {
        case: 'boolean-override-candidate-conflict',
        base: 'key-office-priority-demo',
        expect: /被覆盖筛选不能依赖/,
        mutate: (d): void => {
          arrayAt(d, 'filters').push({
            id: 'focus-only',
            type: 'boolean',
            overridesFilters: ['region'],
          });
          recordAt(d, 'filters', 0).candidateContext = {
            filterIds: ['focus-only'],
            reconcile: 'intersection',
          };
        },
      },
    ],
  },
  {
    id: 'ioc-region-default-url',
    description: 'IOC Header 默认保留地区部与代表处 URL 参数名，页面无需映射',
    valid: ['ioc-region-url-demo'],
    cases: [
      {
        case: 'ioc-region-url-reserved-key',
        base: 'ioc-region-url-demo',
        expect: /URL 参数名重复:rep-office/,
        mutate: (d): void => {
          arrayAt(d, 'filters').push({ id: 'rep-office', type: 'search', visible: false });
        },
      },
      {
        case: 'ioc-region-url-no-custom-map',
        base: 'ioc-region-url-demo',
        expect: /存在未定义字段 byLevel/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).urlParams = { byLevel: { office: 'rep-office' } };
        },
      },
    ],
  },
  {
    id: 'ioc-region-single-tree',
    description: 'IOC Region 仅允许 Header 单个可搜索单选组织树，普通维度不收紧',
    valid: ['key-office-filter-demo'],
    cases: [
      {
        case: 'ioc-region-flat',
        base: 'key-office-filter-demo',
        expect: /IOC Region 必须声明/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 0).hierarchy;
        },
      },
      {
        case: 'ioc-region-external-picker',
        base: 'key-office-filter-demo',
        expect: /IOC Region 不再允许/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).hierarchyPicker = 'tabs';
        },
      },
      {
        case: 'ioc-region-multiple',
        base: 'key-office-filter-demo',
        expect: /IOC Region 只允许单选/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0, 'selection').mode = 'multiple';
        },
      },
      {
        case: 'ioc-region-outside-header',
        base: 'key-office-filter-demo',
        expect: /IOC Region 必须由/,
        mutate: (d): void => {
          componentProps(d).filterIds = stringsAt(componentProps(d), 'filterIds').filter(
            (id): boolean => id !== 'region',
          );
        },
      },
    ],
  },
  {
    id: 'currency-range-presets',
    description: '6.46单位case内的币种预设保持单一金额状态',
    valid: ['ioc-header-currency'],
    cases: [
      {
        case: 'currency-presets-version',
        base: 'ioc-header-currency',
        expect: /由 6.46 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.45';
        },
      },
      {
        case: 'currency-presets-missing',
        base: 'ioc-header-currency',
        expect: /覆盖全部/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 1, 'units', 'cases', 'USD').presets;
        },
      },
      {
        case: 'currency-presets-shared',
        base: 'ioc-header-currency',
        expect: /不能与公共/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).presets = [{ id: 'all', label: '全部', range: {} }];
        },
      },
      {
        case: 'currency-presets-invalid',
        base: 'ioc-header-currency',
        expect: /不符合约束/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1, 'units', 'cases', 'USD', 'presets', 1).range = {
            from: 10,
            to: 10,
          };
        },
      },
    ],
  },
  {
    id: 'independent-filter-candidates',
    description: '6.46显式无依赖候选使用V2及局部门禁',
    valid: ['ioc-header-business', 'ioc-header-unconfigured'],
    cases: [
      {
        case: 'independent-candidates-version',
        base: 'ioc-header-business',
        expect: /由 6.46 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.45';
        },
      },
    ],
  },
  {
    id: 'required-multiple-selection',
    description: '6.46必选多选保持非空离散集合',
    valid: ['ioc-header-months'],
    cases: [
      {
        case: 'required-multiple-version',
        base: 'ioc-header-months',
        expect: /由 6.46 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.45';
        },
      },
      {
        case: 'required-multiple-empty',
        base: 'ioc-header-months',
        expect: /至少选择一个/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = [];
        },
      },
    ],
  },
  {
    id: 'unified-page-header',
    description: '6.41 唯一页头及自然年选择',
    valid: ['unified-year-header', 'unified-overflow-header'],
    cases: [
      {
        case: 'unified-header-version',
        base: 'unified-year-header',
        expect: /由 6.41 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.40';
        },
      },
      {
        case: 'unified-header-conflict',
        base: 'unified-year-header',
        expect: /显式关闭/,
        mutate: (d): void => {
          d.dashboardToolbar = 'visible';
        },
      },
      {
        case: 'period-modes-empty',
        base: 'unified-year-header',
        expect: /./,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).periodModes = [];
        },
      },
      {
        case: 'period-modes-duplicate',
        base: 'unified-year-header',
        expect: /不能重复/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).periodModes = ['year', 'year'];
        },
      },
      {
        case: 'period-modes-default',
        base: 'unified-year-header',
        expect: /默认期间模式必须/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = { mode: 'month' };
        },
      },
      {
        case: 'period-modes-plain-range',
        base: 'unified-year-header',
        expect: /display=period/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 0).display;
          recordAt(d, 'filters', 0).default = { from: '2025-01-01', to: '2025-12-31' };
        },
      },
    ],
  },
  {
    id: 'time-extensions',
    description: '6.39 显式时间模式、可信期间事实、快捷范围及V2月份窗口',
    valid: [
      'time-modes-page',
      'time-presets-page',
      'availability-page',
      'calendar-window-page',
      'time-binding-branches-page',
    ],
    cases: [
      {
        case: 'time-before-6.39',
        base: 'time-modes-page',
        expect: /由 6.39 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.38';
        },
      },
      {
        case: 'time-case-missing',
        base: 'time-modes-page',
        expect: /穷尽/,
        mutate: (d): void => {
          delete recordAt(queryAt(d, 'bound'), 'timeModes', 'cases').month;
        },
      },
      {
        case: 'time-query-xor',
        base: 'time-modes-page',
        expect: /互斥/,
        mutate: (d): void => {
          const q = queryAt(d, 'bound');
          q.body = recordAt(q, 'timeModes', 'cases', 'day').body;
        },
      },
      {
        case: 'time-period-mismatch',
        base: 'time-modes-page',
        expect: /匹配显式模式/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'bound'),
            'timeModes',
            'cases',
            'isoWeek',
            'body',
            'dsl_list',
            0,
            'filter',
            'time',
          ).period = 'month';
        },
      },
      {
        case: 'time-output-mismatch',
        base: 'time-modes-page',
        expect: /相同字段/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'bound'),
            'timeModes',
            'cases',
            'isoWeek',
            'body',
            'dsl_list',
            0,
          ).output_metrics = ['other'];
        },
      },
      {
        case: 'time-default-week',
        base: 'time-modes-page',
        expect: /默认范围/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0, 'modes', 2, 'default').from = '2026-10-06';
        },
      },
      {
        case: 'time-availability-default',
        base: 'availability-page',
        expect: /互斥/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = '2026-09';
        },
      },
      {
        case: 'time-fact-kind',
        base: 'availability-page',
        expect: /part与kind/,
        mutate: (d): void => {
          recordAt(d, 'iocHeader', 'identity', 'facts', 3, 'value').part = 'latest';
        },
      },
      {
        case: 'time-window-static-options',
        base: 'calendar-window-page',
        expect: /动态平面/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).options = [{ value: '2026-01', label: '一月' }];
        },
      },
    ],
  },
  {
    id: 'business-filters',
    description: '6.37 封闭枚举与业务选择语义',
    valid: ['business-filter-page'],
    cases: [
      {
        case: 'business-filter-before-6.37',
        base: 'business-filter-page',
        expect: /由 6.37 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.36';
        },
      },
      {
        case: 'business-filter-single-many',
        base: 'business-filter-page',
        expect: /单选/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).default = ['A', 'B'];
        },
      },
      {
        case: 'business-filter-disabled-default',
        base: 'business-filter-page',
        expect: /封闭枚举/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).default = ['X'];
        },
      },
      {
        case: 'business-filter-options-dependent',
        base: 'business-filter-page',
        expect: /动态候选/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).candidateContext = {
            filterIds: ['period'],
            reconcile: 'clear',
          };
        },
      },
      {
        case: 'business-filter-unrestricted-without-options',
        base: 'business-filter-page',
        expect: /全选不限/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 2).options;
        },
      },
      {
        case: 'business-filter-cycle',
        base: 'business-filter-page',
        expect: /循环/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).clearOnChangeOf = ['focus'];
          recordAt(d, 'filters', 3).clearOnChangeOf = ['period'];
        },
      },
    ],
  },
  {
    id: 'ioc-header',
    description: '6.36 页级IOC身份与唯一筛选归属',
    valid: ['ioc-header-page'],
    cases: [
      {
        case: 'ioc-header-before-6.36',
        base: 'ioc-header-page',
        expect: /由 6.36 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.31';
        },
      },
      {
        case: 'ioc-header-empty',
        base: 'ioc-header-page',
        expect: /需要身份/,
        mutate: (d): void => {
          d.iocHeader = {};
        },
      },
      {
        case: 'ioc-header-toolbar-conflict',
        base: 'ioc-header-page',
        expect: /由 6.41 引入/,
        mutate: (d): void => {
          delete d.dashboardToolbar;
        },
      },
      {
        case: 'ioc-header-hidden-filter',
        base: 'ioc-header-page',
        expect: /静态可见/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).visible = false;
        },
      },
      {
        case: 'ioc-header-missing-filter',
        base: 'ioc-header-page',
        expect: /静态可见/,
        mutate: (d): void => {
          arrayAt(d, 'iocHeader', 'filterIds').push('missing');
        },
      },
      {
        case: 'ioc-header-duplicate-identity',
        base: 'ioc-header-page',
        expect: /重复承担/,
        mutate: (d): void => {
          arrayAt(d, 'sections', 0, 'components').unshift({
            id: 'old-header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: '旧标题' },
          });
        },
      },
    ],
  },
  {
    id: 'report-header-export-buttons',
    description: '6.31 同一种导出按钮按格式配置名称、文件名和清晰度，直接下载',
    valid: ['report-export-buttons', 'report-export-scale-fallback'],
    cases: [
      {
        case: 'report-export-before-6.31',
        base: 'report-export-buttons',
        expect: /由 6.31 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.30';
        },
      },
      {
        case: 'report-export-dashboard',
        base: 'report-export-buttons',
        expect: /导出按钮只允许/,
        mutate: (d): void => {
          d.layout = 'dashboard';
        },
      },
      {
        case: 'report-export-other-format',
        base: 'report-export-buttons',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'exportButtons', 1).format = 'jpeg';
        },
      },
      {
        case: 'report-export-duplicate-format',
        base: 'report-export-buttons',
        expect: /每种格式只能/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'exportButtons', 1).format = 'pdf';
        },
      },
      {
        case: 'report-export-mixed-legacy',
        base: 'report-export-buttons',
        expect: /不能与旧/,
        mutate: (d): void => {
          componentProps(d).pdfExport = {};
        },
      },
    ],
  },
  {
    id: 'report-header-png-export',
    description: '6.30 Report导出图片，只输出一张PNG，固定名称与3/4倍倍率',
    valid: ['report-png-export', 'report-export-scale-fallback'],
    cases: [
      {
        case: 'report-png-before-6.30',
        base: 'report-png-export',
        expect: /由 6.30 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.29';
        },
      },
      {
        case: 'report-png-dashboard',
        base: 'report-png-export',
        expect: /导出图片只允许/,
        mutate: (d): void => {
          d.layout = 'dashboard';
          delete componentProps(d).filterIds;
          delete componentProps(d).pdfExport;
        },
      },
      {
        case: 'report-png-empty-filename',
        base: 'report-png-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pngExport').filename = '';
        },
      },
      {
        case: 'report-png-fixed-label',
        base: 'report-png-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pngExport').label = 'PNG';
        },
      },
      {
        case: 'report-png-other-format',
        base: 'report-png-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pngExport').format = 'jpeg';
        },
      },
    ],
  },
  {
    id: 'period-filter',
    description: '6.27 Dashboard 年季月与近一年期间筛选',
    valid: [
      'dashboard-period-filter',
      'dashboard-period-filter-month',
      'dashboard-period-filter-more',
      'dashboard-period-filter-readonly',
      'period-filter-year-page',
      'period-filter-quarter-page',
      'period-filter-last12-months-page',
      'period-filter-parameter-page',
    ],
    cases: [
      {
        case: 'period-filter-before-6.27',
        base: 'dashboard-period-filter',
        expect: /由 6.27 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.26';
        },
      },
      {
        case: 'period-filter-quarter-invalid',
        base: 'dashboard-period-filter',
        expect: /期间默认选择不合法/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = { mode: 'quarter', value: '2026-Q5' };
        },
      },
      {
        case: 'period-filter-report',
        base: 'dashboard-period-filter',
        expect: /Dashboard/,
        mutate: (d): void => {
          d.layout = 'report';
        },
      },
      {
        case: 'period-filter-datetime',
        base: 'dashboard-period-filter',
        expect: /datetime/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).precision = 'datetime';
        },
      },
      {
        case: 'period-filter-no-default',
        base: 'dashboard-period-filter',
        expect: /期间默认选择/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 0).default;
        },
      },
      {
        case: 'period-filter-static-time',
        base: 'dashboard-period-filter',
        expect: /查询体不能重复声明时间来源/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'sales'), 'body', 'dsl_list', 0, 'filter', 'time').start =
            '2026-01-01';
        },
      },
    ],
  },
  {
    id: 'filter-source-candidates',
    description: '6.90 页面数据源候选、静态树及独立单多选',
    valid: ['filter-source-candidates', 'filter-source-query-pagination'],
    cases: [
      {
        case: 'source-candidate-version',
        base: 'filter-source-candidates',
        expect: /由 6.90 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.89';
        },
      },
      {
        case: 'source-candidate-self',
        base: 'filter-source-candidates',
        expect: /自身筛选/,
        mutate: (d): void => {
          queryAt(d, 'channel-options').filterBindings = {
            channel: { target: 'dimension', queryField: 'code' },
          };
        },
      },
    ],
  },
  {
    id: 'independent-exclusion-candidates',
    description: '6.125 动态排除候选独立加载并保留选择',
    valid: ['filter-exclusion-candidates'],
    cases: [
      {
        case: 'independent-exclusion-version-ahead',
        base: 'filter-exclusion-candidates',
        expect: /高于运行时当前次版本/,
        mutate: (d): void => {
          d.schemaVersion = minorAheadOfCurrent;
          d.futureFeature = true;
        },
      },
    ],
  },
  {
    id: 'conditional-dimension-default',
    description: '6.130 可选动态多选排除项的联动默认值',
    valid: ['filter-conditional-exclusion-default'],
    cases: [
      {
        case: 'conditional-default-version',
        base: 'filter-conditional-exclusion-default',
        expect: /由 6.130 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.129';
        },
      },
      {
        case: 'conditional-default-driver',
        base: 'filter-conditional-exclusion-default',
        expect: /显式单选维度/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1, 'defaultWhen').filter = 'missing';
        },
      },
      {
        case: 'conditional-default-required-list',
        base: 'filter-conditional-exclusion-default',
        expect: /非空的 default 名单/,
        mutate: (d): void => {
          delete recordAt(d, 'filters', 1).default;
        },
      },
      {
        case: 'conditional-default-inclusion',
        base: 'filter-conditional-exclusion-default',
        expect: /可选的动态多选排除条件/,
        mutate: (d): void => {
          recordAt(queryAt(d, 'chart-data'), 'filterBindings', 'service').operator = '=';
        },
      },
    ],
  },
  {
    id: 'dimension-filter-url-opt-out',
    description: '6.131 维度筛选器关闭本页 URL 读写',
    valid: ['business-result-metrics'],
    cases: [
      {
        case: 'dimension-filter-url-opt-out-version',
        base: 'business-result-metrics',
        expect: /由 6.131 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.130';
        },
      },
      {
        case: 'dimension-filter-url-opt-out-true',
        base: 'business-result-metrics',
        expect: /./,
        mutate: (d): void => {
          recordAt(
            recordsWithText(recordsAt(d, 'filters'), 'id').find(
              (filter: { id: string }): boolean => filter.id === 'cloud-service',
            ),
          ).urlParams = true;
        },
      },
    ],
  },
  {
    id: 'unrestricted-filter-clear',
    description: '6.124 可选筛选原本不限时联动免确认',
    valid: ['filter-source-query-pagination'],
    cases: [
      {
        case: 'unrestricted-filter-clear-version-ahead',
        base: 'filter-source-query-pagination',
        expect: /高于运行时当前次版本/,
        mutate: (d): void => {
          d.schemaVersion = minorAheadOfCurrent;
          d.futureFeature = true;
        },
      },
    ],
  },
  {
    id: 'filter-source-candidate-levels',
    description: '6.122 内联候选行通过层级 ID 使用不同查询字段',
    valid: ['filter-source-candidate-levels'],
    cases: [
      {
        case: 'source-candidate-level-version',
        base: 'filter-source-candidate-levels',
        expect: /由 6.122 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.121';
        },
      },
      {
        case: 'source-candidate-level-field',
        base: 'filter-source-candidate-levels',
        expect: /必须引用已声明的字符串输出/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0, 'candidates').levelField = 'missing';
        },
      },
      {
        case: 'source-candidate-level-shape',
        base: 'filter-source-candidate-levels',
        expect: /单个树形下拉中单选/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0, 'selection').mode = 'multiple';
        },
      },
      {
        case: 'source-candidate-level-binding',
        base: 'filter-source-candidate-levels',
        expect: /office 缺少谓词字段/,
        mutate: (d): void => {
          recordAt(
            queryAt(d, 'layered-chart-data'),
            'filterBindings',
            'organization',
          ).levelQueryFields = {
            department: 'org',
            unknown: 'office',
          };
        },
      },
    ],
  },
  {
    id: 'filter-group-presentation',
    description: '6.47固定单选下拉和左右对齐',
    valid: ['filter-group-page'],
    cases: [
      {
        case: 'filter-select-version',
        base: 'filter-group-page',
        expect: /由 6.47 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.46';
        },
      },
      {
        case: 'filter-select-default',
        base: 'filter-group-page',
        expect: /default/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).default = ['unknown'];
        },
      },
    ],
  },
  {
    id: 'filter-group',
    description: '6.45 Dashboard 独立固定单选筛选按钮组、多查询与统一显隐',
    valid: ['chart-local-filter-page', 'filter-group-state-page'],
    cases: [
      {
        case: 'filter-group-version',
        base: 'filter-group-state-page',
        expect: /由 6.45 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.44';
        },
      },
      {
        case: 'filter-group-report',
        base: 'filter-group-state-page',
        expect: /Dashboard/,
        mutate: (d): void => {
          d.layout = 'report';
        },
      },
      {
        case: 'filter-group-detail',
        base: 'filter-group-state-page',
        expect: /Dashboard/,
        mutate: (d): void => {
          d.detailViews = [
            {
              id: 'detail-filter',
              mode: 'snapshot',
              components: [{ ...structuredClone(firstComponent(d)), id: 'detail-control' }],
            },
          ];
        },
      },
      {
        case: 'filter-group-invalid-default',
        base: 'filter-group-state-page',
        expect: /default/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).default = ['unknown'];
        },
      },
      {
        case: 'filter-group-duplicate-options',
        base: 'filter-group-state-page',
        expect: /不得重复/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'options', 1).value = 'CN';
        },
      },
      {
        case: 'filter-group-duplicate-control',
        base: 'filter-group-state-page',
        expect: /只能声明一个/,
        mutate: (d): void => {
          arrayAt(d, 'sections', 0, 'components').push({
            ...structuredClone(firstComponent(d)),
            id: 'duplicate',
          });
        },
      },
      {
        case: 'filter-group-no-binding',
        base: 'filter-group-state-page',
        expect: /filterBindings/,
        mutate: (d): void => {
          delete queryAt(d, 'orders-data').filterBindings;
          delete queryAt(d, 'revenue-data').filterBindings;
        },
      },
      {
        case: 'filter-group-removed-chart-filter',
        base: 'filter-group-state-page',
        expect: /迁移为独立 filterGroup/,
        mutate: (d): void => {
          componentProps(d, 2).filter = {
            filterId: 'channel',
            options: [{ label: '直营', value: 'CN' }],
          };
        },
      },
    ],
  },
  {
    id: 'report-header-pdf-export',
    description: 'Report PDF下载由6.28引入，仅允许Report顶层页头，按钮文字和文件名为非空文本取值',
    valid: ['report-pdf-export'],
    cases: [
      {
        case: 'report-pdf-before-6.28',
        base: 'report-pdf-export',
        expect: /由 6.28 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.27';
        },
      },
      {
        case: 'report-pdf-on-dashboard',
        base: 'report-pdf-export',
        expect: /PDF 下载工具带只允许/,
        mutate: (d): void => {
          d.layout = 'dashboard';
          delete componentProps(d).filterIds;
        },
      },
      {
        case: 'report-pdf-empty-label',
        base: 'report-pdf-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pdfExport').label = '';
        },
      },
      {
        case: 'report-pdf-empty-filename',
        base: 'report-pdf-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pdfExport').filename = '';
        },
      },
      {
        case: 'report-pdf-unknown-option',
        base: 'report-pdf-export',
        expect: /./,
        mutate: (d): void => {
          recordAt(componentProps(d), 'pdfExport').encoder = 'external';
        },
      },
    ],
  },
  {
    id: 'time-point-disable-future',
    description: '6.25 时间点禁止未来月份与日期',
    valid: ['time-point-no-future'],
    cases: [
      {
        case: 'time-point-disable-future-before-6.25',
        base: 'time-point-no-future',
        expect: /由 6.25 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.24';
        },
      },
      {
        case: 'time-point-disable-future-default-month',
        base: 'time-point-no-future',
        expect: /不得晚于/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = '9999-12';
        },
      },
      {
        case: 'time-point-disable-future-default-date',
        base: 'time-point-no-future',
        expect: /不得晚于/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).default = '9999-12-31';
        },
      },
    ],
  },
  {
    id: 'time-point-min',
    description: '6.24 时间点下限与默认值日历语义',
    valid: ['time-point-min-page'],
    cases: [
      {
        case: 'time-point-min-before-6.24',
        base: 'time-point-min-page',
        expect: /由 6.24 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.23';
        },
      },
      {
        case: 'time-point-min-invalid-month',
        base: 'time-point-min-page',
        expect: /有效月份/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).min = '2020-13';
        },
      },
      {
        case: 'time-point-min-wrong-precision',
        base: 'time-point-min-page',
        expect: /YYYY-MM 格式/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).min = '2020-06-01';
        },
      },
      {
        case: 'time-point-min-default-before',
        base: 'time-point-min-page',
        expect: /不得早于/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0).default = '2020-05';
        },
      },
      {
        case: 'time-point-min-invalid-date',
        base: 'time-point-min-page',
        expect: /公历日期/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1).min = '2020-02-30';
        },
      },
    ],
  },
  {
    id: 'filter-id-unique',
    description: '筛选器 id 唯一',
    valid: ['filters-page', 'map-page'],
    cases: [
      {
        case: 'duplicate-filter-id',
        base: 'filters-page',
        expect: /筛选器 id 重复:keyword/,
        mutate: (document): void => {
          arrayAt(document, 'filters').push({ id: 'keyword', type: 'search' });
        },
      },
    ],
  },
  {
    id: 'time-range-default-calendar',
    description: 'timeRange 绝对默认值须为合法公历值、精度一致且 from 不晚于 to',
    valid: ['filters-page'],
    cases: [
      {
        case: 'time-range-from-format',
        base: 'filters-page',
        expect: /时间范围 from 须为 YYYY-MM-DD 格式/,
        mutate: (document): void => {
          recordAt(document, 'filters', 2, 'default').from = '2026/07/01';
        },
      },
      {
        case: 'time-range-to-calendar',
        base: 'filters-page',
        expect: /时间范围 to 不是有效的公历日期/,
        mutate: (document): void => {
          recordAt(document, 'filters', 2, 'default').to = '2026-02-30';
        },
      },
      {
        // 未声明 precision 时校验按 date 代入，因此「from 与 to 精度不一致」在页面校验里不可达，
        // 这里钉住的是省略 precision 后 datetime 端点被按 date 格式拒绝。
        case: 'time-range-datetime-without-precision',
        base: 'filters-page',
        expect: /时间范围 to 须为 YYYY-MM-DD 格式/,
        mutate: (document): void => {
          delete recordAt(document, 'filters', 2).precision;
          recordAt(document, 'filters', 2, 'default').to = '2026-07-31T10:00';
        },
      },
      {
        case: 'time-range-from-after-to',
        base: 'filters-page',
        expect: /时间范围 from 不得晚于 to/,
        mutate: (document): void => {
          recordAt(document, 'filters', 2).default = { from: '2026-07-31', to: '2026-07-01' };
        },
      },
    ],
  },
  {
    id: 'relative-time-anchor',
    description: '结构化相对时间的 anchor 须为合法公历日期',
    valid: ['filters-page'],
    cases: [
      {
        case: 'relative-time-anchor-invalid',
        base: 'filters-page',
        expect: /时间点不是有效的公历日期/,
        mutate: (document): void => {
          recordAt(document, 'filters', 3, 'default').anchor = '2026-13-01';
        },
      },
    ],
  },
  {
    id: 'time-point-default',
    description: 'timePoint 默认值符合其粒度的格式与日历',
    valid: ['filters-page'],
    cases: [
      {
        case: 'time-point-month-format',
        base: 'filters-page',
        expect: /时间点须为 YYYY-MM 格式/,
        mutate: (document): void => {
          recordAt(document, 'filters', 4).default = '202607';
        },
      },
      {
        case: 'time-point-month-range',
        base: 'filters-page',
        expect: /时间点不是有效月份/,
        mutate: (document): void => {
          recordAt(document, 'filters', 4).default = '2026-13';
        },
      },
      {
        case: 'time-point-date-format',
        base: 'filters-page',
        expect: /时间点须为 YYYY-MM-DD 格式/,
        mutate: (document): void => {
          recordAt(document, 'filters', 5).default = '20260731';
        },
      },
      {
        case: 'time-point-date-calendar',
        base: 'filters-page',
        expect: /时间点不是有效的公历日期/,
        mutate: (document): void => {
          recordAt(document, 'filters', 5).default = '2026-02-30';
        },
      },
    ],
  },
  {
    id: 'number-range-default',
    description: 'numberRange 默认值至少有一端且 from 不大于 to',
    valid: ['filters-page'],
    cases: [
      {
        case: 'number-range-empty',
        base: 'filters-page',
        expect: /数值区间至少要有一端/,
        mutate: (document): void => {
          recordAt(document, 'filters', 6).default = {};
        },
      },
      {
        case: 'number-range-inverted',
        base: 'filters-page',
        expect: /数值区间 from 不得大于 to/,
        mutate: (document): void => {
          recordAt(document, 'filters', 6).default = { from: 10, to: 5 };
        },
      },
    ],
  },
  {
    id: 'hierarchy-level-id-unique',
    description: '层级 id 在同一筛选器内唯一',
    valid: ['filters-page', 'map-page'],
    cases: [
      {
        case: 'duplicate-hierarchy-level-id',
        base: 'filters-page',
        expect: /层级 id 重复:region-level/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0, 'hierarchy', 1).id = 'region-level';
          recordAt(document, 'filters', 0).defaultLevel = 'region-level';
        },
      },
    ],
  },
  {
    id: 'default-level-declared',
    description: 'defaultLevel 只能用于声明了 hierarchy 的筛选器并引用已声明层级',
    valid: ['filters-page'],
    cases: [
      {
        case: 'default-level-without-hierarchy',
        base: 'filters-page',
        expect: /defaultLevel 只能用于声明了 hierarchy 的维度筛选器/,
        mutate: (document): void => {
          recordAt(document, 'filters', 1).defaultLevel = 'city-level';
        },
      },
      {
        case: 'default-level-unknown',
        base: 'filters-page',
        expect: /defaultLevel 引用了未知层级:country/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0).defaultLevel = 'country';
        },
      },
    ],
  },
  {
    id: 'hierarchy-picker-requires-hierarchy',
    description: 'hierarchyPicker 只能用于声明了 hierarchy 的维度筛选器',
    valid: ['filters-page', 'map-page'],
    cases: [
      {
        case: 'hierarchy-picker-without-hierarchy',
        base: 'filters-page',
        expect: /hierarchyPicker 只能用于声明了 hierarchy 的维度筛选器/,
        mutate: (document): void => {
          recordAt(document, 'filters', 1).hierarchyPicker = 'tabs';
        },
      },
    ],
  },
  {
    id: 'filter-depends-on',
    description: '级联只能依赖另一个已声明的 dimension 筛选器且不成环',
    valid: ['filters-page'],
    cases: [
      {
        case: 'depends-on-self',
        base: 'filters-page',
        expect: /筛选器不能依赖自己/,
        mutate: (document): void => {
          recordAt(document, 'filters', 1).dependsOn = 'city';
        },
      },
      {
        case: 'depends-on-undeclared',
        base: 'filters-page',
        expect: /dependsOn 引用了未声明的筛选器:country/,
        mutate: (document): void => {
          recordAt(document, 'filters', 1).dependsOn = 'country';
        },
      },
      {
        case: 'depends-on-non-dimension',
        base: 'filters-page',
        expect: /级联上游必须是 dimension 筛选器:period/,
        mutate: (document): void => {
          recordAt(document, 'filters', 1).dependsOn = 'period';
        },
      },
      {
        case: 'depends-on-cycle',
        base: 'filters-page',
        expect: /筛选器级联存在循环/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0).dependsOn = 'city';
        },
      },
    ],
  },
  {
    id: 'hidden-hierarchy-picker-needs-map',
    description: '隐藏层级切换器时必须有地图通过 hierarchyFilter 承担下钻',
    valid: ['map-page'],
    cases: [
      {
        case: 'hidden-hierarchy-picker-without-map',
        base: 'filters-page',
        expect: /隐藏层级切换器要求同页地图通过 hierarchyFilter 承担下钻:region/,
        mutate: (document): void => {
          recordAt(document, 'filters', 0).hierarchyPicker = 'hidden';
        },
      },
    ],
  },
];
