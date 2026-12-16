import { cloneSortOrders, cloneValueSets } from '@metriccanvas/data-execution/runtime';
import { prepareHierarchyExport } from './hierarchy';
import { encodeWorkbookTables, downloadWorkbookBytes } from './workbook';
import type { Page, TableComponent } from '@metriccanvas/page/internal';
import {
  ExportViewError,
  type PageSnapshotStream,
  type RuntimeDataGateway,
} from '../../../../runtime/src';
import type { ExportRenderState } from '../../export/export-render-state';
import type { createExportController } from '../../export/task-lifecycle';
import { prepareTableExport } from './prepare';
import { cloneDisplayDictionaries } from '../../../../widgets/src/internal';
import { deliverTableExport, type TableExportHandler } from './host';

type State = Pick<
  ExportRenderState,
  | 'filters'
  | 'tables'
  | 'headerFilters'
  | 'currentYear'
  | 'displaySnapshot'
  | 'filterRevision'
  | 'now'
  | 'displayDictionaries'
  | 'sortOrders'
  | 'valueSets'
>;
/** The authorized caller supplies one applied-state snapshot; this task freezes it before await. */
export async function exportVisibleTable(input: {
  page: Page;
  component: TableComponent;
  stream: PageSnapshotStream;
  gateway: RuntimeDataGateway;
  state: State;
  params?: import('../../../../runtime/src').PageParamValues;
  exportHandler?: TableExportHandler;
  blocked: boolean;
  controller: ReturnType<typeof createExportController>;
  locale?: string;
}): Promise<void> {
  const component = JSON.parse(JSON.stringify(input.component)) as TableComponent;
  if (!component.props.columns.length) {
    return;
  }
  const captured = {
    page: input.page,
    component,
    queries: input.stream.captureQueries(),
    views: input.stream.captureViews(),
    program: input.stream.getSourceProgram(),
    gateway: input.gateway,
    state: {
      ...input.state,
      displayDictionaries: cloneDisplayDictionaries(input.state.displayDictionaries),
      sortOrders: cloneSortOrders(input.state.sortOrders),
      valueSets: cloneValueSets(input.state.valueSets),
      filters: structuredClone(new Map(input.state.filters)),
      displaySnapshot: structuredClone(input.state.displaySnapshot),
      tables: JSON.parse(JSON.stringify(input.state.tables)),
      headerFilters: JSON.parse(JSON.stringify(input.state.headerFilters)),
    },
  };
  try {
    await input.controller.run(component.id, async (controller): Promise<void> => {
      if (input.blocked) {
        throw new ExportViewError('EXPORT_NOT_READY', '筛选待确认或候选未就绪，暂不能导出该表');
      }
      if (component.props.toolbar?.export?.rowExpansion) {
        const tables = await prepareHierarchyExport({
          ...captured,
          controller,
          params: input.params ?? new Map(),
          locale: input.locale,
        });
        const bytes = await encodeWorkbookTables(tables, controller.signal, input.locale);
        await downloadWorkbookBytes(component, bytes, controller.signal, input.locale);
        return;
      }
      const data = await prepareTableExport({ ...captured, controller });
      controller.signal.throwIfAborted();
      await deliverTableExport(component, data, {
        signal: controller.signal,
        pageId: input.page.id,
        handler: input.exportHandler,
        locale: input.locale,
      });
    });
  } catch {
    /* Task feedback belongs to the existing export controller. */
  }
}
