import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { Component } from 'svelte';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { expect, it } from 'vitest';
import type { NamedDataSlots } from '../src/shared/component-data';
import { alignTableRows, alignedCellLoading } from '../src/components/table/model/rows';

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
        setup(plugin) {
          plugin.onLoad({ filter: /\.svelte$/ }, (args) => ({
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
  const code = bundled.outputFiles[0]!.text.replace(
    /(['"])(svelte(?:\/[^'"]+)?)\1/g,
    (_match, _quote, specifier: string) => JSON.stringify(pathToFileURL(require.resolve(specifier)).href),
  );
  const mod = (await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`
  )) as { default: Component<Record<string, unknown>> };
  return mod.default;
}

it('distinguishes pending fields from zero, confirmed missing values and failed supplements', () => {
  const data: NamedDataSlots = {
    main: { fields: {}, sourceStatus: 'loading', progress: { pendingFields: ['pending'] },
      snapshot: { status: 'ready', rows: [{ id: 'A', value: 0, missing: null, pending: null }] } },
    extra: { fields: {}, sourceStatus: 'loading', snapshot: { status: 'ready', rows: [] } }
  };
  const row = alignTableRows(data, 'id')[0]!;
  expect(alignedCellLoading('value', data, row)).toBe(false);
  expect(alignedCellLoading('missing', data, row)).toBe(false);
  expect(alignedCellLoading('pending', data, row)).toBe(true);
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(true);
  data.extra!.sourceStatus = 'error';
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(false);
  data.extra!.sourceStatus = 'ready';
  expect(alignedCellLoading({ data: 'extra', field: 'amount' }, data, row)).toBe(false);
});

it('keeps ready hyperlink cells active in tbody while other columns are pending or failed', async () => {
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
      linkHref: (row: Record<string, unknown>) => `/pages/detail?id=${String(row.id ?? '')}`,
    },
  });

  expect(partialLoading.body).not.toMatch(/<tbody[^>]*\binert\b/);
  expect(partialLoading.body).toContain('href="/pages/detail?id=P1"');
  expect(partialLoading.body).toMatch(/<a[^>]*href="\/pages\/detail\?id=P1"[^>]*aria-disabled="false"/);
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
      linkHref: (row: Record<string, unknown>) => `/pages/detail?id=${String(row.id ?? '')}`,
    },
  });
  expect(partialError.body).not.toMatch(/<tbody[^>]*\binert\b/);
  expect(partialError.body).toMatch(/<a[^>]*href="\/pages\/detail\?id=P2"[^>]*aria-disabled="false"/);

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
