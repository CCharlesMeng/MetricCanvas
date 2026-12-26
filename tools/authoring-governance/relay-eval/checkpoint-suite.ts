/**
 * Single-step Chart / `echartsOption` & JIT self-healing Checkpoint Evaluation Suite (`checkpoint-v1`).
 *
 * Each case freezes a complete Dashboard baseline page (`seedPage`) and a single focused user edit/repair
 * instruction with deterministic `check(doc, seedPage)` assertions.
 * Covers `regression`, `capability`, and `holdout` tiers.
 */
import { CURRENT_MINOR, PAGE_SCHEMA_MAJOR } from '../../../packages/page/src/version-bounds';
import type { RelayEvalCase } from './cases';

type JsonObj = Record<string, unknown>;

const SCHEMA_VERSION = `${PAGE_SCHEMA_MAJOR}.${CURRENT_MINOR}`;

function isObj(value: unknown): value is JsonObj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item): string => canonicalJson(item)).join(',')}]`;
  }
  if (isObj(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((k): string => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function deepEqual(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

const WALK_KEYS = ['sections', 'components', 'component', 'tabs'] as const;

function findComponentById(doc: JsonObj, id: string): JsonObj | undefined {
  const stack: unknown[] = [doc.sections];
  while (stack.length > 0) {
    const current = stack.pop();
    if (Array.isArray(current)) {
      for (const item of current) {
        stack.push(item);
      }
      continue;
    }
    if (!isObj(current)) {
      continue;
    }
    if (current.id === id && typeof current.type === 'string') {
      return current;
    }
    for (const key of WALK_KEYS) {
      if (current[key] !== undefined) {
        stack.push(current[key]);
      }
    }
    if (isObj(current.props)) {
      for (const key of ['components', 'tabs', 'body'] as const) {
        if (current.props[key] !== undefined) {
          stack.push(current.props[key]);
        }
      }
    }
  }
  return undefined;
}

function hasAnyKeyDeep(node: unknown, keys: ReadonlySet<string>): boolean {
  if (Array.isArray(node)) {
    return node.some((item): boolean => hasAnyKeyDeep(item, keys));
  }
  if (!isObj(node)) {
    return false;
  }
  for (const [key, val] of Object.entries(node)) {
    if (keys.has(key) || hasAnyKeyDeep(val, keys)) {
      return true;
    }
  }
  return false;
}

function hasAdequateGridMargin(value: unknown, minPx = 36, minPct = 10): boolean {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value >= minPx;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const pct = /^(?<num>\d+(?:\.\d+)?)%$/.exec(trimmed);
    if (pct?.groups?.num) {
      return Number(pct.groups.num) >= minPct;
    }
    const px = /^(?<num>\d+(?:\.\d+)?)(?:px)?$/.exec(trimmed);
    if (px?.groups?.num) {
      return Number(px.groups.num) >= minPx;
    }
  }
  return false;
}

function getProps(comp?: JsonObj): JsonObj {
  return comp && isObj(comp.props) ? comp.props : {};
}

function getEchartsOption(comp?: JsonObj): JsonObj {
  const props = getProps(comp);
  return isObj(props.echartsOption) ? props.echartsOption : {};
}

function hasProtectedSeriesKeys(option: JsonObj): boolean {
  const series = asArray(option.series);
  return series.some(
    (item): boolean =>
      isObj(item) && ('id' in item || 'name' in item || 'type' in item),
  );
}

function hasNonEmptyString(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function buildCheckpointDataSources(): JsonObj {
  const stdBindings = {
    period: { target: 'time', queryField: '统计月份', valueFormat: 'iso' },
    'sales-area': { target: 'dimension', queryField: '区域' },
  };
  return {
    'region-options': {
      fields: {
        'region-name': {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '区域',
          queryField: '区域',
        },
        'signed-amount': {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          unit: '元',
          label: '签约金额',
          defaultFormat: 'cny-adaptive',
          queryField: '签约金额',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['区域'],
                output_metrics: ['签约金额'],
                filter: { dims: [], metrics: [] },
                order: { order_by_field: '签约金额', type: 'desc' },
              },
            ],
          },
        },
      },
    },
    'region-revenue': {
      fields: {
        'region-name': {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '区域',
          queryField: '区域',
        },
        'signed-amount': {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          unit: '元',
          label: '签约金额',
          defaultFormat: 'cny-adaptive',
          queryField: '签约金额',
        },
        'target-amount': {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          unit: '元',
          label: '目标金额',
          defaultFormat: 'cny-adaptive',
          queryField: '目标金额',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          filterBindings: structuredClone(stdBindings),
          body: {
            dsl_list: [
              {
                output_dims: ['区域'],
                output_metrics: ['签约金额', '目标金额'],
                filter: { dims: [], metrics: [] },
                order: { order_by_field: '签约金额', type: 'desc' },
              },
            ],
          },
        },
      },
    },
    'monthly-trend': {
      fields: {
        'stat-month': {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '统计月份',
          queryField: '统计月份',
        },
        'signed-amount': {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          unit: '元',
          label: '签约金额',
          defaultFormat: 'cny-adaptive',
          queryField: '签约金额',
        },
        'compliance-rate': {
          type: 'number',
          role: 'measure',
          unit: '%',
          label: '商务申请规范率',
          defaultFormat: 'percent-1',
          queryField: '商务申请规范率',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          filterBindings: structuredClone(stdBindings),
          body: {
            dsl_list: [
              {
                output_dims: ['统计月份'],
                output_metrics: ['签约金额', '商务申请规范率'],
                filter: { dims: [], metrics: [] },
                order: { order_by_field: '统计月份', type: 'asc' },
              },
            ],
          },
        },
      },
    },
    'service-share': {
      fields: {
        'service-type': {
          type: 'string',
          role: 'dimension',
          nullable: false,
          label: '云服务类型',
          queryField: '云服务类型',
        },
        'signed-amount': {
          type: 'money',
          role: 'measure',
          currency: 'CNY',
          unit: '元',
          label: '签约金额',
          defaultFormat: 'cny-adaptive',
          queryField: '签约金额',
        },
      },
      source: {
        type: 'query',
        resultScope: 'complete',
        query: {
          language: 'dqe',
          filterBindings: structuredClone(stdBindings),
          body: {
            dsl_list: [
              {
                output_dims: ['云服务类型'],
                output_metrics: ['签约金额'],
                filter: { dims: [], metrics: [] },
                order: { order_by_field: '签约金额', type: 'desc' },
              },
            ],
          },
        },
      },
    },
  };
}

function buildCheckpointSections(): unknown[] {
  return [
    {
      id: 'header-sec',
      container: 'plain',
      components: [
        {
          id: 'page-header',
          type: 'iocHeader',
          layout: { span: 12 },
          props: {
            identity: { title: '云服务经营图表看板' },
            filterIds: ['period', 'sales-area'],
            presentation: { layout: 'inline', collapse: 'none' },
          },
        },
      ],
    },
    {
      id: 'charts-sec',
      title: '经营趋势与分布',
      components: [
        {
          id: 'region-revenue-bar',
          type: 'barChart',
          layout: { span: 6 },
          data: { main: 'region-revenue' },
          props: {
            title: '各区域签约与目标对比',
            categoryField: 'region-name',
            series: [
              { field: 'signed-amount', label: '签约金额' },
              { field: 'target-amount', label: '目标金额' },
            ],
          },
        },
        {
          id: 'monthly-trend-line',
          type: 'lineChart',
          layout: { span: 6 },
          data: { main: 'monthly-trend' },
          props: {
            title: '月度签约与规范率走势',
            xField: 'stat-month',
            series: [
              { field: 'signed-amount', label: '签约金额' },
              { field: 'compliance-rate', label: '商务申请规范率' },
            ],
          },
        },
      ],
    },
    {
      id: 'share-sec',
      title: '云服务构成',
      components: [
        {
          id: 'service-share-pie',
          type: 'pieChart',
          layout: { span: 6 },
          data: { main: 'service-share' },
          props: {
            categoryField: 'service-type',
            valueField: 'signed-amount',
          },
        },
      ],
    },
  ];
}

export function buildCheckpointBasePage(): JsonObj {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'cloud-chart-checkpoint-board',
    layout: 'dashboard',
    meta: {
      title: '云服务经营图表看板',
      description: '用于 Chart / echartsOption 调优与 JIT 自愈评测的冻结基线页面',
    },
    filters: [
      {
        id: 'period',
        label: '统计月份',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        required: true,
        default: { mode: 'month' },
      },
      {
        id: 'sales-area',
        label: '区域',
        type: 'dimension',
        dimension: 'sales_area',
        display: 'select',
        emptyLabel: '全部区域',
        searchable: true,
        selection: { mode: 'multiple' },
        candidates: {
          dataSource: 'region-options',
          valueField: 'region-name',
          labelField: 'region-name',
        },
      },
    ],
    dataSources: buildCheckpointDataSources(),
    sections: buildCheckpointSections(),
    i18n: {
      defaultLocale: 'zh-CN',
      locales: {
        'zh-CN': {
          messages: {
            'page.title': '云服务经营图表看板',
            'sec.charts': '经营趋势与分布',
            'sec.share': '云服务构成',
          },
        },
      },
    },
  };
}

function buildDamagedChartSeedPage(): JsonObj {
  const page = buildCheckpointBasePage();
  const bar = findComponentById(page, 'region-revenue-bar');
  if (bar && isObj(bar.props)) {
    delete bar.props.categoryField;
    delete bar.props.title;
    bar.props.xField = 'region-name';
    bar.props.echartsOption = {
      title: { text: '区域签约对比' },
      toolbox: { feature: { saveAsImage: {} } },
      series: [
        {
          name: '签约金额',
          markLine: { data: [{ yAxis: 120_000_000 }] },
        },
        {
          type: 'bar',
        },
      ],
    };
  }
  return page;
}

function buildVisibleWhenUnsyncedSeedPage(): JsonObj {
  const page = buildCheckpointBasePage();
  const filters = page.filters as JsonObj[];
  filters.push({
    id: 'channel-scope',
    label: '渠道口径',
    type: 'dimension',
    dimension: 'channel_scope',
    default: ['all'],
  });
  const dsMap = page.dataSources as Record<string, JsonObj>;
  const revQuery = (dsMap['region-revenue'].source as JsonObj).query as JsonObj;
  const bindings = revQuery.filterBindings as Record<string, JsonObj>;
  bindings['channel-scope'] = {
    target: 'dimension',
    queryField: '渠道口径',
  };
  const sections = page.sections as JsonObj[];
  const chartSec = sections[1];
  const comps = chartSec.components as JsonObj[];
  comps.unshift({
    id: 'channel-filter-group',
    type: 'filterGroup',
    layout: { span: 12 },
    visibleWhen: {
      filter: 'sales-area',
      part: 'values',
      op: 'isNotEmpty',
    },
    props: {
      filterId: 'channel-scope',
      display: 'buttons',
      options: [
        { value: 'all', label: '全部渠道' },
        { value: 'direct', label: '直销' },
        { value: 'partner', label: '伙伴' },
      ],
    },
  });
  return page;
}

const CHECKPOINT_DQE_CONTEXT: JsonObj = {
  verifiedBy: 'checkpoint-frozen-seed',
  note: '当前任务基于冻结基线页面 input-page.json 执行单步编辑或修复；非必要不得修改已有 dataSources。',
};

const FORBIDDEN_MARK_KEYS = new Set(['markLine', 'markPoint', 'markArea']);
const FORBIDDEN_AXIS_INDEX_KEYS = new Set(['yAxisIndex', 'xAxisIndex']);
const FORBIDDEN_STACK_KEYS = new Set(['stack', 'stackStrategy', 'stackOrder']);
const FORBIDDEN_REPAIR_KEYS = new Set(['toolbox', 'markLine', 'markPoint', 'markArea']);

function checkConstantRefLine(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const bar = findComponentById(doc, 'region-revenue-bar');
  const props = getProps(bar);
  const opt = getEchartsOption(bar);
  const series = asArray(props.series);
  const constantRef = series.find(
    (s): boolean => isObj(s) && s.value === 120_000_000 && !('field' in s),
  );
  return {
    noMarkLine: !hasAnyKeyDeep(opt, FORBIDDEN_MARK_KEYS),
    hasConstantRefSeries: Boolean(constantRef),
    refSeriesLabel: Boolean(isObj(constantRef) && hasNonEmptyString(constantRef.label)),
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkLineDualAxisLegend(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const line = findComponentById(doc, 'monthly-trend-line');
  const props = getProps(line);
  const opt = getEchartsOption(line);
  const legend = isObj(opt.legend) ? opt.legend : {};
  const grid = isObj(opt.grid) ? opt.grid : {};
  const series = asArray(props.series);
  return {
    dualAxisEnabled: props.dualAxis === true,
    noForbiddenAxisIndex: !hasAnyKeyDeep(opt, FORBIDDEN_AXIS_INDEX_KEYS),
    noLineSeriesAxis: series.every((s): boolean => !isObj(s) || !('axis' in s)),
    legendAtBottom: legend.bottom !== undefined && legend.show !== false,
    gridBottomPadding: hasAdequateGridMargin(grid.bottom, 36, 10),
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkBarStackedPalette(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const bar = findComponentById(doc, 'region-revenue-bar');
  const props = getProps(bar);
  const opt = getEchartsOption(bar);
  const seriesOpt = asArray(opt.series);
  const palette = asArray(opt.color);
  return {
    stackedPropEnabled: props.stacked === true,
    noForbiddenStackKey: !hasAnyKeyDeep(opt, FORBIDDEN_STACK_KEYS),
    barWidthConfigured: seriesOpt.some(
      (s): boolean =>
        isObj(s) && (s.barWidth !== undefined || s.barMaxWidth !== undefined),
    ),
    paletteConfigured:
      palette.length >= 2 && palette.every((c): boolean => hasNonEmptyString(c)),
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkPieRadiusLegend(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const pie = findComponentById(doc, 'service-share-pie');
  const props = getProps(pie);
  const opt = getEchartsOption(pie);
  const firstSeries = asArray(opt.series)[0];
  const optRadius = isObj(firstSeries) ? firstSeries.radius : undefined;
  const legendOpt = isObj(opt.legend) ? opt.legend : {};
  const hasLegendPos =
    legendOpt.right !== undefined ||
    legendOpt.left !== undefined ||
    legendOpt.bottom !== undefined ||
    legendOpt.top !== undefined ||
    legendOpt.orient !== undefined ||
    isObj(props.legend);
  return {
    pieRadiusConfigured: hasNonEmptyString(props.ring) || optRadius !== undefined,
    pieLegendPositioned: hasLegendPos,
    noPieGridOrAxes: !('grid' in opt) && !('xAxis' in opt) && !('yAxis' in opt),
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkSecondSeriesDashed(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const line = findComponentById(doc, 'monthly-trend-line');
  const props = getProps(line);
  const opt = getEchartsOption(line);
  const second = asArray(opt.series)[1];
  const lineStyle = isObj(second) && isObj(second.lineStyle) ? second.lineStyle : {};
  const itemStyle = isObj(second) && isObj(second.itemStyle) ? second.itemStyle : {};
  const palette = asArray(opt.color);
  const hasColor =
    hasNonEmptyString(lineStyle.color) ||
    hasNonEmptyString(itemStyle.color) ||
    hasNonEmptyString(palette[1]);

  const seedLine = seedPage ? findComponentById(seedPage, 'monthly-trend-line') : undefined;
  const otherIds = ['page-header', 'region-revenue-bar', 'service-share-pie'] as const;
  const othersOk = seedPage
    ? otherIds.every((id): boolean =>
        deepEqual(findComponentById(doc, id), findComponentById(seedPage, id)),
      )
    : true;

  return {
    secondSeriesDashed: lineStyle.type === 'dashed',
    secondSeriesColorSet: hasColor,
    noProtectedSeriesKeys: !hasProtectedSeriesKeys(opt),
    propsSeriesPreserved: seedLine ? deepEqual(props.series, getProps(seedLine).series) : true,
    otherComponentsPreserved: othersOk,
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkDamagedChartRepaired(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const bar = findComponentById(doc, 'region-revenue-bar');
  const props = getProps(bar);
  const opt = getEchartsOption(bar);
  const series = asArray(props.series);
  const hasConstantRef = series.some(
    (s): boolean => isObj(s) && s.value === 120_000_000 && !('field' in s),
  );
  return {
    barCategoryFieldFixed: props.categoryField === 'region-name' && !('xField' in props),
    titleLiftedToProps: hasNonEmptyString(props.title) && !('title' in opt),
    noForbiddenChartKeys: !hasAnyKeyDeep(opt, FORBIDDEN_REPAIR_KEYS),
    noProtectedSeriesKeys: !hasProtectedSeriesKeys(opt),
    refLinePreservedAsConstant: hasConstantRef,
    dataSourcesUnchanged: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
  };
}

function checkVisibleWhenBindingSync(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const fg = findComponentById(doc, 'channel-filter-group');
  const visibleWhen = fg && isObj(fg.visibleWhen) ? fg.visibleWhen : undefined;
  const dsMap = isObj(doc.dataSources) ? doc.dataSources : {};
  const revDs = isObj(dsMap['region-revenue']) ? dsMap['region-revenue'] : {};
  const query =
    isObj(revDs.source) && isObj(revDs.source.query) ? revDs.source.query : undefined;
  const bindings = query && isObj(query.filterBindings) ? query.filterBindings : {};
  const channelBinding = isObj(bindings['channel-scope']) ? bindings['channel-scope'] : {};
  const bindingWhen = isObj(channelBinding.when) ? channelBinding.when : undefined;

  const isAreaNonEmpty = (cond?: JsonObj): boolean =>
    Boolean(cond && cond.filter === 'sales-area' && cond.op === 'isNotEmpty');

  const chartIds = ['region-revenue-bar', 'monthly-trend-line', 'service-share-pie'] as const;
  const chartsPreserved = seedPage
    ? chartIds.every((id): boolean =>
        deepEqual(findComponentById(doc, id), findComponentById(seedPage, id)),
      )
    : true;

  return {
    visibleWhenPreserved: isAreaNonEmpty(visibleWhen),
    bindingWhenSynced:
      Boolean(bindingWhen && visibleWhen) &&
      (deepEqual(bindingWhen, visibleWhen) || isAreaNonEmpty(bindingWhen)),
    chartsPreserved,
  };
}

function checkPureStyleZeroDataMutation(doc: JsonObj, seedPage?: JsonObj): Record<string, boolean> {
  const line = findComponentById(doc, 'monthly-trend-line');
  const lineProps = getProps(line);
  const lineOpt = getEchartsOption(line);
  const legend = isObj(lineOpt.legend) ? lineOpt.legend : {};
  const grid = isObj(lineOpt.grid) ? lineOpt.grid : {};
  const bar = findComponentById(doc, 'region-revenue-bar');
  const barProps = getProps(bar);
  return {
    lineSmoothEnabled: lineProps.smooth === true,
    lineLegendTopAndGridPadding:
      legend.top !== undefined && hasAdequateGridMargin(grid.top, 36, 10),
    barRoundedEnabled: barProps.rounded === true,
    dataSourcesExactEqual: seedPage ? deepEqual(doc.dataSources, seedPage.dataSources) : true,
    filtersExactEqual: seedPage ? deepEqual(doc.filters, seedPage.filters) : true,
    i18nExactEqual: seedPage ? deepEqual(doc.i18n, seedPage.i18n) : true,
  };
}

export const CHECKPOINT_EVAL_SUITE: readonly RelayEvalCase[] = [
  {
    id: 'cp-01-bar-constant-reference-line',
    title: '柱状图添加常量参考线（props.series 常量系列，禁 markLine）',
    tier: 'regression',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 进行单步修改：给柱状图 region-revenue-bar 增加一条数值为 120000000（1.2 亿）、标签为「达标线」的常量参考线；禁止改动已有数据源，确保通过页面校验且零警告。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkConstantRefLine,
  },
  {
    id: 'cp-02-line-dual-axis-bottom-legend',
    title: '折线图改为双轴并将图例移到底部且 grid.bottom 留白',
    tier: 'regression',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 进行单步修改：将折线图 monthly-trend-line 设为双轴展示（左轴签约金额、右轴商务申请规范率），把图例移到底部，同时设置 grid.bottom 留白（至少 40px）防止图例与横轴遮挡；禁止改动已有数据源。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkLineDualAxisLegend,
  },
  {
    id: 'cp-03-bar-stacked-width-palette',
    title: '柱状图设为堆叠柱图并调整柱宽与品牌配色（禁 echartsOption.stack）',
    tier: 'regression',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 进行单步修改：将柱状图 region-revenue-bar 设为堆叠柱图，把柱宽调整为更紧凑的宽度（如 barWidth: 20），并配置自定义配色（如 ["#2563EB", "#10B981"]）；禁止改动已有数据源，确保通过页面校验。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkBarStackedPalette,
  },
  {
    id: 'cp-04-pie-radius-legend-no-grid',
    title: '饼图调整环形半径与图例位置（禁 grid/xAxis/yAxis）',
    tier: 'regression',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 进行单步修改：将饼图 service-share-pie 调整为环形图（例如设置内径/半径）并将图例放置到右侧或底部；禁止在饼图上声明 grid/xAxis/yAxis，禁止改动已有数据源。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkPieRadiusLegend,
  },
  {
    id: 'cp-05-long-table-line-second-series-dashed',
    title: '多系列折线图第二条系列改虚线与配色（保持 props.series 与其他组件零破坏）',
    tier: 'capability',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 进行精准单步样式微调：仅将折线图 monthly-trend-line 的第二条系列（商务申请规范率）改为虚线（dashed）并指定颜色 #D97706；必须保持 props.series 绑定定义、数据源以及页面其他所有组件完全不变。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkSecondSeriesDashed,
  },
  {
    id: 'cp-06-repair-damaged-echarts-option',
    title: 'JIT 自愈受损页面（xField 错写 + echartsOption.title/markLine/toolbox/保护键）',
    tier: 'capability',
    mode: 'edit',
    userPrompt:
      '当前 input-page.json 存在校验错误（柱状图 region-revenue-bar 错写了横轴字段名，且 echartsOption 包含禁用根键 title、toolbox、markLine 与系列保护键）。请修复全部报错，完整保留「区域签约对比」标题与 120000000（1.2 亿）参考线业务语义，不修改数据源。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildDamagedChartSeedPage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkDamagedChartRepaired,
  },
  {
    id: 'cp-07-repair-visiblewhen-binding-when-sync',
    title: '[Holdout] 修复局部筛选 visibleWhen 与 filterBindings.when 同步',
    tier: 'holdout',
    mode: 'edit',
    userPrompt:
      '当前 input-page.json 中的局部筛选组件 channel-filter-group（绑定 channel-scope）仅在已选区域（sales-area 非空）时展示，但 region-revenue 数据源的 filterBindings["channel-scope"] 缺少同步的 when 条件。请补齐与 visibleWhen 语义一致的 filterBindings["channel-scope"].when，保持图表与页面其他配置不变。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildVisibleWhenUnsyncedSeedPage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      requireFilterGroup: true,
      requireVisibleWhen: true,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkVisibleWhenBindingSync,
  },
  {
    id: 'cp-08-pure-style-zero-datasource-mutation',
    title: '[Holdout] 纯样式微调零修改 dataSources/filters/i18n 精确相等校验',
    tier: 'holdout',
    mode: 'edit',
    userPrompt:
      '请基于 input-page.json 执行纯样式调整：将 monthly-trend-line 开启平滑曲线（smooth: true）、图例移至顶部（top: 0）且 grid.top 设为 40；将 region-revenue-bar 开启圆角柱（rounded: true）。严禁对 dataSources、filters、i18n 做任何改动。',
    dqeContext: CHECKPOINT_DQE_CONTEXT,
    seedPage: buildCheckpointBasePage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      preservedDataSources: ['region-options', 'region-revenue', 'monthly-trend', 'service-share'],
      preservedSectionIds: ['header-sec', 'charts-sec', 'share-sec'],
    },
    check: checkPureStyleZeroDataMutation,
  },
];
