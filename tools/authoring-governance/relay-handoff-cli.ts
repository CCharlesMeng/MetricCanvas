/**
 * One-command MC -> Relay 3.0.0 dual-pack builder & handoff generator (`pnpm relay:handoff`).
 * Produces pure-JS `dashboard` + `report` `.tar.gz` archives, SHA-256 receipts,
 * and a zero-dependency `install.mjs` receiver script so both sides only run 1 command.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { canonicalizeJson } from '../../packages/page/src/canonical-json';
import type { AuthoringProfile } from '../../packages/page/src/schema-profile';
import { buildProfilePack } from './build-profile-pack';
import { createDeterministicTarGz } from './relay-tar';

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function readFlag(argv: string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  return idx >= 0 ? argv[idx + 1] : undefined;
}

function gitSourceInfo(repoRoot: string): { gitCommit: string; dirty: boolean } {
  try {
    const gitCommit = execFileSync('git', ['-C', repoRoot, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const status = execFileSync('git', ['-C', repoRoot, 'status', '--porcelain'], {
      encoding: 'utf8',
    }).trim();
    return { gitCommit, dirty: status.length > 0 };
  } catch {
    return { gitCommit: 'unknown', dirty: false };
  }
}

function installerArchiveHelperSnippet(): string {
  return `function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function cstr(buf, s, len) {
  const sub = buf.subarray(s, s + len);
  const i = sub.indexOf(0);
  return (i >= 0 ? sub.subarray(0, i) : sub).toString('utf8');
}

function untarGz(gzBytes, destDir) {
  const tar = gunzipSync(gzBytes);
  const root = resolve(destDir);
  let off = 0;
  while (off + BLOCK <= tar.length) {
    const hdr = tar.subarray(off, off + BLOCK);
    off += BLOCK;
    if (hdr.every((b) => b === 0)) break;
    const name = cstr(hdr, 0, 100);
    const prefix = cstr(hdr, 345, 155);
    const rel = prefix ? prefix + '/' + name : name;
    const size = Number.parseInt(cstr(hdr, 124, 12).trim() || '0', 8);
    const flag = String.fromCharCode(hdr[156] || 48);
    if (flag === '0' || flag === '\\0') {
      const target = resolve(root, normalize(rel));
      if (!target.startsWith(root + sep)) throw new Error('Unsafe path: ' + rel);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, tar.subarray(off, off + size));
    }
    off += Math.ceil(size / BLOCK) * BLOCK;
  }
}`;
}

function buildInstallerScript(): string {
  return `#!/usr/bin/env node
/**
 * Zero-dependency Relay 3.0.0 pure-JS dual-pack installer & verifier.
 * Usage: node install.mjs --dest <new-directory>
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const BLOCK = 512;

${installerArchiveHelperSnippet()}

const destIdx = process.argv.indexOf('--dest');
const destArg = destIdx >= 0 ? process.argv[destIdx + 1] : undefined;
if (!destArg) {
  console.error('Usage: node install.mjs --dest <new-version-directory>');
  process.exit(1);
}
const destBase = resolve(destArg);
if (existsSync(destBase)) {
  console.error('Refusing to overwrite existing directory: ' + destBase);
  process.exit(1);
}
const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
if (major < 22) {
  console.error('Node.js >= 22 is required; current: ' + process.versions.node);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(join(HERE, 'HANDOFF-MANIFEST.json'), 'utf8'));
const reportLines = [
  '================ MetricCanvas × Relay 3.0.0 纯 JS 签收回执 ================',
  '目标机器 Node.js 版本: ' + process.version + ' (' + process.platform + '/' + process.arch + ')',
  '来源 Git Commit: ' + manifest.sourceGitCommit,
  '安装根目录: ' + destBase,
];

for (const profile of ['dashboard', 'report']) {
  const info = manifest.packs[profile];
  const tarBytes = readFileSync(join(HERE, info.archive));
  const actualSha = sha256(tarBytes);
  if (actualSha !== info.sha256) {
    throw new Error(profile + ' archive SHA-256 mismatch: expected ' + info.sha256 + ', got ' + actualSha);
  }
  const targetDir = join(destBase, profile);
  mkdirSync(targetDir, { recursive: true });
  untarGz(tarBytes, targetDir);
  const cliPath = join(targetDir, 'mc-tools/cli.mjs');
  const cr = JSON.parse(execFileSync(process.execPath, [cliPath, 'check-release'], { encoding: 'utf8' }));
  const st = JSON.parse(execFileSync(process.execPath, [cliPath, 'self-test'], { encoding: 'utf8' }));
  if (cr.status !== 'ok' || st.status !== 'ok') {
    throw new Error(profile + ' post-install verification failed');
  }
  const passed = st.checks.filter((c) => c.passed).length;
  reportLines.push(
    '[' + profile + '] ' + info.archive + ' (' + (info.archiveBytes / 1024).toFixed(1) + ' KB)',
    '  SHA-256   : ' + actualSha + ' (VERIFIED)',
    '  releaseId : ' + cr.releaseId,
    '  self-test : ' + passed + '/' + st.checks.length + ' passed',
    '  调用入口  : node ' + cliPath + ' invoke <operation>',
  );
}
reportLines.push('===========================================================================');
console.log(reportLines.join('\\n'));
`;
}

const DASHBOARD_PROMPT_DICTIONARY_SOURCE = 'docs/integrations/relay-dashboard-prompt-dictionary.md';
const DASHBOARD_PROMPT_DICTIONARY_OUTPUT = 'DASHBOARD-PROMPT-DICTIONARY.md';
const RELAY_DASHBOARD_INTEGRATION_GUIDE_SOURCE =
  'docs/integrations/relay-dashboard-skill-integration-guide.md';
const RELAY_DASHBOARD_INTEGRATION_GUIDE_OUTPUT = 'RELAY-DASHBOARD-INTEGRATION-GUIDE.md';

function buildReadme(releaseVersion: string): string {
  return [
    `# MetricCanvas × Relay 3.0.0 纯 JS 四项包极简交接单（v${releaseVersion}）`,
    '',
    '本交付夹已彻底移除 Python 及第三方 pip 依赖，**唯一运行环境要求为 Node.js ≥ 22**。',
    '',
    '## 1. 一条命令安装验签（Relay 内网接收侧）',
    '',
    '```sh',
    'node install.mjs --dest /opt/mc-packs/3.0.0',
    '```',
    '',
    '## 2. Relay 研发必读（架构指南与有状态草稿模式）',
    '',
    `- 完整接入说明：\`${RELAY_DASHBOARD_INTEGRATION_GUIDE_OUTPUT}\`（含架构边界、18 项算子与 Node/TS 胶水代码）`,
    '- 强烈推荐采用 **3 步有状态草稿模式**，消除 Flash 等轻量模型重吐 400+ 行大 JSON 触发 `[INVALID_JSON_ARGS]` 截断：',
    '  1. 调用 `page.scaffold` / `table.scaffold` 后将整页文档存入 Relay 会话内存 `currentDraft`；',
    '  2. 对模型暴露不含 `document` 参数的 `mc_patch_draft({ patch })`，由 Relay 后台注入 `currentDraft` 代调 `page.dry-run` 并将修补后文档覆写回 `currentDraft`，只把 `ok / summary / findings` 返给模型；',
    '  3. 终检清零后调用 `mc_deliver_draft()` 零重吐完成保存与预览。',
    '',
    '## 3. 业务与产品词典',
    '',
    `- Dashboard 提示词词典：\`${DASHBOARD_PROMPT_DICTIONARY_OUTPUT}\`（覆盖 13 类活跃组件、日期选择、币种按钮切换与常用场景词条）`,
    '',
    '## 4. 离线 CLI 调用入口（标准 stdin/stdout 信封不变）',
    '',
    '- 看板 / 报表 / 复杂表：`node /opt/mc-packs/3.0.0/dashboard/mc-tools/cli.mjs invoke <operation>`',
    '- 分析报告：`node /opt/mc-packs/3.0.0/report/mc-tools/cli.mjs invoke <operation>`',
    '',
  ].join('\n');
}

export interface HandoffPackSummary {
  archive: string;
  receipt: string;
  archiveBytes: number;
  unpackedBytes: number;
  contentBytes: number;
  sha256: string;
  releaseId: string;
  operationsCount: number;
  filesCount: number;
  selfTest: string;
}

interface PackContext {
  repoRoot: string;
  stagingBase: string;
  outputDir: string;
  releaseVersion: string;
  interfaceVersion: string;
  gitCommit: string;
}

function packSingleProfile(profile: AuthoringProfile, context: PackContext): HandoffPackSummary {
  const { repoRoot, stagingBase, outputDir, releaseVersion, interfaceVersion, gitCommit } = context;
  const stageDir = join(stagingBase, `stage-${profile}`);
  const built = buildProfilePack(repoRoot, profile, stageDir, { releaseVersion, interfaceVersion });
  const releaseJson = JSON.parse(readFileSync(join(stageDir, 'mc-tools/release.json'), 'utf8')) as {
    files: Record<string, string>;
    releaseId: string;
    runtime: Record<string, unknown>;
  };
  const ifaceJson = JSON.parse(readFileSync(join(stageDir, 'mc-tools/interface.json'), 'utf8')) as {
    operations: Record<string, unknown>;
  };
  const allFiles = [...Object.keys(releaseJson.files), 'mc-tools/release.json'].sort();
  const gzBytes = createDeterministicTarGz(stageDir, allFiles);
  const archiveName = `mc-relay-${profile}-${releaseVersion}.tar.gz`;
  const archivePath = join(outputDir, archiveName);
  writeFileSync(archivePath, gzBytes);

  const archiveSha = sha256(gzBytes);
  const receiptName = `${archiveName}.release.json`;
  const receipt = {
    format: 'metriccanvas-relay-profile-archive/2',
    profile,
    archive: { name: archiveName, format: 'tar.gz', bytes: gzBytes.length, sha256: archiveSha },
    releaseId: built.releaseId,
    releaseVersion,
    interfaceVersion,
    runtime: releaseJson.runtime,
    sourceGitCommit: gitCommit,
    unpackedBytes: built.totalBytes,
    contentBytes: built.contentBytes,
    filesCount: allFiles.length,
    files: {
      ...releaseJson.files,
      'mc-tools/release.json': sha256(readFileSync(join(stageDir, 'mc-tools/release.json'))),
    },
  };
  writeFileSync(join(outputDir, receiptName), `${canonicalizeJson(receipt)}\n`);

  const stRaw = execFileSync(process.execPath, [join(stageDir, 'mc-tools/cli.mjs'), 'self-test'], {
    encoding: 'utf8',
  });
  const st = JSON.parse(stRaw) as { checks: Array<{ passed: boolean }> };
  const passed = st.checks.filter((c): boolean => c.passed).length;

  return {
    archive: archiveName,
    receipt: receiptName,
    archiveBytes: gzBytes.length,
    unpackedBytes: built.totalBytes,
    contentBytes: built.contentBytes,
    sha256: archiveSha,
    releaseId: built.releaseId,
    operationsCount: Object.keys(ifaceJson.operations).length,
    filesCount: allFiles.length,
    selfTest: `${passed}/${st.checks.length} passed`,
  };
}

export function buildRelayHandoffBundle(
  repoRoot: string,
  outputDir: string,
  releaseVersion = '1.0.0',
  interfaceVersion = '3.0.0',
): Record<string, unknown> {
  rmSync(outputDir, { recursive: true, force: true });
  mkdirSync(outputDir, { recursive: true });
  const source = gitSourceInfo(repoRoot);
  const stagingBase = mkdtempSync(join(tmpdir(), 'mc-relay-handoff-'));
  try {
    const context = {
      repoRoot,
      stagingBase,
      outputDir,
      releaseVersion,
      interfaceVersion,
      gitCommit: source.gitCommit,
    };
    const dashboard = packSingleProfile('dashboard', context);
    const report = packSingleProfile('report', context);
    const dictBytes = readFileSync(join(repoRoot, DASHBOARD_PROMPT_DICTIONARY_SOURCE));
    writeFileSync(join(outputDir, DASHBOARD_PROMPT_DICTIONARY_OUTPUT), dictBytes);
    const guideBytes = readFileSync(join(repoRoot, RELAY_DASHBOARD_INTEGRATION_GUIDE_SOURCE));
    writeFileSync(join(outputDir, RELAY_DASHBOARD_INTEGRATION_GUIDE_OUTPUT), guideBytes);
    const manifest = {
      format: 'metriccanvas-relay-dual-handoff/2',
      engine: 'pure-nodejs-esm',
      runtime: { node: '>=22', pythonRequired: false },
      sourceGitCommit: source.gitCommit,
      sourceWorktreeDirty: source.dirty,
      docs: {
        dashboardPromptDictionary: {
          file: DASHBOARD_PROMPT_DICTIONARY_OUTPUT,
          bytes: dictBytes.length,
          sha256: sha256(dictBytes),
        },
        relayDashboardIntegrationGuide: {
          file: RELAY_DASHBOARD_INTEGRATION_GUIDE_OUTPUT,
          bytes: guideBytes.length,
          sha256: sha256(guideBytes),
        },
      },
      packs: { dashboard, report },
    };
    writeFileSync(
      join(outputDir, 'HANDOFF-MANIFEST.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    writeFileSync(join(outputDir, 'install.mjs'), buildInstallerScript());
    writeFileSync(join(outputDir, 'README.md'), buildReadme(releaseVersion));

    // Round-trip black-box test of `node install.mjs --dest <tmp>/installed`
    const verifyDest = join(stagingBase, 'roundtrip-installed');
    execFileSync(process.execPath, [join(outputDir, 'install.mjs'), '--dest', verifyDest], {
      cwd: stagingBase,
      encoding: 'utf8',
    });
    return manifest;
  } finally {
    rmSync(stagingBase, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const outArg = readFlag(argv, '--output') ?? join(repoRoot, 'artifacts/relay-handoff-3.0.0');
  const releaseVersion = readFlag(argv, '--release-version') ?? '1.0.0';
  const interfaceVersion = readFlag(argv, '--interface-version') ?? '3.0.0';
  const manifest = buildRelayHandoffBundle(
    repoRoot,
    resolve(outArg),
    releaseVersion,
    interfaceVersion,
  );
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}
