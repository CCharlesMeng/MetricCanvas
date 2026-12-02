import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DEFAULT_EMBED_SMOKE_SPECS = [
  'mount-lifecycle.spec.ts',
  'distribution.spec.ts',
  'finalization-progressive-table.spec.ts',
];

const MAX_PR_PLAYGROUND_SPECS = 6;
const PLAYGROUND_FALLBACK_SPEC = 'tests/core/mc-content.browser.ts';
const SAFE_SPEC_PATH_RE = /^[A-Za-z0-9_./-]+$/;

const INFRA_PATTERNS = [
  /^package\.json$/,
  /^pnpm-lock\.yaml$/,
  /^pnpm-workspace\.yaml$/,
  /^tsconfig(\.[^/]+)?\.json$/,
  /^\.github\//,
  /^tools\/package-build\//,
  /^tools\/scripts\/select-pr-browser-targets\./,
];

const PACKAGE_IMPACTS = [
  { prefix: 'packages/page/', targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true } },
  { prefix: 'packages/data-execution/', targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true } },
  { prefix: 'packages/engine/', targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true } },
  { prefix: 'packages/application-runtime/', targets: { packagesCheck: true, platform: true } },
  { prefix: 'packages/ui/', targets: { packagesCheck: true, ui: true, platform: true } },
  { prefix: 'packages/metric-canvas/', targets: { packagesCheck: true, metricCanvas: true, platform: true } },
  { prefix: 'packages/embed/', targets: { packagesCheck: true, embed: true } },
  { prefix: 'apps/platform/', targets: { platform: true } },
];

const PLAYGROUND_SHARED_PREFIXES = ['apps/playground/src/', 'apps/playground/fixtures/'];
const PLAYGROUND_CONFIG_FILES = new Set([
  'apps/playground/package.json',
  'apps/playground/playwright.config.ts',
  'apps/playground/vite.config.ts',
  'apps/playground/svelte.config.js',
]);

export function createFullTargets(playgroundSpecs = []) {
  return {
    packagesCheck: true,
    embed: true,
    embedSpecs: [...DEFAULT_EMBED_SMOKE_SPECS],
    ui: true,
    metricCanvas: true,
    platform: true,
    playgroundSpecs,
    installChrome: true,
  };
}

function createEmptyTargets() {
  return {
    packagesCheck: false,
    embed: false,
    embedSpecs: [],
    ui: false,
    metricCanvas: false,
    platform: false,
    playgroundSpecs: [],
    installChrome: false,
  };
}

function applyPackageImpacts(targets, filePath, fileExists) {
  for (const rule of PACKAGE_IMPACTS) {
    if (!filePath.startsWith(rule.prefix)) continue;
    for (const [key, enabled] of Object.entries(rule.targets)) {
      if (enabled) targets[key] = true;
    }
    if (filePath.startsWith('packages/embed/tests/browser/') && filePath.endsWith('.spec.ts')) {
      const specName = filePath.slice('packages/embed/tests/browser/'.length);
      if (SAFE_SPEC_PATH_RE.test(specName) && fileExists(filePath)) {
        targets.embedSpecs.push(specName);
      }
    }
    return true;
  }
  return false;
}

function collectPlaygroundImpact(filePath, playgroundFiles, fileExists) {
  if (filePath.startsWith('apps/playground/tests/') && filePath.endsWith('.browser.ts')) {
    const specPath = filePath.slice('apps/playground/'.length);
    if (SAFE_SPEC_PATH_RE.test(specPath) && fileExists(filePath)) {
      playgroundFiles.changedSpecs.push(specPath);
    } else {
      playgroundFiles.fallbackNeeded = true;
    }
    return;
  }
  if (
    filePath.startsWith('apps/playground/tests/') ||
    PLAYGROUND_SHARED_PREFIXES.some((prefix) => filePath.startsWith(prefix)) ||
    PLAYGROUND_CONFIG_FILES.has(filePath)
  ) {
    playgroundFiles.fallbackNeeded = true;
  }
}

function finalizePlaygroundSpecs(playgroundFiles) {
  if (playgroundFiles.changedSpecs.length > 0 && !playgroundFiles.fallbackNeeded) {
    return playgroundFiles.changedSpecs.length <= MAX_PR_PLAYGROUND_SPECS
      ? [...new Set(playgroundFiles.changedSpecs)]
      : [PLAYGROUND_FALLBACK_SPEC];
  }
  if (playgroundFiles.changedSpecs.length > 0 && playgroundFiles.changedSpecs.length <= MAX_PR_PLAYGROUND_SPECS) {
    return [...new Set([...playgroundFiles.changedSpecs, PLAYGROUND_FALLBACK_SPEC])];
  }
  return playgroundFiles.changedSpecs.length > 0 || playgroundFiles.fallbackNeeded ? [PLAYGROUND_FALLBACK_SPEC] : [];
}

function finalizeTargets(targets, playgroundFiles) {
  if (targets.embed) {
    targets.embedSpecs = [...new Set([...DEFAULT_EMBED_SMOKE_SPECS, ...targets.embedSpecs])];
  }
  targets.playgroundSpecs = finalizePlaygroundSpecs(playgroundFiles);
  targets.installChrome =
    targets.embed || targets.ui || targets.metricCanvas || targets.platform || targets.playgroundSpecs.length > 0;
  return targets;
}

/** 将变更文件与事件类型映射为 PR CI build 任务路径感知目标。 */
export function selectPrBrowserTargets({
  eventName = 'pull_request',
  changedFiles = [],
  repoRoot = process.cwd(),
  fileExists = (relPath) => existsSync(resolve(repoRoot, relPath)),
} = {}) {
  if (eventName !== 'pull_request') return createFullTargets();
  const normalized = changedFiles.map((f) => f.replaceAll('\\', '/').trim()).filter(Boolean);
  const targets = createEmptyTargets();
  const playgroundFiles = { changedSpecs: [], fallbackNeeded: false };
  for (const filePath of normalized) {
    applyPackageImpacts(targets, filePath, fileExists);
    collectPlaygroundImpact(filePath, playgroundFiles, fileExists);
  }
  if (normalized.some((f) => INFRA_PATTERNS.some((pattern) => pattern.test(f)))) {
    return createFullTargets(finalizePlaygroundSpecs(playgroundFiles));
  }
  return finalizeTargets(targets, playgroundFiles);
}

/** 规范化 diff 基线引用：提交 SHA 直接保留，裸分支名优先匹配 origin/<branch> 或本地引用。 */
export function resolveDiffRef(baseRef) {
  if (!baseRef) return null;
  if (baseRef.includes('/') || /^[0-9a-f]{7,40}$/i.test(baseRef)) return baseRef;
  return `origin/${baseRef}`;
}

/** 读取相对 base branch 的变更文件清单；解析失败返回 null 以触发 fail-closed 全量兜底。 */
export function readDiffFiles(baseRef, repoRoot = process.cwd()) {
  const ref = resolveDiffRef(baseRef);
  if (!ref) return null;
  for (const args of [
    ['-c', 'core.quotepath=false', 'diff', '--name-only', `${ref}...HEAD`],
    ['-c', 'core.quotepath=false', 'diff', '--name-only', ref, 'HEAD'],
  ]) {
    try {
      const out = execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
      return out.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    } catch {
      // shallow clone fallback
    }
  }
  return null;
}

const VALUE_FLAGS = new Set(['--event', '--base', '--files', '--github-output']);

function takeNextArg(argv, index, inlineValue, flag) {
  if (!VALUE_FLAGS.has(flag)) throw new Error(`Unknown option: ${flag}`);
  if (inlineValue !== undefined) return { value: inlineValue, nextIndex: index };
  const value = argv[index + 1];
  if (value === undefined) throw new Error(`Missing value for ${flag}`);
  return { value, nextIndex: index + 1 };
}

/** 解析 select-pr-browser-targets CLI 参数。 */
export function parseSelectorArgs(argv, env = process.env) {
  const options = {
    eventName: env.GITHUB_EVENT_NAME ?? 'pull_request',
    baseRef: env.GITHUB_BASE_REF ?? '',
    files: null,
    githubOutput: env.GITHUB_OUTPUT ?? null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    const eq = token.indexOf('=');
    const flag = eq === -1 ? token : token.slice(0, eq);
    const { value, nextIndex } = takeNextArg(argv, i, eq === -1 ? undefined : token.slice(eq + 1), flag);
    i = nextIndex;
    if (flag === '--event') options.eventName = value;
    else if (flag === '--base') options.baseRef = value;
    else if (flag === '--files') options.files = value.split(',').map((s) => s.trim()).filter(Boolean);
    else if (flag === '--github-output') options.githubOutput = value;
  }
  return options;
}

/** 格式化为 GitHub Actions GITHUB_OUTPUT 行。 */
export function formatGithubOutputs(targets) {
  return [
    `packages_check=${targets.packagesCheck}`,
    `embed=${targets.embed}`,
    `embed_specs=${targets.embedSpecs.join(' ')}`,
    `ui=${targets.ui}`,
    `metric_canvas=${targets.metricCanvas}`,
    `platform=${targets.platform}`,
    `playground_specs=${targets.playgroundSpecs.join(' ')}`,
    `install_chrome=${targets.installChrome}`,
  ].join('\n');
}

function main() {
  const options = parseSelectorArgs(process.argv.slice(2));
  const changedFiles = options.files ?? (options.eventName === 'pull_request' ? readDiffFiles(options.baseRef) : []);
  const targets =
    options.eventName === 'pull_request' && changedFiles === null
      ? createFullTargets()
      : selectPrBrowserTargets({ eventName: options.eventName, changedFiles: changedFiles ?? [] });
  if (options.githubOutput) {
    appendFileSync(options.githubOutput, `${formatGithubOutputs(targets)}\n`, 'utf8');
  }
  console.log(JSON.stringify(targets));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
