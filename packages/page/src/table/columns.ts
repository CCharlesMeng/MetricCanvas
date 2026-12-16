import { escapePointer, unescapePointer } from '../json-pointer';
import { fieldSlot, type FieldBinding } from '../fields/field';
import type { TableColumn, TableColumnNode } from '../page-types';
import { walkDocumentComponents } from '../components/component-walk';
type ColumnShape = {
  kind?: unknown;
  children?: unknown;
  visibleWhen?: unknown;
};
/** Only protocol column positions are visited; never query bodies or source rows. */
export function visitTableColumns<T extends ColumnShape>(
  nodes: readonly T[],
  path: string,
  visit: (node: T, path: string) => void,
): void {
  nodes.forEach((node, index): void => {
    if (!node || typeof node !== 'object') {
      return;
    }
    const own = `${path}/${index}`;
    visit(node, own);
    if (node.kind === 'group' && Array.isArray(node.children)) {
      visitTableColumns(node.children, `${own}/children`, visit);
    }
  });
}
export function hasColumnConditions(nodes: readonly TableColumnNode[]): boolean {
  return nodes.some(
    (node): boolean =>
      node.visibleWhen !== undefined ||
      (node.kind === 'group' && hasColumnConditions(node.children)),
  );
}
export function tableColumnLeaves(nodes: readonly TableColumnNode[]): TableColumn[] {
  return nodes.flatMap((node): TableColumn[] =>
    node.kind === 'group' ? tableColumnLeaves(node.children) : [node],
  );
}
/** Search is defined on main, even when another data slot uses the same field name. */
export function mainColumnField(binding: FieldBinding | undefined): string | undefined {
  if (typeof binding === 'string') {
    return binding;
  }
  return binding && 'field' in binding && fieldSlot(binding) === 'main' ? binding.field : undefined;
}
export function columnMainFields(nodes: readonly TableColumnNode[], compound = false): Set<string> {
  const fields = tableColumnLeaves(nodes).flatMap((column): Array<FieldBinding | undefined> =>
    compound ? [column.field, column.secondaryField, column.badgeField] : [column.field],
  );
  return new Set(
    fields.map(mainColumnField).filter((field): field is string => field !== undefined),
  );
}
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}
/** Raw-document capability scanner also includes expanded-row templates. */
export function columnConditionPaths(document: unknown): string[] {
  return columnPropertyPaths(document, 'visibleWhen');
}
export function columnEnumPaths(document: unknown): string[] {
  return columnPropertyPaths(document, 'enumValues');
}
export function columnDefaultPaths(document: unknown, properties = ['defaultValues']): string[] {
  return columnPropertyPaths(document, 'filterable').flatMap((path): string[] => {
    const value = documentValueAt(document, path);
    return record(value)
      ? properties
          .filter((key): boolean => Object.hasOwn(value as object, key))
          .map((key): string => `${path}/${key}`)
      : [];
  });
}
function documentValueAt(document: unknown, path: string): unknown {
  return path
    .split('/')
    .slice(1)
    .reduce<unknown>(
      (node, key): unknown =>
        record(node)?.[unescapePointer(key)] ??
        (Array.isArray(node) ? node[Number(key)] : undefined),
      document,
    );
}
export function columnSelectionLevelPaths(document: unknown): string[] {
  return columnPropertyPaths(document, 'selection').flatMap((path): string[] =>
    Object.entries(record(record(documentValueAt(document, path))?.writes) ?? {}).flatMap(
      ([id, write]): string[] =>
        record(write)?.level === undefined
          ? []
          : [`${path}/writes/${escapePointer(id)}/level`],
    ),
  );
}
export function columnPropertyPaths(document: unknown, property: string): string[] {
  const paths: string[] = [];
  const collect = (value: unknown, path: string): void => {
    if (!Array.isArray(value)) {
      return;
    }
    visitTableColumns(value, path, (column: object, own): void => {
      if (Object.hasOwn(column, property)) {
        paths.push(`${own}/${property}`);
      }
    });
  };
  walkDocumentComponents(document, (node, path): void => {
    if (node.type !== 'table') {
      return;
    }
    const props = record(node.props);
    collect(props?.columns, `${path}/props/columns`);
    collect(
      record(record(props?.rowExpansion)?.table)?.columns,
      `${path}/props/rowExpansion/table/columns`,
    );
  });
  return paths;
}

/** Field identity used by existing header state; search is separately main-scoped. */
export function columnPrimaryFields(nodes: readonly TableColumnNode[]): Set<string> {
  return new Set(
    tableColumnLeaves(nodes).flatMap((column): string[] => {
      const field = column.field;
      if (typeof field === 'string') {
        return [field];
      }
      return 'field' in field ? [field.field] : [];
    }),
  );
}
/** Stable slot/field identity; presentation overrides and byFilter case insertion order are irrelevant. */
export function columnBindingKey(binding: FieldBinding): string {
  if (typeof binding === 'string') {
    return JSON.stringify(['main', binding]);
  }
  if ('field' in binding) {
    return JSON.stringify([fieldSlot(binding), binding.field]);
  }
  return JSON.stringify([
    'byFilter',
    binding.byFilter.filterId,
    Object.keys(binding.byFilter.cases)
      .sort()
      .map((key): string[] => [key, columnBindingKey(binding.byFilter.cases[key])]),
  ]);
}
