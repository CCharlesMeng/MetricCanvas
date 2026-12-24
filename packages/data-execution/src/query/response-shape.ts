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
}

function kindOf(value: unknown): Kind {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  switch (typeof value) {
    case 'string': return 'string';
    case 'boolean': return 'boolean';
    case 'number': return 'number';
    case 'object': return 'object';
    default: return 'undefined';
  }
}

function observeCell(column: Column, row: Record<string, unknown>, key: string, first: boolean): void {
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
    resultIndex: index, kind: kindOf(data), checked: 0, invalidRows: 0, extra: 0, omitted: 0, columns: [],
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

function sampleRows(shape: ResponseShape, data: unknown[], keys: string[], names: Set<string>): void {
  shape.rows = data.length;
  shape.checked = Math.min(data.length, 100);
  if (shape.checked) {
    shape.firstRowKind = kindOf(data[0]);
    if (shape.firstRowKind === 'object') {
      shape.extra = Object.keys(data[0] as object).filter((name): boolean => !names.has(name)).length;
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

/** Bound the work and retain only declared IDs, primitive type names and counts. */
export function inspectShape(data: unknown, fields: Fields, index?: number): ResponseShape | undefined {
  try {
    return collect(data, fields, index);
  } catch {
    // An unreadable cell must not interrupt execution or rendering.
    return undefined;
  }
}
