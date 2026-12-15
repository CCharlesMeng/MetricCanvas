import {
  type FieldBinding,
  evaluateCondition,
  hasColumnConditions,
  columnBindingKey,
  columnPrimaryFields,
  tableColumnLeaves,
  projectComponentFields,
  type ConditionContext,
  type Page,
  type TableColumnNode,
  type TableComponent,
} from '@metriccanvas/page/internal';
import { projectPresentationData } from './presentation-data';
type Search = NonNullable<TableComponent['props']['toolbar']>['search'];
export interface TableColumnPresentation {
  enabled: boolean;
  component: TableComponent;
  fields: ReadonlySet<string>;
  search: Search;
}
function visibleColumns(
  nodes: readonly TableColumnNode[],
  context: ConditionContext,
): TableColumnNode[] {
  return nodes.flatMap<TableColumnNode>((node): TableColumnNode[] => {
    if (evaluateCondition(node.visibleWhen, context).status !== 'allow') {
      return [];
    }
    if (node.kind !== 'group') {
      return [node];
    }
    const children = visibleColumns(node.children, context);
    return children.length ? [{ ...node, children }] : [];
  });
}
function visibleSearch(search: Search, fields: ReadonlySet<string>): Search {
  if (!search) {
    return undefined;
  }
  if ('fields' in search) {
    const visible = search.fields.filter((field): boolean => fields.has(columnBindingKey(field)));
    return visible.length ? { ...search, fields: visible } : undefined;
  }
  const options = search.options.filter((option): boolean => fields.has(columnBindingKey(option.field)));
  if (!options.length) {
    return undefined;
  }
  return {
    ...search,
    options,
    defaultValue: options.some((option): boolean => option.value === search.defaultValue)
      ? search.defaultValue
      : options[0].value,
  };
}
/** One immutable projection for execution, screen and frozen exports. */
export function tableColumnPresentation(
  page: Page,
  table: TableComponent,
  context: ConditionContext,
): TableColumnPresentation {
  const enabled = hasColumnConditions(table.props.columns);
  const bound = enabled
    ? (projectComponentFields(page, table, context.filters) as TableComponent)
    : table;
  const columns = enabled ? visibleColumns(bound.props.columns, context) : bound.props.columns;
  const fields = columnPrimaryFields(columns);
  const toolbar = bound.props.toolbar;
  let search = toolbar?.search;
  if (enabled) {
    search = visibleSearch(
      search,
      new Set(
        tableColumnLeaves(columns)
          .flatMap((column): Array<FieldBinding | undefined> => [column.field, column.secondaryField, column.badgeField])
          .filter((field): field is NonNullable<typeof field> => field !== undefined)
          .map(columnBindingKey),
      ),
    );
  }
  const component: TableComponent = enabled
    ? {
        ...bound,
        props: {
          ...bound.props,
          columns,
          toolbar: toolbar && columns.length ? { ...toolbar, search } : undefined,
        },
      }
    : bound;
  return { enabled, component: projectPresentationData(component, enabled), fields, search };
}
