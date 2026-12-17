import ts from 'typescript';

const S = ts.SyntaxKind;
const isAssignment = (node) =>
  ts.isBinaryExpression(node) &&
  node.operatorToken.kind >= S.FirstAssignment &&
  node.operatorToken.kind <= S.LastAssignment;

function enclosingExpression(node, wraps = ts.isParenthesizedExpression) {
  let outer = node;
  while (outer.parent && wraps(outer.parent) && outer.parent.expression === outer) {
    outer = outer.parent;
  }
  return outer;
}

export function assignedValue(node) {
  if (ts.isVariableDeclaration(node)) {
    return node.initializer;
  }
  if (isAssignment(node)) {
    return node.right;
  }
  return undefined;
}

function assignmentChain(node) {
  const value = assignedValue(node);
  if (!value || !isAssignment(ts.skipOuterExpressions(value))) {
    return undefined;
  }
  const outer = enclosingExpression(node, ts.isOuterExpression);
  if (outer.parent && assignedValue(outer.parent) === outer) {
    return undefined;
  }
  return { at: node };
}

const bitOperators = new Set([
  S.LessThanLessThanToken,
  S.GreaterThanGreaterThanToken,
  S.GreaterThanGreaterThanGreaterThanToken,
  S.AmpersandToken,
  S.BarToken,
  S.CaretToken,
]);

function explicitNumber(node) {
  return (
    ts.isNumericLiteral(node) ||
    (ts.isPrefixUnaryExpression(node) &&
      [S.PlusToken, S.MinusToken].includes(node.operator) &&
      ts.isNumericLiteral(ts.skipParentheses(node.operand)))
  );
}

function constantBits(expression) {
  const node = ts.skipParentheses(expression);
  if (explicitNumber(node)) {
    return true;
  }
  if (ts.isPrefixUnaryExpression(node) && node.operator === S.TildeToken) {
    return constantBits(node.operand);
  }
  return (
    ts.isBinaryExpression(node) &&
    bitOperators.has(node.operatorToken.kind) &&
    constantBits(node.left) &&
    constantBits(node.right)
  );
}

function enumExpression(node, review) {
  if (!ts.isEnumMember(node) || !node.initializer) {
    return undefined;
  }
  const value = ts.skipParentheses(node.initializer);
  if (ts.isStringLiteralLike(value) || explicitNumber(value)) {
    return undefined;
  }
  if (constantBits(value) === review) {
    return { at: value };
  }
  return undefined;
}

const line = (ast, position) => ast.getLineAndCharacterOfPosition(position).line;

function propertyLines(node, { ast }) {
  if (!ts.isObjectLiteralExpression(node) || node.properties.length <= 4) {
    return undefined;
  }
  // An assignment pattern also has ObjectLiteralExpression syntax.
  if (ts.isAssignmentTarget(node)) {
    return undefined;
  }
  const overlaps = node.properties.some(
    (property, index, list) =>
      index > 0 && line(ast, list[index - 1].end) === line(ast, property.getStart(ast)),
  );
  if (overlaps) {
    return { at: node };
  }
  return undefined;
}

const isMember = (node) =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node);

function methodChain(node, { ast }) {
  if (!ts.isCallExpression(node) || !isMember(node.expression)) {
    return undefined;
  }
  const end = line(ast, node.expression.end);
  let call = node;
  for (let count = 1; count <= 5; count++) {
    const method = call.expression;
    if (!isMember(method) || line(ast, method.end) !== end) {
      return undefined;
    }
    const receiver = ts.skipParentheses(method.expression);
    if (count === 5) {
      if (
        !ts.isCallExpression(receiver) ||
        !isMember(receiver.expression) ||
        line(ast, receiver.expression.end) !== end
      ) {
        return { at: method, scope: node };
      }
      return undefined;
    }
    if (!ts.isCallExpression(receiver)) {
      return undefined;
    }
    call = receiver;
  }
  return undefined;
}

function controlBlock(node) {
  if (ts.isIfStatement(node)) {
    return !ts.isIfStatement(node.parent) || node.parent.elseStatement !== node;
  }
  return (
    ts.isIterationStatement(node, false) || ts.isSwitchStatement(node) || ts.isTryStatement(node)
  );
}

function callback(node) {
  if (!ts.isFunctionExpression(node) && !ts.isArrowFunction(node)) {
    return false;
  }
  const outer = enclosingExpression(node);
  const owner = outer.parent;
  return (
    (ts.isCallExpression(owner) || ts.isNewExpression(owner)) && owner.arguments?.includes(outer)
  );
}

function depthRule(predicate) {
  return (node) => {
    if (!predicate(node)) {
      return undefined;
    }
    let depth = 1;
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (predicate(parent)) {
        depth++;
        continue;
      }
      if (ts.isFunctionLike(parent)) {
        break;
      }
    }
    if (depth === 5) {
      return { at: node };
    }
    return undefined;
  };
}

function implementationReturnType(node) {
  if (!ts.isFunctionLike(node) || !node.body || node.type) {
    return undefined;
  }
  if (ts.isConstructorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    return undefined;
  }
  // Direct exports have a dedicated rule and a stable historical identifier.
  if (
    ts.isFunctionDeclaration(node) &&
    ts.getModifiers(node)?.some((m) => m.kind === S.ExportKeyword)
  ) {
    return undefined;
  }
  return { at: node };
}

export const SYNTAX_RULES = [
  {
    id: 'no-chained-assignment',
    level: 'hard',
    message: 'G.DCL.04 拆开连续赋值，每次只写入一个目标',
    bad: 'let a = b = 1;',
    good: 'b = 1; let a = b;',
    match: assignmentChain,
  },
  {
    id: 'new-parentheses',
    level: 'hard',
    message: 'G.OBJ.01 无参数的构造调用也应写括号',
    bad: 'new Date;',
    good: 'new Date();',
    match: (n) => (ts.isNewExpression(n) && !n.arguments ? { at: n } : undefined),
  },
  {
    id: 'no-string-continuation',
    level: 'hard',
    message: 'G.TYP.06 避免用反斜线延续普通字符串，拆成完整字面量',
    bad: "const title = 'a\\\nb';",
    good: "const title = 'a' + 'b';",
    match: (n, { ast }) =>
      ts.isStringLiteral(n) && /\\[\n\r\u2028\u2029]/.test(n.getText(ast)) ? { at: n } : undefined,
  },
  {
    id: 'enum-literal',
    level: 'hard',
    typedOnly: true,
    message: 'G.ENU.03-TS 将计算得到的枚举值改为显式字面量',
    bad: 'enum Step { FIRST = source.id }',
    good: "enum Step { FIRST = 'first' }",
    match: (n) => enumExpression(n, false),
  },
  {
    id: 'review-enum-bits',
    level: 'hint',
    typedOnly: true,
    message: 'G.ENU.03-TS 复核常量位表达式的掩码语义与数值兼容性',
    match: (n) => enumExpression(n, true),
  },
  {
    id: 'enum-name',
    level: 'hint',
    typedOnly: true,
    message: 'G.ENU.01-TS 枚举成员使用大写下划线名，先核对公开名称与反向映射',
    match: (n) =>
      ts.isEnumMember(n) && !/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(n.name.text)
        ? { at: n.name }
        : undefined,
  },
  {
    id: 'object-property-lines',
    level: 'hint',
    message: 'G.FMT.04 超过四个属性时每项独占一行，复查格式化结果',
    match: propertyLines,
  },
  {
    id: 'method-chain-line',
    level: 'hint',
    message: 'G.FMT.05 同一行同一链超过四次方法调用，分行或提取步骤',
    match: methodChain,
  },
  {
    id: 'block-depth',
    level: 'hint',
    message: 'G.MET.03 控制语句嵌套过深，复核提前返回和函数职责',
    match: depthRule(controlBlock),
  },
  {
    id: 'callback-depth',
    level: 'hint',
    message: 'G.MET.04 回调嵌套超过四层，提取内层操作',
    match: depthRule(callback),
  },
  {
    id: 'implementation-return-type',
    level: 'hint',
    typedOnly: true,
    message: 'G.FUN.01-TS 检视实现的返回类型，核实上下文约束与重载',
    match: implementationReturnType,
  },
];
