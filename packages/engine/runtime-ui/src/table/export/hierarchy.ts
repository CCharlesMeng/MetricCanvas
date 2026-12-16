import type { DataGatewayResult } from '@metriccanvas/data-execution';
import { createSourceProgram, tableColumnPresentation } from '@metriccanvas/data-execution/runtime';
import {
  engineUiMessages,
  expansionRowKey,
  mainColumnField,
  type Page,
  type Row,
  rowExpansionPage,
  stableRowQuery,
  type TableComponent,
  tableColumnLeaves,
  ownEntry,
} from '@metriccanvas/page/internal';
import {
  EXPORT_MAX_ROWS,
  EXPORT_PREPARATION_TIMEOUT_MS,
  ExportViewError,
  type RuntimeDataGateway,
} from '../../../../runtime/src';
import {
  type HierarchyContext,
  resolveHierarchySelection,
  rowExpansionFilters,
} from '../../../../runtime/src/internal';
import { abortable, prepareTableExport } from './prepare';
import type { WorkbookTable } from './workbook-sheet';
/** One frozen job owns timeout and cancellation across all parents. */
export async function prepareHierarchyExport(
  input: Parameters<typeof prepareTableExport>[0] & {
    params: HierarchyContext['params'];
    locale?: string;
  },
): Promise<WorkbookTable[]> {
  const page = JSON.parse(JSON.stringify(input.page)) as Page;
  const table = JSON.parse(JSON.stringify(input.component)) as TableComponent;
  const context: HierarchyContext = {
    completeReadMaxRows: EXPORT_MAX_ROWS,
    completeReadTimeoutMs: EXPORT_PREPARATION_TIMEOUT_MS,
    filters: structuredClone(new Map(input.state.filters)),
    params: structuredClone(new Map(input.params)),
    displaySnapshot: structuredClone(input.state.displaySnapshot),
    filterRevision: input.state.filterRevision,
  };
  const state = {
    ...input.state,
    filters: context.filters,
    tables: JSON.parse(JSON.stringify(input.state.tables)),
    headerFilters: JSON.parse(JSON.stringify(input.state.headerFilters)),
  };
  const queries = structuredClone(new Map(input.queries));
  const { gateway } = input;
  const { signal } = input.controller;
  const timer = setTimeout(
    (): void =>
      input.controller.abort(
        new ExportViewError(
          'EXPORT_TIMEOUT',
          `父子导出准备超过 ${EXPORT_PREPARATION_TIMEOUT_MS / 60_000} 分钟`,
        ),
      ),
    EXPORT_PREPARATION_TIMEOUT_MS,
  );
  try {
    const selection = await abortable(
      resolveHierarchySelection(page, table, input.gateway, context, signal),
      signal,
    );
    if (!['selected', 'unrestricted'].includes(selection.status)) {
      throw new ExportViewError('EXPORT_NOT_READY', selection.message ?? '父级定位未就绪');
    }
    const parent = await prepareTableExport({
      ...input,
      page,
      state,
      queries,
      component: table,
      gateway,
      program: undefined,
      hierarchy: selection,
    });
    const rows = parent.main?.snapshot.rows ?? [];
    assertKeys(rows, table.props.rowKey);
    const children = await collectChildren(page, table, rows, {
      gateway,
      context,
      selection,
      controller: input.controller,
      displayDictionaries: state.displayDictionaries,
      locale: input.locale,
    });
    signal.throwIfAborted();
    return [
      {
        component: table,
        data: parent,
        name: engineUiMessages(input.locale).defaultHierarchySheetName,
        children,
        locale: input.locale,
      },
    ];
  } finally {
    clearTimeout(timer);
  }
}
function assertKeys(rows: Row[], field: string | undefined): void {
  const keys = rows.map((row): string | undefined => (field === undefined ? undefined : expansionRowKey(ownEntry(row, field))));
  if (keys.some((k): k is undefined => k === undefined) || new Set(keys).size !== keys.length) {
    throw new ExportViewError('EXPORT_INCOMPLETE_DATA', '行键缺失或重复，不能完整导出');
  }
}
type ChildWorkbookTable = Pick<WorkbookTable, 'component' | 'data' | 'name'> & { locale: string | undefined };

interface ChildExportContext {
  gateway: RuntimeDataGateway;
  context: HierarchyContext;
  selection: Awaited<ReturnType<typeof resolveHierarchySelection>>;
  controller: AbortController;
  displayDictionaries?: import('../../../../widgets/src/internal').DisplayDictionaries;
  locale?: string;
}
async function collectChildren(
  page: Page,
  parent: TableComponent,
  rows: Row[],
  job: ChildExportContext,
): Promise<WorkbookTable[]> {
  const { gateway, context, selection, controller, displayDictionaries, locale } = job;
  assertParentFieldsVisible(page, parent, context);
  if (!rows.length) {
    return [];
  }
  const scope = rowExpansionPage(page, parent);
  const firstFilters = rowExpansionFilters(page, parent, rows[0], context, selection);
  const model = tableColumnPresentation(scope.page, scope.table, {
    declarations: page.filters ?? [],
    filters: firstFilters,
    displaySnapshot: context.displaySnapshot,
    filterRevision: context.filterRevision,
  });
  if (!model.component.props.columns.length) {
    throw new ExportViewError('EXPORT_NOT_READY', '子表当前没有可见列');
  }
  return mapParents(
    rows,
    async (row): Promise<ChildWorkbookTable> => {
      const filters = rowExpansionFilters(page, parent, row, context, selection);
      const next = tableColumnPresentation(scope.page, scope.table, {
        declarations: page.filters ?? [],
        filters,
        displaySnapshot: context.displaySnapshot,
        filterRevision: context.filterRevision,
      });
      if (
        JSON.stringify(next.component.props.columns) !==
        JSON.stringify(model.component.props.columns)
      ) {
        throw new ExportViewError('EXPORT_NOT_READY', '父实例的子表有效列不一致');
      }
      const program = createSourceProgram(scope.page, {
        gateway: {
          ...gateway,
          fetchData: (query, diagnostics, signal): Promise<DataGatewayResult> =>
            gateway.fetchData(stableRowQuery(query, scope.table.props.rowKey), diagnostics, signal),
        },
      });
      try {
        const data = await prepareTableExport({
          page: scope.page,
          component: next.component,
          gateway,
          program,
          queries: new Map(),
          state: {
            ...context,
            displayDictionaries,
            filters,
            tables: {},
            headerFilters: {},
            currentYear: new Date().getFullYear(),
          },
          controller,
        });
        if (scope.table.props.rowKey !== undefined) {
          assertKeys(data.main?.snapshot.rows ?? [], scope.table.props.rowKey);
        }
        return {
          component: next.component,
          data,
          name: engineUiMessages(locale).defaultChildSheetName,
          locale,
        };
      } finally {
        program.dispose();
      }
    },
    controller,
  );
}
function assertParentFieldsVisible(
  page: Page,
  parent: TableComponent,
  context: HierarchyContext,
): void {
  const visible = tableColumnPresentation(page, parent, {
    declarations: page.filters ?? [],
    filters: context.filters,
    displaySnapshot: context.displaySnapshot,
    filterRevision: context.filterRevision,
  }).component;
  const fields = new Set(
    tableColumnLeaves(visible.props.columns).map((column): string | undefined => mainColumnField(column.field)),
  );
  const parentFields = parent.props.toolbar?.export?.rowExpansion?.parentFields;
  if (!parentFields || parentFields.some((field): boolean => !fields.has(field))) {
    throw new ExportViewError('EXPORT_NOT_READY', '父关联字段当前不可见，不能导出');
  }
}
async function mapParents<T>(
  rows: Row[],
  read: (row: Row) => Promise<T>,
  controller: AbortController,
): Promise<T[]> {
  let index = 0;
  const result: T[] = [];
  async function worker(): Promise<void> {
    while (index < rows.length) {
      controller.signal.throwIfAborted();
      const i = index++;
      result[i] = await read(rows[i]);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker));
    return result;
  } catch (cause) {
    controller.abort(cause);
    throw cause;
  }
}
