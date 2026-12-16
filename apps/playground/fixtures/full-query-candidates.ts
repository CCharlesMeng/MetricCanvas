import { createInjectedDqeGateway } from '@metriccanvas/application-runtime';
import { dqeRecord, type JsonObject } from '@metriccanvas/page/internal';
import { candidateEnvelope, candidateHttpRoot } from './full-query-candidate-data';

function trace(phase: 'start' | 'abort', items: readonly JsonObject[], tag?: string): void {
  if (typeof globalThis.dispatchEvent !== 'function') {
    return;
  }
  for (const item of items) {
    const order = dqeRecord(item.order);
    globalThis.dispatchEvent(
      new CustomEvent('metriccanvas:synthetic-column-query', {
        detail: {
          phase,
          kind: Number(order.limit) > 20 ? 'candidate' : 'table',
          offset: Number(order.offset ?? 0),
          ...(tag ? { tag } : {}),
        },
      }),
    );
  }
}

function blockedCandidate(
  signal: AbortSignal | null | undefined,
  items: readonly JsonObject[],
  tag?: string,
): Promise<never> {
  return new Promise((_resolve, reject): void => {
    const abort = (): void => {
      trace('abort', items, tag);
      reject(Object.assign(new Error('synthetic cancelled'), { name: 'AbortError' }));
    };
    if (signal?.aborted) {
      abort();
    } else {
      signal?.addEventListener('abort', abort, { once: true });
    }
  });
}

function waitForCandidateRelease(
  signal: AbortSignal | null | undefined,
  items: readonly JsonObject[],
  tag?: string,
): Promise<void> {
  return new Promise((resolve, reject): void => {
    const type = 'metriccanvas:synthetic-column-continue';
    const finish = (): void => {
      clearTimeout(timer);
      globalThis.removeEventListener(type, finish);
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const abort = (): void => {
      clearTimeout(timer);
      globalThis.removeEventListener(type, finish);
      trace('abort', items, tag);
      reject(signal?.reason);
    };
    const timer = setTimeout(finish, 8000);
    globalThis.addEventListener(type, finish, { once: true });
    signal?.addEventListener('abort', abort, { once: true });
  });
}

type CandidateHttpFetch = (
  items: readonly JsonObject[],
  url: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

/** Exercise the registered application gateway through native DQE envelopes, without a real service. */
export function createFullQueryCandidatesPreview(
  state = 'ready',
  httpFetch?: CandidateHttpFetch,
  tag?: string,
): { dataGateway: ReturnType<typeof createInjectedDqeGateway>; requests: JsonObject[] } {
  const requests: JsonObject[] = [];
  let held = false;
  const fetchImpl: typeof fetch = async (url, init): Promise<Response> => {
    init?.signal?.throwIfAborted();
    const body = JSON.parse(String(init?.body)) as { dsl_list: JsonObject[] };
    requests.push(...structuredClone(body.dsl_list));
    trace('start', body.dsl_list, tag);
    if (httpFetch) {
      return httpFetch(body.dsl_list, url, init);
    }
    if (
      state === 'blocked-candidates' &&
      body.dsl_list.some((item): boolean => Number(dqeRecord(item.order).limit) > 20)
    ) {
      await blockedCandidate(init?.signal, body.dsl_list, tag);
    }
    const delayed = ['progressive-candidates', 'late-truncated', 'candidate-retry'].includes(state);
    if (
      delayed &&
      !held &&
      body.dsl_list.some((item): boolean => Number(dqeRecord(item.order).offset) === 200)
    ) {
      held = true;
      await waitForCandidateRelease(init?.signal, body.dsl_list, tag);
      if (state === 'candidate-retry') {
        throw new TypeError('synthetic network failure');
      }
    }
    return Response.json(candidateEnvelope(body.dsl_list, state));
  };
  const dataGateway = createInjectedDqeGateway(
    fetchImpl,
    undefined,
    (): {
      columnCandidatesMaxRows?: number | undefined;
      dqeEndpoint: string;
      pageMetadataBaseUrl: string;
      authToken: string;
      operatorId: string;
      workspaceId: string;
    } => ({
      dqeEndpoint: httpFetch ? `${candidateHttpRoot}/execute` : '/synthetic-dqe',
      pageMetadataBaseUrl: '/synthetic-pages',
      authToken: 'synthetic',
      operatorId: 'synthetic',
      workspaceId: 'synthetic',
      ...(state === 'raised-limit' ? { columnCandidatesMaxRows: 1200 } : {}),
    }),
  );
  return { dataGateway, requests };
}

/** Hold only the first second-batch request for this Playground page instance. */
export function createHttpCandidatePreview(
  tag?: string,
): ReturnType<typeof createFullQueryCandidatesPreview> & { release(): Promise<void> } {
  const run = Array.from(crypto.getRandomValues(new Uint32Array(4)), (part): string =>
    part.toString(16).padStart(8, '0'),
  ).join('');
  let held = false;
  let released = false;
  const transport: CandidateHttpFetch = async (items, url, init): Promise<Response> => {
    if (
      released ||
      held ||
      !items.some((item): boolean => Number(dqeRecord(item.order).offset) === 200)
    ) {
      return fetch(url, init);
    }
    held = true;
    const signal = init?.signal;
    const onAbort = (): void => trace('abort', items, tag);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await fetch(`${url}?hold=${run}`, init);
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  };
  return {
    ...createFullQueryCandidatesPreview('ready', transport, tag),
    async release(): Promise<void> {
      released = true;
      if (held) {
        await fetch(`${candidateHttpRoot}/release?hold=${run}`, { method: 'POST' });
      }
    },
  };
}
