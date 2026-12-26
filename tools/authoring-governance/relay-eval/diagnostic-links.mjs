// Run against an extracted dual pack (dashboard/ and report/) from the repository root.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (name) => JSON.parse(readFileSync(name, 'utf8'));
const { diagnosticControls } = read('tools/authoring-governance/relay-eval/ab-cases.json');
const checks = [];
const source = {
  fields: {
    name: { role: 'dimension', type: 'string', label: '名称' },
    val: { role: 'measure', type: 'number', label: '数值', metricCode: 'M123' },
  },
  source: { type: 'inline', rows: [{ name: '华东', val: 1 }] },
};
const samples = {
  METRIC_CARD_TIP_CONFLICT: {
    type: 'metricCard',
    data: { main: 'sales' },
    props: {
      title: '销售',
      tipCode: 'M123',
      rows: [{ label: '金额', valueField: 'val', showDefinition: true }],
    },
  },
  TABLE_MULTI_SLOT_MISSING_ROW_KEY: {
    type: 'table',
    data: { main: 'sales', another: 'more' },
    props: { columns: [{ field: 'name' }, { field: 'val' }] },
  },
};
function probe(pack, layout, code, component, operation) {
  const document = {
    id: 'example',
    layout,
    schemaVersion: '6.153',
    dataSources: { sales: source, ...(component.type === 'table' ? { more: source } : {}) },
    sections: [{ id: 'main', components: [{ id: 'demo', layout: { span: 6 }, ...component }] }],
  };
  const input = JSON.stringify({
    format: 'metriccanvas-mc-request/1',
    requestId: code,
    input: { document },
  });
  const run = spawnSync(process.execPath, [join(pack, 'mc-tools/cli.mjs'), 'invoke', operation], {
    input,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (![0, 2].includes(run.status)) {
    throw run.error ?? new Error(run.stderr);
  }
  const { data } = JSON.parse(run.stdout);
  return (data.errors ?? data.findings ?? []).find((e) => e.code === code)?.invariantId;
}
for (const layout of ['dashboard', 'report']) {
  const pack = join(process.argv[2], layout);
  const { invariants } = read(join(pack, 'mc-content/protocols/invariants.json'));
  for (const [code, id] of Object.entries(diagnosticControls)) {
    const entries = invariants.filter((i) => i.errorCodes.includes(code));
    checks.push({
      layout,
      code,
      id,
      actual: entries.map((i) => i.id),
      passed: entries.length === 1 && entries[0].id === id,
    });
  }
  for (const [code, component] of Object.entries(samples)) {
    for (const operation of ['page.validate', 'page.dry-run']) {
      const actual = probe(pack, layout, code, component, operation);
      checks.push({ layout, operation, code, actual, passed: actual === diagnosticControls[code] });
    }
  }
}
const passed = checks.filter((c) => c.passed).length;
console.log(JSON.stringify({ passed, total: checks.length, checks }, null, 2));
process.exitCode = checks.length === 16 && passed === checks.length ? 0 : 1;
