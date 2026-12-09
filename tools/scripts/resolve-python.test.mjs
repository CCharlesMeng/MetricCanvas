import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import { parseWorktreeRoots, resolveMetricCanvasPython } from './resolve-python.mjs';

describe('resolveMetricCanvasPython', () => {
  it('parses worktree paths from git porcelain output', () => {
    const sample = [
      'worktree /repo/main',
      'HEAD 1111111111111111111111111111111111111111',
      'branch refs/heads/main',
      '',
      'worktree /repo/main/.worktrees/feature-a',
      'HEAD 2222222222222222222222222222222222222222',
      'detached',
    ].join('\n');
    assert.deepEqual(parseWorktreeRoots(sample), [
      '/repo/main',
      '/repo/main/.worktrees/feature-a',
    ]);
  });

  it('prefers explicit METRICCANVAS_PYTHON over detected venv', () => {
    const resolved = resolveMetricCanvasPython('/repo/worktree', {
      env: { METRICCANVAS_PYTHON: '/custom/python' },
      existsSync: () => true,
      listWorktrees: () => ['/repo/main'],
    });
    assert.equal(resolved, '/custom/python');
  });

  it('prefers current repo venv, then falls back to main worktree venv, then python3', () => {
    const mainVenv = resolve('/repo/main', 'metriccanvas-authoring/tool/.venv/bin/python');
    const wtVenv = resolve('/repo/wt', 'metriccanvas-authoring/tool/.venv/bin/python');

    assert.equal(
      resolveMetricCanvasPython('/repo/wt', {
        env: {},
        existsSync: (target) => target === wtVenv || target === mainVenv,
        listWorktrees: () => ['/repo/main', '/repo/wt'],
      }),
      wtVenv,
    );

    assert.equal(
      resolveMetricCanvasPython('/repo/wt', {
        env: {},
        existsSync: (target) => target === mainVenv,
        listWorktrees: () => ['/repo/main', '/repo/wt'],
      }),
      mainVenv,
    );

    assert.equal(
      resolveMetricCanvasPython('/repo/wt', {
        env: {},
        existsSync: () => false,
        listWorktrees: () => ['/repo/main'],
      }),
      'python3',
    );
  });
});
