import type { PageDocument } from '@metriccanvas/page';
import type { DqeGatewayConfig } from './dqe';

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  return Object.values(value).every((entry: unknown): boolean => typeof entry === 'string');
}

/** Deployment-only transport configuration; metadata never controls these values. */
export function gatewayConfig(
  env: Readonly<Record<string, string | undefined>>,
): DqeGatewayConfig {
  const endpoint = env.METRICCANVAS_DQE_ENDPOINT;
  const raw: unknown = JSON.parse(env.METRICCANVAS_DQE_HEADERS ?? '{}');
  if (!isStringRecord(raw)) {
    throw new Error('Invalid headers configuration');
  }
  const headers: Record<string, string> = { ...raw };
  const configured = env.METRICCANVAS_DQE_TIMEOUT_MS;
  const timeoutMs = configured === undefined ? undefined : Number(configured);
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new Error('Invalid timeout configuration');
  }
  const finalizationSource = env.METRICCANVAS_FINALIZATION_SOURCE;
  return {
    endpoint,
    headers,
    finalizationSource:
      finalizationSource === undefined ? undefined : JSON.parse(finalizationSource),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  };
}

/** Buffer bytes before decoding so a chunk boundary may split a UTF-8 character. */
export async function readPageInput(input: AsyncIterable<unknown>): Promise<PageDocument> {
  const chunks: Buffer[] = [];
  for await (const chunk of input) {
    if (chunk instanceof Uint8Array) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    } else if (typeof chunk === 'string') {
      chunks.push(Buffer.from(chunk));
    } else {
      throw new TypeError('Invalid input chunk');
    }
  }
  // resolvePageParams validates the complete document before execution.
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
