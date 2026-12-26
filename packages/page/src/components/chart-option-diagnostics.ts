import type { TypedError } from '../errors';

export const ALLOWED_CHART_OPTION_ROOTS: readonly string[] = [
  'color', 'backgroundColor', 'textStyle', 'grid', 'legend', 'tooltip',
  'xAxis', 'yAxis', 'series', 'animation', 'animationDuration',
  'animationDurationUpdate', 'animationEasing', 'animationEasingUpdate',
  'animationDelay', 'animationDelayUpdate', 'stateAnimation',
];

const ALLOWED_ROOTS_SUMMARY = ALLOWED_CHART_OPTION_ROOTS.join(', ');
const FALLBACK_REMOVE_OPT = '或移除 props.echartsOption 沿用默认样式';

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
      hint: '标题由顶层 props.title 托管',
      fixOptions: [
        '删除 echartsOption.title，改在组件顶层 props.title 声明标题',
        '或移除标题由所属分区 title 承接',
      ],
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_UNSUPPORTED_ROOT',
    allowedValues: ALLOWED_CHART_OPTION_ROOTS,
    hint: `仅开放 17 个呈现根入口：${ALLOWED_ROOTS_SUMMARY}`,
    fixOptions: [
      `删除 echartsOption.${key}，仅保留 17 个呈现根入口`,
      FALLBACK_REMOVE_OPT,
    ],
  });
}

type ForbiddenTuple = readonly [keys: readonly string[], hint: string, primary: string, fallback: string];

const FORBIDDEN_GUIDANCE_GROUPS: readonly ForbiddenTuple[] = [
  [
    ['markLine', 'markPoint', 'markArea'],
    '参考线请用组件常量系列',
    '删除 $K，在 props.series[] 新增 { "value": <常量>, "label": "..." } 常量参考线',
    '或移除参考线',
  ],
  [
    ['yAxisIndex', 'xAxisIndex'],
    '双轴由 props.dualAxis 与 series[].axis 控制',
    '删除 $K，改设 props.dualAxis: true（barChart 同步设 series[].axis）',
    '或保持单轴或拆图',
  ],
  [
    ['stack', 'stackStrategy', 'stackOrder'],
    '堆叠由 props.stacked 与 series[].stackOrder 控制',
    '删除 $K，改设 props.stacked: true（barChart 支持 series[].stackOrder）',
    '或改为普通分组图',
  ],
  [
    ['valueFormatter'],
    '格式须用 props.series[].format 或 fields[].defaultFormat',
    '删除 valueFormatter，改设 props.series[].format 或 fields[].defaultFormat',
    '或沿用字段默认格式',
  ],
  [
    ['data', 'dataset', 'encode', 'dimensions'],
    '数据由 data.main 与 props 托管',
    '删除 $K，改用 data.main + props.xField/categoryField + props.series[]',
    FALLBACK_REMOVE_OPT,
  ],
  [
    ['toolbox', 'silent'],
    '交互与工具栏由统一运行时托管',
    '直接删除 $K',
    FALLBACK_REMOVE_OPT,
  ],
];

const FORBIDDEN_MAP = new Map<string, ForbiddenTuple>(
  FORBIDDEN_GUIDANCE_GROUPS.flatMap((tuple) =>
    tuple[0].map((key): [string, ForbiddenTuple] => [key, tuple]),
  ),
);

export function forbiddenKeyIssue(path: string, key: string): TypedError {
  const message = `禁止覆盖引擎数据、结构、交互或资源路径：${key}`;
  const hit = FORBIDDEN_MAP.get(key);
  if (hit) {
    return chartOptionIssue(path, message, {
      code: 'CHART_OPTION_FORBIDDEN_KEY',
      hint: hit[1],
      fixOptions: [hit[2].replaceAll('$K', key), hit[3]],
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_FORBIDDEN_KEY',
    hint: `禁止覆写受管键 "${key}"`,
    fixOptions: [`删除禁用键 "${key}"，改用顶层 props 或受控样式键`, FALLBACK_REMOVE_OPT],
  });
}

export function protectedKeyIssue(
  path: string,
  collectionKey: string,
  protectedKey: string,
): TypedError {
  return chartOptionIssue(path, `禁止覆盖引擎管理的 ${collectionKey}.${protectedKey}`, {
    code: 'CHART_OPTION_PROTECTED_KEY',
    hint: `${collectionKey}.${protectedKey} 由引擎生成`,
    fixOptions: [
      `删除 ${collectionKey}.${protectedKey}，仅保留视觉样式键`,
      `或移除 echartsOption.${collectionKey}`,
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
      ? `裁剪 echartsOption.series 至 ≤ ${count} 项，新增系列请写 props.series[]`
      : `裁剪 echartsOption.${collectionKey} 至 ≤ ${count} 项（双轴先设 props.dualAxis: true）`;
  return chartOptionIssue(path, `${collectionKey} 补丁越界：最多 ${count} 项，不允许新增系列或轴`, {
    code: 'CHART_OPTION_COLLECTION_OVERFLOW',
    hint: `echartsOption.${collectionKey} 现有 ${actualLength} 项超过槽位数 ${count}`,
    fixOptions: [primaryFix, `或移除 echartsOption.${collectionKey}`],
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
      hint: `饼图无 ${collectionKey}`,
      fixOptions: [
        `删除 echartsOption.${collectionKey}，改用 echartsOption.series[0].center / radius`,
        FALLBACK_REMOVE_OPT,
      ],
    });
  }
  return chartOptionIssue(path, message, {
    code: 'CHART_OPTION_NO_EXTENSIBLE_COLLECTION',
    hint: `无可扩展 ${collectionKey} 槽位`,
    fixOptions: [`先在 props 声明对应槽位再补丁 ${collectionKey}`, `或删除 echartsOption.${collectionKey}`],
  });
}

export function pieNoGridIssue(path: string): TypedError {
  return chartOptionIssue(path, '饼图没有可扩展的 grid', {
    code: 'CHART_OPTION_PIE_NO_GRID',
    hint: '饼图无 grid',
    fixOptions: ['删除 echartsOption.grid，改用 echartsOption.series[0].center / radius', FALLBACK_REMOVE_OPT],
  });
}

export function htmlTooltipIssue(path: string): TypedError {
  return chartOptionIssue(
    path,
    'tooltip.formatter 仅接受纯文本模板，不接受 HTML 标记；可用 richText 模式和换行',
    {
      code: 'CHART_OPTION_HTML_TOOLTIP',
      hint: '禁止 HTML 标签',
      fixOptions: ['改用纯文本模板（如 "{b}\\n{a}: {c}"）', '或删除 tooltip.formatter'],
    },
  );
}

export function invalidFormatterIssue(path: string): TypedError {
  return chartOptionIssue(path, 'formatter 仅在 tooltip、axisLabel、label 中接受字符串模板', {
    code: 'CHART_OPTION_INVALID_FORMATTER',
    hint: '仅 tooltip/axisLabel/label 接受字符串模板',
    fixOptions: ['改为允许位置的纯文本模板（数值格式优先用 props.series[].format）', '或删除 formatter'],
  });
}

export function unsafeValueIssue(path: string, externalGraphic: boolean): TypedError {
  if (externalGraphic) {
    return chartOptionIssue(path, '不允许外部图形资源', {
      code: 'CHART_OPTION_UNSAFE_VALUE',
      hint: '仅支持内建图形名',
      fixOptions: ['改为内建图形名（circle/roundRect/diamond/none）', '或删除 symbol/icon'],
    });
  }
  return chartOptionIssue(path, '只允许单个呈现值，不接受 CSS 声明片段、外部资源或可执行 URL', {
    code: 'CHART_OPTION_UNSAFE_VALUE',
    hint: '仅允许单个静态呈现值',
    fixOptions: ['改为单个静态值（如 "#2563eb"）', '或删除该属性'],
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
