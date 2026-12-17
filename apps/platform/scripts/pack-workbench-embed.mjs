import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { artifactFiles, hash, platformPackInputs, platformSourceIdentity } from './pack-inputs.mjs';

const { appRoot, root, debug, profile, dist, version } = platformPackInputs('workbench-embed');

const contractSource = readFileSync(resolve(appRoot, 'src/lib/integration/contract.ts'), 'utf8');
const dts = `${contractSource}
export declare function mountWorkbench<TrustedAuthoring = never>(
  target: string | HTMLElement,
  options: WorkbenchEmbedOptions<TrustedAuthoring>
): Promise<WorkbenchEmbedHandle>;
`;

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

const artifacts = artifactFiles(dist).filter((path) => path !== resolve(dist, 'release.json'));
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

const manifest = {
  version,
  profile,
  artifactKind: 'workbench-embed',
  ...platformSourceIdentity(root),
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
process.stdout.write(
  `${JSON.stringify(
    {
      profile,
      archive,
      sha256,
      sourceTreeSha256: manifest.sourceTreeSha256,
      files: artifacts.length,
    },
    null,
    2,
  )}\n`,
);
