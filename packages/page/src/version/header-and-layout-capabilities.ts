import { walkDocumentComponents } from '../components/component-walk';
import { headerDeclarations } from '../ioc/header-binding';
import { declaredNavigationTargets } from '../components/navigate';
import type { Page } from '../page-types';
import {
  arrayValue,
  componentPaths,
  containsMissingText,
  containsPresentationKey,
  findPaths,
  has,
  props,
  record,
  type Json,
  type PageCapabilityDefinition,
} from './helpers';
import { columnDetailUsed } from './table-capabilities';

function officeNavigationPaths(document: unknown): string[] {
  return headerDeclarations(document).flatMap(({ props: headerProps, path }): string[] => {
    if (!Array.isArray(headerProps.components)) {
      return [];
    }
    return headerProps.components.flatMap((value: unknown, index): string[] => {
      const control = record(value);
      return control?.type === 'regionFilter' && has(record(control.props), 'officeNavigate')
        ? [`${path}/components/${index}/props/officeNavigate`]
        : [];
    });
  });
}

function componentLayerPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (has(record(component.layout), 'layer')) {
      paths.push(`${path}/layout/layer`);
    }
  });
  return paths;
}

function sectionColumnTrackPaths(document: unknown): string[] {
  const sections = record(document)?.sections;
  if (!Array.isArray(sections)) {
    return [];
  }
  return sections.flatMap((candidate: unknown, index): string[] =>
    has(record(candidate), 'columnTracks') ? [`/sections/${index}/columnTracks`] : [],
  );
}

function detailTitlePaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    paths.push(
      ...findPaths(component.props, (value): boolean => has(record(value.openDetail), 'title')).map(
        (location): string => `${path}/props${location}/openDetail/title`,
      ),
    );
  });
  return [...new Set(paths)];
}

function collectPresentationNodeKeys(value: unknown, path: string, found: string[]): void {
  const node = record(value);
  if (!node) {
    return;
  }
  for (const key of ['visibleWhen', 'enabledWhen', 'rowVisibleWhen']) {
    if (has(node, key)) {
      found.push(`${path}/${key}`);
    }
  }
}

function collectPresentationEntries(value: unknown, path: string, found: string[]): void {
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index): void =>
      collectPresentationEntries(item, `${path}/${index}`, found),
    );
    return;
  }
  const obj = record(value);
  if (!obj) {
    return;
  }
  collectPresentationNodeKeys(obj, path, found);
  if (has(obj, 'writeFilter') && has(obj, 'value')) {
    found.push(`${path}/value`);
  }
  for (const key of ['navigate', 'openDetail', 'selection', 'children', 'search', 'export']) {
    if (has(obj, key)) {
      collectPresentationEntries(obj[key], `${path}/${key}`, found);
    }
  }
}

function presentationCapabilityPaths(document: unknown): string[] {
  const found: string[] = [];
  const root = record(document);
  if (!root) {
    return found;
  }
  for (const key of ['sections', 'filters', 'sectionGroups']) {
    const nodes = root[key];
    if (Array.isArray(nodes)) {
      nodes.forEach((node: unknown, index): void =>
        collectPresentationNodeKeys(node, `/${key}/${index}`, found),
      );
    }
  }
  walkDocumentComponents(document, (node, path): void => {
    collectPresentationNodeKeys(node, path, found);
    const componentProps = record(node.props);
    if (!componentProps) {
      return;
    }
    if (node.type === 'button') {
      found.push(`${path}/type`);
    }
    collectPresentationNodeKeys(componentProps, `${path}/props`, found);
    for (const key of ['actions', 'action', 'tabs', 'links', 'toolbar', 'columns']) {
      collectPresentationEntries(componentProps[key], `${path}/props/${key}`, found);
    }
    if (node.type === 'text' && has(componentProps, 'parts')) {
      found.push(`${path}/props/parts`);
      collectPresentationEntries(componentProps.parts, `${path}/props/parts`, found);
    }
  });
  return found;
}

function standardHeaderControlPaths(document: unknown): string[] {
  return headerDeclarations(document).flatMap(({ props: headerProps, path }): string[] => {
    if (!Array.isArray(headerProps.components)) {
      return [];
    }
    return headerProps.components.flatMap((value: unknown, index): string[] => {
      const control = record(value);
      return control?.type === 'periodFilter' || control?.type === 'keyOfficeFilter'
        ? [`${path}/components/${index}/type`]
        : [];
    });
  });
}

function currencyHeaderControlPaths(document: unknown): string[] {
  return headerDeclarations(document).flatMap(({ props: headerProps, path }): string[] => {
    if (!Array.isArray(headerProps.components)) {
      return [];
    }
    return headerProps.components.flatMap((value: unknown, index): string[] => {
      const control = record(value);
      return control?.type === 'currencyFilter' ? [`${path}/components/${index}/type`] : [];
    });
  });
}

function hasUnifiedPageHeaderFeatures(
  page: Json,
  header: Json,
  presentation?: Json,
): boolean {
  if (has(header, 'readOnly') || has(header, 'note') || has(presentation, 'layout')) {
    return true;
  }
  if (presentation?.collapse === 'overflow') {
    return true;
  }
  return page.layout === 'dashboard' && !has(page, 'dashboardToolbar');
}

export const headerAndLayoutCapabilities = {
  'ioc-header-currency-filter': {
    minor: 153,
    legacyReadable: false,
    description: 'IOC 页头内置币种切换筛选（currencyFilter）标准控件',
    usedAt: currencyHeaderControlPaths,
  },
  'ioc-header-standard-filters': {
    minor: 148,
    legacyReadable: false,
    description: 'IOC 页头内置期间筛选（periodFilter）与重点国代筛选（keyOfficeFilter）标准控件',
    usedAt: standardHeaderControlPaths,
  },
  'page-i18n': {
    minor: 143,
    legacyReadable: false,
    description: '顶层可选 i18n 自包含页面多语言译文（ADR-0133）',
    usedAt: (document: unknown): string[] => (has(record(document), 'i18n') ? ['/i18n'] : []),
  },
  'ioc-header-title-navigation': {
    minor: 115,
    legacyReadable: false,
    description: 'IOC 页头标题复用普通 URL 导航及页面参数、筛选传参',
    usedAt: (document): string[] =>
      headerDeclarations(document)
        .filter((header): boolean => has(record(header.props.identity), 'titleNavigate'))
        .map((header): string => `${header.path}/identity/titleNavigate`),
  },
  'ioc-region-office-navigation': {
    minor: 121,
    legacyReadable: false,
    description: 'IOC Region 选中代表处时按来源页声明跨页下钻',
    usedAt: officeNavigationPaths,
  },
  'detail-title': {
    minor: 106,
    legacyReadable: false,
    description: '详情标题拼接固定文字和当前行的多个字段',
    usedAt: detailTitlePaths,
  },
  'ioc-header-back-hidden': {
    minor: 111,
    legacyReadable: false,
    description: 'IOC 页头显式 back:false 隐藏返回；auto 废弃并兼容为 true',
    usedAt: (document): string[] =>
      headerDeclarations(document)
        .filter((header): boolean => header.props.back === false)
        .map((header): string => `${header.path}/back`),
  },
  'ioc-header-auto-back': {
    minor: 96,
    legacyReadable: false,
    description: 'IOC 页头旧 auto 声明兼容读取，运行行为等同 back:true',
    usedAt: (document): string[] =>
      headerDeclarations(document)
        .filter((header): boolean => header.props.back === 'auto')
        .map((header): string => `${header.path}/back`),
  },
  'ioc-header-controls': {
    minor: 91,
    legacyReadable: false,
    description: 'IOC 页头组合筛选控件及内置 RegionFilter',
    usedAt: (document): string[] =>
      componentPaths(document, (c): boolean => c.type === 'iocHeader' && has(props(c), 'components')).map(
        (path): string => `${path}/props/components`,
      ),
  },
  'ioc-header-filter-rows': {
    minor: 135,
    legacyReadable: false,
    description: 'IOC 页头为已认领的筛选声明独立呈现行',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'iocHeader' && has(props(component), 'filterRows'),
      ).map((path): string => `${path}/props/filterRows`),
  },
  'ioc-header-component': {
    minor: 81,
    legacyReadable: false,
    description: 'IOC 页头作为首分区首组件',
    usedAt: (document): string[] => componentPaths(document, (c): boolean => c.type === 'iocHeader'),
  },
  'filter-group-optional-select': {
    minor: 154,
    legacyReadable: false,
    description: '固定选项独立筛选下拉允许省略 default 或置空以默认不选中',
    usedAt: (document): string[] => {
      const filters = record(document)?.filters;
      if (!Array.isArray(filters)) {
        return [];
      }
      const emptyDefaultIds = new Set(
        filters
          .filter((item: unknown): boolean => {
            const filter = record(item);
            if (!filter || filter.type !== 'dimension' || typeof filter.id !== 'string') {
              return false;
            }
            return (
              filter.default === undefined ||
              (Array.isArray(filter.default) && filter.default.length === 0)
            );
          })
          .map((item: unknown): string => String(record(item)?.id)),
      );
      return componentPaths(document, (c): boolean => {
        if (c.type !== 'filterGroup') {
          return false;
        }
        const control = props(c);
        return (
          control?.display === 'select' &&
          Array.isArray(control.options) &&
          typeof control.filterId === 'string' &&
          emptyDefaultIds.has(control.filterId)
        );
      });
    },
  },
  'filter-group-presentation': {
    minor: 47,
    legacyReadable: false,
    description: '独立固定单选筛选的下拉呈现与左右对齐',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'filterGroup' && (has(props(c), 'display') || has(props(c), 'align')),
      ),
  },
  'filter-group': {
    minor: 45,
    legacyReadable: false,
    description: 'Dashboard 独立固定单选筛选按钮组及组合卡图表，可控制多个组件并复用统一显隐',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        if (component.type === 'filterGroup') {
          return true;
        }
        const children = props(component)?.components;
        return (
          component.type === 'compositeCard' &&
          Array.isArray(children) &&
          children.some((child: unknown): boolean =>
            ['barChart', 'lineChart', 'mapChart'].includes(String(record(child)?.type)),
          )
        );
      }),
  },
  'unified-page-header': {
    minor: 41,
    description: '唯一页头实现及行内布局、更多筛选和只读说明',
    usedAt: (document): string[] => {
      const page = record(document);
      const header = record(page?.iocHeader);
      const presentation = record(header?.presentation);
      if (!page || !header) {
        return [];
      }
      return hasUnifiedPageHeaderFeatures(page, header, presentation) ? ['/iocHeader'] : [];
    },
  },
  'navigation-inputs': {
    minor: 40,
    description: '显式跨页传值与目标输入契约验证',
    usedAt: (document): string[] => {
      const paths: string[] =
        record(document)?.strictURLInputs === true ? ['/strictURLInputs'] : [];
      walkDocumentComponents(document, (component, path): void => {
        const page = { sections: [{ components: [component] }] } as unknown as Page;
        if (
          declaredNavigationTargets(page).some((target): boolean => target?.validateTargetInputs === true)
        ) {
          paths.push(path);
        }
      });
      return paths;
    },
  },
  'ioc-header': {
    minor: 36,
    description: '页级 IOC 身份、筛选归属与实际首行折叠',
    usedAt: (document): string[] => (has(record(document), 'iocHeader') ? ['/iocHeader'] : []),
  },
  'report-header-export-buttons': {
    minor: 31,
    description: 'Report 统一导出按钮，按格式配置名称、文件名和渲染倍率',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'reportHeader' && has(props(component), 'exportButtons'),
      ),
  },
  'report-header-png-export': {
    minor: 30,
    description: 'Report 单张高清PNG导出',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'reportHeader' && has(props(component), 'pngExport'),
      ),
  },
  'report-header-pdf-export': {
    minor: 28,
    description: 'Report 页头内置 PDF 下载及可配置按钮文字和文件名',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'reportHeader' && has(props(component), 'pdfExport'),
      ),
  },
  'explicit-value-colors': {
    minor: 16,
    description: '数字展示位置显式声明固定颜色或正负颜色映射',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          (component.type === 'table' || component.type === 'metricCard') &&
          containsPresentationKey(props(component), 'colorRule'),
      ),
  },
  'binding-missing-text': {
    minor: 12,
    description: '字段绑定的缺失值展示文案',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => containsMissingText(props(component))),
  },
  'detail-views': {
    minor: 12,
    description: '复用图表和表格的单层受控详情视图',
    usedAt: (document): string[] =>
      has(record(document), 'detailViews')
        ? ['/detailViews']
        : componentPaths(
            document,
            (component): boolean =>
              (arrayValue(props(component)?.actions) ?? []).some((action): boolean =>
                has(record(record(action)?.openDetail), 'view'),
              ) || columnDetailUsed(props(component)?.columns),
          ),
  },
  'section-navigation': {
    minor: 12,
    description: '内容分区组切换与章节锚点',
    usedAt: (document): string[] =>
      ['sectionGroups', 'defaultSectionGroup', 'sectionGroupParam', 'sectionAnchors']
        .filter((key): boolean => has(record(document), key))
        .map((key): string => `/${key}`),
  },
  'open-detail-action': {
    minor: 10,
    description: '组件点击在页内打开详情浮层',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean =>
        (arrayValue(props(component)?.actions) ?? []).some((a): boolean => has(record(a), 'openDetail')),
      ).map((path): string => `${path}/props/actions`),
  },
  'page-layout': {
    minor: 1,
    description: '顶层 layout:页面布局形态的规范字段',
    usedAt: (document): string[] => (record(document)?.layout !== undefined ? ['/layout'] : []),
  },
  'page-layout-form': {
    minor: 0,
    description: '顶层 layoutForm:页面布局形态(看板满宽 / 报表定宽)',
    usedAt: (document): string[] => (typeof record(document)?.layoutForm === 'string' ? ['/layoutForm'] : []),
  },
  'dashboard-toolbar-visibility': {
    minor: 0,
    description: '顶层 dashboardToolbar:显式关闭 dashboard 统一工具栏',
    usedAt: (document): string[] =>
      typeof record(document)?.dashboardToolbar === 'string' ? ['/dashboardToolbar'] : [],
  },
  'component-backdrop-layer': {
    minor: 0,
    description: '组件 layout.layer:分区内叠放层,组件铺满分区置于其余组件之下',
    usedAt: (document): string[] => componentLayerPaths(document),
  },
  'section-column-tracks': {
    minor: 0,
    description: '内容分区的受控列轨权重(ADR-0054)',
    usedAt: (document): string[] => sectionColumnTrackPaths(document),
  },
  'dashboard-toolbar-compact-read-only': {
    minor: 0,
    description: 'dashboard 紧凑页头与只读筛选说明',
    usedAt: (document): string[] =>
      record(document)?.dashboardToolbar && typeof record(document)?.dashboardToolbar === 'object'
        ? ['/dashboardToolbar']
        : [],
  },
  'conditional-presentation': {
    minor: 35,
    legacyReadable: false,
    description: '统一条件显隐、按钮与正文片段',
    usedAt(document: unknown): string[] {
      return presentationCapabilityPaths(document);
    },
  },
} satisfies Record<string, PageCapabilityDefinition>;
