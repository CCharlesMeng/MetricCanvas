import ts from 'typescript';

export const BINDING_MESSAGES = {
  'related-data-name': 'P.01 局部变量与 CONTEXT 关联数据旧词同名，核实实际领域及兼容约束',
  'any-keyword': 'P.21 显式 any 位置，核实外部契约与收窄边界',
  'any-binding': 'P.21 声明绑定的实际类型为 any，核实标注、推断与上游来源',
  'utility-equivalent': 'P.22 映射结构与标准工具类型同形，核实可选与只读语义',
  'detached-method': 'P.06 单独保存使用 this 的方法，核实调用时的接收者',
  'first-read-gap': 'G.DCL.02 局部字面量常量与首次直接读取之间有其他语句，核实作用域和初始化顺序',
};
const S = ts.SyntaxKind;
const LITERALS = new Set([
  S.StringLiteral,
  S.NumericLiteral,
  S.TrueKeyword,
  S.FalseKeyword,
  S.BigIntLiteral,
  S.NullKeyword,
]);

const RELATED_DATA_NAMES = new Set(['dataQuestions', 'contentSources']);

function relatedDataName(node, ctx) {
  const { name, initializer } = node;
  if (ctx.test || !ts.isIdentifier(name) || !RELATED_DATA_NAMES.has(name.text)) {
    return;
  }
  if (
    initializer &&
    (ts.isPropertyAccessExpression(initializer) || ts.isElementAccessExpression(initializer))
  ) {
    return;
  }
  if (ts.findAncestor(node, ts.isFunctionLike)) {
    ctx.report('related-data-name', name);
  }
}

function wideBinding(node, ctx) {
  if (!ts.isIdentifier(node.name) || node.type?.kind === S.AnyKeyword) {
    return;
  }
  if (ctx.checker.getTypeAtLocation(node.name).flags & ts.TypeFlags.Any) {
    ctx.report('any-binding', node.name, node.type ? 'annotated' : 'inferred');
  }
}

function mappedModifier(type) {
  if (type.readonlyToken) {
    return !type.questionToken && type.readonlyToken.kind !== S.MinusToken ? 'Readonly' : undefined;
  }
  if (!type.questionToken) {
    return undefined;
  }
  return type.questionToken.kind === S.MinusToken ? 'Required' : 'Partial';
}

function typeSymbol(node, ctx) {
  if (!ts.isTypeReferenceNode(node) || node.typeArguments?.length) {
    return undefined;
  }
  return ctx.checker.getSymbolAtLocation(node.typeName);
}

function keyOfTarget(node) {
  return node && ts.isTypeOperatorNode(node) && node.operator === S.KeyOfKeyword
    ? node.type
    : undefined;
}

function isEquivalentMappedAccess(node, item, keyTarget, ctx) {
  const base = ctx.checker.getSymbolAtLocation(node.typeParameters[0].name);
  const index = ctx.checker.getSymbolAtLocation(node.type.typeParameter.name);
  if (!base || !index) {
    return false;
  }
  return (
    base === typeSymbol(keyTarget, ctx) &&
    base === typeSymbol(item.objectType, ctx) &&
    index === typeSymbol(item.indexType, ctx)
  );
}

function mappedType(node, ctx) {
  const type = node.type;
  if (!ts.isMappedTypeNode(type) || type.nameType || node.typeParameters?.length !== 1) {
    return;
  }
  const utility = mappedModifier(type);
  const keyTarget = keyOfTarget(type.typeParameter.constraint);
  if (!utility || !keyTarget) {
    return;
  }
  const item = type.type;
  if (!item || !ts.isIndexedAccessTypeNode(item)) {
    return;
  }
  if (isEquivalentMappedAccess(node, item, keyTarget, ctx)) {
    ctx.report('utility-equivalent', node.name, utility);
  }
}

function isThisBoundary(node) {
  if (ts.isClassLike(node) || ts.isTypeNode(node)) {
    return true;
  }
  return ts.isFunctionLike(node) && !ts.isArrowFunction(node);
}

function capturesThis(node) {
  if (node.kind === S.ThisKeyword) {
    return true;
  }
  if (isThisBoundary(node)) {
    return false;
  }
  return ts.forEachChild(node, capturesThis);
}

function detached(node, ctx) {
  const init = node.initializer;
  if (!init || !ts.isPropertyAccessExpression(init)) {
    return;
  }
  const member = ctx.checker.getSymbolAtLocation(init.name)?.valueDeclaration;
  if (!member || !ts.isMethodDeclaration(member) || !member.body) {
    return;
  }
  if (capturesThis(member.body)) {
    ctx.report('detached-method', init);
  }
}

function trackLiteral(node, ctx) {
  if (!node.initializer || !LITERALS.has(node.initializer.kind) || !ts.isIdentifier(node.name)) {
    return;
  }
  const list = node.parent;
  if (
    !ts.isVariableDeclarationList(list) ||
    !(list.flags & ts.NodeFlags.Const) ||
    list.declarations.length !== 1
  ) {
    return;
  }
  const statement = list.parent;
  if (!ts.isVariableStatement(statement) || !ts.isBlock(statement.parent)) {
    return;
  }
  const symbol = ctx.checker.getSymbolAtLocation(node.name);
  if (symbol) {
    ctx.pendingReads.set(symbol, { statement, name: node.name });
  }
}

function gap(before, after) {
  const statements = before.parent.statements;
  const start = statements.indexOf(before);
  const end = statements.indexOf(after);
  let count = 0;
  for (let i = start + 1; i < end; i++) {
    const item = statements[i];
    if (
      !ts.isTypeAliasDeclaration(item) &&
      !ts.isInterfaceDeclaration(item) &&
      !ts.isEmptyStatement(item)
    ) {
      count++;
    }
  }
  return count;
}

// Retire the candidate at the first reference even when it belongs to a different block.
function firstRead(node, ctx) {
  if (!ctx.pendingReads.size || ts.isPartOfTypeNode(node) || ts.isInTypeQuery(node)) {
    return;
  }
  const symbol = ts.isShorthandPropertyAssignment(node.parent)
    ? ctx.checker.getShorthandAssignmentValueSymbol(node.parent)
    : ctx.checker.getSymbolAtLocation(node);
  const candidate = ctx.pendingReads.get(symbol);
  if (!candidate || node === candidate.name) {
    return;
  }
  ctx.pendingReads.delete(symbol);
  let owner = node.parent;
  while (owner && !ts.isStatement(owner)) {
    if (ts.isFunctionLike(owner)) {
      return;
    }
    owner = owner.parent;
  }
  if (
    owner?.parent !== candidate.statement.parent ||
    ts.isIfStatement(owner) ||
    ts.isIterationStatement(owner, false)
  ) {
    return;
  }
  const count = gap(candidate.statement, owner);
  if (count > 0) {
    ctx.report('first-read-gap', candidate.name, String(count));
  }
}

const CHECKS = new Map([
  [S.AnyKeyword, (node, ctx) => ctx.report('any-keyword', node)],
  [
    S.VariableDeclaration,
    (node, ctx) => {
      relatedDataName(node, ctx);
      wideBinding(node, ctx);
      detached(node, ctx);
      trackLiteral(node, ctx);
    },
  ],
  [S.Parameter, wideBinding],
  [S.TypeAliasDeclaration, mappedType],
  [S.Identifier, firstRead],
]);

export function bindingReview(node, ctx) {
  CHECKS.get(node.kind)?.(node, ctx);
}
