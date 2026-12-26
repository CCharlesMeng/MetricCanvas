// Run from the repository root against an extracted, trusted Report pack.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const read = (name) => JSON.parse(readFileSync(name, 'utf8'));
const controls = read('tools/authoring-governance/relay-eval/ab-cases.json').reportEditControls;
const seed = read('apps/platform/tests/workbench/fixtures/document-edit.json');
seed.layout = 'report';
seed.schemaVersion = '6.153';
const first = (doc) => doc?.sections[0].components[0];
const componentId = first(seed).id;
const checks = [];
function invoke(name, baseline, operations) {
  const input = { baseline, request: { operations }, resultRecords: {} };
  const run = spawnSync(
    process.execPath,
    [join(process.argv[2], 'mc-tools/cli.mjs'), 'invoke', controls.operation],
    {
      input: JSON.stringify({ format: 'metriccanvas-mc-request/1', requestId: name, input }),
      encoding: 'utf8',
      timeout: 30000,
    },
  );
  if (![0, 2].includes(run.status)) {
    throw run.error ?? new Error(run.stderr);
  }
  const receipt = JSON.parse(run.stdout);
  if (receipt.requestId !== name) {
    throw new Error('Invalid receipt');
  }
  return receipt;
}
function check(name, actual, expected) {
  checks.push({ name, passed: isDeepStrictEqual(actual, expected), actual, expected });
}
function chart(type, order, axis, grouped) {
  const name = [type, order, axis, String(grouped)].join('-');
  const doc = structuredClone(seed);
  const c = first(doc);
  const ds = doc.dataSources[c.data.main];
  const { region, tokens } = ds.fields;
  const product = { ...region, label: '产品', queryField: '产品' };
  ds.fields = order === 'region' ? { region, product, tokens } : { product, region, tokens };
  ds.source.query.body.dsl_list[0].output_dims.push('产品');
  ds.source.initial.rows = ['华东', '华南'].flatMap((area, i) =>
    ['甲', '乙'].map((item, j) => ({ 区域: area, 产品: item, 消耗量: 10 * (2 * i + j + 1) })),
  );
  ds.source.initial.totalCount = 4;
  c.type = type === 'barChart' ? 'lineChart' : 'barChart';
  const props = { title: '区域消耗', series: [{ field: 'tokens', label: '实际消耗' }] };
  if (grouped) {
    props.seriesField = axis === 'region' ? 'product' : 'region';
  }
  const key = (t) => (t === 'barChart' ? 'categoryField' : 'xField');
  c.props = { ...props, [key(c.type)]: axis };
  const r = invoke(name, doc, [
    { id: 'change', type: 'change_component_type', componentId, componentType: type },
  ]);
  check(
    name,
    [r.status, first(r.data.document)?.type, first(r.data.document)?.props],
    ['ok', type, { ...props, [key(type)]: axis }],
  );
}
function toolbar(part, patch) {
  const doc = structuredClone(seed);
  const c = first(doc);
  const name = 'toolbar-' + part + (patch ? '-patch' : '-replace');
  c.type = 'table';
  const prior = {
    search: { fields: ['region'], placeholder: '原搜索' },
    export: { format: 'xlsx', filename: '业务数据' },
  };
  c.props = {
    columns: [
      { field: 'region', title: '区域' },
      { field: 'tokens', title: '消耗量' },
    ],
    toolbar: prior,
  };
  const toolbar =
    part === 'search'
      ? { search: { fields: ['region'], placeholder: '新搜索' } }
      : { export: { format: 'xlsx', filename: '新名称' } };
  const r = invoke(name, doc, [
    {
      id: 'change',
      type: 'set_properties',
      componentId,
      properties: { toolbar },
      ...(patch ? { toolbarMode: 'patch' } : {}),
    },
  ]);
  const disclosed = Boolean(r.data.operations?.[0]?.adjustments?.length);
  check(
    name,
    [r.status, first(r.data.document)?.props.toolbar, disclosed],
    ['ok', patch ? { ...prior, ...toolbar } : toolbar, !patch],
  );
}
function batch(name) {
  const title = first(seed).props.title;
  const a = { type: 'set_title', componentId, title: '新标题', id: 'a' };
  const b = { ...a, id: 'b', componentId: 'missing' };
  const d = { ...a, id: 'd', dependsOn: ['b'] };
  const cases = {
    partial: [[a, b, d], 'partial', '新标题', ['applied', 'failed', 'skipped']],
    'no-change-with-error': [
      [{ ...a, title }, b, d],
      'partial',
      undefined,
      ['unchanged', 'failed', 'skipped'],
    ],
    'all-failed': [[b, d], 'error', undefined, ['failed', 'skipped']],
    'last-write': [[a, { ...a, id: 'b', title: '后写' }], 'ok', '后写', ['applied', 'applied']],
    revert: [[a, { ...a, id: 'b', title }], 'ok', undefined, ['applied', 'applied']],
  };
  const [ops, status, last, steps] = cases[name];
  const r = invoke(name, seed, ops);
  check(
    name,
    [r.status, first(r.data.document)?.props.title, r.data.operations?.map((op) => op.status)],
    [status, last, steps],
  );
}
for (const type of controls.directions) {
  for (const order of controls.axes) {
    for (const axis of controls.axes) {
      for (const grouped of controls.grouped) {
        chart(type, order, axis, grouped);
      }
    }
  }
  const doc = structuredClone(seed);
  const c = first(doc);
  const ds = doc.dataSources[c.data.main];
  c.type = type === 'barChart' ? 'lineChart' : 'barChart';
  c.props = {
    [type === 'barChart' ? 'xField' : 'categoryField']: 'region',
    series: [{ field: 'tokens', label: '实际消耗' }],
  };
  ds.fields.budget = { ...ds.fields.tokens, queryField: '预算', label: '预算' };
  ds.source.query.body.dsl_list[0].output_metrics.push('预算');
  ds.source.initial.rows = ds.source.initial.rows.map((row) => ({ ...row, 预算: row.消耗量 + 1 }));
  const name = 'subset-' + type;
  const r = invoke(name, doc, [
    { id: 'change', type: 'change_component_type', componentId, componentType: type },
  ]);
  check(name, [r.status, first(r.data.document)?.props.series], ['ok', c.props.series]);
}
for (const part of controls.toolbar) {
  for (const patch of [true, false]) {
    toolbar(part, patch);
  }
}
for (const name of controls.batch) {
  batch(name);
}
const passed = checks.filter((c) => c.passed).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exitCode = checks.length === 27 && passed === checks.length ? 0 : 1;
