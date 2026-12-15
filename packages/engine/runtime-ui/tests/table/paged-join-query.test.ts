import { it, expect, vi } from 'vitest';
import document from '../../../../../pages/capabilities/table/table-joins-union-and-recovery.json';
import { parsePage, type Page } from '@metriccanvas/page';
import { orchestrate } from '../../../runtime/src/orchestrator';
import { createTableController } from '../../src/table/controller';
import { createPagedJoinPreview } from '../../../../../apps/playground/fixtures/query-join-gateway';
import { createRejectionPreview } from '../../../../../apps/playground/fixtures/rejection-details/gateway';
import type { Component, TableComponent } from '@metriccanvas/page/internal';
import type { PageSnapshotStream } from '../../../runtime/src';

function scopedPage(sectionId: string): Page {
  const result = parsePage(document);
  if (!result.ok) {
    throw Error(JSON.stringify(result.errors));
  }
  return {
    ...result.page,
    sections: result.page.sections.filter((section): boolean => section.id === sectionId),
  };
}

it('atomically replaces source state, clears draft checkboxes, and never starts idle preloads', async (): Promise<void> => {
  const page = scopedPage('paged-join-on-demand');
  const table = page.sections[0].components[0];
  if (table.type !== 'table') {
    throw Error('table');
  }
  const preview = createPagedJoinPreview();
  const stream = orchestrate(page, preview.dataGateway);
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    await vi.waitFor((): void => expect(preview.calls).toHaveLength(2));
    controller.candidateBinding(table).oncandidatepreloadvisible(true);
    await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 80));
    expect(preview.calls).toHaveLength(2);
    controller.header(table, 'project-status', { mode: 'select', values: ['已关闭'] });
    expect(stream.getQueryView('pjod-projects')).toMatchObject({
      sort: [],
      pageIndex: 0,
      predicates: [{ field: 'project-status', op: 'in', values: ['已关闭'] }],
    });
    await vi.waitFor((): void => expect(preview.calls).toHaveLength(4));
    controller.sort(table, [{ field: 'approval-count', direction: 'asc' }]);
    expect(stream.getQueryView('pjod-projects')).toMatchObject({
      sort: [{ field: 'approval-count', direction: 'asc' }],
      predicates: [],
      pageIndex: 0,
    });
    expect(controller.render(table).headerFilters).toEqual({});
    await vi.waitFor((): void => expect(preview.calls).toHaveLength(6));
    controller.sort(table, [
      { field: 'approval-count', direction: 'asc' },
      { field: 'contract-amount', direction: 'desc' },
    ]);
    expect(stream.getQueryView('pjod-projects')?.sort).toEqual([
      { field: 'contract-amount', direction: 'desc' },
    ]);
    await vi.waitFor((): void => expect(preview.calls).toHaveLength(8));
    controller.header(table, 'project-status', { mode: 'isNull' });
    expect(controller.render(table).operationNotice).toContain('为空');
    expect(preview.calls).toHaveLength(8);
  } finally {
    controller.dispose();
    stop();
  }
});
it('shows an unsupported record-source operation while retaining the valid page', async (): Promise<void> => {
  const page = scopedPage('record-join-on-demand');
  const table = page.sections
    .flatMap((section): Component[] => section.components)
    .find((component): component is TableComponent => component.type === 'table');
  if (!table || table.type !== 'table') {
    throw Error('table');
  }
  const preview = createRejectionPreview({ rows: 30 });
  const stream = orchestrate(page, preview.dataGateway);
  const stop = stream.subscribe((): void => {});
  const controller = createTableController(
    page,
    (): PageSnapshotStream => stream,
    (): void => {},
  );
  try {
    await vi.waitFor((): void =>
      expect(stream.captureRawSnapshots().get('rjod-rejection-overview')?.status).toBe('ready'),
    );
    const before = preview.calls.length;
    const view = stream.getQueryView('rjod-rejection-overview');
    controller.header(table, 'life-status', { mode: 'select', values: ['已关闭'] });
    expect(controller.render(table).operationNotice).toContain('分页');
    expect(stream.getQueryView('rjod-rejection-overview')).toEqual(view);
    expect(preview.calls).toHaveLength(before);
  } finally {
    controller.dispose();
    stop();
  }
});
