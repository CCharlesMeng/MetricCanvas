function buildAreaFilter() {
  return {
    type: 'dimension',
    id: 'area',
    dimension: 'region-dept-name',
    label: '区域',
    default: ['华东'],
    options: ['华东', '其他'].map((value) => ({ value, label: value })),
  };
}

// Only the script arm receives these reference-based controls.
export function opportunityPage(seed, negative = false) {
  const doc = structuredClone(seed);
  const source = doc.dataSources['opportunity-list'].source;
  delete source.initial;
  const ids = doc.sections[0].components[0].props.filterIds;
  ids.splice(0, 2, 'key-office', 'mtime');
  const bindings = source.query.filterBindings;
  bindings['key-office'] = { target: 'boolean', queryField: 'is_key_office', whenTrue: ['是'] };
  const region = buildAreaFilter();
  ids[ids.indexOf('region')] = 'area';
  delete bindings.region;
  bindings.area = { target: 'dimension', queryField: 'region_dept_name' };
  doc.filters = doc.filters.map((f) => (f.id === 'region' ? region : f));
  for (const f of doc.filters) {
    delete f.dependsOn;
    if (f.type === 'dimension') {
      f.emptyLabel = `全部${f.label}`;
    }
    if (f.type === 'dimension' && !f.options) {
      f.options = [{ value: 'sample', label: '示例' }];
    }
    if (f.id === 'bidding-amount') {
      f.label = '预签金额（万元）';
    }
  }
  const amount = doc.dataSources['opportunity-list'].fields['bidding-amount'];
  delete amount.currency;
  delete amount.defaultFormat;
  amount.type = 'number';
  amount.unit = '万元';
  if (negative) {
    doc.filters = doc.filters.filter((f) => f.id !== 'bidding-amount');
    ids.splice(ids.indexOf('bidding-amount'), 1);
    delete bindings['bidding-amount'];
  }
  return doc;
}
export function efficiencyPage({ page, caseDef }, negative) {
  const doc = structuredClone(page);
  const {
    businessQueries: [kpi],
    candidateQueries: [candidate],
  } = caseDef.dqeContext;
  const service = 'exclude-cloud';
  const header = doc.sections[0].components[0];
  header.props.filterIds.push(service);
  doc.filters.push({
    id: service,
    type: 'dimension',
    label: '云服务排除项',
    dimension: 'cloud',
    searchable: true,
    selection: { mode: 'multiple' },
    candidates: { dataSource: candidate.suggestedId, valueField: 'cloud', labelField: 'cloud' },
  });
  doc.sections[1].components[0].props.body += '\n注：SDT 决策时长与闭环率统计剔除作废及撤回单据';
  const source = structuredClone(doc.dataSources['rep-office-norms']);
  delete source.fields['rep-office-name'];
  delete source.rowFilter;
  source.source.query.body.dsl_list = [
    { ...kpi.dsl, filter: { ...kpi.dsl.filter, time: { period: 'month', is_aggregate: true } } },
  ];
  doc.dataSources[kpi.suggestedId] = source;
  for (const ds of Object.values(doc.dataSources)) {
    delete ds.source.initial;
    const bindings = ds.source.query.filterBindings;
    bindings[service] = {
      target: 'dimension',
      queryField: '云服务',
      operator: negative ? '=' : '!=',
    };
    bindings['key-rep-only'] = { target: 'boolean', queryField: '是否重点国代', whenTrue: ['是'] };
  }
  doc.dataSources[candidate.suggestedId] = {
    fields: {
      cloud: { type: 'string', role: 'dimension', queryField: '云服务', label: '云服务' },
      amount: { type: 'number', role: 'measure', queryField: '净付费金额', label: '净付费金额' },
    },
    source: { type: 'query', query: { language: 'dqe', body: { dsl_list: [candidate.dsl] } } },
  };
  doc.sections.splice(2, 0, {
    id: 'summary',
    container: 'plain',
    components: Object.entries(source.fields).map(([field, def], i) => ({
      id: `summary-${i}`,
      type: 'metricCard',
      layout: { span: 3 },
      data: { main: kpi.suggestedId },
      props: {
        variant: 'compactStrip',
        rows: [{ label: def.label, valueField: { data: 'main', field } }],
      },
    })),
  });
  return doc;
}
