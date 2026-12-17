import {
  type DemoFilter,
  readDemoFilter,
  unsupportedDemoFilter,
} from '../fixtures/demo-filter.mjs';
import { fixtureWindow } from './page-window';
import { sortDqeRows } from './sort';
import type { DqeSimItemResult } from './execute';
type RecordValue = Record<string, unknown>;
const samples: RecordValue[] = [
  { 展示样例: '正常', 展示时间: '2026-10-01', 展示文本: '0012', 展示数值: 10 },
  { 展示样例: '组合时间', 展示时间: '2026-09 ~ 2026-10', 展示文本: 123, 展示数值: '待确认' },
  { 展示样例: '横杠', 展示时间: '--', 展示文本: '--', 展示数值: '--' },
  { 展示样例: '空串', 展示时间: null, 展示文本: '', 展示数值: '' },
  { 展示样例: '空白', 展示时间: null, 展示文本: '  ', 展示数值: ' ' },
  { 展示样例: '零值', 展示时间: '2026-09-01', 展示文本: false, 展示数值: 0 },
  { 展示样例: '负数', 展示时间: '2026-08-01', 展示文本: 'A-01', 展示数值: -3 },
  { 展示样例: '长横杠', 展示时间: null, 展示文本: '——', 展示数值: ' —–- ' },
];
const regions = ['华东', '华南', '华北', '西南', '西北', '东北'];
function selected(filter: DemoFilter, name: string): unknown {
  return filter.dims.find((dim): boolean => dim.dim_name === name)?.dim_value_list[0];
}
function factor(filter: DemoFilter): number {
  const month = filter?.time?.start?.replaceAll('-', '').slice(0, 6);
  return (month === '202610' ? 2 : 1) * (selected(filter, 'product_code') === 'premium' ? 3 : 1);
}
interface RegionalRow {
  [key: string]: string | number;
  region_code: string;
  region_name: string;
  regional_target: number;
  regional_actual: number;
  regional_rate: number;
}

function regionalRows(filter: DemoFilter): RecordValue[] {
  const scale = factor(filter);
  const rows = regions.map(
    (name, index): RegionalRow => ({
      region_code: `region-${index + 1}`,
      region_name: `${name}地区部`,
      regional_target: (index + 1) * 100000 * scale,
      regional_actual: (index + 1) * 80000 * scale,
      regional_rate: 80,
    }),
  );
  const region = selected(filter, 'region_code');
  return region ? rows.filter((row): boolean => row.region_code === region) : rows;
}
function summaryRows(filter: DemoFilter): RecordValue[] {
  const mode = selected(filter, 'summary_mode');
  if (mode === 'empty') {
    return [];
  }
  const row = {
    summary_scope: '中国区',
    summary_target: 2100000 * factor(filter),
    summary_actual: 1680000 * factor(filter),
    summary_rate: 80,
  };
  return mode === 'multiple' ? [row, { ...row }] : [row];
}
function result(rows: RecordValue[], item: RecordValue, failed = false): DqeSimItemResult {
  const page = fixtureWindow(item.order ?? {}, rows.length);
  const fields = [item.output_dims, item.output_metrics].flatMap((value): string[] =>
    Array.isArray(value) ? value.map(String) : [],
  );
  const sorted = sortDqeRows(rows, item.order, fields, (a, b): number => a.localeCompare(b));
  const valid = !failed && sorted !== undefined && page !== undefined;
  return {
    code: valid ? 'SUCCESS' : 'DQE_SIM_UNSUPPORTED_QUERY',
    data: valid ? sorted.slice(page.offset, page.offset + page.limit) : [],
    total_count: valid ? rows.length : 0,
    dqe: {
      columns: [],
      orders: [],
      limit: -1,
      offset: -1,
      sql: null,
    },
  };
}
const unionBizRows: RecordValue[] = [
  {
    商务审批人_合表: '张伟',
    区域_合表: '华东',
    商务决策次数_合表: 50,
    商务有效次数_合表: 42,
    商务有效占比_合表: 84,
  },
  {
    商务审批人_合表: '李娜',
    区域_合表: '华东',
    商务决策次数_合表: 30,
    商务有效次数_合表: 24,
    商务有效占比_合表: 80,
  },
  {
    商务审批人_合表: '王强',
    区域_合表: '华南',
    商务决策次数_合表: 20,
    商务有效次数_合表: 14,
    商务有效占比_合表: 70,
  },
];
const unionContractRows: RecordValue[] = [
  {
    合同审批人_合表: '赵敏',
    区域_合表: '华东',
    合同决策次数_合表: 40,
    合同有效次数_合表: 28,
    合同有效占比_合表: 70,
  },
  {
    合同审批人_合表: '周杰',
    区域_合表: '华南',
    合同决策次数_合表: 40,
    合同有效次数_合表: 20,
    合同有效占比_合表: 50,
  },
  {
    合同审批人_合表: '吴静',
    区域_合表: '华南',
    合同决策次数_合表: 20,
    合同有效次数_合表: 12,
    合同有效占比_合表: 60,
  },
];
function filterUnionDemoRows(rows: RecordValue[], filter: DemoFilter): RecordValue[] {
  return rows.filter((row): boolean =>
    filter.dims.every((dim): boolean => {
      const val = row[dim.dim_name];
      const list = dim.dim_value_list;
      if (!list.length) {
        return true;
      }
      if (dim.operator === 'contains') {
        return list.some((q): boolean => String(val ?? '').includes(String(q)));
      }
      return list.includes(val);
    }),
  );
}
function summarizeUnionDemo(
  rows: RecordValue[],
  totalKey: string,
  validKey: string,
  rateKey: string,
): RecordValue[] {
  if (!rows.length) {
    return [];
  }
  const total = rows.reduce((acc, row): number => acc + Number(row[totalKey] ?? 0), 0);
  const valid = rows.reduce((acc, row): number => acc + Number(row[validKey] ?? 0), 0);
  return [
    { [totalKey]: total, [validKey]: valid, [rateKey]: total > 0 ? (valid / total) * 100 : null },
  ];
}
function executeUnionPinnedDemo(item: RecordValue): DqeSimItemResult | undefined {
  const dims = Array.isArray(item.output_dims) ? item.output_dims.map(String) : [];
  const metrics = Array.isArray(item.output_metrics) ? item.output_metrics.map(String) : [];
  if (!metrics.includes('商务决策次数_合表') && !metrics.includes('合同决策次数_合表')) {
    return undefined;
  }
  const filter = readDemoFilter(item.filter);
  if (!filter) {
    return unsupportedDemoFilter();
  }
  if (metrics.includes('商务决策次数_合表')) {
    const businessRows = filterUnionDemoRows(unionBizRows, filter);
    if (!dims.length) {
      return result(
        summarizeUnionDemo(
          businessRows,
          '商务决策次数_合表',
          '商务有效次数_合表',
          '商务有效占比_合表',
        ),
        item,
      );
    }
    return result(businessRows, item);
  }
  const filtered = filterUnionDemoRows(unionContractRows, filter);
  if (!dims.length) {
    return result(
      summarizeUnionDemo(filtered, '合同决策次数_合表', '合同有效次数_合表', '合同有效占比_合表'),
      item,
    );
  }
  return result(filtered, item);
}
/** Synthetic indicator-table receipts. No page ID, transport bypass, or real permission claim. */
export function executeTableEnhancements(value: unknown): DqeSimItemResult | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const item = value as RecordValue;
  const unionDemo = executeUnionPinnedDemo(item);
  if (unionDemo) {
    return unionDemo;
  }
  const dims = item.output_dims;
  if (!Array.isArray(dims)) {
    return undefined;
  }
  if (dims.includes('展示样例')) {
    return result(structuredClone(samples), item);
  }
  const regional =
    dims.includes('region_code') &&
    Array.isArray(item.output_metrics) &&
    item.output_metrics.includes('regional_actual');
  if (!regional && !dims.includes('summary_scope')) {
    return undefined;
  }
  const filter = readDemoFilter(item.filter);
  if (!filter) {
    return unsupportedDemoFilter();
  }
  return regional
    ? result(regionalRows(filter), item)
    : result(summaryRows(filter), item, selected(filter, 'summary_mode') === 'error');
}
