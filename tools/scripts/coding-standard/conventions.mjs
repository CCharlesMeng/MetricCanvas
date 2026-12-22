/** Candidate conventions. Keep protocol, framework and initialization exceptions visible. */
import { createHash } from 'node:crypto';
import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import ts from 'typescript';
import {
  configVisitor,
  MODULE_MESSAGES,
  moduleDeclarations,
  sourceTestEntry,
} from './module-review.mjs';

export const CONVENTIONS = {
  'late-file-notice': 'G.CMT.04 代码后出现显式文件声明，复核声明归属和适用位置',
  'author-metadata': 'G.OTH.04 声明附带作者标签，核实公开范围与权属声明',
  ...MODULE_MESSAGES,
  'class-name': 'G.NAM.01 检视类和直接构造的函数名是否为大驼峰',
  'function-name': 'G.NAM.02 检视普通函数与类方法的小驼峰写法',
  'binding-name': 'G.NAM.03 检视局部变量与形参，先保留外部协议键和框架绑定',
  'reserved-key': 'G.NAM.05 对象键使用保留字，核实外部契约',
  'number-name': 'G.NAM.06 常量名复述数字，核实业务含义与单位',
  'file-name': 'G.NAM.07 检视普通文件的短横线小写与组件的大驼峰命名',
  'import-case': 'G.NAM.07 相对导入与源码路径大小写不一致，核实解析目标',
  'path-case': 'G.NAM.07 已纳入源码的路径仅大小写不同，核实跨平台引用',
  'trailing-comment': 'G.CMT.01 复核行尾说明的归属和位置',
  'detached-doc': 'G.CMT.01 文档注释与声明之间存在空行，复核说明对象',
  'detached-comment': 'G.CMT.01 注释块与紧随代码之间存在空行，消除空行或转为块内说明',
  'import-group': 'P.10 核实内置、外部、内部导入分组及初始化依赖',
  'namespace-declaration': 'G.MDL.02-TS 核实命名空间能否改为模块，保留环境声明',
};

const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NUMBER_NAMES = [
  'ZERO',
  'ONE',
  'TWO',
  'THREE',
  'FOUR',
  'FIVE',
  'SIX',
  'SEVEN',
  'EIGHT',
  'NINE',
];

function customName(id) {
  return id && ts.isIdentifier(id) && /^[a-zA-Z][a-zA-Z0-9_]*$/.test(id.text);
}

function checkName(ctx, id, kind) {
  if (!customName(id)) {
    return;
  }
  const pattern = kind === 'class-name' ? PASCAL : CAMEL;
  if (!pattern.test(id.text)) {
    ctx.report(kind, id.getStart(ctx.ast));
  }
}

function binding(id, ctx, constant) {
  if (!ts.isIdentifier(id)) {
    for (const entry of id.elements) {
      if (!ts.isBindingElement(entry)) {
        continue;
      }
      if (ts.isObjectBindingPattern(id) && !entry.propertyName) {
        continue;
      }
      binding(entry.name, ctx, constant);
    }
    return;
  }
  if (constant && /^[A-Z][A-Z0-9_]*$/.test(id.text)) {
    return;
  }
  checkName(ctx, id, 'binding-name');
}

function possibleAlias(name, value) {
  if (!ts.isIdentifier(name) || !PASCAL.test(name.text) || !value) {
    return false;
  }
  return (
    ts.isCallExpression(value) ||
    ts.isPropertyAccessExpression(value) ||
    ts.isIdentifier(value) ||
    ts.isAsExpression(value) ||
    ts.isAwaitExpression(value)
  );
}

function isNumberNameConst(name, initializer, constant) {
  if (!constant || !initializer || !ts.isNumericLiteral(initializer)) {
    return false;
  }
  return ts.isIdentifier(name) && NUMBER_NAMES[Number(initializer.text)] === name.text;
}

function variable(node, ctx) {
  if (!ts.isVariableDeclarationList(node.parent)) {
    return;
  }
  const constant = Boolean(node.parent.flags & ts.NodeFlags.Const);
  const { name, initializer } = node;
  if (isNumberNameConst(name, initializer, constant)) {
    ctx.report('number-name', name.getStart(ctx.ast));
  }
  if (constant && ts.isIdentifier(name) && /^[A-Z][A-Z0-9_]*$/.test(name.text)) {
    return;
  }
  if (possibleAlias(name, initializer)) {
    return;
  }
  if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
    ctx.functions.push(name);
    return;
  }
  binding(name, ctx, constant);
}

function reserved(node, ctx) {
  // Nested values and annotated shapes frequently implement an external protocol.
  const owner = node.parent.parent;
  if (!ts.isVariableDeclaration(owner) || owner.type || owner.initializer !== node.parent) {
    return;
  }
  const key = node.name;
  if (!ts.isIdentifier(key) && !ts.isStringLiteral(key)) {
    return;
  }
  const kind = ts.stringToToken(key.text);
  if (kind >= ts.SyntaxKind.FirstReservedWord && kind <= ts.SyntaxKind.LastReservedWord) {
    ctx.report('reserved-key', key.getStart(ctx.ast));
  }
}

function group(path) {
  if (isBuiltin(path)) {
    return 0;
  }
  if (/^(?:[./]|@metriccanvas\/|\$lib\/)/.test(path)) {
    return 2;
  }
  return 1;
}

function importGroup(node, ctx) {
  const clause = node.importClause;
  const named = clause?.namedBindings;
  const onlyTypes =
    named &&
    ts.isNamedImports(named) &&
    !clause.name &&
    named.elements.every((member) => member.isTypeOnly);
  if (!clause || clause.isTypeOnly || onlyTypes) {
    ctx.lastGroup = undefined;
    return;
  }
  const current = group(node.moduleSpecifier.text);
  if (ctx.lastGroup > current) {
    ctx.report('import-group', node.moduleSpecifier.getStart(ctx.ast));
  }
  ctx.lastGroup = current;
}

function namespace(node, ctx) {
  if (!ts.isIdentifier(node.name) || !ts.isSourceFile(node.parent)) {
    return;
  }
  if (ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword)) {
    return;
  }
  ctx.report('namespace-declaration', node.name.getStart(ctx.ast));
}

const S = ts.SyntaxKind;
const CHECKS = new Map([
  [S.ClassDeclaration, (node, ctx) => checkName(ctx, node.name, 'class-name')],
  [S.ClassExpression, (node, ctx) => checkName(ctx, node.name, 'class-name')],
  [
    S.FunctionDeclaration,
    (node, ctx) => {
      if (node.body) {
        ctx.functions.push(node.name);
      }
    },
  ],
  [
    S.MethodDeclaration,
    (node, ctx) => {
      if (node.body && ts.isClassLike(node.parent)) {
        checkName(ctx, node.name, 'function-name');
      }
    },
  ],
  [
    S.NewExpression,
    (node, ctx) => {
      if (ts.isIdentifier(node.expression)) {
        ctx.constructors.add(node.expression.text);
      }
    },
  ],
  [S.VariableDeclaration, variable],
  [
    S.Parameter,
    (node, ctx) => {
      if (node.parent.body && !ts.isParameterPropertyDeclaration(node, node.parent)) {
        binding(node.name, ctx, false);
      }
    },
  ],
  [S.PropertyAssignment, reserved],
  [S.ImportDeclaration, importGroup],
  [S.ModuleDeclaration, namespace],
]);

function finishFunctions(ctx) {
  const jsx = [ts.ScriptKind.JSX, ts.ScriptKind.TSX].includes(ctx.ast.scriptKind);
  for (const name of ctx.functions) {
    if (!customName(name)) {
      continue;
    }
    if (ctx.constructors.has(name.text)) {
      checkName(ctx, name, 'class-name');
      continue;
    }
    if (!jsx || !PASCAL.test(name.text)) {
      checkName(ctx, name, 'function-name');
    }
  }
}

function fileNotice(at, body, ctx) {
  const tag = /^\s*[!*]?\s*SPDX-(?<kind>License-Identifier|FileCopyrightText):\s*\S/.exec(body);
  const first = ctx.ast.statements[0];
  if (tag && first && at > first.getStart(ctx.ast)) {
    const category = tag.groups.kind === 'License-Identifier' ? 'license' : 'copyright';
    ctx.report('late-file-notice', at, category);
  }
}

function authorMetadata(statement, ctx) {
  if (!statement.jsDoc?.length) {
    return;
  }
  const tags = ts.getJSDocTags(statement);
  if (tags.some((tag) => tag.tagName.text === 'example')) {
    return;
  }
  for (const tag of tags) {
    if (tag.tagName.text === 'author' && tag.comment) {
      ctx.report('author-metadata', tag.getStart(ctx.ast));
    }
  }
}

export function createConventions(ctx) {
  const visitConfig = configVisitor(ctx);
  const local = { ast: ctx.ast, report: ctx.report, constructors: new Set(), functions: [] };
  return {
    visit(node) {
      if (node.parent === ctx.ast && !ts.isImportDeclaration(node)) {
        local.lastGroup = undefined;
      }
      if (node.parent === ctx.ast) {
        authorMetadata(node, ctx);
      }
      CHECKS.get(node.kind)?.(node, local);
      visitConfig?.(node);
    },
    finish() {
      finishFunctions(local);
      moduleDeclarations(local);
    },
  };
}

function isLineCommentDirectiveOrDivider(body) {
  return (
    /^\s*(?:biome-ignore|eslint-|prettier-ignore|[#@/]|region\b|endregion\b|istanbul\b|v8\b|SPDX-)/.test(
      body,
    ) || /^\s*[-=*~]{3,}/.test(body)
  );
}

function checkDetachedLineComment(at, end, body, ctx) {
  if (!body.trim() || isLineCommentDirectiveOrDivider(body)) {
    return;
  }
  const first = ctx.ast.statements[0];
  if (!first || at < first.getStart(ctx.ast)) {
    return;
  }
  const lineEnd = ctx.line(end);
  const nextLineStart = ctx.starts[lineEnd + 1];
  if (nextLineStart === undefined) {
    return;
  }
  const nextLineEnd = ctx.starts[lineEnd + 2] ?? ctx.text.length;
  const nextLine = ctx.text.slice(nextLineStart, nextLineEnd).trim();
  if (nextLine.startsWith('//')) {
    return;
  }
  const next = ts.skipTrivia(ctx.text, end);
  const hasBlankGap =
    ctx.line(next) > lineEnd + 1 && !ctx.text.slice(end, next).trim();
  if (next < ctx.text.length && ctx.text[next] !== '}' && hasBlankGap) {
    ctx.report('detached-comment', at);
  }
}

export function commentPosition(match, body, ctx) {
  const at = match.index;
  fileNotice(at, body, ctx);
  const prefix = ctx.text.slice(ctx.starts[ctx.line(at)], at);
  if (match[0].startsWith('//')) {
    if (!prefix.trim()) {
      checkDetachedLineComment(at, at + match[0].length, body, ctx);
      return;
    }
    if (!body.trim()) {
      return;
    }
    if (
      /^\s*(?:biome-ignore|eslint-|prettier-ignore|[#@]|region\b|endregion\b|istanbul\b|v8\b)/.test(
        body,
      )
    ) {
      return;
    }
    ctx.report('trailing-comment', at);
    return;
  }
  if (!match[0].startsWith('/**') || prefix.trim()) {
    return;
  }
  const end = at + match[0].length;
  // Only associate top-level declarations, never a leading file header.
  if (!ctx.declarations) {
    ctx.declarations = new Map(ctx.ast.statements.slice(1).map((n) => [n.getStart(ctx.ast), n]));
  }
  const next = ts.skipTrivia(ctx.text, end);
  if (
    ctx.declarations.has(next) &&
    ctx.line(next) > ctx.line(end) + 1 &&
    !ctx.text.slice(end, next).trim()
  ) {
    ctx.report('detached-doc', at);
  }
}

function fileNameMismatch(file) {
  const base = file.split('/').at(-1);
  if (base.startsWith('+') || base.startsWith('.') || base.startsWith('_')) {
    return false;
  }
  if (base.endsWith('.svelte')) {
    return !PASCAL.test(base.slice(0, -7));
  }
  const parts = base.split('.');
  parts.pop();
  return parts.some((part) => !KEBAB.test(part));
}

export function pathFindings(tree, references) {
  const rows = [];
  const first = new Map();
  const collisions = new Set();
  function add(file, rule) {
    rows.push({
      file,
      line: 1,
      col: 1,
      rule,
      level: 'hint',
      id: file,
      detail: '',
    });
  }
  for (const file of tree.keys()) {
    if (sourceTestEntry(file)) {
      add(file, 'source-test-entry');
    }
    if (fileNameMismatch(file)) {
      add(file, 'file-name');
    }
    const key = file.toLowerCase();
    if (first.has(key)) {
      collisions.add(first.get(key));
      collisions.add(file);
    } else {
      first.set(key, file);
    }
  }
  for (const file of collisions) {
    add(file, 'path-case');
  }
  for (const edge of references) {
    const candidates = targets(edge, first);
    if (candidates.some((path) => tree.has(path))) {
      continue;
    }
    const matches = candidates.map((path) => first.get(path.toLowerCase())).filter(Boolean);
    if (matches.length === 1 && !collisions.has(matches[0])) {
      const id = createHash('sha256').update(edge.path).digest('hex').slice(0, 24);
      rows.push({
        file: edge.file,
        line: edge.line,
        col: edge.col,
        rule: 'import-case',
        level: 'hint',
        id,
        detail: '',
      });
    }
  }
  return rows;
}

function targets(edge, first) {
  const path = posix.join(posix.dirname(edge.file), edge.path);
  if (path.endsWith('.js')) {
    const stem = path.slice(0, -3);
    return [path, `${stem}.ts`, `${stem}.tsx`];
  }
  // 直接引用的运行时文件存在时优先沿用原判定，否则只尝试同模块种类的源码。
  if (/\.[cm]js$/i.test(path) && !first.has(path.toLowerCase())) {
    return [path, `${path.slice(0, -2)}ts`];
  }
  if (posix.extname(path)) {
    return [path];
  }
  const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cts', '.cjs'];
  return [path, ...extensions.flatMap((ext) => [path + ext, `${path}/index${ext}`])];
}

function importSpecifierNode(node) {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isCallExpression(node) && node.expression.kind === S.ImportKeyword) {
    return node.arguments[0];
  }
  return undefined;
}

export function reference(node, ctx) {
  const specifier = importSpecifierNode(node);
  if (!specifier || !ts.isStringLiteralLike(specifier) || !specifier.text.startsWith('.')) {
    return;
  }
  const { ast, file, offset, lineStarts, references } = ctx;
  const at = ts.computeLineAndCharacterOfPosition(lineStarts, offset + specifier.getStart(ast));
  references.push({ file, path: specifier.text, line: at.line + 1, col: at.character + 1 });
}
