import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import type { Component } from 'svelte';
import { compile } from 'svelte/compiler';

const require = createRequire(import.meta.url);
const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

/** Keep Svelte's server runtime external so render and context use one instance. */
export async function loadServerModule<T>(
  entry: { source: string } | { component: string },
  inlineSvg = false,
): Promise<T> {
  const bundled = await build({
    ...('component' in entry
      ? { entryPoints: [fileURLToPath(new URL(entry.component, import.meta.url))] }
      : { stdin: { resolveDir: srcDir, contents: entry.source } }),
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
          if (inlineSvg) {
            plugin.onResolve(
              { filter: /\.svg\?inline$/ },
              (args): { path: string; namespace: string } => ({
                path: args.path,
                namespace: 'svg-inline',
              }),
            );
            plugin.onLoad(
              { filter: /.*/, namespace: 'svg-inline' },
              (): { contents: string; loader: 'js' } => ({
                contents: 'export default "data:image/svg+xml,";',
                loader: 'js',
              }),
            );
          }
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
    /(?<quote>['"])(?<specifier>svelte(?:\/[^'"]+)?)\k<quote>/g,
    (_match, _quote: string, specifier: string): string =>
      JSON.stringify(pathToFileURL(require.resolve(specifier)).href),
  );
  return (await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)) as T;
}

export async function loadServerComponent(
  relativeEntry: string,
  inlineSvg = false,
): Promise<Component<Record<string, unknown>>> {
  const module = await loadServerModule<{ default: Component<Record<string, unknown>> }>(
    { source: `export { default } from '${relativeEntry}';` },
    inlineSvg,
  );
  return module.default;
}
