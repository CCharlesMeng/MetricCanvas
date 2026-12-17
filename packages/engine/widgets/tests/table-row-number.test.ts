import { it, expect } from 'vitest';
import { render } from 'svelte/server';
import type { Component } from 'svelte';
import { loadServerModule } from './server-component';

it('static export numbers the expanded row set from one regardless of the captured page', async (): Promise<void> => {
  const { default: tableWidget, STATIC_EXPORT_CONTEXT } = await loadServerModule<{
    default: Component<typeof tableProps>;
    STATIC_EXPORT_CONTEXT: symbol;
  }>({
    source: `export { default } from './components/table/Table.svelte';
             export { STATIC_EXPORT_CONTEXT } from './shared/contexts/widget-contexts';`,
  });
  const tableProps = {
    data: {
      main: {
        fields: { name: { type: 'string', role: 'dimension' } },
        snapshot: { status: 'ready', rows: [{ name: '审批意见'.repeat(40) }, { name: 'B' }] },
      },
    },
    props: {
      columns: [{ field: 'name' }],
      rowNumber: {},
      pagination: { mode: 'local', pageSize: 10 },
    },
    view: { pageIndex: 2, sort: [], headerFilters: {} },
    pagination: { pageSize: 10, totalCount: 25 },
  };
  const interactive = render(tableWidget, { props: tableProps });
  expect(interactive.body).toMatch(/data-row-number[^>]*>21<\/td>/);
  expect(interactive.body).toContain('role="tooltip"');
  expect(interactive.body).not.toContain('更多');
  const exported = render(tableWidget, {
    props: tableProps,
    context: new Map([[STATIC_EXPORT_CONTEXT, true]]),
  });
  expect(exported.body).toMatch(/data-row-number[^>]*>1<\/td>/);
  expect(exported.body).toMatch(/data-row-number[^>]*>2<\/td>/);
  expect(exported.body).toContain('审批意见'.repeat(40));
  expect(exported.body).not.toContain('role="tooltip"');
  expect(exported.body).not.toMatch(/data-row-number[^>]*>21<\/td>/);
});
