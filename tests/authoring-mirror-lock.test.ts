import { describe, expect, it } from 'vitest';
import {
  type AuthoringMirrorsLock,
  buildAuthoringMirrorsLock,
  computeTreeFingerprint,
  selectSubtree,
  UNTRACKED_MIRROR_TREES,
} from '../tools/scripts/authoring-contracts/authoring-mirror-lock';

describe('authoring-mirror-lock', (): void => {
  const identity = { productContractVersion: '0.1.0', pageSchemaVersion: '6.142' };

  it('produces identical deterministic lock regardless of insertion order', (): void => {
    const treeA = new Map([
      ['b.json', '{"b":2}\n'],
      ['a.json', '{"a":1}\n'],
    ]);
    const treeAReversed = new Map([
      ['a.json', '{"a":1}\n'],
      ['b.json', '{"b":2}\n'],
    ]);
    const treeB = new Map([['README.md', '# Ref\n']]);

    const first = buildAuthoringMirrorsLock(identity, {
      'z/mirror': treeB,
      'a/mirror': treeA,
    });
    const second = buildAuthoringMirrorsLock(identity, {
      'a/mirror': treeAReversed,
      'z/mirror': treeB,
    });

    expect(first).toBe(second);
    const parsed: AuthoringMirrorsLock = JSON.parse(first);
    expect(parsed.lockVersion).toBe(1);
    expect(parsed.productContractVersion).toBe('0.1.0');
    expect(parsed.pageSchemaVersion).toBe('6.142');
    expect(Object.keys(parsed.mirrors)).toEqual(['a/mirror', 'z/mirror']);
    expect(parsed.mirrors['a/mirror']).toEqual({
      fileCount: 2,
      treeSha256: computeTreeFingerprint(treeA).treeSha256,
      pageSchemaVersion: '6.142',
      productContractVersion: '0.1.0',
    });
  });

  it('changes treeSha256 on any file content or path change', (): void => {
    const base = new Map([['a.json', '{"v":1}\n']]);
    const modifiedContent = new Map([['a.json', '{"v":2}\n']]);
    const renamedFile = new Map([['b.json', '{"v":1}\n']]);

    expect(computeTreeFingerprint(base).treeSha256).not.toBe(
      computeTreeFingerprint(modifiedContent).treeSha256,
    );
    expect(computeTreeFingerprint(base).treeSha256).not.toBe(
      computeTreeFingerprint(renamedFile).treeSha256,
    );
  });

  it('selectSubtree strips the prefix and keeps only matching entries', (): void => {
    const all = new Map([
      ['page/schema.json', '{}'],
      ['page/reference/README.md', '# Ref'],
      ['page/reference/components/table.md', '# Table'],
    ]);
    const sub = selectSubtree(all, 'page/reference/');
    expect([...sub.entries()]).toEqual([
      ['README.md', '# Ref'],
      ['components/table.md', '# Table'],
    ]);
    expect(UNTRACKED_MIRROR_TREES).toHaveLength(5);
  });
});
