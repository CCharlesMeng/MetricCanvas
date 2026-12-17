import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { artifacts, renderSnapshot } from '../package-build/surface';

const defaultRoot = fileURLToPath(new URL('../..', import.meta.url));

export interface PublicApiCheckResult {
  ok: boolean;
  checked: number;
  updated: string[];
  issues: string[];
}

function checkManifestExports(
  root: string,
  name: string,
  artifact: { manifest: string; entries: Record<string, string> },
  issues: string[],
): void {
  const manifest = JSON.parse(readFileSync(resolve(root, artifact.manifest), 'utf8')) as {
    exports?: Record<string, unknown>;
  };
  const manifestKeys = Object.keys(manifest.exports ?? {}).sort();
  const snapshotKeys = Object.keys(artifact.entries).sort();
  if (JSON.stringify(manifestKeys) !== JSON.stringify(snapshotKeys)) {
    issues.push(
      `${name}: package.json exports [${manifestKeys.join(', ')}] !== surface entries [${snapshotKeys.join(', ')}]`,
    );
  }
}

export function checkOrUpdatePublicApi(
  options: { root?: string; update?: boolean } = {},
): PublicApiCheckResult {
  const root = options.root ?? defaultRoot;
  const update = Boolean(options.update);
  const snapshotDir = resolve(root, 'tests/public-api');
  const updated: string[] = [];
  const issues: string[] = [];

  for (const [name, artifact] of Object.entries(artifacts)) {
    checkManifestExports(root, name, artifact, issues);
    const file = resolve(snapshotDir, `${name.replace('@metriccanvas/', '')}.txt`);
    const relFile = relative(root, file).replaceAll('\\', '/');
    const actual = renderSnapshot(name, artifact.entries);
    const current = existsSync(file) ? readFileSync(file, 'utf8') : null;

    if (update) {
      if (current !== actual) {
        mkdirSync(snapshotDir, { recursive: true });
        writeFileSync(file, actual, 'utf8');
        updated.push(relFile);
      }
      continue;
    }

    if (current === null) {
      issues.push(`missing snapshot ${relFile} (run \`pnpm sync\`)`);
      continue;
    }
    if (current !== actual) {
      issues.push(`stale snapshot ${relFile} (run \`pnpm sync\`)`);
    }
  }

  return {
    ok: issues.length === 0,
    checked: Object.keys(artifacts).length,
    updated,
    issues,
  };
}

function writePublicApiSummary(result: PublicApiCheckResult, update: boolean): void {
  if (update) {
    const detail =
      result.updated.length > 0
        ? `updated ${result.updated.length} snapshot(s): ${result.updated.join(', ')}`
        : 'all snapshots already current';
    process.stdout.write(`Public API sync: checked ${result.checked} packages, ${detail}.\n`);
    return;
  }
  if (result.ok) {
    process.stdout.write(`Public API check: clean (${result.checked} packages).\n`);
  }
}

function main(argv = process.argv.slice(2)): void {
  const update = argv.includes('--update') || process.env.UPDATE_PUBLIC_API === '1';
  const result = checkOrUpdatePublicApi({ update });
  writePublicApiSummary(result, update);

  if (!result.ok) {
    for (const issue of result.issues) {
      process.stderr.write(`  - ${issue}\n`);
    }
    process.exitCode = 1;
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main();
}
