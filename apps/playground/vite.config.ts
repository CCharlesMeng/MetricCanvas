import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sveltekit } from '@sveltejs/kit/vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig, type Plugin, type UserConfig } from 'vite';
import { candidateHttpPreview } from './fixtures/full-query-candidate-http';
import {
  CLOUDIOC_DEV_DOMAIN,
  createCloudIocDevProxy,
  createDqeDevProxy,
  readCloudIocDevConfig,
} from '../../tools/dev-server';

const pagesDir = fileURLToPath(new URL('../../pages', import.meta.url));
const governedDir = fileURLToPath(new URL('../../tools/authoring-governance', import.meta.url));
const watchedDirectories = [
  pagesDir,
  resolve(governedDir, 'dashboard/examples'),
  resolve(governedDir, 'report/examples'),
];
const appRoot = fileURLToPath(new URL('.', import.meta.url));
const dqePath = '/rest/cdi/cdinl2databuilderservice/v1/dsl/execute';

/**
 * 页面资产目录在 Vite root 之外，watcher 默认只盯已加载过的 JSON。
 * 显式监听目录并整页刷新，使页面增删和内容修改都能立即反映。
 */
function watchPageAssets(directories: string[]): Plugin {
  return {
    name: 'metriccanvas:watch-page-assets',
    apply: 'serve',
    configureServer(server): void {
      for (const directory of directories) {
        server.watcher.add(directory);
      }
      const reloadOnPageChange = (file: string): void => {
        if (!file.endsWith('.json')) {
          return;
        }
        if (!directories.some((directory): boolean => file.startsWith(directory))) {
          return;
        }
        server.hot.send({ type: 'full-reload' });
      };
      server.watcher.on('add', reloadOnPageChange);
      server.watcher.on('change', reloadOnPageChange);
      server.watcher.on('unlink', reloadOnPageChange);
    },
  };
}

export default defineConfig((config): UserConfig => {
  const cloudIoc = readCloudIocDevConfig(config, appRoot, 'playground');
  const proxy = createDqeDevProxy();
  if (cloudIoc) {
    proxy[dqePath] = createCloudIocDevProxy(cloudIoc);
  }
  return {
    ...(cloudIoc
      ? { define: { 'import.meta.env.PLAYGROUND_CLOUDIOC_CFTK': JSON.stringify(cloudIoc.cftk) } }
      : {}),
    plugins: [
      candidateHttpPreview(),
      sveltekit(),
      watchPageAssets(watchedDirectories),
      ...(cloudIoc ? [basicSsl({ domains: [CLOUDIOC_DEV_DOMAIN] })] : []),
    ],
    resolve: {
      alias: {
        // 页面资产目录固定别名,避免源码内的多级相对路径
        $pages: pagesDir,
        $governed: governedDir,
      },
    },
    server: {
      host: cloudIoc ? CLOUDIOC_DEV_DOMAIN : '0.0.0.0',
      port: cloudIoc ? 443 : 5173,
      strictPort: true,
      proxy,
      // 页面文档与 workspace 包在仓库根,允许 dev server 越出应用目录读取
      fs: { allow: ['../..'] },
    },
    preview: {
      host: '127.0.0.1',
      port: 5183,
      strictPort: true,
      proxy,
    },
  };
});
