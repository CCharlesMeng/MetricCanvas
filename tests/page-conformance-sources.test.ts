import { readFileSync } from 'node:fs';
import type { JsonObject } from '../packages/page/src/query';
import { expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { appendIocComponentFixtures } from '../tools/scripts/conformance-vectors/page-sources';

interface IocFixture {
  id: string;
  iocHeader?: JsonObject;
  sections: Array<{ components: Array<{ type: string; props: JsonObject }> }>;
}

it('retains published IOC component resources after all four key-office pages migrate', (): void => {
  const names = [
    'key-office-filter-demo',
    'key-office-filter-target',
    'key-office-priority-demo',
    'key-office-priority-target',
  ];
  const fixtures = new Map<string, unknown>();
  const outputs = new Map<string, string>();
  for (const name of names) {
    const page: IocFixture = JSON.parse(
      readFileSync(`packages/page/fixtures/contract-valid/${name}.json`, 'utf8'),
    );
    expect(page).not.toHaveProperty('iocHeader');
    expect(page.sections[0].components[0].type).toBe('iocHeader');
    fixtures.set(name, page);
  }
  appendIocComponentFixtures(fixtures, outputs);
  expect([...outputs.keys()]).toEqual(
    names.map((name): string => `page/conformance/valid/ioc-component-${name}.json`),
  );
  for (const name of names) {
    const page: IocFixture = JSON.parse(
      requiredFixture(
        outputs.get(`page/conformance/valid/ioc-component-${name}.json`),
        'outputs entry',
      ),
    );
    expect(page.id).toBe(name);
    expect(page.sections[0].components[0].type).toBe('iocHeader');
  }
});

it('keeps legacy aliases without adding aliases for unrelated current component pages', (): void => {
  const page: IocFixture = JSON.parse(
    readFileSync('packages/page/fixtures/contract-valid/key-office-filter-demo.json', 'utf8'),
  );
  const legacy = structuredClone(page);
  legacy.iocHeader = requiredFixture(
    legacy.sections[0].components.shift(),
    'header component',
  ).props;
  const fixtures = new Map<string, unknown>([
    ['legacy', legacy],
    ['new-header-page', page],
  ]);
  const outputs = new Map<string, string>();
  appendIocComponentFixtures(fixtures, outputs);
  expect([...outputs.keys()]).toEqual(['page/conformance/valid/ioc-component-legacy.json']);
  expect(
    JSON.parse(requiredFixture(outputs.get('page/conformance/valid/ioc-component-legacy.json'), 'ioc-component-legacy.json')),
  ).not.toHaveProperty('iocHeader');
});
