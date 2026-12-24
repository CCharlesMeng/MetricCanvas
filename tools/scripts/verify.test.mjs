import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildVerifyPlan, CHECKS, FAST_CHECKS, parseVerifyArgs, runVerify } from './verify.mjs';

test('defaults to FAST_CHECKS and supports --fast / --only / positional names', () => {
  assert.deepEqual(parseVerifyArgs([]).names, FAST_CHECKS);
  assert.deepEqual(parseVerifyArgs(['--fast']).names, FAST_CHECKS);
  assert.deepEqual(parseVerifyArgs(['docs', 'hygiene']).names, ['docs', 'hygiene']);
  assert.deepEqual(parseVerifyArgs(['--only', 'docs,floor']).names, ['docs', 'floor']);
  assert.deepEqual(parseVerifyArgs(['--only=architecture']).names, ['architecture']);
});

test('forwards passthrough flags to the last step of a single check', () => {
  const withSep = parseVerifyArgs(['compatibility', '--', '--svelte=current', '--source-checks=ci']);
  assert.deepEqual(withSep.names, ['compatibility']);
  assert.deepEqual(withSep.extra, ['--svelte=current', '--source-checks=ci']);

  const inline = parseVerifyArgs(['mutation', '--core']);
  assert.deepEqual(inline.names, ['mutation']);
  assert.deepEqual(inline.extra, ['--core']);

  const plan = buildVerifyPlan(withSep);
  assert.equal(plan.length, 1);
  assert.deepEqual(plan[0].args.slice(-2), ['--svelte=current', '--source-checks=ci']);
});

test('fails closed on unknown checks, invalid flags, and multi-check passthrough', () => {
  assert.throws(() => parseVerifyArgs(['does-not-exist']), /未知校验项/);
  assert.throws(() => parseVerifyArgs(['--unknown']), /未知参数/);
  assert.throws(() => parseVerifyArgs(['--fast', 'docs']), /不能与显式校验项/);
  assert.throws(() => parseVerifyArgs(['docs', 'hygiene', '--', '--fix']), /仅支持单个校验项/);
});

test('runVerify invokes every planned step in order and lists all registered checks', () => {
  const executed = [];
  const res = runVerify(['docs', 'public-api'], {
    cwd: '/tmp/repo',
    runCommand: (command, args, cwd) => executed.push({ command, args, cwd }),
  });
  assert.deepEqual(res, { ok: true, checks: ['docs', 'public-api'] });
  assert.equal(executed.length, CHECKS.docs.steps.length + CHECKS['public-api'].steps.length);
  assert.equal(executed[0].cwd, '/tmp/repo');
  assert.equal(runVerify(['--list']).listed, true);
});
