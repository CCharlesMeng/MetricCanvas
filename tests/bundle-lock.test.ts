import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { bundleLockOutputs } from '../tools/scripts/authoring-contracts/bundle-lock';
interface LockIndex {
  groups: Array<ReturnType<typeof artifact> & { id: string }>;
  artifacts?: Array<ReturnType<typeof artifact>>;
}

const identity = { bundleVersion: 'test', pageSchemaVersion: '6.114' };
const artifact = (file: string): { file: string; sha256: string } => ({ file, sha256: 'a'.repeat(64) });
it('separates owners, preserves all hashes and keeps deterministic bounded roots and groups', (): void => {
  const artifacts = [
    'contracts/a',
    'contract-snapshot/b',
    'mc-content/a',
    'skill/local/a',
    'tool/a',
    'core/a',
    'scripts/a',
    'README.md',
  ].map(artifact);
  const outputs = bundleLockOutputs(identity, artifacts);
  const index: LockIndex = JSON.parse(
    requiredFixture(outputs.get('bundle.lock.json'), 'bundle.lock.json'),
  );
  expect(index).toMatchObject({ lockVersion: 2, ...identity });
  expect(index.artifacts).toBeUndefined();
  const combined = index.groups.flatMap(
    (group: { file: string; sha256: string }): ReturnType<typeof artifact>[] => {
      const content = requiredFixture(outputs.get(group.file), 'outputs entry');
      expect(Buffer.byteLength(content)).toBeLessThanOrEqual(1_000_000);
      expect(createHash('sha256').update(content).digest('hex')).toBe(group.sha256);
      return JSON.parse(content).artifacts;
    },
  );
  expect(index.groups.map((group: { id: string }): string => group.id)).toEqual([
    'contracts',
    'distribution',
    'mc-content',
    'runtime',
    'skill-local',
  ]);
  expect(
    combined.sort((a: { file: string }, b: { file: string }): number => a.file.localeCompare(b.file)),
  ).toEqual([...artifacts].sort((a, b): number => a.file.localeCompare(b.file)));
  expect([...bundleLockOutputs(identity, [...artifacts].reverse())]).toEqual([...outputs]);
});
it('refuses an oversized owner instead of cutting it into arbitrary numbered pieces', (): void => {
  const artifacts = Array.from({ length: 7000 }, (_, index): ReturnType<typeof artifact> =>
    artifact(`mc-content/${String(index).padStart(5, '0')}${'x'.repeat(100)}`),
  );
  expect((): Map<string, string> => bundleLockOutputs(identity, artifacts)).toThrow(/refine its ownership boundary/);
});
