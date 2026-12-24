import {
  ALL_VALID,
  arrayAt,
  componentProps,
  firstComponent,
  type InvariantDefinition,
  minorAheadOfCurrent,
  recordAt,
  sourceAt,
} from './shared.ts';

export const structureAndActionInvariants: InvariantDefinition[] = [
  {
    id: 'navigation-target-inputs',
    description: '6.40 显式跨页传值意图与受控来源',
    valid: ['navigation-source-page', 'navigation-list-page', 'navigation-detail-page'],
    cases: [
      {
        case: 'navigation-inputs-before-6.40',
        base: 'navigation-source-page',
        expect: /由 6.40 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.39';
        },
      },
      {
        case: 'navigation-policy-fixed-input',
        base: 'navigation-source-page',
        expect: /旧数组固定参数/,
        mutate: (d): void => {
          d.params = [{ id: 'source-label', type: 'string', required: true, value: '固定' }];
        },
      },
      {
        case: 'navigation-policy-false',
        base: 'navigation-source-page',
        expect: /must be equal to constant/,
        mutate: (d): void => {
          d.strictURLInputs = false;
        },
      },
      {
        case: 'navigation-inputs-false',
        base: 'navigation-source-page',
        expect: /must be equal to constant/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'links', 0).validateTargetInputs = false;
        },
      },
      {
        case: 'navigation-inputs-unknown-filter',
        base: 'navigation-list-page',
        expect: /未声明的筛选器/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'actions', 0, 'navigate', 'query', 'month').id =
            'unknown';
        },
      },
    ],
  },
  {
    id: 'page-layout-compatibility',
    description: '6.1 layout 能力下限与单布局真源；6.0 layoutForm 仍可读取',
    valid: [
      'legacy-layout-report',
      'legacy-layout-dashboard',
      'layout-6-1-report',
      'layout-6-1-dashboard',
    ],
    cases: [
      {
        case: 'layout-before-6.1',
        base: 'layout-6-1-dashboard',
        expect: /不支持的文档格式版本/,
        mutate: (d): void => {
          d.schemaVersion = '6.0';
        },
      },
      {
        case: 'layout-dual-equal',
        base: 'layout-6-1-dashboard',
        expect: /不得同时声明/,
        mutate: (d): void => {
          d.layoutForm = 'dashboard';
        },
      },
      {
        case: 'layout-dual-conflict',
        base: 'layout-6-1-dashboard',
        expect: /不得同时声明/,
        mutate: (d): void => {
          d.layoutForm = 'report';
        },
      },
      {
        case: 'layout-invalid-value',
        base: 'layout-6-1-dashboard',
        expect: /取值不在允许范围/,
        mutate: (d): void => {
          d.layout = 'kiosk';
        },
      },
    ],
  },
  {
    id: 'url-navigation-source-contract',
    description: 'URL 与来源绑定可校验，目标存在性与必填项由目标负责',
    valid: ['url-navigation-page', 'ioc-header-title-link', 'ioc-header-title-link-legacy'],
    cases: [
      {
        case: 'ioc-title-row-source',
        base: 'ioc-header-title-link',
        expect: /当前行缺少可传参的标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'identity', 'titleNavigate', 'query').extra = {
            source: 'row',
            field: 'code',
          };
        },
      },
      {
        case: 'ioc-title-root-row-source',
        base: 'ioc-header-title-link-legacy',
        expect: /当前行缺少可传参的标量字段/,
        mutate: (d): void => {
          recordAt(d, 'iocHeader', 'identity', 'titleNavigate', 'query').extra = {
            source: 'row',
            field: 'code',
          };
        },
      },
      {
        case: 'ioc-title-unsafe-url',
        base: 'ioc-header-title-link',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'identity', 'titleNavigate').href = 'javascript:alert(1)';
        },
      },
      {
        case: 'ioc-title-missing-title',
        base: 'ioc-header-title-link',
        expect: /标题导航必须同时声明/,
        mutate: (d): void => {
          delete recordAt(componentProps(d), 'identity').title;
        },
      },
      {
        case: 'navigation-invalid-authority',
        base: 'url-navigation-page',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate').href = 'https://bad host/path';
        },
      },
      {
        case: 'navigation-invalid-port',
        base: 'url-navigation-page',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate').href =
            'https://example.com:70000/path';
        },
      },
      {
        case: 'navigation-scheme-without-authority',
        base: 'url-navigation-page',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate').href = 'https:example.com/path';
        },
      },
      {
        case: 'navigation-unsafe-url',
        base: 'url-navigation-page',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate').href = 'javascript:alert(1)';
        },
      },
      {
        case: 'navigation-missing-row-field',
        base: 'url-navigation-page',
        expect: /当前行缺少可传参的标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate', 'query', 'code').field = 'missing';
        },
      },
      {
        case: 'navigation-unknown-param',
        base: 'url-navigation-page',
        expect: /未声明的页面参数:missing/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0, 'navigate', 'query', 'project').id = 'missing';
        },
      },
      {
        case: 'navigation-wrong-filter-part',
        base: 'url-navigation-page',
        expect: /不支持分量 value/,
        mutate: (d): void => {
          delete recordAt(componentProps(d), 'actions', 0, 'navigate', 'query', 'from').part;
        },
      },
      {
        case: 'navigation-text-row-source',
        base: 'url-navigation-page',
        expect: /当前行缺少可传参的标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'links', 0, 'query').project = {
            source: 'row',
            field: 'code',
          };
        },
      },
      {
        case: 'navigation-text-unsafe-url',
        base: 'url-navigation-page',
        expect: /导航只允许 HTTP/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 1), 'links', 0).href = 'data:text/html,hello';
        },
      },
      {
        case: 'navigation-url-input-collision',
        base: 'url-navigation-page',
        expect: /URL 参数名重复:project/,
        mutate: (d): void => {
          recordAt(d, 'filters', 0, 'urlParams').value = 'project';
        },
      },
      {
        case: 'navigation-url-input-wrong-part',
        base: 'url-navigation-page',
        expect: /该筛选器不支持此 URL 分量/,
        mutate: (d): void => {
          recordAt(d, 'filters', 1, 'urlParams').level = 'level';
        },
      },
      {
        case: 'navigation-clicked-slot-missing-field',
        base: 'url-navigation-page',
        expect: /当前行缺少可传参的标量字段/,
        mutate: (d): void => {
          recordAt(componentProps(d, 0, 2), 'rows', 0).valueField = 'total';
        },
      },
      {
        case: 'navigation-legacy-target-rejected',
        base: 'url-navigation-page',
        expect: /缺少必填字段 href/,
        mutate: (d): void => {
          recordAt(componentProps(d), 'actions', 0).navigate = { page: 'old' };
        },
      },
    ],
  },
  {
    id: 'schema-structure',
    description: 'Page Schema 结构校验（ajv allErrors 文案与顺序）',
    valid: ALL_VALID,
    cases: [
      {
        case: 'missing-schema-version',
        base: '__missing-schema-version__',
        expect: /缺少必填字段 schemaVersion/,
        mutate: (): undefined => undefined,
      },
      {
        case: 'unknown-top-level-field',
        base: 'inline-report',
        expect: /存在未定义字段 widgets/,
        mutate: (document): void => {
          document.widgets = [];
        },
      },
      {
        case: 'layout-span-out-of-range',
        base: 'inline-report',
        expect: /must be <= 12/,
        mutate: (document): void => {
          recordAt(firstComponent(document, 0, 1), 'layout').span = 13;
        },
      },
      {
        case: 'field-id-pattern',
        base: 'inline-report',
        expect: /property name must be valid/,
        mutate: (document): void => {
          recordAt(document, 'dataSources', 'overview', 'fields')['1-bad'] = {
            type: 'number',
            role: 'measure',
          };
          recordAt(sourceAt(document, 'overview'), 'rows', 0)['1-bad'] = 1;
        },
      },
      {
        case: 'sections-empty',
        base: 'inline-report',
        expect: /must NOT have fewer than 1 items/,
        mutate: (document): void => {
          document.sections = [];
        },
      },
    ],
  },
  {
    id: 'schema-version-supported',
    description: 'schemaVersion 必须是当前主版本内的受支持次版本',
    valid: ALL_VALID,
    cases: [
      {
        case: 'version-major-unsupported',
        base: 'query-dashboard',
        expect: /不支持的文档格式版本 4\.0/,
        mutate: (document): void => {
          document.schemaVersion = '4.0';
        },
      },
      {
        case: 'version-minor-ahead',
        base: 'query-dashboard',
        expect: /高于运行时当前次版本/,
        mutate: (document): void => {
          document.schemaVersion = minorAheadOfCurrent;
          document.futureFeature = true;
        },
      },
    ],
  },
  {
    id: 'section-id-unique',
    description: '内容分区 id 唯一',
    valid: ['composite-page'],
    cases: [
      {
        case: 'duplicate-section-id',
        base: 'composite-page',
        expect: /section id 重复:overview/,
        mutate: (document): void => {
          recordAt(document, 'sections', 1).id = 'overview';
        },
      },
    ],
  },
  {
    id: 'component-id-unique',
    description: '组件 id 在整页（含容器内）唯一',
    valid: ALL_VALID,
    cases: [
      {
        case: 'duplicate-component-id',
        base: 'query-dashboard',
        expect: /component id 重复:sales-table/,
        mutate: (document): void => {
          arrayAt(document, 'sections', 0, 'components').push({
            id: 'sales-table',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: 'Duplicate' },
          });
        },
      },
      {
        case: 'duplicate-component-id-in-container',
        base: 'composite-page',
        expect: /component id 重复:single-panel/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 1), 'components', 3).id = 'single-panel';
        },
      },
    ],
  },
  {
    id: 'layer-top-level-only',
    description: 'layout.layer 只能声明在内容分区的顶层组件上',
    valid: ['composite-page'],
    cases: [
      {
        case: 'layer-inside-composite-card',
        base: 'composite-page',
        expect: /layout\.layer 只能声明在内容分区的顶层组件上/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 1), 'components', 1, 'layout').layer = 'backdrop';
        },
      },
    ],
  },
  {
    id: 'single-backdrop-per-section',
    description: '一个分区最多一个 backdrop',
    valid: ['composite-page'],
    cases: [
      {
        case: 'two-backdrops',
        base: 'composite-page',
        expect: /声明了 2 个 backdrop，最多允许一个/,
        mutate: (document): void => {
          recordAt(firstComponent(document, 0, 2), 'layout').layer = 'backdrop';
        },
      },
    ],
  },
  {
    id: 'backdrop-needs-siblings',
    description: '声明 backdrop 的分区必须还有别的组件叠在其上',
    valid: ['composite-page'],
    cases: [
      {
        case: 'backdrop-only-section',
        base: 'composite-page',
        expect: /只有 backdrop 组件，没有可叠放其上的组件/,
        mutate: (document): void => {
          const section = recordAt(document, 'sections', 0);
          delete section.columnTracks;
          section.components = [arrayAt(section, 'components')[0]];
        },
      },
    ],
  },
  {
    id: 'backdrop-container-plain',
    description: '声明 backdrop 的分区必须使用 container: plain',
    valid: ['composite-page'],
    cases: [
      {
        case: 'backdrop-in-card-container',
        base: 'composite-page',
        expect: /必须使用 container: plain，当前为 card/,
        mutate: (document): void => {
          recordAt(document, 'sections', 0).container = 'card';
        },
      },
      {
        case: 'backdrop-without-container',
        base: 'composite-page',
        expect: /必须使用 container: plain，当前为 缺省/,
        mutate: (document): void => {
          delete recordAt(document, 'sections', 0).container;
        },
      },
    ],
  },
  {
    id: 'column-track-span',
    description: '声明列轨的分区里顶层组件 span 不得超过轨数',
    valid: ['composite-page'],
    cases: [
      {
        case: 'span-exceeds-column-tracks',
        base: 'composite-page',
        expect: /声明了 2 条列轨，组件 card 的 span 不能超过 2/,
        mutate: (document): void => {
          recordAt(firstComponent(document, 0, 1), 'layout').span = 3;
        },
      },
    ],
  },
  {
    id: 'actions-live-only',
    description: '旧版本writeFilter只允许query组件；6.35的本地入口必须有查询或显隐消费方',
    valid: ['query-dashboard', 'filters-page', 'params-page', 'composite-page', 'map-page'],
    cases: [
      {
        case: 'write-filter-on-inline-component',
        base: 'filters-page',
        expect: /writeFilter 只允许绑定 query 数据源的组件/,
        mutate: (document): void => {
          recordAt(document, 'dataSources').fixed = {
            fields: { region: { type: 'string', role: 'dimension' } },
            source: { type: 'inline', rows: [{ region: '华东' }] },
          };
          firstComponent(document).data = { main: 'fixed' };
          componentProps(document).columns = [{ field: 'region' }];
          for (const item of Object.values(recordAt(document, 'dataSources'))) {
            const source = recordAt(item, 'source');
            if (source.type === 'query') {
              delete recordAt(source, 'query').filterBindings;
            }
          }
        },
      },
    ],
  },
  {
    id: 'write-filter-target',
    description: '回写目标是已声明的 dimension 筛选器',
    valid: ['query-dashboard', 'filters-page'],
    cases: [
      {
        case: 'write-filter-undeclared',
        base: 'query-dashboard',
        expect: /回写了未声明的筛选器:nope/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'actions', 0).writeFilter = 'nope';
        },
      },
      {
        case: 'write-filter-non-dimension',
        base: 'filters-page',
        expect: /回写目标必须是 dimension 筛选器:period/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'actions', 0).writeFilter = 'period';
        },
      },
    ],
  },
  {
    id: 'navigation-filter-source',
    description: '导航绑定只能引用已声明的筛选器',
    valid: ['filters-page', 'map-page'],
    cases: [
      {
        case: 'navigation-filter-undeclared',
        base: 'filters-page',
        expect: /未声明的筛选器:nope/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'actions', 1, 'navigate', 'query').nope = {
            source: 'filter',
            id: 'nope',
          };
        },
      },
    ],
  },
];
