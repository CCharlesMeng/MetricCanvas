import type { Locator } from '@playwright/test';

/** Keep synchronous prerequisite checks inside the original Playwright polling attempt. */
export function requireFixture<T>(value: T, name: string): NonNullable<T> {
  if (value === null || value === undefined) {
    throw Error(`缺少测试所需的${name}`);
  }
  return value;
}

type LocatorBox = Awaited<ReturnType<Locator['boundingBox']>>;

export function requiredBox(box: LocatorBox): NonNullable<LocatorBox> {
  return requireFixture(box, '可见元素边界');
}

export function deferredResponse(): { promise: Promise<void>; resolve: () => void } {
  const gate: { resolve?: () => void } = {};
  const promise = new Promise<void>((resolve): void => {
    gate.resolve = resolve;
  });
  return { promise, resolve: requireFixture(gate.resolve, '响应释放函数') };
}

export type FixtureRow = Record<string, string | number | boolean | null>;
export interface DqeReceipt<Row = FixtureRow> {
  code: string;
  data: Row[];
  total_count: number;
}
export interface FixtureResult {
  rows: FixtureRow[];
  totalCount: number;
}

/** Read-only ExcelJS surface used by export assertions, loaded from the engine at runtime. */
export interface WorkbookReader {
  readonly Workbook: new () => {
    readonly xlsx: { readFile: (path: string) => Promise<unknown> };
    readonly worksheets: ReadonlyArray<{
      rowCount: number;
      getCell: (address: string) => {
        text: string;
        value: unknown;
        numFmt: string;
        font: { color?: { argb?: string } };
      };
      getRow: (index: number) => { values: unknown };
      getSheetValues: () => unknown;
    }>;
  };
}
