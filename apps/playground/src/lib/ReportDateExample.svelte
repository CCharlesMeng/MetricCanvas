<script lang="ts">
  import { RuntimeView } from '@metriccanvas/engine/ui';
  import { applyPageParamSelection, extractPageParams, resolvePageParams } from '@metriccanvas/page';
  import type { DataGatewayResult, RuntimeDataGateway } from '@metriccanvas/engine';
  import fixture from '../../../../packages/page/fixtures/contract-valid/report-date-filters-page.json';
  interface DateSeries<Entry> {
    fields: typeof fixture.dataSources.sales.fields;
    source: {
      type: string;
      query: { language: string; body: { dsl_list: Entry[] } };
    };
  }

  let mode = $state('monthRange');
  let phase = $state<'draft' | 'candidate' | 'applied'>('applied');
  function buildTimeFilter(selectedMode: string): {
    period: 'month' | 'day';
    is_aggregate: boolean;
    start: string;
    end: string;
  } {
    const granularity = selectedMode.startsWith('month') ? 'month' : 'date';
    const range = selectedMode.endsWith('Range');
    const start = granularity === 'month' ? '2026-01' : '2026-01-01';
    let end: string;
    if (range) {
      end = granularity === 'month' ? '2026-06' : '2026-06-30';
    } else {
      end = start;
    }
    return { period: granularity === 'month' ? 'month' : 'day', is_aggregate: false, start, end };
  }

  function sourceFor(selectedMode: string): unknown {
    const { params: _params, filters: _filters, ...p } = structuredClone(fixture);
    const [headerSection, detailSection] = p.sections;
    const [header] = headerSection.components;
    const [table] = detailSection.components;
    if (!('filterIds' in header.props) || !('data' in table)) {
      throw new Error('报告日期示例需要页头和明细表');
    }
    const { filterIds: _ids, ...headerProps } = header.props;
    const { sales } = p.dataSources;
    const { filterBindings: _bindings, ...query } = sales.source.query;
    const [dsl] = query.body.dsl_list;
    const item = { ...dsl, filter: { ...dsl.filter, time: buildTimeFilter(selectedMode) } };
    const { order: _order, ...chartItem } = item;
    function series(entry: typeof item | typeof chartItem): DateSeries<typeof entry> {
      const body = { ...query.body, dsl_list: [entry] };
      return { ...sales, source: { ...sales.source, query: { ...query, body } } };
    }
    const dataSources = {
      sales: series(item),
      'tab-a': structuredClone(series(item)),
      'tab-b': structuredClone(series(item)),
      chart: structuredClone(series(chartItem)),
    };
    const tableData = table.data;
    type Detail = Omit<typeof table, 'props'> & {
      props: (typeof detailSection.components)[number]['props'];
    };
    function detail(main: string, title: string): Detail {
      const copy = structuredClone(table);
      return {
        ...copy,
        id: `${main}-table`,
        data: { ...tableData, main },
        props: { ...copy.props, title },
      };
    }
    const sections: unknown[] = [
      {
        ...headerSection,
        components: [{ ...header, props: { ...headerProps, pdfExport: { label: '导出 PDF' } } }],
      },
      detailSection,
      {
        id: 'extra',
        container: 'plain',
        title: '补充分析',
        components: [
          {
            id: 'detail-tabs',
            type: 'tabContainer',
            layout: { span: 12 },
            props: {
              tabs: [
                { id: 'a', label: '区域', component: detail('tab-a', '区域明细') },
                { id: 'b', label: '项目', component: detail('tab-b', '项目明细') },
              ],
            },
          },
        ],
      },
      {
        id: 'trend',
        container: 'plain',
        title: '趋势',
        components: [
          {
            id: 'sales-chart',
            type: 'barChart',
            layout: { span: 12 },
            data: { main: 'chart' },
            props: { categoryField: 'entry', series: [{ field: 'amount', label: '金额' }] },
          },
        ],
      },
    ];
    return {
      ...p,
      schemaVersion: '6.28',
      dataSources,
      sections,
      sectionGroups: [
        { id: 'main', label: '主要明细', sectionIds: ['detail', 'trend'] },
        { id: 'more', label: '补充明细', sectionIds: ['extra'] },
      ],
      defaultSectionGroup: 'main',
    };
  }
  const source = $derived(sourceFor(mode));
  const extraction = $derived(
    extractPageParams(source, {
      baseline: 'local-synthetic-verified',
      timeIdentities: {
        sales: 'business-period',
        'tab-a': 'business-period',
        'tab-b': 'business-period',
        chart: 'business-period',
      },
    }),
  );
  const applied = $derived(
    extraction.ok
      ? applyPageParamSelection(
          extraction,
          extraction.candidates.map((c): string => c.id),
        )
      : null,
  );
  const filled = $derived(
    applied?.ok ? resolvePageParams(applied.document, applied.originalValues) : null,
  );
  const document = $derived(phase === 'applied' && filled?.ok ? filled.document : source);
  const gateway: RuntimeDataGateway = {
    async fetchData(query): Promise<DataGatewayResult> {
      await new Promise((resolve): ReturnType<typeof setTimeout> => setTimeout(resolve, 50));
      const { filter, order } = query.body.dsl_list[0];
      const staticTime =
        filter && typeof filter === 'object' && 'time' in filter ? filter.time : undefined;
      const interval =
        staticTime && typeof staticTime === 'object' && !Array.isArray(staticTime)
          ? staticTime
          : undefined;
      const range = query.filterValues.find((v): v is Extract<typeof query.filterValues[number], { target: 'time' }> => v.target === 'time');
      const period =
        range?.target === 'time'
          ? `${range.value.from} 至 ${range.value.to}`
          : `${interval?.start} 至 ${interval?.end}`;
      const offset = query.pagination?.offset ?? 0;
      const orderedLimit =
        order && typeof order === 'object' && 'limit' in order ? order.limit : undefined;
      const limit = query.pagination?.limit ?? (typeof orderedLimit === 'number' ? orderedLimit : 53);
      return {
        rows: Array.from({ length: Math.max(0, Math.min(limit, 53 - offset)) }, (_, i): { entry: string; amount: number } => ({
          entry: `项目 ${String(offset + i + 1).padStart(2, '0')} · ${period}`,
          amount: (offset + i + 1) * 10,
        })),
        totalCount: 53,
      };
    },
  };
</script>
<svelte:head><title>报告日期筛选 · 实现验收</title></svelte:head>
<main>
  <div class="example-tools">
    <b>报告日期筛选 · 实现验收</b>
    <label>验收场景<select bind:value={mode}>
      <option value="monthRange">月份范围</option>
      <option value="month">单个月份</option>
      <option value="dateRange">日期范围</option>
      <option value="date">单个日期</option>
    </select></label>
    <button
      type="button"
      onclick={(): void => {
        phase = 'draft';
      }}
    >初次创作</button>
    <button
      type="button"
      onclick={(): void => {
        phase = 'candidate';
      }}
    >提取日期</button>
    <button
      type="button"
      onclick={(): void => {
        phase = 'applied';
      }}
    >确认提取</button>
    <span>本页使用本地合成数据和正式引擎。“主要明细”显示经营明细及趋势，“补充明细”显示区域、项目分析；点击报告工具带的“导出 PDF”直接下载包含两组全部内容的 PDF。正文以图片保存。</span>
  </div>
  {#if phase === 'candidate' && extraction.ok}<p role="status">识别到 {extraction.candidates.length} 个日期候选；确认后增加参数和页头筛选器。</p>{/if}
  <RuntimeView {document} dataGateway={gateway}/>
</main>
<style>
  main { max-width:1200px; margin:0 auto; padding:20px; }
  .example-tools {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    margin-bottom: 20px;
    padding: 16px;
    border: 1px solid #e4e4e7;
    border-radius: 8px;
    background: #fff;
  }
  .example-tools span { flex-basis:100%;font-size:12px;color:#71717a; }
  button,select { padding:6px 10px;border:1px solid #d4d4d8;border-radius:6px;background:#fff;font:inherit;font-size:13px; }
  label { display:flex;align-items:center;gap:6px;font-size:13px; }
</style>
