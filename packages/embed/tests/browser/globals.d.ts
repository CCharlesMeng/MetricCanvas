import type { RuntimeEvent, RuntimeHandle } from '../../src/types';
import type { RuntimeDataGateway } from '../../src';

type GlobalRuntime = typeof import('../../src') & { readonly ready: Promise<GlobalRuntime> };

interface InlineFixture {
  id: string;
  layout?: string;
  meta?: { title?: string };
  sections: Array<{ components: Array<{ props: { title?: string } }> }>;
}
interface QueryFixture {
  schemaVersion: string;
  dataSources: { sales: { source: { initial?: unknown } } };
}

declare global {
  const MetricCanvas: GlobalRuntime;

  /** 由 addInitScript 注入到页面里；只在 page.evaluate 的函数体内可用。 */
  function iocGateway(): RuntimeDataGateway;

  interface Window {
    metric_canvas: GlobalRuntime;
    rebundledMetricCanvas: typeof import('../../src');
    pageDocument: InlineFixture;
    runtime: RuntimeHandle;
    queryPageDocument: QueryFixture;
    queryEvents: RuntimeEvent[];
    queryCalls: Array<{ pagination?: { offset: number; limit: number } }>;
    queryRuntime: RuntimeHandle;
    /** IOC 页面在 query.html 宿主里改走内容服务的 DQE 端点。 */
    iocGateway?: () => RuntimeDataGateway;
    __iocGateway?: RuntimeDataGateway;
    missingRuntime: RuntimeHandle;
    failingRuntime: RuntimeHandle;
    aiSummaryRuntime: RuntimeHandle;
    aiSummaryBodyStats: { queries: number; generates: number };
    aiSummaryRequests: Array<{
      question: string;
      contextInfo: import('@metriccanvas/engine/ui').AiSummaryContextInfo;
    }>;
  }
}

export {};
