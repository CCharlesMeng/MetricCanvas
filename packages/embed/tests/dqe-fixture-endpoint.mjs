import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { filterFixtureMetrics, filterListDimensions } from '../../../tools/dqe-sim/fixtures/list-filters.mjs';
import { iocNameFilterItem } from '../../../tools/dqe-sim/fixtures/ioc-name-filters.mjs';
import { iocHeaderFixture } from '../../../tools/dqe-sim/fixtures/ioc-header-query.mjs';

/**
 * 嵌入测试宿主的 DQE 端点：按 DQE 协议信封回答 `tools/dqe-sim` 的 IOC
 * 机会点清单夹具，供浏览器里的真实 `createDqeGateway` 往返。
 *
 * 为什么不直接引 `tools/dqe-sim`：本宿主要在 ADR-0074 的隔离基线里以
 * 纯 node 跑起来，那份消费者工程只装已发布的 tarball，没有工作区包，
 * 也没有 tsx。因此这里复用夹具数据与纯 JS 筛选规则；
 * 两侧对同一请求给出相同结果由 `tools/dqe-sim/tests/ioc-opportunity-list.test.ts` 钉住。
 */

/**
 * 与 `@metriccanvas/engine` 的 `DEFAULT_DQE_ENDPOINT` 同一个路径——宿主在
 * 默认端点上同源应答，浏览器侧 `createDqeGateway()` 因此不必写死路径。
 * 这里只能写字面量（本文件要在纯 node 下跑，不引工作区包），两侧相等由
 * `tools/dqe-sim/tests/ioc-opportunity-list.test.ts` 钉住。
 */
export const DQE_EXECUTE_PATH = '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';

const simFixtures = resolve(import.meta.dirname, '../../../tools/dqe-sim/fixtures');
const datasets = [
  ...readJson('chart-local-filter.json'),
  readJson('ioc-opportunity-list.json'),
  ...Object.values(readJson('ioc-page-datasets.json').datasets),
];
const dimensionValues = readJson('ioc-dimension-values.json').dimensions;

function readJson(name) {
  return JSON.parse(readFileSync(resolve(simFixtures, name), 'utf8'));
}

export function executeFixtureItem(item) {
  item = iocNameFilterItem(item);
  if (!isRecord(item)) {
    return unsupported('查询项必须是 JSON 对象');
  }
  return (
    iocHeaderFixture(item) ??
    listResult(item) ??
    candidatesResult(item) ??
    unsupported('夹具未覆盖的查询')
  );
}

function listResult(item) {
  const fixture = datasets.find(
    (candidate) =>
      equalStrings(item.output_dims, candidate.output_dims) &&
      equalStrings(item.output_metrics, candidate.output_metrics),
  );
  if (!fixture) {
    return undefined;
  }
  if (!isRecord(item.filter) || !Array.isArray(item.filter.dims)) {
    return unsupported('机会点清单缺少 filter.dims');
  }
  if (!Array.isArray(fixture.filterableDims)) {
    return unsupported('夹具缺少 filterableDims');
  }
  const filtered = filterListDimensions(fixture, item.filter.dims);
  if ('error' in filtered) {
    return unsupported(filtered.error);
  }
  const sorted = sortRows(filtered.rows, item.order);
  if (sorted.error) {
    return sorted.error;
  }
  const metrics = filterFixtureMetrics(
    sorted.rows,
    item.filter.metrics,
    new Set(fixture.output_metrics),
  );
  if ('error' in metrics) {
    return unsupported(metrics.error);
  }
  const outputs = [...fixture.output_dims, ...fixture.output_metrics];
  return success(
    item,
    metrics.rows.map((row) =>
      Object.fromEntries(outputs.map((field) => [field, row[field] ?? null])),
    ),
    columns(fixture.output_dims, fixture.output_metrics),
  );
}

function isCandidateShape(dimensions, metrics) {
  return Boolean(dimensions && dimensions.length === 1 && metrics && metrics.length === 0);
}

/**
 * 候选值查询：恰好一个输出维度、不取指标。取值域来自维度闭集夹具，级联
 * 约束按 parent/of 收窄；约束的维度不是登记过的上游就拒答，不忽略约束把
 * 全量候选冒充成收窄结果。
 */
function candidatesResult(item) {
  const dimensions = stringArray(item.output_dims);
  const metrics = stringArray(item.output_metrics);
  if (!isCandidateShape(dimensions, metrics)) {
    return undefined;
  }
  const name = dimensions[0];
  const declaration = Object.hasOwn(dimensionValues, name) ? dimensionValues[name] : undefined;
  if (!declaration) {
    return undefined;
  }
  const filtered = candidateValues(item, name, declaration);
  if ('error' in filtered) {
    return filtered.error;
  }
  return success(
    item,
    filtered.values.map((candidate) => ({
      [name]: candidate.value,
      [`${name}__label`]: candidate.label ?? candidate.value,
    })),
    [
      { id: `dqe-sim.${name}`, caption: name, data_type: 'STRING', type: 'dimension' },
      {
        id: `dqe-sim.${name}__label`,
        caption: `${name}显示名`,
        data_type: 'STRING',
        type: 'dimension',
      },
    ],
  );
}

function candidateValues(item, name, declaration) {
  let values = declaration.values;
  const dims = isRecord(item.filter) && item.filter.dims !== undefined ? item.filter.dims : [];
  if (!Array.isArray(dims)) {
    return { error: unsupported('候选值查询的 filter.dims 必须是数组') };
  }
  for (const entry of dims) {
    if (!isRecord(entry) || typeof entry.dim_name !== 'string') {
      return { error: unsupported('候选值查询的级联约束格式无效') };
    }
    const parentValues = stringArray(entry.dim_value_list);
    if (!parentValues) {
      return { error: unsupported(`级联约束 ${entry.dim_name} 必须是字符串数组`) };
    }
    if (parentValues.length === 0) {
      continue;
    }
    if (declaration.parent !== entry.dim_name) {
      return { error: unsupported(`维度 ${name} 不接受来自 ${entry.dim_name} 的级联约束`) };
    }
    const allowed = new Set(parentValues);
    values = values.filter((candidate) => allowed.has(candidate.of));
  }
  return { values };
}

/** Service-compatible single-field ordering. */
function sortRows(rows, order) {
  if (!isRecord(order)) {
    return { rows };
  }
  if (order.by !== undefined || order.orderByField !== undefined) {
    return { error: unsupported('DQE 不支持 order.by/orderByField') };
  }
  if (order.order_by_field === undefined && order.type === undefined) {
    return { rows };
  }
  if (typeof order.order_by_field !== 'string' || !['asc', 'desc'].includes(order.type)) {
    return { error: unsupported('排序格式无效') };
  }
  const field = order.order_by_field;
  const direction = order.type === 'asc' ? 1 : -1;
  return {
    rows: [...rows].sort((left, right) => {
      const a = left[field];
      const b = right[field];
      if (a == null || b == null) {
        if (a == null) {
          if (b == null) {
            return 0;
          }
          return 1;
        }
        return -1;
      }
      if (a < b) {
        return -direction;
      }
      return direction * (a > b ? 1 : 0);
    }),
  };
}

function columns(dimensions, metrics) {
  return [
    ...dimensions.map((caption) => ({
      id: `dqe-sim.${caption}`,
      caption,
      data_type: 'STRING',
      type: 'dimension',
    })),
    ...metrics.map((caption) => ({
      id: `dqe-sim.${caption}`,
      caption,
      data_type: 'NUMBER',
      type: 'metric',
    })),
  ];
}

function success(item, data, resultColumns) {
  const order = isRecord(item.order) ? item.order : {};
  const paginated = Number.isInteger(order.offset) && Number.isInteger(order.limit);
  const offset = paginated ? Number(order.offset) : 0;
  const limit = paginated ? Number(order.limit) : data.length;
  return {
    code: 'SUCCESS',
    data: data.slice(offset, offset + limit),
    total_count: data.length,
    dqe: {
      columns: resultColumns,
      orders: [],
      limit: paginated ? limit : -1,
      offset: paginated ? offset : -1,
      sql: null,
    },
  };
}

function unsupported(retDesc) {
  return {
    code: 'DQE_SIM_UNSUPPORTED_QUERY',
    retDesc,
    data: [],
    total_count: 0,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  };
}

function equalStrings(value, expected) {
  const actual = stringArray(value);
  return (
    actual !== undefined &&
    actual.length === expected.length &&
    actual.every((entry, index) => entry === expected[index])
  );
}

function stringArray(value) {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string')
    ? value
    : undefined;
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
