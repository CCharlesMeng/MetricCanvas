import assert from 'node:assert/strict';
import { test } from 'node:test';

function nodeFixture(projectFixture, t, lines) {
  const { write, run } = projectFixture(t, { 'main.ts': lines.join('\n') });
  write(
    'tsconfig.json',
    JSON.stringify({
      extends: './base.json',
      compilerOptions: { types: ['node'] },
      include: ['*.ts'],
    }),
  );
  const result = run();
  assert.equal(result.status, 0, JSON.stringify(result.unresolved));
  return result;
}

function selected(result, rule) {
  const rows = result.hints.filter((row) => row.rule === rule);
  assert.ok(rows.every((row) => row.level === 'hint'));
  return rows.map(({ line, col, detail }) => [line, col, detail]);
}

export function registerBoundaryCases(projectFixture) {
  test('v18 Node input review requires real signatures, follows constants and keeps distinct argument roles', (t) => {
    const rows = nodeFixture(projectFixture, t, [
      'import { exec as run, execFileSync } from "node:child_process";',
      'import { readFileSync } from "node:fs";',
      'import { readFile } from "node:fs/promises";',
      'import { resolve } from "node:path";',
      'import { DatabaseSync } from "node:sqlite";',
      'import type { IncomingMessage, ServerResponse } from "node:http";',
      'declare const db: DatabaseSync, request: IncomingMessage, response: ServerResponse;',
      'const label = process.argv[2];',
      'const name = process.env.BOUNDARY_FIXTURE;',
      'const direct = label;',
      'run("echo " + direct);',
      'readFileSync(label);',
      'readFile(resolve("data", name!));',
      'db.prepare(label);',
      'response.setHeader("X-Label", request.headers["x-label"]!);',
      'execFileSync("program", [label]);',
      'db.prepare("select 1").get(label);',
      'response.setHeader("X-Label", "constant");',
      'run("echo constant");',
      'readFile("literal.txt");',
    ]);
    assert.deepEqual(selected(rows, 'node-command-input'), [[11, 5, 'argv/concat']]);
    assert.deepEqual(selected(rows, 'node-file-input'), [
      [12, 14, 'argv/direct'],
      [13, 10, 'env/resolve'],
    ]);
    assert.deepEqual(selected(rows, 'node-sql-input'), [[14, 12, 'argv/direct']]);
    assert.deepEqual(selected(rows, 'node-header-input'), [[15, 31, 'headers/direct']]);
    assert.doesNotMatch(JSON.stringify(rows), /BOUNDARY_FIXTURE|X-Label|echo constant/);
  });

  test('v18 Node input review distinguishes local APIs, checked transformations and mutable aliases', (t) => {
    const rows = nodeFixture(projectFixture, t, [
      'import { readFileSync } from "node:fs";',
      'function exec(input:string) {}',
      'function custom(process: { argv: string[] }) { readFileSync(process.argv[1]); }',
      'function checked(name:string) { return name.trim(); }',
      'let mutable = process.argv[2];',
      'mutable = "fixed";',
      'exec(process.argv[1]);',
      'readFileSync(mutable);',
      'readFileSync(checked(process.argv[1]));',
      'const db = { prepare(text: string) {} };',
      'db.prepare(process.argv[2]);',
      'const response = { setHeader(k: string, v: string) {} };',
      'response.setHeader("X-Label", process.argv[2]);',
      'declare const handle: import("node:fs/promises").FileHandle;',
      'handle.writeFile(process.argv[2]);',
    ]);
    for (const rule of [
      'node-command-input',
      'node-file-input',
      'node-sql-input',
      'node-header-input',
    ]) {
      assert.deepEqual(selected(rows, rule), []);
    }
  });

  test('v18 Node decompression distinguishes a visible output bound, options and unrelated functions', (t) => {
    const rows = nodeFixture(projectFixture, t, [
      'import { gunzipSync as decode, inflateSync, gzipSync } from "node:zlib";',
      'declare const input: Buffer, options: import("node:zlib").ZlibOptions;',
      'decode(input);',
      'inflateSync(input, { level: 2 });',
      'decode(input, { maxOutputLength: 1024 });',
      'decode(input, options);',
      'gzipSync(input);',
      'function gunzipSync(data: Buffer) { return data; }',
      'gunzipSync(input);',
      'decode(input, { maxOutputLength: 0.5 });',
      'decode(input, { maxOutputLength: 1e999 });',
      'decode(input, { maxOutputLength: 8, ...options });',
    ]);
    assert.deepEqual(selected(rows, 'node-inflate-budget'), [
      [3, 1, 'default'],
      [4, 1, 'default'],
      [6, 1, 'options'],
      [10, 1, 'options'],
      [11, 1, 'options'],
      [12, 1, 'options'],
    ]);
  });
}
