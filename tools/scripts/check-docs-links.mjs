import { existsSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const FENCE_RE = /^\s*(?<marker>```|~~~)/;
const MD_LINK_RE = /\[[^\]]*\]\((?<target>[^)#\s]+)(?:#[^)]*)?\)/g;
const REPO_CODE_PATH_RE =
  /`(?<ref>(?:packages|apps|tools|docs|contracts|pages|tests)\/[A-Za-z0-9_.\-/]+\.(?:ts|svelte|mjs|js|py|json|md|yaml))`/g;
const LOCAL_SRC_FILE_RE = /`(?<ref>[A-Za-z0-9_.\-/]+\.(?:ts|svelte|mjs|js))`/g;
const PNPM_CMD_RE = /`pnpm\s+(?<cmd>[a-z][a-z0-9:_-]*)(?:\s|`)/g;

const MATERIALIZED_PREFIXES = [
  'contracts/metriccanvas/authoring/',
  'contracts/metriccanvas/page/reference/',
  'contracts/metriccanvas/page/conformance/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-metadata/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/page-patterns/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/authoring-knowledge/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/example-guides/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/references/governed/',
  'metriccanvas-authoring/skill/metriccanvas-local-authoring/scripts/',
];

const PNPM_BUILTINS = new Set([
  'add',
  'audit',
  'config',
  'dlx',
  'env',
  'exec',
  'install',
  'link',
  'list',
  'ls',
  'outdated',
  'pack',
  'prune',
  'publish',
  'rebuild',
  'remove',
  'run',
  'store',
  'uninstall',
  'unlink',
  'update',
  'version',
  'why',
]);

const COMMAND_CHECK_ROOTS = new Set([
  'README.md',
  'ARCHITECTURE.md',
  'AGENTS.md',
  'docs/onboarding.md',
]);

function normalizePosix(p) {
  return p.replaceAll('\\', '/').replace(/^\.\//, '');
}

function nextFence(current, line) {
  const match = line.match(FENCE_RE);
  if (!match) {
    return { inFence: current !== null, marker: current, toggled: false };
  }
  if (current === null) {
    return { inFence: true, marker: match.groups.marker, toggled: true };
  }
  if (current === match.groups.marker) {
    return { inFence: false, marker: null, toggled: true };
  }
  return { inFence: true, marker: current, toggled: false };
}

function isMaterializedRepoPath(repoRel) {
  return MATERIALIZED_PREFIXES.some((prefix) => repoRel.startsWith(prefix));
}

function shouldSkipLinkTarget(target) {
  if (/^(?:https?:|mailto:|file:|#|<|\/)/.test(target)) {
    return true;
  }
  if (target.includes('*') || target.includes('...')) {
    return true;
  }
  return false;
}

export function findBrokenLinkViolations(filePath, content, root) {
  const docPath = normalizePosix(filePath);
  const docDir = dirname(resolve(root, docPath));
  const violations = [];
  let fence = null;
  const lines = content.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const state = nextFence(fence, line);
    fence = state.marker;
    if (state.toggled || state.inFence) {
      continue;
    }

    for (const match of line.matchAll(MD_LINK_RE)) {
      const target = match.groups.target.trim();
      if (shouldSkipLinkTarget(target)) {
        continue;
      }
      const resolved = resolve(docDir, target);
      const repoRel = normalizePosix(relative(root, resolved));
      if (isMaterializedRepoPath(repoRel)) {
        continue;
      }
      if (!existsSync(resolved)) {
        violations.push({
          rule: 'broken-relative-link',
          path: docPath,
          line: idx + 1,
          target,
          excerpt: line.trim(),
        });
      }
    }
  }
  return violations;
}

function isTemplatePath(ref) {
  return ref.includes('<') || ref.includes('*') || ref.includes('...');
}

const BULLET_LINE_RE = /^\s*[-*]\s+/;

function checkColocatedFileRefs({ docPath, docDir, root }, line, lineNumber, violations) {
  if (docPath.endsWith('/assets/README.md')) {
    return;
  }
  const isBullet = BULLET_LINE_RE.test(line);
  for (const match of line.matchAll(LOCAL_SRC_FILE_RE)) {
    const ref = match.groups.ref;
    if (isTemplatePath(ref) || ref.startsWith('packages/') || ref.startsWith('apps/')) {
      continue;
    }
    if (!isBullet && !ref.includes('/')) {
      continue;
    }
    if (existsSync(resolve(docDir, ref)) || existsSync(resolve(root, ref))) {
      continue;
    }
    violations.push({
      rule: 'stale-source-path',
      path: docPath,
      line: lineNumber,
      target: ref,
      excerpt: line.trim(),
    });
  }
}

export function findStaleSourcePathViolations(filePath, content, root) {
  const docPath = normalizePosix(filePath);
  const docDir = dirname(resolve(root, docPath));
  const isColocatedSrcReadme = /^packages\/.+\/src\/.+\/README\.md$/.test(docPath);
  const violations = [];
  let fence = null;
  const lines = content.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const state = nextFence(fence, line);
    fence = state.marker;
    if (state.toggled || state.inFence) {
      continue;
    }

    for (const match of line.matchAll(REPO_CODE_PATH_RE)) {
      const ref = match.groups.ref;
      if (isTemplatePath(ref) || isMaterializedRepoPath(ref)) {
        continue;
      }
      if (existsSync(resolve(root, ref)) || existsSync(resolve(docDir, ref))) {
        continue;
      }
      violations.push({
        rule: 'stale-source-path',
        path: docPath,
        line: idx + 1,
        target: ref,
        excerpt: line.trim(),
      });
    }

    if (isColocatedSrcReadme) {
      checkColocatedFileRefs({ docPath, docDir, root }, line, idx + 1, violations);
    }
  }
  return violations;
}

export function isCommandCheckedDoc(filePath) {
  const normalized = normalizePosix(filePath);
  return COMMAND_CHECK_ROOTS.has(normalized) || normalized.startsWith('docs/agents/');
}

export function findUnknownCommandViolations(filePath, content, validScripts) {
  const docPath = normalizePosix(filePath);
  if (!validScripts || !isCommandCheckedDoc(docPath)) {
    return [];
  }
  const violations = [];
  let fence = null;
  const lines = content.split(/\r?\n/);

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const state = nextFence(fence, line);
    fence = state.marker;
    if (state.toggled || state.inFence) {
      continue;
    }

    for (const match of line.matchAll(PNPM_CMD_RE)) {
      const cmd = match.groups.cmd;
      if (PNPM_BUILTINS.has(cmd) || validScripts.has(cmd)) {
        continue;
      }
      violations.push({
        rule: 'unknown-pnpm-script',
        path: docPath,
        line: idx + 1,
        target: cmd,
        excerpt: line.trim(),
      });
    }
  }
  return violations;
}
