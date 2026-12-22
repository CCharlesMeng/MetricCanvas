import ts from 'typescript';
import { libraryMember } from './globals.mjs';
import { assignedValue } from './syntax.mjs';

export const EXPRESSION_MESSAGES = {
  'arithmetic-grouping': 'G.EXP.04 算术优先级混合，核实计算次序后显式分组',
  'mixed-update': 'G.EXP.04 自增或自减参与其他运算，检视副作用与求值顺序',
  'indirect-ternary': 'G.EXP.03 同一表达式内间接嵌套条件运算，核实分支可读性',
  'selected-assignment': 'G.DCL.04 分支或短路右值把赋值结果传给另一绑定，核实是否需要保留副作用',
  'literal-first': 'G.EXP.01 字面量位于比较左侧，核实交换后的求值顺序',
  'self-comparison': 'G.TYP.02 标识符与自身比较，核实是否意在判断 NaN',
  'nan-comparison': 'G.TYP.02 与 NaN 或 Number.NaN 直接比较，核实全局身份和判断目的',
  'float-equality': 'G.TYP.03 分数或除法直接参与相等比较，核实整数和精度约定',
  'string-concat': 'G.TYP.05 字符串与动态值拼接，核实求值顺序和转换',
  'spread-iteration': 'G.TYP.12 展开后直接遍历，确认是否需要独立快照',
  'array-copy-loop': 'G.TYP.11 逐项 push 同一绑定，核实共享、空槽与修改顺序',
  'optional-access': 'G.AST.03-TS 判真或判空后读取同一变量的成员，优先使用可选链 ?.',
  'if-condition-expressions': 'G.EXP.07 if 条件逻辑子表达式超过 3 个，提取具名布尔变量或拆分支',
};

export const TYPE_MESSAGES = {
  'nan-alias': 'G.TYP.02 比较操作数是标准库 NaN 的别名，核实判断意图',
  'property-self-comparison': 'G.TYP.02 同一接收者的数据属性与自身比较，核实读取是否稳定',
  truthiness: 'G.OTH.01-TS 条件不是确定布尔类型，核实零、空串和空值',
  'nullable-or': 'G.AST.02-TS 可空值使用逻辑或，核实是否需要保留其他假值',
  'mixed-addition': 'G.TYP.14 字符串与数字直接相加，核实隐式转换和顺序',
  'static-property-key': 'G.OBJ.04 可识别成员使用静态字符串下标，核实点访问约束',
  'array-extra-key': 'G.TYP.07 数组扩展成员访问，核实类型扩展和键的来源',
  'numeric-conversion': 'G.TYP.15 标准数字转换入口，核实进制、空值和 NaN 之后的路径',
  'derived-utility-type': 'P.23 派生别名使用内置工具类型，检视领域语义和可读性',
};

const S = ts.SyntaxKind;
const EQUAL = new Set([
  S.EqualsEqualsToken,
  S.ExclamationEqualsToken,
  S.EqualsEqualsEqualsToken,
  S.ExclamationEqualsEqualsToken,
]);
const RELATIONS = new Set([
  ...EQUAL,
  S.LessThanToken,
  S.LessThanEqualsToken,
  S.GreaterThanToken,
  S.GreaterThanEqualsToken,
]);

function fractional(node) {
  if (ts.isPrefixUnaryExpression(node) && [S.PlusToken, S.MinusToken].includes(node.operator)) {
    node = ts.skipParentheses(node.operand);
  }
  if (ts.isNumericLiteral(node)) {
    return !Number.isInteger(Number(node.text));
  }
  return ts.isBinaryExpression(node) && node.operatorToken.kind === S.SlashToken;
}

function literal(node) {
  return (
    ts.isStringLiteralLike(node) ||
    ts.isNumericLiteral(node) ||
    ts.isBigIntLiteral(node) ||
    node.kind === S.TrueKeyword ||
    node.kind === S.FalseKeyword
  );
}

function nan(node) {
  if (ts.isIdentifier(node)) {
    return node.text === 'NaN';
  }
  return (
    ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'Number' &&
    node.name.text === 'NaN'
  );
}

const VALUE_BINDINGS = new Set([
  S.VariableDeclaration,
  S.Parameter,
  S.BindingElement,
  S.FunctionDeclaration,
  S.ClassDeclaration,
  S.ImportSpecifier,
  S.ImportClause,
  S.NamespaceImport,
]);
export function localNames(ast, additionalBindings) {
  const names = new Set();
  function visit(node) {
    const binding = VALUE_BINDINGS.has(node.kind) || additionalBindings?.has(node.kind);
    if (binding && node.name && ts.isIdentifier(node.name)) {
      names.add(node.name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(ast);
  return names;
}

function reportNanOrSelfComparison(left, right, operator, ctx) {
  if (nan(left) || nan(right)) {
    const target = nan(left) ? left : right;
    ctx.localNames ??= localNames(ctx.ast);
    const name = ts.isIdentifier(target) ? 'NaN' : 'Number';
    if (!ctx.localNames.has(name)) {
      ctx.report('nan-comparison', target.getStart(ctx.ast));
    }
    return;
  }
  if (ts.isIdentifier(left) && ts.isIdentifier(right) && left.text === right.text) {
    ctx.report('self-comparison', operator.getStart(ctx.ast));
  }
}

function compare(left, right, operator, ctx) {
  if (literal(left) && !literal(right)) {
    ctx.report('literal-first', left.getStart(ctx.ast));
  }
  reportNanOrSelfComparison(left, right, operator, ctx);
  if (EQUAL.has(operator.kind) && (fractional(left) || fractional(right))) {
    ctx.report('float-equality', operator.getStart(ctx.ast));
  }
}

function concat(left, right, operator, ctx) {
  if (ts.isBinaryExpression(left) && left.operatorToken.kind === S.PlusToken) {
    return;
  }
  if (literal(left) && literal(right)) {
    return;
  }
  if (ts.isStringLiteralLike(left) || ts.isStringLiteralLike(right)) {
    ctx.report('string-concat', operator.getStart(ctx.ast));
  }
}

const ARITHMETIC = new Map([
  [S.PlusToken, 1],
  [S.MinusToken, 1],
  [S.AsteriskToken, 2],
  [S.SlashToken, 2],
  [S.PercentToken, 2],
  [S.AsteriskAsteriskToken, 3],
]);
const SHORT_CIRCUIT = new Set([S.AmpersandAmpersandToken, S.BarBarToken, S.QuestionQuestionToken]);

function arithmeticGrouping(node, ctx) {
  const group = ARITHMETIC.get(node.operatorToken.kind);
  if (!group) {
    return;
  }
  for (const child of [node.left, node.right]) {
    if (ts.isBinaryExpression(child)) {
      const precedence = ARITHMETIC.get(child.operatorToken.kind);
      if (precedence && precedence !== group) {
        ctx.report('arithmetic-grouping', child.operatorToken.getStart(ctx.ast));
      }
    }
  }
}

function mixedUpdate(operand, ctx) {
  const node = ts.skipParentheses(operand);
  if (!ts.isPrefixUnaryExpression(node) && !ts.isPostfixUnaryExpression(node)) {
    return;
  }
  if ([S.PlusPlusToken, S.MinusMinusToken].includes(node.operator)) {
    const token = ts.isPostfixUnaryExpression(node)
      ? node.getLastToken(ctx.ast)
      : node.getFirstToken(ctx.ast);
    ctx.report('mixed-update', token.getStart(ctx.ast));
  }
}

// These containers evaluate their child expressions in the surrounding expression.
function isExpressionContainer(node) {
  return (
    ts.isExpression(node) ||
    ts.isTemplateSpan(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isSpreadAssignment(node) ||
    ts.isComputedPropertyName(node)
  );
}

function indirectTernary(node, ctx) {
  let indirect = false;
  for (let outer = node.parent; outer && isExpressionContainer(outer); outer = outer.parent) {
    if (ts.isConditionalExpression(outer)) {
      if (indirect) {
        ctx.report('indirect-ternary', node.questionToken.getStart(ctx.ast));
      }
      return;
    }
    if (ts.isFunctionLike(outer) || ts.isClassExpression(outer)) {
      return;
    }
    indirect ||= !ts.isParenthesizedExpression(outer);
  }
}

// Follow only explicit alternatives and the right side of short-circuit expressions.
function selectedAssignment(node, ctx) {
  let selected = false;
  let value = node;
  while (value.parent) {
    const outer = value.parent;
    if (ts.isOuterExpression(outer) && outer.expression === value) {
      value = outer;
      continue;
    }
    if (ts.isConditionalExpression(outer) && value !== outer.condition) {
      selected = true;
    } else if (
      ts.isBinaryExpression(outer) &&
      value === outer.right &&
      SHORT_CIRCUIT.has(outer.operatorToken.kind)
    ) {
      selected = true;
    } else {
      if (selected && assignedValue(outer) === value) {
        ctx.report('selected-assignment', node.operatorToken.getStart(ctx.ast));
      }
      return;
    }
    value = outer;
  }
}

function grouping(node, ctx) {
  if (assignedValue(node)) {
    selectedAssignment(node, ctx);
    return;
  }
  const kind = node.operatorToken.kind;
  if (ARITHMETIC.has(kind) || SHORT_CIRCUIT.has(kind) || RELATIONS.has(kind)) {
    mixedUpdate(node.left, ctx);
    mixedUpdate(node.right, ctx);
    arithmeticGrouping(node, ctx);
  }
}

function nullishGuardName(node) {
  if (ts.isIdentifier(node)) {
    return node.text;
  }
  if (!ts.isBinaryExpression(node)) {
    return undefined;
  }
  const kind = node.operatorToken.kind;
  if (kind !== S.ExclamationEqualsEqualsToken && kind !== S.ExclamationEqualsToken) {
    return undefined;
  }
  const left = ts.skipParentheses(node.left);
  const right = ts.skipParentheses(node.right);
  const isNullish = (n) => n.kind === S.NullKeyword || (ts.isIdentifier(n) && n.text === 'undefined');
  if (ts.isIdentifier(left) && isNullish(right)) {
    return left.text;
  }
  if (ts.isIdentifier(right) && isNullish(left)) {
    return right.text;
  }
  return undefined;
}

function accessesGuardedTarget(node, name) {
  const target = ts.skipParentheses(node);
  if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
    return (
      !target.questionDotToken &&
      ts.isIdentifier(target.expression) &&
      target.expression.text === name
    );
  }
  if (ts.isBinaryExpression(target) && RELATIONS.has(target.operatorToken.kind)) {
    return (
      accessesGuardedTarget(target.left, name) || accessesGuardedTarget(target.right, name)
    );
  }
  return false;
}

function countConditionExpressions(expr) {
  const inner = ts.skipParentheses(expr);
  if (
    ts.isBinaryExpression(inner) &&
    (inner.operatorToken.kind === S.AmpersandAmpersandToken ||
      inner.operatorToken.kind === S.BarBarToken)
  ) {
    return countConditionExpressions(inner.left) + countConditionExpressions(inner.right);
  }
  return 1;
}

function binary(node, ctx) {
  const left = ts.skipParentheses(node.left);
  const right = ts.skipParentheses(node.right);
  const op = node.operatorToken;
  if (RELATIONS.has(op.kind)) {
    compare(left, right, op, ctx);
    return;
  }
  if (op.kind === S.PlusToken) {
    concat(left, right, op, ctx);
    return;
  }
  if (op.kind === S.AmpersandAmpersandToken) {
    const guarded = nullishGuardName(left);
    if (guarded && accessesGuardedTarget(right, guarded)) {
      ctx.report('optional-access', op.getStart(ctx.ast));
    }
  }
}

function copyLoop(node, ctx) {
  const list = node.initializer;
  if (!ts.isVariableDeclarationList(list)) {
    return;
  }
  const binding = list.declarations[0]?.name;
  if (!binding || !ts.isIdentifier(binding)) {
    return;
  }
  const body = ts.isBlock(node.statement) ? node.statement.statements : [node.statement];
  if (body.length !== 1 || !ts.isExpressionStatement(body[0])) {
    return;
  }
  const call = body[0].expression;
  if (!ts.isCallExpression(call) || call.arguments.length !== 1) {
    return;
  }
  const [argument] = call.arguments;
  if (!ts.isIdentifier(argument) || argument.text !== binding.text) {
    return;
  }
  const target = call.expression;
  if (ts.isPropertyAccessExpression(target) && target.name.text === 'push') {
    ctx.report('array-copy-loop', target.name.getStart(ctx.ast));
  }
}

export function expressionReview(node, ctx) {
  if (ts.isIfStatement(node)) {
    const count = countConditionExpressions(node.expression);
    if (count > 3) {
      ctx.report('if-condition-expressions', node.expression.getStart(ctx.ast), String(count));
    }
    return;
  }
  if (ts.isBinaryExpression(node)) {
    binary(node, ctx);
    grouping(node, ctx);
    return;
  }
  if (ts.isConditionalExpression(node)) {
    indirectTernary(node, ctx);
    return;
  }
  if (ts.isForOfStatement(node) && !node.awaitModifier) {
    const iterable = ts.skipParentheses(node.expression);
    if (
      ts.isArrayLiteralExpression(iterable) &&
      iterable.elements.length === 1 &&
      ts.isSpreadElement(iterable.elements[0])
    ) {
      ctx.report('spread-iteration', iterable.elements[0].getStart(ctx.ast));
    }
    copyLoop(node, ctx);
  }
}

const F = ts.TypeFlags;
function truth(node, ctx) {
  const type = ctx.checker.getTypeAtLocation(node);
  if (type.flags & (F.BooleanLike | F.Any | F.Unknown | F.Never | F.TypeParameter)) {
    return;
  }
  ctx.report('truthiness', node);
}

function basicKind(type) {
  if (type.flags & F.StringLike) {
    return 'string';
  }
  if (type.flags & F.NumberLike) {
    return 'number';
  }
  return undefined;
}

function sameProperty(left, right, checker) {
  if (!ts.isPropertyAccessExpression(left) || !ts.isPropertyAccessExpression(right)) {
    return false;
  }
  if (left.name.text !== right.name.text || left.questionDotToken || right.questionDotToken) {
    return false;
  }
  if (!ts.isIdentifier(left.expression) || !ts.isIdentifier(right.expression)) {
    return false;
  }
  const owner = checker.getSymbolAtLocation(left.expression);
  if (!owner || owner !== checker.getSymbolAtLocation(right.expression)) {
    return false;
  }
  const member = checker.getSymbolAtLocation(left.name);
  return (
    member?.declarations?.length &&
    member === checker.getSymbolAtLocation(right.name) &&
    member.declarations.every(isDataProperty)
  );
}

function isDataProperty(node) {
  return (
    ts.isPropertyDeclaration(node) || ts.isPropertySignature(node) || ts.isPropertyAssignment(node)
  );
}

function comparisonAliases(node, ctx) {
  const left = ts.skipParentheses(node.left);
  const right = ts.skipParentheses(node.right);
  for (const side of [left, right]) {
    if (ts.isIdentifier(side) && !nan(side) && libraryMember(side, ctx)?.name?.text === 'NaN') {
      ctx.report('nan-alias', side);
    }
  }
  if (sameProperty(left, right, ctx.checker)) {
    ctx.report('property-self-comparison', node.operatorToken);
  }
}

function typedBinary(node, ctx) {
  if (RELATIONS.has(node.operatorToken.kind)) {
    comparisonAliases(node, ctx);
  }
  if (node.operatorToken.kind === S.BarBarToken) {
    const type = ctx.checker.getTypeAtLocation(node.left);
    if (type.isUnion() && type.types.some((item) => item.flags & F.Nullable)) {
      ctx.report('nullable-or', node.operatorToken);
    }
    return;
  }
  if (node.operatorToken.kind === S.PlusToken) {
    const a = basicKind(ctx.checker.getTypeAtLocation(node.left));
    const b = basicKind(ctx.checker.getTypeAtLocation(node.right));
    if (a && b && a !== b) {
      ctx.report('mixed-addition', node.operatorToken);
    }
  }
}

function standard(symbol, ctx) {
  if (symbol?.flags & ts.SymbolFlags.Alias) {
    symbol = ctx.checker.getAliasedSymbol(symbol);
  }
  if (
    symbol?.declarations?.some((d) => ctx.program.isSourceFileDefaultLibrary(d.getSourceFile()))
  ) {
    return symbol.name;
  }
  return undefined;
}

function conversion(node, ctx) {
  const id = node.expression;
  if (!ts.isIdentifier(id) || !node.arguments.length) {
    return;
  }
  if (!['Number', 'parseInt', 'parseFloat'].includes(id.text)) {
    return;
  }
  if (standard(ctx.checker.getSymbolAtLocation(id), ctx)) {
    ctx.report('numeric-conversion', id);
  }
}

function utility(node, ctx) {
  const type = node.type;
  if (!ts.isTypeReferenceNode(type)) {
    return;
  }
  const name = standard(ctx.checker.getSymbolAtLocation(type.typeName), ctx);
  if (['Pick', 'Omit', 'Exclude', 'Extract'].includes(name)) {
    ctx.report('derived-utility-type', type.typeName, name);
  }
}

function staticKey(node, ctx) {
  const key = node.argumentExpression;
  if (!ts.isStringLiteralLike(key) || !ts.isIdentifierText(key.text, ts.ScriptTarget.Latest)) {
    return;
  }
  const type = ctx.checker.getNonNullableType(ctx.checker.getTypeAtLocation(node.expression));
  const prop = ctx.checker.getPropertyOfType(type, key.text);
  if (prop?.declarations?.length) {
    ctx.report('static-property-key', key);
  }
}

function extraKey(node, ctx) {
  if (node.name.text === 'length') {
    return;
  }
  const property = ctx.checker.getSymbolAtLocation(node.name);
  if (!property?.declarations?.length || standard(property, ctx)) {
    return;
  }
  const type = ctx.checker.getTypeAtLocation(node.expression);
  if (!(type.objectFlags & ts.ObjectFlags.ClassOrInterface)) {
    return;
  }
  if (type.getBaseTypes()?.some((base) => ctx.checker.isArrayType(base))) {
    ctx.report('array-extra-key', node.name);
  }
}

const CHECKS = new Map([
  [S.IfStatement, (node, ctx) => truth(node.expression, ctx)],
  [S.WhileStatement, (node, ctx) => truth(node.expression, ctx)],
  [S.DoStatement, (node, ctx) => truth(node.expression, ctx)],
  [
    S.ForStatement,
    (node, ctx) => {
      if (node.condition) {
        truth(node.condition, ctx);
      }
    },
  ],
  [S.ConditionalExpression, (node, ctx) => truth(node.condition, ctx)],
  [S.BinaryExpression, typedBinary],
  [S.CallExpression, conversion],
  [S.TypeAliasDeclaration, utility],
  [S.ElementAccessExpression, staticKey],
  [S.PropertyAccessExpression, extraKey],
]);

export function typeReview(node, ctx) {
  CHECKS.get(node.kind)?.(node, ctx);
}
