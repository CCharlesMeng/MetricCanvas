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

function registerNodeCases(projectFixture) {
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

function registerDisclosureCases(projectFixture) {
  test('v19 distinguishes raw typed inputs from credentials and never includes raw arguments', (t) => {
    const result = nodeFixture(projectFixture, t, [
      'import type { IncomingMessage } from "node:http";',
      'declare const req: IncomingMessage;',
      'const field = req.headers.authorization;',
      'console.log(field);',
      'console.warn("label", req.headers["x-fixture"]);',
      'console.info(process.argv[2]);',
      'console.error(process.env);',
      'console.debug("example " + req.headers.cookie);',
      'console.info(process.env.MODE);',
      'const details = JSON.stringify(req.headers);',
      'console.error(details);',
      'new Error(field);',
      'new TypeError("message " + req.headers.cookie);',
      'const headers = new Headers();',
      'console.log(headers.get("AUTHORIZATION"));',
      'new Error(headers.get("Cookie")!);',
      'new Error("fixed message");',
      'const twice = JSON.stringify(details);',
    ]);
    assert.deepEqual(selected(result, 'log-sensitive-source'), [
      [4, 13, 'credential/direct'],
      [7, 15, 'environment/direct'],
      [8, 15, 'credential/concat'],
      [11, 15, 'header-bag/json'],
      [15, 13, 'credential/direct'],
    ]);
    assert.deepEqual(selected(result, 'log-external-input'), [
      [5, 23, 'headers/direct'],
      [6, 14, 'argv/direct'],
      [9, 14, 'env/direct'],
    ]);
    assert.deepEqual(selected(result, 'error-sensitive-source'), [
      [12, 11, 'credential/direct'],
      [13, 15, 'credential/concat'],
      [16, 11, 'credential/direct'],
    ]);
    assert.deepEqual(selected(result, 'serialized-headers'), [[10, 32, 'header-bag']]);
    assert.doesNotMatch(
      JSON.stringify(result),
      /x-fixture|fixed message|AUTHORIZATION|example |Cookie/,
    );
  });

  test('v19 preserves masking, transformed objects, unrelated fields and custom output implementations', (t) => {
    const result = nodeFixture(projectFixture, t, [
      'import type { IncomingMessage } from "node:http";',
      'declare const req: IncomingMessage;',
      'function mask(value: unknown) { return value ? "masked" : ""; }',
      'console.log(mask(req.headers.authorization));',
      'console.log(JSON.stringify(req.headers, (key, value) => mask(value)));',
      'const other = { headers: { authorization: "example" } };',
      'console.log(other.headers.authorization);',
      'new Error(mask(req.headers.cookie));',
      'function debug(console: Console) { console.log(req.headers.authorization); }',
      'function custom(Error: ErrorConstructor) { return new Error(req.headers.cookie); }',
      'const fake = { get(name: string) { return name; } };',
      'console.log(fake.get("Authorization"));',
      'console.info("constant");',
      'const selected = { size: 1 }; JSON.stringify(selected);',
    ]);
    for (const rule of [
      'log-sensitive-source',
      'log-external-input',
      'error-sensitive-source',
      'serialized-headers',
    ]) {
      assert.deepEqual(selected(result, rule), []);
    }
  });

  test('v19 resolves Node console without DOM declarations and preserves shadowed receivers', (t) => {
    const { run, write } = projectFixture(t, {
      'main.ts': [
        'import type { IncomingMessage } from "node:http";',
        'declare const req: IncomingMessage;',
        'const logger = console;',
        'logger.log(req.headers.cookie);',
        'console.warn(process.argv[2]);',
        'function debug(console: Console) { console.log(req.headers.authorization); }',
        'process.stderr.write(req.headers.cookie!);',
        'function local(process: { stderr: { write(message: string): void } }) { process.stderr.write(req.headers.cookie!); }',
      ].join('\n'),
    });
    write(
      'tsconfig.json',
      JSON.stringify({
        extends: './base.json',
        compilerOptions: { types: ['node'], lib: ['ES2022'] },
        include: ['*.ts'],
      }),
    );
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(selected(result, 'log-sensitive-source'), [
      [4, 12, 'credential/direct'],
      [7, 22, 'credential/direct'],
    ]);
    assert.deepEqual(selected(result, 'log-external-input'), [[5, 14, 'argv/direct']]);
  });
}

function registerBrowserCases(projectFixture) {
  test('v20 follows standard storage, session reads and database values while excluding custom receivers', (t) => {
    const { run } = projectFixture(t, {
      'main.ts': [
        'declare const headers: Headers, database: IDBObjectStore;',
        'const value = headers.get("authorization")!;',
        'const session = window.sessionStorage;',
        'const durable = localStorage;',
        'durable.setItem("example", value);',
        'session.setItem("fixture", value);',
        'const draft = session.getItem("draft")!;',
        'durable.setItem("draft", draft);',
        'localStorage.setItem("alternate", sessionStorage.getItem("draft") ?? "");',
        'database.put(value);',
        'database.add(value, "key");',
        'database.put("constant", value);',
        'function masked(value: string) { return "masked"; }',
        'database.put(masked(value));',
        'session.setItem("draft", draft);',
        'durable.setItem("copy", localStorage.getItem("other")!);',
        'durable.setItem("fixed", masked(value));',
        'function other(localStorage: Storage) { localStorage.setItem("mock", value); }',
        'function fake(database: { add(input: string): void }) { database.add(value); }',
        'function closure(sessionStorage: Storage) { durable.setItem("fixed", sessionStorage.getItem("custom")!); }',
      ].join('\n'),
    });
    const result = run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(selected(result, 'storage-sensitive-source'), [
      [5, 28, 'localStorage/credential'],
      [6, 28, 'sessionStorage/credential'],
    ]);
    assert.deepEqual(selected(result, 'session-persistence'), [
      [8, 26, 'direct'],
      [9, 35, 'fallback'],
    ]);
    assert.deepEqual(selected(result, 'database-sensitive-source'), [
      [10, 14, 'put/credential'],
      [11, 14, 'add/credential'],
    ]);
    assert.doesNotMatch(JSON.stringify(result), /authorization|fixture|example/);
  });

  test('v20 locates text controls reaching HTML contexts without classifying plain text or wrappers', (t) => {
    const result = projectFixture(t, {
      'main.ts': [
        'declare const field: HTMLInputElement, target: Element, text: HTMLTextAreaElement;',
        'const value = field.value;',
        'target.innerHTML = value;',
        'target.outerHTML = text.value;',
        'target.insertAdjacentHTML("beforeend", field.value);',
        'target.textContent = value;',
        'function transform(value: string) { return value.trim(); }',
        'target.innerHTML = transform(value);',
        'const fake = { value: "example", innerHTML: "" };',
        'target.innerHTML = fake.value;',
        'fake.innerHTML = value;',
        'target.innerHTML = "static";',
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(selected(result, 'control-html-output'), [
      [3, 20, 'innerHTML'],
      [4, 20, 'outerHTML'],
      [5, 40, 'insertAdjacentHTML'],
    ]);
  });
}

function registerTemplateCases(projectFixture) {
  test('v21 G.EDV.05 resolves the component template compiler, distinct from data and module compilation', (t) => {
    const result = nodeFixture(projectFixture, t, [
      'import { compile as template, compileModule } from "svelte/compiler";',
      'declare const field: HTMLTextAreaElement;',
      'const input = process.argv[2];',
      'template(input, {});',
      'template(field.value, {});',
      'template("static", { filename: input });',
      'compileModule(input, {});',
      'function compile(input: string) { return input; }',
      'compile(input);',
      'function prepare(value: string) { return value.trim(); }',
      'template(prepare(input), {});',
    ]);
    assert.deepEqual(selected(result, 'template-input'), [
      [4, 10, 'argv/direct'],
      [5, 10, 'control/direct'],
    ]);
  });
}

export function registerBoundaryCases(projectFixture) {
  registerNodeCases(projectFixture);
  registerDisclosureCases(projectFixture);
  registerBrowserCases(projectFixture);
  registerTemplateCases(projectFixture);
  registerRandomSourceCases(projectFixture);
  registerPatternCases(projectFixture);
}

function registerRandomSourceCases(projectFixture) {
  test('v22 G.OTH.01 isolates ordinary random values assigned to browser nonce properties', (t) => {
    const result = projectFixture(t, {
      'main.ts': [
        'declare const script: HTMLScriptElement, style: HTMLStyleElement;',
        'const randomValue = Math.random();',
        'script.nonce = String(randomValue);',
        'style.nonce = Math.random().toString(36);',
        'const other = { nonce: "" };',
        'other.nonce = String(randomValue);',
        'script.id = String(randomValue);',
        'function local(Math: { random(): number }) { script.nonce = String(Math.random()); }',
        'declare const supplied: string;',
        'script.nonce = supplied;',
        'const display = Math.random().toString(36);',
      ].join('\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(selected(result, 'nonce-random-source'), [
      [3, 16, 'HTMLScriptElement'],
      [4, 15, 'HTMLStyleElement'],
    ]);
  });
}

function registerPatternCases(projectFixture) {
  test('v24 G.EDV.04 locates dynamic string arguments on standard calls and constructors', (t) => {
    const result = projectFixture(t, {
      'lib.ts': 'export const factory = RegExp;',
      'main.ts': [
        'import { factory as make } from "@lib";',
        'declare const value: string;',
        'const alias = RegExp;',
        'new RegExp(value);',
        'RegExp(value);',
        'new globalThis.RegExp(value, "i");',
        'new alias("item" + value);',
        'make(value);',
        'const literal = "token";',
        'const fixed: string = literal;',
        'RegExp(fixed);',
        'RegExp("static", value);',
        'RegExp("one" + "two");',
        'RegExp(/static/);',
        'new RegExp(/static/, value);',
        'declare const options: "first" | "last";',
        'RegExp(options);',
        'const custom = { factory: RegExp };',
        'new custom.factory(value);',
        'function local(RegExp: RegExpConstructor) { return new RegExp(value); }',
        'const other: typeof RegExp = globalThis.RegExp;',
        'other(value);',
        'RegExp(`fixed${literal}`);',
        'RegExp(`piece${value}`);',
        'let mutable = RegExp;',
        'mutable(value);',
      ].join('\r\n'),
    }).run();
    assert.equal(result.status, 0, JSON.stringify(result.unresolved));
    assert.deepEqual(selected(result, 'dynamic-regexp'), [
      [4, 12, 'new'],
      [5, 8, 'call'],
      [6, 23, 'new'],
      [7, 11, 'new'],
      [8, 6, 'call'],
      [22, 7, 'call'],
      [24, 8, 'call'],
    ]);
  });

  test('v24 G.EDV.04 leaves unresolved patterns for project review', (t) => {
    const result = projectFixture(t, {
      'main.ts': 'import { value } from "./missing"; new RegExp(value);',
    }).run();
    assert.equal(result.status, 2);
    assert.equal(result.state, 'unresolved');
    assert.ok(result.unresolved.some(({ code }) => code === 2307));
    assert.deepEqual(selected(result, 'dynamic-regexp'), []);
  });
}
