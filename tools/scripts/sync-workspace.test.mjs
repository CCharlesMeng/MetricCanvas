import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildSyncSteps, runWorkspaceSync } from './sync-workspace.mjs';

describe('sync-workspace', () => {
  it('plans full 5-step sync pipeline in deterministic order', () => {
    const steps = buildSyncSteps();
    assert.deepEqual(
      steps.map((s) => s.id),
      ['authoring-materialize', 'public-api', 'complexity-debt', 'test-health-debt', 'edd-check'],
    );
    assert.ok(steps[0].args.includes('tools/scripts/export-authoring-contracts.ts'));
    assert.ok(steps[1].args.includes('--update'));
    assert.ok(steps[2].args.includes('--write-debt'));
    assert.ok(steps[3].args.includes('--write-debt'));
    assert.ok(steps[4].args.includes('tools/scripts/run-edd-eval.mjs'));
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
