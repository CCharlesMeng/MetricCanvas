export interface CustomerActivityQuery<Metric = string> {
  output_metrics: Metric[];
  output_dims: string[];
  filter: {
    time: { period: string; is_aggregate: boolean; start: string; end: string };
    dims: Array<{ dim_name: string; dim_value_list: string[] }>;
    metrics: [];
  };
  order: Record<string, never>;
}

export function customerActivityQuery(
  levels = ['卓越NA', '战略NA', '核心NA'],
): CustomerActivityQuery {
  return {
    output_metrics: ['NA客户数'],
    output_dims: ['客户级别'],
    filter: {
      time: {
        period: 'month',
        is_aggregate: true,
        start: '2026-07',
        end: '2026-07',
      },
      dims: [
        { dim_name: '地区部', dim_value_list: ['中国地区部'] },
        { dim_name: '客户级别', dim_value_list: levels },
      ],
      metrics: [],
    },
    order: {},
  };
}
