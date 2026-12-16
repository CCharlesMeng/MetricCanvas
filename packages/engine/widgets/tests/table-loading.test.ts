import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, type OnLoadResult } from 'esbuild';
import type { Component } from 'svelte';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import type { Condition, TableColumn, TableProps } from '@metriccanvas/page/internal';
import { gateTableCellProgress } from '../src/components/table/model/progress-interaction';
import type { NamedDataSlots } from '../src/shared/component-data';
import { alignTableRows, alignedCellLoading } from '../src/components/table/model/rows';
import { requiredFixture } from '../../runtime/tests/required-fixture';

async function loadTableComponent(): Promise<Component<Record<string, unknown>>> {
  const entry = {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `export { default } from './components/table/Table.svelte';`,
  };
  const require = createRequire(import.meta.url);
  const bundled = await build({
    stdin: entry,
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    conditions: ['svelte'],
    external: ['svelte', 'svelte/*'],
    plugins: [
      {
        name: 'svelte-server',
        setup(plugin): void {
          plugin.onLoad({ filter: /\.svelte$/ }, (args): OnLoadResult => ({
            contents: compile(readFileSync(args.path, 'utf8'), {
              generate: 'server',
              filename: args.path,
            }).js.code,
            loader: 'js',
          }));
        },
      },
    ],
  });
  const code = bundled.outputFiles[0].text.replace(
    /(['"])(svelte(?:\/[^'"]+)?)\1/g,
    (_match, _quote: string, specifier: string): string =>
      JSON.stringify(pathToFileURL(require.resolve(specifier)).href),
  );
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`,
  )) as { default: Component<Record<string, unknown>> };
  return mod.default;
}

it('distinguishes pending fields from zero, confirmed missing values and failed supplements', (): void => {
  const data: NamedDataSlots = {
    main: {
      fields: {},
      sourceStatus: 'loading',
      progress: { pendingFields: ['pending'] },
      snapshot: { status: 'ready', rows: [{ id: 'A', value: 0, missing: null, pending: null }] },
    },
    extra: { fields: {}, sourceStatus: 'loading', snapshot: { status: 'ready', rows: [] } },
  };
  const row = alignTableRows(data, 'id')[0];
  expect(alignedCellLoading('value', data, row)).toBe(false);
  expect(alignedCellLoading('missing', data, row)).toBe(false);
  expect(alignedCellLoading('pending', data, row)).toBe(true);
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(true);
  requiredFixture(data.extra, 'extra source').sourceStatus = 'error';
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(false);
  requiredFixture(data.extra, 'extra source').sourceStatus = 'ready';
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(false);
});

it('keeps ready hyperlink cells active in tbody while other columns are pending or failed', async (): Promise<void> => {
  const Table = await loadTableComponent();
  const baseProps = {
    rowKey: 'id',
    columns: [
      {
        field: 'name',
        title: '名称',
        link: true,
        navigate: { href: '/pages/detail', query: { id: { source: 'row', field: 'id' } } },
      },
      { field: 'pendingCol', title: '待补列' },
      { field: 'id', title: '筛选列', selection: { writes: { item: { field: 'id' } } } },
    ],
  };
  const partialLoading = render(Table, {
    props: {
      data: {
        main: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            name: { type: 'string', role: 'dimension' },
            pendingCol: { type: 'number', role: 'measure' },
          },
          sourceStatus: 'loading',
          progress: { pendingFields: ['pendingCol'] },
          snapshot: { status: 'ready', rows: [{ id: 'P1', name: '项目1', pendingCol: null }] },
        },
      },
      props: baseProps,
      view: { pageIndex: 0, sort: [], headerFilters: {} },
      linkHref: (row: Record<string, unknown>): string => `/pages/detail?id=${String(row.id ?? '')}`,
    },
  });

  expect(partialLoading.body).not.toMatch(/<tbody[^>]*\binert\b/);
  expect(partialLoading.body).toContain('href="/pages/detail?id=P1"');
  expect(partialLoading.body).toMatch(
    /<a[^>]*href="\/pages\/detail\?id=P1"[^>]*aria-disabled="false"/,
  );
  expect(partialLoading.body).toMatch(/<button[^>]*class="selectable-cell[^"]*"[^>]*disabled/);

  const partialError = render(Table, {
    props: {
      data: {
        main: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            name: { type: 'string', role: 'dimension' },
            pendingCol: { type: 'number', role: 'measure' },
          },
          sourceStatus: 'error',
          progress: { pendingFields: ['pendingCol'] },
          snapshot: { status: 'ready', rows: [{ id: 'P2', name: '项目2', pendingCol: null }] },
        },
      },
      props: baseProps,
      view: { pageIndex: 0, sort: [], headerFilters: {} },
      linkHref: (row: Record<string, unknown>): string => `/pages/detail?id=${String(row.id ?? '')}`,
    },
  });
  expect(partialError.body).not.toMatch(/<tbody[^>]*\binert\b/);
  expect(partialError.body).toMatch(
    /<a[^>]*href="\/pages\/detail\?id=P2"[^>]*aria-disabled="false"/,
  );

  const fullLoading = render(Table, {
    props: {
      data: {
        main: {
          fields: {
            id: { type: 'string', role: 'dimension' },
            name: { type: 'string', role: 'dimension' },
            pendingCol: { type: 'number', role: 'measure' },
          },
          sourceStatus: 'loading',
          snapshot: { status: 'ready', rows: [] },
        },
      },
      props: baseProps,
      view: { pageIndex: 0, sort: [], headerFilters: {} },
    },
  });
  expect(fullLoading.body).toMatch(/<tbody[^>]*\binert\b/);
});

describe('渐进补列期间的单元格交互', (): void => {
  const open = { eligible: true, enabled: true };
  const disabled = { eligible: true, enabled: false };
  const hidden = { eligible: false, enabled: false };
  const loading = { incomplete: true, loading: true, pendingFields: ['balance'] };
  const row = { name: '甲', balance: null };
  const pending: Condition = {
    all: [{ permission: 'read' }, { not: { row: 'balance', op: 'isNull' } }],
  };
  const column: TableColumn = { field: 'name', title: '名称', link: true };
  const navigate = { href: '/pages/detail' };

  it('可见条件未齐时隐藏链接，启用条件未齐时只禁用，已收到的零值不算缺失', (): void => {
    const visible = { ...column, navigate: { ...navigate, visibleWhen: pending } };
    const enabled = { ...column, navigate: { ...navigate, enabledWhen: pending } };
    expect(gateTableCellProgress(open, visible, undefined, row, loading)).toEqual(hidden);
    expect(gateTableCellProgress(open, enabled, undefined, row, loading)).toEqual(disabled);
    expect(
      gateTableCellProgress(open, visible, undefined, { ...row, balance: 0 }, loading),
    ).toEqual(open);
    expect(
      gateTableCellProgress(disabled, visible, undefined, { ...row, balance: 0 }, loading),
    ).toEqual(disabled);
    expect(
      gateTableCellProgress(open, visible, undefined, row, { ...loading, loading: false }),
    ).toEqual(hidden);
  });

  it('组件动作分别检查自身和目标条件，已有一个可用导航时仍允许交互', (): void => {
    const actions: TableProps['actions'] = [
      { on: 'click', writeFilter: 'item', field: 'name' },
      { on: 'click', visibleWhen: pending, navigate },
    ];
    expect(gateTableCellProgress(open, column, actions, row, loading)).toEqual(hidden);
    actions.push({ on: 'click', navigate: { ...navigate, enabledWhen: pending } });
    expect(gateTableCellProgress(open, column, actions, row, loading)).toEqual(disabled);
    actions.push({ on: 'click', navigate });
    expect(gateTableCellProgress(open, column, actions, row, loading)).toEqual(open);
    expect(gateTableCellProgress(hidden, column, actions, row, loading)).toEqual(hidden);
  });

  it('列级选择优先于组件导航，补齐之前不开放选择', (): void => {
    const selection = { writes: { item: { field: 'name' } } };
    const selectable = { field: 'name', title: '名称', selection };
    const actions: TableProps['actions'] = [{ on: 'click', navigate }];
    expect(gateTableCellProgress(open, selectable, actions, row, loading)).toEqual(disabled);
    expect(gateTableCellProgress(open, column, undefined, row, loading)).toEqual(disabled);
    const complete = { incomplete: false, loading: false };
    expect(gateTableCellProgress(open, selectable, actions, row, complete)).toEqual(open);
    expect(gateTableCellProgress(disabled, selectable, actions, row, complete)).toEqual(disabled);
  });
});
