import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TypedError } from '../../../packages/page/src/errors';
import { runKnowledgeCli } from './local-authoring-knowledge-reader';

const CLI_HELP = {
  usage: 'node scripts/cli.mjs <command> [args...]',
  commands: [
    'validate [--expected-layout dashboard|report] [--lint] [--strict-dqe] <page.json|dir> | --version',
    'lint <page.json>',
    'read [key] (list or read governed cards & schema slices under references/governed/)',
    'knowledge <find|show|resolve|list|--version|--help> ...',
    'scan --page <file> [--component <id> | --at <ptr> --select <facet>] ...',
    'analyze <scan|index|find|draft|check|prepare|--help> ...',
    'associate <page.analyze|page.rebind|page.presentation> --page <file> --input <file>',
    'scaffold (--intent <file> | --kind <kind> --page-id <id> --title <title>) [--output <file>] [--force]',
    'upgrade <page.json> [--out-dir <dir>] [--target <version>] | --version | --help',
    'snapshot <page.json> [new-attempt-dir] | --check <attempt-dir>',
    'finish-edit --page <file> --baseline <file> --baseline-sha256 <sha> --allow <ptr> [--expected-layout dashboard|report]',
    'i18n <mine|extract|format|check|help> ...',
    'metric-tips (--page <file> | --pages-dir <dir>) [--catalog <file>] [--out-dir <dir>] [--upgrade]',
  ],
};

const CORE_COMMANDS = new Set([
  'validate',
  'lint',
  'analyze',
  'scan',
  'associate',
  'scaffold',
  'upgrade',
  'finish-edit',
  'i18n',
  'metric-tips',
]);

const SNAPSHOT_USAGE =
  'Usage: node cli.mjs snapshot <page.json> [new-attempt-dir] | --check <attempt-dir>';
const digest = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

async function runSnapshotOnly(args: string[]): Promise<number> {
  try {
    if (args.length === 1 && args[0] === '--help') {
      process.stdout.write(
        `${JSON.stringify({
          usage: SNAPSHOT_USAGE,
          defaultOutput: 'A unique directory in the system temporary directory',
          output: 'JSON with folder, file and sha256; input bytes are preserved without parsing',
        })}\n`,
      );
      return 0;
    }
    if (args.length === 2 && args[0] === '--check') {
      const folder = path.resolve(args[1]);
      const manifest = JSON.parse(
        await readFile(path.join(folder, 'snapshot-manifest.txt'), 'utf8'),
      ) as {
        file: string;
        sha256: string;
      };
      if (manifest.file !== path.basename(manifest.file)) {
        throw new Error('Invalid snapshot filename');
      }
      const actual = digest(await readFile(path.join(folder, manifest.file)));
      if (actual !== manifest.sha256) {
        throw new Error('Snapshot bytes changed after capture');
      }
      process.stdout.write(
        `${JSON.stringify({ ok: true, folder, file: manifest.file, sha256: actual })}\n`,
      );
      return 0;
    }
    if ((args.length === 1 || args.length === 2) && !args[0].startsWith('--')) {
      const source = path.resolve(args[0]);
      const bytes = await readFile(source);
      if (!source.endsWith('.json')) {
        throw new Error('Snapshot source must be a JSON page file');
      }
      const folder = args[1]
        ? path.resolve(args[1])
        : await mkdtemp(path.join(tmpdir(), 'metriccanvas-attempt-'));
      if (args[1]) {
        await mkdir(folder);
      }
      const target = path.join(folder, path.basename(source));
      const sha256 = digest(bytes);
      await writeFile(target, bytes, { flag: 'wx' });
      await writeFile(
        path.join(folder, 'snapshot-manifest.txt'),
        `${JSON.stringify({ file: path.basename(source), sha256 }, null, 2)}\n`,
        { flag: 'wx' },
      );
      await chmod(target, 0o444);
      await chmod(path.join(folder, 'snapshot-manifest.txt'), 0o444);
      process.stdout.write(`${JSON.stringify({ ok: true, folder, file: target, sha256 })}\n`);
      return 0;
    }
    throw new Error(SNAPSHOT_USAGE);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ ok: false, message: String(error) })}\n`);
    return 1;
  }
}

function listRelativeFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...listRelativeFiles(path.join(dir, entry.name), rel));
      continue;
    }
    if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out.sort();
}

function resolveGovernedTarget(governedRoot: string, rawKey: string): string | undefined {
  const normalized = rawKey.replace(/^\/+/, '').replaceAll('\\', '/');
  if (!normalized || normalized.includes('..')) {
    return undefined;
  }
  for (const rel of [normalized, `${normalized}.md`, `${normalized}.json`]) {
    const abs = path.resolve(governedRoot, rel);
    if (abs.startsWith(`${governedRoot}${path.sep}`) && existsSync(abs)) {
      return abs;
    }
  }
  return undefined;
}

function runReadCli(args: string[]): number {
  const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const governedRoot = path.join(skillRoot, 'references', 'governed');
  if (args.length === 0 || (args.length === 1 && args[0] === '--list')) {
    process.stdout.write(
      `${JSON.stringify({ root: 'references/governed', files: listRelativeFiles(governedRoot) })}\n`,
    );
    return 0;
  }
  if (args.length !== 1) {
    process.stderr.write(
      `${JSON.stringify({ error: 'Usage: node cli.mjs read [<governed-key> | --list]' })}\n`,
    );
    return 2;
  }
  const target = resolveGovernedTarget(governedRoot, args[0]);
  if (!target) {
    process.stderr.write(`${JSON.stringify({ error: `Unknown governed resource: ${args[0]}` })}\n`);
    return 1;
  }
  const content = readFileSync(target, 'utf8');
  const rel = path.relative(governedRoot, target).replaceAll('\\', '/');
  process.stdout.write(
    `${JSON.stringify(
      target.endsWith('.json')
        ? { file: `references/governed/${rel}`, json: JSON.parse(content) }
        : { file: `references/governed/${rel}`, content },
    )}\n`,
  );
  return 0;
}

export async function inspectPageDocument(
  fileName: string,
  document: unknown,
  expectedLayout?: 'dashboard' | 'report',
): Promise<TypedError[]> {
  const core = await import('./local-authoring-cli-core');
  return core.inspectPageDocument(fileName, document, expectedLayout);
}

const HELP_COMMANDS = new Set(['--help', '-h', 'help']);

export async function runLocalAuthoringCli(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (!command || HELP_COMMANDS.has(command)) {
    process.stdout.write(`${JSON.stringify(CLI_HELP, null, 2)}\n`);
    return 0;
  }
  if (command === '--version' && rest.length === 0) {
    const { versionPolicy } = await import('./local-authoring-cli-core');
    process.stdout.write(
      `${JSON.stringify({
        schemaVersion: versionPolicy.current,
        cli: 'metriccanvas-local-authoring',
        commands: ['knowledge', 'read', 'snapshot', ...CORE_COMMANDS].sort(),
      })}\n`,
    );
    return 0;
  }
  if (command === 'read') {
    return runReadCli(rest);
  }
  if (command === 'knowledge') {
    return runKnowledgeCli(rest);
  }
  if (command === 'snapshot') {
    return runSnapshotOnly(rest);
  }
  if (CORE_COMMANDS.has(command)) {
    const core = await import('./local-authoring-cli-core');
    return core.runCoreCommand(command, rest);
  }
  process.stderr.write(
    `${JSON.stringify({ error: `Unknown command: ${command}`, usage: CLI_HELP.usage })}\n`,
  );
  return 2;
}

if (
  process.argv[1] &&
  realpathSync(path.resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exitCode = await runLocalAuthoringCli(process.argv.slice(2));
}
