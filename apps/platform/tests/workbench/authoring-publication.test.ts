import { afterEach, expect, it } from 'vitest';
import type { Confirmation } from '../../../../metriccanvas-authoring/contracts/authored/publication-contract';
import { validate } from '@metriccanvas/page';
import { createAuthoringPublication } from '../../src/lib/workbench/publishing/authoring-publication';
import { createPublicationFixture } from '../fixtures/publication-fixture';
import { requireFixtureValue } from '../support/require-fixture-value';

const cleanups: Array<() => void> = [];
afterEach((): void => cleanups.splice(0).forEach((f): void => f()));
function setup(): ReturnType<typeof createPublicationFixture> & {
  api: ReturnType<typeof createAuthoringPublication>;
  edit: () => void;
  switchIdentity: () => void;
} {
  const fixture = createPublicationFixture();
  let scope = '1';
  let identity = { ...fixture.identity };
  const api = createAuthoringPublication({
    port: fixture.port,
    human: fixture.human,
    identity: (): { actorId: string; workspaceId: string } => identity,
    scope: (): string => scope,
    synchronizedRef: (): typeof fixture.ref => fixture.ref,
  });
  cleanups.push((): void => api.dispose());
  return {
    ...fixture,
    api,
    edit: (): void => {
      scope += 'x';
      api.invalidate();
    },
    switchIdentity: (): void => {
      identity = { actorId: 'other', workspaceId: 'elsewhere' };
      api.invalidate();
    },
  };
}
it('requires preview and explicit human proof, publishes an immutable reference', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  expect(f.api.snapshot().phase).toBe('review');
  await f.api.confirmAndPublish();
  expect(f.counts().human).toBe(0);
  await f.api.preview();
  expect(f.api.snapshot().preview, f.api.snapshot().message).not.toBeNull();
  await f.api.confirmAndPublish();
  expect(f.api.snapshot().phase).toBe('published');
  expect(f.counts()).toMatchObject({ human: 1, publish: 1 });
  const published = f.api.snapshot().published;
  f.edit();
  expect(f.api.snapshot().published).toEqual(published);
});
it('corrections invalidate preview and bind new version and retained/missing values', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  await f.api.preview();
  const old = requireFixtureValue(f.api.snapshot().candidate, '发布候选').ref;
  await f.api.revise({
    retainDimensionValues: false,
    parameterSelections: [{ parameterId: 'segment', selected: false }],
  });
  expect(f.api.snapshot().phase).toBe('review');
  expect(f.api.snapshot().preview).toBeNull();
  expect(requireFixtureValue(f.api.snapshot().candidate, '发布候选').ref.candidateVersion).not.toBe(
    old.candidateVersion,
  );
  expect(
    requireFixtureValue(f.api.snapshot().candidate, '发布候选').parameterSummary[0].valueState,
  ).toBe('missing');
  await f.api.confirmAndPublish();
  expect(f.counts().human).toBe(0);
  await f.api.preview({ regions: ['APAC'] });
  await f.api.confirmAndPublish();
  expect(f.api.snapshot().phase).toBe('published');
});
for (const mode of ['expired', 'lease', 'forbidden', 'bad-proof']) {
  it(`rejects ${mode} even after local review`, async (): Promise<void> => {
    const f = setup();
    await f.api.prepare(true);
    await f.api.preview();
    f.setMode(mode);
    await f.api.confirmAndPublish();
    expect(f.counts().publish).toBe(0);
    expect(f.api.snapshot().published).toBeNull();
  });
}
it('blocking candidate stays readable but cannot confirm', async (): Promise<void> => {
  const f = setup();
  f.setMode('blocking');
  await f.api.prepare(true);
  expect(f.api.snapshot().candidate).not.toBeNull();
  await f.api.preview();
  await f.api.confirmAndPublish();
  expect(f.counts().human).toBe(0);
});
it('source edits and identity switch invalidate prior candidate', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  await f.api.preview();
  f.edit();
  await f.api.confirmAndPublish();
  expect(f.counts().publish).toBe(0);
  expect(f.api.snapshot().candidate).toBeNull();
  await f.api.prepare(true);
  f.switchIdentity();
  expect(f.api.snapshot().candidate).toBeNull();
});
it('identity changes while proof is pending never submit publish', async (): Promise<void> => {
  const f = setup();
  const confirm = f.human.confirm;
  let resolve!: (v: Awaited<ReturnType<typeof confirm>>) => void;
  f.human.confirm = async (...args): Promise<{ token: string; confirmation: Confirmation }> => {
    const value = await confirm(...args);
    return new Promise((done): (() => void) => (resolve = (): void => done(value)));
  };
  await f.api.prepare(true);
  await f.api.preview();
  const work = f.api.confirmAndPublish();
  await new Promise((r): NodeJS.Timeout => setTimeout(r, 5));
  f.switchIdentity();
  resolve(undefined as never);
  await work;
  expect(f.counts().publish).toBe(0);
});
it('lost publish acknowledgement queries the original command without another proof or publication', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  await f.api.preview();
  f.setMode('lost-ack');
  await f.api.confirmAndPublish();
  expect(f.api.snapshot().phase).toBe('unknown');
  expect(f.api.snapshot().published).toBeNull();
  f.setMode('success');
  await f.api.lookup();
  expect(f.api.snapshot().phase).toBe('published');
  expect(f.counts()).toMatchObject({ human: 1, publish: 1, lookup: 1 });
});
it('cancelled late prepare cannot reopen the review and lease release is explicit', async (): Promise<void> => {
  const f = setup();
  const mutate = f.port.mutate;
  let done!: () => void;
  f.port.mutate = async (request): ReturnType<typeof f.port.mutate> => {
    const result = await mutate(request, new AbortController().signal);
    await new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (done = resolve),
    );
    return result;
  };
  const work = f.api.prepare(true);
  await new Promise((r): NodeJS.Timeout => setTimeout(r, 5));
  await f.api.cancel();
  done();
  await work;
  expect(f.api.snapshot().candidate).toBeNull();
});
for (const field of [
  'actorId',
  'workspaceId',
  'contentHash',
  'reviewHash',
  'leaseId',
  'canonicalization',
  'reviewCanonicalization',
] as const) {
  it(`shared confirmation mismatch ${field} blocks mutation`, async (): Promise<void> => {
    const f = setup();
    const confirm = f.human.confirm;
    f.human.confirm = async (...args): Promise<{ token: string; confirmation: Confirmation }> => {
      const result = await confirm(...args);
      result.confirmation[field] = 'wrong';
      return result;
    };
    await f.api.prepare(true);
    await f.api.preview();
    await f.api.confirmAndPublish();
    expect(f.counts().publish).toBe(0);
  });
}
it('rejects both frozen eq/in cardinality mismatch directions at the UI consumer', async (): Promise<void> => {
  for (const kind of ['dimension-eq', 'dimension-in'] as const) {
    const f = setup();
    const mutate = f.port.mutate;
    f.port.mutate = async (...args): ReturnType<typeof mutate> => {
      const result = await mutate(...args);
      if (result.status === 'completed' && 'candidate' in result) {
        result.candidate.parameterSummary[kind === 'dimension-eq' ? 0 : 1].extractionKind = kind;
      }
      return result;
    };
    f.port.verifyResult = async (): Promise<true> => true;
    await f.api.prepare(true);
    expect(f.api.snapshot().candidate).toBeNull();
  }
});
it('mismatched execute document and untrusted result never become a preview or published success', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  const execute = f.port.execution.execute;
  f.port.execution.execute = async (...args): Promise<{ document: { meta?: unknown } }> => {
    const result = (await execute(...args)) as { document: { meta?: unknown } };
    result.document.meta = { description: 'tampered' };
    return result;
  };
  await f.api.preview();
  expect(f.api.snapshot().preview).toBeNull();
  f.port.execution.execute = execute;
  await f.api.preview();
  f.setMode('bad-result');
  await f.api.confirmAndPublish();
  expect(f.api.snapshot().published).toBeNull();
  expect(f.api.snapshot().phase).toBe('unknown');
});
for (const mutation of ['change', 'delete', 'add'] as const) {
  it(`all-eq/in candidate cannot ${mutation} non-dimension parameters`, async (): Promise<void> => {
    const f = setup();
    const mutate = f.port.mutate;
    f.port.mutate = async (...args): ReturnType<typeof mutate> => {
      const result = await mutate(...args);
      if (result.status === 'completed' && 'candidate' in result) {
        const params = result.candidate.document.params as Array<{
          id: string;
          type: string;
          required: boolean;
          default?: unknown;
        }>;
        if (mutation === 'change') {
          requireFixtureValue(
            params.find((p): boolean => p.id === 'heading'),
            '标题参数',
          ).default = 'changed';
        } else if (mutation === 'delete') {
          result.candidate.document.params = params.filter((p): boolean => p.id !== 'heading');
        } else {
          params.push({ id: 'extra', type: 'string', required: false, default: 'new' });
        }
        if (mutation !== 'change') {
          const replace = (value: unknown): unknown => {
            if (Array.isArray(value)) {
              return value.map(replace);
            }
            if (value && typeof value === 'object') {
              if ('param' in value && value.param === 'heading') {
                if (mutation === 'delete') {
                  return 'Regional sales';
                }
                return { param: 'extra' };
              }
              return Object.fromEntries(
                Object.entries(value).map(([k, v]): [string, unknown] => [k, replace(v)]),
              );
            }
            return value;
          };
          const sections = replace(result.candidate.document.sections);
          if (!Array.isArray(sections)) {
            throw new Error('替换后缺少页面分区');
          }
          result.candidate.document.sections = sections;
        }
        expect(validate(result.candidate.document)).toEqual([]);
      }
      return result;
    };
    f.port.verifyResult = async (): Promise<true> => true;
    f.port.verifyCandidate = async (): Promise<true> => true;
    await f.api.prepare(true);
    expect(f.api.snapshot().candidate).toBeNull();
  });
}
it('unknown with unsafe not-applied remains unresolved and cannot reprepare', async (): Promise<void> => {
  const f = setup();
  f.setMode('lost-ack');
  await f.api.prepare(true);
  f.port.lookup = async (
    request,
  ): Promise<{
    status: 'not-applied';
    operationKind: 'publish' | 'prepare' | 'revise';
    operationId: string;
    retrySafe: false;
  }> => ({
    status: 'not-applied',
    operationKind: request.kind,
    operationId: request.context.operationId,
    retrySafe: false,
  });
  f.port.verifyResult = async (): Promise<true> => true;
  await f.api.lookup();
  await f.api.prepare(true);
  expect(f.api.snapshot().phase).toBe('unknown');
  expect(f.counts().prepare).toBe(1);
});
it('a changed preview input clears eligibility for human confirmation', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  await f.api.preview();
  f.api.clearPreview();
  await f.api.confirmAndPublish();
  expect(f.counts().human).toBe(0);
});
it('reselecting an offered parameter is a provider correction and requires fresh preview', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(true);
  await f.api.revise({ parameterSelections: [{ parameterId: 'segment', selected: false }] });
  await f.api.revise({ parameterSelections: [{ parameterId: 'segment', selected: true }] });
  expect(
    requireFixtureValue(f.api.snapshot().candidate, '发布候选').parameterSummary.find(
      (p): boolean => p.parameterId === 'segment',
    )?.selected,
  ).toBe(true);
  expect(f.api.snapshot().preview).toBeNull();
});
it('missing required values are not invented as executable defaults', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare(false);
  await f.api.preview();
  expect(f.api.snapshot().preview).toBeNull();
  expect(f.api.snapshot().message).toContain('执行被拒绝');
  await f.api.preview({ regions: ['APAC'] });
  expect(f.api.snapshot().preview).not.toBeNull();
});
it('unavailable production capability is a known no-send state, not an unresolved mutation', async (): Promise<void> => {
  const f = setup();
  f.port.available = false;
  await f.api.prepare(true);
  expect(f.api.snapshot().phase).toBe('error');
  expect(f.counts().prepare).toBe(0);
  f.port.available = true;
  await f.api.prepare(true);
  expect(f.api.snapshot().phase).toBe('review');
});
it('cancel releases local transport ownership so an ignored abort cannot block original-operation lookup', async (): Promise<void> => {
  const f = setup();
  const mutate = f.port.mutate;
  let complete!: () => void;
  f.port.mutate = async (...args): ReturnType<typeof mutate> => {
    const result = await mutate(...args);
    await new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (complete = resolve),
    );
    return result;
  };
  const work = f.api.prepare(true);
  await new Promise((resolve): NodeJS.Timeout => setTimeout(resolve, 5));
  await f.api.cancel();
  await f.api.lookup();
  expect(f.counts().lookup).toBe(1);
  expect(f.api.snapshot().phase).toBe('review');
  await f.api.preview();
  expect(f.api.snapshot().preview).not.toBeNull();
  complete();
  await work;
  expect(f.api.snapshot().phase).toBe('review');
});

for (const operation of ['confirm', 'cancel'] as const) {
  it(`late ${operation} lease-release failure cannot replace a newer review`, async (): Promise<void> => {
    const f = setup();
    await f.api.prepare(true);
    await f.api.preview();
    let rejectRelease!: (reason: Error) => void;
    let started!: () => void;
    const releasing = new Promise<void>(
      (resolve): ((value: void | PromiseLike<void>) => void) => (started = resolve),
    );
    f.port.release = async (): Promise<void> => {
      started();
      await new Promise<void>((_, reject): typeof rejectRelease => (rejectRelease = reject));
    };
    if (operation === 'confirm') {
      f.setMode('bad-proof');
    }
    const old = operation === 'confirm' ? f.api.confirmAndPublish() : f.api.cancel();
    await releasing;
    f.setMode('success');
    await f.api.prepare(true);
    const current = f.api.snapshot();
    expect(current.phase).toBe('review');
    expect(current.candidate).not.toBeNull();
    rejectRelease(Error('late release failure'));
    await old;
    expect(f.api.snapshot()).toEqual(current);
  });
}
