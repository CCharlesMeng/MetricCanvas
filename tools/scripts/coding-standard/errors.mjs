import ts from 'typescript';

export const FLOW_MESSAGES = {
  'empty-catch': 'G.ERR.01 空捕获缺少说明，核实取消、恢复和传播路径',
  'literal-throw': 'G.ERR.01 直接抛出基础类型字面量，核实错误契约和堆栈',
  'finally-exit': 'G.ERR.03 跳转或异常离开 finally，核实被覆盖的结果',
  'mixed-return': 'G.MET.07 同一函数显式有值和无值返回并存，核实可达性与可空约定',
  'this-alias': 'G.MET.12 变量直接保存 this，核实回调接收者与动态绑定',
};
export const PROJECT_FLOW_MESSAGES = {
  'parameter-reads': 'G.MET.11 相邻常量读取同一形参的不同成员，核实解构顺序和取值器',
  'implicit-arguments': 'G.MET.10 隐式 arguments 引用，核实剩余参数与箭头捕获',
  'function-constructor': 'G.MET.08 动态函数构造，核实来源、必要性和授权依据',
  'primitive-rejection': 'G.ERR.02 Promise.reject 的拒绝原因是基础类型，核实错误传播契约',
};

const S = ts.SyntaxKind;
const EXITS = new Set([S.ReturnStatement, S.ThrowStatement, S.BreakStatement, S.ContinueStatement]);
function localTarget(node, ancestor) {
  if (node.label) {
    return ts.isLabeledStatement(ancestor) && ancestor.label.text === node.label.text;
  }
  return (
    ts.isIterationStatement(ancestor, false) ||
    (ts.isBreakStatement(node) && ts.isSwitchStatement(ancestor))
  );
}

function exitsFinally(node) {
  const jump = ts.isBreakStatement(node) || ts.isContinueStatement(node);
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent;
    if (ts.isFunctionLike(parent) || (jump && localTarget(node, parent))) {
      return false;
    }
    if (!ts.isTryStatement(parent)) {
      continue;
    }
    if (parent.finallyBlock === child) {
      return true;
    }
    if (ts.isThrowStatement(node) && parent.tryBlock === child && parent.catchClause) {
      return false;
    }
  }
  return false;
}

function mixedReturn(node, ctx) {
  const owner = ts.getContainingFunction(node);
  if (!owner) {
    return;
  }
  const mask = (ctx.returnKinds.get(owner) ?? 0) | (node.expression ? 1 : 2);
  if (mask === 3 && ctx.returnKinds.get(owner) !== 3) {
    ctx.report('mixed-return', node.getStart(ctx.ast));
  }
  ctx.returnKinds.set(owner, mask);
}

const LITERALS = new Set([
  S.StringLiteral,
  S.NumericLiteral,
  S.BigIntLiteral,
  S.NoSubstitutionTemplateLiteral,
  S.TrueKeyword,
  S.FalseKeyword,
  S.NullKeyword,
]);
function isThisAliasDeclaration(node) {
  if (!ts.isVariableDeclaration(node) || !node.initializer || !ts.isIdentifier(node.name)) {
    return false;
  }
  return ts.skipParentheses(node.initializer).kind === S.ThisKeyword;
}

export function flowReview(node, ctx) {
  if (EXITS.has(node.kind) && exitsFinally(node)) {
    ctx.report('finally-exit', node.getStart(ctx.ast));
  }
  if (ts.isReturnStatement(node)) {
    mixedReturn(node, ctx);
    return;
  }
  if (ts.isThrowStatement(node)) {
    if (LITERALS.has(ts.skipParentheses(node.expression).kind)) {
      ctx.report('literal-throw', node.expression.getStart(ctx.ast));
    }
    return;
  }
  if (ts.isCatchClause(node)) {
    if (/^\{\s*\}$/.test(node.block.getText(ctx.ast))) {
      ctx.report('empty-catch', node.getStart(ctx.ast));
    }
    return;
  }
  if (isThisAliasDeclaration(node)) {
    ctx.report('this-alias', node.name.getStart(ctx.ast));
  }
}

const T = ts.TypeFlags;
const PRIMITIVE =
  T.StringLike |
  T.NumberLike |
  T.BigIntLike |
  T.BooleanLike |
  T.Null |
  T.Undefined |
  T.ESSymbolLike;
function primitiveRejection(node, ctx) {
  const callee = ts.skipParentheses(node.expression);
  const reason = node.arguments?.[0];
  if (!reason || !ts.isPropertyAccessExpression(callee) || callee.name.text !== 'reject') {
    return;
  }
  if (ctx.builtinAt(callee.expression) !== 'PromiseConstructor') {
    return;
  }
  const type = ctx.checker.getTypeAtLocation(reason);
  const parts = type.isUnion() ? type.types : [type];
  if (parts.every((part) => (part.flags & PRIMITIVE) !== 0)) {
    ctx.report('primitive-rejection', reason);
  }
}

function parameterRead(statement, ctx) {
  if (!ts.isVariableStatement(statement)) {
    return undefined;
  }
  const list = statement.declarationList;
  if (!(list.flags & ts.NodeFlags.Const) || list.declarations.length !== 1) {
    return undefined;
  }
  const { name, initializer } = list.declarations[0];
  if (!ts.isIdentifier(name) || !initializer || !ts.isPropertyAccessExpression(initializer)) {
    return undefined;
  }
  if (initializer.questionDotToken || !ts.isIdentifier(initializer.expression)) {
    return undefined;
  }
  const symbol = ctx.checker.getSymbolAtLocation(initializer.expression);
  return ctx.parameters.has(symbol)
    ? { symbol, property: initializer.name.text, initializer }
    : undefined;
}

function adjacentReads(block, ctx) {
  let previous;
  for (const statement of block.statements) {
    const read = parameterRead(statement, ctx);
    if (read && previous?.symbol === read.symbol && previous.property !== read.property) {
      ctx.report('parameter-reads', read.initializer);
    }
    previous = read;
  }
}

export function typeFlowReview(node, ctx) {
  if (ts.isBlock(node) && node.statements.length > 1) {
    adjacentReads(node, ctx);
  }
  if (ts.isIdentifier(node) && node.text === 'arguments') {
    const symbol = ctx.checker.getSymbolAtLocation(node);
    if (symbol && ctx.checker.isArgumentsSymbol(symbol)) {
      ctx.report('implicit-arguments', node);
    }
  }
  if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
    if (ctx.builtinAt(node.expression) === 'FunctionConstructor') {
      ctx.report('function-constructor', node.expression);
    }
    if (ts.isCallExpression(node)) {
      primitiveRejection(node, ctx);
    }
  }
}
