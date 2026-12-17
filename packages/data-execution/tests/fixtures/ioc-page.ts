import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { parsePage } from '@metriccanvas/page';
import {
  isQueryDataSource,
  type FilterDeclaration,
  type Page,
  type QueryDataSource,
} from '@metriccanvas/page/internal';

type OfficeSource = QueryDataSource['source'];
type OfficeQuery = OfficeSource['query'];
export type OfficePage = Page & {
  filters: [
    Extract<FilterDeclaration, { type: 'dimension' }>,
    Extract<FilterDeclaration, { type: 'boolean' }>,
    ...FilterDeclaration[],
  ];
  dataSources: {
    offices: QueryDataSource & {
      source: { query: { filterBindings: NonNullable<OfficeQuery['filterBindings']> } };
    };
  };
};

function hasSchemaVersion(value: unknown): value is { schemaVersion: string } {
  if (!value || typeof value !== 'object') {
    return false;
  }
  return 'schemaVersion' in value && typeof value.schemaVersion === 'string';
}

// Compatibility cases exercise the original metadata, including its declared version.
export function iocPage(text: string): Page {
  const raw: unknown = JSON.parse(text);
  const parsed = parsePage(structuredClone(raw));
  if (!parsed.ok) {
    throw Error(JSON.stringify(parsed.errors));
  }
  if (!hasSchemaVersion(raw)) {
    throw Error('缺少页面版本');
  }
  const page = { ...parsed.page, schemaVersion: raw.schemaVersion };
  if (!isDeepStrictEqual(raw, page)) {
    throw Error('IOC 测试需要已展开的页面元数据');
  }
  return page;
}

function assertOfficePage(page: Page): asserts page is OfficePage {
  if (page.filters?.[0]?.type !== 'dimension' || page.filters[1]?.type !== 'boolean') {
    throw Error('代表处测试缺少筛选或查询绑定');
  }
  const source = page.dataSources.offices;
  if (!source || !isQueryDataSource(source) || !source.source.query.filterBindings) {
    throw Error('代表处测试缺少筛选或查询绑定');
  }
}
const officeText = readFileSync(
  'packages/page/fixtures/contract-valid/key-office-priority-demo.json',
  'utf8',
);
export function officePage(id = 'key-office'): OfficePage {
  const page = iocPage(officeText.replaceAll('key-office', id));
  assertOfficePage(page);
  return page;
}
