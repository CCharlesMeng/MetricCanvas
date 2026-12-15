// Structural preconditions only. Never infer a successful query from a binding.
function filtersInHeader(doc, components) {
  const props = components.find((c) => c.type === 'iocHeader')?.props;
  const ids = new Set([
    ...(props?.filterIds ?? []),
    ...(props?.filterRows ?? []).flatMap((row) => row.filterIds ?? []),
  ]);
  return (doc.filters ?? []).filter((f) => ids.has(f.id) && f.visible !== false);
}
function businessQueries(doc) {
  const candidates = new Set((doc.filters ?? []).map((f) => f.candidates?.dataSource));
  return Object.entries(doc.dataSources ?? {})
    .filter(([key, ds]) => !candidates.has(key) && ds.source?.query)
    .map(([, ds]) => ds.source.query.filterBindings ?? {});
}
export function iocChecks(caseId, doc, components) {
  if (!caseId.startsWith('ioc-')) {
    return {};
  }
  const filters = filtersInHeader(doc, components);
  const queries = businessQueries(doc);
  if (caseId === 'ioc-03-project-war-map') {
    return {
      monthControl: filters.some(
        (f) =>
          f.type === 'timePoint' &&
          f.granularity === 'month' &&
          queries.some((q) => q[f.id]?.target === 'timePoint'),
      ),
    };
  }
  if (caseId === 'ioc-04-opportunity-list') {
    return {
      amountBinding: filters.some(
        (f) =>
          f.type === 'numberRange' &&
          queries.some(
            (q) => q[f.id]?.target === 'numberRange' && q[f.id].metric === 'bidding_amount',
          ),
      ),
    };
  }
  if (caseId === 'ioc-05-efficiency-incremental-edit') {
    const eligible = filters.filter(
      (f) => f.candidates?.dataSource && f.searchable === true && f.selection?.mode === 'multiple',
    );
    return {
      serviceExclusion:
        queries.length > 0 &&
        eligible.some((f) =>
          queries.every((q) => q[f.id]?.queryField === '云服务' && q[f.id].operator === '!='),
        ),
    };
  }
  return {};
}
