// Used by both the simulator and the isolated plain-Node Embed example server.
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isDimension(dim) {
  if (!isRecord(dim) || typeof dim.dim_name !== 'string') {
    return false;
  }
  const list = dim.dim_value_list;
  return (
    Array.isArray(list) &&
    list.every((value) => value === null || ['string', 'number', 'boolean'].includes(typeof value))
  );
}

/** Missing filters select the full demo. Invalid input must never act as a missing filter. */
export function readDemoFilter(filter) {
  if (filter === undefined) {
    return { dims: [] };
  }
  if (!isRecord(filter)) {
    return undefined;
  }
  const { dims = [], time } = filter;
  if (!Array.isArray(dims) || !dims.every(isDimension)) {
    return undefined;
  }
  if (
    time !== undefined &&
    (!isRecord(time) ||
      (time.start !== undefined && typeof time.start !== 'string') ||
      (time.end !== undefined && typeof time.end !== 'string'))
  ) {
    return undefined;
  }
  return { dims, time };
}

export function unsupportedDemoFilter() {
  return {
    code: 'DQE_SIM_UNSUPPORTED_QUERY',
    retDesc: '演示查询筛选格式无效',
    data: [],
    total_count: 0,
    dqe: { columns: [], orders: [], limit: -1, offset: -1, sql: null },
  };
}
