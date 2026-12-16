import { validate, type PageDocument } from '@metriccanvas/page';
import type { FilterCandidatesGateway, RuntimeDataGateway } from '../../src/ports';

/** Missing prerequisites fail the test at the read site, before any optional fallback can run. */
export function fixtureValue<T>(value: T): NonNullable<T> {
  if (value == null) {
    throw new Error('测试所需的输入或回执缺失');
  }
  return value;
}

export function candidateReader(
  gateway: RuntimeDataGateway,
): FilterCandidatesGateway['fetchFilterCandidates'] {
  return fixtureValue(gateway.fetchFilterCandidates).bind(gateway);
}

/** Validate the source but keep the original document shape for compatibility and mutation tests. */
export function fixtureDocument(text: string): PageDocument {
  const value: unknown = JSON.parse(text);
  assertPageDocument(value);
  return value;
}

function assertPageDocument(value: unknown): asserts value is PageDocument {
  const errors = validate(value);
  if (errors.length > 0) {
    throw new Error(JSON.stringify(errors));
  }
}

export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: ((value: T) => void) | undefined;
  const promise = new Promise<T>((done): void => {
    resolve = done;
  });
  return { promise, resolve: fixtureValue(resolve) };
}
