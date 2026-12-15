import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const appRoot = dirname(fileURLToPath(new URL('../package.json', import.meta.url)));
const repositoryRoot = join(appRoot, '../..');

describe('纯前端静态平台边界', (): void => {
  it('不包含 SvelteKit 服务端入口或服务端页面资产依赖', (): void => {
    const forbiddenEntries = walk(join(appRoot, 'src'))
      .map((file): string => relative(appRoot, file))
      .filter(
        (file): boolean =>
          file.endsWith('+server.ts') ||
          file.endsWith('+page.server.ts') ||
          file.endsWith('+layout.server.ts') ||
          file.endsWith('hooks.server.ts') ||
          file.includes('/lib/server/'),
      );
    expect(forbiddenEntries).toEqual([]);

    const manifest = JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const declared = { ...manifest.dependencies, ...manifest.devDependencies };
    for (const dependency of [
      '@sveltejs/adapter-node',
      '@metriccanvas/page-assets-java',
      '@metriccanvas/page-lifecycle',
      '@metriccanvas/persistence-postgres',
    ]) {
      expect(declared).not.toHaveProperty(dependency);
    }
  });

  it('独立入口与 HTML 微前端有各自静态产物', (): void => {
    const manifest: { scripts: Record<string, string>; devDependencies: Record<string, string> } =
      JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8'));
    expect(manifest.scripts['build:microfrontend']).toBe('vite build --mode microfrontend');
    expect(manifest.devDependencies).not.toHaveProperty('@sveltejs/kit');
    expect(existsSync(join(appRoot, 'index.html'))).toBe(true);
  });

  it('主线不再携带旧页面服务端与离线启动器', (): void => {
    for (const relativePath of [
      'packages/server/page-assets-java/package.json',
      'packages/server/page-lifecycle/package.json',
      'packages/server/persistence-postgres/package.json',
      'tools/dev-cli/package.json',
      'compose.yaml',
    ]) {
      expect(existsSync(join(repositoryRoot, relativePath))).toBe(false);
    }

    const workspace = readFileSync(join(repositoryRoot, 'pnpm-workspace.yaml'), 'utf8');
    expect(workspace).not.toContain('packages/server');

    const rootManifest = JSON.parse(readFileSync(join(repositoryRoot, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    expect(rootManifest.scripts?.['db:up']).toBeUndefined();
    expect(rootManifest.scripts?.['db:down']).toBeUndefined();
    expect(rootManifest.scripts?.['dev:offline']).toBeUndefined();
  });
});

function walk(directory: string): string[] {
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory).flatMap((entry): string[] => {
    const path = join(directory, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}
