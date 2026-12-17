import { afterEach, describe, expect, it, vi } from 'vitest';
import * as runtimeErrors from '../src/runtime-errors';
import {
  aiSummaryTaskSession,
  createAiSummaryTaskSession,
  invalidateAiSummaryPage,
} from '../src/ai-summary/runtime/session';
import { summaryContent } from '../src/ai-summary/view/content';
import type { AiSummaryGenerationInput } from '../src/ai-summary/runtime/input';
import type { AiSummarySnapshot } from '../src/ai-summary';

function input(key: string, owner = 'report/revenue'): AiSummaryGenerationInput {
  return {
    key,
    owner,
    question: key,
    contextInfo: {
      pageId: 'report',
      pageRevision: 'r1',
      componentId: owner,
      sectionIds: [],
      timeFilters: {},
      dataSources: [],
    },
  };
}
function deferred(): { promise: Promise<string>; resolve: (text: string) => void } {
  let resolve!: (text: string) => void;
  const promise = new Promise<string>((done): void => {
    resolve = done;
  });
  return { promise, resolve };
}
afterEach((): void => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Report summary application tasks', (): void => {
  it('a discarded generation that never finishes does not occupy the next login session', async (): Promise<void> => {
    vi.useFakeTimers();
    const generate = vi
      .fn()
      .mockImplementationOnce((): Promise<unknown> => new Promise((): void => {}))
      .mockResolvedValue('重新登录后的结果');
    const config = { generate, concurrency: 1, throttleMs: 0 };
    const session = aiSummaryTaskSession(config);
    session.watch(input('same-key'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    invalidateAiSummaryPage(config, 'report');
    let shown: AiSummarySnapshot = { status: 'loading' };
    session.watch(input('same-key'), (next): void => {
      shown = next;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toMatchObject({ text: '重新登录后的结果' });
    expect(generate).toHaveBeenCalledTimes(2);
    session.dispose();
  });
  it('authentication invalidation removes cross-mount cache and rejects late writes for this page only', async (): Promise<void> => {
    vi.useFakeTimers();
    const late = deferred();
    const generate = vi
      .fn()
      .mockResolvedValueOnce('旧正文')
      .mockImplementationOnce((): Promise<string> => late.promise)
      .mockResolvedValue('新正文');
    const config = { generate, throttleMs: 0 };
    const session = aiSummaryTaskSession(config);
    const stop = session.watch(input('cached'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    stop();
    session.watch(input('late'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    invalidateAiSummaryPage(config, 'report');
    late.resolve('失效前迟到正文');
    await vi.advanceTimersByTimeAsync(0);
    let shown: AiSummarySnapshot = { status: 'loading' };
    aiSummaryTaskSession(config).watch(input('cached'), (next): void => {
      shown = next;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toMatchObject({ text: '新正文' });
    session.watch(input('late'), (next): void => {
      shown = next;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toMatchObject({ text: '新正文' });
    expect(generate).toHaveBeenCalledTimes(4);
    invalidateAiSummaryPage(config, 'another-page');
    session.watch(input('cached'), (): void => {});
    expect(generate).toHaveBeenCalledTimes(4);
    session.dispose();
  });
  it('keeps switched-away work, isolates late results and reuses it after remount', async (): Promise<void> => {
    vi.useFakeTimers();
    const old = deferred();
    const current = deferred();
    const generate = vi.fn(
      (question: string): Promise<string> =>
        question === 'September' ? old.promise : current.promise,
    );
    const session = createAiSummaryTaskSession({ generate, throttleMs: 0 });
    let shown: AiSummarySnapshot = { status: 'loading' };
    const stop = session.watch(input('September'), (next): void => {
      shown = next;
    });
    await vi.advanceTimersByTimeAsync(0);
    stop();
    session.watch(input('October'), (next): void => {
      shown = next;
    });
    await vi.advanceTimersByTimeAsync(0);
    current.resolve('十月结论');
    await vi.advanceTimersByTimeAsync(0);
    old.resolve('九月结论');
    await vi.advanceTimersByTimeAsync(0);
    expect(shown).toMatchObject({ status: 'ready', text: '十月结论' });
    session.watch(input('September'), (next): void => {
      shown = next;
    });
    expect(shown).toMatchObject({ status: 'ready', text: '九月结论' });
    expect(generate).toHaveBeenCalledTimes(2);
    session.dispose();
  });

  it('coalesces running input and throttles latest queued input per region', async (): Promise<void> => {
    vi.useFakeTimers();
    const gate = deferred();
    const generate = vi.fn((_question: string): Promise<string> => gate.promise);
    const session = createAiSummaryTaskSession({ generate, throttleMs: 1000, concurrency: 2 });
    const stop = session.watch(input('A'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    session.watch(input('A'), (): void => {});
    stop();
    session.watch(input('B'), (): void => {});
    session.watch(input('C'), (): void => {});
    await vi.advanceTimersByTimeAsync(999);
    expect(generate).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(generate.mock.calls.map((call): string => call[0])).toEqual(['A', 'C']);
    gate.resolve('完成');
    await vi.advanceTimersByTimeAsync(0);
    session.dispose();
  });

  it('limits concurrency across independent summaries without sharing their results', async (): Promise<void> => {
    vi.useFakeTimers();
    const gates = [deferred(), deferred(), deferred()];
    let call = 0;
    const generate = vi.fn((): Promise<string> => gates[call++].promise);
    const session = createAiSummaryTaskSession({ generate, concurrency: 2, throttleMs: 0 });
    for (const owner of ['income', 'customers', 'risk']) {
      session.watch(input(owner, owner), (): void => {});
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(generate).toHaveBeenCalledTimes(2);
    gates[0].resolve('收入结论');
    await vi.advanceTimersByTimeAsync(0);
    expect(generate).toHaveBeenCalledTimes(3);
    gates[1].resolve('客户结论');
    gates[2].resolve('风险结论');
    await vi.advanceTimersByTimeAsync(0);
    session.dispose();
  });

  it('drops an obsolete queued period when returning to an already cached period', async (): Promise<void> => {
    vi.useFakeTimers();
    const generate = vi.fn(async (): Promise<string> => '已完成正文');
    const session = createAiSummaryTaskSession({ generate, throttleMs: 1000 });
    session.watch(input('A'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    session.watch(input('B'), (): void => {});
    session.watch(input('A'), (): void => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(generate).toHaveBeenCalledTimes(1);
    session.dispose();
  });

  it('freezes inputs and retries failures only on an explicit retry', async (): Promise<void> => {
    vi.useFakeTimers();
    const generate = vi
      .fn()
      .mockRejectedValueOnce(new Error('云宝连接失败'))
      .mockResolvedValue('重试结论');
    const session = createAiSummaryTaskSession({ generate, throttleMs: 0 });
    const request = input('retry');
    let state: AiSummarySnapshot = { status: 'loading' };
    session.watch(request, (next): void => {
      state = next;
    });
    request.contextInfo.pageId = 'mutated';
    await vi.advanceTimersByTimeAsync(0);
    expect(generate.mock.calls[0][1].pageId).toBe('report');
    expect(state).toMatchObject({ status: 'error', error: { message: '云宝连接失败' } });
    session.watch(input('retry'), (): void => {});
    expect(generate).toHaveBeenCalledTimes(1);
    session.watch(
      input('retry'),
      (next): void => {
        state = next;
      },
      true,
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(state).toMatchObject({ status: 'ready', text: '重试结论' });
    session.dispose();
  });

  it('expires unobserved completed results while preserving active work', async (): Promise<void> => {
    vi.useFakeTimers();
    const generate = vi.fn(async (): Promise<string> => '结果');
    const session = createAiSummaryTaskSession({
      generate,
      ttlMs: 100,
      maxEntries: 1,
      throttleMs: 0,
    });
    const stop = session.watch(input('old'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    stop();
    await vi.advanceTimersByTimeAsync(101);
    session.watch(input('old'), (): void => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(generate).toHaveBeenCalledTimes(2);
    session.dispose();
  });

  it('uses an exact initial input without making a network request', (): void => {
    const generate = vi.fn();
    const session = createAiSummaryTaskSession({ generate });
    let state: AiSummarySnapshot = { status: 'loading' };
    session.watch({ ...input('initial'), initialBody: '<p>后端首屏正文</p>' }, (next): void => {
      state = next;
    });
    expect(state).toMatchObject({ status: 'ready', text: '<p>后端首屏正文</p>' });
    expect(generate).not.toHaveBeenCalled();
    session.dispose();
  });

  it('isolates a throwing subscriber during completion so sibling observers still receive ready and cached state stays ready', async (): Promise<void> => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(runtimeErrors, 'warnRuntimeFallback').mockImplementation((): void => {});
    const gate = deferred();
    const generate = vi.fn((): Promise<string> => gate.promise);
    const session = createAiSummaryTaskSession({ generate, throttleMs: 0 });
    const received1: AiSummarySnapshot[] = [];
    const received2: AiSummarySnapshot[] = [];

    session.watch(input('shared-key'), (next): void => {
      received1.push(next);
      if (next.status === 'ready') {
        throw new Error('subscriber-1 failed');
      }
    });
    session.watch(input('shared-key'), (next): void => {
      received2.push(next);
    });

    expect(received1).toEqual([{ status: 'loading' }]);
    expect(received2).toEqual([{ status: 'loading' }]);

    await vi.advanceTimersByTimeAsync(0);
    gate.resolve('稳定生成结论');
    await vi.advanceTimersByTimeAsync(0);

    expect(received2).toEqual([
      { status: 'loading' },
      { status: 'ready', format: 'text', text: '稳定生成结论' },
    ]);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    // Late observer must observe ready directly from cache, never an error flipped by observer 1.
    const late: AiSummarySnapshot[] = [];
    session.watch(input('shared-key'), (next): void => {
      late.push(next);
    });
    expect(late).toEqual([{ status: 'ready', format: 'text', text: '稳定生成结论' }]);
    expect(generate).toHaveBeenCalledTimes(1);
    session.dispose();
  });

  it('isolates an error thrown on initial watch delivery and honors unsubscribe, retry, and dispose', async (): Promise<void> => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(runtimeErrors, 'warnRuntimeFallback').mockImplementation((): void => {});
    const generate = vi
      .fn()
      .mockResolvedValueOnce('   ')
      .mockResolvedValueOnce('重试后有效正文');
    const session = createAiSummaryTaskSession({ generate, throttleMs: 0 });
    const received1: AiSummarySnapshot[] = [];
    const received2: AiSummarySnapshot[] = [];

    const stop1 = session.watch(input('retry-isolated'), (next): void => {
      received1.push(next);
      if (next.status === 'loading') {
        throw new Error('initial watch failed');
      }
    });
    session.watch(input('retry-isolated'), (next): void => {
      received2.push(next);
    });
    expect(errorSpy).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(0);
    expect(received2.at(-1)).toMatchObject({
      status: 'error',
      error: { message: expect.stringContaining('没有返回正文') },
    });

    // Unsubscribing observer 1 stops future retry updates while observer 2 + a throwing sibling isolate cleanly.
    stop1();
    const retryEvents: AiSummarySnapshot[] = [];
    session.watch(
      input('retry-isolated'),
      (next): void => {
        if (next.status === 'ready') {
          throw new Error('retry observer failed');
        }
      },
      true,
    );
    session.watch(input('retry-isolated'), (next): void => {
      retryEvents.push(next);
    });
    await vi.advanceTimersByTimeAsync(0);

    expect(received1).toHaveLength(2);
    expect(retryEvents).toEqual([
      { status: 'loading' },
      { status: 'ready', format: 'text', text: '重试后有效正文' },
    ]);
    expect(generate).toHaveBeenCalledTimes(2);

    // Disposed session isolates throwing subscriber while reporting closed status.
    session.dispose();
    const closedSnapshots: AiSummarySnapshot[] = [];
    session.watch(input('after-dispose'), (next): void => {
      closedSnapshots.push(next);
      throw new Error('closed observer failed');
    });
    expect(closedSnapshots).toEqual([{ status: 'error', error: { message: 'AI 总结会话已关闭' } }]);
  });
});

describe('summary HTML tolerance', (): void => {
  it('keeps valid semantic HTML and falls back to readable text for malformed structure', (): void => {
    expect(summaryContent('<p><strong>增长</strong></p>').format).toBe('semanticHtml');
    expect(summaryContent('<h2 style="color:red">增长</h2><p><strong>未闭合')).toEqual({
      status: 'ready',
      format: 'text',
      text: '增长\n未闭合',
    });
    expect(summaryContent('金额 < 3 且 > 0').text).toBe('金额 < 3 且 > 0');
  });
  it('never executes or exposes scripts, resources or event attributes during fallback', (): void => {
    const result = summaryContent(
      '<p onclick="alert(1)">结论 &amp; 数据</p><script>alert(1)</script><img src="/secret">',
    );
    expect(result).toEqual({ status: 'ready', format: 'text', text: '结论 & 数据' });
    expect((): { status: 'ready'; text: string; format?: 'semanticHtml' | 'text' } =>
      summaryContent('  '),
    ).toThrow('没有返回正文');
  });
});
