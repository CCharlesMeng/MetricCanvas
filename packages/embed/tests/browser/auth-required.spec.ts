import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { AuthRequiredEvent, MountOptions, RuntimeEvent, RuntimeDataGateway } from '../../src';
import type DocumentFixture from '../fixtures/dqe-request-timeout.json';

const document: typeof DocumentFixture = JSON.parse(
  readFileSync(new URL('../fixtures/dqe-request-timeout.json', import.meta.url), 'utf8'),
);
declare global {
  interface Window {
    authState: {
      requests: number;
      handled: number;
      status: number;
      events: RuntimeEvent[];
      throwHandler: boolean;
      throwEvent: boolean;
    };
    authInput: MountOptions & { document: typeof DocumentFixture };
    authGateway: RuntimeDataGateway;
    authApi: typeof import('../../src');
  }
}

async function mountPage(page: Page, status: number, mode = 'esm'): Promise<void> {
  await page.goto('/examples/inline.html');
  await page.evaluate(
    async ({ pageDocument, statusCode, runtimeMode }): Promise<void> => {
      window.runtime.destroy();
      const url = '/dist/metriccanvas-runtime.es.js';
      const api: typeof import('../../src') =
        runtimeMode === 'global' ? await MetricCanvas.ready : await import(url);
      window.authApi = api;
      const state = {
        requests: 0,
        handled: 0,
        status: statusCode,
        events: [] as RuntimeEvent[],
        throwHandler: false,
        throwEvent: false,
      };
      window.authState = state;
      window.authGateway = api.createDqeGateway({
        maxConcurrentBatches: 1,
        fetchImpl: async (): Promise<Response> => {
          state.requests++;
          if (state.status !== 200) {
            return new Response(null, { status: state.status });
          }
          return Response.json({
            retCode: 'CBC.0000',
            results: [
              {
                code: 'SUCCESS',
                total_count: 1,
                data: [
                  {
                    审批记录ID: `row-${state.requests}`,
                    商务编号: 'demo',
                    特价审批通过时间: '2025-01-01',
                    区域: 'demo',
                    审批金额: 100,
                    预算金额: 200,
                  },
                ],
              },
            ],
          });
        },
      });
      window.authInput = {
        document: pageDocument,
        dataGateway: window.authGateway,
        onEvent: (event): void => {
          state.events.push(event);
          if (event.type === 'auth-required' && state.throwEvent) {
            throw Error('observer failed');
          }
        },
        onAuthRequired: (): Promise<never> | undefined => {
          state.handled++;
          if (state.throwHandler) {
            return Promise.reject(Error('application failed'));
          }
          return undefined;
        },
      };
      window.runtime = api.mount('#dashboard', window.authInput);
    },
    { pageDocument: document, statusCode: status, runtimeMode: mode },
  );
}

for (const mode of ['esm', 'global']) {
  for (const status of [401, 403, 419]) {
    test(`${mode}: HTTP ${status} terminates once without retry and cannot be revived by update`, async ({
      page,
    }): Promise<void> => {
      await mountPage(page, status, mode);
      await expect.poll((): Promise<number> => page.evaluate((): number => window.authState.handled)).toBe(1);
      expect(await page.evaluate((): number => window.authState.requests)).toBe(1);
      expect(
        await page.evaluate((): AuthRequiredEvent[] =>
          window.authState.events.filter(
            (event): event is AuthRequiredEvent => event.type === 'auth-required',
          ),
        ),
      ).toEqual([{ type: 'auth-required', status }]);
      await expect(page.getByRole('table')).toHaveCount(0);
      await page.evaluate((): void => {
        window.authState.status = 200;
        window.runtime.update({ ...window.authInput, initialSearch: 'changed=1' });
      });
      await page.evaluate(
        (): Promise<unknown> => new Promise((resolve): number => requestAnimationFrame((): number => requestAnimationFrame(resolve))),
      );
      expect(await page.evaluate((): number => window.authState.requests)).toBe(1);
      await page.evaluate((): void => {
        window.runtime.destroy();
        window.runtime = window.authApi.mount('#dashboard', window.authInput);
      });
      await expect(page.getByRole('cell', { name: 'row-2', exact: true })).toBeVisible();
    });
  }
}

test('removing the handler uses existing errors; callback replacement does not refetch', async ({
  page,
}): Promise<void> => {
  await mountPage(page, 200);
  await expect(page.getByRole('cell', { name: 'row-1', exact: true })).toBeVisible();
  await page.evaluate((): void =>
    window.runtime.update({
      ...window.authInput,
      onAuthRequired: (): void => {
        window.authState.handled += 10;
      },
    }),
  );
  await page.evaluate(
    (): Promise<unknown> => new Promise((resolve): number => requestAnimationFrame((): number => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate((): number => window.authState.requests)).toBe(1);
  await page.evaluate((): void => {
    window.authState.status = 403;
    const { onAuthRequired: _removed, ...input } = window.authInput;
    window.runtime.update({
      ...input,
      document: { ...input.document, id: 'dqe-request-timeout-1' },
    });
  });
  await expect
    .poll((): Promise<boolean> =>
      page.evaluate((): boolean =>
        window.authState.events.some(
          (event): boolean => event.type === 'data-error' && event.code === 'DQE_FORBIDDEN',
        ),
      ),
    )
    .toBe(true);
  expect(await page.evaluate((): number => window.authState.handled)).toBe(0);
  await expect(page.getByRole('table')).toHaveCount(1);
  await page.evaluate((): void =>
    window.runtime.update({
      ...window.authInput,
      document: {
        ...window.authInput.document,
        id: 'dqe-request-timeout-2',
      },
      onAuthRequired: (): void => {
        window.authState.handled += 10;
      },
    }),
  );
  await expect.poll((): Promise<number> => page.evaluate((): number => window.authState.handled)).toBe(10);
});

test('queued queries stop and application exceptions do not interrupt termination', async ({
  page,
}): Promise<void> => {
  const errors: string[] = [];
  page.on('pageerror', (error): number => errors.push(error.message));
  await mountPage(page, 200);
  await expect(page.getByRole('table')).toBeVisible();
  await page.evaluate((): void => {
    const source = structuredClone(window.authInput.document);
    const section: { components: Array<Record<string, unknown>> } = source.sections[1];
    const template = section.components[0];
    const sources: Record<string, typeof source.dataSources.records> = source.dataSources;
    for (let index = 0; index < 6; index++) {
      const id = `extra${index}`;
      sources[id] = structuredClone(sources.records);
      sources[id].source.query.body.dsl_list[0].object_type += id;
      const table = structuredClone(template);
      table.id = id;
      table.data = { main: id };
      section.components.push(table);
    }
    window.authState.status = 419;
    window.authState.throwHandler = true;
    window.authState.throwEvent = true;
    window.runtime.update({ ...window.authInput, document: source });
  });
  await expect.poll((): Promise<number> => page.evaluate((): number => window.authState.handled)).toBe(1);
  await page.evaluate(
    (): Promise<unknown> => new Promise((resolve): number => requestAnimationFrame((): number => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate((): number => window.authState.requests)).toBe(2);
  await expect(page.getByRole('table')).toHaveCount(0);
  expect(errors).toEqual([]);
});
