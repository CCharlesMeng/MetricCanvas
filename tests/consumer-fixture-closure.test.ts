import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:net';
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { copyConsumerFixtures, copyUiBrowserFixtures } from '../tools/package-build/consumer-fixtures.mjs';

it('the actual isolated content service starts and serves IOC region candidates without workspace files', async (): Promise<void> => {
  const temporary = await mkdtemp(join(tmpdir(), 'metriccanvas-consumer-closure-'));
  const consumer = join(temporary, 'consumer');
  await mkdir(consumer);
  let processUnderTest: ReturnType<typeof spawn> | undefined;
  try {
    copyConsumerFixtures(resolve(import.meta.dirname, '..'), consumer);
    const dictionary: typeof import('../tools/dqe-sim/fixtures/ioc-dimension-values.json') =
      JSON.parse(
        await readFile(join(consumer, 'tools/dqe-sim/fixtures/ioc-dimension-values.json'), 'utf8'),
      );
    expect(Object.keys(dictionary.dimensions).length).toBeGreaterThan(0);
    const reservation = createServer();
    await new Promise<void>((resolve): Server => reservation.listen(0, '127.0.0.1', resolve));
    const address = reservation.address();
    if (!address || typeof address === 'string') {
      throw Error('expected TCP port');
    }
    await new Promise<void>((resolve, reject): Server =>
      reservation.close((error): void => (error ? reject(error) : resolve())),
    );
    const child = spawn(process.execPath, ['packages/embed/tests/serve.mjs'], {
      cwd: consumer,
      env: { ...process.env, MC_EMBED_EXAMPLE_PORT: String(address.port) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    processUnderTest = child;
    let output = '';
    await new Promise<void>((resolve, reject): void => {
      const deadline = setTimeout(
        (): void => reject(Error(`Content service did not start: ${output}`)),
        10000,
      );
      const failed = (message: string): void => {
        clearTimeout(deadline);
        reject(Error(message + output));
      };
      child.once('error', (error): void => failed(error.message));
      child.once('exit', (code): void => failed('Content service exited ' + code + ': '));
      child.stderr?.on('data', (chunk: Buffer): string => (output += chunk));
      child.stdout?.on('data', (chunk: Buffer): void => {
        output += chunk;
        if (output.includes('DQE 端点')) {
          clearTimeout(deadline);
          resolve();
        }
      });
    });
    const result = await fetch(`http://127.0.0.1:${address.port}/__fixtures/filter-candidates`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ filterId: 'region', dimension: 'region-dept-code' }),
    });
    expect(result.status).toBe(200);
    const body: { kind: 'values'; candidates: Array<{ value: string }> } = await result.json();
    expect(body.kind).toBe('values');
    expect(body.candidates).toHaveLength(27);
    expect(requiredFixture(body.candidates.at(-1), 'last region candidate').value).toBe('NJ-01');
  } finally {
    if (processUnderTest && processUnderTest.exitCode === null) {
      const child = processUnderTest;
      const closed = new Promise<void>((resolve): void => {
        child.once('exit', (): void => resolve());
      });
      child.kill();
      await closed;
    }
    await rm(temporary, { recursive: true, force: true });
  }
}, 15000);

it('keeps the shared browser helper reachable inside both isolated consumers', async (): Promise<void> => {
  const source = resolve(import.meta.dirname, '..');
  const temporary = await mkdtemp(join(tmpdir(), 'metriccanvas-browser-closure-'));
  try {
    const consumer = join(temporary, 'consumer');
    const ui = join(temporary, 'ui-only');
    copyConsumerFixtures(source, consumer);
    const expected = await readFile(join(source, 'tests/fixtures/required-fixture.ts'), 'utf8');
    const checkSpec = async (root: string, file: string): Promise<void> => {
      const spec = await readFile(join(root, file), 'utf8');
      const imports = ts.preProcessFile(spec).importedFiles;
      const helper = imports.find((item): boolean => item.fileName.endsWith('/required-fixture'));
      const relative = requiredFixture(helper, file).fileName;
      const resolved = resolve(root, file, '..', `${relative}.ts`);
      expect(resolved).toBe(join(root, 'tests/fixtures/required-fixture.ts'));
      expect(await readFile(resolved, 'utf8')).toBe(expected);
    };
    await checkSpec(consumer, 'packages/metric-canvas/tests/browser/metric-canvas.spec.ts');
    await checkSpec(consumer, 'packages/embed/tests/browser/detail-overlay.spec.ts');
    await checkSpec(consumer, 'packages/embed/tests/browser/ioc-header-mount.spec.ts');
    await checkSpec(ui, copyUiBrowserFixtures(source, ui));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
