import { walkDocumentComponents } from '../components/component-walk';
import {
  columnConditionPaths,
  columnDefaultPaths,
  columnEnumPaths,
  columnPropertyPaths,
  columnSelectionLevelPaths,
} from '../table/columns';
import {
  componentPaths,
  dataSourcePaths,
  has,
  props,
  record,
  type PageCapabilityDefinition,
} from './helpers';

function hasPinnedText(columns: unknown): boolean {
  return (
    Array.isArray(columns) &&
    columns.some((column: unknown): boolean => {
      const value = record(column);
      return has(record(value?.pinnedTop), 'text') || hasPinnedText(value?.children);
    })
  );
}

export function columnDetailUsed(columns: unknown): boolean {
  return (
    Array.isArray(columns) &&
    columns.some(
      (column: unknown): boolean =>
        has(record(column), 'openDetail') ||
        has(record(column), 'navigate') ||
        columnDetailUsed(record(column)?.children),
    )
  );
}

function sourceNavigationUsed(columns: unknown): boolean {
  return (
    Array.isArray(columns) &&
    columns.some((value: unknown): boolean => {
      const column = record(value);
      return has(column, 'navigateBySource') || sourceNavigationUsed(column?.children);
    })
  );
}

function visitLinkColumns(columns: unknown, path: string, paths: string[]): void {
  if (!Array.isArray(columns)) {
    return;
  }
  columns.forEach((candidate: unknown, index): void => {
    const column = record(candidate);
    if (!column) {
      return;
    }
    const columnPath = `${path}/${index}`;
    if (column.link !== undefined) {
      paths.push(`${columnPath}/link`);
    }
    visitLinkColumns(column.children, `${columnPath}/children`, paths);
  });
}

function tableColumnLinkPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'table') {
      return;
    }
    visitLinkColumns(record(component.props)?.columns, `${path}/props/columns`, paths);
  });
  return paths;
}

function visitNumberRangeColumns(columns: unknown, base: string, paths: string[]): void {
  if (!Array.isArray(columns)) {
    return;
  }
  columns.forEach((value: unknown, index): void => {
    const column = record(value);
    if (!column) {
      return;
    }
    const location = `${base}/${index}`;
    if (record(column.filterable)?.mode === 'numberRange') {
      paths.push(`${location}/filterable/mode`);
    }
    visitNumberRangeColumns(column.children, `${location}/children`, paths);
  });
}

export function numberRangeTablePaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'table') {
      return;
    }
    visitNumberRangeColumns(props(component)?.columns, `${path}/props/columns`, paths);
  });
  return paths;
}

function hasLinkedPinnedColumns(columns: unknown, base: string, paths: string[]): void {
  if (!Array.isArray(columns)) {
    return;
  }
  columns.forEach((candidate: unknown, index): void => {
    const column = record(candidate);
    if (!column) {
      return;
    }
    const location = `${base}/${index}`;
    const pinned = record(column.pinnedTop);
    if (has(pinned, 'sum')) {
      paths.push(`${location}/pinnedTop/sum`);
    }
    if (has(pinned, 'ratio')) {
      paths.push(`${location}/pinnedTop/ratio`);
    }
    hasLinkedPinnedColumns(column.children, `${location}/children`, paths);
  });
}

function pinnedTopLinkedPaths(document: unknown): string[] {
  const paths: string[] = [];
  const dataSources = record(record(document)?.dataSources);
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'table') {
      return;
    }
    const pinned = record(props(component)?.pinnedTop);
    if (has(pinned, 'followFilters')) {
      paths.push(`${path}/props/pinnedTop/followFilters`);
    }
    if (has(pinned, 'byMember')) {
      paths.push(`${path}/props/pinnedTop/byMember`);
    }
    const main = record(component.data)?.main;
    const mainId = typeof main === 'string' ? main : undefined;
    const mainType = mainId ? record(record(dataSources?.[mainId])?.source)?.type : undefined;
    if (pinned && (mainType === 'pagedJoin' || mainType === 'pagedUnion')) {
      paths.push(`${path}/props/pinnedTop`);
    }
    hasLinkedPinnedColumns(props(component)?.columns, `${path}/props/columns`, paths);
  });
  return paths;
}

function tableDefaultSortOrderPaths(document: unknown): string[] {
  const paths: string[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (component.type !== 'table') {
      return;
    }
    const rules = props(component)?.defaultSort;
    if (!Array.isArray(rules)) {
      return;
    }
    rules.forEach((rule: unknown, index): void => {
      if (has(record(rule), 'order')) {
        paths.push(`${path}/props/defaultSort/${index}/order`);
      }
    });
  });
  return paths;
}

export const tableCapabilities = {
  'table-default-sort-order': {
    minor: 150,
    legacyReadable: false,
    description: '表格本地默认排序支持按命名排序表（order）定义自定义业务行序',
    usedAt: tableDefaultSortOrderPaths,
  },
  'table-pinned-top-linked': {
    minor: 144,
    legacyReadable: false,
    description: '置顶汇总支持跟随表头筛选与分页合并源按成员汇总',
    usedAt: pinnedTopLinkedPaths,
  },
  'table-height': {
    minor: 142,
    legacyReadable: false,
    description: '表格可声明屏幕外框总高度',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'height'),
      ).map((path): string => `${path}/props/height`),
  },
  'table-expand': {
    minor: 137,
    legacyReadable: false,
    description: '顶层表格可选择展开至分区整行',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'expand'),
      ).map((path): string => `${path}/props/expand`),
  },
  'table-slot-search': {
    minor: 109,
    legacyReadable: false,
    description: '表格补充数据槽的单字段搜索与行键回查',
    usedAt: (document): string[] =>
      componentPaths(document, (component): boolean => {
        const search = record(record(props(component)?.toolbar)?.search);
        return (
          component.type === 'table' &&
          Array.isArray(search?.options) &&
          search.options.some(
            (option: unknown): boolean => record(record(option)?.field) !== undefined,
          )
        );
      }),
  },
  'table-default-sort': {
    minor: 108,
    legacyReadable: false,
    description: '完整本地表格按最终字段声明初始排序，先排序再分页',
    usedAt: (document): string[] =>
      componentPaths(document, (c): boolean => c.type === 'table' && has(props(c), 'defaultSort')).map(
        (path): string => `${path}/props/defaultSort`,
      ),
  },
  'table-child-optional-key': {
    minor: 105,
    legacyReadable: false,
    description: '只读子表可省略行键并保留重复记录，查询显式声明默认排序',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean =>
          c.type === 'table' &&
          !!record(record(props(c)?.rowExpansion)?.table) &&
          !has(record(record(props(c)?.rowExpansion)?.table), 'rowKey'),
      ).map((path): string => `${path}/props/rowExpansion/table`),
  },
  'table-absolute-display-limit': {
    minor: 119,
    legacyReadable: false,
    description: '表格列按原始绝对值阈值替换主数值展示',
    usedAt: (document): string[] => columnPropertyPaths(document, 'absoluteDisplayLimit'),
  },
  'table-trend-arrows': {
    minor: 99,
    legacyReadable: false,
    description: '表格列独立声明固定或正负映射箭头规则',
    usedAt: (document): string[] => columnPropertyPaths(document, 'arrowRule'),
  },
  'table-filter-search': {
    minor: 112,
    legacyReadable: false,
    description: '表头候选搜索显式配置，静态与动态候选统一支持，新页面默认隐藏',
    usedAt: (document): string[] => columnDefaultPaths(document, ['showSearch']),
  },
  'table-show-select-all': {
    minor: 98,
    legacyReadable: false,
    description: '表头显式配置全选入口，静态和动态候选全选后该列不限',
    usedAt: (document): string[] => columnDefaultPaths(document, ['showSelectAll']),
  },
  'table-selection-level': {
    minor: 95,
    legacyReadable: false,
    description: '表格单元格选择显式写入目标筛选层级',
    usedAt: columnSelectionLevelPaths,
  },
  'table-select-param-initialization': {
    minor: 85,
    legacyReadable: false,
    description: '表头参数初值与显式全选不限',
    usedAt: (document): string[] => columnDefaultPaths(document, ['initialParam', 'allBehavior']),
  },
  'table-select-default-values': {
    minor: 82,
    legacyReadable: false,
    description: '表格 select 列头筛选固定默认选中值',
    usedAt: columnDefaultPaths,
  },
  'table-multiple-pinned-sources': {
    minor: 79,
    legacyReadable: false,
    description: '多条独立汇总查询组成置顶行及固定文字',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean =>
          c.type === 'table' &&
          (has(record(props(c)?.pinnedTop), 'additionalData') || hasPinnedText(props(c)?.columns)),
      ),
  },
  'table-column-enum-values': {
    minor: 80,
    legacyReadable: false,
    description: '表格列前端枚举展示及静态筛选',
    usedAt: columnEnumPaths,
  },
  'table-null-predicate': {
    minor: 76,
    legacyReadable: false,
    description: '表格显式为空条件及后端能力拒绝',
    usedAt: (document): string[] =>
      dataSourcePaths(document, (data): boolean => {
        const predicates = record(record(record(data.source)?.initial)?.view)?.predicates;
        return Array.isArray(predicates) && predicates.some((p: unknown): boolean => record(p)?.op === 'isNull');
      }),
  },
  'table-row-hierarchy-selection': {
    minor: 70,
    legacyReadable: false,
    description: '显式父级定位与层级筛选联动子表格',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'table' && has(record(props(c)?.rowExpansion), 'selection'),
      ).map((p): string => `${p}/props/rowExpansion/selection`),
  },
  'table-private-selection-input': {
    minor: 70,
    legacyReadable: false,
    description: '子表格私有选择输入的明确不适用语义',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean =>
          c.type === 'table' &&
          Object.values(record(record(record(props(c)?.rowExpansion)?.data)?.bindings) ?? {}).some(
            (v): boolean => record(v)?.source === 'selection',
          ),
      ).map((p): string => `${p}/props/rowExpansion/data/bindings`),
  },
  'table-complete-hierarchy-export': {
    minor: 70,
    legacyReadable: false,
    description: '完整父子同工作表缩进 Excel',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'table' && has(record(record(props(c)?.toolbar)?.export), 'rowExpansion'),
      ).map((p): string => `${p}/props/toolbar/export/rowExpansion`),
  },
  'table-pinned-top': {
    minor: 60,
    legacyReadable: false,
    description: '表格独立查询置顶行',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'pinnedTop'),
      ).map((path): string => `${path}/props/pinnedTop`),
  },
  'table-source-navigation': {
    minor: 61,
    legacyReadable: false,
    description: '表格按行来源选择导航',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (c): boolean => c.type === 'table' && sourceNavigationUsed(props(c)?.columns),
      ),
  },
  'conditional-table-columns': {
    minor: 62,
    legacyReadable: false,
    description: '表格字段列及分组列条件显隐',
    usedAt: columnConditionPaths,
  },
  'table-row-ordinal-column': {
    minor: 48,
    legacyReadable: false,
    description: '表格独立序号列，排序筛选后重编号且跨页连续',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean =>
          component.type === 'table' &&
          (has(props(component), 'rowNumber') ||
            has(record(record(props(component)?.rowExpansion)?.table), 'rowNumber')),
      ),
  },
  'table-row-expansion': {
    minor: 44,
    legacyReadable: false,
    description: '单层行内子表格与按父行隔离的查询分页',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'rowExpansion'),
      ),
  },
  'table-search-options': {
    minor: 42,
    legacyReadable: false,
    description: '表格静态搜索选项与所选字段匹配',
    usedAt: (document): string[] => [
      ...componentPaths(
        document,
        (component): boolean =>
          component.type === 'table' &&
          has(record(record(props(component)?.toolbar)?.search), 'options'),
      ),
      ...dataSourcePaths(document, (source): boolean =>
        has(record(record(record(record(source.source)?.initial)?.view)?.search), 'match'),
      ),
    ],
  },
  'table-toolbar': {
    minor: 21,
    description: '表格独立搜索与完整 Excel 导出工具区',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'toolbar'),
      ),
  },
  'table-column-actions': {
    minor: 12,
    description: '表格列独立的导航或详情动作',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && columnDetailUsed(props(component)?.columns),
      ),
  },
  'table-row-kind-field': {
    minor: 0,
    description: '表格按行类别字段套用明细/小计/合计呈现档位(ADR-0049)',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'rowKindField'),
      ).map((path): string => `${path}/props/rowKindField`),
  },
  'table-merge-by': {
    minor: 0,
    description: '表格按字段合并相邻同值单元格(ADR-0049)',
    usedAt: (document): string[] =>
      componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'mergeBy'),
      ).map((path): string => `${path}/props/mergeBy`),
  },
  'table-column-link': {
    minor: 0,
    description: '表格列声明为行点击导航入口(ADR-0049)',
    usedAt: (document): string[] => tableColumnLinkPaths(document),
  },
  'table-embedded': {
    minor: 0,
    description: '表格嵌入式密度与底部渐隐',
    usedAt: (document): string[] => [
      ...componentPaths(
        document,
        (component): boolean => component.type === 'table' && props(component)?.variant === 'embedded',
      ).map((path): string => `${path}/props/variant`),
      ...componentPaths(
        document,
        (component): boolean => component.type === 'table' && has(props(component), 'bottomFade'),
      ).map((path): string => `${path}/props/bottomFade`),
    ],
  },
} satisfies Record<string, PageCapabilityDefinition>;
