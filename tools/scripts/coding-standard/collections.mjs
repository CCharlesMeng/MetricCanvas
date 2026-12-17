import ts from 'typescript';

export const COLLECTION_MESSAGES = {
  'iteration-resize': 'G.TYP.09 遍历期间对同一数组变长操作，核实迭代顺序和边界',
  'array-map-loop': 'G.TYP.08 单条循环将变换结果追加至数组，核实空槽和目标复用',
  'array-index-pair': 'G.TYP.10 相邻常量读取连续固定下标，核实迭代器与缺项',
  'dictionary-index': 'G.TYP.13 普通对象动态字符串索引，核实自有键和序列化契约',
  'incremental-property': 'P.08 对象构造后紧接写入新成员，核实求值和赋值语义',
};
const S = ts.SyntaxKind;
const RESIZE = new Set(['push', 'pop', 'shift', 'unshift', 'splice']);
const TRAVERSAL = new Set([
  'forEach',
  'map',
  'flatMap',
  'filter',
  'find',
  'some',
  'every',
  'reduce',
]);

function constDeclaration(symbol) {
  const declaration = symbol?.valueDeclaration;
  if (
    !declaration ||
    !ts.isVariableDeclaration(declaration) ||
    !ts.isVariableDeclarationList(declaration.parent)
  ) {
    return undefined;
  }
  return declaration.parent.flags & ts.NodeFlags.Const ? declaration : undefined;
}

// A direct binding is comparable even when its initializer is not statically known.
// Follow an alias only while both bindings are immutable.
function arraySymbol(node, ctx) {
  if (!ts.isIdentifier(node) || !ctx.checker.isArrayType(ctx.checker.getTypeAtLocation(node))) {
    return undefined;
  }
  let symbol = ctx.checker.getSymbolAtLocation(node);
  const seen = new Set();
  while (symbol && !seen.has(symbol)) {
    seen.add(symbol);
    const init = constDeclaration(symbol)?.initializer;
    if (!init || !ts.isIdentifier(init)) {
      break;
    }
    const next = ctx.checker.getSymbolAtLocation(init);
    if (!constDeclaration(next)) {
      break;
    }
    symbol = next;
  }
  return symbol;
}

function callbackSource(fn, ctx) {
  const parent = fn.parent;
  if (!ts.isCallExpression(parent) || parent.arguments[0] !== fn) {
    return undefined;
  }
  if (fn.asteriskToken || ts.getModifiers(fn)?.some((m) => m.kind === S.AsyncKeyword)) {
    return undefined;
  }
  const target = parent.expression;
  return ts.isPropertyAccessExpression(target) && TRAVERSAL.has(target.name.text)
    ? arraySymbol(target.expression, ctx)
    : undefined;
}

function withinTraversal(node, symbol, ctx) {
  for (let part = node; part.parent; part = part.parent) {
    const owner = part.parent;
    if (ts.isFunctionLike(owner)) {
      return callbackSource(owner, ctx) === symbol;
    }
    if (
      ts.isForOfStatement(owner) &&
      part === owner.statement &&
      arraySymbol(owner.expression, ctx) === symbol
    ) {
      return true;
    }
  }
  return false;
}

function resize(node, ctx) {
  const key = node.name.text;
  const parent = node.parent;
  const changes =
    key === 'length'
      ? ts.isAssignmentTarget(node)
      : RESIZE.has(key) && ts.isCallExpression(parent) && parent.expression === node;
  if (!changes) {
    return;
  }
  const symbol = arraySymbol(node.expression, ctx);
  if (symbol && withinTraversal(node, symbol, ctx)) {
    ctx.report('iteration-resize', node.name, key);
  }
}

function mapCall(loop) {
  const body = ts.isBlock(loop.statement) ? loop.statement.statements : [loop.statement];
  if (body.length !== 1 || !ts.isExpressionStatement(body[0])) {
    return undefined;
  }
  const expr = body[0].expression;
  if (!ts.isCallExpression(expr) || expr.arguments.length !== 1) {
    return undefined;
  }
  if (!ts.isPropertyAccessExpression(expr.expression) || expr.expression.name.text !== 'push') {
    return undefined;
  }
  return expr;
}

function mapLoop(node, ctx) {
  if (node.awaitModifier || !ts.isVariableDeclarationList(node.initializer)) {
    return;
  }
  const call = mapCall(node);
  const binding = node.initializer.declarations[0].name;
  if (!call || !ts.isIdentifier(binding)) {
    return;
  }
  const arg = call.arguments[0];
  if (
    !ts.isBinaryExpression(arg) ||
    !ts.isIdentifier(arg.left) ||
    !ts.isNumericLiteral(arg.right)
  ) {
    return;
  }
  if (
    ctx.checker.getSymbolAtLocation(arg.left) !== ctx.checker.getSymbolAtLocation(binding) ||
    ts.isAssignmentExpression(arg, false)
  ) {
    return;
  }
  const source = arraySymbol(node.expression, ctx);
  const destination = arraySymbol(call.expression.expression, ctx);
  if (source && destination && source !== destination) {
    ctx.report('array-map-loop', node.expression);
  }
}

function plainObject(node) {
  return (
    !!node &&
    ts.isObjectLiteralExpression(node) &&
    node.properties.every(
      (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text !== '__proto__',
    )
  );
}

function dictionary(node, ctx) {
  if (!ts.isIdentifier(node.expression) || !ts.isIdentifier(node.argumentExpression)) {
    return;
  }
  const key = ctx.checker.getTypeAtLocation(node.argumentExpression);
  if (!(key.flags & ts.TypeFlags.String)) {
    return;
  }
  const symbol = ctx.checker.getSymbolAtLocation(node.expression);
  if (!plainObject(constDeclaration(symbol)?.initializer)) {
    return;
  }
  if (ctx.checker.getTypeAtLocation(node.expression).getStringIndexType()) {
    ctx.report(
      'dictionary-index',
      node.argumentExpression,
      ts.isAssignmentTarget(node) ? 'write' : 'read',
    );
  }
}

function singleConst(statement) {
  if (!ts.isVariableStatement(statement)) {
    return undefined;
  }
  const list = statement.declarationList;
  return list.flags & ts.NodeFlags.Const && list.declarations.length === 1
    ? list.declarations[0]
    : undefined;
}

function indexRead(statement, ctx) {
  const init = singleConst(statement)?.initializer;
  if (!init || !ts.isElementAccessExpression(init) || init.questionDotToken) {
    return undefined;
  }
  if (!ts.isNumericLiteral(init.argumentExpression)) {
    return undefined;
  }
  const symbol = arraySymbol(init.expression, ctx);
  const index = Number(init.argumentExpression.text);
  return symbol && Number.isSafeInteger(index) ? { symbol, index, init } : undefined;
}

function nextProperty(statement, previous, ctx) {
  if (!ts.isExpressionStatement(statement) || !previous || !ts.isIdentifier(previous.name)) {
    return;
  }
  const node = statement.expression;
  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== S.EqualsToken ||
    !ts.isPropertyAccessExpression(node.left)
  ) {
    return;
  }
  const init = previous.initializer;
  if (!plainObject(init) || !ts.isIdentifier(node.left.expression)) {
    return;
  }
  const same =
    ctx.checker.getSymbolAtLocation(node.left.expression) ===
    ctx.checker.getSymbolAtLocation(previous.name);
  if (same && !init.properties.some((p) => p.name.text === node.left.name.text)) {
    ctx.report('incremental-property', node.left.name);
  }
}

function consecutive(node, ctx) {
  let previous;
  let previousRead;
  for (const statement of node.statements) {
    const read = indexRead(statement, ctx);
    if (read && previousRead?.symbol === read.symbol && read.index === previousRead.index + 1) {
      ctx.report('array-index-pair', read.init);
    }
    nextProperty(statement, previous, ctx);
    previous = singleConst(statement);
    previousRead = read;
  }
}

const CHECKS = new Map([
  [S.SourceFile, consecutive],
  [S.Block, consecutive],
  [S.ForOfStatement, mapLoop],
  [S.ElementAccessExpression, dictionary],
  [S.PropertyAccessExpression, resize],
]);

export function collectionReview(node, ctx) {
  CHECKS.get(node.kind)?.(node, ctx);
}
