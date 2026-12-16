import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(appRoot, '../..');
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--debug')) {
  throw Error('Usage: node pack-workbench-embed.mjs [--debug]');
}
const debug = args[0] === '--debug';
const profile = debug ? 'debug' : 'production';
const dist = resolve(appRoot, debug ? 'dist/workbench-embed-debug' : 'dist/workbench-embed');
const version = process.env.METRICCANVAS_PLATFORM_VERSION || '1.0.0-rc.1';
if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) {
  throw Error('Invalid platform release version');
}

const hash = (data) => createHash('sha256').update(data).digest('hex');
const walk = (directory) =>
  readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = resolve(directory, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });

const contractSource = readFileSync(resolve(appRoot, 'src/lib/integration/contract.ts'), 'utf8');
const dts =
  contractSource +
  '\nexport declare function mountWorkbench<TrustedAuthoring = never>(\n' +
  '  target: string | HTMLElement,\n' +
  '  options: WorkbenchEmbedOptions<TrustedAuthoring>\n' +
  '): Promise<WorkbenchEmbedHandle>;\n';

const globalLoader = `(() => {
  const existing = window.MetricCanvasWorkbench;
  if (existing && existing.ready) return;
  const resolveBaseUrl = () => {
    if (document.currentScript && document.currentScript.src) return document.currentScript.src;
    if (typeof window.__METRICCANVAS_WORKBENCH_BASE_URL__ === 'string' && window.__METRICCANVAS_WORKBENCH_BASE_URL__) {
      return window.__METRICCANVAS_WORKBENCH_BASE_URL__;
    }
    const scripts = document.querySelectorAll('script[src]');
    for (let i = scripts.length - 1; i >= 0; i -= 1) {
      const src = scripts[i].getAttribute('src') || scripts[i].src;
      if (src && /metriccanvas-workbench\\.global\\.js(?:[?#]|$)/.test(src)) return scripts[i].src || src;
    }
    return window.location.href;
  };
  const esUrl = new URL('./metriccanvas-workbench.es.js', resolveBaseUrl()).href;
  const api = {};
  api.ready = import(esUrl).then((mod) => {
    Object.assign(api, mod);
    return api;
  });
  window.MetricCanvasWorkbench = api;
})();\n`;

writeFileSync(resolve(dist, 'package.json'), '{"type":"module"}\n');
writeFileSync(resolve(dist, 'index.d.ts'), dts);
writeFileSync(resolve(dist, 'metriccanvas-workbench.global.js'), globalLoader);

const artifacts = walk(dist).filter((path) => path !== resolve(dist, 'release.json'));
const maps = artifacts.filter((path) => path.endsWith('.map'));
if (!debug && maps.length) {
  throw Error('生产目录不能包含 source map。');
}
if (debug) {
  const entryPath = resolve(dist, 'metriccanvas-workbench.es.js');
  const scriptText = readFileSync(entryPath, 'utf8');
  if (!scriptText.includes('//# sourceMappingURL=metriccanvas-workbench.es.js.map')) {
    throw Error('调试入口缺少 source map 引用。');
  }
  for (const mapPath of maps) {
    const contents = readFileSync(mapPath, 'utf8');
    if (contents.includes(root) || contents.includes('/Users/') || contents.includes('/home/')) {
      throw Error('源码映射包含构建机绝对路径。');
    }
  }
}

const jsContents = artifacts
  .filter((path) => path.endsWith('.js'))
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n')
  .replace(/^\s*\/\/#(?:end)?region[^\n]*$/gm, '');

for (const forbidden of [
  'local-dev',
  'developer-1',
  '__fixtures/',
  'currentLoginUser',
  'node_modules/',
  'process.env.NODE_ENV',
  root,
]) {
  if (jsContents.includes(forbidden)) {
    throw Error(`产物包含禁止内容: ${forbidden}`);
  }
}

const tracked = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
  {
    cwd: root,
    encoding: 'utf8',
  },
)
  .split('\0')
  .filter(Boolean);
const sourceFiles = [...new Set(tracked)]
  .filter((path) =>
    /^(?:apps\/platform\/(?:src|scripts)\/|packages\/(?:page|engine|metric-canvas|application-runtime|ui|data-execution)\/|apps\/platform\/(?:package.json|vite.config.ts|svelte.config.js|index.html)|pnpm-lock.yaml|package.json)/.test(
      path,
    ),
  )
  .sort();
const sourceHash = createHash('sha256');
for (const path of sourceFiles) {
  try {
    if (statSync(resolve(root, path)).isFile()) {
      sourceHash.update(`${path}\0`);
      sourceHash.update(readFileSync(resolve(root, path)));
      sourceHash.update('\0');
    }
  } catch {
    /* Git can list paths deleted from a dirty worktree. */
  }
}

const manifest = {
  version,
  profile,
  artifactKind: 'workbench-embed',
  baseCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sourceDirty: !!execFileSync('git', ['status', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  }).trim(),
  sourceTreeSha256: sourceHash.digest('hex'),
  esEntry: 'metriccanvas-workbench.es.js',
  globalEntry: 'metriccanvas-workbench.global.js',
  stylesheet: 'metriccanvas-workbench.css',
  types: 'index.d.ts',
  files: Object.fromEntries(
    artifacts.map((path) => [relative(dist, path).split('\\').join('/'), hash(readFileSync(path))]),
  ),
};

writeFileSync(resolve(dist, 'release.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const archive = resolve(
  appRoot,
  `dist/metriccanvas-workbench-${version}${debug ? '-debug' : ''}.tar.gz`,
);
execFileSync('tar', ['-czf', archive, '-C', dist, '.']);
const sha256 = hash(readFileSync(archive));
writeFileSync(`${archive}.sha256`, `${sha256}  ${relative(resolve(appRoot, 'dist'), archive)}\n`);
console.log(
  JSON.stringify(
    {
      profile,
      archive,
      sha256,
      sourceTreeSha256: manifest.sourceTreeSha256,
      files: artifacts.length,
    },
    null,
    2,
  ),
);
