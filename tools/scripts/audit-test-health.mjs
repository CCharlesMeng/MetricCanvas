import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  collectWorkspaceTestFiles,
  evaluateStaticTestRules,
  LEDGER_PATH,
  normalizePath,
  SKIP_DIRS,
} from './check-test-governance.mjs';
const PACKAGE_SCOPES = [
  { name: 'packages/page', src: 'packages/page/src', tests: 'packages/page/tests' },
  {
    name: 'packages/data-execution',
    src: 'packages/data-execution/src',
    tests: 'packages/data-execution/tests',
  },
  {
    name: 'packages/engine/runtime',
    src: 'packages/engine/runtime/src',
    tests: 'packages/engine/runtime/tests',
  },
  {
    name: 'packages/engine/data-gateway',
    src: 'packages/engine/data-gateway/src',
    tests: 'packages/engine/data-gateway/tests',
  },
  {
    name: 'packages/engine/widgets',
    src: 'packages/engine/widgets/src',
    tests: 'packages/engine/widgets/tests',
  },
  {
    name: 'packages/engine/runtime-ui',
    src: 'packages/engine/runtime-ui/src',
    tests: 'packages/engine/runtime-ui/tests',
  },
  { name: 'packages/ui', src: 'packages/ui/src', tests: 'packages/ui/tests' },
  {
    name: 'packages/metric-canvas',
    src: 'packages/metric-canvas/src',
    tests: 'packages/metric-canvas/tests',
  },
  { name: 'packages/embed', src: 'packages/embed/src', tests: 'packages/embed/tests' },
  {
    name: 'packages/application-runtime',
    src: 'packages/application-runtime/src',
    tests: 'packages/application-runtime/tests',
  },
  { name: 'apps/platform', src: 'apps/platform/src', tests: 'apps/platform/tests' },
  { name: 'apps/playground', src: 'apps/playground/src', tests: 'apps/playground/tests' },
];

function walkFiles(cwd, relativeDir, predicate) {
  const full = resolve(cwd, relativeDir);
  if (!existsSync(full)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(full, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) {
      continue;
    }
    const rel = normalizePath(join(relativeDir, entry.name));
    if (entry.isDirectory()) {
      results.push(...walkFiles(cwd, rel, predicate));
      continue;
    }
    if (entry.isFile() && predicate(rel)) {
      results.push(rel);
    }
  }
  return results;
}

export function auditPackageDensity(cwd) {
  return PACKAGE_SCOPES.map((scope) => {
    const srcCount = walkFiles(
      cwd,
      scope.src,
      (p) => /\.(?:ts|svelte|js|mjs)$/.test(p) && !p.endsWith('.d.ts'),
    ).length;
    const vitestCount = walkFiles(cwd, scope.tests, (p) => /\.test\.ts$/.test(p)).length;
    const playwrightCount = walkFiles(cwd, scope.tests, (p) =>
      /\.(?:spec|browser)\.ts$/.test(p),
    ).length;
    const legacyMjsCount = walkFiles(cwd, scope.tests, (p) =>
      /(?:[-.]browser)\.mjs$/.test(p),
    ).length;
    const totalTests = vitestCount + playwrightCount + legacyMjsCount;
    const ratio = srcCount > 0 ? Number((totalTests / srcCount).toFixed(2)) : 0;
    return {
      name: scope.name,
      srcCount,
      vitestCount,
      playwrightCount,
      legacyMjsCount,
      ratio,
    };
  });
}

export function auditPagesInventory(cwd) {
  const jsonFiles = walkFiles(cwd, 'pages', (p) => p.endsWith('.json'));
  let temporary = 0;
  let deprecatedRootKeys = 0;
  let minorLt100 = 0;
  for (const file of jsonFiles) {
    if (file.startsWith('pages/temporary/')) {
      temporary += 1;
    }
    const doc = JSON.parse(readFileSync(resolve(cwd, file), 'utf8'));
    if (doc.iocHeader || doc.dashboardToolbar) {
      deprecatedRootKeys += 1;
    }
    if (typeof doc.schemaVersion === 'string' && doc.schemaVersion.startsWith('6.')) {
      const minor = Number.parseInt(doc.schemaVersion.slice(2), 10);
      if (!Number.isNaN(minor) && minor < 100) {
        minorLt100 += 1;
      }
    }
  }
  return { total: jsonFiles.length, temporary, deprecatedRootKeys, minorLt100 };
}

export function buildTestHealthAudit(cwd = process.cwd()) {
  const allTests = collectWorkspaceTestFiles(cwd);
  const vitestFiles = allTests.filter((p) => /\.test\.ts$/.test(p)).length;
  const playwrightFiles = allTests.filter((p) => /\.(?:spec|browser)\.ts$/.test(p)).length;
  const legacyBrowserMjs = allTests.filter((p) => /(?:[-.]browser)\.mjs$/.test(p)).length;
  const density = auditPackageDensity(cwd);
  const pages = auditPagesInventory(cwd);
  const entries = allTests.map((p) => ({
    path: p,
    content: readFileSync(resolve(cwd, p), 'utf8'),
  }));
  const ledger = JSON.parse(readFileSync(resolve(cwd, LEDGER_PATH), 'utf8'));
  const staticCheck = evaluateStaticTestRules(entries, ledger.debt ?? {});
  return {
    density,
    hotspots: density.filter(
      (row) => row.ratio > 1.5 || (row.srcCount > 0 && row.vitestCount + row.playwrightCount === 0),
    ),
    pages,
    snapshot: {
      vitestFiles,
      playwrightFiles,
      legacyBrowserMjs,
      pagesJsonTotal: pages.total,
      pagesTemporary: pages.temporary,
      pagesDeprecatedRootKeys: pages.deprecatedRootKeys,
    },
    staticSummary: {
      waitForTimeoutCount: staticCheck.waitForTimeoutCount,
      browserSetTimeoutCount: staticCheck.browserSetTimeoutCount,
      violations: staticCheck.violations.length,
    },
  };
}

function readHeadSha(cwd) {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' }).trim();
}

export function formatAuditSummary(audit) {
  const lines = [
    '=== MetricCanvas Test Health Audit ===',
    `Vitest: ${audit.snapshot.vitestFiles} | Playwright: ${audit.snapshot.playwrightFiles} | Legacy .mjs: ${audit.snapshot.legacyBrowserMjs}`,
    `Pages JSON: ${audit.pages.total} (temporary=${audit.pages.temporary}, deprecatedRoot=${audit.pages.deprecatedRootKeys}, <6.100=${audit.pages.minorLt100})`,
    `Flake debt: waitForTimeout=${audit.staticSummary.waitForTimeoutCount}, browserSetTimeout=${audit.staticSummary.browserSetTimeoutCount}`,
    'Density hotspots (ratio > 1.5 or 0 tests):',
    ...audit.hotspots.map(
      (row) =>
        `  - ${row.name}: src=${row.srcCount}, vitest=${row.vitestCount}, pw=${row.playwrightCount}, mjs=${row.legacyMjsCount}, ratio=${row.ratio}`,
    ),
  ];
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  const cwd = process.cwd();
  const audit = buildTestHealthAudit(cwd);
  process.stdout.write(`${formatAuditSummary(audit)}\n`);
  if (argv.includes('--write-ledger')) {
    const ledgerPath = resolve(cwd, LEDGER_PATH);
    const ledger = JSON.parse(readFileSync(ledgerPath, 'utf8'));
    const updated = {
      ...ledger,
      lastAuditAt: new Date().toISOString(),
      lastAuditCommit: readHeadSha(cwd),
      snapshot: audit.snapshot,
    };
    writeFileSync(ledgerPath, `${JSON.stringify(updated, null, 2)}\n`);
    process.stdout.write(`Updated ${LEDGER_PATH} at ${updated.lastAuditCommit}.\n`);
  }
}

const isDirectRun =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  main();
}
