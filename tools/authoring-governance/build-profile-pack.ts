/**
 * Builds a sealed, 100% pure-JS profile-scoped 4-artifact Relay/Skill delivery directory:
 *   <output>/
 *     ├── mc-content/       (lean workflows, patterns, 1:1 components, specs, L1 examples, catalog, index, version-policy)
 *     ├── mc-content.md     (profile entry router)
 *     ├── mc-tools/         (standalone zero-dependency Node 22+ cli.mjs, interface.json, release.json, THIRD-PARTY-LICENSES.md)
 *     └── mc-tools.md       (profile tool guide)
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { CONTENT_OPERATIONS } from '../../metriccanvas-authoring/core/content/read-operation';
import { DATA_OPERATIONS } from '../../metriccanvas-authoring/core/data/operations';
import { MULTISLOT_OPERATIONS } from '../../metriccanvas-authoring/core/multislot/operations';
import { EXTENSION_OPERATIONS } from '../../metriccanvas-authoring/core/page/extension-contract';
import { GOVERNANCE_OPERATIONS } from '../../metriccanvas-authoring/core/page/governance-operations';
import { OPERATIONS as PAGE_OPERATIONS } from '../../metriccanvas-authoring/core/page/product-contract';
import { PRESENTATION_OPERATIONS } from '../../metriccanvas-authoring/core/presentation/contract';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import type { AuthoringProfile } from '../../packages/page/src/schema-profile';
import { supportedVersions, versionPolicy } from '../../packages/page/src/version';
import { writeProfileSchemaSlices } from './schema-slicer';

export const PROFILE_OPERATION_NAMES: Readonly<Record<AuthoringProfile, readonly string[]>> = {
  dashboard: [
    'content.read',
    'query.prepare',
    'results.normalize.v2',
    'page.project',
    'page.scan',
    'page.analyze',
    'page.rebind',
    'page.parameters',
    'page.presentation',
    'page.validate',
    'page.upgrade',
    'page.lint',
    'table.scaffold',
  ],
  report: [
    'content.read',
    'query.prepare',
    'results.normalize.v2',
    'page.compose.v2',
    'page.edit.v2',
    'page.project',
    'page.scan',
    'page.analyze',
    'page.rebind',
    'page.parameters',
    'page.presentation',
    'page.validate',
    'page.upgrade',
    'page.lint',
  ],
};

function canonicalLine(value: unknown): string {
  return `${canonicalizeJson(value)}\n`;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function collectRelativeFiles(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '.DS_Store' || entry.name === '__pycache__') continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) collectRelativeFiles(abs, root, out);
    else if (entry.isFile()) out.push(relative(root, abs).replaceAll('\\', '/'));
  }
}

function buildContentIndex(contentDir: string): Record<string, Record<string, string>> {
  const index: Record<string, Record<string, string>> = {};
  const files: string[] = [];
  collectRelativeFiles(contentDir, contentDir, files);
  for (const rel of files.sort()) {
    if (rel === 'index.json' || rel === 'mc-content.version.json') continue;
    const [topic, ...rest] = rel.split('/');
    if (!topic || rest.length === 0) {
      index.root ??= {};
      index.root[rel.replace(/\.[^.]+$/, '')] = rel;
      continue;
    }
    const key = rest.join('/').replace(/\.[^.]+$/, '');
    index[topic] ??= {};
    index[topic][key] = rel;
  }
  return index;
}

function allOperationDescriptors(): Record<string, unknown> {
  return {
    ...CONTENT_OPERATIONS,
    ...DATA_OPERATIONS,
    ...MULTISLOT_OPERATIONS,
    ...PAGE_OPERATIONS,
    ...EXTENSION_OPERATIONS,
    ...PRESENTATION_OPERATIONS,
    ...GOVERNANCE_OPERATIONS,
  };
}

function compactInputSchema(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { type: 'object' };
  const schema = raw as Record<string, unknown>;
  const rawProps = (schema.properties ?? {}) as Record<string, unknown>;
  const properties: Record<string, unknown> = {};
  for (const [key, prop] of Object.entries(rawProps)) {
    const p =
      prop && typeof prop === 'object' && !Array.isArray(prop)
        ? (prop as Record<string, unknown>)
        : {};
    properties[key] = {
      ...(typeof p.type === 'string' || Array.isArray(p.type) ? { type: p.type } : {}),
      ...(Array.isArray(p.enum) ? { enum: p.enum } : {}),
      ...(p.const !== undefined ? { const: p.const } : {}),
    };
  }
  return {
    type: 'object',
    additionalProperties: schema.additionalProperties ?? false,
    ...(Array.isArray(schema.required) ? { required: schema.required } : {}),
    properties,
  };
}

function buildInterface(
  profile: AuthoringProfile,
  interfaceVersion: string,
): Record<string, unknown> {
  const registry = allOperationDescriptors();
  const operations: Record<string, unknown> = {};
  for (const opName of PROFILE_OPERATION_NAMES[profile]) {
    const desc = registry[opName] as Record<string, unknown> | undefined;
    if (!desc) throw new Error(`Missing operation descriptor for ${opName}`);
    operations[opName] = {
      ...desc,
      inputSchema: compactInputSchema(desc.inputSchema),
    };
  }
  return {
    format: 'metriccanvas-mc-tool-interface/1',
    version: interfaceVersion,
    profile,
    schemaVersion: versionPolicy.current,
    entrypoint: 'mc-tools/cli.mjs',
    publicPaths: [
      'mc-content/index.json',
      'mc-content.md',
      'mc-tools/cli.mjs',
      'mc-tools/interface.json',
      'mc-tools/release.json',
      'mc-tools.md',
    ],
    operations,
  };
}

function buildToolsGuide(profile: AuthoringProfile, interfaceVersion: string): string {
  const isDash = profile === 'dashboard';
  const ops = PROFILE_OPERATION_NAMES[profile];
  const lines = [
    `# MC 纯 JS 产品工具（${isDash ? 'Dashboard 看板/报表' : 'Report 分析报告'} · Interface ${interfaceVersion}）`,
    '',
    '固定离线入口：`node mc-tools/cli.mjs <command>`（100% 纯 Node.js 22+ 零外部依赖、零 Python、零网络副作用）。',
    '',
    '## 进程命令与标准信封',
    '',
    '- `node mc-tools/cli.mjs check-release`：校验四项文件集合与全量 SHA-256（退出码 `0`）',
    '- `node mc-tools/cli.mjs describe`：输出注册算子契约 `interface.json`',
    '- `node mc-tools/cli.mjs self-test`：运行内置全算子离线自检向量',
    '- `node mc-tools/cli.mjs invoke <operation>`：`stdin` 传 `metriccanvas-mc-request/1`，`stdout` 回 `metriccanvas-mc-result/1`（退出码 `0/2/3`）',
    '',
    `## 本包注册同源算子（${ops.length} 项）`,
    '',
    ...ops.map((op) => `- \`${op}\``),
    '',
  ];
  return lines.join('\n');
}

function writeLeanContent(repoRoot: string, profile: AuthoringProfile, outputDir: string): void {
  const sourceDir = resolve(repoRoot, 'tools/authoring-governance', profile);
  const contentDir = join(outputDir, 'mc-content');
  mkdirSync(join(contentDir, 'protocols'), { recursive: true });
  for (const sub of ['workflows', 'patterns', 'components', 'specs', 'examples']) {
    const src = join(sourceDir, sub);
    if (existsSync(src)) cpSync(src, join(contentDir, sub), { recursive: true });
  }
  cpSync(join(sourceDir, 'catalog.json'), join(contentDir, 'catalog.json'));
  cpSync(join(sourceDir, 'mc-content.md'), join(outputDir, 'mc-content.md'));
  writeFileSync(
    join(contentDir, 'protocols/version-policy.json'),
    canonicalLine({
      current: versionPolicy.current,
      readableVersions: supportedVersions(versionPolicy),
    }),
  );
  writeProfileSchemaSlices(repoRoot, profile, contentDir);
  writeFileSync(join(contentDir, 'index.json'), canonicalLine(buildContentIndex(contentDir)));

  const contentFiles: string[] = [];
  collectRelativeFiles(contentDir, contentDir, contentFiles);
  const contentDigests: Record<string, string> = {};
  for (const rel of contentFiles.sort()) {
    contentDigests[rel] = sha256(readFileSync(join(contentDir, rel)));
  }
  writeFileSync(
    join(contentDir, 'mc-content.version.json'),
    canonicalLine({
      format: 'metriccanvas-profile-content/1',
      profile,
      schemaVersion: versionPolicy.current,
      files: contentDigests,
    }),
  );
}

function bundleProfileCli(repoRoot: string, profile: AuthoringProfile, toolsDir: string): void {
  const entryFile = profile === 'dashboard' ? 'profile-cli-dashboard.ts' : 'profile-cli-report.ts';
  buildSync({
    absWorkingDir: repoRoot,
    entryPoints: { cli: resolve(repoRoot, 'tools/authoring-governance', entryFile) },
    outdir: toolsDir,
    outExtension: { '.js': '.mjs' },
    bundle: true,
    splitting: true,
    chunkNames: 'chunks/[name]-[hash]',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
    banner: {
      js: 'import {createRequire as __mcCreateRequire} from "node:module"; const require = __mcCreateRequire(import.meta.url);',
    },
  });
  const licenseSrc = resolve(
    repoRoot,
    'metriccanvas-authoring/skill/metriccanvas-local-authoring/scripts/THIRD-PARTY-LICENSES.md',
  );
  if (existsSync(licenseSrc)) {
    cpSync(licenseSrc, join(toolsDir, 'THIRD-PARTY-LICENSES.md'));
  }
}

export interface BuildProfilePackOptions {
  releaseVersion?: string;
  interfaceVersion?: string;
}

export function buildProfilePack(
  repoRoot: string,
  profile: AuthoringProfile,
  outputDir: string,
  options: BuildProfilePackOptions = {},
): { releaseId: string; totalBytes: number; contentBytes: number; fileCount: number } {
  if (existsSync(outputDir)) {
    throw new Error(`Output directory already exists: ${outputDir}`);
  }
  const releaseVersion = options.releaseVersion ?? '1.0.0';
  const interfaceVersion = options.interfaceVersion ?? '3.0.0';
  const toolsDir = join(outputDir, 'mc-tools');
  mkdirSync(toolsDir, { recursive: true });

  writeLeanContent(repoRoot, profile, outputDir);
  bundleProfileCli(repoRoot, profile, toolsDir);
  writeFileSync(
    join(toolsDir, 'interface.json'),
    canonicalLine(buildInterface(profile, interfaceVersion)),
  );
  writeFileSync(join(outputDir, 'mc-tools.md'), buildToolsGuide(profile, interfaceVersion));

  const files: string[] = [];
  collectRelativeFiles(outputDir, outputDir, files);
  const digests: Record<string, string> = {};
  let totalBytes = 0;
  let contentBytes = 0;
  for (const rel of files.sort()) {
    const bytes = readFileSync(join(outputDir, rel));
    digests[rel] = sha256(bytes);
    totalBytes += bytes.length;
    if (rel === 'mc-content.md' || rel.startsWith('mc-content/')) contentBytes += bytes.length;
  }

  const releaseBody = {
    format: 'metriccanvas-profile-release/2',
    profile,
    releaseVersion,
    interfaceVersion,
    schemaVersion: versionPolicy.current,
    pageSchemaVersions: supportedVersions(versionPolicy),
    defaultPageSchema: versionPolicy.current,
    runtime: { node: '>=22' },
    files: digests,
  };
  const releaseId = sha256(Buffer.from(canonicalLine(releaseBody), 'utf8'));
  const manifestBytes = Buffer.from(canonicalLine({ ...releaseBody, releaseId }), 'utf8');
  writeFileSync(join(toolsDir, 'release.json'), manifestBytes);
  totalBytes += manifestBytes.length;

  return { releaseId, totalBytes, contentBytes, fileCount: files.length + 1 };
}

function readFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function parseCliArgs(argv: string[]): {
  profile: AuthoringProfile;
  output: string;
  releaseVersion: string;
  interfaceVersion: string;
} {
  const profile = readFlag(argv, '--profile');
  const output = readFlag(argv, '--output');
  const releaseVersion = readFlag(argv, '--release-version') ?? '1.0.0';
  const interfaceVersion = readFlag(argv, '--interface-version') ?? '3.0.0';
  if ((profile !== 'report' && profile !== 'dashboard') || !output) {
    throw new Error(
      'Usage: tsx build-profile-pack.ts --profile <report|dashboard> --output <new-dir> [--release-version 1.0.0] [--interface-version 3.0.0]',
    );
  }
  return { profile, output: resolve(output), releaseVersion, interfaceVersion };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { profile, output, releaseVersion, interfaceVersion } = parseCliArgs(process.argv.slice(2));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const summary = buildProfilePack(repoRoot, profile, output, { releaseVersion, interfaceVersion });
  process.stdout.write(canonicalLine({ status: 'ok', profile, output, ...summary }));
}
