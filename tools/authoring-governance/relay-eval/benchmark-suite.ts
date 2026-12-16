/**
 * Unbiased 6-case Dashboard Full Benchmark Suite (`dashboard-full-v1`).
 * Covers 18/18 Dashboard components (100%) and all core Dashboard capabilities
 * using completely fresh business domains and natural business prompts (zero schema spoon-feeding).
 */
import { CURRENT_MINOR, PAGE_SCHEMA_MAJOR } from '../../../packages/page/src/version-bounds';
import type { RelayEvalCase } from './cases';

const SCHEMA_VERSION = `${PAGE_SCHEMA_MAJOR}.${CURRENT_MINOR}`;

export const ALL_DASHBOARD_COMPONENTS = [
  'iocHeader',
  'metricCard',
  'table',
  'lineChart',
  'barChart',
  'pieChart',
  'gauge',
  'mapChart',
  'rankingCard',
  'rankingDetailCard',
  'categoryBreakdown',
  'compositeCard',
  'tabContainer',
  'filterGroup',
  'keyValuePanel',
  'fieldText',
  'text',
  'button',
] as const;

function buildBench06SeedPage(): Record<string, unknown> {
  return {
    schemaVersion: SCHEMA_VERSION,
    id: 'energy-site-ops-board',
    layout: 'dashboard',
    meta: {
      title: '能源站点运维监控看板',
      description: '存量站点运维监控看板，含期间筛选、核心告警指标卡与站点明细表。',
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
    ],
    dataSources: {
      'ops-kpi': {
        fields: {
          'online-rate': {
            type: 'number',
            role: 'measure',
            unit: '%',
            label: '站点在线率',
            defaultFormat: 'percent-1',
            queryField: '站点在线率',
          },
          'alarm-count': {
            type: 'number',
            role: 'measure',
            unit: '次',
            label: '重大告警数',
            defaultFormat: 'number-0',
            queryField: '重大告警数',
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
                  output_metrics: ['站点在线率', '重大告警数'],
                  filter: { dims: [], metrics: [] },
                },
              ],
            },
          },
        },
      },
      'site-list': {
        fields: {
          'site-name': {
            type: 'string',
            role: 'dimension',
            nullable: false,
            label: '站点名称',
            queryField: '站点名称',
          },
          'online-rate': {
            type: 'number',
            role: 'measure',
            unit: '%',
            label: '站点在线率',
            defaultFormat: 'percent-1',
            queryField: '站点在线率',
          },
          'alarm-count': {
            type: 'number',
            role: 'measure',
            unit: '次',
            label: '重大告警数',
            defaultFormat: 'number-0',
            queryField: '重大告警数',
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
                  output_dims: ['站点名称'],
                  output_metrics: ['站点在线率', '重大告警数'],
                  filter: { dims: [], metrics: [] },
                  order: { order_by_field: '重大告警数', type: 'desc' },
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
        container: 'plain',
        components: [
          {
            id: 'ops-header',
            type: 'iocHeader',
            layout: { span: 12 },
            props: {
              identity: { title: '能源站点运维监控看板' },
              filterIds: ['period'],
              presentation: { layout: 'inline', collapse: 'none' },
            },
          },
        ],
      },
      {
        id: 'kpi-sec',
        container: 'plain',
        components: [
          {
            id: 'kpi-online',
            type: 'metricCard',
            layout: { span: 6 },
            data: { main: 'ops-kpi' },
            props: {
              title: '站点在线率',
              rows: [{ valueField: 'online-rate', label: '站点在线率' }],
            },
          },
          {
            id: 'kpi-alarm',
            type: 'metricCard',
            layout: { span: 6 },
            data: { main: 'ops-kpi' },
            props: {
              title: '重大告警数',
              rows: [{ valueField: 'alarm-count', label: '重大告警数' }],
            },
          },
        ],
      },
      {
        id: 'site-table-sec',
        container: 'card',
        components: [
          {
            id: 'site-table',
            type: 'table',
            layout: { span: 12 },
            data: { main: 'site-list' },
            props: {
              title: '站点运维明细',
              rowKey: 'site-name',
              columns: [
                { field: 'site-name', title: '站点名称' },
                { field: 'online-rate', title: '站点在线率', sortable: true },
                { field: 'alarm-count', title: '重大告警数', sortable: true },
              ],
            },
          },
        ],
      },
    ],
  };
}

export const DASHBOARD_FULL_BENCHMARK: readonly RelayEvalCase[] = [
  {
    id: 'bench-01-supply-chain-ioc',
    title: '全球供应链交付总览大盘（页头顺序 + 动态筛选 + 双图白卡 + 明细）',
    mode: 'create',
    userPrompt: [
      '请新建一个「全球供应链交付总览」看板页面，满足以下业务需求：',
      '1. 顶部栏包含标题与 4 个全局筛选：',
      '   - 「仅看重点国代」开关（开启时按「是否重点国代」等于 "是" 过滤）；',
      '   - 「统计期间」（支持年/季/月/近一年切换，默认按月）；',
      '   - 「交付大区」多选可搜索下拉（从全量大区查询动态获取可选项）；',
      '   - 「产品线」多选可搜索下拉（从全量产品线查询动态获取可选项）。',
      '   请按平台标准把筛选控件紧跟标题同一行合理排布，且每个下拉在未选时都能清晰看出代表哪个筛选维度。',
      '2. 顶部栏下方放一行简洁的口径说明文字：「注：交付金额与准时率统计不含试制样机订单。」',
      '3. 正文包含三个部分（所有数据模块都要有清晰的白底卡片呈现）：',
      '   - 核心交付指标区：3 张指标卡，展示交付金额（人民币自适应单位）、按期交付率（百分比）、超期订单数（单）；',
      '   - 趋势与大区对比区：左侧月度趋势折线图（交付金额与按期交付率双轴展示），右侧各大区交付金额排行柱状图；',
      '   - 工厂/代表处明细区：明细表展示代表处、交付大区、交付金额、按期交付率、超期订单数，支持按金额和超期订单数排序。',
      '4. 全部数据源走真实动态查询、不写静态初始数据，且顶部 4 个筛选器全部联动生效。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      candidateQueries: [
        {
          suggestedId: 'region-options',
          dsl: {
            output_dims: ['交付大区'],
            output_metrics: ['交付金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '交付金额', type: 'desc' },
          },
          sampleRows: [
            { 交付大区: '中国区', 交付金额: 320000000 },
            { 交付大区: '欧洲区', 交付金额: 145000000 },
          ],
        },
        {
          suggestedId: 'product-line-options',
          dsl: {
            output_dims: ['产品线'],
            output_metrics: ['交付金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '交付金额', type: 'desc' },
          },
          sampleRows: [
            { 产品线: 'ICT基础设施', 交付金额: 260000000 },
            { 产品线: '数字能源', 交付金额: 180000000 },
          ],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'delivery-kpi',
          dsl: {
            output_dims: [],
            output_metrics: ['交付金额', '按期交付率', '超期订单数'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 交付金额: 618000000, 按期交付率: 96.4, 超期订单数: 14 }],
          note: '交付金额单位为人民币元；按期交付率 96.4 代表 96.4%',
          supportedFilterFields: {
            keyRep: '是否重点国代',
            period: '统计月份',
            region: '交付大区',
            productLine: '产品线',
          },
        },
        {
          suggestedId: 'delivery-trend',
          dsl: {
            output_dims: ['统计月份'],
            output_metrics: ['交付金额', '按期交付率'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '统计月份', type: 'asc' },
          },
          sampleRows: [
            { 统计月份: '2026-10', 交付金额: 290000000, 按期交付率: 95.8 },
            { 统计月份: '2026-11', 交付金额: 328000000, 按期交付率: 96.4 },
          ],
          supportedFilterFields: {
            keyRep: '是否重点国代',
            period: '统计月份',
            region: '交付大区',
            productLine: '产品线',
          },
        },
        {
          suggestedId: 'region-delivery',
          dsl: {
            output_dims: ['交付大区'],
            output_metrics: ['交付金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '交付金额', type: 'desc' },
          },
          sampleRows: [
            { 交付大区: '中国区', 交付金额: 320000000 },
            { 交付大区: '欧洲区', 交付金额: 145000000 },
          ],
          supportedFilterFields: {
            keyRep: '是否重点国代',
            period: '统计月份',
            region: '交付大区',
            productLine: '产品线',
          },
        },
        {
          suggestedId: 'office-delivery',
          dsl: {
            output_dims: ['代表处', '交付大区'],
            output_metrics: ['交付金额', '按期交付率', '超期订单数'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '交付金额', type: 'desc' },
          },
          sampleRows: [
            {
              代表处: '深圳代表处',
              交付大区: '中国区',
              交付金额: 98000000,
              按期交付率: 97.2,
              超期订单数: 1,
            },
          ],
          supportedFilterFields: {
            keyRep: '是否重点国代',
            period: '统计月份',
            region: '交付大区',
            productLine: '产品线',
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 2,
      requireStrictHeaderOrder: true,
      requireSearchable: true,
      requireMultiSelect: true,
      minMetricCards: 3,
      minCharts: 2,
      minTables: 1,
      requiredComponents: ['iocHeader', 'text', 'metricCard', 'lineChart', 'barChart', 'table'],
    },
  },
  {
    id: 'bench-02-channel-map-ranking',
    title: '全国渠道销售地图与省市排行看板（三级层级 + 地图 + 排行卡 + 跳转按钮）',
    mode: 'create',
    userPrompt: [
      '请新建一个「全国渠道销售分布与排行」看板页面，满足以下业务需求：',
      '1. 页头包含「统计期间（按月）」与「组织区域（支持 全国 → 省份 → 城市 三级层级切换）」筛选，并配备一个跳转按钮「查看门店明细」点击跳转至 `/pages/channel-store-list`。',
      '2. 主视觉区左侧为中国区域热力地图（展示各省签约额，支持随组织区域层级联动下钻），右侧为省市签约明细表（支持按签约额排序）。',
      '3. 下方左侧放省市 Top 排行榜卡片（rankingCard），右侧放重点省份经营点评排行详情卡（rankingDetailCard，含省名、签约额、同比增速与点评摘要）。',
      '4. 全部数据源走真实动态查询、零静态初始数据，层级筛选器在各数据源上必须按层级映射正确字段。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      hierarchyMapping: {
        geo: '全国编码',
        province: '省份名称',
        city: '城市名称',
      },
      businessQueries: [
        {
          suggestedId: 'province-sales',
          dsl: {
            output_dims: ['省份名称'],
            output_metrics: ['渠道签约额', '同比增长率'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '渠道签约额', type: 'desc' },
          },
          sampleRows: [
            { 省份名称: '广东', 渠道签约额: 186000000, 同比增长率: 18.4 },
            { 省份名称: '江苏', 渠道签约额: 152000000, 同比增长率: 14.2 },
          ],
          supportedFilterFields: {
            period: '统计月份',
            orgHierarchy: { geo: '全国编码', province: '省份名称', city: '城市名称' },
          },
        },
        {
          suggestedId: 'province-commentary',
          dsl: {
            output_dims: ['省份名称', '经营点评'],
            output_metrics: ['渠道签约额', '同比增长率'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '渠道签约额', type: 'desc' },
          },
          sampleRows: [
            {
              省份名称: '广东',
              渠道签约额: 186000000,
              同比增长率: 18.4,
              经营点评: '政企与商业市场双引擎拉动，大单签约率显著提升',
            },
          ],
          supportedFilterFields: {
            period: '统计月份',
            orgHierarchy: { geo: '全国编码', province: '省份名称', city: '城市名称' },
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireNavigate: true,
      requiredComponents: [
        'iocHeader',
        'button',
        'mapChart',
        'rankingCard',
        'rankingDetailCard',
        'table',
      ],
    },
  },
  {
    id: 'bench-03-sla-ops-gauge-kv',
    title: '研发效能与云服务 SLA 监控台（仪表盘 + 环图 + 分类拆解 + 键值卡 + 长文本）',
    mode: 'create',
    userPrompt: [
      '请新建一个「研发效能与云服务 SLA 监控台」看板页面，满足以下业务需求：',
      '1. 页头包含「统计期间（按月）」、「研发产品部（动态下拉多选可搜索）」和「故障影响金额区间（数值区间筛选）」三个筛选器。',
      '2. 上半区左侧为「季度 SLA 达成率」仪表盘（gauge，展示达成率进度），中间为「故障等级分布」环形饼图（pieChart，配表格图例），右侧为「核心运维概况」键值面板（keyValuePanel，展示发布次数、平均恢复时长 MTTR、变更成功率）。',
      '3. 下半区左侧为「按故障原因分类拆解」（categoryBreakdown，展示各类故障数量及占比），右侧为「月度复盘与改进措施」动态长文本卡（fieldText，直接绑定后台查询返回的复盘结论文本字段）。',
      '4. 所有内容模块均有白色卡片底，零静态初始数据，页头筛选器全部联动生效。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      candidateQueries: [
        {
          suggestedId: 'dept-options',
          dsl: {
            output_dims: ['研发产品部'],
            output_metrics: ['发布次数'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '发布次数', type: 'desc' },
          },
          sampleRows: [
            { 研发产品部: '计算产品部', 发布次数: 420 },
            { 研发产品部: '存储产品部', 发布次数: 310 },
          ],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'sla-summary',
          dsl: {
            output_dims: ['复盘结论'],
            output_metrics: ['SLA达成率', '发布次数', '平均恢复时长', '变更成功率'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              SLA达成率: 99.95,
              发布次数: 1280,
              平均恢复时长: 14.5,
              变更成功率: 99.2,
              复盘结论:
                '本月核心集群可用性达 99.95%，主要风险集中在灰度回滚自动化覆盖不足，下月重点推进全链路自动止血。',
            },
          ],
          supportedFilterFields: {
            period: '统计月份',
            dept: '研发产品部',
            impactRange: '故障影响金额',
          },
        },
        {
          suggestedId: 'incident-severity',
          dsl: {
            output_dims: ['故障等级'],
            output_metrics: ['故障数'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '故障数', type: 'desc' },
          },
          sampleRows: [
            { 故障等级: 'P1', 故障数: 1 },
            { 故障等级: 'P2', 故障数: 5 },
            { 故障等级: 'P3', 故障数: 18 },
          ],
          supportedFilterFields: {
            period: '统计月份',
            dept: '研发产品部',
            impactRange: '故障影响金额',
          },
        },
        {
          suggestedId: 'incident-root-cause',
          dsl: {
            output_dims: ['故障原因'],
            output_metrics: ['故障数', '故障占比'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '故障数', type: 'desc' },
          },
          sampleRows: [
            { 故障原因: '配置变更', 故障数: 11, 故障占比: 45.8 },
            { 故障原因: '依赖超时', 故障数: 8, 故障占比: 33.3 },
          ],
          supportedFilterFields: {
            period: '统计月份',
            dept: '研发产品部',
            impactRange: '故障影响金额',
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 1,
      requireStrictHeaderOrder: true,
      requireSearchable: true,
      requireMultiSelect: true,
      requiredComponents: [
        'iocHeader',
        'gauge',
        'pieChart',
        'categoryBreakdown',
        'keyValuePanel',
        'fieldText',
      ],
    },
  },
  {
    id: 'bench-04-customer-drilldown-tabs',
    title: '客户经营下钻穿透页（URL 参数 + 返回页头 + 指标切页签 + 复合卡内筛选 + 红线）',
    mode: 'create',
    userPrompt: [
      '请新建一个「客户经营下钻详情页」，用于从上级总览页点击客户名称跳转进入，满足以下业务需求：',
      '1. 接收 URL 传入的客户名称参数（customer-name），页头支持自动返回上级页面，并在页头标题/上下文中体现当前客户，页头包含「统计期间（按月）」筛选。',
      '2. 顶部 2 张核心指标卡（年度消费额、工单满意度），点击第 1 张卡片自动切到下方「消费趋势与对比」页签，点击第 2 张卡片自动切到下方「工单明细」页签。',
      '3. 下方使用多页签容器（tabContainer）：',
      '   - 页签 1（消费趋势与对比）：内嵌一张组合卡片（compositeCard），卡片工具栏配一个卡内筛选切换（filterGroup，在「全量云服务 / 核心自研服务」间切换），下方展示各云服务消费额柱状图，并画一条 500 万元的目标基线；当切到「核心自研服务」时展示一行条件提示文本（visibleWhen）。',
      '   - 页签 2（工单明细）：展示该客户的工单明细表（工单号、服务类型、响应时长、满意度）。',
      '4. 零静态初始数据，所有查询正确绑定 URL 客户参数及筛选条件。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      urlParams: {
        'customer-name': { queryField: '客户名称' },
      },
      businessQueries: [
        {
          suggestedId: 'customer-kpi',
          dsl: {
            output_dims: [],
            output_metrics: ['年度消费额', '工单满意度'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 年度消费额: 38600000, 工单满意度: 97.5 }],
          supportedFilterFields: { period: '统计月份' },
          supportedParams: { 'customer-name': '客户名称' },
        },
        {
          suggestedId: 'customer-service-spend',
          dsl: {
            output_dims: ['云服务类型'],
            output_metrics: ['年度消费额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '年度消费额', type: 'desc' },
          },
          sampleRows: [
            { 云服务类型: '弹性计算', 年度消费额: 14200000 },
            { 云服务类型: 'AI算力', 年度消费额: 9600000 },
          ],
          supportedFilterFields: { period: '统计月份', serviceScope: '服务范围' },
          supportedParams: { 'customer-name': '客户名称' },
        },
        {
          suggestedId: 'customer-tickets',
          dsl: {
            output_dims: ['工单号', '云服务类型'],
            output_metrics: ['响应时长', '工单满意度'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '响应时长', type: 'desc' },
          },
          sampleRows: [
            { 工单号: 'TK-2026-881', 云服务类型: '弹性计算', 响应时长: 12, 工单满意度: 98.0 },
          ],
          supportedFilterFields: { period: '统计月份' },
          supportedParams: { 'customer-name': '客户名称' },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireFilterGroup: true,
      requireVisibleWhen: true,
      requiredComponents: [
        'iocHeader',
        'metricCard',
        'tabContainer',
        'compositeCard',
        'filterGroup',
        'barChart',
        'table',
        'text',
      ],
    },
  },
  {
    id: 'bench-05-multi-source-finance-table',
    title: '多源应付账款与供应商档案联查分页表（pagedJoin + 后端分页 + 搜索导出 + 跳转）',
    mode: 'create',
    userPrompt: [
      '请新建一个「应付账款与供应商对账明细」看板页面，满足以下业务需求：',
      '1. 页头包含「仅看重点国代」开关、「统计期间（按月）」和「币种区域（动态下拉可搜索多选）」。',
      '2. 主体为一张满宽白卡明细表，将两个独立 DQE 查询按「供应商编码」做横向关联（每家供应商在两边都是一条唯一汇总记录，支持跨来源排序与每页 20 条后端分页）：',
      '   - 主表源「账款汇总」：供应商编码、应付金额、超期应付金额（支持按统计期间与重点国代、币种区域筛选）；',
      '   - 补列源「供应商档案」：供应商编码、供应商名称、信用等级、责任采购员（同样支持筛选）。',
      '3. 表格支持按供应商名称/编码搜索、导出 Excel、按应付金额降序默认排序，点击供应商编码跳转到 `/pages/supplier-profile` 并传递 `supplier-code` 参数。',
      '4. 零静态初始数据，严格遵守后端分页与排序规范（0 error / 0 warning）。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      candidateQueries: [
        {
          suggestedId: 'region-options',
          dsl: {
            output_dims: ['币种区域'],
            output_metrics: ['应付金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '应付金额', type: 'desc' },
          },
          sampleRows: [
            { 币种区域: '中国区CNY', 应付金额: 120000000 },
            { 币种区域: '海外USD', 应付金额: 85000000 },
          ],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'ap-summary',
          joinKey: '供应商编码',
          dsl: {
            output_dims: ['供应商编码'],
            output_metrics: ['应付金额', '超期应付金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '应付金额', type: 'desc' },
          },
          sampleRows: [{ 供应商编码: 'SUP-001', 应付金额: 42000000, 超期应付金额: 3200000 }],
          supportedFilterFields: { keyRep: '是否重点国代', period: '统计月份', region: '币种区域' },
        },
        {
          suggestedId: 'supplier-profile',
          joinKey: '供应商编码',
          dsl: {
            output_dims: ['供应商编码', '供应商名称', '信用等级', '责任采购员'],
            output_metrics: ['合作年限'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              供应商编码: 'SUP-001',
              供应商名称: '华芯微电子',
              信用等级: 'A+',
              责任采购员: '张明',
              合作年限: 8,
            },
          ],
          supportedFilterFields: { keyRep: '是否重点国代', period: '统计月份', region: '币种区域' },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 1,
      requireStrictHeaderOrder: true,
      requireQueryPagination: true,
      requireNavigate: true,
      minTables: 1,
      requiredComponents: ['iocHeader', 'table'],
    },
  },
  {
    id: 'bench-06-incremental-board-edit',
    title: '存量「能源站点运维看板」局部迭代（页头前插重点国代 + 动态站点类型 + 卡内筛选显隐）',
    mode: 'edit',
    userPrompt: [
      '请基于当前目录下的存量看板 input-page.json 进行精准增量修改（保留原有分区、数据源和指标，不要重写丢弃），满足以下需求：',
      '1. 在页头新增「仅看重点国代」开关（开启时按「是否重点国代」等于 "是" 过滤）以及「站点类型」动态可搜索多选下拉（从独立候选源获取），并确保页头按标准顺序同一行展示（重点国代第 1、时间第 2、站点类型第 3）。',
      '2. 将这两个新增筛选器同步绑定到已有的 ops-kpi 和 site-list 两个数据源。',
      '3. 在 site-table-sec 明细区新增一个卡片内分段筛选组件，用于切换告警等级（「全部 / 仅看重大告警」），并联动 site-list；当切到「仅看重大告警」时，在表格上方显示一行提示文字「当前仅展示 P1/P2 重大告警站点」。',
      '4. 零静态初始数据，0 error 且 0 warning。',
    ].join('\n'),
    dqeContext: {
      verifiedBy: 'upstream-dqe-fixture',
      newCandidateQuery: {
        suggestedId: 'site-type-options',
        dsl: {
          output_dims: ['站点类型'],
          output_metrics: ['重大告警数'],
          filter: { dims: [], metrics: [] },
          order: { order_by_field: '重大告警数', type: 'desc' },
        },
        sampleRows: [
          { 站点类型: '光伏储能站', 重大告警数: 12 },
          { 站点类型: '超充站', 重大告警数: 7 },
        ],
      },
      newFilterBindings: {
        keyRep: { queryField: '是否重点国代', whenTrue: ['是'], targets: ['ops-kpi', 'site-list'] },
        siteType: { queryField: '站点类型', targets: ['ops-kpi', 'site-list'] },
        alarmLevel: { queryField: '告警等级范围', targets: ['site-list'] },
      },
    },
    seedPage: buildBench06SeedPage(),
    requirements: {
      minDynamicCandidateFilters: 1,
      requireStrictHeaderOrder: true,
      requireSearchable: true,
      requireMultiSelect: true,
      requireFilterGroup: true,
      requireVisibleWhen: true,
      preservedDataSources: ['ops-kpi', 'site-list'],
      preservedSectionIds: ['header-sec', 'kpi-sec', 'site-table-sec'],
      requiredComponents: ['iocHeader', 'metricCard', 'filterGroup', 'text', 'table'],
    },
  },
];
