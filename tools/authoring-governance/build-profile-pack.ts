/**
 * Builds a sealed, profile-scoped 4-artifact Relay/Skill delivery directory:
 *   <output>/
 *     ├── mc-content/       (profile-pruned schema, workflows, patterns, components, specs, L1 examples, catalog, index)
 *     ├── mc-content.md     (profile entry router)
 *     ├── mc-tools/         (standalone Node 22+ cli.mjs, interface.json, release.json)
 *     └── mc-tools.md       (profile tool guide)
 */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { pageSchema } from '../../packages/page/src/schema';
import { type AuthoringProfile, deriveProfileAuthoringSchema } from '../../packages/page/src/schema-profile';
import { versionPolicy } from '../../packages/page/src/version';

function canonicalJson(value: unknown): string {
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function collectRelativeFiles(dir: string, root: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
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

function buildInterface(profile: AuthoringProfile): Record<string, unknown> {
  const operations: Record<string, unknown> = {
    'page.validate': { sideEffects: 'none', cli: 'validate', description: '同源结构/语义校验与表格能力预检' },
    'page.lint': { sideEffects: 'none', cli: 'lint', description: '复杂表格静态预警与外部 DQE/网关运行前置诊断' },
  };
  if (profile === 'dashboard') {
    operations['table.scaffold'] = {
      sideEffects: 'none',
      cli: 'scaffold',
      description: '确定性生成 6.143 规范态复杂表格骨架（pagedJoin / records / pagedUnion / pinnedTop）',
    };
  }
  return {
    format: 'metriccanvas-profile-tool-interface/1',
    profile,
    schemaVersion: versionPolicy.current,
    entrypoint: 'mc-tools/cli.mjs',
    operations,
  };
}

function buildToolsGuide(profile: AuthoringProfile): string {
  const isDash = profile === 'dashboard';
  const lines = [
    `# MC 产品工具（${isDash ? 'Dashboard 报表' : 'Report 报告'} Profile）`,
    '',
    '固定离线入口：`node mc-tools/cli.mjs <command> [input.json]`（零网络副作用，仅依赖 Node.js 22+）。',
    '',
    '| 命令 | 职责 |',
    '| :--- | :--- |',
    '| `describe` | 输出本 Profile 的工具契约 `interface.json` |',
    '| `check-release` | 核对四项产物完整文件集与 SHA-256 摘要 |',
    '| `validate <file.json>` | 执行同源 6.143 页面校验 + 表格能力预检 |',
    '| `lint <file.json>` | 仅运行表格静态预警与外部 DQE/网关前置检查 |',
  ];
  if (isDash) {
    lines.push('| `scaffold <intent.json>` | 确定性生成多指标/多对象/置顶汇总表 6.143 规范骨架 |');
  }
  lines.push('');
  return lines.join('\n');
}

export function buildProfilePack(
  repoRoot: string,
  profile: AuthoringProfile,
  outputDir: string,
): { releaseId: string; totalBytes: number; contentBytes: number; fileCount: number } {
  if (existsSync(outputDir)) {
    throw new Error(`Output directory already exists: ${outputDir}`);
  }
  const sourceDir = resolve(repoRoot, 'tools/authoring-governance', profile);
  const contentDir = join(outputDir, 'mc-content');
  const toolsDir = join(outputDir, 'mc-tools');
  mkdirSync(contentDir, { recursive: true });
  mkdirSync(toolsDir, { recursive: true });

  for (const sub of ['workflows', 'patterns', 'components', 'specs', 'examples']) {
    const src = join(sourceDir, sub);
    if (existsSync(src)) cpSync(src, join(contentDir, sub), { recursive: true });
  }
  cpSync(join(sourceDir, 'catalog.json'), join(contentDir, 'catalog.json'));
  cpSync(join(sourceDir, 'mc-content.md'), join(outputDir, 'mc-content.md'));

  const profileSchema = deriveProfileAuthoringSchema(pageSchema, versionPolicy.current, profile);
  writeFileSync(join(contentDir, `schema.authoring.${profile}.json`), canonicalJson(profileSchema));
  writeFileSync(join(contentDir, 'index.json'), canonicalJson(buildContentIndex(contentDir)));

  buildSync({
    entryPoints: [resolve(repoRoot, 'tools/authoring-governance/profile-tool-cli.ts')],
    outfile: join(toolsDir, 'cli.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    minify: true,
    legalComments: 'none',
  });
  writeFileSync(join(toolsDir, 'interface.json'), canonicalJson(buildInterface(profile)));
  writeFileSync(join(outputDir, 'mc-tools.md'), buildToolsGuide(profile));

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
    format: 'metriccanvas-profile-release/1',
    profile,
    schemaVersion: versionPolicy.current,
    runtime: { node: '>=22' },
    files: digests,
  };
  const releaseId = sha256(Buffer.from(canonicalJson(releaseBody), 'utf8'));
  writeFileSync(join(toolsDir, 'release.json'), canonicalJson({ ...releaseBody, releaseId }));

  return { releaseId, totalBytes, contentBytes, fileCount: files.length + 1 };
}

function parseCliArgs(argv: string[]): { profile: AuthoringProfile; output: string } {
  const profileIdx = argv.indexOf('--profile');
  const outputIdx = argv.indexOf('--output');
  const profile = profileIdx >= 0 ? argv[profileIdx + 1] : undefined;
  const output = outputIdx >= 0 ? argv[outputIdx + 1] : undefined;
  if ((profile !== 'report' && profile !== 'dashboard') || !output) {
    throw new Error('Usage: tsx build-profile-pack.ts --profile <report|dashboard> --output <new-dir>');
  }
  return { profile, output: resolve(output) };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { profile, output } = parseCliArgs(process.argv.slice(2));
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const summary = buildProfilePack(repoRoot, profile, output);
  console.log(JSON.stringify({ status: 'ok', profile, output, ...summary }));
}
