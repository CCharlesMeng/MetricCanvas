import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { supportedVersions, versionPolicy } from '@metriccanvas/page';
import type { MountOptions, RuntimeEvent } from '../../src/types';
import type ExpansionDocFixture from '../../../../pages/capabilities/table/table-hierarchy-and-expansion.json';

type EventType = RuntimeEvent['type'];
type ReadyEvent = Extract<RuntimeEvent, { type: 'ready' }>;

const expansionDoc: typeof ExpansionDocFixture = JSON.parse(
  readFileSync(
    new URL(
      '../../../../pages/capabilities/table/table-hierarchy-and-expansion.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const table = {
  schemaVersion: expansionDoc.schemaVersion,
  id: 'version-error-expand-table',
  layout: expansionDoc.layout,
  dataSources: { 'texp-regions': structuredClone(expansionDoc.dataSources['texp-regions']) },
  sections: [
    structuredClone(expansionDoc.sections.find((s: { id: string }): boolean => s.id === 'regions')),
  ],
};

const supported = supportedVersions();
const [major, minor] = versionPolicy.current.split('.').map(Number);
const futureMajor = `${major + 1}.0`;
const futureMinor = `${major}.${minor + 1}`;

for (const mode of ['classic', 'esm'] as const) {
  test(`${mode} 版本失败关闭、宿主事件分类与更新恢复`, async ({ page }): Promise<void> => {
    await page.goto('/examples/query.html');
    const host = page.locator('[data-metriccanvas-runtime]');
    await expect(host.getByRole('table')).toBeVisible();
    await page.evaluate(
      async ({ runtimeMode, targetVersion }): Promise<void> => {
        window.queryRuntime.destroy();
        window.queryEvents = [];
        window.queryCalls = [];
        // 示例自带首屏快照；移除它以实证恢复后真的执行查询。
        delete window.queryPageDocument.dataSources.sales.source.initial;
        const esmUrl = '/dist/metriccanvas-runtime.es.js';
        const mount: typeof MetricCanvas.mount =
          runtimeMode === 'classic' ? MetricCanvas.mount : (await import(esmUrl)).mount;
        const options: MountOptions = {
          document: {
            ...window.queryPageDocument,
            schemaVersion: targetVersion,
            futureUnsupportedFeature: true,
          },
          dataGateway: {
            async fetchData(): Promise<{ rows: never[] }> {
              window.queryCalls.push({});
              return { rows: [] };
            },
          },
          onEvent: (event): number => window.queryEvents.push(event),
        };
        window.missingRuntime = mount('#dashboard', options);
      },
      { runtimeMode: mode, targetVersion: futureMajor },
    );
    await expect(host.getByRole('heading', { name: '引擎不支持页面协议版本' })).toBeVisible();
    expect(
      await page.evaluate((): { events: Window['queryEvents']; calls: Window['queryCalls'] } => ({
        events: window.queryEvents,
        calls: window.queryCalls,
      })),
    ).toMatchObject({
      calls: [],
      events: [
        {
          type: 'version-error',
          requiredSchemaVersion: futureMajor,
          currentSchemaVersion: versionPolicy.current,
          supportedSchemaVersions: supported,
        },
      ],
    });
    await expect(host.getByRole('table')).toHaveCount(0);

    // Recover the example's declared version, every compatible 5.x input,
    // the current protocol, and mismatched versions whose actual properties are all supported.
    const originalVersion = await page.evaluate(
      (): string => window.queryPageDocument.schemaVersion,
    );
    for (const schemaVersion of new Set([
      originalVersion,
      '5.0',
      '5.1',
      '5.2',
      '5.3',
      '5.4',
      versionPolicy.current,
      futureMinor,
      futureMajor,
      `${major - 2}.4`,
    ])) {
      await page.evaluate((version): void => {
        window.queryEvents = [];
        window.queryCalls = [];
        window.missingRuntime.update({
          document: { ...window.queryPageDocument, schemaVersion: version },
          dataGateway: {
            async fetchData(): Promise<{
              rows: Array<{ region: string; gmv: number }>;
              totalCount: number;
            }> {
              window.queryCalls.push({});
              return { rows: [{ region: `恢复查询 ${version}`, gmv: 42 }], totalCount: 1 };
            },
          },
        });
      }, schemaVersion);
      await expect(host.getByRole('table')).toBeVisible();
      await expect(host.getByText(`恢复查询 ${schemaVersion}`, { exact: true })).toBeVisible();
      expect(await page.evaluate((): number => window.queryCalls.length)).toBeGreaterThan(0);
      expect(
        await page.evaluate((): boolean =>
          window.queryEvents.some((event): event is ReadyEvent => event.type === 'ready'),
        ),
      ).toBe(true);
    }

    for (const schemaVersion of [futureMinor, `${major - 2}.4`]) {
      await page.evaluate((version): void => {
        window.queryEvents = [];
        window.queryCalls = [];
        window.missingRuntime.update({
          document: {
            ...window.queryPageDocument,
            schemaVersion: version,
            futureUnsupportedFeature: true,
          },
          dataGateway: {
            async fetchData(): Promise<{ rows: never[] }> {
              window.queryCalls.push({});
              return { rows: [] };
            },
          },
        });
      }, schemaVersion);
      await expect(
        host.getByText(`页面需要协议版本 ${schemaVersion}`, { exact: false }),
      ).toBeVisible();
      expect(await page.evaluate((): Window['queryCalls'] => window.queryCalls)).toEqual([]);
      expect(
        await page.evaluate((): EventType[] =>
          window.queryEvents.map((event): EventType => event.type),
        ),
      ).toEqual(['version-error']);
      await expect(host.getByRole('table')).toHaveCount(0);
    }

    await page.evaluate(
      (document): void => {
        window.queryEvents = [];
        window.missingRuntime.update({ document });
      },
      { ...table, schemaVersion: '6.136' },
    );
    await expect(host.getByRole('button', { name: '放大表格' })).toBeVisible();
    expect(
      await page.evaluate((): EventType[] =>
        window.queryEvents.map((event): EventType => event.type),
      ),
    ).toEqual(['ready']);

    await page.evaluate((): void => {
      window.queryEvents = [];
      window.missingRuntime.update({
        document: { ...window.queryPageDocument, schemaVersion: 'bad' },
      });
    });
    await expect(host.getByRole('heading', { name: '页面文档未通过校验' })).toBeVisible();
    expect(
      await page.evaluate((): EventType[] =>
        window.queryEvents.map((event): EventType => event.type),
      ),
    ).toEqual(['invalid']);
  });
}
