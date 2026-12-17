import type { JsonObject } from '../packages/page/src/query';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { readFile, readdir, access, cp, mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { requiredFixture } from './fixtures/required-fixture';
import { upgradePageDocument } from '../packages/page/src/upgrade/upgrade-document';
import { upgradeTableCandidateSearch } from '../packages/page/src/table/candidate-search';
import {
  appendIocComponentFixtures,
  featureConformancePages,
} from '../tools/scripts/conformance-vectors/page-sources';
import { pageFilesById } from '../tools/scripts/page-files.mjs';
import {
  flattenPageComponents,
  pageSchema,
  componentCatalog,
  validate,
  versionPolicy,
  normalizePageDocument,
} from '../packages/page/src/internal';
import {
  minimalExample,
  atPointer,
  buildPageReference,
  referenceNodes,
  validateReferenceLinks,
  stableGeneratedExample,
  type ReferenceMap,
} from '../tools/scripts/page-reference';
import { requiredMinorVersion, supportedVersions } from '../packages/page/src/version';

const root = process.cwd();
const bundle: typeof import('../metriccanvas-authoring/bundle.json') = JSON.parse(
  await readFile('metriccanvas-authoring/bundle.json', 'utf8'),
);
const skills: Array<{ id: string; entrypoint: string; referenceProjection?: string }> =
  bundle.skills ?? [{ id: 'metriccanvas-page-builder', entrypoint: bundle.skill.entrypoint }];
const authorMap = JSON.parse(
  await readFile('docs/page-metadata/reference-map.json', 'utf8'),
) as ReferenceMap;
const inputs = new Map<string, string>();
for (const example of new Set(
  Object.values(authorMap.modules).flatMap((module): string[] => module.examples),
)) {
  if ((featureConformancePages as readonly string[]).includes(example)) {
    inputs.set(
      `page/conformance/valid/${example}.json`,
      await readFile(requiredFixture(pageFilesById('pages').get(`${example}`), example), 'utf8'),
    );
  }
}

for (const file of await readdir('packages/page/fixtures/contract-valid')) {
  if (file.endsWith('.json')) {
    inputs.set(
      `page/conformance/valid/${file}`,
      await readFile(`packages/page/fixtures/contract-valid/${file}`, 'utf8'),
    );
  }
}
appendIocComponentFixtures(
  new Map(
    [...inputs].map(([file, content]): [string, JsonObject] => [
      path.basename(file, '.json'),
      JSON.parse(content),
    ]),
  ),
  inputs,
);
inputs.set(
  'page/conformance/coverage.json',
  await readFile('contracts/metriccanvas/page/conformance/coverage.json', 'utf8'),
);
for (const file of await readdir('contracts/metriccanvas/page/conformance/invalid')) {
  inputs.set(
    `page/conformance/invalid/${file}`,
    await readFile(`contracts/metriccanvas/page/conformance/invalid/${file}`, 'utf8'),
  );
}
const reference = await buildPageReference(
  root,
  pageSchema,
  componentCatalog,
  inputs,
  versionPolicy.current,
);

interface ReferenceIndex {
  semanticGaps: Record<'fields' | 'enums' | 'examples' | 'branches', JsonObject[]>;
  branchCoverage: Array<{ schemaPointer: string; negativeWitness?: { file: string } }>;
  exampleCoverage: Array<Parameters<typeof expectExampleComponent>[1]>;
  nodes: Array<{ pointer: string }>;
  components: Array<{ type: string }>;
}

function schemaMinor(version: string): number {
  const part = version.split('.')[1];
  const minor = Number(part);
  if (!/^\d+$/.test(part) || !Number.isSafeInteger(minor)) {
    throw new Error(`Invalid schema minor: ${version}`);
  }
  return minor;
}

function isCurrentCleanV6Page(original: JsonObject & { schemaVersion: string }): boolean {
  if (!String(original.schemaVersion).startsWith('6.')) {
    return false;
  }
  return !original.iocHeader && !original.dashboardToolbar && validate(original).length === 0;
}

function hasVariantProp(component: object): component is { props: { variant: unknown } } {
  if (!('props' in component) || !component.props || typeof component.props !== 'object') {
    return false;
  }
  return 'variant' in component.props;
}

function expectProjectedExample(content: string, actual: string, file: string): void {
  const original: JsonObject & { schemaVersion: string } = JSON.parse(content);
  if (isCurrentCleanV6Page(original)) {
    expect(actual, file).toBe(content);
    return;
  }
  const upgraded =
    Boolean(original.iocHeader) || String(original.schemaVersion).startsWith('5.')
      ? upgradePageDocument(original)
      : undefined;
  if (upgraded && !upgraded.ok) {
    throw Error(file);
  }
  const { dashboardToolbar: _legacyToolbar, ...candidate } = upgraded?.ok
    ? upgraded.document
    : original;
  upgradeTableCandidateSearch(candidate, []);
  const normalized = normalizePageDocument({ ...candidate, schemaVersion: versionPolicy.current });
  expect(normalized.ok, file).toBe(true);
  if (!normalized.ok) {
    throw new Error(file);
  }
  const projected: JsonObject & { schemaVersion: string } = JSON.parse(actual);
  expect({ ...projected, schemaVersion: versionPolicy.current }, file).toEqual({
    ...normalized.document,
    schemaVersion: versionPolicy.current,
  });
  const declared = String(original.schemaVersion).startsWith('6.')
    ? schemaMinor(original.schemaVersion)
    : 0;
  const floor = Math.max(declared, requiredMinorVersion(normalized.document));
  expect(projected.schemaVersion, file).toBe(
    supportedVersions().find(
      (version): boolean => version.startsWith('6.') && schemaMinor(version) >= floor,
    ),
  );
  expect(validate(projected), file).toEqual([]);
  expect(JSON.parse(actual), file).not.toHaveProperty('iocHeader');
  expect(JSON.parse(actual), file).not.toHaveProperty('dashboardToolbar');
}

function expectExampleComponent(
  document: unknown,
  example: { pointer: string; file: string; type: string; variant?: string },
): void {
  const component = atPointer(document, example.pointer);
  if (!component || typeof component !== 'object' || !('type' in component)) {
    throw new Error(example.file);
  }
  expect(component.type).toBe(example.type);
  if (example.variant !== undefined) {
    if (!hasVariantProp(component)) {
      throw new Error(example.file);
    }
    expect(component.props.variant).toBe(example.variant);
  }
}

describe('页面参考手册生成与分发', (): void => {
  it('派生参考按实际能力选择稳定版本，不随生成器当前作者戳变化', (): void => {
    const document = {
      schemaVersion: versionPolicy.current,
      id: 'stable-example',
      layout: 'dashboard',
      dataSources: {},
      sections: [
        {
          id: 'main',
          components: [
            { id: 'note', type: 'text', layout: { span: 12 }, props: { body: '合成说明' } },
          ],
        },
      ],
    };
    const before = JSON.stringify(document);
    const stable = stableGeneratedExample(document);
    const futureStamp = {
      ...document,
      schemaVersion: `6.${schemaMinor(versionPolicy.current) + 1}`,
    };
    expect(stableGeneratedExample(futureStamp)).toEqual(stable);
    expect(validate(stable)).toEqual([]);
    expect(stable.schemaVersion).not.toBe(versionPolicy.current);
    expect(JSON.stringify(document)).toBe(before);
  });
  it('退役参考全部保留在冻结来源', async (): Promise<void> => {
    const manifest: typeof import('../docs/archive/unified-authoring/2026-09-15-unified-authoring-s0-sources.json') =
      JSON.parse(
        await readFile(
          'docs/archive/unified-authoring/2026-09-15-unified-authoring-s0-sources.json',
          'utf8',
        ),
      );
    expect(manifest.files).toHaveLength(275);
    // Generated contract paths continue to evolve; verify the original bytes archived from sourceCommit.
    const frozen: Record<string, string> = JSON.parse(
      gunzipSync(
        await readFile(
          'docs/archive/authoring-foundation-2026-09/2026-09-15-unified-authoring-s0-frozen.json.gz',
        ),
        { maxOutputLength: 8_000_000 },
      ).toString('utf8'),
    );
    for (const entry of manifest.files) {
      const bytes = Object.hasOwn(frozen, entry.source)
        ? Buffer.from(frozen[entry.source], 'utf8')
        : await readFile(entry.retainedSource);
      expect(createHash('sha256').update(bytes).digest('hex'), entry.reference).toBe(entry.sha256);
    }
  });
  it('独立保留联合必填、动态键、数组项、const和递归引用，不无限展开', (): void => {
    const schema = {
      type: 'object',
      properties: { node: { $ref: '#/definitions/node' } },
      required: ['node'],
      definitions: {
        node: {
          oneOf: [
            {
              type: 'object',
              properties: { kind: { const: 'leaf' }, value: { type: 'string' } },
              required: ['kind', 'value'],
              additionalProperties: false,
            },
            {
              type: 'object',
              properties: {
                kind: { const: 'branch' },
                children: { type: 'array', items: { $ref: '#/definitions/node' } },
              },
              required: ['kind', 'children'],
              additionalProperties: { type: 'number' },
            },
          ],
        },
      },
    };
    const nodes = referenceNodes(schema, {
      modules: {
        'page.md': {
          title: 'page',
          definitions: ['node'],
          keywords: [],
          examples: [],
          sources: [],
        },
      },
      fieldNotes: {},
      enumNotes: {},
    });
    expect(nodes.filter((n): boolean => n.pointer === '#/definitions/node')).toHaveLength(1);
    expect(nodes.find((n): boolean => n.path.endsWith('.value'))).toMatchObject({ required: '本分支必填' });
    expect(
      nodes.find((n): boolean => n.pointer.endsWith('/oneOf/1/properties/children/items'))?.schema.$ref,
    ).toBe('#/definitions/node');
    expect(
      nodes.find((n): boolean => n.pointer.endsWith('/oneOf/1/additionalProperties'))?.schema.type,
    ).toBe('number');
    expect(nodes.some((n): boolean => n.schema.const === 'leaf')).toBe(true);
    expect((): ReturnType<typeof referenceNodes> => referenceNodes(schema, { ...authorMap, modules: {} })).toThrow('Unowned');
  });
  it('所有当前可达定义、组件和枚举都进入检索与文档，单独复制也无断链', async (): Promise<void> => {
    const index: ReferenceIndex = JSON.parse(
      requiredFixture(reference.get('index.json'), 'index.json'),
    );
    expect(index.semanticGaps.fields).toEqual([]);
    expect(index.semanticGaps.enums).toEqual([]);
    expect(index.semanticGaps.examples).toEqual([]);
    expect(index.semanticGaps.branches).toEqual([]);
    expect(
      index.branchCoverage.filter((b: { negativeWitness?: unknown }): unknown => b.negativeWitness),
    ).toHaveLength(Object.keys(authorMap.branchExceptions ?? {}).length);
    for (const example of index.exampleCoverage) {
      const document: JsonObject & { id: string; schemaVersion: string } = JSON.parse(
        requiredFixture(reference.get(example.file), 'reference entry'),
      );
      expectExampleComponent(document, example);
    }
    for (const [file, content] of inputs) {
      if (file.startsWith('page/conformance/invalid/')) {
        const vector: { input: JsonObject; expected: Array<{ type: string; path: string }> } =
          JSON.parse(content);
        expect(
          validate(vector.input).map(
            ({ type, path: issuePath }): Pick<ReturnType<typeof validate>[number], 'type' | 'path'> => ({
              type,
              path: issuePath,
            }),
          ),
          file,
        ).toEqual(
          vector.expected.map(
            ({ type, path: issuePath }: { type: string; path: string }): { type: string; path: string } => ({
              type,
              path: issuePath,
            }),
          ),
        );
        const excerpt: { fullInput: string; expected: Array<{ paths: string[] }> } =
          JSON.parse(
            requiredFixture(
              reference.get(`errors/${path.posix.basename(file)}`),
              'reference entry',
            ),
          );
        expect(excerpt.fullInput, file).toBe(file);
        expect(
          new Set(excerpt.expected.flatMap((issue: { paths: string[] }): string[] => issue.paths)),
          file,
        ).toEqual(new Set(vector.expected.map((issue: { path: string }): string => issue.path)));
      }
    }
    for (const definition of Object.keys(
      (pageSchema as { definitions?: Record<string, unknown> }).definitions ?? {},
    )) {
      expect(
        index.nodes.some((n: { pointer: string }): boolean => n.pointer === `#/definitions/${definition}`),
      ).toBe(true);
    }
    expect(new Set(index.components.map((c: { type: string }): string => c.type))).toEqual(
      new Set(componentCatalog.map((c): typeof c.type => c.type)),
    );
    validateReferenceLinks(new Map(reference));
    for (const module of Object.values(authorMap.modules)) {
      for (const source of module.sources) {
        await access(path.join(root, source));
      }
    }
    for (const [file, content] of reference) {
      if (file.startsWith('examples/') && file.endsWith('.json')) {
        expect(validate(JSON.parse(content)), file).toEqual([]);
      }
    }
    expect(reference.get('components/gauge.md')).toContain('mini');
    expect(reference.get('components/table.md')).toContain('children');
  }, 30_000);
  it('断链、缺锚点、错误JSON Pointer与未登记新定义均失败', (): void => {
    expect((): void => validateReferenceLinks(new Map([['README.md', '[missing](outside.md)']]))).toThrow(
      'Broken reference link',
    );
    expect((): void =>
      validateReferenceLinks(new Map([['README.md', '[missing](README.md#no-anchor)']])),
    ).toThrow('Missing reference anchor');
    expect((): unknown => atPointer({ a: 1 }, '#/missing')).toThrow('Missing JSON Pointer');
    expect(atPointer({ 'a/b': { '~key': 1 } }, '#/a~1b/~0key')).toBe(1);
    expect((): ReturnType<typeof referenceNodes> =>
      referenceNodes(
        {
          properties: { x: { $ref: '#/definitions/new' } },
          definitions: { new: { type: 'string' } },
        },
        authorMap,
      ),
    ).toThrow();
  });
  it('真实复制 Bundle 与独立 Skill 后，相对链接和页面样例仍独立闭合', async (): Promise<void> => {
    const temp = await mkdtemp(path.join(tmpdir(), 'page-reference-copy-'));
    try {
      await cp('metriccanvas-authoring', path.join(temp, 'bundle'), {
        recursive: true,
        filter: (source): boolean =>
          !source
            .split(path.sep)
            .some((part): boolean => ['__pycache__', '.venv', 'node_modules'].includes(part)),
      });
      expect(bundle.skill.entrypoint).toBe('skill/metriccanvas-page-builder/SKILL.md');
      expect(skills.map((skill): string => skill.id)).toEqual([
        'metriccanvas-page-builder',
        'metriccanvas-platform-authoring',
        'metriccanvas-local-authoring',
      ]);
      const prefixes = ['bundle/contract-snapshot/page/reference'];
      for (const skill of skills) {
        const directory = path.dirname(skill.entrypoint);
        await cp(path.join('metriccanvas-authoring', directory), path.join(temp, skill.id), {
          recursive: true,
        });
        const standalone = new Map<string, string>();
        for (const entry of await readdir(path.join(temp, skill.id), {
          recursive: true,
          withFileTypes: true,
        })) {
          if (entry.isFile()) {
            const absolute = path.join(entry.parentPath, entry.name);
            standalone.set(
              path.relative(path.join(temp, skill.id), absolute).split(path.sep).join('/'),
              await readFile(absolute, 'utf8'),
            );
          }
        }
        validateReferenceLinks(standalone);
        if (skill.id === 'metriccanvas-page-builder') {
          prefixes.push(`${skill.id}/references/page-metadata`);
        } else if (skill.id === 'metriccanvas-platform-authoring') {
          expect(standalone.has('workflows/create.md')).toBe(true);
          expect(standalone.has('workflows/edit.md')).toBe(true);
          expect(
            [...standalone.values()].reduce(
              (total, content): number => total + content.split('\n').length,
              0,
            ),
          ).toBeLessThanOrEqual(10000);
        } else {
          expect(standalone.has('references/knowledge.json')).toBe(true);
          expect(standalone.has('scripts/cli.mjs')).toBe(true);
        }
      }
      for (const prefix of prefixes) {
        const copied = new Map<string, string>();
        for (const entry of await readdir(path.join(temp, prefix), {
          recursive: true,
          withFileTypes: true,
        })) {
          if (entry.isFile()) {
            const absolute = path.join(entry.parentPath, entry.name);
            copied.set(
              path.relative(path.join(temp, prefix), absolute).split(path.sep).join('/'),
              await readFile(absolute, 'utf8'),
            );
          }
        }
        expect(copied.size).toBe(reference.size);
        validateReferenceLinks(copied);
        for (const [file, content] of copied) {
          if (file.startsWith('examples/') && file.endsWith('.json')) {
            expect(validate(JSON.parse(content)), file).toEqual([]);
          }
        }
      }
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }, 30000);
  it('产品与Bundle参考逐字一致，合法Skill示例保留来源版本，旧作者形状才迁移', async (): Promise<void> => {
    for (const [file, content] of reference) {
      for (const prefix of [
        'contracts/metriccanvas/page/reference',
        'metriccanvas-authoring/contract-snapshot/page/reference',
      ]) {
        expect(await readFile(`${prefix}/${file}`, 'utf8'), `${prefix}/${file}`).toBe(content);
      }
      for (const skill of skills.filter((candidate): boolean => candidate.id === 'metriccanvas-page-builder')) {
        const actual = await readFile(
          `metriccanvas-authoring/${path.dirname(skill.entrypoint)}/references/page-metadata/${file}`,
          'utf8',
        );
        if (file.startsWith('examples/') && file.endsWith('.json')) {
          expectProjectedExample(content, actual, file);
        } else {
          expect(actual, file).toBe(content);
        }
      }
    }
  });
});

it('standalone component examples retain the fixed controls required by their query graph', async (): Promise<void> => {
  const source: typeof import('../packages/page/fixtures/contract-valid/chart-local-filter-page.json') =
    JSON.parse(
      await readFile('packages/page/fixtures/contract-valid/chart-local-filter-page.json', 'utf8'),
    );
  const component = flattenPageComponents(source).find((c): boolean => c.type === 'mapChart');
  const map = minimalExample(source, component);
  expect(map).toBeDefined();
  if (!map) {
    throw new Error('Missing map example');
  }
  const controls = map.sections
    .flatMap((section): typeof section.components => section.components)
    .filter((control): boolean => control.type === 'filterGroup');
  expect(controls.map((control): unknown => control.props.filterId)).toEqual(['map-region']);
  expect(validate(map)).toEqual([]);
});

it('missing-constant branch witnesses do not become the default component example', (): void => {
  for (const type of ['barChart', 'lineChart', 'pieChart', 'mapChart', 'gauge']) {
    const example: { sections: Array<{ components: Array<{ type: string; props: JsonObject }> }> } =
      JSON.parse(
        requiredFixture(reference.get(`examples/component-${type}.json`), 'reference entry'),
      );
    const component = requiredFixture(
      flattenPageComponents<{ type: string; props: Record<string, unknown> }>(example).find(
        (c): boolean => c.type === type,
      ),
      `component-${type} example`,
    );
    const props = component.props as Record<string, unknown>;
    if (Object.hasOwn(props, 'value')) {
      expect(props.value).not.toBeNull();
    }
    expect(validate(example)).toEqual([]);
  }
});
