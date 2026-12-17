import { posix } from 'node:path';
import ts from 'typescript';
import { localNames } from './expressions.mjs';

const S = ts.SyntaxKind;
const OTHER_DOC_SCOPE = new Set(['callback', 'example', 'inheritdoc', 'overload', 'typedef']);
const EXTRA_BINDINGS = new Set([
  S.FunctionExpression,
  S.ClassExpression,
  S.ImportEqualsDeclaration,
]);
const CONFIG = /^[^.].*\.config\.[cm]?[jt]s$/;
export const MODULE_MESSAGES = {
  'distribution-options': 'P.11 分发构建显式配置调试选项，核对生效模式及制品清单',
  'doc-parameter': 'P.02 文档参数未在具名函数的形参中找到，复核注释是否过时',
  'export-function-style': 'P.05 同模块具名导出的函数写法混用，核实提升与绑定差异',
  'dynamic-config': 'G.PRJ.04 配置脚本存在动态行为，核实工具支持和环境依赖',
  'source-test-entry': 'P.12 源码目录中发现测试入口，核实包归属和测试发现范围',
};

export function sourceTestEntry(file) {
  return (
    /^(?:apps|packages)\/[^/]+\/src\/.+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file) &&
    !/(?:^|\/)(?:__tests__|tests?|fixtures?)\//.test(file)
  );
}

function compareDocs(node, ctx) {
  if (!node.jsDoc || node.parameters.some((p) => !ts.isIdentifier(p.name))) {
    return;
  }
  const doc = node.jsDoc.at(-1);
  if (
    !doc ||
    ctx.ast.getLineAndCharacterOfPosition(node.getStart(ctx.ast)).line >
      ctx.ast.getLineAndCharacterOfPosition(doc.end).line + 1
  ) {
    return;
  }
  if (/\{@inheritDoc\b/i.test(doc.getText(ctx.ast))) {
    return;
  }
  const tags = ts.getJSDocTags(node);
  if (tags.some((t) => OTHER_DOC_SCOPE.has(t.tagName.text.toLowerCase()))) {
    return;
  }
  const params = new Set(node.parameters.map((p) => p.name.text));
  for (const tag of tags) {
    if (ts.isJSDocParameterTag(tag) && ts.isIdentifier(tag.name) && tag.name.text) {
      if (!params.has(tag.name.text)) {
        ctx.report('doc-parameter', tag.name.getStart(ctx.ast));
      }
    }
  }
}

function modifier(node, kind) {
  return ts.getModifiers(node)?.some((m) => m.kind === kind);
}

function usesReceiver(node) {
  if (ts.isClassLike(node) || ts.isTypeNode(node)) {
    return false;
  }
  if (ts.isFunctionLike(node) && !ts.isArrowFunction(node)) {
    return false;
  }
  if (node.kind === S.ThisKeyword || node.kind === S.SuperKeyword || ts.isMetaProperty(node)) {
    return true;
  }
  if (ts.isIdentifier(node) && node.text === 'arguments') {
    return true;
  }
  return ts.forEachChild(node, usesReceiver);
}

function comparable(name, fn, ctx) {
  if (!ts.isIdentifier(name) || !/^[a-z]/.test(name.text) || ctx.constructors.has(name.text)) {
    return false;
  }
  if (fn.asteriskToken || fn.parameters.some((p) => p.name.text === 'this' || usesReceiver(p))) {
    return false;
  }
  return !usesReceiver(fn.body);
}

function style(name, fn, kind, groups, ctx) {
  if (!comparable(name, fn, ctx)) {
    return;
  }
  const asyncMode = Boolean(modifier(fn, S.AsyncKeyword));
  const seen = groups.get(asyncMode) ?? new Set();
  if (seen.size && !seen.has(kind)) {
    const first = seen.values().next().value;
    ctx.report('export-function-style', name.getStart(ctx.ast), `${first}/${kind}`);
  }
  seen.add(kind);
  groups.set(asyncMode, seen);
}

function constantStyles(statement, groups, ctx) {
  if (!(statement.declarationList.flags & ts.NodeFlags.Const)) {
    return;
  }
  for (const { name, type, initializer } of statement.declarationList.declarations) {
    if (!initializer || type) {
      continue;
    }
    const fn = ts.skipParentheses(initializer);
    if (ts.isArrowFunction(fn)) {
      style(name, fn, 'arrow', groups, ctx);
      continue;
    }
    if (ts.isFunctionExpression(fn)) {
      style(name, fn, 'expression', groups, ctx);
    }
  }
}

function namedExport(node) {
  return modifier(node, S.ExportKeyword) && !modifier(node, S.DefaultKeyword);
}

function isNamedFunctionBody(node, signatures) {
  return (
    ts.isFunctionDeclaration(node) &&
    Boolean(node.name) &&
    Boolean(node.body) &&
    !signatures.has(node.name.text)
  );
}

export function moduleDeclarations(ctx) {
  const groups = new Map();
  const signatures = new Set();
  for (const node of ctx.ast.statements) {
    if (ts.isFunctionDeclaration(node) && !node.body) {
      signatures.add(node.name?.text);
    }
  }
  for (const node of ctx.ast.statements) {
    if (isNamedFunctionBody(node, signatures)) {
      compareDocs(node, ctx);
      if (namedExport(node)) {
        style(node.name, node, 'declaration', groups, ctx);
      }
      continue;
    }
    if (ts.isVariableStatement(node) && namedExport(node)) {
      constantStyles(node, groups, ctx);
    }
  }
}

function environment(node, ctx) {
  const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
  if (!key || (!ts.isIdentifier(key) && !ts.isStringLiteralLike(key))) {
    return;
  }
  if (key.text !== 'env') {
    return;
  }
  if (ts.isElementAccessExpression(node) && ts.isIdentifier(key)) {
    return;
  }
  const owner = node.expression;
  if (ts.isIdentifier(owner) && owner.text === 'process') {
    ctx.localNames ??= localNames(ctx.ast, EXTRA_BINDINGS);
    if (!ctx.localNames.has('process')) {
      ctx.report('dynamic-config', node.getStart(ctx.ast), 'process.env');
    }
    return;
  }
  if (ts.isMetaProperty(owner) && owner.keywordToken === S.ImportKeyword) {
    ctx.report('dynamic-config', node.getStart(ctx.ast), 'import.meta.env');
  }
}

function dynamicKey(node) {
  const key = ts.skipParentheses(node.expression);
  return !ts.isStringLiteralLike(key) && !ts.isNumericLiteral(key);
}

function configReview(node, ctx) {
  if (ts.isPropertyAssignment(node)) {
    distributionOption(node, ctx);
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    environment(node, ctx);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    ctx.report('dynamic-config', node.questionToken.getStart(ctx.ast), 'conditional');
    return;
  }
  if (ts.isIfStatement(node)) {
    ctx.report('dynamic-config', node.getStart(ctx.ast), 'if');
    return;
  }
  if (
    ts.isComputedPropertyName(node) &&
    ts.isObjectLiteralExpression(node.parent.parent) &&
    dynamicKey(node)
  ) {
    ctx.report('dynamic-config', node.getStart(ctx.ast), 'computed');
  }
}

export function configVisitor(ctx) {
  if (CONFIG.test(posix.basename(ctx.ast.fileName))) {
    return (node) => configReview(node, ctx);
  }
  return undefined;
}

// Only the two Vite entry points listed by the distribution review are in scope.
const PLATFORM = 'apps/platform/vite.config.ts';
const EMBED = 'packages/embed/vite.config.ts';

function buildObject(node, file) {
  if (!ts.isObjectLiteralExpression(node)) {
    return false;
  }
  const owner = node.parent;
  if (ts.isPropertyAssignment(owner) && owner.name.text === 'build') {
    const call = owner.parent.parent;
    return (
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      call.expression.text === 'defineConfig'
    );
  }
  if (file !== PLATFORM || !ts.isReturnStatement(owner)) {
    return false;
  }
  const builder = ts.findAncestor(owner, ts.isFunctionLike);
  return builder?.name?.text === 'resolveBuildConfig';
}

function optionContext(object, file) {
  if (buildObject(object, file)) {
    return 'build';
  }
  const condition = object.parent;
  if (!ts.isConditionalExpression(condition) || condition.condition === object) {
    return undefined;
  }
  let node = condition;
  while (ts.isParenthesizedExpression(node.parent)) {
    node = node.parent;
  }
  if (ts.isSpreadAssignment(node.parent) && buildObject(node.parent.parent, file)) {
    return 'conditional';
  }
  return undefined;
}

function setting(name, value) {
  if (name === 'minify' && value.kind === S.FalseKeyword) {
    return 'minify-off';
  }
  if (name !== 'sourcemap') {
    return undefined;
  }
  if (value.kind === S.TrueKeyword) {
    return 'map-on';
  }
  if (ts.isStringLiteralLike(value) && ['inline', 'hidden'].includes(value.text)) {
    return `map-${value.text}`;
  }
  return undefined;
}

function distributionOption(node, ctx) {
  const file = ctx.ast.fileName;
  if (file !== PLATFORM && file !== EMBED) {
    return;
  }
  const option = setting(node.name.text, ts.skipOuterExpressions(node.initializer));
  const context = option && optionContext(node.parent, file);
  if (context) {
    ctx.report('distribution-options', node.name.getStart(ctx.ast), `${context}/${option}`);
  }
}
