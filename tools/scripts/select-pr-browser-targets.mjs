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
  /^tsconfig(?:\.[^/]+)?\.json$/,
  /^\.github\//,
  /^tools\/package-build\//,
  /^tools\/scripts\/(?:select-pr-browser-targets|check-ci-results)\./,
];

const PACKAGE_IMPACTS = [
  {
    prefix: 'packages/page/',
    targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true },
  },
  {
    prefix: 'packages/data-execution/',
    targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true },
  },
  {
    prefix: 'packages/engine/',
    targets: { packagesCheck: true, embed: true, metricCanvas: true, platform: true },
  },
  { prefix: 'packages/application-runtime/', targets: { packagesCheck: true, platform: true } },
  { prefix: 'packages/ui/', targets: { packagesCheck: true, ui: true, platform: true } },
  {
    prefix: 'packages/metric-canvas/',
    targets: { packagesCheck: true, metricCanvas: true, platform: true },
  },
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

const INITIAL_STATE = 'packages/engine/runtime-ui/src/surface/initial-state/';
const PREPARE_FILTERS = `${INITIAL_STATE}prepare-filters.ts`;
const URL_NAVIGATION_FILES = new Set([
  'packages/engine/runtime/src/filter-state/url.ts',
  'packages/engine/runtime-ui/src/url-search.ts',
  'packages/engine/runtime-ui/src/initial-filter-input.ts',
  'packages/engine/runtime-ui/src/filters/initial-filter-input.ts',
  `${INITIAL_STATE}filter-input.ts`,
  PREPARE_FILTERS,
  'packages/engine/runtime-ui/src/surface/url-param-sync.ts',
  'packages/engine/runtime-ui/src/surface/filter-search-policy.ts',
  'packages/embed/src/browser-navigation.ts',
  'packages/embed/src/initial-search.ts',
]);
const SHARED_FILTER_FILES = new Set([
  PREPARE_FILTERS,
  'packages/engine/runtime-ui/src/surface/session-runtime-binding.ts',
  'packages/engine/runtime-ui/src/header-shared-adapt.ts',
  'packages/engine/runtime-ui/src/header-shared-state.ts',
  'packages/engine/runtime-ui/src/filter-state.ts',
  'packages/engine/runtime-ui/src/filters/filter-changes.ts',
  'packages/engine/runtime/src/filter-state.ts',
  'packages/engine/runtime-ui/src/surface/ioc-navigation-controller.ts',
]);
const REPORT_EXPORT_FILES = new Set([
  'packages/engine/runtime-ui/src/export-controller.ts',
  'packages/engine/runtime-ui/src/surface/export-controller.ts',
  'packages/engine/runtime-ui/src/export/task-lifecycle.ts',
  'packages/engine/runtime-ui/src/surface/page-export.ts',
  'packages/engine/runtime-ui/src/ExportView.svelte',
  'packages/engine/runtime-ui/src/export/ExportView.svelte',
  'packages/engine/runtime-ui/src/export-render-state.ts',
  'packages/engine/runtime-ui/src/export/export-render-state.ts',
]);
const PLATFORM_SDK_RE =
  /^apps\/platform\/(?:src\/embed\/|tests\/embed\/|scripts\/pack-workbench-embed\.mjs$|playwright\.embed\.config\.ts$)/;

const BEHAVIOR_CHAIN_IMPACTS = [
  {
    matches: (filePath) =>
      URL_NAVIGATION_FILES.has(filePath) ||
      filePath.startsWith('packages/embed/src/browser-navigation/'),
    embed: true,
    embedSpecs: ['url-cleanup.spec.ts'],
    playgroundSpecs: [
      'tests/filters/url-input-cleanup.browser.ts',
      'tests/filters/region-url.browser.ts',
    ],
  },
  {
    matches: (filePath) => SHARED_FILTER_FILES.has(filePath),
    embed: true,
    embedSpecs: ['url-cleanup.spec.ts'],
    playgroundSpecs: [
      'tests/ioc-header/ioc-office-drill.browser.ts',
      'tests/ioc-header/contract-overview-map.browser.ts',
    ],
  },
  {
    matches: (filePath) =>
      REPORT_EXPORT_FILES.has(filePath) ||
      (filePath.startsWith('packages/engine/runtime-ui/src/report-export/') &&
        !filePath.endsWith('.md')),
    embed: true,
    embedSpecs: ['report-image.spec.ts', 'report-pdf.spec.ts'],
    playgroundSpecs: ['tests/report/report-pdf-fidelity.browser.ts'],
  },
  {
    matches: (filePath) =>
      filePath === 'packages/engine/runtime-ui/src/initial-tabs.ts' ||
      filePath === 'packages/engine/runtime-ui/src/surface/initial-tabs.ts' ||
      filePath === `${INITIAL_STATE}initial-tabs.ts` ||
      filePath === 'packages/page/src/components/tab-state.ts',
    embed: true,
    embedSpecs: ['url-cleanup.spec.ts'],
    playgroundSpecs: ['tests/charts/metric-card-select-tab.browser.ts'],
  },
  {
    matches: (filePath) =>
      filePath === PREPARE_FILTERS || filePath === `${INITIAL_STATE}period-defaults.ts`,
    playgroundSpecs: ['tests/filters/business-result-slow-period.browser.ts'],
  },
  {
    matches: (filePath) =>
      /^packages\/embed\/examples\/(?:query|ai-summary|report)\.(?:html|mjs)$/.test(filePath),
    embed: true,
    embedSpecs: ['embed.spec.ts'],
  },
  {
    matches: (filePath) => /^packages\/embed\/examples\/navigation\.(?:html|mjs)$/.test(filePath),
    embed: true,
    embedSpecs: ['host-export-permission.spec.ts'],
  },
  {
    matches: (filePath) => PLATFORM_SDK_RE.test(filePath),
    platform: true,
    platformEmbed: true,
    requiredFiles: ['apps/platform/tests/embed/workbench-embed.browser.ts'],
  },
];

export function createFullTargets(playgroundSpecs = [], extraEmbedSpecs = []) {
  return {
    packagesCheck: true,
    embed: true,
    embedSpecs: [...new Set([...DEFAULT_EMBED_SMOKE_SPECS, ...extraEmbedSpecs])],
    ui: true,
    metricCanvas: true,
    platform: true,
    platformEmbed: true,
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
    platformEmbed: false,
    playgroundSpecs: [],
    installChrome: false,
  };
}

function applyPackageImpacts(targets, filePath, fileExists) {
  for (const rule of PACKAGE_IMPACTS) {
    if (!filePath.startsWith(rule.prefix)) {
      continue;
    }
    for (const [key, enabled] of Object.entries(rule.targets)) {
      if (enabled) {
        targets[key] = true;
      }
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

function requiredPaths(chain) {
  return [
    ...(chain.embedSpecs ?? []).map((spec) => `packages/embed/tests/browser/${spec}`),
    ...(chain.playgroundSpecs ?? []).map((spec) => `apps/playground/${spec}`),
    ...(chain.requiredFiles ?? []),
  ];
}

function applyBehaviorChainImpacts(targets, playgroundFiles, filePath, fileExists) {
  for (const chain of BEHAVIOR_CHAIN_IMPACTS) {
    const required = requiredPaths(chain);
    if (required.includes(filePath) && !fileExists(filePath)) {
      throw new Error(`Missing required suite: ${filePath}`);
    }
    if (!chain.matches(filePath)) {
      continue;
    }
    if (chain.embed) {
      targets.embed = true;
    }
    if (chain.platform) {
      targets.platform = true;
    }
    if (chain.platformEmbed) {
      targets.platformEmbed = true;
    }
    const missing = required.filter((path) => !fileExists(path));
    if (missing.length) {
      throw new Error(`${filePath} requires missing suites: ${missing.join(', ')}`);
    }
    targets.embedSpecs.push(...(chain.embedSpecs ?? []));
    playgroundFiles.requiredSpecs.push(...(chain.playgroundSpecs ?? []));
  }
}

export function playgroundBatches(specs) {
  const batches = [];
  for (let start = 0; start < specs.length; start += MAX_PR_PLAYGROUND_SPECS) {
    batches.push(specs.slice(start, start + MAX_PR_PLAYGROUND_SPECS));
  }
  return batches;
}

function resolveBasePlaygroundSpecs(uniqueChanged, fallbackNeeded) {
  if (uniqueChanged.length > 0 && !fallbackNeeded) {
    return uniqueChanged.length <= MAX_PR_PLAYGROUND_SPECS
      ? uniqueChanged
      : [PLAYGROUND_FALLBACK_SPEC];
  }
  if (uniqueChanged.length > 0 && uniqueChanged.length <= MAX_PR_PLAYGROUND_SPECS) {
    return [...uniqueChanged, PLAYGROUND_FALLBACK_SPEC];
  }
  if (uniqueChanged.length > 0 || fallbackNeeded) {
    return [PLAYGROUND_FALLBACK_SPEC];
  }
  return [];
}

function finalizePlaygroundSpecs(playgroundFiles) {
  const uniqueChanged = [...new Set(playgroundFiles.changedSpecs)];
  const baseSpecs = resolveBasePlaygroundSpecs(uniqueChanged, playgroundFiles.fallbackNeeded);
  return [...new Set([...baseSpecs, ...playgroundFiles.requiredSpecs])];
}

function finalizeTargets(targets, playgroundFiles) {
  if (targets.embed) {
    targets.embedSpecs = [...new Set([...DEFAULT_EMBED_SMOKE_SPECS, ...targets.embedSpecs])];
  }
  targets.playgroundSpecs = finalizePlaygroundSpecs(playgroundFiles);
  targets.installChrome =
    targets.embed ||
    targets.ui ||
    targets.metricCanvas ||
    targets.platform ||
    targets.platformEmbed ||
    targets.playgroundSpecs.length > 0;
  return targets;
}

/** 将变更文件与事件类型映射为 PR CI build 任务路径感知目标。 */
export function selectPrBrowserTargets({
  eventName = 'pull_request',
  changedFiles = [],
  repoRoot = process.cwd(),
  fileExists = (relPath) => existsSync(resolve(repoRoot, relPath)),
} = {}) {
  if (eventName !== 'pull_request') {
    return createFullTargets();
  }
  if (changedFiles === null) {
    const missing = BEHAVIOR_CHAIN_IMPACTS.flatMap(requiredPaths).filter(
      (path) => !fileExists(path),
    );
    if (missing.length) {
      throw new Error(`Unknown PR diff requires missing suites: ${missing.join(', ')}`);
    }
    return createFullTargets(
      [...new Set(BEHAVIOR_CHAIN_IMPACTS.flatMap((chain) => chain.playgroundSpecs ?? []))],
      BEHAVIOR_CHAIN_IMPACTS.flatMap((chain) => chain.embedSpecs ?? []),
    );
  }
  const normalized = changedFiles.map((f) => f.replaceAll('\\', '/').trim()).filter(Boolean);
  const targets = createEmptyTargets();
  const playgroundFiles = { changedSpecs: [], requiredSpecs: [], fallbackNeeded: false };
  for (const filePath of normalized) {
    applyPackageImpacts(targets, filePath, fileExists);
    applyBehaviorChainImpacts(targets, playgroundFiles, filePath, fileExists);
    collectPlaygroundImpact(filePath, playgroundFiles, fileExists);
  }
  if (normalized.some((f) => INFRA_PATTERNS.some((pattern) => pattern.test(f)))) {
    return createFullTargets(finalizePlaygroundSpecs(playgroundFiles), targets.embedSpecs);
  }
  return finalizeTargets(targets, playgroundFiles);
}

/** 规范化 diff 基线引用：提交 SHA 直接保留，裸分支名优先匹配 origin/<branch> 或本地引用。 */
export function resolveDiffRef(baseRef) {
  if (!baseRef) {
    return null;
  }
  if (baseRef.includes('/') || /^[0-9a-f]{7,40}$/i.test(baseRef)) {
    return baseRef;
  }
  return `origin/${baseRef}`;
}

/** 读取相对 base branch 的变更文件清单；解析失败返回 null 以触发 fail-closed 全量兜底。 */
export function readDiffFiles(baseRef, repoRoot = process.cwd()) {
  const ref = resolveDiffRef(baseRef);
  if (!ref) {
    return null;
  }
  for (const args of [
    ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', `${ref}...HEAD`],
    ['-c', 'core.quotepath=false', 'diff', '--name-only', '--no-renames', ref, 'HEAD'],
  ]) {
    try {
      const out = execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
      return out
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      // shallow clone fallback
    }
  }
  return null;
}

const VALUE_FLAGS = new Set(['--event', '--base', '--files', '--github-output']);

function takeNextArg(argv, index, inlineValue, flag) {
  if (!VALUE_FLAGS.has(flag)) {
    throw new Error(`Unknown option: ${flag}`);
  }
  if (inlineValue !== undefined) {
    return { value: inlineValue, nextIndex: index };
  }
  const value = argv[index + 1];
  if (value === undefined) {
    throw new Error(`Missing value for ${flag}`);
  }
  return { value, nextIndex: index + 1 };
}

function applySelectorFlag(options, flag, value) {
  if (flag === '--event') {
    options.eventName = value;
    return;
  }
  if (flag === '--base') {
    options.baseRef = value;
    return;
  }
  if (flag === '--files') {
    options.files = value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return;
  }
  if (flag === '--github-output') {
    options.githubOutput = value;
  }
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
    const { value, nextIndex } = takeNextArg(
      argv,
      i,
      eq === -1 ? undefined : token.slice(eq + 1),
      flag,
    );
    i = nextIndex;
    applySelectorFlag(options, flag, value);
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
    `platform_embed=${targets.platformEmbed}`,
    `playground_batch_size=${MAX_PR_PLAYGROUND_SPECS}`,
    `playground_specs=${targets.playgroundSpecs.join(' ')}`,
    `install_chrome=${targets.installChrome}`,
  ].join('\n');
}

function main() {
  const options = parseSelectorArgs(process.argv.slice(2));
  const changedFiles =
    options.files ?? (options.eventName === 'pull_request' ? readDiffFiles(options.baseRef) : []);
  const targets = selectPrBrowserTargets({ eventName: options.eventName, changedFiles });
  if (options.githubOutput) {
    appendFileSync(options.githubOutput, `${formatGithubOutputs(targets)}\n`, 'utf8');
  }
  process.stdout.write(`${JSON.stringify(targets)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
