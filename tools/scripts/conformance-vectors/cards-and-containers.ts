import {
  arrayAt,
  type ConformanceCase,
  componentProps,
  type Doc,
  firstComponent,
  type InvariantDefinition,
  recordAt,
  recordsAt,
} from './shared.ts';

function componentChildren(node: Doc): Doc[] {
  if (node.props === null || node.props === undefined) {
    return [];
  }
  const props = recordAt(node, 'props');
  const children = props.components ? [...recordsAt(props, 'components')] : [];
  for (const tab of recordsAt(props.tabs ?? [])) {
    if (tab.components === null || tab.components === undefined) {
      children.push(recordAt(tab, 'component'));
    } else {
      children.push(...recordsAt(tab, 'components'));
    }
  }
  return children;
}

function findComponentByType(components: Doc[], type: string): Doc | undefined {
  for (const component of components) {
    if (component.type === type) {
      return component;
    }
    const found = findComponentByType(componentChildren(component), type);
    if (found) {
      return found;
    }
  }
  return undefined;
}

function renameDetailNegativeTree(node: Doc): void {
  node.id = `detail-negative-${node.id}`;
  componentChildren(node).forEach(renameDetailNegativeTree);
}

function rejectDetailComponent(type: string, base: string): ConformanceCase {
  return {
    case: `detail-component-reject-${type.toLowerCase()}`,
    base,
    expect: /详情只允许说明/,
    mutate(document): void {
      let selected: Doc | undefined;
      for (const section of recordsAt(document, 'sections')) {
        if (!selected) {
          selected = findComponentByType(recordsAt(section, 'components'), type);
        }
      }
      const cloned = structuredClone(recordAt(selected));
      renameDetailNegativeTree(cloned);
      document.schemaVersion = '6.13';
      document.detailViews = [{ id: 'negative-detail', mode: 'snapshot', components: [cloned] }];
    },
  };
}

export const cardAndContainerInvariants: InvariantDefinition[] = [
  {
    id: 'metric-card-value-color-rule',
    description: '6.138 指标卡主值使用 colorRule',
    valid: ['metric-card-value-color'],
    cases: [
      {
        case: 'metric-card-value-color-version',
        base: 'metric-card-value-color',
        expect: /由 6.138 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.137';
        },
      },
      {
        case: 'metric-card-value-color-secondary',
        base: 'metric-card-value-color',
        expect: /colorRule/,
        mutate: (document): void => {
          const props = componentProps(document);
          props.secondaryRows = [arrayAt(props, 'rows')[0]];
        },
      },
    ],
  },
  {
    id: 'metric-card-change-visibility',
    description: '6.136 指标卡主、次指标行的变化项使用统一展示条件',
    valid: ['metric-card-change-visibility'],
    cases: [
      {
        case: 'metric-change-visibility-version',
        base: 'metric-card-change-visibility',
        expect: /由 6.136 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.135';
        },
      },
      {
        case: 'metric-change-visibility-filter',
        base: 'metric-card-change-visibility',
        expect: /条件引用了不存在/,
        mutate: (document): void => {
          recordAt(componentProps(document, 1), 'rows', 0, 'changes', 0, 'visibleWhen').filter =
            'missing';
        },
      },
      {
        case: 'metric-change-visibility-period',
        base: 'metric-card-change-visibility',
        expect: /条件引用了未知期间模式/,
        mutate: (document): void => {
          recordAt(
            componentProps(document, 1),
            'secondaryRows',
            0,
            'changes',
            1,
            'visibleWhen',
          ).value = 'week';
        },
      },
      {
        case: 'metric-change-visibility-row',
        base: 'metric-card-change-visibility',
        expect: /缺少行上下文/,
        mutate: (document): void => {
          recordAt(componentProps(document, 1), 'secondaryRows', 0, 'changes', 0).visibleWhen = {
            row: 'secondaryYoy',
            op: 'gt',
            value: 0,
          };
        },
      },
    ],
  },
  {
    id: 'metric-card-primary-detail',
    description: '主次指标卡有且仅有一个主指标，次级字段和链接复用既有契约',
    valid: ['metric-card-primary-detail'],
    cases: [
      {
        case: 'metric-primary-multiple',
        base: 'metric-card-primary-detail',
        expect: /必须且只能声明一个主指标/,
        mutate: (document): void => {
          const rows = arrayAt(componentProps(document), 'rows');
          rows.push(structuredClone(recordAt(rows, 0)));
        },
      },
      {
        case: 'metric-primary-version',
        base: 'metric-card-primary-detail',
        expect: /由 6.65 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.64';
        },
      },
      {
        case: 'metric-secondary-field',
        base: 'metric-card-primary-detail',
        expect: /unknown/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 1), 'secondaryRows', 0, 'valueField').field =
            'unknown';
        },
      },
      {
        case: 'metric-secondary-link',
        base: 'metric-card-primary-detail',
        expect: /链接必须至少声明/,
        mutate: (document): void => {
          delete componentProps(document, 1, 1).actions;
        },
      },
    ],
  },
  {
    id: 'metric-card-before',
    description: '6.34 Dashboard 顶层指标卡前置文字、受控间距与整组跨度',
    valid: ['metric-card-equation'],
    cases: [
      {
        case: 'metric-before-version',
        base: 'metric-card-equation',
        expect: /由 6.34 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.33';
        },
      },
      {
        case: 'metric-before-report',
        base: 'metric-card-equation',
        expect: /before 仅支持 Dashboard/,
        mutate: (d): void => {
          d.layout = 'report';
        },
      },
      {
        case: 'metric-before-tracks',
        base: 'metric-card-equation',
        expect: /默认 12 列/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).columnTracks = [1, 1, 1, 1];
        },
      },
      {
        case: 'metric-before-span',
        base: 'metric-card-equation',
        expect: /span 之和不能超过 12/,
        mutate: (d): void => {
          recordAt(firstComponent(d, 1), 'layout').span = 4;
        },
      },
      {
        case: 'metric-before-empty',
        base: 'metric-card-equation',
        expect: /非空连接文字/,
        mutate: (d): void => {
          recordAt(firstComponent(d, 1, 1), 'layout', 'before').text = ' ';
        },
      },
      {
        case: 'metric-before-gap',
        base: 'metric-card-equation',
        expect: /允许范围/,
        mutate: (d): void => {
          recordAt(firstComponent(d, 1, 1), 'layout', 'before').gap = 7;
        },
      },
      {
        case: 'metric-before-nested',
        base: 'metric-card-equation',
        expect: /顶层指标卡/,
        mutate: (d): void => {
          recordAt(d, 'sections', 1).components = [
            {
              id: 'nested',
              type: 'compositeCard',
              layout: { span: 12 },
              props: { components: recordAt(d, 'sections', 1).components },
            },
          ];
        },
      },
    ],
  },
  {
    id: 'tab-url-initialization',
    description: '6.33 Tab 显式 URL 初值与页面输入名称互斥',
    valid: ['tab-url-initialization', 'tab-url-source'],
    cases: [
      {
        case: 'tab-url-before-6.33',
        base: 'tab-url-initialization',
        expect: /由 6.33 引入/,
        mutate: (d): void => {
          d.schemaVersion = '6.32';
        },
      },
      {
        case: 'tab-url-empty-key',
        base: 'tab-url-initialization',
        expect: /initialTabUrlParam/,
        mutate: (d): void => {
          componentProps(d).initialTabUrlParam = '';
        },
      },
      {
        case: 'tab-url-duplicate-key',
        base: 'tab-url-initialization',
        expect: /URL 参数名重复:sales-tab/,
        mutate: (d): void => {
          componentProps(d, 0, 1).initialTabUrlParam = 'sales-tab';
        },
      },
      {
        case: 'tab-url-filter-conflict',
        base: 'tab-url-initialization',
        expect: /URL 参数名重复:sales-tab/,
        mutate: (d): void => {
          d.filters = [{ id: 'sales-tab', type: 'search' }];
        },
      },
      {
        case: 'tab-url-param-conflict',
        base: 'tab-url-initialization',
        expect: /URL 参数名重复:sales-tab/,
        mutate: (d): void => {
          d.params = { display: [{ id: 'sales-tab', type: 'string', value: 'detail' }] };
          componentProps(d).title = { param: 'sales-tab' };
        },
      },
    ],
  },
  {
    id: 'composite-card-pure-container',
    description:
      '组合卡是纯容器：不声明 data / actions、至少一个子组件、不嵌套容器、子组件在白名单内',
    valid: ['composite-page'],
    cases: [
      {
        case: 'composite-card-with-data',
        base: 'composite-page',
        expect: /不得声明 data/,
        mutate: (document): void => {
          firstComponent(document, 0, 1).data = { main: 'summary' };
        },
      },
      {
        case: 'composite-card-with-actions',
        base: 'composite-page',
        expect: /不得声明 actions/,
        mutate: (document): void => {
          componentProps(document, 0, 1).actions = [{ on: 'click', navigate: { page: 'x' } }];
        },
      },
      {
        case: 'composite-card-empty',
        base: 'composite-page',
        expect: /至少要有一个子组件/,
        mutate: (document): void => {
          componentProps(document, 0, 1).components = [];
        },
      },
      {
        case: 'composite-card-nested-container',
        base: 'composite-page',
        expect: /不得再嵌套容器组件:tabContainer/,
        mutate: (document): void => {
          arrayAt(componentProps(document, 0, 1), 'components').push(
            structuredClone(firstComponent(document, 1, 0)),
          );
        },
      },
      {
        case: 'composite-card-child-not-whitelisted',
        base: 'composite-page',
        expect: /子组件不在白名单内:table/,
        mutate: (document): void => {
          arrayAt(componentProps(document, 0, 1), 'components').push(
            structuredClone(recordAt(componentProps(document, 1, 0), 'tabs', 1, 'components', 0)),
          );
        },
      },
    ],
  },
  {
    id: 'ai-summary-source-references',
    description: 'AI 总结直接引用数据源 ID，采用数据源非明细字段',
    valid: ['report-ai-summary'],
    cases: [
      {
        case: 'ai-summary-source-id-unknown',
        base: 'report-ai-summary',
        expect: /未知数据源:missing/,
        mutate: (document): void => {
          componentProps(document, 3, 0).relatedDataSources = ['missing'];
        },
      },
      {
        case: 'ai-summary-source-id-duplicate',
        base: 'report-ai-summary',
        expect: /数据源引用不能重复/,
        mutate: (document): void => {
          componentProps(document, 3, 0).relatedDataSources = ['comparison', 'comparison'];
        },
      },
      {
        case: 'ai-summary-source-spellings-mixed',
        base: 'report-ai-summary',
        expect: /relatedDataSources 不能与旧 relatedDataSource/,
        mutate: (document): void => {
          componentProps(document, 3, 0).relatedDataSource = ['comparison'];
        },
      },
      {
        case: 'ai-summary-source-id-empty',
        base: 'report-ai-summary',
        expect: /fewer than 1 items/,
        mutate: (document): void => {
          componentProps(document, 3, 0).relatedDataSources = [];
        },
      },
      {
        case: 'ai-summary-source-id-version',
        base: 'report-ai-summary',
        expect: /6.53/,
        mutate: (document): void => {
          document.schemaVersion = '6.52';
        },
      },
    ],
  },
  {
    id: 'ai-summary-regions',
    description: 'AI 总结可进入组合卡，显式总结所属区域且位于区域或页面正文顶部',
    valid: ['report-ai-summary-regions'],
    cases: [
      {
        case: 'ai-summary-region-version',
        base: 'report-ai-summary-regions',
        expect: /6.58/,
        mutate: (document): void => {
          document.schemaVersion = '6.55';
        },
      },
      {
        case: 'ai-summary-region-mixed-scope',
        base: 'report-ai-summary-regions',
        expect: /不能与其他分析范围/,
        mutate: (document): void => {
          componentProps(document, 2, 0).relatedDataSources = ['usage'];
        },
      },
      {
        case: 'ai-summary-region-not-top',
        base: 'report-ai-summary-regions',
        expect: /区域内容顶部/,
        mutate: (document): void => {
          arrayAt(componentProps(document, 3, 0), 'components').reverse();
        },
      },
      {
        case: 'ai-summary-page-not-top',
        base: 'report-ai-summary-regions',
        expect: /页面正文顶部/,
        mutate: (document): void => {
          arrayAt(document, 'sections').push(arrayAt(document, 'sections').splice(1, 1)[0]);
        },
      },
      {
        case: 'ai-summary-region-not-full-width',
        base: 'report-ai-summary-regions',
        expect: /占满所属区域/,
        mutate: (document): void => {
          recordAt(componentProps(document, 3, 0), 'components', 0, 'layout').span = 6;
        },
      },
    ],
  },
  {
    id: 'report-ai-summary',
    description: 'AI 总结仅用于 Report，非空 body 直接展示，否则需要生成提示词与范围',
    valid: ['report-ai-summary'],
    cases: [
      {
        case: 'ai-summary-dashboard',
        base: 'report-ai-summary',
        expect: /仅支持 Report/,
        mutate: (document): void => {
          document.layout = 'dashboard';
        },
      },
      {
        case: 'ai-summary-unknown-section',
        base: 'report-ai-summary',
        expect: /未知内容分区/,
        mutate: (document): void => {
          componentProps(document, 2, 0).relatedSections = ['missing'];
        },
      },
      {
        case: 'ai-summary-blank-body-without-input',
        base: 'report-ai-summary',
        expect: /非空业务提示词/,
        mutate: (document): void => {
          componentProps(document, 1, 0).body = '  ';
        },
      },
      {
        case: 'ai-summary-body-routing-version',
        base: 'report-ai-summary',
        expect: /6.54/,
        mutate: (document): void => {
          document.schemaVersion = '6.53';
        },
      },
      {
        case: 'ai-summary-scope-required',
        base: 'report-ai-summary',
        expect: /需要 relatedData/,
        mutate: (document): void => {
          delete componentProps(document, 2, 0).relatedSections;
        },
      },
      {
        case: 'ai-summary-version-floor',
        base: 'report-ai-summary',
        expect: /6.51/,
        mutate: (document): void => {
          document.schemaVersion = '6.50';
        },
      },
    ],
  },
  {
    id: 'ai-summary-related-data',
    description: 'AI 总结关联数据引用已声明数据源中的非明细字段，不重复且术语一致',
    valid: ['forecast-page'],
    cases: [
      {
        case: 'ai-summary-unknown-source',
        base: 'forecast-page',
        expect: /关联数据引用了未知数据源:nope/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 0), 'relatedData', 'kpi').source = 'nope';
        },
      },
      {
        case: 'ai-summary-unknown-field',
        base: 'forecast-page',
        expect: /关联字段 nope 不在数据源 current 中/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 0), 'relatedData', 'kpi', 'fields', 0).field =
            'nope';
        },
      },
      {
        case: 'ai-summary-detail-field',
        base: 'forecast-page',
        expect: /AI 总结暂不支持嵌套明细字段:items/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 0), 'relatedData').kpi = {
            source: 'notes',
            description: '说明',
            fields: [{ field: 'items', term: '明细' }],
          };
        },
      },
      {
        case: 'ai-summary-duplicate-field',
        base: 'forecast-page',
        expect: /关联字段重复:gmv/,
        mutate: (document): void => {
          arrayAt(componentProps(document, 0, 0), 'relatedData', 'kpi', 'fields').push({
            field: 'gmv',
            term: '成交额',
          });
        },
      },
      {
        case: 'ai-summary-term-conflict',
        base: 'forecast-page',
        expect: /关联字段 gmv 的术语映射冲突:成交额\/销售额/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 0), 'relatedData').other = {
            source: 'current',
            description: '再引一次',
            fields: [{ field: 'gmv', term: '销售额' }],
          };
        },
      },
    ],
  },
  {
    id: 'metric-row-link-needs-navigate',
    description: '指标行声明 link 时组件必须有 navigate 或 openDetail 动作',
    valid: ['composite-page'],
    cases: [
      {
        case: 'metric-row-link-without-navigate',
        base: 'composite-page',
        expect: /指标值链接必须至少声明一个 navigate 或 openDetail 动作/,
        mutate: (document): void => {
          delete recordAt(componentProps(document, 0, 1), 'components', 0, 'props').actions;
        },
      },
    ],
  },
  {
    id: 'metric-card-definition-tip',
    description: '指标定义气泡接受主标题或无主标题单行标签旁的静态编码',
    valid: ['metric-card-definition-tip'],
    cases: [
      {
        case: 'metric-definition-tip-version-floor',
        base: 'metric-card-definition-tip',
        expect: /6\.127 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.126';
        },
      },
      {
        case: 'metric-definition-tip-missing-title',
        base: 'metric-card-definition-tip',
        expect: /需要非空主标题，或仅有一个带标签的主指标行/,
        mutate: (document): void => {
          const props = componentProps(document);
          delete props.title;
          arrayAt(props, 'rows').push(structuredClone(recordAt(props, 'rows', 0)));
        },
      },
      {
        case: 'metric-definition-tip-empty-code',
        base: 'metric-card-definition-tip',
        expect: /tipCode/,
        mutate: (document): void => {
          componentProps(document).tipCode = ' ';
        },
      },
    ],
  },
  {
    id: 'metric-card-row-definition-tip',
    description: '逐行气泡沿 valueField 读取结果字段指标编码，并检查版本和旧版气泡互斥',
    valid: ['metric-card-definition-tip'],
    cases: [
      {
        case: 'metric-row-definition-tip-version-floor',
        base: 'metric-card-definition-tip',
        expect: /6\.129 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.128';
        },
      },
      {
        case: 'metric-row-definition-tip-missing-code',
        base: 'metric-card-definition-tip',
        expect: /showDefinition: true 要求 valueField 的每个结果字段声明 metricCode/,
        mutate: (document): void => {
          delete recordAt(document, 'dataSources', 'closure-and-contract', 'fields', 'totalClosure')
            .metricCode;
        },
      },
      {
        case: 'metric-row-definition-tip-invalid-code',
        base: 'metric-card-definition-tip',
        expect: /metricCode/,
        mutate: (document): void => {
          recordAt(
            document,
            'dataSources',
            'closure-and-contract',
            'fields',
            'totalClosure',
          ).metricCode = ' ';
        },
      },
      {
        case: 'metric-row-definition-tip-mixed-card',
        base: 'metric-card-definition-tip',
        expect: /tipCode 与 showDefinition: true 互斥/,
        mutate: (document): void => {
          const props = recordAt(componentProps(document, 1), 'components', 0, 'props');
          props.title = '总闭环率';
          props.tipCode = 'DEMO-TOTAL-CLOSURE';
        },
      },
    ],
  },
  {
    id: 'metric-card-select-tab',
    description: '指标值只能切换当前页目标容器中已声明的页签',
    valid: ['metric-card-select-tab'],
    cases: [
      {
        case: 'metric-select-tab-missing-container',
        base: 'metric-card-select-tab',
        expect: /selectTab 必须引用当前页的 Tab 容器/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'selectTab').componentId =
            'missing-tabs';
        },
      },
      {
        case: 'metric-select-tab-invalid-container-type',
        base: 'metric-card-select-tab',
        expect: /selectTab 必须引用当前页的 Tab 容器/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'selectTab').componentId =
            'overdue-count';
        },
      },
      {
        case: 'metric-select-tab-unknown-tab',
        base: 'metric-card-select-tab',
        expect: /selectTab 引用的页签不属于目标 Tab 容器/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'selectTab').tabId =
            'missing-tab';
        },
      },
      {
        case: 'metric-select-tab-link-conflict',
        base: 'metric-card-select-tab',
        expect: /指标行的 action 与 link: true 不能同时声明/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0).link = true;
        },
      },
      {
        case: 'metric-select-tab-secondary-link-conflict',
        base: 'metric-card-select-tab',
        expect: /指标行的 action 与 link: true 不能同时声明/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'secondaryRows', 0).link = true;
        },
      },
      {
        case: 'metric-select-tab-card-level',
        base: 'metric-card-select-tab',
        expect: /存在未定义字段 selectTab/,
        mutate: (document): void => {
          const props = componentProps(document);
          props.actions = [recordAt(props, 'rows', 0).action];
          delete recordAt(props, 'rows', 0).action;
        },
      },
      {
        case: 'metric-select-tab-unsupported-row-action',
        base: 'metric-card-select-tab',
        expect: /缺少必填字段 selectTab/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0).action = {
            on: 'click',
            navigate: { href: '/orders' },
          };
        },
      },
      {
        case: 'metric-select-tab-version-floor',
        base: 'metric-card-select-tab',
        expect: /6\.126 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.125';
        },
      },
    ],
  },
  {
    id: 'metric-card-filter-table',
    description: '指标值只能联动当前页目标表格中已开启 select 表头筛选的列，能力下限 6.144',
    valid: ['metric-card-filter-table'],
    cases: [
      {
        case: 'metric-filter-table-version-floor',
        base: 'metric-card-filter-table',
        expect: /6\.144 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.143';
        },
      },
      {
        case: 'metric-filter-table-missing-target',
        base: 'metric-card-filter-table',
        expect: /filterTable 必须引用当前页的表格组件/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'filterTable').componentId =
            'missing-table';
        },
      },
      {
        case: 'metric-filter-table-non-filterable-column',
        base: 'metric-card-filter-table',
        expect: /已开启 select 表头筛选的列/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'filterTable').field = 'amount';
        },
      },
      {
        case: 'metric-filter-table-invalid-enum-value',
        base: 'metric-card-filter-table',
        expect: /enumValues/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action', 'filterTable').values = [
            '未知类型',
          ];
        },
      },
      {
        case: 'metric-filter-table-link-conflict',
        base: 'metric-card-filter-table',
        expect: /指标行的 action 与 link: true 不能同时声明/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0).link = true;
        },
      },
    ],
  },
  {
    id: 'metric-card-change-action',
    description:
      '指标卡子指标变化项复用 metricRowAction，仅校验同页目标 Tab 与已开启 select 表头筛选的目标列，能力下限 6.146',
    valid: ['metric-card-change-action'],
    cases: [
      {
        case: 'metric-change-action-version-floor',
        base: 'metric-card-change-action',
        expect: /6\.146 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.145';
        },
      },
      {
        case: 'metric-change-action-missing-target',
        base: 'metric-card-change-action',
        expect: /filterTable 必须引用当前页的表格组件/,
        mutate: (document): void => {
          recordAt(
            componentProps(document),
            'rows',
            0,
            'changes',
            0,
            'action',
            'filterTable',
          ).componentId = 'missing-table';
        },
      },
      {
        case: 'metric-change-action-invalid-enum-value',
        base: 'metric-card-change-action',
        expect: /enumValues/,
        mutate: (document): void => {
          recordAt(
            componentProps(document),
            'rows',
            0,
            'changes',
            0,
            'action',
            'filterTable',
          ).values = ['未知类型'];
        },
      },
      {
        case: 'metric-change-action-invalid-tab',
        base: 'metric-card-change-action',
        expect: /selectTab 引用的页签不属于目标 Tab 容器/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'changes', 0, 'action', 'selectTab').tabId =
            'missing-tab';
        },
      },
    ],
  },
  {
    id: 'metric-card-scroll-to',
    description:
      '指标卡行或子指标变化项点击执行页内锚点滚动定位，引用当前页组件 ID 或分区 ID，能力下限 6.147',
    valid: ['metric-card-scroll-to'],
    cases: [
      {
        case: 'metric-scroll-to-version-floor',
        base: 'metric-card-scroll-to',
        expect: /6\.147 引入/,
        mutate: (document): void => {
          document.schemaVersion = '6.146';
        },
      },
      {
        case: 'metric-scroll-to-missing-target',
        base: 'metric-card-scroll-to',
        expect: /scrollTo 必须引用当前页已声明的组件 ID 或分区 ID/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'rows', 0, 'action').scrollTo = 'missing-anchor';
        },
      },
    ],
  },
  {
    id: 'tab-content-boundary',
    description: 'Tab混合内容禁止页头、嵌套Tab及子内容铺底，能力下限6.49',
    valid: ['tab-mixed-content'],
    cases: [
      {
        case: 'tab-content-header',
        base: 'tab-mixed-content',
        expect: /Tab 内容不得包含 reportHeader/,
        mutate: (document): void => {
          arrayAt(componentProps(document), 'tabs', 0, 'components')[0] = {
            id: 'invalid-header',
            type: 'reportHeader',
            layout: { span: 12 },
            props: { title: '非法页头' },
          };
        },
      },
      {
        case: 'tab-content-nested-tab',
        base: 'tab-mixed-content',
        expect: /Tab 内容不得包含 tabContainer/,
        mutate: (document): void => {
          arrayAt(componentProps(document), 'tabs', 0, 'components')[0] = {
            id: 'invalid-tabs',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              tabs: [
                {
                  id: 'nested',
                  label: '非法嵌套',
                  component: {
                    id: 'nested-text',
                    type: 'text',
                    layout: { span: 12 },
                    props: { body: '内容' },
                  },
                },
              ],
            },
          };
        },
      },
      {
        case: 'tab-content-backdrop',
        base: 'tab-mixed-content',
        expect: /layout.layer 只能声明在内容分区的顶层组件上/,
        mutate: (document): void => {
          recordAt(componentProps(document), 'tabs', 0, 'components', 0, 'layout').layer =
            'backdrop';
        },
      },
      {
        case: 'tab-content-version-floor',
        base: 'tab-mixed-content',
        expect: /6.49/,
        mutate: (document): void => {
          document.schemaVersion = '6.31';
        },
      },
    ],
  },
  {
    id: 'tab-container',
    description: 'Tab id 唯一且 defaultTab 已声明',
    valid: ['composite-page'],
    cases: [
      {
        case: 'tab-id-duplicate',
        base: 'composite-page',
        expect: /Tab id 重复:top/,
        mutate: (document): void => {
          recordAt(componentProps(document, 1, 0), 'tabs', 1).id = 'top';
        },
      },
      {
        case: 'tab-default-unknown',
        base: 'composite-page',
        expect: /defaultTab 不是已声明的 Tab:none/,
        mutate: (document): void => {
          componentProps(document, 1, 0).defaultTab = 'none';
        },
      },
    ],
  },
  {
    id: 'ranking-detail-semantic-description',
    description: '语义 HTML 说明必须绑定 semanticHtml 类型的 detail 字段',
    valid: ['compute-page'],
    cases: [
      {
        case: 'ranking-semantic-description-not-detail',
        base: 'compute-page',
        expect: /字段 note 的 role 为 dimension，此处要求 detail/,
        mutate: (document): void => {
          componentProps(document, 0, 2).semanticDescriptionField = 'note';
        },
      },
      {
        case: 'ranking-semantic-description-record-list',
        base: 'compute-page',
        expect: /语义 HTML 说明必须绑定 semanticHtml 字段:events/,
        mutate: (document): void => {
          componentProps(document, 0, 2).semanticDescriptionField = 'events';
        },
      },
    ],
  },
  {
    id: 'ranking-detail-records',
    description: '结构化明细必须绑定 recordList 字段，项字段存在且角色相容',
    valid: ['compute-page'],
    cases: [
      {
        case: 'ranking-details-not-record-list',
        base: 'compute-page',
        expect: /结构化明细必须绑定 recordList 字段:reason/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 2), 'details').field = 'reason';
        },
      },
      {
        case: 'ranking-details-item-field-unknown',
        base: 'compute-page',
        expect: /嵌套明细字段 events 不包含项字段:owner/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 2), 'details').titleField = 'owner';
        },
      },
      {
        case: 'ranking-details-item-role-mismatch',
        base: 'compute-page',
        expect: /嵌套明细项字段 impact 的 role 为 measure，此处要求 dimension/,
        mutate: (document): void => {
          recordAt(componentProps(document, 0, 2), 'details').titleField = 'impact';
        },
      },
    ],
  },
  // Explicit negative witnesses for schema-shared component branches rejected by detail semantics.
  {
    id: 'detail-view-component-types',
    description: '详情只允许说明、图表和表格；共享 Schema 其它组件分支有显式拒绝见证',
    valid: ['detail-views'],
    cases: [
      rejectDetailComponent('reportHeader', 'dimension-params-page'),
      rejectDetailComponent('metricCard', 'composite-page'),
      rejectDetailComponent('mapChart', 'map-page'),
      rejectDetailComponent('tabContainer', 'composite-page'),
      rejectDetailComponent('compositeCard', 'composite-page'),
      rejectDetailComponent('rankingCard', 'reference-variants-page'),
      rejectDetailComponent('rankingDetailCard', 'compute-page'),
      rejectDetailComponent('keyValuePanel', 'composite-page'),
      rejectDetailComponent('categoryBreakdown', 'composite-page'),
      rejectDetailComponent('fieldText', 'compute-page'),
      rejectDetailComponent('aiSummary', 'forecast-page'),
      {
        case: 'detail-component-reject-button',
        base: 'reference-conditions-page',
        expect: /详情只允许说明/,
        mutate(document): void {
          const button = structuredClone(firstComponent(document));
          button.id = 'negative-detail-button';
          document.detailViews = [{ id: 'button-detail', mode: 'snapshot', components: [button] }];
        },
      },
    ],
  },
];
