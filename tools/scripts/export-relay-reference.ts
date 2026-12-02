import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { authoringPageProgramOutputs } from './build-authoring-page-program';
import { resolveMetricCanvasPython } from './resolve-python.mjs';

export type RelayExportProfile = 'all' | 'report' | 'dashboard';

/** Publish-side only; the target needs neither this source nor a package build. */
export async function exportRelayReference(
  root: string,
  output: string,
  releaseVersion: string,
  modules: string[] = [
    'metriccanvas_authoring.data.product_operations',
    'metriccanvas_authoring.pages.product_operations',
    'metriccanvas_authoring.work.product_operations',
  ],
  interfaceVersion = '2.0.0',
  profile: RelayExportProfile = 'all',
): Promise<void> {
  const staging = await mkdtemp(path.join(tmpdir(), 'mc-authoring-node-'));
  try {
    for (const [file, text] of await authoringPageProgramOutputs(root)) {
      const target = path.join(staging, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, text);
    }
    const args = [
      '-B',
      path.join(root, 'tools/relay-reference/export.py'),
      '--root',
      root,
      '--output',
      path.resolve(output),
      '--release-version',
      releaseVersion,
      '--node-bundle',
      staging,
      '--interface-version',
      interfaceVersion,
      '--profile',
      profile,
    ];
    for (const module of modules) args.push('--python-operations', module);
    process.stdout.write(
      execFileSync(resolveMetricCanvasPython(root), args, {
        encoding: 'utf8',
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
      }),
    );
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

function readArg(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const profile = (readArg(argv, '--profile') ?? 'all') as RelayExportProfile;
  const output = readArg(argv, '--output');
  if (!output || !['all', 'report', 'dashboard'].includes(profile)) {
    throw new Error(
      'Usage: tsx export-relay-reference.ts --profile <all|report|dashboard> --output <new-dir>',
    );
  }
  const releaseVersion = readArg(argv, '--release-version') ?? '1.0.0';
  const interfaceVersion = readArg(argv, '--interface-version') ?? (profile === 'all' ? '2.0.0' : '3.0.0');
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  await exportRelayReference(root, output, releaseVersion, [], interfaceVersion, profile);
}
