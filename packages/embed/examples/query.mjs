await MetricCanvas.ready;
const rows = [
  { region: '华东', gmv: 386000 },
  { region: '华南', gmv: 271000 },
  ...Array.from({ length: 23 }, (_, index) => {
    const decrease = index * 1000;
    return {
      region: `区域${String(index + 3).padStart(2, '0')}`,
      gmv: 250000 - decrease,
    };
  }),
];
window.queryCalls = [];
const dataGateway = {
  async fetchData(query) {
    window.queryCalls.push(query);
    const region = query.filterValues.find(
      (filter) => filter.target === 'dimension' && filter.queryField === '区域',
    );
    const selected = region ? new Set(region.values.map(String)) : null;
    const filtered = selected ? rows.filter((row) => selected.has(row.region)) : rows;
    const offset = query.pagination?.offset ?? 0;
    const limit = query.pagination?.limit ?? filtered.length;
    return {
      rows: filtered.slice(offset, offset + limit),
      totalCount: filtered.length,
    };
  },
  async fetchDimensionValues() {
    return rows.map((row) => row.region);
  },
};
const pageDocument = {
  schemaVersion: '6.11',
  layout: 'report',
  id: 'query-example',
  dataSources: {
    sales: {
      fields: {
        region: {
          queryField: '区域',
          type: 'string',
          role: 'dimension',
          nullable: false,
        },
        gmv: {
          queryField: '成交总额',
          type: 'number',
          role: 'measure',
          defaultFormat: 'number-grouped',
          nullable: false,
        },
      },
      source: {
        type: 'query',
        initial: {
          capturedAt: '2026-08-04T00:00:00+08:00',
          rows: rows.slice(0, 10).map((row) => ({
            区域: row.region,
            成交总额: row.gmv,
          })),
          totalCount: rows.length,
        },
        query: {
          language: 'dqe',
          body: {
            dsl_list: [
              {
                output_dims: ['区域'],
                output_metrics: ['成交总额'],
                filter: { dims: [], metrics: [] },
                order: { offset: 0, limit: 10 },
              },
            ],
          },
          filterBindings: {
            'region-filter': {
              target: 'dimension',
              queryField: '区域',
            },
          },
        },
      },
    },
  },
  filters: [
    {
      id: 'region-filter',
      type: 'dimension',
      dimension: 'region',
      label: '区域',
    },
  ],
  sections: [
    {
      id: 'main',
      components: [
        {
          id: 'sales-table',
          type: 'table',
          layout: { span: 12 },
          data: { main: 'sales' },
          props: {
            title: '区域成交额',
            columns: [
              { field: 'region' },
              {
                field: {
                  data: 'main',
                  field: 'gmv',
                  format: 'number-grouped',
                },
              },
            ],
            pagination: { mode: 'query' },
          },
        },
      ],
    },
  ],
};

window.queryPageDocument = pageDocument;
window.queryDataGateway = dataGateway;
window.queryEvents = [];
window.queryRuntime = MetricCanvas.mount('#dashboard', {
  document: pageDocument,
  dataGateway,
  onEvent(event) {
    window.queryEvents.push(event);
  },
});
