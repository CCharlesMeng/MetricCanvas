import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import {
  findBrokenLinkViolations,
  findStaleSourcePathViolations,
  findUnknownCommandViolations,
} from './check-docs-links.mjs';
import {
  checkDocsConsistency,
  evaluateDocsConsistency,
  findLegacyTermViolations,
  findNavUrlRuleViolations,
  findVersionDriftViolations,
  formatDocsConsistencyReport,
  isExcludedDocPath,
  parseProhibitedLegacyTerms,
  parseVersionBounds,
} from './check-docs-consistency.mjs';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

test('parseProhibitedLegacyTerms extracts legacy aliases dynamically from CONTEXT.md', () => {
  const contextMd = readFileSync(resolve(REPO_ROOT, 'CONTEXT.md'), 'utf8');
  const terms = parseProhibitedLegacyTerms(contextMd);
  const byTerm = new Map(terms.map((item) => [item.term, item]));

  assert.ok(byTerm.has('Canvas'), 'expected old app name Canvas');
  assert.equal(byTerm.get('Canvas').kind, '旧应用名');
  assert.deepEqual(byTerm.get('Canvas').preferred, ['页面试验场']);

  assert.ok(byTerm.has('宿主'), 'expected old term 宿主');
  assert.equal(byTerm.get('宿主').kind, '旧称');
  assert.deepEqual(byTerm.get('宿主').preferred, ['集成应用', '集成门户']);

  assert.ok(byTerm.has('临时口径'));
  assert.ok(byTerm.has('派生度量模板'));
  assert.ok(byTerm.has('口径卡'));
});

test('parseProhibitedLegacyTerms fails closed when no legacy aliases exist', () => {
  assert.throws(() => parseProhibitedLegacyTerms('# Empty glossary\n'), /Failed to extract/);
});

test('parseVersionBounds reads PAGE_SCHEMA_MAJOR and CURRENT_MINOR from version-bounds.ts', () => {
  const boundsSource = readFileSync(
    resolve(REPO_ROOT, 'packages/page/src/version-bounds.ts'),
    'utf8',
  );
  const parsed = parseVersionBounds(boundsSource);
  assert.equal(parsed.major, 6);
  assert.ok(Number.isInteger(parsed.minor) && parsed.minor >= 142);
  assert.equal(parsed.current, `${parsed.major}.${parsed.minor}`);

  assert.throws(() => parseVersionBounds('export const OTHER = 1;'), /Failed to parse/);
});

test('isExcludedDocPath skips glossary and historical/process directories', () => {
  assert.equal(isExcludedDocPath('CONTEXT.md'), true);
  assert.equal(isExcludedDocPath('docs/archive/old.md'), true);
  assert.equal(isExcludedDocPath('docs/changelog/page-metadata.md'), true);
  assert.equal(isExcludedDocPath('docs/adr/0001-sample.md'), true);
  assert.equal(isExcludedDocPath('docs/plan/2026-01-01-plan.md'), true);
  assert.equal(isExcludedDocPath('docs/evidence/README.md'), true);

  assert.equal(isExcludedDocPath('README.md'), false);
  assert.equal(isExcludedDocPath('ARCHITECTURE.md'), false);
  assert.equal(isExcludedDocPath('docs/runtime-architecture.md'), false);
  assert.equal(isExcludedDocPath('docs/agents/golden-templates.md'), false);
  assert.equal(isExcludedDocPath('docs/page-metadata/page.md'), false);
});

test('findLegacyTermViolations flags genuine legacy terms while honoring context guards', () => {
  const terms = parseProhibitedLegacyTerms(
    [
      '**页面试验场 (Page Playground)**:',
      '_Avoid_: Canvas（旧应用名）',
      '**集成应用 (Integrating Application)**:',
      '_Avoid_: 宿主（旧称）',
    ].join('\n'),
  );

  const sample = [
    '# 架构说明',
    'MetricCanvas 使用 OffscreenCanvas 与 <canvas> 渲染，搭建画布 (Building Canvas) 不单独建渲染器。',
    '路径 `docs/host-contract.md` 或 [链接](docs/host-contract.md) 与 `Canvas` 标识符不误报。',
    '避免使用旧称「宿主」，统一改称集成应用。',
    '```ts',
    '// 宿主 与 Canvas 在代码块内不误报',
    'const name = "Canvas";',
    '```',
    '平台与 Canvas 共用同一网关。',
    '空值规则避免宿主再次解释时区。',
  ].join('\n');

  const violations = findLegacyTermViolations('docs/sample.md', sample, terms);
  assert.equal(violations.length, 2);
  assert.deepEqual(
    violations.map((v) => ({ line: v.line, term: v.term })),
    [
      { line: 9, term: 'Canvas' },
      { line: 10, term: '宿主' },
    ],
  );
});

test('findVersionDriftViolations catches stale current-version claims without historical false positives', () => {
  const bounds = { major: 6, minor: 142, current: '6.142' };
  const sample = [
    '# 协议说明',
    '自 6.124 起支持联动清空；6.5 兼容读取与 5.x 迁移见 ADR-0051。',
    '6.2 交付当时的作者版本为 6.2。',
    '目标版本为支持某业务 Schema 6.141 的 Embed。',
    '当前版本为 6.142，新文档应遵循最新规范。',
    '当前协议版本：6.140。',
    '当前 schemaVersion: "6.139"',
    '当前作者版本示例：',
    '```json',
    '{ "schemaVersion": "6.138" }',
    '```',
    '历史 6.15 示例保留原版本：',
    '```json',
    '{ "schemaVersion": "6.15" }',
    '```',
  ].join('\n');

  const violations = findVersionDriftViolations('docs/sample.md', sample, bounds);
  assert.deepEqual(
    violations.map((v) => ({ line: v.line, found: v.found, expected: v.expected })),
    [
      { line: 6, found: '6.140', expected: '6.142' },
      { line: 7, found: '6.139', expected: '6.142' },
      { line: 10, found: '6.138', expected: '6.142' },
    ],
  );
});

test('checkDocsConsistency works end-to-end against a temporary workspace', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'docs-consistency-'));
  try {
    mkdirSync(join(tempDir, 'packages/page/src'), { recursive: true });
    mkdirSync(join(tempDir, 'docs/archive'), { recursive: true });
    writeFileSync(
      join(tempDir, 'CONTEXT.md'),
      '**页面试验场**:\n_Avoid_: Canvas（旧应用名）\n**集成应用**:\n_Avoid_: 宿主（旧称）\n',
    );
    writeFileSync(
      join(tempDir, 'packages/page/src/version-bounds.ts'),
      'export const PAGE_SCHEMA_MAJOR = 6;\nexport const CURRENT_MINOR = 142;\n',
    );
    writeFileSync(join(tempDir, 'README.md'), '当前版本 6.142，面向集成应用与页面试验场。\n');
    writeFileSync(join(tempDir, 'docs/archive/old.md'), 'Canvas 与 宿主，当前版本 6.1。\n');

    const okResult = checkDocsConsistency({ root: tempDir });
    assert.equal(okResult.ok, true);
    assert.equal(okResult.checkedFiles, 1);
    assert.match(formatDocsConsistencyReport(okResult), /0 violation\(s\)/);

    writeFileSync(join(tempDir, 'docs/guide.md'), '当前协议版本为 6.100，由宿主管理。\n');
    const badResult = checkDocsConsistency({ root: tempDir });
    assert.equal(badResult.ok, false);
    assert.equal(badResult.violations.length, 2);
    const report = formatDocsConsistencyReport(badResult);
    assert.match(report, /\[prohibited-legacy-term\] docs\/guide\.md:1/);
    assert.match(report, /\[schema-version-drift\] docs\/guide\.md:1/);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('evaluateDocsConsistency skips excluded docs even when passed explicitly', () => {
  const result = evaluateDocsConsistency(
    [{ path: 'docs/adr/0001.md', content: '宿主 当前版本 6.1' }],
    {
      prohibitedTerms: [{ term: '宿主', kind: '旧称', preferred: ['集成应用'] }],
      versionBounds: { major: 6, minor: 142, current: '6.142' },
    },
  );
  assert.equal(result.ok, true);
  assert.equal(result.checkedFiles, 0);
});

test('detects broken relative links, stale source paths, and unknown pnpm scripts', () => {
  const tempDir = mkdtempSync(join(tmpdir(), 'docs-links-'));
  try {
    mkdirSync(join(tempDir, 'packages/core/src/mod'), { recursive: true });
    mkdirSync(join(tempDir, 'docs'), { recursive: true });
    writeFileSync(join(tempDir, 'packages/core/src/mod/real.ts'), 'export const ok = 1;\n');
    writeFileSync(join(tempDir, 'docs/existing.md'), '# ok\n');

    const linkMd = [
      'Valid [doc](existing.md) and [mirror](../contracts/metriccanvas/page/reference/page.md).',
      'Broken [missing](missing-doc.md).',
      '```md',
      '[ignored-in-fence](not-real.md)',
      '```',
    ].join('\n');
    const brokenLinks = findBrokenLinkViolations('docs/guide.md', linkMd, tempDir);
    assert.deepEqual(
      brokenLinks.map((v) => ({ line: v.line, target: v.target })),
      [{ line: 2, target: 'missing-doc.md' }],
    );

    const pageMetaBroken = findBrokenLinkViolations(
      'docs/page-metadata/filters.md',
      'Bad [bare](examples/sample.json) vs good [repo](../../contracts/metriccanvas/page/reference/examples/sample.json).',
      tempDir,
    );
    assert.deepEqual(
      pageMetaBroken.map((v) => ({ line: v.line, target: v.target })),
      [{ line: 1, target: 'examples/sample.json' }],
    );

    const readmeMd = [
      '- `real.ts`：存在的模块。',
      '- `ghost.ts`：已删除的模块。',
      '主入口：`packages/core/src/mod/real.ts`，失效引用：`packages/core/src/mod/deleted.ts`。',
    ].join('\n');
    const stalePaths = findStaleSourcePathViolations(
      'packages/core/src/mod/README.md',
      readmeMd,
      tempDir,
    );
    assert.deepEqual(
      stalePaths.map((v) => ({ line: v.line, target: v.target })),
      [
        { line: 2, target: 'ghost.ts' },
        { line: 3, target: 'packages/core/src/mod/deleted.ts' },
      ],
    );

    const cmdMd = '运行 `pnpm verify:fast`、`pnpm install` 与 `pnpm does-not-exist`。';
    const badCmds = findUnknownCommandViolations('AGENTS.md', cmdMd, new Set(['verify:fast']));
    assert.deepEqual(
      badCmds.map((v) => ({ line: v.line, target: v.target })),
      [{ line: 1, target: 'does-not-exist' }],
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('findNavUrlRuleViolations enforces bidirectional NAV-URL rule coverage in test titles', () => {
  const docs = [
    {
      path: 'docs/page-metadata/actions-and-navigation.md',
      content: [
        '## URL 参数清理与地址同步',
        '- `NAV-URL-01`：陌生参数始终保留。',
        '- `NAV-URL-02`：初始化清理不发事件。',
        '```md',
        'NAV-URL-99 inside code fence is ignored',
        '```',
      ].join('\n'),
    },
  ];
  const coveredTests = [
    {
      path: 'packages/engine/runtime-ui/tests/url-search.test.ts',
      content: [
        "it('NAV-URL-01 preserves unknown keys', () => {});",
        'test(`${mode}: NAV-URL-02 cleans without events`, () => {});',
      ].join('\n'),
    },
  ];
  assert.deepEqual(findNavUrlRuleViolations(docs, coveredTests), []);

  const mismatchedTests = [
    {
      path: 'packages/engine/runtime-ui/tests/url-search.test.ts',
      content: [
        "it('NAV-URL-01 preserves unknown keys', () => {});",
        '// NAV-URL-02 in a comment does not count as a test title',
        "it('NAV-URL-99 references an undefined rule', () => {});",
      ].join('\n'),
    },
  ];
  assert.deepEqual(findNavUrlRuleViolations(docs, mismatchedTests), [
    {
      rule: 'nav-url-rule-untested',
      path: 'docs/page-metadata/actions-and-navigation.md',
      line: 3,
      id: 'NAV-URL-02',
    },
    {
      rule: 'nav-url-rule-undefined',
      path: 'packages/engine/runtime-ui/tests/url-search.test.ts',
      line: 3,
      id: 'NAV-URL-99',
    },
  ]);
});
