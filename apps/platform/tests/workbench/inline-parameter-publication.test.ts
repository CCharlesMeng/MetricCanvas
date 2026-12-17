import { type Mock, describe, expect, it, vi } from 'vitest';
import fixture from '../../../../packages/page/fixtures/contract-valid/inline-params-values-page.json';
import { type Page, resolvePageParams, type PageDocument } from '@metriccanvas/page';
import {
  createInlineParameterPublication,
  type InlineParameterPublicationOptions,
  type InlineSaveReceipt,
  type VerifiedParameterSource,
} from '../../src/lib/workbench/publishing/inline-parameter-publication';
import { requireFixtureValue } from '../support/require-fixture-value';
interface PublicationFixture {
  api: ReturnType<typeof createInlineParameterPublication>;
  save: Mock<(_document: PageDocument, _key: string) => Promise<InlineSaveReceipt>>;
  preview: Mock<(p: unknown) => Promise<unknown>>;
  edit: () => void;
}

function setup(status: 'queued' | 'unknown' | 'confirmed' = 'queued'): PublicationFixture {
  const r = resolvePageParams(fixture);
  if (!r.ok) {
    throw Error('fixture');
  }
  const source = structuredClone(r.resolvedPage);
  delete source.params;
  source.sections[0].components = [
    { id: 'title', type: 'text', layout: { span: 12 }, props: { body: 'Tokens' } },
  ];
  let key = 'r1';
  const save = vi.fn(
    async (_document: PageDocument, _key: string): Promise<InlineSaveReceipt> => ({ status }),
  );
  const preview = vi.fn(async (p: unknown): Promise<unknown> => p);
  const api = createInlineParameterPublication({
    sourceKey: (): string => key,
    readVerifiedSource: async (): Promise<{ document: Page; baseline: string }> => ({
      document: source,
      baseline: key,
    }),
    preview,
    save,
  });
  return {
    api,
    save,
    preview,
    edit: (): void => {
      key = 'r2';
      api.invalidate();
    },
  };
}
it('requires current preview, saves only the unfilled template once, and does not call queued a publication', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare();
  f.api.select(
    requireFixtureValue(f.api.snapshot().extraction, '参数提取结果').candidates.map(
      (c): string => c.id,
    ),
  );
  await f.api.confirmAndPublish();
  expect(f.save).not.toHaveBeenCalled();
  await f.api.preview();
  await f.api.confirmAndPublish();
  await f.api.confirmAndPublish();
  expect(f.save).toHaveBeenCalledTimes(1);
  expect(f.api.snapshot().phase).toBe('queued');
  const params = f.save.mock.calls[0][0].params;
  if (Array.isArray(params) || !params?.query?.dimensions || !params.query.times) {
    throw new Error('保存模板缺少分组维度或时间参数');
  }
  expect(params.query.dimensions.length).toBeGreaterThan(0);
  expect(params.query.times.length).toBeGreaterThan(0);
  expect(
    params.query.dimensions.every((p): boolean => !('dim_value_list' in p)) &&
      params.query.times.every((p): boolean => !('start' in p) && !('end' in p)),
  ).toBe(true);
});
it('invalidates preview on input, selection and source change', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare();
  f.api.select(
    requireFixtureValue(f.api.snapshot().extraction, '参数提取结果').candidates.map(
      (c): string => c.id,
    ),
  );
  await f.api.preview();
  f.api.setInputs({ wrong: 'x' });
  await f.api.confirmAndPublish();
  expect(f.save).not.toHaveBeenCalled();
  f.edit();
  await f.api.preview();
  expect(f.api.snapshot().phase).toBe('stale');
});
it.each(['unknown', 'confirmed'] as const)(
  'uses the actual %s result without retrying the save',
  async (status): Promise<void> => {
    const f = setup(status);
    await f.api.prepare();
    await f.api.preview();
    await f.api.confirmAndPublish();
    await f.api.confirmAndPublish();
    await f.api.prepare();
    f.api.cancel();
    expect(f.save).toHaveBeenCalledTimes(1);
    expect(f.api.snapshot().phase).toBe(status === 'confirmed' ? 'published' : 'unknown');
  },
);
it('cancellation discards an in-flight preview and never authorizes saving', async (): Promise<void> => {
  const f = setup();
  await f.api.prepare();
  let finish!: (p: unknown) => void;
  f.preview.mockImplementation(
    (): Promise<unknown> =>
      new Promise((resolve): void => {
        finish = resolve;
      }),
  );
  const pending = f.api.preview();
  f.api.cancel();
  finish({ rows: [] });
  await pending;
  await f.api.confirmAndPublish();
  expect(f.save).not.toHaveBeenCalled();
  expect(f.api.snapshot().phase).toBe('idle');
});

describe('参数发布的版本与回执边界', (): void => {
  function verifiedSource(baseline: string): VerifiedParameterSource {
    const result = resolvePageParams(fixture);
    if (!result.ok) {
      throw new Error('缺少验证来源');
    }
    const document = structuredClone(result.resolvedPage);
    delete document.params;
    return { baseline, document };
  }

  function publication(
    overrides: Partial<InlineParameterPublicationOptions>,
  ): ReturnType<typeof createInlineParameterPublication> {
    return createInlineParameterPublication({
      sourceKey: (): string => 'r1',
      readVerifiedSource: async (baseline): Promise<VerifiedParameterSource> =>
        verifiedSource(baseline),
      preview: async (): Promise<unknown> => ({ rows: [] }),
      save: async (): Promise<InlineSaveReceipt> => ({ status: 'confirmed' }),
      ...overrides,
    });
  }

  it('读取中来源改变或回执基线错误时不能进入预览', async (): Promise<void> => {
    const preview = vi.fn();
    const save = vi.fn();
    const changed = publication({
      sourceKey: vi.fn().mockReturnValueOnce('r1').mockReturnValue('r2'),
      preview,
      save,
    });
    const stale = publication({
      readVerifiedSource: async (): Promise<VerifiedParameterSource> => verifiedSource('r0'),
      preview,
      save,
    });
    for (const entry of [changed, stale]) {
      await entry.prepare();
      expect(entry.snapshot()).toMatchObject({ phase: 'error', extraction: null });
      await entry.preview();
      await entry.confirmAndPublish();
    }
    expect(preview).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it('取消准备时丢弃晚到结果，取消订阅后不再收到状态变化', async (): Promise<void> => {
    const api = publication({});
    const listener = vi.fn();
    const unsubscribe = api.subscribe(listener);
    const preparing = api.prepare();
    api.select(['ignored']);
    api.setInputs({ ignored: 'ignored' });
    api.setTextReplacements({ ignored: 'ignored' });
    api.cancel();
    unsubscribe();
    const calls = listener.mock.calls.length;
    await preparing;
    expect(api.snapshot()).toMatchObject({
      phase: 'idle',
      extraction: null,
      selected: [],
      inputs: {},
    });
    await api.prepare();
    expect(listener).toHaveBeenCalledTimes(calls);
    expect(api.snapshot().phase).toBe('review');
  });

  it('预览错误和失效选项不会授权保存，修正文本后必须重新预览', async (): Promise<void> => {
    const save = vi.fn();
    const preview = vi
      .fn()
      .mockRejectedValueOnce(new Error('试跑失败'))
      .mockResolvedValue({ rows: [] });
    const api = publication({ preview, save });
    await api.prepare();
    await api.preview();
    expect(api.snapshot()).toMatchObject({
      phase: 'error',
      document: null,
      message: expect.stringContaining('试跑失败'),
    });
    await api.preview();
    expect(api.snapshot().previewDocument).toBeTruthy();
    api.setTextReplacements({});
    await api.confirmAndPublish();
    expect(save).not.toHaveBeenCalled();
    api.select(['missing-candidate']);
    await api.preview();
    expect(api.snapshot()).toMatchObject({ phase: 'error', document: null });
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it.each(['changed', 'unreadable'])(
    '预览成功后来源状态变为 %s 时待发布内容失效',
    async (state): Promise<void> => {
      const save = vi.fn();
      const sourceKey = vi.fn().mockReturnValue('r1');
      const api = publication({ sourceKey, save });
      await api.prepare();
      await api.preview();
      if (state === 'changed') {
        sourceKey.mockReturnValue('r2');
      } else {
        sourceKey.mockImplementation((): never => {
          throw new Error('无法核对来源');
        });
      }
      await api.confirmAndPublish();
      expect(api.snapshot()).toMatchObject({ phase: 'stale', previewDocument: null });
      expect(save).not.toHaveBeenCalled();
    },
  );

  it.each(['reject', 'unknown'] as const)(
    '保存结果 %s 只投递一次且保留原因',
    async (kind): Promise<void> => {
      const save = vi.fn(async (): Promise<InlineSaveReceipt> => {
        if (kind === 'reject') {
          return { status: 'rejected', message: '版本冲突' };
        }
        throw new Error('回执丢失');
      });
      const api = publication({ save });
      await api.prepare();
      await api.preview();
      await api.confirmAndPublish();
      await api.confirmAndPublish();
      expect(save).toHaveBeenCalledOnce();
      expect(api.snapshot()).toMatchObject({
        phase: kind === 'reject' ? 'error' : 'unknown',
        message: expect.stringContaining(kind === 'reject' ? '版本冲突' : '回执丢失'),
      });
    },
  );
});
