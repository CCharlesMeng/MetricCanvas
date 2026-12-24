import { expect, it, vi } from 'vitest';
import type { MetricDefinition, MetricDefinitionsGateway } from '../../../runtime/src';
import {
  createMetricDefinitionTip,
  type MetricDefinitionTipState,
} from '../../src/metric-definition/session';

const item: MetricDefinition = {
  code: 'count',
  name: '数量',
  definition: '统计数量',
  formula: 'count',
  manager: '管理人',
  latestUpdateTime: null,
  url: null,
};
type Request = MetricDefinitionsGateway['fetchMetricDefinitions'];
function target(
  code = 'count',
): Parameters<ReturnType<typeof createMetricDefinitionTip>['open']>[0] {
  return { code, anchor: {} as HTMLButtonElement, title: code, keyboard: false };
}

it('coalesces pointer and keyboard activation and reuses a definition only in its locale and gateway', async (): Promise<void> => {
  let locale = 'zh-CN';
  const publish = vi.fn<(state?: MetricDefinitionTipState) => void>();
  const tip = createMetricDefinitionTip(publish, (): string => locale);
  const fetch = vi.fn<Request>().mockResolvedValue([item]);
  const trigger = target();
  tip.open(trigger, fetch);
  tip.open({ ...trigger, keyboard: true }, fetch);
  await Promise.resolve();
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'loaded', keyboard: true, definition: item }),
  );
  tip.close();
  tip.open(target(), fetch);
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'loaded', keyboard: false }),
  );
  expect(fetch).toHaveBeenCalledTimes(1);
  locale = 'en-US';
  tip.open(target(), fetch);
  await Promise.resolve();
  expect(fetch).toHaveBeenLastCalledWith(['count'], expect.objectContaining({ locale }));
  expect(fetch).toHaveBeenCalledTimes(2);
  const replacement = vi.fn<Request>().mockResolvedValue([]);
  tip.setFetch(replacement);
  expect(publish).toHaveBeenLastCalledWith(undefined);
  tip.open(target(), replacement);
  await Promise.resolve();
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'error' }));
  tip.close();
});

it('aborts superseded and closed requests even when the gateway ignores the signal', async (): Promise<void> => {
  const updates: Array<MetricDefinitionTipState | undefined> = [];
  const tip = createMetricDefinitionTip((value): void => {
    updates.push(value);
  });
  const complete: Array<(items: MetricDefinition[]) => void> = [];
  const fetch = vi.fn<Request>().mockImplementation(
    (): Promise<MetricDefinition[]> =>
      new Promise((resolve): void => {
        complete.push(resolve);
      }),
  );
  tip.open(target(), fetch);
  tip.open(target('other'), fetch);
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  complete[0]([item]);
  await Promise.resolve();
  expect(updates.at(-1)).toMatchObject({ code: 'other', phase: 'loading' });
  tip.close();
  complete[1]([{ ...item, code: 'other' }]);
  await Promise.resolve();
  expect(fetch.mock.calls[1][1]?.signal?.aborted).toBe(true);
  expect(updates.map((state): string | undefined => state?.phase)).toEqual([
    'loading',
    'loading',
    undefined,
  ]);
  await tip.retry();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('rejects a mismatched receipt, surfaces failures and permits a successful retry', async (): Promise<void> => {
  const publish = vi.fn();
  const tip = createMetricDefinitionTip(publish);
  const fetch = vi
    .fn<Request>()
    .mockResolvedValueOnce([{ ...item, code: 'other' }])
    .mockRejectedValueOnce(new Error('failed'))
    .mockResolvedValueOnce([item]);
  tip.open(target(), fetch);
  await Promise.resolve();
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'error' }));
  await tip.retry();
  expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({ phase: 'error' }));
  await tip.retry();
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'loaded', definition: item }),
  );
  tip.close();
});

it('opens static definitions immediately without a gateway and cancels in-flight dynamic requests', async (): Promise<void> => {
  const publish = vi.fn<(state?: MetricDefinitionTipState) => void>();
  const tip = createMetricDefinitionTip(publish);
  const fetch = vi.fn<Request>().mockImplementation(
    (): Promise<MetricDefinition[]> => new Promise((): void => undefined),
  );
  tip.open(target(), fetch);
  const staticAnchor = {} as HTMLButtonElement;
  tip.open({ anchor: staticAnchor, title: '总闭环率', text: '静态口径说明', keyboard: false });
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'static', title: '总闭环率', text: '静态口径说明', keyboard: false }),
  );
  tip.open({ anchor: staticAnchor, title: '总闭环率', text: '静态口径说明', keyboard: true });
  expect(publish).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'static', keyboard: true }),
  );
  await tip.retry();
  expect(fetch).toHaveBeenCalledTimes(1);
  tip.close();
  expect(publish).toHaveBeenLastCalledWith(undefined);
});
