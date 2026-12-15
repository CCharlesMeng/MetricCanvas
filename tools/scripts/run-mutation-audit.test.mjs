import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURE_LOGIC_MUTATION_CORES,
  isPureLogicMutationTarget,
  listChangedPureLogicFiles,
  parseMutationAuditArgs,
  runMutationAudit,
  summarizeMutationReport,
} from './run-mutation-audit.mjs';

test('isPureLogicMutationTarget keeps only L1 pure-logic TypeScript sources', () => {
  assert.equal(isPureLogicMutationTarget('packages/page/src/validate.ts'), true);
  assert.equal(isPureLogicMutationTarget('packages/engine/runtime/src/navigate.ts'), true);
  assert.equal(
    isPureLogicMutationTarget('packages/application-runtime/src/runtime-config.ts'),
    true,
  );
  assert.equal(isPureLogicMutationTarget('packages/engine/runtime/src/index.ts'), false);
  assert.equal(isPureLogicMutationTarget('packages/page/src/validate.d.ts'), false);
  assert.equal(isPureLogicMutationTarget('packages/page/tests/schema.test.ts'), false);
  assert.equal(isPureLogicMutationTarget('packages/ui/src/App.svelte'), false);
});

test('parseMutationAuditArgs handles files, base, core, min-score and rejects invalid values', () => {
  assert.deepEqual(
    parseMutationAuditArgs([
      '--',
      '--files',
      'a.ts,b.ts',
      '--base=origin/main',
      '--min-score',
      '65',
      '--dry-run',
      '--json',
    ]),
    {
      files: ['a.ts', 'b.ts'],
      base: 'origin/main',
      core: false,
      minScore: 65,
      dryRun: true,
      json: true,
    },
  );
  assert.deepEqual(parseMutationAuditArgs(['--core']), {
    files: [],
    base: null,
    core: true,
    minScore: null,
    dryRun: false,
    json: false,
  });
  assert.throws(() => parseMutationAuditArgs(['--min-score', '120']));
  assert.throws(() => parseMutationAuditArgs(['--min-score', '']));
  assert.throws(() => parseMutationAuditArgs(['--min-score', '   ']));
  assert.throws(() => parseMutationAuditArgs(['--unknown']));

  const normalizedDry = runMutationAudit([
    '--files',
    './packages/page/src/validate.ts,./packages/page/src/validate.ts',
    '--dry-run',
  ]);
  assert.deepEqual(normalizedDry.targets, ['packages/page/src/validate.ts']);
});

test('listChangedPureLogicFiles filters diff paths and runMutationAudit supports dry-run & empty diff', () => {
  const files = listChangedPureLogicFiles({
    repoRoot: '/tmp',
    baseRef: 'origin/main',
    gitDiff: () =>
      [
        'packages/engine/runtime/src/navigate.ts',
        'packages/engine/runtime/src/index.ts',
        'packages/engine/runtime/src/navigate.ts',
        'apps/platform/src/App.svelte',
        'docs/README.md',
      ].join('\n'),
  });
  assert.deepEqual(files, ['packages/engine/runtime/src/navigate.ts']);

  const dryCore = runMutationAudit(['--core', '--dry-run']);
  assert.equal(dryCore.status, 'dry-run');
  assert.deepEqual(dryCore.targets, PURE_LOGIC_MUTATION_CORES);
  assert.deepEqual(dryCore.strykerArgs, [
    'stryker',
    'run',
    'tools/scripts/stryker.config.mjs',
    '--mutate',
    PURE_LOGIC_MUTATION_CORES.join(','),
  ]);

  const skipped = runMutationAudit(['--files', 'README.md', '--dry-run']);
  assert.equal(skipped.status, 'skipped-empty-diff');
});

test('summarizeMutationReport calculates score across valid mutants', () => {
  const summary = summarizeMutationReport({
    files: {
      'a.ts': {
        mutants: [
          { status: 'Killed' },
          { status: 'Killed' },
          { status: 'Timeout' },
          { status: 'Survived' },
          { status: 'NoCoverage' },
          { status: 'Ignored' },
          { status: 'CompileError' },
        ],
      },
    },
  });
  assert.deepEqual(summary, {
    killed: 2,
    survived: 1,
    timeout: 1,
    noCoverage: 1,
    ignored: 1,
    compileOrRuntimeError: 1,
    detected: 3,
    totalValid: 5,
    score: 60,
  });
});
