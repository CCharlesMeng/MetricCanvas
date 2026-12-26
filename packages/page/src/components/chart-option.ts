import { escapePointer } from '../json-pointer';
import { walkDocumentComponents } from './component-walk';
import {
  ALLOWED_CHART_OPTION_ROOTS,
  collectionOverflowIssue,
  forbiddenKeyIssue,
  htmlTooltipIssue,
  invalidFormatterIssue,
  invalidTypeIssue,
  noExtensibleCollectionIssue,
  pieNoGridIssue,
  protectedKeyIssue,
  unsafeValueIssue,
  unsupportedRootIssue,
} from './chart-option-diagnostics';
import type { TypedError } from '../errors';
import type { JsonObject } from '../query/query-primitives';

export const chartOptionTypes = ['barChart', 'lineChart', 'pieChart'] as const;
export type ExtensibleChartType = (typeof chartOptionTypes)[number];
export function isExtensibleChart(type: unknown): type is ExtensibleChartType {
  return chartOptionTypes.some((candidate): boolean => candidate === type);
}

const roots = new Set(ALLOWED_CHART_OPTION_ROOTS);
const forbidden = new Set([
  '__proto__',
  'prototype',
  'constructor',
  'data',
  'dataset',
  'encode',
  'dimensions',
  'dataGroupId',
  'coordinateSystem',
  'xAxisIndex',
  'yAxisIndex',
  'gridIndex',
  'geoIndex',
  'polarIndex',
  'calendarIndex',
  'datasetIndex',
  'stack',
  'stackStrategy',
  'stackOrder',
  'silent',
  'triggerEvent',
  'selectedMode',
  'realtimeSort',
  'sampling',
  'markPoint',
  'markLine',
  'markArea',
  'baseOption',
  'options',
  'media',
  'timeline',
  'visualMap',
  'geo',
  'graphic',
  'toolbox',
  'link',
  'sublink',
  'image',
  'extraCssText',
  'appendTo',
  'appendToBody',
  'valueFormatter',
  'optionToContent',
  'renderItem',
]);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function isJsonScalar(value: unknown): boolean {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

function isPlainObjectOrArray(value: object): boolean {
  return (
    Array.isArray(value) ||
    Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null
  );
}

/** Checked before any JSON cloning: host API inputs must obey the same JSON contract as files. */
function jsonErrors(
  value: unknown,
  path: string,
  ancestors = new Set<object>(),
  depth = 0,
): TypedError[] {
  if (isJsonScalar(value)) {
    return [];
  }
  if (typeof value !== 'object' || !value) {
    return [
      invalidTypeIssue(
        path,
        'ECharts 配置只接受 JSON 值，不接受函数、undefined 或非有限数字',
        'echartsOption 仅接受可序列化的 JSON 值，禁止函数、undefined、NaN 或 Infinity',
        [
          '将该属性改为可序列化的 JSON 值（字符串、有限数字、布尔值、数组或普通对象）',
          '或删除该属性沿用图表默认呈现',
        ],
      ),
    ];
  }
  if (depth > 64 || ancestors.has(value)) {
    return [
      invalidTypeIssue(
        path,
        'ECharts 配置不能循环引用，嵌套深度不能超过 64 层',
        '请消除循环引用并保持 echartsOption 嵌套深度不超过 64 层',
        ['移除循环引用或展平过深嵌套的样式对象', '或删除该 echartsOption 节点沿用默认样式'],
      ),
    ];
  }
  if (!isPlainObjectOrArray(value)) {
    return [
      invalidTypeIssue(
        path,
        'ECharts 配置只接受普通 JSON 对象',
        '请传入普通 JSON 对象或数组，不要传入 Date、Map、RegExp 等类实例',
        ['将该值替换为普通 JSON 对象或标量字符串/数字', '或删除该属性沿用默认配置'],
      ),
    ];
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    return [
      invalidTypeIssue(
        path,
        'ECharts 配置不接受 Symbol 属性',
        '请移除对象上的 Symbol 键，仅保留 JSON 字符串键',
        ['删除对象上的 Symbol 属性并仅保留字符串键', '或删除该 echartsOption 节点沿用默认样式'],
      ),
    ];
  }
  ancestors.add(value);
  const errors: TypedError[] = [];
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    if (Array.isArray(value) && key === 'length') {
      continue;
    }
    const at = `${path}/${escapePointer(key)}`;
    if (descriptor.get || descriptor.set) {
      errors.push(
        invalidTypeIssue(
          at,
          'ECharts 配置不接受访问器属性',
          '请使用静态 JSON 数据属性替代 getter/setter 访问器',
          ['将该访问器属性改为普通静态 JSON 字段', '或删除该属性沿用图表默认样式'],
        ),
      );
    } else {
      errors.push(...jsonErrors(descriptor.value, at, ancestors, depth + 1));
    }
  }
  if (Array.isArray(value) && Object.keys(value).length !== value.length) {
    errors.push(
      invalidTypeIssue(
        path,
        'ECharts 配置不接受稀疏数组或数组附加属性',
        '请使用紧凑的标准 JSON 数组，不包含空洞或自定义附加键',
        ['改为不含空洞和附加属性的紧凑 JSON 数组', '或删除该数组属性沿用默认配置'],
      ),
    );
  }
  ancestors.delete(value);
  return errors;
}

interface OptionCollection {
  key: string;
  count: number;
  isPie?: boolean;
}

function validateOptionCollection(
  option: Record<string, unknown>,
  { key, count, isPie = false }: OptionCollection,
  path: string,
  errors: TypedError[],
  arrayOnly = false,
): void {
  if (!Object.hasOwn(option, key)) {
    return;
  }
  const value = option[key];
  const at = `${path}/${key}`;
  if (count === 0) {
    errors.push(noExtensibleCollectionIssue(at, key, isPie));
    return;
  }
  if (!Array.isArray(value) && (arrayOnly || !record(value))) {
    errors.push(
      invalidTypeIssue(
        at,
        `${key} 必须是${arrayOnly ? '' : '对象或'}对象数组`,
        arrayOnly
          ? `echartsOption.${key} 必须是与 props.series 按下标对齐的对象数组（单系列也须写 [{ ... }]）`
          : `echartsOption.${key} 必须是普通 JSON 对象或对象数组`,
        [
          arrayOnly
            ? `将 echartsOption.${key} 改为对象数组（单系列写 [{ ... }]）`
            : `将 echartsOption.${key} 改为普通 JSON 对象或对象数组`,
          `或删除 echartsOption.${key} 沿用图表默认样式`,
        ],
      ),
    );
    return;
  }
  const entries = Array.isArray(value) ? value : [value];
  if (entries.length > count) {
    errors.push(collectionOverflowIssue(`${at}/${count}`, key, count, entries.length));
  }
  const protectedKeys = key === 'series' ? ['id', 'name', 'type'] : ['id', 'type'];
  entries.forEach((entry: unknown, index): void => {
    const entryPath = Array.isArray(value) ? `${at}/${index}` : at;
    if (!record(entry)) {
      errors.push(
        invalidTypeIssue(
          entryPath,
          '补丁成员必须是对象',
          '补丁数组中的每一项必须是普通 JSON 对象（无需修改的槽位填 {}）',
          [
            '将该数组项改为普通 JSON 对象（不覆盖样式时填 {} 占位）',
            `或删除 echartsOption.${key} 沿用默认样式`,
          ],
        ),
      );
      return;
    }
    for (const protectedKey of protectedKeys) {
      if (Object.hasOwn(entry, protectedKey)) {
        errors.push(protectedKeyIssue(`${entryPath}/${protectedKey}`, key, protectedKey));
      }
    }
  });
}

const ANIMATION_KEYS = new Set([
  'animationDelay',
  'animationDelayUpdate',
  'animationDuration',
  'animationDurationUpdate',
]);

function validateOptionStringValue(
  key: string,
  child: string,
  childPath: string,
  errors: TypedError[],
): void {
  if (
    /\b(?:url|image-set|expression)\s*\(|(?:javascript|vbscript)\s*:/i.test(child) ||
    (key !== 'formatter' && child.includes(';'))
  ) {
    errors.push(unsafeValueIssue(childPath, false));
  }
  if (
    (key === 'symbol' || key === 'icon') &&
    /^(?:image|https?|data|blob|javascript):/i.test(child)
  ) {
    errors.push(unsafeValueIssue(childPath, true));
  }
}

function validateOptionFormatter(child: unknown, childPath: string, errors: TypedError[]): void {
  // ECharts escapes substituted values, but the tooltip template itself is inserted as HTML.
  if (/\/tooltip\/formatter$/.test(childPath) && typeof child === 'string' && /[<>]/.test(child)) {
    errors.push(htmlTooltipIssue(childPath));
  }
  if (
    typeof child !== 'string' ||
    !/(?:\/tooltip|\/axisLabel|\/label)\/formatter$/.test(childPath)
  ) {
    errors.push(invalidFormatterIssue(childPath));
  }
}

function validateOptionEntry(
  key: string,
  child: unknown,
  childPath: string,
  errors: TypedError[],
): void {
  if (forbidden.has(key)) {
    errors.push(forbiddenKeyIssue(childPath, key));
  }
  if (typeof child === 'string') {
    validateOptionStringValue(key, child, childPath, errors);
  }
  if (key === 'formatter') {
    validateOptionFormatter(child, childPath, errors);
  }
  if (key === 'labelLayout' && !record(child)) {
    errors.push(
      invalidTypeIssue(
        childPath,
        'labelLayout 只接受声明式对象',
        'labelLayout 仅支持声明式配置对象（如 { "hideOverlap": true }），不支持回调函数或标量',
        ['将 labelLayout 改为声明式对象（如 { "hideOverlap": true }）', '或删除 labelLayout 沿用默认标签布局'],
      ),
    );
  }
  if (ANIMATION_KEYS.has(key) && typeof child !== 'number') {
    errors.push(
      invalidTypeIssue(
        childPath,
        `${key} 只接受数字，不接受回调`,
        `${key} 仅接受有限毫秒数字，不接受回调或字符串`,
        [`将 ${key} 改为有限数字（如 300）`, `或删除 ${key} 沿用默认动画配置`],
      ),
    );
  }
}

function validateOptionTree(value: unknown, at: string, errors: TypedError[]): void {
  if (Array.isArray(value)) {
    value.forEach((child: unknown, index): void =>
      validateOptionTree(child, `${at}/${index}`, errors),
    );
    return;
  }
  if (!record(value)) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${at}/${escapePointer(key)}`;
    validateOptionEntry(key, child, childPath, errors);
    validateOptionTree(child, childPath, errors);
  }
}

function chartSeriesCount(type: ExtensibleChartType, props: Record<string, unknown>): number {
  if (type === 'pieChart') {
    return 1;
  }
  return Array.isArray(props.series) ? props.series.length : 0;
}

function chartSeriesAxesPolicy(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
): { seriesCount: number; horizontal: boolean; valueAxes: number } {
  const seriesCount = chartSeriesCount(type, props);
  const mixed =
    type === 'barChart' &&
    Array.isArray(props.series) &&
    props.series.some(
      (series: unknown): boolean =>
        record(series) && (series.kind !== undefined || series.axis !== undefined),
    );
  const horizontal = type === 'barChart' && !mixed && props.horizontal === true;
  const valueAxes = props.dualAxis === true && (seriesCount > 1 || mixed) ? 2 : 1;
  return { seriesCount, horizontal, valueAxes };
}

/** Shared product policy. ECharts' complete option vocabulary is intentionally not reimplemented. */
export function chartOptionErrorsFor(
  type: ExtensibleChartType,
  props: Record<string, unknown>,
  path: string,
): TypedError[] {
  const option = props.echartsOption;
  const errors = jsonErrors(option, path);
  if (errors.length > 0) {
    return errors;
  }
  if (!record(option)) {
    return [
      invalidTypeIssue(
        path,
        'echartsOption 必须是 JSON 对象',
        'props.echartsOption 顶层必须是普通 JSON 对象',
        [
          '将 props.echartsOption 改为普通 JSON 对象并仅声明允许的呈现根入口',
          '或删除 props.echartsOption 沿用图表默认呈现',
        ],
      ),
    ];
  }
  for (const key of Object.keys(option)) {
    if (!roots.has(key)) {
      errors.push(unsupportedRootIssue(`${path}/${escapePointer(key)}`, key));
    }
  }
  const isPie = type === 'pieChart';
  const { seriesCount, horizontal, valueAxes } = chartSeriesAxesPolicy(type, props);
  validateOptionCollection(option, { key: 'series', count: seriesCount, isPie }, path, errors, true);
  let xAxisCount = 0;
  let yAxisCount = 0;
  if (!isPie) {
    xAxisCount = horizontal ? valueAxes : 1;
    yAxisCount = horizontal ? 1 : valueAxes;
  }
  validateOptionCollection(option, { key: 'xAxis', count: xAxisCount, isPie }, path, errors);
  validateOptionCollection(option, { key: 'yAxis', count: yAxisCount, isPie }, path, errors);
  for (const key of ['grid', 'legend', 'tooltip', 'textStyle', 'stateAnimation']) {
    if (Object.hasOwn(option, key) && !record(option[key])) {
      errors.push(
        invalidTypeIssue(
          `${path}/${key}`,
          `${key} 只接受一个对象，不允许增删组件`,
          `echartsOption.${key} 仅接受单个普通 JSON 对象，不支持数组或标量`,
          [
            `将 echartsOption.${key} 改为单个 JSON 对象（如 { ... }）`,
            `或删除 echartsOption.${key} 沿用图表默认配置`,
          ],
        ),
      );
    }
  }
  if (isPie && Object.hasOwn(option, 'grid')) {
    errors.push(pieNoGridIssue(`${path}/grid`));
  }
  validateOptionTree(option, path, errors);
  return errors;
}

export function chartOptionErrors(document: unknown): TypedError[] {
  const errors: TypedError[] = [];
  walkDocumentComponents(document, (component, path): void => {
    if (!record(component.props) || !Object.hasOwn(component.props, 'echartsOption')) {
      return;
    }
    const at = `${path}/props/echartsOption`;
    if (
      record(document) &&
      typeof document.schemaVersion === 'string' &&
      document.schemaVersion.startsWith('5.')
    ) {
      errors.push(
        invalidTypeIssue(
          at,
          'echartsOption 由 6.32 引入，5.x 只读文档不能声明此能力',
          '5.x 文档不支持 echartsOption，请升级 schemaVersion 至 6.32 及以上后再使用',
          [
            '升级页面 schemaVersion 至当前 6.x 版本后再使用 echartsOption',
            '或删除 props.echartsOption 保持 5.x 文档兼容',
          ],
        ),
      );
    }
    if (!isExtensibleChart(component.type)) {
      errors.push(
        invalidTypeIssue(
          at,
          'echartsOption 只支持 barChart、lineChart、pieChart',
          '仅 barChart、lineChart、pieChart 开放 props.echartsOption 呈现扩展',
          [
            '删除当前组件的 props.echartsOption，改用该组件自身支持的标准 props',
            '若确需高级 ECharts 呈现覆盖，改用 barChart / lineChart / pieChart 承载',
          ],
        ),
      );
    } else {
      errors.push(...chartOptionErrorsFor(component.type, component.props, at));
    }
  });
  return errors;
}

/** Exact component positions only: arbitrary similarly named business keys remain ordinary text scope. */
export function chartOptionScopes(document: unknown): WeakSet<object> {
  const scopes = new WeakSet<object>();
  walkDocumentComponents(document, (component): void => {
    if (!isExtensibleChart(component.type) || !record(component.props)) {
      return;
    }
    const option = component.props.echartsOption;
    if (typeof option === 'object' && option !== null) {
      scopes.add(option);
    }
  });
  return scopes;
}

export function isChartOptionError(error: Pick<TypedError, 'type'>): boolean {
  return error.type === 'CHART_OPTION_ERROR';
}

export type ChartOption = JsonObject;

export function chartOptionPaths(document: unknown): Map<string, string> {
  const paths = new Map<string, string>();
  walkDocumentComponents(document, (component, path): void => {
    if (isExtensibleChart(component.type) && typeof component.id === 'string') {
      paths.set(component.id, `${path}/props/echartsOption`);
    }
  });
  return paths;
}

/** Only used to report unrelated errors alongside a rejected payload, never to render an invalid document. */
export function withoutChartOptions(document: unknown): unknown {
  const props = new WeakSet<object>();
  walkDocumentComponents(document, (component): void => {
    if (record(component.props)) {
      props.add(component.props);
    }
  });
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) {
      return value.map(copy);
    }
    if (!record(value)) {
      return value;
    }
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]): boolean => !(key === 'echartsOption' && props.has(value)))
        .map(([key, child]): [string, unknown] => [key, copy(child)]),
    );
  };
  return copy(document);
}
