import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSyncSteps, runWorkspaceSync } from './sync-workspace.mjs';

describe('sync-workspace', () => {
  it('plans full 6-step sync pipeline in deterministic order', () => {
    const steps = buildSyncSteps({ python: '/venv/bin/python' });
    assert.deepEqual(
      steps.map((s) => s.id),
      [
        'authoring-materialize',
        'mc-content-fixtures',
        'public-api',
        'complexity-debt',
        'test-health-debt',
        'edd-check',
      ],
    );
    assert.ok(steps[0].args.includes('tools/scripts/export-authoring-contracts.ts'));
    assert.equal(steps[1].command, '/venv/bin/python');
    assert.deepEqual(steps[1].args, ['tools/scripts/mc-content/mc-content-fixtures.py']);
    assert.deepEqual(steps[1].env, { PYTHONDONTWRITEBYTECODE: '1' });
    assert.ok(steps[2].args.includes('--update'));
    assert.ok(steps[3].args.includes('--write-debt'));
    assert.ok(steps[4].args.includes('--write-debt'));
    assert.ok(steps[5].args.includes('tools/scripts/run-edd-eval.mjs'));
  });

  it('passes step env for mc-content-fixtures after authoring-materialize', () => {
    const executed = [];
    const result = runWorkspaceSync({
      cwd: '/tmp/sample-repo',
      python: '/custom/venv/python',
      skipPublicApi: true,
      skipDebt: true,
      skipEdd: true,
      runCommand: (command, args, cwd, env) => {
        executed.push({ command, args, cwd, env });
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.completed, ['authoring-materialize', 'mc-content-fixtures']);
    assert.equal(executed.length, 2);
    assert.equal(executed[0].env, undefined);
    assert.equal(executed[1].command, '/custom/venv/python');
    assert.deepEqual(executed[1].args, ['tools/scripts/mc-content/mc-content-fixtures.py']);
    assert.deepEqual(executed[1].env, { PYTHONDONTWRITEBYTECODE: '1' });
  });

  it('supports selective skip flags and runs each step against cwd', () => {
    const executed = [];
    const result = runWorkspaceSync({
      cwd: '/tmp/sample-repo',
      skipMaterialize: true,
      skipEdd: true,
      runCommand: (command, args, cwd) => {
        executed.push({ command, args, cwd });
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.completed, ['public-api', 'complexity-debt', 'test-health-debt']);
    assert.equal(executed.length, 3);
    assert.ok(executed.every((item) => item.cwd === '/tmp/sample-repo'));
  });
});
