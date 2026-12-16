/**
 * Real-world 5-case IOC Skill Benchmark Suite (`ioc-real-v2`).
 * Grounded 100% in real IOC pages under `pages/business/dashboard/ioc/`, using natural
 * business-persona prompts that describe both page layout and metric semantics/definitions.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RelayEvalCase } from './cases';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

function loadRealIocPage(relativePath: string): Record<string, unknown> {
  const fullPath = resolve(REPO_ROOT, relativePath);
  return JSON.parse(readFileSync(fullPath, 'utf8')) as Record<string, unknown>;
}

export const IOC_REAL_SOURCE_PAGES = {
  authorizationNorms: 'pages/business/dashboard/ioc/approval/region-authorization-norms.json',
  authNormsDetail: 'pages/business/dashboard/ioc/approval/region-auth-norms-detail.json',
  projectOverview: 'pages/business/dashboard/ioc/project/ioc-project-overview.json',
  opportunityList: 'pages/business/dashboard/ioc/opportunity/ioc-opportunity-list.json',
  governanceCompliance: 'pages/business/dashboard/ioc/commercial/governance-compliance.json',
} as const;

export const IOC_REAL_BENCHMARK: readonly RelayEvalCase[] = [
  {
    id: 'ioc-01-authorization-norms',
    title: '行权规范情况（专题总览 + 区域联动 + 卡内切换柱折图）',
    mode: 'create',
    userPrompt:
      '高码页面创建，帮我做一个 IOC 的“行权规范情况”看板，用来看地区部和代表处的行权规范表现。' +
      '顶部要有重点国代开关、按月的统计期间、区域（全球/地区部/代表处）和客户分类这几个筛选，下面加一行小字说明不含混合云（HCS）数据。' +
      '页面上半部分放两张汇总表：地区部行权规范情况、代表处行权规范情况，都要看商务和合同两个口径下的决策意见有效占比、紧急决策比例和申请规范率，支持排序和导出。' +
      '地区部那张表只有看全球的时候才显示，点地区部可以直接联动筛选；代表处那张表点击代表处能下钻到代表处明细页。' +
      '下半部分放三张按代表处分布的柱折图，分别看决策意见有效性、紧急决策比例和申请规范率，柱子看数量（申请规范率看驳回次数）、折线看比例，每张图里都要能自己切中国区/海外，以及切换商务/合同口径。',
    dqeContext: {
      verifiedBy: 'real-ioc-page:region-authorization-norms',
      hierarchyMapping: { global: '全球', regionDept: '地区部', repOffice: '代表处' },
      businessQueries: [
        {
          suggestedId: 'region-dept-norms',
          dsl: {
            output_dims: ['地区部'],
            output_metrics: [
              '有效商务决策意见占比',
              '有效合同决策意见占比',
              '紧急决策商务比例',
              '紧急决策合同比例',
              '商务申请规范率',
              '合同申请规范率',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              地区部: '中国地区部',
              有效商务决策意见占比: 94.2,
              有效合同决策意见占比: 92.8,
              紧急决策商务比例: 6.5,
              紧急决策合同比例: 4.1,
              商务申请规范率: 91.6,
              合同申请规范率: 95.3,
            },
          ],
          supportedFilterFields: {
            keyNationalOnly: '是否重点国代',
            mtime: '统计月份',
            region: { global: '全球', regionDept: '地区部', repOffice: '代表处' },
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'rep-office-norms',
          dsl: {
            output_dims: ['代表处'],
            output_metrics: [
              '有效商务决策意见占比',
              '有效合同决策意见占比',
              '紧急决策商务比例',
              '紧急决策合同比例',
              '商务申请规范率',
              '合同申请规范率',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              代表处: '广东代表处',
              有效商务决策意见占比: 95.1,
              有效合同决策意见占比: 93.4,
              紧急决策商务比例: 5.2,
              紧急决策合同比例: 3.8,
              商务申请规范率: 92.7,
              合同申请规范率: 96.0,
            },
          ],
          supportedFilterFields: {
            keyNationalOnly: '是否重点国代',
            mtime: '统计月份',
            region: { global: '全球', regionDept: '地区部', repOffice: '代表处' },
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'decision-validity-trend',
          dsl: {
            output_dims: ['代表处'],
            output_metrics: [
              '有效商务决策次数',
              '有效商务决策意见占比',
              '有效合同决策意见次数',
              '有效合同决策意见占比',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 代表处: '广东代表处', 有效商务决策次数: 128, 有效商务决策意见占比: 95.1 }],
          supportedFilterFields: {
            site: '中国区/海外',
            mode: '决策口径',
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'urgent-decision-trend',
          dsl: {
            output_dims: ['代表处'],
            output_metrics: [
              '紧急决策商务数量',
              '紧急决策商务比例',
              '紧急决策合同数量',
              '紧急决策合同比例',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 代表处: '广东代表处', 紧急决策商务数量: 7, 紧急决策商务比例: 5.2 }],
          supportedFilterFields: {
            site: '中国区/海外',
            mode: '决策口径',
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'apply-norm-trend',
          dsl: {
            output_dims: ['代表处'],
            output_metrics: ['商审驳回次数', '商务申请规范率', '合同驳回次数', '合同申请规范率'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [{ 代表处: '广东代表处', 商审驳回次数: 9, 商务申请规范率: 92.7 }],
          supportedFilterFields: {
            site: '中国区/海外',
            mode: '决策口径',
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireFilterGroup: true,
      requireVisibleWhen: true,
      requireNavigate: true,
      minTables: 2,
      minCharts: 3,
      requiredComponents: [
        'iocHeader',
        'text',
        'table',
        'compositeCard',
        'filterGroup',
        'barChart',
      ],
      requiredNoticeKeywords: ['HCS'],
      requiredQueryFields: [
        '有效商务决策意见占比',
        '有效合同决策意见占比',
        '紧急决策商务比例',
        '紧急决策合同比例',
        '商务申请规范率',
        '合同申请规范率',
      ],
    },
  },
  {
    id: 'ioc-02-auth-norms-rep-detail',
    title: '行权规范-代表处（下钻明细 + 双口径指标卡 + 多源合并分页）',
    mode: 'create',
    userPrompt:
      '高码页面创建，帮我做一个从“行权规范情况”下钻进来的“行权规范-代表处”明细页，用来看单个代表处的行权规范明细。' +
      '顶部承接上级传过来的区域和期间参数，支持返回上一页，筛选保留按月的统计期间、区域（全球/地区部/代表处）和客户分类，下面同样加一行口径说明不含混合云（HCS）数据。' +
      '上半部分放 3 张核心指标卡，分别看决策意见有效占比、紧急决策比例和申请规范率，每张卡里都要把商务和合同两个口径的数值都展示出来。' +
      '下半部分做一个三页签的明细区：第一个页签“决策意见明细”，把商务和合同合并在一张表里看审批人、区域、代表处、审批人角色、类型、决策总次数、有效意见数和有效意见占比；' +
      '第二个页签“紧急决策明细”，放紧急决策商务明细和紧急决策合同明细两张表，展示项目名称、代表处、责任人、客户名称、生效/失效时间、审批完成时间等核心字段；' +
      '第三个页签“申请规范率明细”，按评审组织人汇总展示审批次数、驳回次数和驳回率。明细表数据量大，都要走后端分页，支持搜索和导出。',
    dqeContext: {
      verifiedBy: 'real-ioc-page:region-auth-norms-detail',
      urlParams: ['region', 'mtime', 'customer-category'],
      businessQueries: [
        {
          suggestedId: 'kpi-summary',
          dsl: {
            output_dims: [],
            output_metrics: [
              '有效商务决策意见占比',
              '有效合同决策意见占比',
              '紧急决策商务比例',
              '紧急决策合同比例',
              '商务申请规范率',
              '合同申请规范率',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              有效商务决策意见占比: 95.1,
              有效合同决策意见占比: 93.4,
              紧急决策商务比例: 5.2,
              紧急决策合同比例: 3.8,
              商务申请规范率: 92.7,
              合同申请规范率: 96.0,
            },
          ],
          supportedFilterFields: {
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'commercial-decision-valid',
          unionGroup: 'decision-valid-detail',
          dsl: {
            output_dims: ['代表处', '商务审批人', '地区部', '审批角色'],
            output_metrics: ['有效商务决策次数', '有效商务决策意见占比', '商审审批人决策次数'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              代表处: '广东代表处',
              商务审批人: '张伟',
              地区部: '中国地区部',
              审批角色: '商务评审',
              有效商务决策次数: 42,
              有效商务决策意见占比: 95.5,
              商审审批人决策次数: 44,
            },
          ],
        },
        {
          suggestedId: 'contract-decision-valid',
          unionGroup: 'decision-valid-detail',
          dsl: {
            output_dims: ['代表处', '审批人名称', '地区部', '审批角色'],
            output_metrics: ['有效合同决策意见次数', '有效合同决策次数', '有效合同决策意见占比'],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              代表处: '广东代表处',
              审批人名称: '李敏',
              地区部: '中国地区部',
              审批角色: '合同评审',
              有效合同决策意见次数: 31,
              有效合同决策次数: 33,
              有效合同决策意见占比: 93.9,
            },
          ],
        },
        {
          suggestedId: 'urgent-decision-a',
          joinGroup: 'urgent-decision-detail',
          joinRole: 'primary',
          joinKey: '商务ID',
          dsl: {
            output_dims: ['商务ID', '代表处', '紧急决策开关', '账期', '站点'],
            output_metrics: [],
            filter: { dims: [], metrics: [] },
          },
          supportedFilterFields: {
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'urgent-decision-b',
          joinGroup: 'urgent-decision-detail',
          joinRole: 'enrichment',
          joinKey: '商务ID',
          dsl: {
            output_dims: [
              '商务ID',
              '项目名称',
              '责任人名称',
              '客户名称',
              '商务类型',
              '商务创建时间',
              '生效时间',
              '失效时间',
              '商务状态',
              '站点类型',
            ],
            output_metrics: [],
            filter: { dims: [], metrics: [] },
          },
          supportedFilterFields: { region: '代表处', customerCategory: '客户分类' },
        },
        {
          suggestedId: 'urgent-contract-a',
          joinGroup: 'urgent-contract-detail',
          joinRole: 'primary',
          joinKey: '合同ID',
          dsl: {
            output_dims: [
              '合同ID',
              '代表处',
              '合同编码',
              '版本号',
              '审批完成时间',
              '阶段名称',
              '紧急决策开关',
              '站点',
            ],
            output_metrics: [],
            filter: { dims: [], metrics: [] },
          },
          supportedFilterFields: {
            mtime: '统计月份',
            region: '代表处',
            customerCategory: '客户分类',
          },
        },
        {
          suggestedId: 'urgent-contract-b',
          joinGroup: 'urgent-contract-detail',
          joinRole: 'enrichment',
          joinKey: '合同ID',
          dsl: {
            output_dims: [
              '合同ID',
              '项目名称',
              '责任人名称',
              '合同激活时间',
              '实际生效时间',
              '实际失效时间',
              '客户名称',
              '站点类型',
            ],
            output_metrics: [],
            filter: { dims: [], metrics: [] },
          },
          supportedFilterFields: { customerCategory: '客户分类' },
        },
        {
          suggestedId: 'commercial-app-norm',
          unionGroup: 'reviewer-rejection-detail',
          dsl: {
            output_dims: ['代表处', '商务审批人'],
            output_metrics: ['商审驳回次数', '商审审批人决策次数', '商务申请规范率'],
            filter: { dims: [], metrics: [] },
          },
        },
        {
          suggestedId: 'contract-app-norm',
          unionGroup: 'reviewer-rejection-detail',
          dsl: {
            output_dims: ['代表处', '审批人名称'],
            output_metrics: ['销售合同评审决策任务数量', '合同申请规范率', '合同驳回次数'],
            filter: { dims: [], metrics: [] },
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireQueryPagination: true,
      requirePagedUnion: true,
      minMetricCards: 3,
      minTables: 4,
      requiredComponents: ['iocHeader', 'text', 'metricCard', 'tabContainer', 'table'],
      requiredNoticeKeywords: ['HCS'],
      requiredQueryFields: [
        '有效商务决策意见占比',
        '有效合同决策意见占比',
        '紧急决策商务比例',
        '紧急决策合同比例',
        '商务申请规范率',
        '合同申请规范率',
      ],
    },
  },
  {
    id: 'ioc-03-project-war-map',
    title: '全球/区域作战地图（大屏地图 + 仪表盘 + 环图 + 分类拆解 + 键值面板）',
    mode: 'create',
    userPrompt:
      '高码页面创建，帮我做一个 IOC 的“全球/区域作战地图”大盘，用来看全球和各区域的项目作战推进情况。' +
      '顶部筛选放重点国代开关、数据月份、截至日期、区域（全球/地区部/代表处）、项目等级和产业类型。' +
      '主画面左侧放一张全球/区域热力地图，用颜色展示各区域的管道支撑率，支持按区域层级联动下钻。' +
      '右侧放三组核心指标卡片：第一组“机会点概况”，展示机会点数、总预签金额、年度销售预测及环比，配机会点分级环形图、分级拆解条，以及一个“年度管道支撑率”仪表盘；' +
      '第二组“项目分层分级管理”，看已立项数、项目等级分布环图与拆解，以及立项率、项目分析会召开率、赢单率三个比率；' +
      '第三组“复盘总结”，看应复盘数、已复盘数、复盘率，旁边放一个“及时奖惩”小面板，展示金牌、银牌、红牌、黄牌的数量。' +
      '底部放一个三页签列表区，分别切换看“概览”（各代表处排名、预签金额、管道支撑率、项目分析会召开率、本月新签单、立项率）、' +
      '“TOP 预签项目”（项目名称、预签金额、年度销售预测、赢率，点项目名称跳项目详情页）和“丢单项目”（机会点名称、预签金额、丢单原因）。',
    dqeContext: {
      verifiedBy: 'real-ioc-page:ioc-project-overview',
      dimensionOptions: {
        projectLevel: ['A级', 'B级', 'C级', 'D级'],
        industryType: ['公有云', '混合云', 'AI算力', '数据要素'],
      },
      businessQueries: [
        {
          suggestedId: 'kpi-summary',
          dsl: {
            output_dims: [],
            output_metrics: [
              'opportunity_cnt',
              'opportunity_cnt_mom',
              'bidding_amount',
              'bidding_amount_mom',
              'yearly_fee',
              'yearly_fee_mom',
              'pipeline_support_rate',
              'initiated_cnt',
              'should_review_cnt',
              'reviewed_cnt',
              'medal_gold_cnt',
              'medal_silver_cnt',
              'medal_red_cnt',
              'medal_yellow_cnt',
              'should_initiate_cnt',
              'planned_analysis_meeting_cnt',
              'actual_analysis_meeting_cnt',
              'resulted_opportunity_cnt',
              'won_opportunity_cnt',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              opportunity_cnt: 320,
              opportunity_cnt_mom: 8.2,
              bidding_amount: 1450000000,
              yearly_fee: 420000000,
              pipeline_support_rate: 84.5,
              initiated_cnt: 148,
              should_review_cnt: 60,
              reviewed_cnt: 52,
              medal_gold_cnt: 12,
              medal_silver_cnt: 18,
              medal_red_cnt: 3,
              medal_yellow_cnt: 7,
            },
          ],
          supportedFilterFields: {
            keyOffice: 'is_key_office',
            mtime: 'mtime',
            asOfDate: 'as_of_date',
            region: 'region_code',
            projectLevel: 'project_level',
            industryType: 'industry_type',
          },
        },
        {
          suggestedId: 'map-regions',
          dsl: {
            output_dims: ['map_level', 'region_name', 'region_code', 'parent_code'],
            output_metrics: ['support_rate', 'opportunity_cnt', 'bidding_amount', 'yearly_fee'],
            filter: { dims: [], metrics: [] },
          },
        },
        {
          suggestedId: 'overview-by-office',
          dsl: {
            output_dims: ['rep_office_name', 'rep_office_code', 'region_dept_name'],
            output_metrics: [
              'rank',
              'bidding_amount',
              'support_rate',
              'analysis_meeting_rate',
              'current_month_new_signed_amount',
              'project_initiation_rate',
            ],
            filter: { dims: [], metrics: [] },
          },
        },
        {
          suggestedId: 'top-initiated',
          dsl: {
            output_dims: ['project_initiation_name', 'opportunity_code'],
            output_metrics: ['bidding_amount', 'amount_estimated', 'winodds'],
            filter: { dims: [], metrics: [] },
          },
        },
        {
          suggestedId: 'lost-orders',
          dsl: {
            output_dims: ['opportunity_name', 'lost_reason'],
            output_metrics: ['bidding_amount'],
            filter: { dims: [], metrics: [] },
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireTimePoint: true,
      requireNavigate: true,
      minTables: 3,
      requiredComponents: [
        'iocHeader',
        'mapChart',
        'compositeCard',
        'metricCard',
        'pieChart',
        'categoryBreakdown',
        'gauge',
        'keyValuePanel',
        'tabContainer',
        'table',
      ],
      requiredQueryFields: [
        'opportunity_cnt',
        'bidding_amount',
        'pipeline_support_rate',
        'support_rate',
      ],
    },
  },
  {
    id: 'ioc-04-opportunity-list',
    title: '机会点清单（高密度多维筛选 + 数值区间 + 后端分页导出）',
    mode: 'create',
    userPrompt:
      '高码页面创建，帮我做一个 IOC 的“机会点清单”查询页，给业务团队按多条件筛选和导出商机明细。' +
      '顶部筛选要放：重点国代开关、数据月份、区域（全球/地区部/代表处）、产业、NA 类型、云行业、云子行业、超期状态、机会点阶段，以及一个“预签金额”数值区间筛选（可填最小和最大金额）。' +
      '主体是一张满宽的机会点清单表，核心列展示机会点编码、机会点名称、客户名称、客户级别、产业类型、总预签金额、本年度预计收入、赢率、机会点阶段、机会点类型、地区部和代表处，并可附带云行业、预签时间、超期状态、责任人、立项进展及 1–12 月客观预测等跟进列；' +
      '点击机会点名称可以跳到对应的项目详情页，表格走后端分页、支持按金额排序和导出 Excel。',
    dqeContext: {
      verifiedBy: 'real-ioc-page:ioc-opportunity-list',
      dimensionOptions: {
        industryType: ['公有云', '混合云', 'AI算力'],
        naType: ['卓越NA', '战略NA', '核心NA', '价值NA'],
        overdue: ['正常', '已超期', '临期预警'],
        opportunityStage: ['线索识别', '需求确认', '方案验证', '招投标', '合同谈判', '赢单'],
      },
      candidateQueries: [
        {
          suggestedId: 'industry-l1-options',
          dsl: {
            output_dims: ['sub_industry_level1_name'],
            output_metrics: ['bidding_amount'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: 'bidding_amount', type: 'desc' },
          },
          sampleRows: [
            { sub_industry_level1_name: '金融', bidding_amount: 320000000 },
            { sub_industry_level1_name: '政务', bidding_amount: 210000000 },
          ],
        },
        {
          suggestedId: 'industry-l2-options',
          dsl: {
            output_dims: ['sub_industry_level2_name'],
            output_metrics: ['bidding_amount'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: 'bidding_amount', type: 'desc' },
          },
          sampleRows: [
            { sub_industry_level2_name: '银行', bidding_amount: 190000000 },
            { sub_industry_level2_name: '保险', bidding_amount: 130000000 },
          ],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'opportunity-list',
          dsl: {
            output_dims: [
              'opportunity_code',
              'opportunity_name',
              'party_company_name',
              'public_cloud_na_level_name',
              'cloud_class',
              'opportunity_step',
              'opportunity_type_name',
              'region_dept_name',
              'rep_office_name',
              'sub_industry_level1_name',
              'sub_industry_level2_name',
              'order_date_estimated',
              'overdue_status',
              'opportunity_owner',
              'ati_status_label',
              'project_initiation_level',
              'project_progress',
              'project_risks',
              'sales_mode',
              'partner_real_customer_name',
            ],
            output_metrics: [
              'bidding_amount',
              'amount_estimated',
              'winodds',
              'forecast_jan',
              'forecast_feb',
              'forecast_mar',
              'forecast_apr',
              'forecast_may',
              'forecast_jun',
              'forecast_jul',
              'forecast_aug',
              'forecast_sep',
              'forecast_oct',
              'forecast_nov',
              'forecast_dec',
            ],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: 'bidding_amount', type: 'desc' },
          },
          sampleRows: [
            {
              opportunity_code: 'OPP-2026-001',
              opportunity_name: '某大型金融云底座迁移项目',
              party_company_name: '华南金融集团',
              public_cloud_na_level_name: '战略NA',
              cloud_class: '公有云',
              bidding_amount: 48000000,
              amount_estimated: 16000000,
              winodds: 75,
              opportunity_stage: '方案验证',
              opportunity_type: '新签',
              region_dept_name: '中国地区部',
              rep_office_name: '广东代表处',
            },
          ],
          supportedFilterFields: {
            keyOffice: 'is_key_office',
            mtime: 'mtime',
            region: {
              global: '全球',
              regionDept: 'region_dept_name',
              repOffice: 'rep_office_name',
            },
            industryType: 'cloud_class',
            naType: 'public_cloud_na_level_name',
            industryL1: 'sub_industry_level1_name',
            industryL2: 'sub_industry_level2_name',
            overdue: 'is_overdue',
            stage: 'opportunity_stage',
            biddingAmount: 'bidding_amount',
          },
        },
      ],
    },
    requirements: {
      minDynamicCandidateFilters: 0,
      requireStrictHeaderOrder: true,
      requireTimePoint: true,
      requireNumberRange: true,
      requireQueryPagination: true,
      requireNavigate: true,
      minTables: 1,
      requiredComponents: ['iocHeader', 'table'],
      requiredQueryFields: [
        'opportunity_code',
        'opportunity_name',
        'bidding_amount',
        'amount_estimated',
        'winodds',
      ],
    },
  },
  {
    id: 'ioc-05-efficiency-incremental-edit',
    title: '行权效率看板增量迭代（存量无损改版 + 动态候选筛选 + 汇总指标卡）',
    mode: 'edit',
    userPrompt:
      '帮我基于现有的“行权效率”看板（governance-compliance.json）做一次局部改造，原来的地区部/代表处两张行权效率表和四张分布柱图都完整保留不要删。' +
      '改动三点：第一，顶部筛选新增一个从后台动态拉取可选项、支持搜索多选的“云服务排除项”下拉（选中的云服务在统计中剔除），同步绑定到全页数据；' +
      '第二，顶部筛选栏下方加一行口径说明小字：“注：SDT 决策时长与闭环率统计剔除作废及撤回单据”；' +
      '第三，在汇总表上方新增一行 4 张核心指标卡，汇总展示当前筛选条件下的商务代表处 SDT 平均决策时长（天）、平均决策人数（人）、商务代表处闭环率（%）和合同决策代表处闭环率（%），确保顶部所有筛选都能正常联动这 4 张新卡片。',
    dqeContext: {
      verifiedBy: 'real-ioc-page:governance-compliance+business-result-metrics',
      candidateQueries: [
        {
          suggestedId: 'cloud-service-options',
          dsl: {
            output_dims: ['云服务'],
            output_metrics: ['净付费金额'],
            filter: { dims: [], metrics: [] },
            order: { order_by_field: '云服务', type: 'desc', offset: 0, limit: 20 },
          },
          sampleRows: [
            { 云服务: 'ECS', 净付费金额: 85000000 },
            { 云服务: 'OBS', 净付费金额: 32000000 },
          ],
        },
      ],
      businessQueries: [
        {
          suggestedId: 'efficiency-kpi-summary',
          dsl: {
            output_dims: [],
            output_metrics: [
              '商审SDT平均决策时长',
              '商审SDT平均决策人数',
              '区域商审闭环率',
              '销售合同决策代表处闭环率',
            ],
            filter: { dims: [], metrics: [] },
          },
          sampleRows: [
            {
              商审SDT平均决策时长: 3.4,
              商审SDT平均决策人数: 5.2,
              区域商审闭环率: 94.8,
              销售合同决策代表处闭环率: 96.1,
            },
          ],
          supportedFilterFields: {
            keyRepOnly: '是否重点国代',
            mtime: '统计月份',
            region: { global: '全球', regionDept: '地区部', repOffice: '代表处' },
            customerCategory: '客户分类',
            cloudServiceExclude: '云服务',
          },
        },
      ],
    },
    seedPage: loadRealIocPage(IOC_REAL_SOURCE_PAGES.governanceCompliance),
    requirements: {
      minDynamicCandidateFilters: 1,
      requireStrictHeaderOrder: true,
      requireSearchable: true,
      requireMultiSelect: true,
      minMetricCards: 4,
      minTables: 2,
      minCharts: 4,
      preservedDataSources: [
        'region-dept-norms',
        'rep-office-norms',
        'decision-validity-trend',
        'urgent-decision-trend',
        'apply-norm-trend',
        'contract-decision-trend',
      ],
      requiredComponents: [
        'iocHeader',
        'text',
        'metricCard',
        'table',
        'compositeCard',
        'filterGroup',
        'barChart',
      ],
      requiredNoticeKeywords: ['作废'],
      requiredQueryFields: [
        '商审SDT平均决策时长',
        '商审SDT平均决策人数',
        '区域商审闭环率',
        '销售合同决策代表处闭环率',
      ],
    },
  },
];
