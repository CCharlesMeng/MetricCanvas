/**
 * Core 3 Dashboard evaluation scenarios for `mc-relay-dashboard-*.tar.gz`.
 * Grounded in real Relay failure modes (sessions 008/009/010) and header filter linkage/candidate richness.
 */
import { CURRENT_MINOR, PAGE_SCHEMA_MAJOR } from '../../../packages/page/src/version-bounds';

export type EvalCaseMode = 'create' | 'edit';

export interface EvalCaseRequirements {
  minDynamicCandidateFilters: number;
  requireFilterRows?: boolean;
  requireSearchable?: boolean;
  requireMultiSelect?: boolean;
  requireFilterGroup?: boolean;
  requireVisibleWhen?: boolean;
  requirePagePatch?: boolean;
  requireQueryPagination?: boolean;
  requireNavigate?: boolean;
  minMetricCards?: number;
  minCharts?: number;
  minTables?: number;
  preservedDataSources?: string[];
  preservedSectionIds?: string[];
}

export interface RelayEvalCase {
  id: string;
  title: string;
  mode: EvalCaseMode;
  userPrompt: string;
  dqeContext: Record<string, unknown>;
  seedPage?: Record<string, unknown>;
  requirements: EvalCaseRequirements;
}

const SCHEMA_VERSION = `${PAGE_SCHEMA_MAJOR}.${CURRENT_MINOR}`;

function buildCase02SeedPage(): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'biz-compliance-monitor',
    layout: 'dashboard',
    meta: {
      title: 'i18n:page.title',
      description: '商务规范监控存量看板',
    },
    filters: [
      {
        id: 'period',
        label: 'i18n:filter.period',
        type: 'timeRange',
        display: 'period',
        precision: 'month',
        required: true,
        default: { mode: 'month' },
      },
    ],
    dataSources: {
      'kpi-summary': {
        fields: {
          'signed-amount': {
            type: 'money',
            role: 'measure',
            currency: 'CNY',
            unit: '万元',
            label: 'i18n:field.signedAmount',
            defaultFormat: 'cny-adaptive',
            queryField: '签约金额',
          },
          'compliance-rate': {
            type: 'number',
            role: 'measure',
            unit: '%',
            label: 'i18n:field.complianceRate',
            defaultFormat: 'percent-1',
            queryField: '商务申请规范率',
          },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            filterBindings: {
              period: { target: 'time', queryField: '统计月份', valueFormat: 'iso' },
            },
            body: {
              dsl_list: [
                {
                  output_dims: [],
                  output_metrics: ['签约金额', '商务申请规范率'],
                  filter: { dims: [], metrics: [] },
                },
              ],
            },
          },
        },
      },
      'office-detail': {
        fields: {
          'office-name': {
            type: 'string',
            role: 'dimension',
            nullable: false,
            label: 'i18n:field.officeName',
            queryField: '代表处',
          },
          'signed-amount': {
            type: 'money',
            role: 'measure',
            currency: 'CNY',
            unit: '万元',
            label: 'i18n:field.signedAmount',
            defaultFormat: 'cny-adaptive',
            queryField: '签约金额',
          },
          'compliance-rate': {
            type: 'number',
            role: 'measure',
            unit: '%',
            label: 'i18n:field.complianceRate',
            defaultFormat: 'percent-1',
            queryField: '商务申请规范率',
          },
        },
        source: {
          type: 'query',
          resultScope: 'complete',
          query: {
            language: 'dqe',
            filterBindings: {
              period: { target: 'time', queryField: '统计月份', valueFormat: 'iso' },
            },
            body: {
              dsl_list: [
                {
                  output_dims: ['代表处'],
                  output_metrics: ['签约金额', '商务申请规范率'],
                  filter: { dims: [], metrics: [] },
                  order: { order_by_field: '签约金额', type: 'desc' },
                },
              ],
            },
          },
        },
      },
    },
    sections: [
      {
        id: 'header-sec',
        components: [
          {
            id: 'page-header',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              identity: { title: 'i18n:page.title' },
              filterIds: ['period'],
            },
          },
        ],
      },
      {
        id: 'kpi-sec',
        title: 'i18n:sec.kpi',
        components: [
          {
            id: 'kpi-signed',
            type: 'metricCard',
            layout: { span: 6 },
            data: { main: 'kpi-summary' },
            props: {
              title: 'i18n:field.signedAmount',
              rows: [{ valueField: 'signed-amount', label: 'i18n:field.signedAmount' }],
            },
          },
          {
            id: 'kpi-rate',
            type: 'metricCard',
            layout: { span: 6 },
            data: { main: 'kpi-summary' },
            props: {
              title: 'i18n:field.complianceRate',
              rows: [{ valueField: 'compliance-rate', label: 'i18n:field.complianceRate' }],
            },
          },
        ],
      },
      {
        id: 'detail-sec',
        title: 'i18n:sec.detail',
        components: [
          {
            id: 'office-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'office-detail' },
            props: {
              rowKey: 'office-name',
              columns: [
                { field: 'office-name', title: 'i18n:field.officeName' },
                { field: 'signed-amount', title: 'i18n:field.signedAmount', sortable: true },
                { field: 'compliance-rate', title: 'i18n:field.complianceRate', sortable: true },
              ],
            },
          },
        ],
      },
    ],
    i18n: {
      defaultLocale: 'zh-CN',
      locales: {
        'zh-CN': {
          messages: {
            'page.title': '商务规范监控看板',
            'filter.period': '统计月份',
            'field.signedAmount': '签约金额',
            'field.complianceRate': '商务申请规范率',
            'field.officeName': '代表处',
            'sec.kpi': '核心指标',
            'sec.detail': '代表处明细',
          },
        },
      },
    },
  };
}

export const RELAY_EVAL_CASES: readonly RelayEvalCase[] = [
  {
    id: 'case-01-ioc-overview-filters',
    title: '新建 IOC 多维经营总览看板（动态页头筛选 + 多行筛选栏 + 全页联动）',
    mode: 'create',
    userPrompt: [
      '请新建一个「全球云服务商务经营总览」Dashboard 页面（layout: "dashboard"），满足以下业务要求：',
      '1. 页头使用 iocHeader，分为两行筛选栏（filterRows）：',
      '   - 第 1 行（业务范围）：「区域（region）」和「云服务类型（cloud-service）」，两个维度筛选器都必须通过独立无过滤 DQE 候选数据源（candidates）动态拉取全量可选项，且开启搜索（searchable: true）与多选（selection.mode: "multiple"），不要手写死 2-3 个静态 options；',
      '   - 第 2 行（时间与口径）：「统计期间（stat-month）」月度时间区间筛选，以及「仅看重点国代（key-only）」布尔开关筛选（开启时按 DQE 字段「是否重点国代」等于 "是" 过滤）。',
      '2. 正文 3 个业务分区：',
      '   - 核心 KPI 区：3 张 metricCard（签约金额、商务申请规范率、超期审批单数），绑定总览查询源；',
      '   - 趋势与分布区：左侧月度趋势 lineChart（签约金额 + 商务申请规范率），右侧区域排行 barChart（按签约金额对比各区域）；',
      '   - 代表处明细区：table 展示代表处、区域、签约金额、商务申请规范率、超期审批单数，支持排序。',
      '3. 所有查询数据源均使用 query 类型且不写 source.initial（零静态初始数据）；页头每一个筛选器都必须真实联动到对应业务查询数据源的 filterBindings，不能出现未消费的假筛选。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      candidateQueries: [
        {
          suggestedId: 'region-options',
          dsl: {
            output_dims: ['区域'],
            output_metrics: ['签约金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '签约金额', type: 'desc' },
          },
          sampleRows: [{ 区域: '中国区', 签约金额: 18500 }, { 区域: '欧洲区', 签约金额: 9200 }],
          note: '独立无过滤候选数据源，不要挂载 filterBindings',
        },
        {
          suggestedId: 'service-options',
          dsl: {
            output_dims: ['云服务类型'],
            output_metrics: ['签约金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '签约金额', type: 'desc' },
          },
          sampleRows: [{ 云服务类型: '弹性计算', 签约金额: 12000 }, { 云服务类型: 'AI算力', 签约金额: 8800 }],
          note: '独立无过滤候选数据源，不要挂载 filterBindings',
        },
      ],
      businessQueries: [
        {
          suggestedId: 'kpi-overview',
          dsl: {
            output_dims: [],
            output_metrics: ['签约金额', '商务申请规范率', '超期审批单数'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 签约金额: 42800.5, 商务申请规范率: 0.946, 超期审批单数: 19 }],
          supportedFilterFields: { region: '区域', 'cloud-service': '云服务类型', 'stat-month': '统计月份', 'key-only': '是否重点国代' },
        },
        {
          suggestedId: 'monthly-trend',
          dsl: {
            output_dims: ['统计月份'],
            output_metrics: ['签约金额', '商务申请规范率'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '统计月份', type: 'asc' },
          },
          sampleRows: [{ 统计月份: '2026-10', 签约金额: 20100, 商务申请规范率: 0.935 }, { 统计月份: '2026-11', 签约金额: 22700.5, 商务申请规范率: 0.946 }],
          supportedFilterFields: { region: '区域', 'cloud-service': '云服务类型', 'stat-month': '统计月份', 'key-only': '是否重点国代' },
        },
        {
          suggestedId: 'region-ranking',
          dsl: {
            output_dims: ['区域'],
            output_metrics: ['签约金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '签约金额', type: 'desc' },
          },
          sampleRows: [{ 区域: '中国区', 签约金额: 18500 }, { 区域: '欧洲区', 签约金额: 9200 }],
          supportedFilterFields: { region: '区域', 'cloud-service': '云服务类型', 'stat-month': '统计月份', 'key-only': '是否重点国代' },
        },
        {
          suggestedId: 'office-detail',
          dsl: {
            output_dims: ['代表处', '区域'],
            output_metrics: ['签约金额', '商务申请规范率', '超期审批单数'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '签约金额', type: 'desc' },
          },
          sampleRows: [{ 代表处: '深圳代表处', 区域: '中国区', 签约金额: 5200, 商务申请规范率: 0.96, 超期审批单数: 2 }],
          supportedFilterFields: { region: '区域', 'cloud-service': '云服务类型', 'stat-month': '统计月份', 'key-only': '是否重点国代' },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 2,
      requireFilterRows: true,
      requireSearchable: true,
      requireMultiSelect: true,
      minMetricCards: 3,
      minCharts: 2,
      minTables: 1,
    },
  },
  {
    id: 'case-02-iterative-patch-filters',
    title: '存量看板局部迭代（增量补配动态筛选 + filterGroup + visibleWhen）',
    mode: 'edit',
    userPrompt: [
      '请基于当前目录下的存量页面 input-page.json 进行精准增量修改（禁止丢弃已有分区、数据源和 i18n 键），满足以下需求：',
      '1. 新增页头维度筛选器「业务域（biz-domain）」：必须通过新增独立无过滤 DQE 候选数据源 biz-domain-options（推荐用 dataSource.build + page.bind）配置动态 candidates，开启 searchable: true 与多选（selection.mode: "multiple"），并挂入页头 iocHeader。',
      '2. 将「biz-domain」同时绑定到已有 kpi-summary 和 office-detail 两个数据源的 source.query.filterBindings（DQE 字段名：业务域）。',
      '3. 在 detail-sec 分区中新增一个卡片内筛选组件 filterGroup（分段按钮），绑定新筛选器 scope-mode（可选项：全部 "all"、重点国代 "key-rep"，默认 "all"），并将 scope-mode 绑定到 office-detail 的 filterBindings（DQE 字段名：国代范围）。',
      '4. 在 detail-sec 中新增一条口径提示文本组件（text），配置 visibleWhen 使其仅在 scope-mode 等于 "key-rep" 时显示（提示文案：当前仅统计重点国代口径）。',
      '5. 不得写入任何 source.initial。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      newCandidateQuery: {
        suggestedId: 'biz-domain-options',
        dsl: {
          output_dims: ['业务域'],
          output_metrics: ['签约金额'],
          filter: { dims: [], metrics: [] },
          order: { order_by_field: '签约金额', type: 'desc' },
        },
        sampleRows: [{ 业务域: '运营商BG', 签约金额: 16000 }, { 业务域: '政企BG', 签约金额: 11200 }],
      },
      newFilterBindings: {
        'biz-domain': { target: 'dimension', queryField: '业务域', targetDataSources: ['kpi-summary', 'office-detail'] },
        'scope-mode': { target: 'dimension', queryField: '国代范围', targetDataSources: ['office-detail'] },
      },
    },
    seedPage: buildCase02SeedPage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      requireSearchable: true,
      requireMultiSelect: true,
      requireFilterGroup: true,
      requireVisibleWhen: true,
      preservedDataSources: ['kpi-summary', 'office-detail'],
      preservedSectionIds: ['header-sec', 'kpi-sec', 'detail-sec'],
    },
  },
  {
    id: 'case-03-paged-table-drilldown',
    title: '复杂后端分页明细表（query pagination + 动态搜索筛选 + 行跳转）',
    mode: 'create',
    userPrompt: [
      '请新建一个「高风险商务审批明细」Dashboard 页面（layout: "dashboard"），满足以下业务要求：',
      '1. 页头使用 iocHeader，包含 3 个筛选器：',
      '   - 「区域（region）」：通过独立无过滤 DQE 候选源（candidates）动态获取，开启 searchable: true 和多选；',
      '   - 「审批状态（approval-status）」：静态枚举（待审批 "pending"、已驳回 "rejected"、超期预警 "overdue"）；',
      '   - 「统计月份（period）」：月度时间筛选。',
      '2. 主体为一张高风险审批明细表（table）：',
      '   - 启用后端查询分页（每页 20 条），并与对应 query 数据源的分页配置保持一致；',
      '   - 包含审批单号、代表处、区域、审批状态、签约金额（货币格式）、超期天数（整数）、规范率（百分比），金额和超期天数支持排序；',
      '   - 点击审批单号可跳转（navigate）至详情页 /pages/approval-detail，并传递参数 approval-id（来源当前行审批单号字段）。',
      '3. 所有数据源均为 query 类型且零 source.initial；页头 3 个筛选器必须全部绑定到主表数据源的 filterBindings。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      candidateQueries: [
        {
          suggestedId: 'region-options',
          dsl: {
            output_dims: ['区域'],
            output_metrics: ['签约金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '签约金额', type: 'desc' },
          },
          sampleRows: [{ 区域: '中国区', 签约金额: 18500 }, { 区域: '欧洲区', 签约金额: 9200 }],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'approval-records',
          supportsQueryPagination: true,
          dsl: {
            output_dims: ['审批单号', '代表处', '区域', '审批状态'],
            output_metrics: ['签约金额', '超期天数', '商务申请规范率'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '超期天数', type: 'desc' },
            page_info: { page_num: 1, page_size: 20 },
          },
          sampleRows: [
            {
              审批单号: 'APR-2026-001',
              代表处: '深圳代表处',
              区域: '中国区',
              审批状态: 'overdue',
              签约金额: 860.5,
              超期天数: 9,
              商务申请规范率: 0.88,
            },
          ],
          supportedFilterFields: { region: '区域', 'approval-status': '审批状态', period: '统计月份' },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 1,
      requireSearchable: true,
      requireMultiSelect: true,
      requireQueryPagination: true,
      requireNavigate: true,
      minTables: 1,
    },
  },
];

export function selectEvalCases(caseIds?: readonly string[]): RelayEvalCase[] {
  if (!caseIds || caseIds.length === 0) return [...RELAY_EVAL_CASES];
  const wanted = new Set(caseIds);
  const selected = RELAY_EVAL_CASES.filter((c) => wanted.has(c.id));
  if (selected.length !== wanted.size) {
    const found = new Set(selected.map((c) => c.id));
    const missing = [...wanted].filter((id) => !found.has(id));
    throw new Error(`Unknown eval case id(s): ${missing.join(', ')}`);
  }
  return selected;
}
