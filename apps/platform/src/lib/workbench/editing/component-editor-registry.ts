import type { Component } from '../../page-bridge';

export type ComponentType = Component['type'];
export type TitleAccess = 'props.title' | 'props.identity.title' | 'none';
export type EditSupportLevel = 'full' | 'partial' | 'summary';
export type DataTabKind = 'none' | 'data' | 'controls';

export interface ComponentEditorSpec {
  readonly type: ComponentType;
  readonly titleAccess: TitleAccess;
  readonly resizable: boolean;
  readonly dataTab: DataTabKind;
  readonly dataTabLabel: '数据' | '控件' | null;
  readonly editLevel: EditSupportLevel;
  /** Schema scalar keys suppressed from generic auto-controls (e.g. chart value duplicates or internal tokens). */
  readonly hiddenScalarKeys: readonly string[];
  /** Keys owned by specialized sub-editors so generic scalar renderer skips them. */
  readonly specializedKeys: readonly string[];
  /** Concise capability description used in coverage matrix & audits. */
  readonly capabilitySummary: string;
}

/**
 * Compile-time exhaustive editor specification across all 20 MetricCanvas components.
 * Adding a new component type to `@metriccanvas/page` fails `pnpm check` here until classified.
 */
export const COMPONENT_EDITOR_REGISTRY: Record<ComponentType, ComponentEditorSpec> = {
  iocHeader: {
    type: 'iocHeader',
    titleAccess: 'props.identity.title',
    resizable: false,
    dataTab: 'controls',
    dataTabLabel: '控件',
    editLevel: 'full',
    hiddenScalarKeys: [],
    specializedKeys: ['note', 'readOnly'],
    capabilitySummary: '页头标题/备注/密度/排版/返回按钮 + 顶栏控件与筛选开关',
  },
  reportHeader: {
    type: 'reportHeader',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'controls',
    dataTabLabel: '控件',
    editLevel: 'full',
    hiddenScalarKeys: ['subtitleFormat', 'decoration'],
    specializedKeys: [],
    capabilitySummary: '报告标题/副标题/角标/导出按钮 + 报告日期筛选配置',
  },
  table: {
    type: 'table',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'full',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '表格样式 + 钻取式列编辑/排序/固定/点击联动 + 置顶行保护',
  },
  barChart: {
    type: 'barChart',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'full',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '柱状图样式 + 钻取式系列与常量参考线编辑',
  },
  lineChart: {
    type: 'lineChart',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'full',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '折线图样式 + 钻取式系列与常量参考线编辑',
  },
  pieChart: {
    type: 'pieChart',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'full',
    hiddenScalarKeys: ['format', 'unit', 'currency'],
    specializedKeys: [],
    capabilitySummary: '环形内径/引导线/排序 + 数值取值与格式编辑',
  },
  metricCard: {
    type: 'metricCard',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'full',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '指标卡风格/排布/趋势箭头 + 钻取式主次指标行编辑',
  },
  mapChart: {
    type: 'mapChart',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: ['format', 'unit', 'currency'],
    specializedKeys: [],
    capabilitySummary: '地图范围/标点样式 + 主数值/提示项/摘要取值 + 高级配置保护',
  },
  gauge: {
    type: 'gauge',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: ['format', 'unit', 'currency'],
    specializedKeys: [],
    capabilitySummary: '最小/最大值/标签 + 数值取值与格式编辑',
  },
  button: {
    type: 'button',
    titleAccess: 'none',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '按钮文字编辑（无标题属性）+ 点击动作保护',
  },
  filterGroup: {
    type: 'filterGroup',
    titleAccess: 'none',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '关联筛选器/展示形态/对齐方式（无标题属性）',
  },
  text: {
    type: 'text',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: ['bodyFormat'],
    specializedKeys: [],
    capabilitySummary: '文本标题/正文/风格/最大行宽 + 富文本片段保护',
  },
  fieldText: {
    type: 'fieldText',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '字段文本标题/展示风格 + 字段绑定保护',
  },
  aiSummary: {
    type: 'aiSummary',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: ['scope'],
    specializedKeys: [],
    capabilitySummary: '智能总结标题/模式/正文/提示词 + 关联范围保护',
  },
  tabContainer: {
    type: 'tabContainer',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: ['contentLayout'],
    specializedKeys: [],
    capabilitySummary: '标签页容器标题/风格/默认标签 + 子标签结构保护',
  },
  compositeCard: {
    type: 'compositeCard',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'none',
    dataTabLabel: null,
    editLevel: 'partial',
    hiddenScalarKeys: ['filterLayout'],
    specializedKeys: [],
    capabilitySummary: '复合卡片标题/图标/样式/分隔线 + 嵌套子组件保护',
  },
  keyValuePanel: {
    type: 'keyValuePanel',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '键值对面板标题/风格 + 条目定义保护',
  },
  categoryBreakdown: {
    type: 'categoryBreakdown',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '分类占比卡标题/色块开关 + 字段绑定保护',
  },
  rankingCard: {
    type: 'rankingCard',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'summary',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '排行卡片标题/列宽/数据源 + 排行字段保护',
  },
  rankingDetailCard: {
    type: 'rankingDetailCard',
    titleAccess: 'props.title',
    resizable: true,
    dataTab: 'data',
    dataTabLabel: '数据',
    editLevel: 'partial',
    hiddenScalarKeys: [],
    specializedKeys: [],
    capabilitySummary: '排行明细卡标题/指标名/色调 + 明细项保护',
  },
};

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

export function editorSpecOf(type: string): ComponentEditorSpec | null {
  if (!Object.hasOwn(COMPONENT_EDITOR_REGISTRY, type)) {
    return null;
  }
  return COMPONENT_EDITOR_REGISTRY[type as ComponentType];
}

/** Reads the plain string title of any component using its canonical titleAccess path. */
export function readComponentTitle(component: Record<string, unknown>): string | null {
  const type = typeof component.type === 'string' ? component.type : '';
  const props = asRecord(component.props);
  if (!props) {
    return null;
  }
  const access = editorSpecOf(type)?.titleAccess ?? 'props.title';
  if (access === 'none') {
    return null;
  }
  const rawTitle = access === 'props.identity.title' ? asRecord(props.identity)?.title : props.title;
  return typeof rawTitle === 'string' ? rawTitle : null;
}

/** Detects whether a component title is backed by a dynamic TextValue object rather than plain string. */
export function hasDynamicComponentTitle(
  type: string,
  props: Record<string, unknown> | null,
): boolean {
  if (!props) {
    return false;
  }
  const access = editorSpecOf(type)?.titleAccess ?? 'props.title';
  if (access === 'none') {
    return false;
  }
  const rawTitle = access === 'props.identity.title' ? asRecord(props.identity)?.title : props.title;
  return rawTitle !== null && typeof rawTitle === 'object';
}

/** Detects legacy root `iocHeader` or `dashboardToolbar` pages not yet migrated to a section component. */
export function hasLegacyRootHeader(document: Record<string, unknown> | null): boolean {
  if (!document) {
    return false;
  }
  const sections = Array.isArray(document.sections) ? document.sections : [];
  const firstSection = asRecord(sections[0]);
  const firstComp = Array.isArray(firstSection?.components)
    ? asRecord(firstSection.components[0])
    : null;
  if (firstComp?.type === 'iocHeader') {
    return false;
  }
  if (asRecord(document.iocHeader) !== null) {
    return true;
  }
  const toolbar = document.dashboardToolbar;
  return toolbar !== undefined && toolbar !== 'hidden';
}
