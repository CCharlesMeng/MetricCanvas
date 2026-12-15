import type { JsonObject } from '../packages/page/src/query';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { checkMcCoverage } from '../tools/scripts/mc-content/mc-content-coverage';
import { indexFor } from '../tools/scripts/mc-content/mc-content';

type Outputs = Map<string, string>;
function tree(root: string, prefix = ''): Outputs {
  const files: Outputs = new Map();
  for (const item of readdirSync(path.join(root, prefix), { withFileTypes: true })) {
    if (item.name === '__pycache__') {
      continue;
    }
    const file = path.posix.join(prefix, item.name);
    if (item.isDirectory()) {
      for (const entry of tree(root, file)) {
        files.set(...entry);
      }
    } else {
      files.set(file, readFileSync(path.join(root, file), 'utf8'));
    }
  }
  return files;
}
const content = tree('metriccanvas-authoring/mc-content');
const product = tree('metriccanvas-authoring/contract-snapshot');
const authoring = new Map(
  [...tree('metriccanvas-authoring/contracts')].filter(
    ([file]): boolean => !file.startsWith('exported/') || file.endsWith('.json'),
  ),
);
const snapshot: Omit<Parameters<typeof checkMcCoverage>[3], 'tools'> = JSON.parse(
  requiredFixture(content.get('mc-closed-sets/snapshot.json'), 'snapshot.json'),
);
const toolNames = Object.keys(
  JSON.parse(requiredFixture(content.get('index.json'), 'index.json')).tool,
);
const raw = {
  ...snapshot,
  tools: Object.fromEntries(
    toolNames.map((name): [string, JsonObject & { inputSchema: JsonObject }] => [
      name,
      JSON.parse(requiredFixture(content.get(`tool-contracts/${name}.json`), 'content entry')),
    ]),
  ),
};
const map: typeof import('../docs/page-metadata/reference-map.json') = JSON.parse(
  readFileSync('docs/page-metadata/reference-map.json', 'utf8'),
);
const check = (
  outputs: Outputs,
  denominator: {
    authoringTopics?: Partial<typeof map.authoringTopics>;
    modules?: Partial<typeof map.modules>;
  } = map,
): object => checkMcCoverage(outputs, product, authoring, raw, denominator);

describe('MC coverage uses the product denominator', (): void => {
  it('covers the independent product, authoring, topic, tool and component registries', (): void => {
    expect(check(content)).toMatchObject({
      counts: { tools: toolNames.length, components: snapshot.componentCatalog.length },
    });
  });
  it.each(['index.json', 'references/authoring-knowledge/model.json'])(
    'identifies the missing coverage input %s before parsing',
    (file): void => {
      const broken = new Map(content);
      broken.delete(file);
      expect((): object => check(broken)).toThrow(`MC coverage: missing ${file}`);
    },
  );
  it.each([{ modules: {} }, { authoringTopics: {} }])(
    'rejects an incomplete product map %j',
    (incomplete): void => {
      expect((): object => check(content, incomplete)).toThrow('missing modules or authoringTopics');
    },
  );
  it('detects a category omitted by the generator even with a self-consistent index', (): void => {
    const broken = new Map([...content].filter(([file]): boolean => !file.startsWith('knowledge/')));
    broken.set('index.json', JSON.stringify(indexFor(broken)));
    expect((): object => check(broken)).toThrow(/MC coverage/);
  });
  it('detects a newly registered source module instead of counting only generated files', (): void => {
    const denominator = {
      ...map,
      modules: { ...map.modules, 'unselected-module.md': { sources: [] } },
    };
    expect((): object => check(content, denominator)).toThrow(/missing registered module/);
  });
  it('detects an unreachable layout or semantic topic', (): void => {
    const broken = new Map(content);
    const index: { layout: Record<string, string> } = JSON.parse(
      requiredFixture(broken.get('index.json'), 'index.json'),
    );
    delete index.layout.dashboard;
    broken.set('index.json', JSON.stringify(index));
    expect((): object => check(broken)).toThrow(/unreachable layout/);
  });
  it('detects a tool branch lost after registration', (): void => {
    const broken = new Map(content);
    const tool: { inputSchema: { properties: Record<string, JsonObject> } } = JSON.parse(
      requiredFixture(broken.get('tool-contracts/edit_page.json'), 'edit_page.json'),
    );
    delete tool.inputSchema.properties.request;
    broken.set('tool-contracts/edit_page.json', JSON.stringify(tool));
    expect((): object => check(broken)).toThrow(/tool registration drift/);
  });
  it('detects omission of the reviewed Report composition reference', (): void => {
    const broken = new Map(content);
    broken.delete('layouts/report-composition.md');
    broken.set('index.json', JSON.stringify(indexFor(broken)));
    expect((): object => check(broken)).toThrow(/unreachable layout: report-composition/);
  });
  it('requires every product component to explicitly declare authoring support', (): void => {
    expect((): object =>
      checkMcCoverage(
        content,
        product,
        authoring,
        { ...raw, componentCatalog: [...raw.componentCatalog, { type: 'futureComponent' }] },
        map,
      ),
    ).toThrow(/capability declaration missing/);
  });
});
