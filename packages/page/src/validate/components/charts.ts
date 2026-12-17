import { escapePointer } from '../../json-pointer';
import { checkBarAverage } from '../../components/bar-average';
import { barForecastBoundaryIssues } from '../../components/bar-forecast-boundary';
import { valueSourceBinding, type ComponentValueSource } from '../../components/component-value';
import { staticFieldBinding, type FieldBinding } from '../../fields/field';
import { isQueryDataSource } from '../../query/data-source';
import type { TypedError } from '../../errors';
import type { Component, Page } from '../../page';
import { matchesFieldValue } from '../../query/result-field-contract';
import {
  actionErrors,
  bindingChecker,
  bindingKey,
  checkBinding,
  checkColorRule,
  checkValueSource,
  resolveBinding,
  type BindingCheck,
  type ComponentValidationContext,
} from '../bindings';
import { schemaError } from '../helpers';

const CARTESIAN_MATCH_HINT = '长表多系列请使用 props.seriesField 或数据源 compute.pivot';
const PIE_MATCH_HINT = '请通过查询筛选或数据源 compute 过滤行集';

function forbidChartMatch(
  ctx: ComponentValidationContext,
  path: string,
  hint: string,
  binding?: FieldBinding,
): void {
  if (binding === undefined) {
    return;
  }
  const leaf = staticFieldBinding(binding);
  if (typeof leaf !== 'string' && leaf.match !== undefined) {
    ctx.errors.push(
      schemaError(
        `${path}/match`,
        `图表字段绑定不支持 match（match 仅用于单值组件定位单行）；${hint}`,
      ),
    );
  }
}

function checkChartSeriesField(
  ctx: ComponentValidationContext,
  axisField: FieldBinding,
  series: Extract<Component, { type: 'barChart' | 'lineChart' }>['props']['series'],
  seriesField?: FieldBinding,
  dualAxis?: boolean,
): void {
  if (seriesField === undefined) {
    return;
  }
  const propsPath = `${ctx.componentPath}/props`;
  const seriesFieldPath = `${propsPath}/seriesField`;
  checkBinding(ctx, seriesField, seriesFieldPath, 'dimension');
  forbidChartMatch(ctx, seriesFieldPath, CARTESIAN_MATCH_HINT, seriesField);
  if (bindingKey(seriesField) === bindingKey(axisField)) {
    ctx.errors.push(schemaError(seriesFieldPath, 'seriesField 不得与横轴/类别字段相同'));
  }
  if (series.length !== 1 || valueSourceBinding(series[0]) === undefined) {
    ctx.errors.push(
      schemaError(
        `${propsPath}/series`,
        '声明 seriesField 时 series 必须恰好包含 1 个字段度量系列，不支持多系列或常量系列',
      ),
    );
  }
  if (dualAxis) {
    ctx.errors.push(
      schemaError(`${propsPath}/dualAxis`, '声明 seriesField 时不支持 dualAxis 双轴'),
    );
  }
}

function checkBarSeriesFieldConflicts(
  ctx: ComponentValidationContext,
  props: Extract<Component, { type: 'barChart' }>['props'],
): void {
  if (props.seriesField === undefined) {
    return;
  }
  const propsPath = `${ctx.componentPath}/props`;
  if (props.variant !== undefined) {
    ctx.errors.push(
      schemaError(`${propsPath}/variant`, '声明 seriesField 时不支持 variant 预测形态'),
    );
  }
  if (props.order !== undefined) {
    ctx.errors.push(
      schemaError(
        `${propsPath}/order`,
        '声明 seriesField 时不支持前端 order 类别排序，请在数据源排序',
      ),
    );
  }
  const hasUnsupported = props.series.some(
    (item): boolean =>
      item.kind !== undefined ||
      item.axis !== undefined ||
      item.role !== undefined ||
      item.stackOrder !== undefined ||
      ('aggregate' in item && item.aggregate !== undefined),
  );
  if (hasUnsupported) {
    ctx.errors.push(
      schemaError(`${propsPath}/series`, '声明 seriesField 时不支持混合系列、预测角色或均值聚合'),
    );
  }
}

function checkChartSeries(
  ctx: ComponentValidationContext,
  series: Extract<Component, { type: 'barChart' | 'lineChart' }>['props']['series'][number],
  path: string,
): void {
  checkValueSource(ctx, series, path, 'field', 'measure');
  forbidChartMatch(ctx, `${path}/field`, CARTESIAN_MATCH_HINT, valueSourceBinding(series));
  if ('tooltip' in series && series.tooltip) {
    checkColorRule(ctx, series.field, `${path}/tooltip`, false);
  }
}

function chartSeriesUnits(
  page: Page,
  component: Component,
  source: ComponentValueSource,
): { unit?: string; currency?: string } | undefined {
  const binding = valueSourceBinding(source);
  if (binding === undefined) {
    return { unit: source.unit, currency: source.currency };
  }
  const resolved = resolveBinding(page, component, binding);
  if ('error' in resolved) {
    return undefined;
  }
  return {
    unit: 'unit' in resolved.field ? resolved.field.unit : undefined,
    currency: resolved.field.type === 'money' ? resolved.field.currency : undefined,
  };
}

function checkBarLabels(
  props: Extract<Component, { type: 'barChart' }>['props'],
  componentPath: string,
  errors: TypedError[],
): void {
  if (props.showValueLabels && (props.showSegmentLabels || props.showStackTotalLabels)) {
    errors.push(
      schemaError(
        `${componentPath}/props/showValueLabels`,
        'showValueLabels 不得与旧柱状图标签同时启用',
      ),
    );
  }
}

function checkBarOrder(
  ctx: ComponentValidationContext,
  props: Extract<Component, { type: 'barChart' }>['props'],
): void {
  const { order, series, variant } = props;
  if (!order) {
    return;
  }
  checkBinding(ctx, order.field, `${ctx.componentPath}/props/order/field`);
  if (
    variant ||
    series.some((item): boolean => item.kind !== undefined || item.axis !== undefined)
  ) {
    ctx.errors.push(schemaError(`${ctx.componentPath}/props/order`, '类别排序仅支持普通柱图'));
  }
}

function hasDisallowedMixedBarProps(
  props: Extract<Component, { type: 'barChart' }>['props'],
): boolean {
  if (props.horizontal || props.stacked || props.variant) {
    return true;
  }
  if (props.showSegmentLabels || props.showStackTotalLabels) {
    return true;
  }
  return props.series.some(
    (series): boolean => series.role !== undefined || series.stackOrder !== undefined,
  );
}

function checkMixedBarSeries(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'barChart' }>,
): void {
  const props = component.props;
  if (
    !props.series.some((series): boolean => series.kind !== undefined || series.axis !== undefined)
  ) {
    return;
  }
  const path = `${ctx.componentPath}/props`;
  if (hasDisallowedMixedBarProps(props)) {
    ctx.errors.push(schemaError(path, '显式混合系列不支持横向、堆叠或预测专属呈现'));
  }
  if (!props.series.some((series): boolean => series.axis === 'primary')) {
    ctx.errors.push(schemaError(`${path}/series`, '显式系列必须有主轴'));
  }
  checkMixedBarSeriesAxes(ctx, component, path);
}

function checkMixedBarSeriesAxes(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'barChart' }>,
  path: string,
): void {
  const axisUnits = new Map<string, string>();
  component.props.series.forEach((series, index): void => {
    const seriesPath = `${path}/series/${index}`;
    if (!series.axis) {
      ctx.errors.push(
        schemaError(`${seriesPath}/axis`, '显式系列必须声明 primary 或 secondary 轴'),
      );
    }
    if (series.axis === 'secondary' && !component.props.dualAxis) {
      ctx.errors.push(schemaError(`${seriesPath}/axis`, 'secondary 轴要求 dualAxis: true'));
    }
    const definition = chartSeriesUnits(ctx.page, component, series);
    if (!definition) {
      return;
    }
    const unit = definition.unit;
    if (!unit) {
      ctx.errors.push(
        schemaError(
          `${seriesPath}/${series.field === undefined ? 'unit' : 'field'}`,
          series.field === undefined
            ? '常量显式系列必须声明单位'
            : '显式系列的结果字段契约必须声明单位',
        ),
      );
    }
    const signature = JSON.stringify([unit, definition.currency ?? null]);
    const axis = series.axis ?? 'primary';
    if (axisUnits.has(axis) && axisUnits.get(axis) !== signature) {
      ctx.errors.push(schemaError(seriesPath, '同一坐标轴的系列必须使用相同单位和币种'));
    }
    axisUnits.set(axis, signature);
  });
}

function checkBarForecastBoundary(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'barChart' }>,
): void {
  const sourceId = component.data.main;
  const source = ctx.page.dataSources[sourceId];
  if (!source || !isQueryDataSource(source) || !source.source.initial) {
    return;
  }
  for (const issue of barForecastBoundaryIssues(
    component.props,
    source.source.initial.rows,
    source.source.initial.capturedAt,
  )) {
    ctx.errors.push(
      schemaError(
        issue.seriesIndex === undefined
          ? `/dataSources/${escapePointer(sourceId)}/source/initial/rows/${issue.rowIndex}/${escapePointer(issue.field)}`
          : `${ctx.componentPath}/props/series/${issue.seriesIndex}/value`,
        issue.message,
      ),
    );
  }
}

export function validateBarChart(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'barChart' }>,
): void {
  checkBarLabels(component.props, ctx.componentPath, ctx.errors);
  checkBarOrder(ctx, component.props);
  checkBarAverage(component.props, `${ctx.componentPath}/props`, ctx.errors);
  checkBinding(
    ctx,
    component.props.categoryField,
    `${ctx.componentPath}/props/categoryField`,
    'dimension',
  );
  forbidChartMatch(
    ctx,
    `${ctx.componentPath}/props/categoryField`,
    CARTESIAN_MATCH_HINT,
    component.props.categoryField,
  );
  forbidChartMatch(
    ctx,
    `${ctx.componentPath}/props/order/field`,
    CARTESIAN_MATCH_HINT,
    component.props.order?.field,
  );
  checkChartSeriesField(
    ctx,
    component.props.categoryField,
    component.props.series,
    component.props.seriesField,
    component.props.dualAxis,
  );
  checkBarSeriesFieldConflicts(ctx, component.props);
  component.props.series.forEach((series, index): void => {
    const seriesPath = `${ctx.componentPath}/props/series/${index}`;
    checkChartSeries(ctx, series, seriesPath);
    if ('markerColorRule' in series && series.markerColorRule && series.kind !== 'line') {
      ctx.errors.push(
        schemaError(`${seriesPath}/markerColorRule`, '圆点颜色规则仅支持柱线组合中的字段折线系列'),
      );
    }
  });
  checkMixedBarSeries(ctx, component);
  checkBarForecastBoundary(ctx, component);
  ctx.errors.push(
    ...actionErrors(
      ctx.componentPath,
      ctx.page,
      component,
      bindingChecker(ctx),
      component.props.actions,
    ),
  );
}

export function validateLineChart(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'lineChart' }>,
): void {
  if (component.props.showValueLabels && component.props.showPointLabels) {
    ctx.errors.push(
      schemaError(
        `${ctx.componentPath}/props/showValueLabels`,
        'showValueLabels 不得与 showPointLabels 同时启用',
      ),
    );
  }
  checkBinding(ctx, component.props.xField, `${ctx.componentPath}/props/xField`, 'dimension');
  forbidChartMatch(
    ctx,
    `${ctx.componentPath}/props/xField`,
    CARTESIAN_MATCH_HINT,
    component.props.xField,
  );
  checkChartSeriesField(
    ctx,
    component.props.xField,
    component.props.series,
    component.props.seriesField,
    component.props.dualAxis,
  );
  component.props.series.forEach((series, index): void =>
    checkChartSeries(ctx, series, `${ctx.componentPath}/props/series/${index}`),
  );
  ctx.errors.push(
    ...actionErrors(
      ctx.componentPath,
      ctx.page,
      component,
      bindingChecker(ctx),
      component.props.actions,
    ),
  );
}

export function validatePieChart(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'pieChart' }>,
): void {
  checkBinding(
    ctx,
    component.props.categoryField,
    `${ctx.componentPath}/props/categoryField`,
    'dimension',
  );
  forbidChartMatch(
    ctx,
    `${ctx.componentPath}/props/categoryField`,
    PIE_MATCH_HINT,
    component.props.categoryField,
  );
  checkValueSource(ctx, component.props, `${ctx.componentPath}/props`, 'valueField', 'measure');
  forbidChartMatch(
    ctx,
    `${ctx.componentPath}/props/valueField`,
    PIE_MATCH_HINT,
    valueSourceBinding(component.props),
  );
  component.props.legend?.columns.forEach((column, index): void => {
    if (!('field' in column)) {
      return;
    }
    const columnPath = `${ctx.componentPath}/props/legend/columns/${index}`;
    checkBinding(ctx, column.field, `${columnPath}/field`, 'measure');
    forbidChartMatch(ctx, `${columnPath}/field`, PIE_MATCH_HINT, column.field);
    if (column.colorRule) {
      checkColorRule(ctx, column.field, columnPath, false);
    }
  });
  if (component.props.sort && component.props.categoryOrder) {
    ctx.errors.push(
      schemaError(`${ctx.componentPath}/props/categoryOrder`, 'categoryOrder 与 sort 不得同时声明'),
    );
  }
  if (
    component.props.categoryOrder &&
    new Set(component.props.categoryOrder.map((value): string => JSON.stringify(value))).size !==
      component.props.categoryOrder.length
  ) {
    ctx.errors.push(schemaError(`${ctx.componentPath}/props/categoryOrder`, '类别顺序不得重复'));
  }
  if (component.props.legend && component.props.variant === 'compactRing') {
    ctx.errors.push(
      schemaError(`${ctx.componentPath}/props/legend`, '表格式图例不能与 compactRing 同时声明'),
    );
  }
  if (component.props.legend && component.props.echartsOption?.legend !== undefined) {
    ctx.errors.push(
      schemaError(
        `${ctx.componentPath}/props/echartsOption/legend`,
        '表格式图例由组件管理，不得再声明 ECharts legend',
      ),
    );
  }
  ctx.errors.push(
    ...actionErrors(
      ctx.componentPath,
      ctx.page,
      component,
      bindingChecker(ctx),
      component.props.actions,
    ),
  );
}

export function validateMapChart(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'mapChart' }>,
): void {
  const check = bindingChecker(ctx);
  checkBinding(ctx, component.props.nameField, `${ctx.componentPath}/props/nameField`, 'dimension');
  checkValueSource(ctx, component.props, `${ctx.componentPath}/props`, 'valueField', 'measure');
  (component.props.tooltipFields ?? []).forEach((item, index): void =>
    checkValueSource(ctx, item, `${ctx.componentPath}/props/tooltipFields/${index}`, 'field'),
  );
  if (component.props.tooltipFields && component.props.tooltipRows) {
    ctx.errors.push(
      schemaError(
        `${ctx.componentPath}/props/tooltipRows`,
        'tooltipRows 与 tooltipFields 不能同时声明',
      ),
    );
  }
  component.props.tooltipRows?.forEach((item, index): void => {
    const path = `${ctx.componentPath}/props/tooltipRows/${index}`;
    checkValueSource(ctx, item, path, 'field', 'measure');
    if (item.comparison) {
      checkValueSource(ctx, item.comparison, `${path}/comparison`, 'field', 'measure');
    }
  });
  checkMapPinnedSummaryBindings(ctx, component);
  ctx.errors.push(...mapPinnedSummaryErrors(ctx.page, component, ctx.componentPath));
  ctx.errors.push(...mapLegendErrors(component, ctx.componentPath));
  ctx.errors.push(...mapHierarchyErrors(ctx.page, component, ctx.componentPath, check));
  ctx.errors.push(
    ...actionErrors(ctx.componentPath, ctx.page, component, check, component.props.actions),
  );
}

function checkMapPinnedSummaryBindings(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'mapChart' }>,
): void {
  const summary = component.props.pinnedSummary;
  if (!summary) {
    return;
  }
  checkBinding(
    ctx,
    summary.matchField,
    `${ctx.componentPath}/props/pinnedSummary/matchField`,
    'dimension',
  );
  checkBinding(
    ctx,
    summary.titleField,
    `${ctx.componentPath}/props/pinnedSummary/titleField`,
    'dimension',
  );
  summary.fields.forEach((item, index): void =>
    checkValueSource(
      ctx,
      item,
      `${ctx.componentPath}/props/pinnedSummary/fields/${index}`,
      'field',
    ),
  );
}

export function validateGauge(
  ctx: ComponentValidationContext,
  component: Extract<Component, { type: 'gauge' }>,
): void {
  checkValueSource(ctx, component.props, `${ctx.componentPath}/props`, 'valueField', 'measure');
  ctx.errors.push(
    ...actionErrors(
      ctx.componentPath,
      ctx.page,
      component,
      bindingChecker(ctx),
      component.props.actions,
    ),
  );
}

/**
 * 分档图例是着色契约:每档只声明取值下界,上界由下一档隐含,最后一档开口
 * 向上。下界必须严格递增,否则「某个取值属于哪一档」没有唯一答案。
 */
function mapLegendErrors(
  component: Extract<Component, { type: 'mapChart' }>,
  componentPath: string,
): TypedError[] {
  const bands = component.props.legend?.bands;
  if (!bands) {
    return [];
  }
  const errors: TypedError[] = [];
  bands.forEach((band, index): void => {
    const previous = bands[index - 1];
    if (previous !== undefined && band.from <= previous.from) {
      errors.push(
        schemaError(
          `${componentPath}/props/legend/bands/${index}/from`,
          `图例档位下界必须严格递增:第 ${index + 1} 档 ${band.from} 不大于第 ${index} 档 ${previous.from}`,
        ),
      );
    }
  });
  return errors;
}

/**
 * 固定地域摘要是 regionalOverview 形态的一部分。声明在其它形态上会被组件
 * 静默忽略，因此在协议层拒绝；匹配值与重复标签也必须在进入 keyed 渲染前
 * 判定，避免「合法页面但没有摘要」或重复 key 的运行时错误。
 */
function mapPinnedSummaryErrors(
  page: Page,
  component: Extract<Component, { type: 'mapChart' }>,
  componentPath: string,
): TypedError[] {
  const summary = component.props.pinnedSummary;
  if (!summary) {
    return [];
  }
  const path = `${componentPath}/props/pinnedSummary`;
  const errors: TypedError[] = [];
  if (component.props.variant !== 'regionalOverview') {
    errors.push(schemaError(path, 'pinnedSummary 只能用于 variant: regionalOverview 的地图'));
  }

  const matched = resolveBinding(page, component, summary.matchField);
  if (!('error' in matched) && !matchesFieldValue(summary.matchValue, matched.field)) {
    errors.push(
      schemaError(
        `${path}/matchValue`,
        `匹配值不符合字段 ${matched.fieldName} 的类型 ${matched.field.type}`,
      ),
    );
  }

  const labels = new Set<string>();
  summary.fields.forEach((field, index): void => {
    const label = String(field.label);
    if (labels.has(label)) {
      errors.push(schemaError(`${path}/fields/${index}/label`, `地域摘要字段标签重复:${label}`));
    }
    labels.add(label);
  });
  return errors;
}

function mapHierarchyErrors(
  page: Page,
  component: Extract<Component, { type: 'mapChart' }>,
  componentPath: string,
  check: BindingCheck,
): TypedError[] {
  const errors: TypedError[] = [];
  const filterId = component.props.hierarchyFilter;
  if (filterId === undefined) {
    checkUnboundHierarchyFields(component, componentPath, errors);
    return errors;
  }
  const target = (page.filters ?? []).find((filter): boolean => filter.id === filterId);
  if (!target) {
    errors.push(
      schemaError(
        `${componentPath}/props/hierarchyFilter`,
        `地图下钻引用了未声明的筛选器:${filterId}`,
      ),
    );
    return errors;
  }
  if (target.type !== 'dimension' || !target.hierarchy || target.hierarchy.length === 0) {
    errors.push(
      schemaError(
        `${componentPath}/props/hierarchyFilter`,
        `地图下钻目标必须是声明了 hierarchy 的维度筛选器:${filterId}`,
      ),
    );
  }
  if (component.props.levelField) {
    check(component.props.levelField, `${componentPath}/props/levelField`, 'dimension');
  }
  if (component.props.parentField) {
    check(component.props.parentField, `${componentPath}/props/parentField`, 'dimension');
  }
  if (component.props.codeField) {
    check(component.props.codeField, `${componentPath}/props/codeField`, 'dimension');
  }
  if (target.type === 'dimension' && target.hierarchy && component.props.levelMaps) {
    const levelIds = new Set(target.hierarchy.map((level): string => level.id));
    for (const levelId of Object.keys(component.props.levelMaps)) {
      if (!levelIds.has(levelId)) {
        errors.push(
          schemaError(
            `${componentPath}/props/levelMaps/${escapePointer(levelId)}`,
            `levelMaps 引用了筛选器 ${filterId} 未声明的层级:${levelId}`,
          ),
        );
      }
    }
  }
  return errors;
}

function checkUnboundHierarchyFields(
  component: Extract<Component, { type: 'mapChart' }>,
  componentPath: string,
  errors: TypedError[],
): void {
  if (component.props.levelField) {
    errors.push(
      schemaError(
        `${componentPath}/props/levelField`,
        'levelField 只能与 hierarchyFilter 一起使用',
      ),
    );
  }
  if (component.props.parentField) {
    errors.push(
      schemaError(
        `${componentPath}/props/parentField`,
        'parentField 只能与 hierarchyFilter 一起使用',
      ),
    );
  }
  if (component.props.levelMaps) {
    errors.push(
      schemaError(`${componentPath}/props/levelMaps`, 'levelMaps 只能与 hierarchyFilter 一起使用'),
    );
  }
}
