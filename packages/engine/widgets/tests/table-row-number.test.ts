import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { compile } from 'svelte/compiler';
import { build } from 'esbuild';
import { render } from 'svelte/server';
import type { Component } from 'svelte';

it('static export numbers the expanded row set from one regardless of the captured page', async (): Promise<void> => {
  const entry = {
    resolveDir: fileURLToPath(new URL('../src/', import.meta.url)),
    contents: `export { default } from './components/table/Table.svelte';
               export { STATIC_EXPORT_CONTEXT } from './shared/contexts/widget-contexts';`,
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
          plugin.onLoad({ filter: /\.svelte$/ }, (args): { contents: string; loader: 'js' } => ({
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
  const { default: Table, STATIC_EXPORT_CONTEXT } = (await import(
    `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`,
  )) as { default: Component<typeof props>; STATIC_EXPORT_CONTEXT: symbol };
  const props = {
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
  const interactive = render(Table, { props });
  expect(interactive.body).toMatch(/data-row-number[^>]*>21<\/td>/);
  expect(interactive.body).toContain('role="tooltip"');
  expect(interactive.body).not.toContain('更多');
  const exported = render(Table, { props, context: new Map([[STATIC_EXPORT_CONTEXT, true]]) });
  expect(exported.body).toMatch(/data-row-number[^>]*>1<\/td>/);
  expect(exported.body).toMatch(/data-row-number[^>]*>2<\/td>/);
  expect(exported.body).toContain('审批意见'.repeat(40));
  expect(exported.body).not.toContain('role="tooltip"');
  expect(exported.body).not.toMatch(/data-row-number[^>]*>21<\/td>/);
});
