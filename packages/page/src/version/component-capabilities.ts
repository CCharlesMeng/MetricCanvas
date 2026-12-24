import { walkDocumentComponents } from '../components/component-walk';
import {
  componentPaths,
  has,
  props,
  record,
  resultFieldPropertyPaths,
  type Json,
  type PageCapabilityDefinition,
} from './helpers';

function metricCardStaticDefinitionPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type === 'metricCard' && has(props(component), 'definition')) {
      paths.push(`${path}/props/definition`);
    }
  });
  return [
    ...paths,
    ...metricCardRowPaths(document, (row): string[] =>
      has(row, 'definition') ? ['/definition'] : [],
    ),
  ];
}

function metricCardTipPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type === 'metricCard' && has(props(component), 'tipCode')) {
      paths.push(`${path}/props/tipCode`);
    }
  });
  return paths;
}

function metricCardRowPaths(
  document: unknown,
  propertyPaths: (row?: Json) => string[],
  groups: ReadonlyArray<'rows' | 'secondaryRows'> = ['rows', 'secondaryRows'],
): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'metricCard') {
      return;
    }
    const metricProps = props(component);
    for (const key of groups) {
      const rows = metricProps?.[key];
      if (!Array.isArray(rows)) {
        continue;
      }
      rows.forEach((row: unknown, index): void => {
        for (const suffix of propertyPaths(record(row))) {
          paths.push(`${path}/props/${key}/${index}${suffix}`);
        }
      });
    }
  });
  return paths;
}

function keyValueItemUnitPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'keyValuePanel') {
      return;
    }
    const items = record(component.props)?.items;
    if (!Array.isArray(items)) {
      return;
    }
    items.forEach((candidate: unknown, index): void => {
      if (has(record(candidate), 'unit')) {
        paths.push(`${path}/props/items/${index}/unit`);
      }
    });
  });
  return paths;
}

function widgetSymbolIconPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    const componentProps = record(component.props);
    if (
      (component.type === 'compositeCard' || component.type === 'keyValuePanel') &&
      has(componentProps, 'titleIcon')
    ) {
      paths.push(`${path}/props/titleIcon`);
    }
    if (component.type !== 'keyValuePanel') {
      return;
    }
    const items = componentProps?.items;
    if (!Array.isArray(items)) {
      return;
    }
    items.forEach((candidate: unknown, index): void => {
      if (has(record(candidate), 'icon')) {
        paths.push(`${path}/props/items/${index}/icon`);
      }
    });
  });
  return paths;
}

function metricRowContextPaths(document: unknown): string[] {
  return metricCardRowPaths(document, (row): string[] => (has(row, 'context') ? ['/context'] : []));
}

function metricRowLinkPaths(document: unknown): string[] {
  return metricCardRowPaths(document, (row): string[] => (has(row, 'link') ? ['/link'] : []));
}

function tabMultiTablePaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'tabContainer') {
      return;
    }
    const tabs = record(component.props)?.tabs;
    if (!Array.isArray(tabs)) {
      return;
    }
    tabs.forEach((candidate: unknown, index): void => {
      if (Array.isArray(record(candidate)?.components)) {
        paths.push(`${path}/props/tabs/${index}/components`);
      }
    });
  });
  return paths;
}

export const componentCapabilities = {
  'metric-card-scroll-to': {
    minor: 147,
    legacyReadable: false,
    description: '指标卡行或子指标变化项点击执行页内锚点滚动定位',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] => {
        const paths: string[] = [];
        if (has(record(row?.action), 'scrollTo')) {
          paths.push('/action/scrollTo');
        }
        const changes = row?.changes;
        if (Array.isArray(changes)) {
          changes.forEach((change: unknown, index): void => {
            if (has(record(record(change)?.action), 'scrollTo')) {
              paths.push(`/changes/${index}/action/scrollTo`);
            }
          });
        }
        return paths;
      }),
  },
  'metric-card-change-action': {
    minor: 146,
    legacyReadable: false,
    description: '指标卡子指标变化项点击切换 Tab 或联动表格表头筛选',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] => {
        const changes = row?.changes;
        if (!Array.isArray(changes)) {
          return [];
        }
        return changes.flatMap((change: unknown, index): string[] =>
          has(record(change), 'action') ? [`/changes/${index}/action`] : [],
        );
      }),
  },
  'metric-card-filter-table': {
    minor: 144,
    legacyReadable: false,
    description: '指标值点击同步目标表格表头筛选',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] =>
        has(record(row?.action), 'filterTable') ? ['/action/filterTable'] : [],
      ),
  },
  'metric-card-value-color-rule': {
    minor: 138,
    legacyReadable: false,
    description: '指标卡主值支持 colorRule 着色',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] => (has(row, 'colorRule') ? ['/colorRule'] : []), [
        'rows',
      ]),
  },
  'metric-card-change-visibility': {
    minor: 136,
    legacyReadable: false,
    description: '指标卡主、次指标行的变化项按展示条件显隐',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] => {
        const changes = row?.changes;
        if (!Array.isArray(changes)) {
          return [];
        }
        return changes.flatMap((change: unknown, index): string[] =>
          has(record(change), 'visibleWhen') ? [`/changes/${index}/visibleWhen`] : [],
        );
      }),
  },
  'metric-card-static-definition': {
    minor: 154,
    legacyReadable: false,
    description: '指标卡及指标行支持静态 definition 说明气泡',
    usedAt: metricCardStaticDefinitionPaths,
  },
  'metric-card-row-definition-tip': {
    minor: 129,
    legacyReadable: false,
    description: '结果字段指标编码与指标行定义气泡',
    usedAt: (document): string[] => [
      ...resultFieldPropertyPaths(document, 'metricCode'),
      ...metricCardRowPaths(document, (row): string[] =>
        has(row, 'showDefinition') ? ['/showDefinition'] : [],
      ),
    ],
  },
  'metric-card-definition-tip': {
    minor: 127,
    legacyReadable: false,
    description: '指标卡定义气泡',
    usedAt: metricCardTipPaths,
  },
  'metric-card-select-tab': {
    minor: 126,
    legacyReadable: false,
    description: '指标值切换同页 Tab',
    usedAt: (document): string[] =>
      metricCardRowPaths(document, (row): string[] =>
        has(record(row?.action), 'selectTab') ? ['/action/selectTab'] : [],
      ),
  },
  'metric-primary-details': {
    minor: 65,
    legacyReadable: false,
    description: '单一主指标与多行小字号次级指标，同排卡片等高',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'metricCard' && props(component)?.variant === 'primaryDetail',
      ),
  },
  'composite-filter-toolbar': {
    minor: 63,
    legacyReadable: false,
    description: '组合卡内左侧按钮与右侧多个下拉的筛选工具栏',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'compositeCard' && props(c)?.filterLayout === 'toolbar',
      ),
  },
  'ai-summary-container-scope': {
    minor: 58,
    legacyReadable: false,
    description: 'AI 总结组合卡准入、显式所在区域与顶部结构约束',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        if (component.type === 'aiSummary') {
          return has(props(component), 'scope');
        }
        const children = props(component)?.components;
        return (
          component.type === 'compositeCard' &&
          Array.isArray(children) &&
          children.some((child: unknown): boolean => record(child)?.type === 'aiSummary')
        );
      }),
  },
  'ai-summary-body-routing': {
    minor: 54,
    legacyReadable: false,
    description: 'AI 总结由非空 body 直接决定展示，无正文时动态生成',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        if (component.type !== 'aiSummary') {
          return false;
        }
        const config = props(component);
        if (!has(config, 'body')) {
          return config?.mode === 'provided';
        }
        if (config?.mode !== 'provided') {
          return true;
        }
        return [
          'promptTemplate',
          'relatedDataSources',
          'relatedDataSource',
          'relatedData',
          'relatedSections',
          'initial',
        ].some((key): boolean => has(config, key));
      }),
  },
  'ai-summary-plural-source-references': {
    minor: 53,
    legacyReadable: false,
    description: 'AI 总结数据源数组采用复数 relatedDataSources',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'aiSummary' && has(props(c), 'relatedDataSources'),
      ),
  },
  'ai-summary-source-references': {
    minor: 52,
    legacyReadable: false,
    description: 'AI 总结直接引用页面数据源 ID',
    usedAt: (document): string[] =>
      componentPaths(document, (c): boolean => c.type === 'aiSummary' && has(props(c), 'relatedDataSource')),
  },
  'ai-summary-report-modes': {
    minor: 51,
    legacyReadable: false,
    description: 'Report 双模式区域 AI 总结与会话缓存',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean =>
          c.type === 'aiSummary' &&
          ['mode', 'body', 'initial', 'relatedSections'].some((key): boolean => has(props(c), key)),
      ),
  },
  'tab-content-layout': {
    minor: 49,
    legacyReadable: false,
    description: 'Tab 混合内容、显式栅格与按需呈现',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        if (component.type !== 'tabContainer') {
          return false;
        }
        const config = props(component);
        return (
          has(config, 'contentLayout') ||
          (Array.isArray(config?.tabs) &&
            config.tabs.some((item: unknown): boolean => {
              const tab = record(item);
              const children = tab?.component ? [tab.component] : tab?.components;
              return (
                Array.isArray(children) && children.some((child: unknown): boolean => record(child)?.type !== 'table')
              );
            }))
        );
      }),
  },
  'metric-card-before': {
    minor: 34,
    description: 'Dashboard 指标卡前置连接文字与双侧受控间距',
    legacyReadable: false,
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => has(record(component.layout), 'before')).map(
        (path): string => `${path}/layout/before`,
      ),
  },
  'tab-url-initial-state': {
    minor: 33,
    description: 'Tab 容器通过显式 URL 参数初始化活动页签',
    legacyReadable: false,
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'tabContainer' && has(props(component), 'initialTabUrlParam'),
      ).map((path): string => `${path}/props/initialTabUrlParam`),
  },
  'project-detail-restoration-variants': {
    minor: 0,
    description: '项目详情页还原专用的组件呈现档',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        const variant = props(component)?.variant;
        return (
          (component.type === 'reportHeader' && variant === 'projectDetail') ||
          (component.type === 'keyValuePanel' &&
            (variant === 'detailSummary' || variant === 'detailNormMatrix')) ||
          (component.type === 'compositeCard' && variant === 'projectNorms') ||
          (component.type === 'table' && variant === 'forecastMatrix') ||
          (component.type === 'fieldText' &&
            (variant === 'narrativeShort' ||
              variant === 'narrativeMeeting' ||
              variant === 'narrativeRisk' ||
              variant === 'narrativeProgress'))
        );
      }).map((path): string => `${path}/props/variant`),
  },
  'key-value-panel-six-columns': {
    minor: 0,
    description: 'key-value 信息面板的六列排布',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'keyValuePanel' && props(component)?.columns === 6,
      ).map((path): string => `${path}/props/columns`),
  },
  'key-value-panel-component': {
    minor: 0,
    description: 'key-value 信息面板组件',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => component.type === 'keyValuePanel'),
  },
  'field-text-component': {
    minor: 0,
    description: '字段绑定长文本组件',
    usedAt: (document): string[] => componentPaths(document, (component): boolean => component.type === 'fieldText'),
  },
  'tab-container-component': {
    minor: 0,
    description: 'Tab 容器组件',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => component.type === 'tabContainer'),
  },
  'composite-card-component': {
    minor: 0,
    description: '组合卡:组件级分组容器(ADR-0053)',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => component.type === 'compositeCard'),
  },
  'category-breakdown-component': {
    minor: 0,
    description: '分类明细组件(ADR-0053)',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => component.type === 'categoryBreakdown'),
  },
  'key-value-panel-single-column': {
    minor: 0,
    description: 'key-value 信息面板的单列排布',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'keyValuePanel' && props(component)?.columns === 1,
      ).map((path): string => `${path}/props/columns`),
  },
  'metric-row-context': {
    minor: 0,
    description: '指标行与主值同排的短上下文',
    usedAt: (document): string[] => metricRowContextPaths(document),
  },
  'composite-card-compact': {
    minor: 0,
    description: '组合卡紧凑呈现档',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'compositeCard' && props(component)?.variant === 'compact',
      ).map((path): string => `${path}/props/variant`),
  },
  'tab-container-compact': {
    minor: 0,
    description: 'Tab 容器紧凑呈现档',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'tabContainer' && props(component)?.variant === 'compact',
      ).map((path): string => `${path}/props/variant`),
  },
  'key-value-item-unit': {
    minor: 0,
    description: '信息面板条目的展示单位',
    usedAt: (document): string[] => keyValueItemUnitPaths(document),
  },
  'widget-symbol-icons': {
    minor: 0,
    description: '组合卡和信息面板的受控语义图标',
    usedAt: (document): string[] => widgetSymbolIconPaths(document),
  },
  'metric-row-link': {
    minor: 0,
    description: '指标行的显式非空值导航入口',
    usedAt: (document): string[] => metricRowLinkPaths(document),
  },
  'tab-container-multi-table': {
    minor: 0,
    description: 'Tab item 按顺序承载非空表格列表',
    usedAt: (document): string[] => tabMultiTablePaths(document),
  },
  'tab-container-analysis-stack': {
    minor: 0,
    description: 'Tab 容器的分析表格堆叠呈现档',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'tabContainer' && props(component)?.variant === 'analysisStack',
      ).map((path): string => `${path}/props/variant`),
  },
  'composite-card-metric-grid': {
    minor: 0,
    description: '组合卡的紧凑指标网格呈现档',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'compositeCard' && props(component)?.variant === 'metricGrid',
      ).map((path): string => `${path}/props/variant`),
  },
} satisfies Record<string, PageCapabilityDefinition>;
