type Fields = Record<string, { type: string; queryField?: unknown }>;

type Kind = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array' | 'undefined';

interface Column {
  id: string;
  expected: string;
  first?: Kind;
  types: Kind[];
  missing: number;
  nulls: number;
}

export interface ResponseShape {
  /** Present only on an actual DQE results item. */
  resultIndex?: number;
  total?: number;
  kind: Kind;
  rows?: number;
  checked: number;
  invalidRows: number;
  firstRowKind?: Kind;
  extra: number;
  omitted: number;
  columns: Column[];
  /** Failing row and first row, no values or unknown column names. */
  samples?: Array<{ row: number; types: Record<string, Kind> }>;
}

function kindOf(value: unknown): Kind {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  switch (typeof value) {
    case 'string':
      return 'string';
    case 'boolean':
      return 'boolean';
    case 'number':
      return 'number';
    case 'object':
      return 'object';
    default:
      return 'undefined';
  }
}

function observeCell(
  column: Column,
  row: Record<string, unknown>,
  key: string,
  first: boolean,
): void {
  if (!Object.hasOwn(row, key)) {
    column.missing += 1;
    return;
  }
  const kind = kindOf(row[key]);
  if (first) {
    column.first = kind;
  }
  if (kind === 'null') {
    column.nulls += 1;
  }
  if (!column.types.includes(kind)) {
    column.types.push(kind);
  }
}

function collect(data: unknown, fields: Fields, index?: number): ResponseShape {
  const names = new Set<string>();
  const keys: string[] = [];
  const shape: ResponseShape = {
    resultIndex: index,
    kind: kindOf(data),
    checked: 0,
    invalidRows: 0,
    extra: 0,
    omitted: 0,
    columns: [],
  };
  for (const [id, field] of Object.entries(fields)) {
    const name = index === undefined ? id : field.queryField;
    if (typeof name !== 'string') {
      continue;
    }
    names.add(name);
    if (keys.length >= 32) {
      shape.omitted++;
      continue;
    }
    keys.push(name);
    shape.columns.push({ id, expected: field.type, types: [], nulls: 0, missing: 0 });
  }
  if (Array.isArray(data)) {
    sampleRows(shape, data, keys, names);
  }
  return shape;
}

function sampleRows(
  shape: ResponseShape,
  data: unknown[],
  keys: string[],
  names: Set<string>,
): void {
  shape.rows = data.length;
  shape.checked = Math.min(data.length, 100);
  if (shape.checked) {
    shape.firstRowKind = kindOf(data[0]);
    if (shape.firstRowKind === 'object') {
      shape.extra = Object.keys(data[0] as object).filter(
        (name): boolean => !names.has(name),
      ).length;
    }
  }
  for (let i = 0; i < shape.checked; i++) {
    const row = data[i];
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      shape.invalidRows++;
      continue;
    }
    shape.columns.forEach((column, j): void => {
      observeCell(column, row as Record<string, unknown>, keys[j], i === 0);
    });
  }
}

// Only inspect the row identified by normalization and the first row for comparison.
// The triggering row can be outside the first 100 checked by the shape summary.
export function mappingSamples(
  shape: ResponseShape,
  rows: unknown,
  fields: Fields,
  index: number,
): void {
  if (!Array.isArray(rows)) {
    return;
  }
  try {
    for (const i of new Set([index, 0])) {
      const row = rows[i];
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        continue;
      }
      const types = Object.create(null) as Record<string, Kind>;
      for (const column of shape.columns) {
        const key = fields[column.id]?.queryField;
        if (typeof key === 'string' && Object.hasOwn(row, key)) {
          types[column.id] = kindOf(row[key]);
        }
      }
      (shape.samples ??= []).push({ row: i + 1, types });
    }
  } catch {
    // The gateway must still report the original error.
  }
}

/** Bound the work and retain only declared IDs, primitive type names and counts. */
export function inspectShape(
  data: unknown,
  fields: Fields,
  index?: number,
): ResponseShape | undefined {
  try {
    return collect(data, fields, index);
  } catch {
    // An unreadable cell must not interrupt execution or rendering.
    return undefined;
  }
}
