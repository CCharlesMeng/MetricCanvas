import { isInputArray, isRecord } from '../fixtures/input-shape.mjs';
import fixture from '../fixtures/table-hierarchy-selection.json';
import type { DqeSimItemResult } from './execute';
import { fixtureWindow } from './page-window';
import { sortDqeRows } from './sort';

type RecordValue = Record<string, unknown>;
function value(item: RecordValue, field: string): string | undefined {
  if (!isRecord(item.filter) || !isInputArray(item.filter.dims)) {
    return undefined;
  }
  const predicate = item.filter.dims.find((p): boolean => isRecord(p) && p.dim_name === field);
  return isRecord(predicate) && isInputArray(predicate.dim_value_list)
    ? String(predicate.dim_value_list[0])
    : undefined;
}
function matching(source: RecordValue[], item: RecordValue): RecordValue[] {
  let rows = source;
  if (!isRecord(item.filter) || !isInputArray(item.filter.dims)) {
    throw Error('filter');
  }
  for (const p of item.filter.dims) {
    if (!isRecord(p) || typeof p.dim_name !== 'string' || !isInputArray(p.dim_value_list)) {
      throw Error('predicate');
    }
    const field = p.dim_name;
    const values = p.dim_value_list;
    if (['h_year', 'h_product'].includes(field)) {
      continue;
    }
    if (p.operator === 'contains') {
      rows = rows.filter((r): boolean => String(r[field]).includes(String(values[0])));
      continue;
    }
    if (p.operator !== undefined) {
      throw Error('operator');
    }
    rows = rows.filter((r): boolean => values.includes(r[field]));
  }
  return rows;
}
function scenarioRows(item: RecordValue, kind: string): RecordValue[] {
  if (kind === 'h_parent') {
    const office = value(item, 'h_office');
    if (!office) {
      throw Error('lookup input');
    }
    if (office === 'O-error') {
      throw Error('lookup failure');
    }
    if (office === 'O-multi') {
      return [
        { h_office: office, h_parent: 'R01' },
        { h_office: office, h_parent: 'R02' },
      ];
    }
    return fixture.lookup.filter((r): boolean => r.h_office === office);
  }
  const factor =
    (value(item, 'h_year') === '2025' ? 0.8 : 1) * (value(item, 'h_product') === 'cloud' ? 0.5 : 1);
  if (kind === 'h_row_id') {
    return fixture.parents.map((r): typeof r => ({
      ...r,
      h_parent_amount: r.h_parent_amount * factor,
    }));
  }
  if (!value(item, 'h_region')) {
    throw Error('child parent input');
  }
  return fixture.children.map((row): typeof row & { h_region: string } => {
    const parent = fixture.lookup.find((entry): boolean => entry.h_office === row.h_office);
    if (!parent) {
      throw Error(`missing fixture parent for ${row.h_office}`);
    }
    return {
      ...row,
      h_region: parent.h_parent,
      h_child_amount: row.h_child_amount * factor,
    };
  });
}
/** Synthetic signatures only; child responses deliberately omit the parent field. */
export function executeHierarchySelection(input: unknown): DqeSimItemResult | undefined {
  if (
    !isRecord(input) ||
    !isInputArray(input.output_dims) ||
    !['h_parent', 'h_row_id', 'h_office'].includes(String(input.output_dims[0]))
  ) {
    return undefined;
  }
  // A one-field office query belongs to the candidate surface, not the detail query.
  if (input.output_dims.length === 1 && input.output_dims[0] === 'h_office') {
    return undefined;
  }
  try {
    if (!isInputArray(input.output_metrics) || !isRecord(input.order)) {
      throw Error('shape');
    }
    const fields = [...input.output_dims, ...input.output_metrics].map(String);
    const rows = matching(scenarioRows(input, String(input.output_dims[0])), input);
    const sorted = sortDqeRows(rows, input.order, fields);
    if (!sorted) {
      throw Error('sort');
    }
    const page = fixtureWindow(input.order, rows.length);
    if (!page) {
      throw Error('pagination');
    }
    const { offset, limit } = page;
    const data = sorted
      .slice(offset, offset + limit)
      .map((row): { [k: string]: unknown } =>
        Object.fromEntries(fields.map((f): [string, unknown] => [f, row[f]])),
      );
    return {
      code: 'SUCCESS',
      data,
      total_count: rows.length,
      dqe: {
        columns: [],
        orders: [],
        limit,
        offset,
        sql: null,
      },
    };
  } catch {
    return {
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      retDesc: '层级表格合成查询不受支持或模拟定位失败',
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
}
