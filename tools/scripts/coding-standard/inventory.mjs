/** 仅记录来源、语法类别和位置。值、原文、摘要均不入清单。 */
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import ts from 'typescript';

const FIXTURE = /(?:^|\/)(?:fixtures?|vendor|third[-_]party)(?:\/|$)/i;
const HTML = /^(?:apps|packages|tools\/(?:prototypes|package-build\/fixtures))\/.*\.html?$/i;
const DISTRIBUTED =
  /^(?:(?:apps|packages)\/[^/]+|packages\/engine\/(?:runtime|runtime-ui|widgets|data-gateway))\/src\//;
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'noscript', 'xmp']);
const JS_TYPE = /^(?:text|application)\/(?:x-)?(?:java|ecma)script$/;
const STANDARDS = new Set([
  'http://www.w3.org/1999/xhtml',
  'http://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'http://www.w3.org/XML/1998/namespace',
  'https://json-schema.org/draft/2020-12/schema',
  'http://json-schema.org/draft-07/schema#',
]);

export function inventoryPath(file, source) {
  return !FIXTURE.test(file) && (source || HTML.test(file));
}

function htmlRole(file) {
  if (FIXTURE.test(file)) {
    return 'fixture';
  }
  if (/\/tests?\//.test(file)) {
    return 'test';
  }
  if (file.includes('/examples/')) {
    return 'example';
  }
  return file.includes('/prototypes/') ? 'prototype' : 'entry';
}

function spanLines(body) {
  const code = body.trim();
  return code ? ts.computeLineStarts(code).length : 0;
}

function scriptKind(attributes) {
  const type = (attributes.get('type') ?? '').split(';')[0].trim().toLowerCase();
  if (/^vendor-/i.test(attributes.get('id'))) {
    return 'vendor-block';
  }
  if (/^(?:application|text)\/(?:[\w.-]+\+)?json$/.test(type)) {
    return 'json-data';
  }
  if (type && type !== 'module' && !JS_TYPE.test(type)) {
    return 'data-block';
  }
  const prefix = type === 'module' ? 'module' : 'script';
  return attributes.has('src') ? `${prefix}-reference` : `${prefix}-inline`;
}

// 与仓内 TS 的 DOM 声明同步，不把 once 等普通属性视为事件处理器。
function domEvents() {
  const path = join(dirname(ts.getDefaultLibFilePath({})), 'lib.dom.d.ts');
  const names = readFileSync(path, 'utf8').matchAll(/^\s+(?<event>on[a-z0-9]+):/gm);
  const events = new Set(Array.from(names, (name) => name.groups.event));
  if (!events.has('onclick')) {
    throw new Error('无法识别 TypeScript DOM 事件声明');
  }
  return events;
}

// 仅对仓库维护的普通 HTML 源文件做词法登记，不执行模板或脚本。
function attributesOf(tag, events, report) {
  const fields = new Map();
  const attrs =
    /(?<key>[^\s"'<>\/=]+)(?:\s*=\s*(?:"(?<double>[^"]*)"|'(?<single>[^']*)'|(?<bare>[^\s"'=<>\x60]+)))?/g;
  attrs.lastIndex = tag.groups.tag.length + 1;
  for (const match of tag[0].matchAll(attrs)) {
    const { key, double, single, bare } = match.groups;
    const name = key.toLowerCase();
    const value = double ?? single ?? bare ?? '';
    if (!fields.has(name)) {
      fields.set(name, value);
    }
    if (events.has(name) && match[0].includes('=')) {
      report('P.20', tag.index + match.index, 'event-attribute', spanLines(value));
    }
  }
  return fields;
}

function rawBody(text, tags, { name, start, fields }, report) {
  const closing = new RegExp(`</${name}\\s*>`, 'ig');
  closing.lastIndex = tags.lastIndex;
  const end = closing.exec(text);
  if (!end) {
    report('P.20', start, 'html-unresolved', 0);
    tags.lastIndex = text.length;
    return;
  }
  if (name === 'script' && fields) {
    const detail = scriptKind(fields);
    const body = detail.endsWith('-inline') ? text.slice(tags.lastIndex, end.index) : '';
    report('P.20', start, detail, spanLines(body));
  }
  tags.lastIndex = closing.lastIndex;
}

function htmlBlocks(text, report, events) {
  // 属性中的大于号、注释、原始文本和惰性模板内容不能启动另一个标签。
  const tags = /<!--[^]*?(?:-->|$)|<(?<tag>\/?[a-z][\w:.-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
  let templates = 0;
  for (let tag = tags.exec(text); tag; tag = tags.exec(text)) {
    const name = tag.groups.tag?.toLowerCase();
    if (!name) {
      continue;
    }
    if (name === 'template') {
      templates++;
      report('P.20', tag.index, 'template-block', 0);
      continue;
    }
    if (name === '/template') {
      templates = Math.max(0, templates - 1);
      continue;
    }
    if (!name.startsWith('/')) {
      const fields = templates ? undefined : attributesOf(tag, events, report);
      if (RAW_TEXT.has(name)) {
        rawBody(text, tags, { name, start: tag.index, fields }, report);
      }
    }
  }
  if (templates) {
    report('P.20', text.length, 'html-unresolved', 0);
  }
}

function memberPath(node) {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isAsExpression(node)
  ) {
    return memberPath(node.expression);
  }
  if (ts.isPropertyAccessExpression(node)) {
    return `${memberPath(node.expression)}.${node.name.text}`;
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    !node.argumentExpression.text.includes('.')
  ) {
    return `${memberPath(node.expression)}.${node.argumentExpression.text}`;
  }
  return '';
}

function navigation(node) {
  const browser = /^(?:globalThis\.)?(?:(?:window|self|browser|document)\.)?/;
  if (ts.isCallExpression(node)) {
    const call = memberPath(node.expression);
    if (
      call === 'globalThis.open' ||
      /^(?:globalThis\.)?(?:window|self|browser)\.open$/.test(call)
    ) {
      return 'window.open';
    }
    const method = call.replace(browser, '');
    if (
      call !== method &&
      /^navigation\.(?:navigate|reload|back|forward|traverseTo)$/.test(method)
    ) {
      return method;
    }
    const target =
      /^(?:location\.(?:assign|replace|reload)|history\.(?:go|back|forward|pushState|replaceState))$/;
    return target.test(method) ? method : undefined;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const write = memberPath(node.left).replace(browser, '');
    return /^location(?:\.(?:href|hash|search|pathname))?$/.test(write) ? write : undefined;
  }
  return undefined;
}

function literal(node) {
  if (ts.isStringLiteralLike(node)) {
    return node.text;
  }
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = literal(node.left);
    const b = literal(node.right);
    if (a !== undefined && b !== undefined) {
      return a + b;
    }
  }
  return undefined;
}

function address(value) {
  if (STANDARDS.has(value)) {
    return 'standard-namespace';
  }
  if (/^(?:(?:https?|wss?|ftp):)?\/\/[^/\s?#]+/i.test(value)) {
    return 'network-literal';
  }
  return isIP(value) ? 'ip-literal' : undefined;
}

function componentAttribute(node, report) {
  if (node.type !== 'Attribute' || node.value?.length !== 1 || node.value[0].type !== 'Text') {
    return;
  }
  const value = node.value[0];
  const kind = address(value.data.trim());
  if (kind) {
    report('G.OTH.05', value.start, kind);
  }
}

function inspectCode({ root, ast, offset }, distributed, report) {
  const visit = (node) => {
    const call = navigation(node);
    if (call) {
      report('G.EDV.02', offset + node.getStart(ast), call);
    }
    const value = distributed ? literal(node) : undefined;
    if (value !== undefined) {
      const kind = address(value.trim());
      if (kind) {
        report('G.OTH.05', offset + node.getStart(ast), kind);
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(root);
}

function reporter(file, text, hints) {
  const starts = ts.computeLineStarts(text);
  return (rule, at, detail, lines) => {
    const { line, character } = ts.computeLineAndCharacterOfPosition(starts, at);
    const row = {
      file,
      line: line + 1,
      col: character + 1,
      rule,
      level: 'hint',
      detail,
    };
    hints.push(lines === undefined ? row : { ...row, lines });
  };
}

function inlineCounts(hints) {
  const totals = {
    scripts: 0,
    scriptLines: 0,
    events: 0,
    eventLines: 0,
  };
  for (const row of hints) {
    if (row.detail === 'event-attribute') {
      totals.events++;
      totals.eventLines += row.lines;
      continue;
    }
    if (row.detail === 'script-inline' || row.detail === 'module-inline') {
      totals.scripts++;
      totals.scriptLines += row.lines;
    }
  }
  return totals;
}

export function inventory(tree, paths, { inScope, categoryOf, sourceBlocks, parseBlock }) {
  const events = domEvents();
  const html = [];
  const hints = [];
  let components = 0;
  let distributedFiles = 0;
  let sources = 0;
  for (const file of paths) {
    const text = tree.get(file);
    if (HTML.test(file) && (FIXTURE.test(file) || text !== undefined)) {
      html.push({ file, role: htmlRole(file) });
    }
    if (text === undefined || !inventoryPath(file, inScope(file))) {
      continue;
    }
    const report = reporter(file, text, hints);
    if (HTML.test(file)) {
      htmlBlocks(text, report, events);
      continue;
    }
    sources++;
    components += Number(file.endsWith('.svelte'));
    const distributed = DISTRIBUTED.test(file) && categoryOf(file) === 'product';
    distributedFiles += Number(distributed);
    try {
      const inspect = distributed ? (node) => componentAttribute(node, report) : undefined;
      for (const block of sourceBlocks(file, text, inspect)) {
        inspectCode(parseBlock(file, text, block), distributed, report);
      }
    } catch (cause) {
      throw new Error(`${file} 静态清单未完成，请用基础检查定位解析错误`, { cause });
    }
  }
  return {
    sources,
    components,
    distributedFiles,
    inline: inlineCounts(hints),
    html,
    hints,
  };
}
