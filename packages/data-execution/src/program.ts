#!/usr/bin/env node
import type { PageDocument } from '@metriccanvas/page';
import { executePageDataProgram } from './node';
import type { DqeGatewayConfig } from './dqe';

/** Deployment-only transport configuration; metadata never controls these values. */
function gatewayConfig(): DqeGatewayConfig {
  const endpoint = process.env.METRICCANVAS_DQE_ENDPOINT;
  const raw: unknown = JSON.parse(process.env.METRICCANVAS_DQE_HEADERS ?? '{}');
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.values(raw).some((value: unknown) => typeof value !== 'string')
  ) {
    throw new Error('Invalid headers configuration');
  }
  const headers: Record<string, string> = Object.fromEntries(Object.entries(raw));
  const configured = process.env.METRICCANVAS_DQE_TIMEOUT_MS;
  const timeoutMs = configured === undefined ? undefined : Number(configured);
  if (timeoutMs !== undefined && (!Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new Error('Invalid timeout configuration');
  }
  const finalizationSource = process.env.METRICCANVAS_FINALIZATION_SOURCE;
  return {
    endpoint,
    headers,
    finalizationSource:
      finalizationSource === undefined ? undefined : JSON.parse(finalizationSource),
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  };
}

try {
  const chunks: Buffer[] = [];
  const input: AsyncIterable<unknown> = process.stdin;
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
  const metadata: PageDocument = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  const result = await executePageDataProgram(metadata, gatewayConfig());
  process.stdout.write(JSON.stringify(result) + '\n');
} catch {
  // stdout is the complete artifact channel. stderr does not expose transport credentials.
  process.stderr.write('页面取数程序无法执行，请检查页面参数与部署配置。\n');
  process.exitCode = 1;
}
