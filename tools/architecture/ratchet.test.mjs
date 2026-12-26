import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { dependencyGraph } from './imports.mjs';
import { additions, architectureSnapshot, findingsFor, violationsAgainst } from './ratchet.mjs';

import { layerOf, workingTree } from './source-tree.mjs';

const page = 'packages/page/src/';
const exec = 'packages/data-execution/src/';
const runtime = 'packages/engine/runtime/src/';
const widgets = 'packages/engine/widgets/src/';
const view = 'packages/engine/runtime-ui/src/';
const ui = 'packages/ui/src/';
const embed = 'packages/embed/src/';
const manifest = (name, exports) => JSON.stringify({ name, exports });
const scan = (files) => {
  const { graph, allImports } = dependencyGraph(new Map(files));
  return findingsFor(graph, allImports);
};

test('growing a cycle and adding a chord inside the same cycle both fail; removing an edge passes', () => {
  const a = `${exec}a.ts`;
  const b = `${exec}b.ts`;
  const c = `${exec}c.ts`;
  const pair = scan([
    [a, "import './b'"],
    [b, "import './a'"],
    [c, ''],
  ]);
  const triangle = scan([
    [a, "import './b'"],
    [b, "import './a'; import './c'"],
    [c, "import './a'"],
  ]);
  const larger = additions(triangle, pair);
  assert.equal(larger.length, 2);
  assert.ok(larger.some(({ path }) => path.join('|') === [c, a, b, c].join('|')));
  const chord = scan([
    [a, "import './b'; import './c'"],
    [b, "import './a'; import './c'"],
    [c, "import './a'"],
  ]);
  assert.deepEqual(additions(chord, triangle), [{ rule: 'cycle', path: [a, c, a] }]);
  assert.deepEqual(additions(pair, triangle), []);
});

test('exposes transitive re-export violations and a second route to an existing forbidden target', () => {
  const a = `${exec}a.ts`;
  const b = `${page}b.ts`;
  const c = `${page}c.ts`;
  const d = `${view}private.ts`;
  const common = [
    [
      'packages/engine/package.json',
      manifest('@metriccanvas/engine', {
        './ui': { svelte: './runtime-ui/src/private.ts', default: './runtime-ui/src/private.ts' },
      }),
    ],
    ['packages/page/package.json', manifest('@metriccanvas/page', { './internal': './src/b.ts' })],
    [a, "export * from '@metriccanvas/page/internal'"],
    [d, 'export const value = 1;'],
  ];
  const previous = scan([...common, [b, "export * from '@metriccanvas/engine/ui'"], [c, '']]);
  const candidate = scan([
    ...common,
    [b, "export * from '@metriccanvas/engine/ui'; export * from './c'"],
    [c, "export * from '@metriccanvas/engine/ui'"],
  ]);
  const added = additions(candidate, previous);
  assert.ok(
    added.some(
      ({ rule, path }) =>
        rule === 'data-execution boundary' && path.join('|') === [a, b, c, d].join('|'),
    ),
  );
  assert.ok(added.some(({ rule }) => rule === 'page boundary'));
});

test('keeps explicit type imports out of cycles and retains side-effect imports under verbatimModuleSyntax', () => {
  const a = `${exec}a.ts`;
  const b = `${exec}b.ts`;
  const tree = new Map([
    [a, "import type { B } from './b'; export type { B } from './b'; type C = import('./b').B"],
    [b, "import './a'"],
  ]);
  const { graph, typeReferences } = dependencyGraph(tree);
  assert.equal(typeReferences, 3);
  assert.equal(findingsFor(graph).size, 0);
  tree.set(a, "import { type B } from './b'");
  assert.equal(scan(tree).size, 2);
});

test('resolves Svelte module scripts, literal dynamic template imports and extension substitutions', () => {
  const a = `${view}View.svelte`;
  const b = `${view}bridge.ts`;
  const types = "<script module lang='ts'>import type { Value } from './bridge';</script>";
  const files = [
    [a, [types, '<button onclick={() => import(`./bridge.js`)}>Open</button>'].join('')],
    [b, "export { default as View } from './View.svelte'"],
  ];
  assert.equal(scan(files).size, 2);
  assert.equal(scan([[a, "<script>import './bridge'</script>"], files[1]]).size, 2);
  assert.throws(() => scan([[a, '<p>{import(name)}</p>']]), /unresolved import/);
  assert.throws(() => scan([[b, "import './missing'"]]), /unresolved source/);
  assert.throws(() => scan([[b, 'import(someName)']]), /computed module/);
});

test('resolves an inherited TypeScript paths mapping from the source snapshot', () => {
  const a = `${page}caller.ts`;
  const b = `${view}View.svelte`;
  const tree = new Map([
    [
      'tsconfig.base.json',
      JSON.stringify({
        compilerOptions: {
          moduleResolution: 'bundler',
          module: 'ESNext',
          paths: { 'view/*': ['./packages/engine/runtime-ui/src/*'] },
        },
      }),
    ],
    ['packages/page/tsconfig.json', JSON.stringify({ extends: '../../tsconfig.base.json' })],
    [a, "import View from 'view/View.svelte'"],
    [b, '<p>View</p>'],
  ]);
  assert.deepEqual(
    [...scan(tree).values()],
    [
      { rule: 'page boundary', path: [a, b] },
      { rule: 'deep import', path: [a, b] },
    ],
  );
});

test('rejects value and type-only cross-layer deep imports while allowing declared entries and same-layer imports', () => {
  const caller = `${view}caller.ts`;
  const widgetInternal = `${widgets}shared/foo.ts`;
  const runtimeInternal = `${runtime}table/foo.ts`;
  assert.deepEqual(
    [
      ...scan([
        [caller, "import { x } from '../../widgets/src/shared/foo'"],
        [widgetInternal, 'export const x = 1;'],
      ]).values(),
    ],
    [{ rule: 'deep import', path: [caller, widgetInternal] }],
  );
  assert.deepEqual(
    [
      ...scan([
        [caller, "import type { T } from '../../runtime/src/table/foo'"],
        [runtimeInternal, 'export type T = number;'],
      ]).values(),
    ],
    [{ rule: 'deep import', path: [caller, runtimeInternal] }],
  );
  assert.equal(
    scan([
      [
        caller,
        [
          "import { a } from '../../widgets/src';",
          "import { b } from '../../widgets/src/internal';",
          "import { s } from '../../widgets/src/internal-skeleton';",
          "import { r } from '../../widgets/src/internal-summary';",
          "import { c } from '../../runtime/src';",
          "import type { D } from '../../runtime/src/internal';",
          "import { e } from './sub/b';",
        ].join('\n'),
      ],
      [`${widgets}index.ts`, 'export const a = 1;'],
      [`${widgets}internal.ts`, 'export const b = 2;'],
      [`${widgets}internal-skeleton.ts`, 'export const s = 6;'],
      [`${widgets}internal-summary.ts`, 'export const r = 7;'],
      [`${runtime}index.ts`, 'export const c = 3;'],
      [`${runtime}internal.ts`, 'export type D = 4;'],
      [`${view}sub/b.ts`, 'export const e = 5;'],
    ]).size,
    0,
  );
});

test('forbids @metriccanvas/engine and @metriccanvas/embed public entries from importing or re-exporting @metriccanvas/page/internal', () => {
  const pageManifest = [
    'packages/page/package.json',
    manifest('@metriccanvas/page', { '.': './src/index.ts', './internal': './src/internal.ts' }),
  ];
  const pageEntries = [
    [`${page}index.ts`, 'export type Stable = number;'],
    [`${page}internal.ts`, 'export type Internal = string;'],
  ];
  assert.deepEqual(
    [
      ...scan([
        pageManifest,
        ...pageEntries,
        [`${view}index.ts`, "export type { Internal } from '@metriccanvas/page/internal';"],
      ]).values(),
    ],
    [{ rule: 'public internal leak', path: [`${view}index.ts`, `${page}internal.ts`] }],
  );
  assert.deepEqual(
    [
      ...scan([
        pageManifest,
        ...pageEntries,
        [`${embed}types.ts`, "export type { Internal } from '@metriccanvas/page/internal';"],
      ]).values(),
    ],
    [{ rule: 'public internal leak', path: [`${embed}types.ts`, `${page}internal.ts`] }],
  );
  assert.equal(
    scan([
      pageManifest,
      ...pageEntries,
      [`${view}index.ts`, "export type { Stable } from '@metriccanvas/page';"],
      [`${embed}types.ts`, "export type { Stable } from '@metriccanvas/page';"],
    ]).size,
    0,
  );
});

test('guards apps/platform, apps/playground, and metric-canvas against deep imports and cross-app coupling', () => {
  const findings = [
    ...scan([
      [
        'apps/playground/src/lib/bypass.ts',
        "export { x } from '../../../../packages/engine/runtime-ui/src/private';",
      ],
      [`${view}private.ts`, 'export const x = 1;'],
      ['apps/platform/src/lib/cross.ts', "export { y } from '../../../playground/src/lib/helper';"],
      ['apps/playground/src/lib/helper.ts', 'export const y = 2;'],
    ]).values(),
  ];
  assert.ok(
    findings.some(
      (item) =>
        item.rule === 'deep import' &&
        item.path[0] === 'apps/playground/src/lib/bypass.ts' &&
        item.path[1] === `${view}private.ts`,
    ),
  );
  assert.ok(
    findings.some(
      (item) =>
        item.rule === 'platform boundary' &&
        item.path[0] === 'apps/platform/src/lib/cross.ts' &&
        item.path[1] === 'apps/playground/src/lib/helper.ts',
    ),
  );
});

test('forbids packages/ui from importing page, engine, or apps via value, type, or dynamic imports', () => {
  const manifests = [
    ['packages/page/package.json', manifest('@metriccanvas/page', { '.': './src/index.ts' })],
    [
      'packages/engine/package.json',
      manifest('@metriccanvas/engine', {
        './runtime': './runtime/src/index.ts',
        './ui': './runtime-ui/src/index.ts',
      }),
    ],
    [`${page}index.ts`, 'export const pageVersion = 1; export type PageDoc = { id: string };'],
    [`${runtime}index.ts`, 'export type RuntimeState = { ready: boolean };'],
    [`${view}index.ts`, 'export const mount = () => {}; export type ViewHandle = { id: string };'],
    ['apps/platform/src/entry.ts', 'export const boot = () => {};'],
  ];

  const valueLeak = `${ui}value-leak.ts`;
  const valueFindings = [
    ...scan([
      ...manifests,
      [valueLeak, "import { pageVersion } from '@metriccanvas/page';"],
    ]).values(),
  ];
  assert.ok(
    valueFindings.some(
      (item) =>
        item.rule === 'ui boundary' &&
        item.path.join('|') === [valueLeak, `${page}index.ts`].join('|'),
    ),
  );

  const typeLeak = `${ui}type-leak.ts`;
  const typeTree = new Map([
    ...manifests,
    [
      typeLeak,
      [
        "import type { PageDoc } from '@metriccanvas/page';",
        "export type { RuntimeState } from '@metriccanvas/engine/runtime';",
        "export type ViewAlias = import('@metriccanvas/engine/ui').ViewHandle;",
        'export type Pair = [PageDoc, ViewAlias];',
      ].join('\n'),
    ],
  ]);
  const {
    graph: typeGraph,
    allImports: typeAllImports,
    typeReferences,
  } = dependencyGraph(typeTree);
  assert.equal(typeReferences, 3);
  assert.equal(typeGraph.get(typeLeak)?.size, 0);
  const typeFindings = [...findingsFor(typeGraph, typeAllImports).values()];
  for (const target of [`${page}index.ts`, `${runtime}index.ts`, `${view}index.ts`]) {
    assert.ok(
      typeFindings.some(
        (item) =>
          item.rule === 'ui boundary' && item.path.join('|') === [typeLeak, target].join('|'),
      ),
      `expected ui boundary finding for type-only import ${target}`,
    );
  }

  const dynamicLeak = `${ui}dynamic-leak.ts`;
  const svelteLeak = `${ui}SvelteLeak.svelte`;
  const dynamicFindings = [
    ...scan([
      ...manifests,
      [dynamicLeak, "export const loadView = () => import('@metriccanvas/engine/ui');"],
      [
        svelteLeak,
        "<button onclick={() => import('../../../apps/platform/src/entry')}>Open</button>",
      ],
    ]).values(),
  ];
  assert.ok(
    dynamicFindings.some(
      (item) =>
        item.rule === 'ui boundary' &&
        item.path.join('|') === [dynamicLeak, `${view}index.ts`].join('|'),
    ),
  );
  assert.ok(
    dynamicFindings.some(
      (item) =>
        item.rule === 'ui boundary' &&
        item.path.join('|') === [svelteLeak, 'apps/platform/src/entry.ts'].join('|'),
    ),
  );

  assert.equal(
    scan([
      [
        `${ui}Button.svelte`,
        "<script lang='ts'>import { onMount } from 'svelte'; import { icon } from './icon';</script>",
      ],
      [`${ui}icon.ts`, 'export const icon = "ok";'],
    ]).size,
    0,
  );
});

test('allows intentional same-layer widget composition such as PieChart composing CategoryBreakdown', () => {
  const pie = `${widgets}components/pie-chart/PieChart.svelte`;
  const breakdown = `${widgets}components/category-breakdown/CategoryBreakdown.svelte`;
  const rows = `${widgets}components/category-breakdown/rows.ts`;
  const findings = scan([
    ['packages/ui/package.json', manifest('@metriccanvas/ui', { '.': './src/index.ts' })],
    [
      'packages/page/package.json',
      manifest('@metriccanvas/page', { './internal': './src/internal.ts' }),
    ],
    [`${ui}index.ts`, 'export const Button = {};'],
    [`${page}internal.ts`, 'export type CategoryBreakdownProps = { title?: string };'],
    [
      rows,
      "import type { CategoryBreakdownProps } from '@metriccanvas/page/internal'; export type Row = CategoryBreakdownProps;",
    ],
    [
      breakdown,
      "<script lang='ts'>import { Button } from '@metriccanvas/ui'; import type { Row } from './rows';</script>",
    ],
    [
      pie,
      [
        "<script lang='ts'>",
        "import CategoryBreakdown from '../category-breakdown/CategoryBreakdown.svelte';",
        "import type { Row } from '../category-breakdown/rows';",
        '</script>',
      ].join(' '),
    ],
  ]);
  assert.equal(findings.size, 0);
});

test('forbids runtime-ui from importing upper or peer assembly layers such as platform, embed, metric-canvas, or data-gateway', () => {
  const caller = `${view}leak.ts`;
  const typeCaller = `${view}type-leak.ts`;
  const manifests = [
    ['packages/embed/package.json', manifest('@metriccanvas/embed', { '.': './src/index.ts' })],
    [
      'packages/metric-canvas/package.json',
      manifest('@metriccanvas/metric-canvas', { '.': './src/index.ts' }),
    ],
    [
      'packages/engine/package.json',
      manifest('@metriccanvas/engine', {
        './data-gateway': './data-gateway/src/index.ts',
        './runtime': './runtime/src/index.ts',
        './widgets': './widgets/src/index.ts',
      }),
    ],
    ['packages/page/package.json', manifest('@metriccanvas/page', { '.': './src/index.ts' })],
    [
      'packages/data-execution/package.json',
      manifest('@metriccanvas/data-execution', { '.': './src/index.ts' }),
    ],
    ['packages/ui/package.json', manifest('@metriccanvas/ui', { '.': './src/index.ts' })],
    [`${embed}index.ts`, 'export const mount = () => {};'],
    ['packages/metric-canvas/src/index.ts', 'export const Canvas = {};'],
    ['packages/engine/data-gateway/src/index.ts', 'export type Gateway = { id: string };'],
    ['apps/platform/src/entry.ts', 'export const platformBoot = () => {};'],
    [`${runtime}index.ts`, 'export const run = () => {};'],
    [`${widgets}index.ts`, 'export const Widget = {};'],
    [`${ui}index.ts`, 'export const Button = {};'],
    [`${exec}index.ts`, 'export const fetchRows = () => [];'],
    [`${page}index.ts`, 'export const pageVersion = 1;'],
  ];

  const findings = [
    ...scan([
      ...manifests,
      [
        caller,
        [
          "import { mount } from '@metriccanvas/embed';",
          "import { Canvas } from '@metriccanvas/metric-canvas';",
          "import { platformBoot } from '../../../../apps/platform/src/entry';",
          'export const refs = [mount, Canvas, platformBoot];',
        ].join('\n'),
      ],
      [typeCaller, "export type { Gateway } from '@metriccanvas/engine/data-gateway';"],
    ]).values(),
  ];

  for (const [from, target] of [
    [caller, `${embed}index.ts`],
    [caller, 'packages/metric-canvas/src/index.ts'],
    [caller, 'apps/platform/src/entry.ts'],
    [typeCaller, 'packages/engine/data-gateway/src/index.ts'],
  ]) {
    assert.ok(
      findings.some(
        (item) =>
          item.rule === 'runtime-ui boundary' && item.path.join('|') === [from, target].join('|'),
      ),
      `expected runtime-ui boundary finding for ${from} -> ${target}`,
    );
  }

  assert.equal(
    scan([
      ...manifests,
      [
        `${view}valid.ts`,
        [
          "import { run } from '@metriccanvas/engine/runtime';",
          "import { Widget } from '@metriccanvas/engine/widgets';",
          "import { Button } from '@metriccanvas/ui';",
          "import { fetchRows } from '@metriccanvas/data-execution';",
          "import { pageVersion } from '@metriccanvas/page';",
          'export const ok = [run, Widget, Button, fetchRows, pageVersion];',
        ].join('\n'),
      ],
    ]).size,
    0,
  );
});

test('architecture guide lists every direct layer dependency and distinguishes type-only links', () => {
  const { graph, allImports } = dependencyGraph(workingTree());
  const aliases = new Map([
    ['application-runtime', 'appRt'],
    ['data-execution', 'exec'],
    ['data-gateway', 'gw'],
    ['runtime-ui', 'rui'],
    ['metric-canvas', 'mc'],
  ]);
  const label = (file) => aliases.get(layerOf(file)) ?? layerOf(file);
  const links = new Map();
  for (const [source, targets] of allImports) {
    for (const target of targets) {
      const from = label(source);
      const to = label(target);
      if (from !== to && to !== 'outside') {
        const key = [from, to].join(' ');
        links.set(key, links.get(key) || graph.get(source).has(target));
      }
    }
  }
  const expected = Array.from(links, ([key, value]) =>
    key.replace(' ', value ? ' --> ' : ' -. type .-> '),
  );
  const guide = readFileSync(new URL('../../ARCHITECTURE.md', import.meta.url), 'utf8');
  const diagram = guide.split('```mermaid')[1].split('```')[0];
  const actual = diagram
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /-->|\.->/.test(line));
  assert.deepEqual(actual.sort(), expected.sort());
});

const core = 'metriccanvas-authoring/core/';
const consumer = `${core}page/edit.ts`;
const snapshot = (files) => architectureSnapshot(dependencyGraph(new Map(files)));

test('authoring accepts page entries, Node tooling and local contracts but rejects missing inputs', () => {
  const files = [
    ['packages/page/src/internal-edit.ts', ''],
    [
      'packages/page/package.json',
      manifest('@metriccanvas/page', { '.': './src/index.ts', './internal': './src/internal.ts' }),
    ],
    [`${page}index.ts`, ''],
    [`${page}internal.ts`, ''],
    [`${core}policy.json`, '{}'],
    [
      consumer,
      "import '@metriccanvas/page'; import '@metriccanvas/page/internal'; import '../../../packages/page/src/internal-edit'; import 'node:fs'; import '../policy.json'",
    ],
  ];
  const current = snapshot(files);
  assert.equal(current.strict.size + current.privateImports.size, 0);
  assert.throws(() => snapshot(files.slice(0, -1)), /Missing authoring source/);
  for (const name of [
    './missing',
    '../../../packages/page/src/missing',
    '$pages/foo',
    '../missing.json',
    './foo.ts?raw',
  ]) {
    assert.throws(() => snapshot([[consumer, `import '${name}'`]]), /unresolved/);
  }
});

test('authoring compares exact private paths and rejects promotions from type-only to runtime', () => {
  const files = [
    [
      `${core}tsconfig.json`,
      JSON.stringify({ compilerOptions: { paths: { '@page/*': ['../../packages/page/src/*'] } } }),
    ],
    [`${page}first.ts`, ''],
    [`${page}second.ts`, ''],
  ];
  const check = (code) => snapshot([...files, [consumer, code]]);
  const baseline = check("import type { X } from '@page/first'");
  const empty = check('');
  assert.equal(baseline.privateImports.size, 1);
  assert.equal(violationsAgainst(baseline, baseline).size, 0);
  assert.equal(violationsAgainst(empty, baseline).size, 0);
  assert.equal(violationsAgainst(baseline, empty).size, 1);
  for (const code of [
    "import '../../../packages/page/src/first'",
    "export type { X } from '@page/second'",
    "export * from '@page/second'",
    "import('@page/second')",
  ]) {
    assert.equal(violationsAgainst(check(code), baseline).size, 1, code);
  }
});

test('existing illegal directions, cycles and non-authoring deep imports always block', () => {
  for (const files of [
    [[consumer, "import 'svelte'"]],
    [[consumer, "import '../../../tools/authoring-governance/build-profile-pack'"]],
    [
      [consumer, "import '../../../apps/platform/src/start'"],
      ['apps/platform/src/start.ts', ''],
    ],
    [
      [consumer, "import '../../../packages/engine/runtime-ui/src/index'"],
      [`${view}index.ts`, ''],
    ],
    [
      [consumer, ''],
      [
        `${page}index.ts`,
        "export type { X } from '../../../metriccanvas-authoring/core/page/edit'",
      ],
    ],
    [[consumer, "import './edit'"]],
    [
      [consumer, ''],
      [`${page}x.ts`, ''],
      [`${exec}b.ts`, "import '../../page/src/x'"],
    ],
    [
      [consumer, ''],
      [`${page}index.ts`, "import 'node:crypto'"],
    ],
  ]) {
    const current = snapshot(files);
    assert.ok(violationsAgainst(current, current).size > 0, JSON.stringify(files));
  }
});

test('both Git snapshots discover authoring modules, including untracked working files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'architecture-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir });
  git('init', '-q');
  mkdirSync(join(dir, core), { recursive: true });
  writeFileSync(join(dir, core, 'a.ts'), '');
  git('add', core);
  git('-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-qm', 'snapshot');
  writeFileSync(join(dir, core, 'b.ts'), '');
  const source = new URL('./source-tree.mjs', import.meta.url);
  const result = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import { committedTree, workingTree } from '${source}';
     console.log(JSON.stringify([[...committedTree('HEAD').keys()], [...workingTree().keys()].sort()]));`,
    ],
    { cwd: dir, encoding: 'utf8' },
  );
  assert.deepEqual(JSON.parse(result), [[`${core}a.ts`], [`${core}a.ts`, `${core}b.ts`]]);
});
