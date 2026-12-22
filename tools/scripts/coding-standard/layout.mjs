/** R10 检视候选。复用同一棵 TS 语法树，偏移均相对当前片段，不写回源码。 */
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { CONVENTIONS, commentPosition, createConventions } from './conventions.mjs';
import { FLOW_MESSAGES, flowReview } from './errors.mjs';
import { EXPRESSION_MESSAGES, expressionReview } from './expressions.mjs';

const S = ts.SyntaxKind;

export const REVIEW_MESSAGES = {
  ...EXPRESSION_MESSAGES,
  ...FLOW_MESSAGES,
  ...CONVENTIONS,
  'review-code-comment': 'G.OTH.03 检视疑似被注释的代码，保留说明性示例',
  'parenthesis-space': 'G.FMT.08 同行括号内侧不额外留空格',
  'initializer-space': 'G.FMT.08 初始化等号两侧留空格',
  'member-order': 'G.TYP.02-TS 核实成员顺序，禁止机械调整初始化顺序',
  'directory-size': 'G.PRJ.02 直属文件与子目录合计超过 50，核实生成归属与职责',
  'function-lines': 'G.MET.01 函数自身超过 100 行，复核独立职责与可拆分边界',
  'function-code-lines': 'G.MET.01 有效语句起始行超过 50，复核业务逻辑和例外',
  'default-parameter-order': 'G.MET.06 默认参数后有必传参数，先核对调用签名',
  'comment-space': 'G.CMT.02 注释符与正文之间留空格',
  'review-todo': 'G.CMT.03 核实待办标记是否会进入交付内容',
  'directive-reason': 'G.CMT.01-TS 缺少指令理由，优先修复原问题并复核现有禁令',
  'review-ts-ignore': 'G.CMT.02-TS 检视抑制类型检查的原因，优先修复真实错误',
  'statement-indent': 'G.FMT.01 语句块内直接语句的缩进偏离项目两空格约定',
  'method-break': 'G.FMT.05 链式调用的方法名前换行时，点号应跟随方法名',
  indentation: 'G.FMT.01 检查行首制表符和奇数空格，项目按两空格缩进',
  'line-width': 'G.FMT.02 超过 160 字符，核实不可拆链接、命令和词条',
  'operator-break': 'G.FMT.03 二元操作符换行前移，先核对格式化器',
  'joined-clause': 'G.FMT.06 将 else 或 catch 接在前一块的右括号后',
  'blank-lines': 'G.FMT.07 连续空行超过两行，核实逻辑分组',
  'block-padding': 'G.FMT.07 块首尾不保留空行',
  'keyword-space': 'G.FMT.08 控制关键字与左括号之间、右大括号与 else 或 catch 之间留空格',
  'call-name-space': 'G.FMT.08 函数名与参数列表左括号之间不留空格',
  'brace-space': 'G.FMT.08 语句块与函数体的左大括号前留空格',
  'array-inner-space': 'G.FMT.08 数组字面量方括号内侧不留空格',
  'separator-before-space': 'G.FMT.08 逗号和分号前不留空格',
  'operator-space': 'G.FMT.08 二元与三元运算符两侧留空格，表达式箭头间距按项目约定',
  'separator-space': 'G.FMT.08 列表逗号后留空格',
  'control-braces': 'G.FMT.09 条件和循环语句体加大括号，保留分支配对',
  'opening-brace': 'G.FMT.10 左大括号跟随语句或函数头',
  'trailing-comma': 'G.FMT.11 多行列表末项补尾逗号，先核实目标环境',
  'explicit-semicolon': 'G.FMT.12 语句末尾补显式分号，核实跨行调用语义',
  'single-quotes': 'G.TYP.04 普通字符串优先单引号，保留必要转义',
  'logical-grouping': 'G.EXP.04 混用逻辑与、或时显式分组',
  'regex-space': 'G.EXP.05 正则连续空格建议用明确的重复次数',
  'regex-capture': 'G.EXP.06 检视未命名捕获组、数字反向引用及调用方',
  'property-quotes': 'G.OBJ.02 核实对象键是否可以省略引号',
  'property-shorthand': 'G.OBJ.03 对象同名属性可简写，保留原型语义',
  'type-separator': 'G.TYP.03-TS 类型成员核实分号与末项位置',
  'complex-array': 'G.TYP.05-TS 复杂元素类型考虑 Array<T> 或 ReadonlyArray<T>',
};

// 检视候选使用所在行的摘要，避免把整段源码或注释带入回执。
export function reviewReporter(text, starts, push) {
  const hashes = new Map();
  const report = (rule, at, detail) => {
    const { line } = ts.computeLineAndCharacterOfPosition(starts, at);
    if (!hashes.has(line)) {
      const source = text.slice(starts[line], starts[line + 1]).trim();
      hashes.set(line, createHash('sha256').update(source).digest('hex').slice(0, 24));
    }
    push(rule, at, hashes.get(line), detail);
  };
  checkWidth(text, starts, report);
  return report;
}

function checkWidth(text, starts, report) {
  for (const [line, start] of starts.entries()) {
    const end = starts[line + 1] ?? text.length;
    if (end - start <= 160) {
      continue;
    }
    const chars = Array.from(text.slice(start, end).replace(/[\r\n\u2028\u2029]+$/, ''));
    if (chars.length > 160) {
      report('line-width', start + chars.slice(0, 160).join('').length, String(chars.length));
    }
  }
}

export function directoryFindings(paths) {
  const children = new Map();
  for (const path of paths) {
    let prefix = '';
    for (const name of path.split('/')) {
      if (!children.has(prefix)) {
        children.set(prefix, new Set());
      }
      children.get(prefix).add(name);
      prefix += `${name}/`;
    }
  }
  const rows = [];
  for (const [dir, names] of children) {
    if (names.size <= 50) {
      continue;
    }
    rows.push({
      file: dir || './',
      line: 1,
      col: 1,
      rule: 'directory-size',
      level: 'hint',
      id: 'size',
      detail: String(names.size),
    });
  }
  return rows;
}

// 仅长函数需要逐行统计。嵌套函数独立核算，父函数保留外层声明所在的行。
function sizeOfImplementation(node, ctx) {
  const start = node.getStart(ctx.ast);
  const physical = ctx.line(node.end - 1) - ctx.line(start) + 1;
  if (physical <= 50) {
    return;
  }
  const code = new Set();
  const inner = new Set();
  function count(n) {
    if (ts.isTypeNode(n)) {
      return;
    }
    if (ts.isFunctionLike(n) && n.body) {
      const first = ctx.line(n.getStart(ctx.ast));
      const last = ctx.line(n.end - 1);
      for (let i = first; i <= last; i++) {
        inner.add(i);
      }
      return;
    }
    if (ts.isStatement(n) && !NON_EXECUTABLE.has(n.kind)) {
      code.add(ctx.line(n.getStart(ctx.ast)));
    }
    ts.forEachChild(n, count);
  }
  count(node.body);
  for (const i of code) {
    inner.delete(i);
  }
  const own = physical - inner.size;
  if (own > 100) {
    ctx.report('function-lines', start, String(own));
  }
  if (code.size > 50) {
    ctx.report('function-code-lines', start, String(code.size));
  }
}

const NON_EXECUTABLE = new Set([
  S.Block,
  S.EmptyStatement,
  S.InterfaceDeclaration,
  S.TypeAliasDeclaration,
]);

function implementation(node, ctx) {
  if (!node.body) {
    return;
  }
  sizeOfImplementation(node, ctx);
  const params = node.parameters;
  let required = false;
  for (let i = params.length - 1; i >= 0; i--) {
    const p = params[i];
    if (required && p.initializer) {
      ctx.report('default-parameter-order', p.getStart(ctx.ast));
    }
    if (!p.initializer && !p.dotDotDotToken && !p.questionToken) {
      required = true;
    }
  }
}

function parens(begin, end, ctx) {
  let open = begin - 1;
  while (ctx.text[open] === ' ') {
    open--;
  }
  let close = end;
  while (ctx.text[close] === ' ') {
    close++;
  }
  if (open < begin - 1 && ctx.text[open] === '(') {
    ctx.report('parenthesis-space', open);
    return;
  }
  if (close > end && ctx.text[close] === ')') {
    ctx.report('parenthesis-space', end);
  }
}

function initializer(node, ctx) {
  if (!node.initializer) {
    return;
  }
  const start = (node.type ?? node.name).end;
  const eq = ts.skipTrivia(ctx.text, start);
  if (ctx.text[eq] === '=' && (eq === start || eq + 1 === node.initializer.getStart(ctx.ast))) {
    ctx.report('initializer-space', eq);
  }
}

function control(node, ctx) {
  const start = node.getStart(ctx.ast);
  const head = ctx.text.slice(start, start + 8);
  if (node.expression) {
    parens(node.expression.getStart(ctx.ast), node.expression.end, ctx);
  }
  const keyword = /^(?:if|for|while|switch|catch)\(/.exec(head);
  if (keyword) {
    ctx.report('keyword-space', start + keyword[0].length - 1);
  }
  if (ts.isIfStatement(node)) {
    if (!ts.isBlock(node.thenStatement)) {
      ctx.report('control-braces', node.thenStatement.getStart(ctx.ast));
    }
    const other = node.elseStatement;
    if (!other) {
      return;
    }
    if (!ts.isIfStatement(other) && !ts.isBlock(other)) {
      ctx.report('control-braces', other.getStart(ctx.ast));
    }
    if (ts.isBlock(node.thenStatement)) {
      joined(node.thenStatement, other, ctx);
    }
    return;
  }
  if (ts.isIterationStatement(node, false)) {
    if (!ts.isBlock(node.statement)) {
      ctx.report('control-braces', node.statement.getStart(ctx.ast));
    }
    return;
  }
  if (ts.isCatchClause(node)) {
    joined(node.parent.tryBlock, node, ctx);
  }
}

function joined(block, next, ctx) {
  const gap = ctx.text.slice(block.end, next.getStart(ctx.ast));
  if (!gap || gap.startsWith('else')) {
    ctx.report('keyword-space', block.end);
  }
  const whitespace = /^\s*/.exec(gap)[0];
  if (/[\r\n]/.test(whitespace) && (whitespace === gap || gap.trim() === 'else')) {
    ctx.report('joined-clause', block.end + whitespace.length);
  }
}

function statementIndent(node, ctx) {
  // A multiline header or a Svelte template expression may start outside the current snippet.
  const end = node.end - 1;
  const base = ctx.text.slice(ctx.starts[ctx.line(end)], end);
  if (!/^ *$/.test(base) || base.length % 2) {
    return;
  }
  const expected = base.length + 2;
  for (const statement of node.statements) {
    const at = statement.getStart(ctx.ast);
    const indent = ctx.text.slice(ctx.starts[ctx.line(at)], at);
    if (/^ *$/.test(indent) && indent.length % 2 === 0 && indent.length !== expected) {
      ctx.report('statement-indent', at, String(expected));
    }
  }
}

function block(node, ctx) {
  const start = node.getStart(ctx.ast);
  if (node.parent && !ts.isBlock(node.parent) && !ts.isSourceFile(node.parent)) {
    const before = ctx.text.slice(node.pos, start);
    if (!before && start && !ts.isArrowFunction(node.parent)) {
      ctx.report('brace-space', start);
    }
    if (/^\s*[\r\n]\s*$/.test(before)) {
      ctx.report('opening-brace', start);
    }
  }
  statementIndent(node, ctx);
  padding(node.statements, start, node.end, ctx);
}

function padding(items, start, end, ctx) {
  if (!items.length) {
    return;
  }
  const first = items[0].getStart(ctx.ast);
  const last = items.at(-1).end;
  if (ctx.line(first) - ctx.line(start) > 1 && !ctx.text.slice(start + 1, first).trim()) {
    ctx.report('block-padding', ctx.starts[ctx.line(start) + 1]);
  }
  if (ctx.line(end - 1) - ctx.line(last) > 1 && !ctx.text.slice(last, end - 1).trim()) {
    ctx.report('block-padding', ctx.starts[ctx.line(last) + 1]);
  }
}

const LOGICAL = new Set([S.AmpersandAmpersandToken, S.BarBarToken]);
function binary(node, ctx) {
  const operation = node.operatorToken;
  if (operation.kind === S.CommaToken) {
    return;
  }
  const start = operation.getStart(ctx.ast);
  if (ctx.line(node.left.end) !== ctx.line(start) && !ctx.text.slice(node.left.end, start).trim()) {
    ctx.report('operator-break', start);
  }
  if (node.left.end === start || operation.end === node.right.getStart(ctx.ast)) {
    ctx.report('operator-space', start);
  }
  if (!LOGICAL.has(operation.kind)) {
    return;
  }
  for (const part of [node.left, node.right]) {
    if (
      ts.isBinaryExpression(part) &&
      LOGICAL.has(part.operatorToken.kind) &&
      part.operatorToken.kind !== operation.kind
    ) {
      ctx.report('logical-grouping', part.operatorToken.getStart(ctx.ast));
    }
  }
}

function expressionSpace(token, right, detail, ctx) {
  const start = token.getStart(ctx.ast);
  if (token.pos === start || token.end === right.getStart(ctx.ast)) {
    ctx.report('operator-space', start, detail);
  }
}

function conditional(node, ctx) {
  expressionSpace(node.questionToken, node.whenTrue, '?', ctx);
  expressionSpace(node.colonToken, node.whenFalse, ':', ctx);
}

function functionNameSpace(node, ctx) {
  const target = node.arguments ? node.expression : node.name;
  if (!target) {
    return;
  }
  const open = (node.arguments ?? node.parameters).pos - 1;
  if (ctx.text[open] !== '(') {
    return;
  }
  const gap = ctx.text.slice(target.end, open);
  if (node.typeArguments || node.typeParameters || node.questionDotToken) {
    if (/(?:>|\?\.)[ \t]+$/.test(gap)) {
      ctx.report('call-name-space', open);
    }
    return;
  }
  if (/^[ \t]+$/.test(gap)) {
    ctx.report('call-name-space', open);
  }
}

function methodBreak(node, ctx) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) {
    return;
  }
  const target = node.expression;
  const dot = ts.skipTrivia(ctx.text, target.expression.end);
  const name = target.name.getStart(ctx.ast);
  if (ctx.line(dot) < ctx.line(name) && /^\??\.\s+$/.test(ctx.text.slice(dot, name))) {
    ctx.report('method-break', dot);
  }
}

function arraySpace(node, items, ctx) {
  const open = node.getStart(ctx.ast);
  const close = node.end - 1;
  const first = items[0]?.getStart(ctx.ast) ?? close;
  const last = items.end;
  if (/^[ \t]+$/.test(ctx.text.slice(open + 1, first))) {
    ctx.report('array-inner-space', open);
    return;
  }
  if (/^[ \t]+$/.test(ctx.text.slice(last, close))) {
    ctx.report('array-inner-space', close);
  }
}

function commaSpace(item, ctx) {
  const comma = ts.skipTrivia(ctx.text, item.end);
  if (ctx.text[comma] === ',' && /^[ \t]+$/.test(ctx.text.slice(item.end, comma))) {
    ctx.report('separator-before-space', comma);
  }
}

function listSpacing(node, items, ctx) {
  if (node.arguments || node.parameters) {
    functionNameSpace(node, ctx);
    methodBreak(node, ctx);
    return;
  }
  if (ts.isArrayLiteralExpression(node)) {
    arraySpace(node, items, ctx);
    return;
  }
  if (ts.isObjectLiteralExpression(node)) {
    const parent = node.parent;
    if (
      (ts.isReturnStatement(parent) || ts.isThrowStatement(parent)) &&
      node.pos === node.getStart(ctx.ast)
    ) {
      ctx.report('brace-space', node.pos);
    }
  }
}

function list(node, ctx) {
  const items = node.elements ?? node.arguments ?? node.properties ?? node.parameters;
  listSpacing(node, items, ctx);
  if (!items?.length) {
    return;
  }
  if (node.arguments || node.parameters) {
    parens(items[0].getStart(ctx.ast), items.at(-1).end, ctx);
  }
  for (const item of items) {
    commaSpace(item, ctx);
  }
  for (let i = 1; i < items.length; i++) {
    const p = items[i].getStart(ctx.ast);
    if (
      ctx.text[p - 1] === ',' &&
      !ts.isOmittedExpression(items[i - 1]) &&
      !ts.isOmittedExpression(items[i])
    ) {
      ctx.report('separator-space', p - 1);
    }
  }
  trailingComma(node, items, ctx);
}

function trailingComma(node, items, ctx) {
  const last = items.at(-1);
  if ((ts.isSpreadElement(last) || ts.isSpreadAssignment(last)) && ts.isAssignmentTarget(node)) {
    return;
  }
  if (items.hasTrailingComma || last.dotDotDotToken) {
    return;
  }
  if (ts.isRestTypeNode(last) || ts.isOmittedExpression(last)) {
    return;
  }
  // 函数签名可含返回类型和实现体，只检查参数列表紧接的右括号。
  const closing = ts.skipTrivia(ctx.text, last.end);
  const closers = items === node.typeParameters ? '>' : ')]}';
  if (closers.includes(ctx.text[closing]) && ctx.line(last.end) < ctx.line(closing)) {
    ctx.report('trailing-comma', last.getStart(ctx.ast));
  }
}

function property(node, ctx) {
  if (ts.isAssignmentTarget(node.parent)) {
    return;
  }
  const key = node.name;
  if (ts.isStringLiteral(key) && ts.isIdentifierText(key.text, ts.ScriptTarget.Latest)) {
    ctx.report('property-quotes', key.getStart(ctx.ast));
  }
  if (ts.isIdentifier(key) && key.text !== '__proto__' && ts.isIdentifier(node.initializer)) {
    if (key.text === node.initializer.text) {
      ctx.report('property-shorthand', key.getStart(ctx.ast));
    }
  }
}

const MEMBER_ORDER = new Map([
  [S.IndexSignature, 0],
  [S.CallSignature, 0],
  [S.ConstructSignature, 0],
  [S.PropertyDeclaration, 1],
  [S.PropertySignature, 1],
  [S.Constructor, 2],
  [S.GetAccessor, 3],
  [S.SetAccessor, 4],
  [S.MethodDeclaration, 5],
  [S.MethodSignature, 5],
]);
function members(node, ctx) {
  padding(node.members, node.members.pos - 1, node.end, ctx);
  let previous = 0;
  for (const member of node.members) {
    const order = MEMBER_ORDER.get(member.kind);
    if (order === undefined) {
      continue;
    }
    if (order < previous) {
      ctx.report('member-order', member.getStart(ctx.ast));
    }
    previous = order;
  }
  if (!ts.isClassLike(node)) {
    types(node, ctx);
  }
}

function types(node, ctx) {
  const multi = ctx.line(node.getStart(ctx.ast)) !== ctx.line(node.end - 1);
  for (const member of node.members) {
    const end = ctx.text[member.end - 1];
    const need = multi || member !== node.members.at(-1);
    if (end === ',' || need !== (end === ';')) {
      ctx.report('type-separator', member.end - 1);
    }
  }
}

function isComplexElementType(t) {
  if (ts.isUnionTypeNode(t) || ts.isIntersectionTypeNode(t)) {
    return true;
  }
  return ts.isFunctionTypeNode(t) || ts.isTypeLiteralNode(t);
}

function complexArray(node, ctx) {
  let t = node.elementType;
  while (ts.isParenthesizedTypeNode(t)) {
    t = t.type;
  }
  if (isComplexElementType(t)) {
    ctx.report('complex-array', node.getStart(ctx.ast));
  }
}

function regexGroup(raw, i) {
  return raw[i] === '(' && raw[i + 1] !== '?';
}

function regexp(node, ctx) {
  const raw = node.text;
  if (/\/\w*v\w*$/.test(raw)) {
    return;
  }
  const start = node.getStart(ctx.ast);
  let inClass = false;
  let firstGroup;
  let references = 0;
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '\\') {
      if (!inClass && /[1-9]/.test(raw[i + 1])) {
        references++;
      }
      i++;
      continue;
    }
    if (ch === '[') {
      inClass = true;
      continue;
    }
    if (ch === ']') {
      inClass = false;
      continue;
    }
    if (!inClass && regexGroup(raw, i)) {
      firstGroup ??= i;
      continue;
    }
    if (!inClass && raw.startsWith('  ', i)) {
      ctx.report('regex-space', start + i);
      i += /^ +/.exec(raw.slice(i))[0].length - 1;
    }
  }
  if (firstGroup) {
    ctx.report('regex-capture', start + firstGroup, String(references));
  }
}

function string(node, ctx) {
  if (ts.isJsxAttribute(node.parent)) {
    return;
  }
  const start = node.getStart(ctx.ast);
  if (ctx.text[start] !== '"') {
    return;
  }
  // A quoted apostrophe or escaped code point can keep its original spelling.
  const raw = ctx.text.slice(start + 1, node.end - 1);
  if (!raw.replace(/\\[\s\S]/g, '').includes("'")) {
    ctx.report('single-quotes', start);
  }
}

const nodeChecks = new Map([
  [S.IfStatement, control],
  [S.WhileStatement, control],
  [S.ForStatement, control],
  [S.ForInStatement, control],
  [S.ForOfStatement, control],
  [S.DoStatement, control],
  [S.CatchClause, control],
  [S.SwitchStatement, control],
  [S.Block, block],
  [S.BinaryExpression, binary],
  [S.ConditionalExpression, conditional],
  [
    S.ArrowFunction,
    (node, ctx) => expressionSpace(node.equalsGreaterThanToken, node.body, 'arrow', ctx),
  ],
  [S.PropertyAssignment, property],
  [S.StringLiteral, string],
  [S.InterfaceDeclaration, members],
  [S.TypeLiteral, members],
  [S.ArrayType, complexArray],
  [S.ClassDeclaration, members],
  [S.ClassExpression, members],
  [S.VariableDeclaration, initializer],
  [S.Parameter, initializer],
  [S.PropertyDeclaration, initializer],
  [S.RegularExpressionLiteral, regexp],
  [S.ObjectLiteralExpression, list],
  [S.ArrayLiteralExpression, list],
  [S.ArrayBindingPattern, list],
  [S.ObjectBindingPattern, list],
  [S.NamedImports, list],
  [S.NamedExports, list],
  [S.TupleType, list],
  [S.CallExpression, list],
  [S.NewExpression, list],
]);
const terminated = new Set([
  S.ExpressionStatement,
  S.VariableStatement,
  S.ReturnStatement,
  S.BreakStatement,
  S.ContinueStatement,
  S.ThrowStatement,
  S.DoStatement,
  S.DebuggerStatement,
  S.ImportDeclaration,
  S.ExportDeclaration,
  S.ExportAssignment,
  S.TypeAliasDeclaration,
]);

function statementEnd(node, declaration, ctx) {
  const end = node.end - 1;
  if (ctx.text[end] === ';') {
    let before = end;
    while (ctx.text[before - 1] === ' ' || ctx.text[before - 1] === '\t') {
      before--;
    }
    if (
      before < end &&
      !/\s/.test(ctx.text[before - 1]) &&
      ctx.text.slice(before - 2, before) !== '*/'
    ) {
      ctx.report('separator-before-space', end);
    }
    return;
  }
  if (!(declaration && node.parent === ctx.ast)) {
    ctx.report('explicit-semicolon', end);
  }
}

function comment(match, ctx) {
  const start = ctx.line(match.index);
  const end = ctx.line(match.index + match[0].length - 1);
  for (let i = start + 1; i <= end; i++) {
    ctx.literalLines.add(i);
  }
  const body = match[0].slice(2).replace(/\*\/$/, '');
  if (/\b(?:TODO|FIXME)\b/i.test(body)) {
    ctx.report('review-todo', match.index);
  }
  const directive = /^\s*@ts-(?<tag>ignore|expect-error|check|nocheck)\b(?<reason>.*)/.exec(body);
  if (directive) {
    if (!/[\p{L}\p{N}]/u.test(directive.groups.reason)) {
      ctx.report('directive-reason', match.index, directive.groups.tag);
    }
    if (!ctx.directiveCovered && directive.groups.tag === 'ignore') {
      ctx.report('review-ts-ignore', match.index);
    }
    return;
  }
  commentPosition(match, body, ctx);
  if (/^\s*(?:(?:var|let|const)\s+[\w$]+\s*=|(?:return|throw)\s+).+;\s*$/.test(body)) {
    ctx.report('review-code-comment', match.index);
  }
  const needsSpace = match[0].startsWith('/*')
    ? /^[^\s*!/]/.test(body)
    : /^[\p{L}\p{N}_]/u.test(body);
  if (needsSpace) {
    ctx.report('comment-space', match.index);
  }
}

function maskLiterals(ctx) {
  let from = 0;
  const parts = [];
  for (const [start, end] of ctx.literals) {
    const first = ctx.line(start);
    const last = ctx.line(end - 1);
    for (let i = first + 1; i <= last; i++) {
      ctx.literalLines.add(i);
    }
    parts.push(
      ctx.text.slice(from, start),
      ctx.text.slice(start, end).replace(/[^\r\n\u2028\u2029]/g, '_'),
    );
    from = end;
  }
  parts.push(ctx.text.slice(from));
  return parts.join('');
}

function lineReview(ctx) {
  const masked = maskLiterals(ctx);
  for (const hit of masked.matchAll(/\/\/[^\r\n\u2028\u2029]*|\/\*[\s\S]*?\*\//g)) {
    comment(hit, ctx);
  }
  const lines = masked.split(/\r\n|[\r\n\u2028\u2029]/);
  if (lines.at(-1) === '') {
    lines.pop();
  }
  let blanks = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (ctx.literalLines.has(i)) {
      blanks = 0;
      continue;
    }
    if (!line.trim()) {
      blanks++;
      if (blanks === 3) {
        ctx.report('blank-lines', ctx.starts[i]);
      }
      continue;
    }
    blanks = 0;
    const indent = /^[ \t]*/.exec(line)[0];
    if (indent.includes('\t') || indent.length % 2) {
      ctx.report('indentation', ctx.starts[i]);
    }
  }
}

function isMaskedLiteral(node) {
  if (ts.isStringLiteralLike(node) || ts.isRegularExpressionLiteral(node)) {
    return true;
  }
  return ts.isTemplateLiteralToken(node) || ts.isJsxText(node);
}

export function createReview(ast, directiveCovered, declaration, report) {
  const starts = ast.getLineStarts();
  const ctx = {
    ast,
    starts,
    text: ast.text,
    directiveCovered,
    report,
    literals: [],
    literalLines: new Set(),
    returnKinds: new WeakMap(),
    line: (at) => ast.getLineAndCharacterOfPosition(at).line,
  };
  const conventions = createConventions(ctx);
  return {
    visit(node) {
      conventions.visit(node);
      flowReview(node, ctx);
      expressionReview(node, ctx);
      nodeChecks.get(node.kind)?.(node, ctx);
      // TS allows trailing commas in type parameter declarations but rejects them in type arguments.
      if (node.typeParameters?.length) {
        trailingComma(node, node.typeParameters, ctx);
      }
      if (ts.isFunctionLike(node)) {
        implementation(node, ctx);
        list(node, ctx);
      }
      if (terminated.has(node.kind)) {
        statementEnd(node, declaration, ctx);
      }
      if (isMaskedLiteral(node)) {
        ctx.literals.push([node.getStart(ast), node.end]);
      }
    },
    finish() {
      conventions.finish();
      lineReview(ctx);
    },
  };
}
