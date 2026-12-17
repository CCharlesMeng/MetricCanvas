import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { artifactFiles, hash, platformPackInputs, platformSourceIdentity } from './pack-inputs.mjs';

const { appRoot, root, debug, profile, dist, version } = platformPackInputs('microfrontend');

for (const [target, source] of [
  ['portal-contract.d.ts', 'src/lib/integration/contract.ts'],
  ['compose-deployment.mjs', 'scripts/compose-deployment.mjs'],
  ['pack-deployment.mjs', 'scripts/pack-deployment.mjs'],
]) {
  writeFileSync(resolve(dist, target), readFileSync(resolve(appRoot, source)));
}

const artifacts = artifactFiles(dist).filter((path) => path !== resolve(dist, 'release.json'));
const maps = artifacts.filter((path) => path.endsWith('.map'));
if (!debug && maps.length) {
  throw Error('生产目录不能包含 source map。');
}
function hasValidSourcesContent(map) {
  return (
    Array.isArray(map.sourcesContent) &&
    map.sourcesContent.length === map.sources.length &&
    map.sourcesContent.every((content) => typeof content === 'string')
  );
}

function isValidDebugSourceMap(map) {
  if (map.version !== 3 || !map.mappings) {
    return false;
  }
  const hasEntrySources =
    map.sources.some((source) => source.endsWith('/src/microfrontend/entry.ts')) &&
    map.sources.some((source) => source.endsWith('/PlatformRoot.svelte'));
  return hasEntrySources && hasValidSourcesContent(map);
}

if (debug) {
  const script = readFileSync(resolve(dist, 'assets/platform.umd.js'), 'utf8');
  if (!script.includes('//# sourceMappingURL=platform.umd.js.map')) {
    throw Error('调试入口缺少 source map 引用。');
  }
  const map = JSON.parse(readFileSync(resolve(dist, 'assets/platform.umd.js.map'), 'utf8'));
  if (!isValidDebugSourceMap(map)) {
    throw Error('调试包缺少完整 TS/Svelte 源码映射。');
  }
  for (const path of maps) {
    const contents = readFileSync(path, 'utf8');
    if (contents.includes(root) || contents.includes('/Users/') || contents.includes('/home/')) {
      throw Error('源码映射包含构建机绝对路径。');
    }
  }
}
// Readable Rolldown output annotates module regions; these are not runtime imports.
const script = artifacts
  .filter((path) => path.endsWith('.js'))
  .map((path) => readFileSync(path, 'utf8'))
  .join('\n')
  .replace(/^\s*\/\/#(?:end)?region[^\n]*$/gm, '');
// __METRICCANVAS_PANGU__ is the public URL/version seam used by the default
// dialogue adapter. Portal-specific user sources and development wiring stay forbidden.
for (const forbidden of [
  'local-dev',
  'developer-1',
  '__fixtures/',
  'currentLoginUser',
  'node_modules/',
  'process.env.NODE_ENV',
  root,
]) {
  if (script.includes(forbidden)) {
    throw Error(`产物包含禁止内容: ${forbidden}`);
  }
}

const manifest = {
  version,
  profile,
  deploymentContractVersion: '1',
  ...platformSourceIdentity(root),
  entry: 'index.html',
  routeBase: 'runtime prop; any normalized path prefix',
  qiankunCandidate: '2.10.16',
  targetPortal: 'NOT_RUN',
  realServices: 'NOT_RUN',
  files: Object.fromEntries(
    artifacts.map((path) => [relative(dist, path).split('\\').join('/'), hash(readFileSync(path))]),
  ),
};
writeFileSync(resolve(dist, 'release.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const archive = resolve(
  appRoot,
  `dist/metriccanvas-platform-${version}${debug ? '-debug' : ''}.tar.gz`,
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
