import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createDqeGateway } from '../../../packages/engine/data-gateway/src/index';
import { createRowExpansionController } from '../../../packages/engine/runtime/src/table/expansion';
import { parsePage } from '../../../packages/page/src';
import type { FieldValue, Row, TableComponent } from '../../../packages/page/src/internal';
import { executeRowExpansion } from '../src/row-expansion';
import { createDqeSimServer, DQE_EXECUTE_PATH } from '../src/server';
import { requiredFixture } from './required-fixture';

it('executes the registered query page through the real gateway and Sim with isolated windows', async (): Promise<void> => {
  const parsed = parsePage(
    JSON.parse(
      readFileSync(
        new URL(
          '../../../pages/capabilities/table/table-hierarchy-and-expansion.json',
          import.meta.url,
        ),
        'utf8',
      ),
    ),
  );
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  const server = createDqeSimServer();
  await new Promise<void>((resolve): typeof server => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw Error('server');
  }
  const table = requiredFixture(
    parsed.page.sections.find((section): boolean => section.id === 'treq-default'),
    'treq-default',
  ).components[0] as TableComponent;
  const gateway = createDqeGateway({
    endpoint: `http://127.0.0.1:${address.port}${DQE_EXECUTE_PATH}`,
  });
  const controller = createRowExpansionController(
    parsed.page,
    table,
    gateway,
    {
      filters: new Map(),
      params: new Map(),
      changed: (): void => {},
    },
  );
  const row = (id: string): Row => ({ 'customer-id': id });
  const ids = (id: string): 'error' | 'loading' | 'empty' | FieldValue[] | undefined => {
    const scope = requiredFixture(controller.get(row(id)), id);
    const snapshot = scope.snapshots.get(scope.table.data.main);
    return snapshot?.status === 'ready'
      ? snapshot.rows.map((item): FieldValue => item['order-id'])
      : snapshot?.status;
  };
  try {
    controller.toggle(row('C01'));
    controller.toggle(row('C02'));
    await expect
      .poll((): ReturnType<typeof ids> => ids('C01'))
      .toEqual(
        Array.from({ length: 10 }, (_, i): string => `C01-${String(i + 1).padStart(3, '0')}`),
      );
    await expect
      .poll((): ReturnType<typeof ids> => ids('C02'))
      .toEqual(
        Array.from({ length: 10 }, (_, i): string => `C02-${String(i + 1).padStart(3, '0')}`),
      );
    const first = requiredFixture(controller.get(row('C01')), 'C01');
    requiredFixture(first.stream, 'C01.stream').setQueryPage(first.table.data.main, 2);
    await expect
      .poll((): ReturnType<typeof ids> => ids('C01'))
      .toEqual(['C01-021', 'C01-022', 'C01-023', 'C01-024', 'C01-025']);
    expect(first.snapshots.get(first.table.data.main)).toMatchObject({ totalCount: 25 });
    expect(ids('C02')).toHaveLength(10);
    requiredFixture(first.stream, 'C01.stream').setQueryPageSize(first.table.data.main, 20);
    await expect.poll((): ReturnType<typeof ids> => ids('C01')).toHaveLength(20);
  } finally {
    controller.dispose();
    server.closeAllConnections();
    await new Promise<void>((resolve, reject): typeof server =>
      server.close((error): void => (error ? reject(error) : resolve())),
    );
  }
});

it.each([{ values: [] }, { values: ['UNKNOWN'] }, { values: ['C01', 'C02'] }])(
  'rejects missing or ambiguous synthetic parents: $values',
  ({ values }): void => {
    const query = {
      output_dims: ['row_customer', 'row_order_id', 'row_product'],
      output_metrics: ['row_amount'],
      filter: { dims: [{ dim_name: 'row_customer', dim_value_list: values }], metrics: [] },
      order: { offset: 0, limit: 10, order_by_field: 'row_order_id', type: 'asc' },
    };
    expect(executeRowExpansion(query)?.code).toBe('DQE_SIM_UNSUPPORTED_QUERY');
  },
);

it('distinguishes unrelated output from a recognized parent without a bounded window', (): void => {
  const query = {
    output_dims: ['row_customer', 'row_order_id', 'row_product'],
    output_metrics: ['row_amount'],
    filter: {
      dims: [{ dim_name: 'row_customer', dim_value_list: ['C01'] }],
      metrics: [],
    },
    order: { offset: 0, limit: 1 },
  };
  expect(executeRowExpansion({ ...query, output_dims: ['row_customer'] })).toBeUndefined();
  expect(executeRowExpansion(query)).toMatchObject({ code: 'SUCCESS', total_count: 25 });
  for (const order of [
    { limit: 1 },
    { offset: 0 },
    { offset: -1, limit: 1 },
    { offset: 0, limit: 0 },
  ]) {
    expect(executeRowExpansion({ ...query, order })).toMatchObject({
      code: 'DQE_SIM_UNSUPPORTED_QUERY',
      data: [],
      total_count: 0,
    });
  }
});
