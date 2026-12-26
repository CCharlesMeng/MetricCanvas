import type { TypedError } from '../errors';

export const ALLOWED_CHART_OPTION_ROOTS: readonly string[] = [
  'color',
  'backgroundColor',
  'textStyle',
  'grid',
  'legend',
  'tooltip',
  'xAxis',
  'yAxis',
  'series',
  'animation',
  'animationDuration',
  'animationDurationUpdate',
  'animationEasing',
  'animationEasingUpdate',
  'animationDelay',
  'animationDelayUpdate',
  'stateAnimation',
];

const ALLOWED_ROOTS_SUMMARY = ALLOWED_CHART_OPTION_ROOTS.join(', ');

interface ChartOptionDiagnosticSpec {
  code: string;
  hint: string;
  fixOptions: readonly [string, string];
  allowedValues?: ReadonlyArray<string>;
}

export function chartOptionIssue(
  path: string,
  message: string,
  spec: ChartOptionDiagnosticSpec,
): TypedError {
  return {
    type: 'CHART_OPTION_ERROR',
    path,
    message,
    code: spec.code,
    ...(spec.allowedValues ? { allowedValues: spec.allowedValues } : {}),
    hint: spec.hint,
    fixOptions: spec.fixOptions,
  };
}

export function unsupportedRootIssue(path: string, key: string): TypedError {
  const message = `不支持的 ECharts 根入口：${key}；只开放呈现扩展`;
  if (key === 'title') {
    return chartOptionIssue(path, message, {
      code: 'CHART_OPTION_UNSUPPORTED_ROOT',
      allowedValues: ALLOWED_CHART_OPTION_ROOTS,
      hint: '图表标题由组件顶层 props.title 统一管理，echartsOption 不开放 title 根入口',
      fixOptions: [
        '删除 echartsOption.title，改在组件顶层 props.title 声明标题',
        '或移除标题由所属分区 title 承接',
      ],
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_UNSUPPORTED_ROOT',
    allowedValues: ALLOWED_CHART_OPTION_ROOTS,
    hint: `echartsOption 仅开放 17 个呈现根入口：${ALLOWED_ROOTS_SUMMARY}`,
    fixOptions: [
      `删除不支持的根入口 echartsOption.${key}，仅保留允许的 17 个呈现根入口（${ALLOWED_ROOTS_SUMMARY}）`,
      '或移除 props.echartsOption，改用组件顶层 props 声明呈现配置',
    ],
  });
}

type ForbiddenGuidance = (key: string) => {
  hint: string;
  fixOptions: readonly [string, string];
};

const FORBIDDEN_GUIDANCE_GROUPS: readonly [readonly string[], ForbiddenGuidance][] = [
  [
    ['markLine', 'markPoint', 'markArea'],
    (key): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: `参考线或标注区域不支持通过 echartsOption.${key} 注入，请改用组件常量系列`,
      fixOptions: [
        `删除 echartsOption 中的 ${key}，改在 props.series[] 新增 { "value": <常量>, "label": "..." } 常量参考线`,
        '或移除参考线保持纯净数据图',
      ],
    }),
  ],
  [
    ['yAxisIndex', 'xAxisIndex'],
    (key): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: `坐标轴分配由组件顶层 props.dualAxis 与 series[].axis 控制，禁止手写 ${key}`,
      fixOptions: [
        `删除 ${key}，改设 props.dualAxis: true（barChart 同步在 props.series[] 声明 axis: "primary" | "secondary"）`,
        '或保持单轴显示，或拆分为两张独立图表',
      ],
    }),
  ],
  [
    ['stack', 'stackStrategy', 'stackOrder'],
    (key): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: `堆叠能力由组件顶层 props.stacked 控制，禁止在 echartsOption 中声明 ${key}`,
      fixOptions: [
        `删除 echartsOption 中的 ${key}，改设 props.stacked: true（barChart 可配合 series[].stackOrder 控制堆叠顺序）`,
        '或保持普通分组柱图/折线图',
      ],
    }),
  ],
  [
    ['valueFormatter'],
    (): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: '数值格式化须通过组件字段绑定 format 或数据源字段契约 defaultFormat 声明，禁止使用 valueFormatter',
      fixOptions: [
        '删除 valueFormatter，改在 props.series[].format 或数据源 fields[].defaultFormat 声明标准格式枚举',
        '或移除自定义格式沿用字段契约默认格式',
      ],
    }),
  ],
  [
    ['data', 'dataset', 'encode', 'dimensions'],
    (key): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: `数据行与维度绑定由 data.main、props.xField/categoryField 与 props.series[] 托管，禁止在 echartsOption 中声明 ${key}`,
      fixOptions: [
        `删除 echartsOption 中的 ${key}，数据绑定一律通过 data.main + props.xField/categoryField + props.series[] 完成`,
        '或清空该 echartsOption 节点改用组件默认渲染',
      ],
    }),
  ],
  [
    ['toolbox', 'silent'],
    (key): { hint: string; fixOptions: readonly [string, string] } => ({
      hint: `${key} 属于交互与工具栏控制键，由统一运行时托管，禁止在 echartsOption 中覆写`,
      fixOptions: [
        `直接删除 echartsOption 中的 ${key}`,
        '或移除该 echartsOption 节点沿用统一运行时默认交互',
      ],
    }),
  ],
];

const FORBIDDEN_GUIDANCE_MAP = new Map<string, ForbiddenGuidance>(
  FORBIDDEN_GUIDANCE_GROUPS.flatMap(([keys, guidance]) =>
    keys.map((key): [string, ForbiddenGuidance] => [key, guidance]),
  ),
);

export function forbiddenKeyIssue(path: string, key: string): TypedError {
  const message = `禁止覆盖引擎数据、结构、交互或资源路径：${key}`;
  const matched = FORBIDDEN_GUIDANCE_MAP.get(key);
  if (matched) {
    return chartOptionIssue(path, message, {
      code: 'CHART_OPTION_FORBIDDEN_KEY',
      ...matched(key),
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_FORBIDDEN_KEY',
    hint: `echartsOption 禁止覆盖引擎数据、结构、交互或外部资源键 "${key}"`,
    fixOptions: [
      `删除禁用键 "${key}"，改用组件顶层 props 或受控样式键完成呈现调整`,
      '或移除对应 echartsOption 节点沿用图表默认呈现',
    ],
  });
}

export function protectedKeyIssue(
  path: string,
  collectionKey: string,
  protectedKey: string,
): TypedError {
  return chartOptionIssue(path, `禁止覆盖引擎管理的 ${collectionKey}.${protectedKey}`, {
    code: 'CHART_OPTION_PROTECTED_KEY',
    hint: `${collectionKey}.${protectedKey} 由统一运行时根据组件 props 生成，echartsOption 补丁仅允许样式键`,
    fixOptions: [
      `删除 ${collectionKey} 补丁中的保护键 "${protectedKey}"，仅保留颜色、线型、标签等视觉样式键`,
      `或移除 echartsOption.${collectionKey} 改用组件顶层 props 配置`,
    ],
  });
}

export function collectionOverflowIssue(
  path: string,
  collectionKey: string,
  count: number,
  actualLength: number,
): TypedError {
  const primaryFix =
    collectionKey === 'series'
      ? `将 echartsOption.series 裁剪至与 props.series 等长（最多 ${count} 项），新增系列或参考线请改在 props.series[] 声明`
      : `将 echartsOption.${collectionKey} 裁剪至不超过 ${count} 项（需双值轴时先在组件顶层设 props.dualAxis: true）`;
  return chartOptionIssue(path, `${collectionKey} 补丁越界：最多 ${count} 项，不允许新增系列或轴`, {
    code: 'CHART_OPTION_COLLECTION_OVERFLOW',
    hint: `echartsOption.${collectionKey} 当前包含 ${actualLength} 项，超过组件已声明槽位数（${count}）`,
    fixOptions: [primaryFix, `或移除 echartsOption.${collectionKey} 沿用图表默认样式`],
  });
}

export function noExtensibleCollectionIssue(
  path: string,
  collectionKey: string,
  isPie: boolean,
): TypedError {
  const message = `当前图表没有可扩展的 ${collectionKey}`;
  if (isPie && (collectionKey === 'xAxis' || collectionKey === 'yAxis')) {
    return chartOptionIssue(path, message, {
      code: 'CHART_OPTION_NO_EXTENSIBLE_COLLECTION',
      hint: `饼图不使用直角坐标轴 ${collectionKey}，位置与大小应通过 echartsOption.series[0].center / radius 调整`,
      fixOptions: [
        `删除 echartsOption.${collectionKey}，改用 echartsOption.series[0].center / radius 调整饼图位置与大小`,
        '或移除 props.echartsOption 沿用饼图默认居中布局',
      ],
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_NO_EXTENSIBLE_COLLECTION',
    hint: `当前图表不存在可扩展的 ${collectionKey} 槽位，无法应用该补丁`,
    fixOptions: [
      `确认组件顶层 props 已声明对应槽位后再补丁 echartsOption.${collectionKey}`,
      `或删除 echartsOption.${collectionKey} 沿用默认配置`,
    ],
  });
}

export function pieNoGridIssue(path: string): TypedError {
  return chartOptionIssue(path, '饼图没有可扩展的 grid', {
    code: 'CHART_OPTION_PIE_NO_GRID',
    hint: '饼图不使用直角坐标系 grid，位置与大小应通过 echartsOption.series[0].center / radius 调整',
    fixOptions: [
      '删除 echartsOption.grid，改用 echartsOption.series[0].center / radius 调整饼图位置与大小',
      '或移除 props.echartsOption 沿用饼图默认居中布局',
    ],
  });
}

export function htmlTooltipIssue(path: string): TypedError {
  return chartOptionIssue(
    path,
    'tooltip.formatter 仅接受纯文本模板，不接受 HTML 标记；可用 richText 模式和换行',
    {
      code: 'CHART_OPTION_HTML_TOOLTIP',
      hint: 'tooltip.formatter 字符串模板禁止包含 < 或 > HTML 标签，请改用纯文本占位符与 \\n 换行',
      fixOptions: [
        '移除 tooltip.formatter 中的 HTML 标记，改用纯文本模板（如 "{b}\\n{a}: {c}"）',
        '或删除 echartsOption.tooltip.formatter 沿用图表默认提示框',
      ],
    },
  );
}

export function invalidFormatterIssue(path: string): TypedError {
  return chartOptionIssue(path, 'formatter 仅在 tooltip、axisLabel、label 中接受字符串模板', {
    code: 'CHART_OPTION_INVALID_FORMATTER',
    hint: 'formatter 仅允许在 tooltip、axisLabel 或 label 下声明字符串模板，不接受函数回调或其他位置',
    fixOptions: [
      '改为 tooltip / axisLabel / label 下的纯文本字符串模板（数值格式化优先在 props.series[].format 声明）',
      '或删除该 formatter 沿用图表默认格式',
    ],
  });
}

export function unsafeValueIssue(path: string, externalGraphic: boolean): TypedError {
  if (externalGraphic) {
    return chartOptionIssue(path, '不允许外部图形资源', {
      code: 'CHART_OPTION_UNSAFE_VALUE',
      hint: 'symbol / icon 仅支持内建几何图形名（如 circle、rect、roundRect、diamond、none），禁止外部资源协议',
      fixOptions: [
        '将 symbol / icon 改为 ECharts 内建图形名（如 "circle"、"roundRect"、"diamond" 或 "none"）',
        '或删除 symbol / icon 沿用默认图形标记',
      ],
    });
  }
  return chartOptionIssue(path, '只允许单个呈现值，不接受 CSS 声明片段、外部资源或可执行 URL', {
    code: 'CHART_OPTION_UNSAFE_VALUE',
    hint: '样式字符串仅接受单个静态呈现值，禁止 url()/image-set()/expression()/javascript: 或分号分隔片段',
    fixOptions: [
      '将该值改为单个静态呈现值（如颜色码 "#2563eb" 或单个字体名）',
      '或删除该属性沿用图表默认呈现样式',
    ],
  });
}

export function invalidTypeIssue(
  path: string,
  message: string,
  hint: string,
  fixOptions: readonly [string, string],
): TypedError {
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_INVALID_TYPE',
    hint,
    fixOptions,
  });
}
