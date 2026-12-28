import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import basicSsl from '@vitejs/plugin-basic-ssl';
import {
  defineConfig,
  type BuildOptions,
  type Plugin,
  type ServerOptions,
  type UserConfig,
} from 'vite';
import {
  createCloudIocDevProxy,
  createDqeDevProxy,
  readCloudIocDevConfig,
} from '../../tools/dev-server';

const appRoot = dirname(fileURLToPath(import.meta.url));
function htmlEntry(): Plugin {
  return {
    name: 'platform-html-entry',
    generateBundle(): void {
      this.emitFile({
        type: 'asset',
        fileName: 'index.html',
        source: [
          '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
          '<link rel="stylesheet" href="./assets/platform.css"></head>',
          '<body><div data-metriccanvas-root style="height:100%"></div>',
          '<script src="./assets/platform.umd.js"></script></body></html>',
        ].join(''),
      });
    },
  };
}

/** Normal Platform entry with persistent local assets; no fixture UI or alternate app root. */
function developmentServer(
  localPreview: boolean,
  cloudIoc: ReturnType<typeof readCloudIocDevConfig>,
): ServerOptions {
  const proxy = createDqeDevProxy();
  if (localPreview) {
    proxy['/rest/cdi/cdinl2databuilderservice/v1/user-page-metadata'] = {
      target: 'http://127.0.0.1:8080',
      changeOrigin: true,
    };
  } else {
    delete proxy['/rest/cdi/cdinl2databuilderservice/v1/dsl/execute'];
    proxy['/rest/cdi/cdinl2databuilderservice/'] = {
      ...(cloudIoc
        ? createCloudIocDevProxy(cloudIoc)
        : { target: 'https://ioc.cloudbu.huawei.com', changeOrigin: true }),
      secure: false,
      configure(proxyServer): void {
        proxyServer.on('proxyReq', (proxyReq): void => {
          console.info('[platform proxy]', proxyReq.method, proxyReq.path.split('?')[0], {
            cftk: proxyReq.hasHeader('cftk'),
            cookie: proxyReq.hasHeader('cookie'),
          });
        });
      },
    };
  }
  return { host: 'localhost', port: localPreview ? 5175 : 5174, strictPort: true, proxy };
}

function resolveBuildConfig(mode: string): BuildOptions {
  const microDebug = mode === 'microfrontend-debug';
  if (mode === 'microfrontend' || microDebug) {
    return {
      outDir: microDebug ? 'dist/microfrontend-debug' : 'dist/microfrontend',
      target: 'es2022',
      ...(microDebug ? { minify: false, cssMinify: false, sourcemap: true } : {}),
      lib: {
        entry: 'src/microfrontend/entry.ts',
        name: 'MetricCanvasPlatform',
        formats: ['umd' as const],
        fileName: (): string => 'assets/platform.umd.js',
        cssFileName: 'assets/platform',
      },
    };
  }
  const embedDebug = mode === 'workbench-embed-debug';
  if (mode === 'workbench-embed' || embedDebug) {
    return {
      outDir: embedDebug ? 'dist/workbench-embed-debug' : 'dist/workbench-embed',
      target: 'es2022',
      cssCodeSplit: false,
      ...(embedDebug ? { minify: false, cssMinify: false, sourcemap: true } : {}),
      lib: {
        entry: 'src/embed/entry.ts',
        name: 'MetricCanvasWorkbench',
        formats: ['es' as const],
        fileName: (): string => 'metriccanvas-workbench.es.js',
        cssFileName: 'metriccanvas-workbench',
      },
    };
  }
  return { outDir: 'build', target: 'es2022' };
}

interface LocalDevServerContext {
  appRoot: string;
  mode: string;
  localPreview: boolean;
  micro: boolean;
  embed: boolean;
  cloudIoc: ReturnType<typeof readCloudIocDevConfig>;
  proxy: NonNullable<ServerOptions['proxy']>;
}

interface LocalDevServerOverride {
  server?: ServerOptions;
  disableBasicSsl?: boolean;
}

type LocalDevServerResolver = (
  context: LocalDevServerContext,
) => LocalDevServerOverride | null | undefined | Promise<LocalDevServerOverride | null | undefined>;

async function loadLocalDevServerOverride(
  context: LocalDevServerContext,
): Promise<LocalDevServerOverride | null> {
  if (process.env.METRICCANVAS_IGNORE_LOCAL_VITE === '1') {
    return null;
  }
  const localConfigPath = resolve(context.appRoot, 'vite.local.mjs');
  if (!existsSync(localConfigPath)) {
    return null;
  }
  const localModule = (await import(pathToFileURL(localConfigPath).href)) as {
    resolveLocalDevServer?: LocalDevServerResolver;
  };
  if (typeof localModule.resolveLocalDevServer !== 'function') {
    return null;
  }
  return (await localModule.resolveLocalDevServer(context)) ?? null;
}

function resolveModeFlags(config: { command: string; mode: string }): {
  mode: string;
  micro: boolean;
  embed: boolean;
  debug: boolean;
  libraryBuild: boolean;
  localPreview: boolean;
} {
  const { mode } = config;
  const micro = mode === 'microfrontend' || mode === 'microfrontend-debug';
  const embed = mode === 'workbench-embed' || mode === 'workbench-embed-debug';
  const debug = mode === 'microfrontend-debug' || mode === 'workbench-embed-debug';
  const libraryBuild = micro || embed;
  const localPreview = config.command === 'serve' && mode === 'local-preview';
  return { mode, micro, embed, debug, libraryBuild, localPreview };
}

function resolvePlugins(
  micro: boolean,
  embed: boolean,
  localPreview: boolean,
  disableBasicSsl: boolean,
): (Plugin | Plugin[])[] {
  if (micro) {
    return [svelte(), htmlEntry()];
  }
  const sslPlugins = localPreview || embed || disableBasicSsl ? [] : [basicSsl()];
  return [svelte(), ...sslPlugins];
}

export default defineConfig(async (config): Promise<UserConfig> => {
  const { mode, micro, embed, debug, libraryBuild, localPreview } = resolveModeFlags(config);
  const cloudIoc = localPreview ? undefined : readCloudIocDevConfig(config, appRoot, 'platform');
  const defaultServer = developmentServer(localPreview, cloudIoc);
  const localOverride = await loadLocalDevServerOverride({
    appRoot,
    mode,
    localPreview,
    micro,
    embed,
    cloudIoc,
    proxy: defaultServer.proxy ?? {},
  });
  const plugins = resolvePlugins(
    micro,
    embed,
    localPreview,
    Boolean(localOverride?.disableBasicSsl),
  );
  const envBasePath = process.env.METRICCANVAS_BASE_PATH ?? '';
  const defaultBase = envBasePath.length > 0 ? envBasePath : '/';
  return {
    // Library mode intentionally leaves NODE_ENV untouched unless explicitly defined.
    define: libraryBuild
      ? {
          'process.env.NODE_ENV': JSON.stringify('production'),
          'import.meta.env.VITE_METRICCANVAS_DEBUG_WARNINGS': JSON.stringify(String(debug)),
        }
      : {},
    plugins,
    resolve: {
      alias: {
        $lib: resolve(appRoot, 'src/lib'),
        $pages: resolve(appRoot, '../../pages'),
        $fixtures: resolve(appRoot, '../../docs/examples'),
      },
    },
    base: libraryBuild ? './' : defaultBase,
    build: resolveBuildConfig(mode),
    server: localOverride?.server ?? defaultServer,
  };
});
