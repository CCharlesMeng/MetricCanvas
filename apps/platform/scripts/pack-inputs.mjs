import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function platformPackInputs(kind) {
  const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const root = resolve(appRoot, '../..');
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--debug')) {
    throw Error(`Usage: node pack-${kind}.mjs [--debug]`);
  }
  const debug = args[0] === '--debug';
  const profile = debug ? 'debug' : 'production';
  const dist = resolve(appRoot, 'dist', debug ? `${kind}-debug` : kind);
  const version = process.env.METRICCANVAS_PLATFORM_VERSION || '1.0.0-rc.1';
  if (!/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version)) {
    throw Error('Invalid platform release version');
  }
  return {
    appRoot,
    root,
    debug,
    profile,
    dist,
    version,
  };
}

export function hash(data) {
  return createHash('sha256').update(data).digest('hex');
}

export function artifactFiles(directory) {
  return readdirSync(directory)
    .sort()
    .flatMap((name) => {
      const path = resolve(directory, name);
      return statSync(path).isDirectory() ? artifactFiles(path) : [path];
    });
}

function isPlatformSource(path) {
  return (
    /^apps\/platform\/(?:src|scripts)\//.test(path) ||
    /^packages\/(?:page|engine|metric-canvas|application-runtime|ui|data-execution)\//.test(path) ||
    /^apps\/platform\/(?:package.json|vite.config.ts|svelte.config.js|index.html)/.test(path) ||
    /^(?:pnpm-lock.yaml|package.json)/.test(path)
  );
}

export function platformSourceIdentity(root) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const paths = git(['ls-files', '--cached', '--others', '--exclude-standard', '-z']).split('\0');
  const sourceHash = createHash('sha256');
  for (const path of [...new Set(paths)].filter(isPlatformSource).sort()) {
    const file = resolve(root, path);
    // Git also lists tracked files removed locally. Other read errors must abort the pack.
    if (statSync(file, { throwIfNoEntry: false })?.isFile()) {
      sourceHash.update(`${path}\0`);
      sourceHash.update(readFileSync(file));
      sourceHash.update('\0');
    }
  }
  return {
    baseCommit: git(['rev-parse', 'HEAD']).trim(),
    sourceDirty: Boolean(git(['status', '--porcelain']).trim()),
    sourceTreeSha256: sourceHash.digest('hex'),
  };
}
